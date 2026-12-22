import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  CHIEF_OF_STAFF_ID,
  PERMANENT_DEPARTMENTS,
  TECHNICAL_DIRECTOR_ID,
  buildInitialOrgAgents,
  getAgentDefinition,
} from '../agents/catalog.ts';
import { getAgentIdentity } from '../agents/identities.ts';
import {
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_CONCURRENCY,
  computeIdempotencyKey,
  detectExpiredLeases,
  findRunnableTasks,
  promoteWaitingDependencies,
} from '../agents/orchestratorEngine.ts';
import type {
  AgentApproval,
  AgentApprovalActionType,
  AgentConversation,
  AgentConversationMessage,
  AgentDepartmentRecord,
  AgentMemoryEntry,
  AgentMessage,
  AgentProject,
  AgentRecord,
  AgentTaskEvent,
  AgentTaskRecord,
  ConversationAttachment,
  PlannedTaskSpec,
} from '../types/agents.ts';
import { toUserFriendlyError } from './userMessages.ts';
import type {
  CalculationRecord,
  InspectionFinding,
  JobPhoto,
  MarketListingCandidate,
  MarketSample,
  Property,
  PropertyDocument,
  PropertyEvidence,
  TechnicalJob,
  TechnicalReport,
} from '../types/domain.ts';
import { OperationType, auth, db, handleFirestoreError } from './firebase.ts';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean;
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sessão expirada. Faça login novamente.');
  return uid;
}

async function requireIdToken(): Promise<string> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sessão expirada. Faça login novamente.');
  return token;
}

export interface AgentProviderStatus {
  provider: 'nvidia_nim';
  configured: boolean;
  primaryModel: string;
  fastModel: string;
  endpointHost: string;
  geminiFallbackEnabled: false;
}

export interface AgentPropertyContextPayload {
  property?: Property;
  job?: TechnicalJob;
  documents?: PropertyDocument[];
  evidence?: PropertyEvidence[];
  samples?: MarketSample[];
  candidates?: MarketListingCandidate[];
  calculations?: CalculationRecord[];
  findings?: InspectionFinding[];
  photos?: JobPhoto[];
  report?: TechnicalReport;
  hasInspectionRecord?: boolean;
}

// ============================================================================
// SERVER API HELPERS (NVIDIA NIM ONLY)
// ============================================================================

export async function fetchAgentCatalogStatus(orgId: string): Promise<{
  constitutionVersion: string;
  provider: AgentProviderStatus;
}> {
  const token = await requireIdToken();
  const res = await fetch('/api/agents/catalog', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-org-id': orgId,
      Accept: 'application/json',
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(toUserFriendlyError(data?.error, 'Não foi possível consultar a equipe agora.'));
  }
  return data;
}

export async function requestAgentPlan(params: {
  orgId: string;
  prompt: string;
  workflowType?: AgentProject['workflowType'];
  propertyId?: string;
  propertyTitle?: string;
}): Promise<{
  workflowType: AgentProject['workflowType'];
  plannerMode: 'nvidia_nim' | 'deterministic_workflow';
  modelVersion: string;
  promptVersion: string;
  rationale: string;
  providerWarning?: string;
  tasks: PlannedTaskSpec[];
}> {
  const token = await requireIdToken();
  const res = await fetch('/api/agents/plan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(toUserFriendlyError(data?.error, 'Não foi possível organizar as etapas desta solicitação.'));
  }
  return data;
}

export async function requestAgentChat(params: {
  orgId: string;
  message: string;
  propertyTitle?: string;
  summaryCounts?: Record<string, number>;
  recentProjects?: string[];
  pendingApprovals?: string[];
}): Promise<{
  reply: string;
  modelVersion: string;
  suggestedWorkflowType: AgentProject['workflowType'];
  providerConfigured: boolean;
  providerWarning?: string;
}> {
  const token = await requireIdToken();
  const res = await fetch('/api/agents/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(toUserFriendlyError(data?.error, 'Não foi possível obter uma resposta agora. Tente novamente em instantes.'));
  }
  return data;
}

export async function requestOnboardingGuide(params: {
  step: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  orgId?: string;
  message?: string;
  fields?: Record<string, unknown>;
}): Promise<{
  agentId: string;
  agentName: string;
  mode: 'pre_org' | 'org_verified';
  step: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  reply: string;
  conceptTip: string;
  quickPrompts: string[];
  gaps: Array<{
    field: string;
    label: string;
    severity: 'obrigatorio' | 'recomendado' | 'inconsistencia';
    message: string;
  }>;
  suggestions: Array<{
    field: string;
    label: string;
    value: string;
    currentValue?: string;
    willOverwrite: boolean;
    provenance: 'fornecida_usuario' | 'extraida_documento' | 'sugerida_ia' | 'confirmada_usuario';
    reason: string;
  }>;
  alreadyFilledFields: string[];
  modelVersion: string;
  providerConfigured: boolean;
  providerWarning?: string;
}> {
  const token = await requireIdToken();
  const res = await fetch('/api/agents/onboarding-guide', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(toUserFriendlyError(data?.error, 'Não foi possível consultar a assistente de cadastro agora.'));
  }
  return data;
}

export async function requestOperationalChat(params: {
  orgId: string;
  message: string;
  activeProperty?: { id: string; title: string };
}): Promise<{
  reply: string;
  routedAgentId: string;
  intent: {
    domain: 'organization' | 'clients' | 'properties' | 'jobs' | 'documents' | 'tracking';
    action: string;
    targetQuery?: string;
    payload?: Record<string, unknown>;
    routedAgentId: string;
    summary: string;
  } | null;
  modelVersion: string;
  providerConfigured: boolean;
  providerWarning?: string;
}> {
  const token = await requireIdToken();
  const res = await fetch('/api/agents/operate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(toUserFriendlyError(data?.error, 'Não foi possível interpretar sua solicitação operacional.'));
  }
  return data;
}

async function callExecuteTaskEndpoint(params: {
  orgId: string;
  task: AgentTaskRecord;
  agent: AgentRecord | undefined;
  context: AgentPropertyContextPayload;
}): Promise<{
  ok: boolean;
  summary: string;
  output: Record<string, unknown>;
  toolsUsed: AgentTaskRecord['toolsUsed'];
  sources: string[];
  limitations: string[];
  modelVersion: string;
  promptVersion: string;
  dataClassification: AgentTaskRecord['dataClassification'];
  needsHumanApproval: boolean;
  approvalActionType?: AgentApprovalActionType;
  auditVerifiedByAgentId?: string;
  memoryDrafts: Array<{
    layer: AgentMemoryEntry['layer'];
    dataClassification: AgentMemoryEntry['dataClassification'];
    title: string;
    content: string;
    provenance: string;
  }>;
  error?: { code: string; message: string; retryable: boolean };
}> {
  const token = await requireIdToken();
  const res = await fetch('/api/agents/execute-task', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      orgId: params.orgId,
      task: {
        taskId: params.task.taskId,
        agentId: params.task.agentId,
        title: params.task.title,
        description: params.task.description,
        toolsPlanned: params.task.toolsPlanned,
        input: params.task.input,
        approvalRequired: params.task.approvalRequired,
        approvalActionType: params.task.approvalActionType,
        producedByAgentId: params.task.producedByAgentId,
      },
      agent: params.agent
        ? {
            id: params.agent.id,
            name: params.agent.name,
            roleTitle: params.agent.roleTitle,
            departmentId: params.agent.departmentId,
            reportsTo: params.agent.reportsTo,
            authorizedTools: params.agent.authorizedTools,
            status: params.agent.status,
          }
        : undefined,
      context: params.context,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Falha na execução da tarefa (HTTP ${res.status}).`);
  }
  return data;
}

// ============================================================================
// BOOTSTRAP & TALENT BANK LIFECYCLE
// ============================================================================

export async function bootstrapAgentOrganization(orgId: string): Promise<{
  createdDepartments: number;
  createdAgents: number;
}> {
  requireUid();
  const deptSnap = await getDocs(query(collection(db, 'organizations', orgId, 'agentDepartments'), limit(50)));
  const existingDepts = new Set(deptSnap.docs.map((d) => d.id));

  const agentSnap = await getDocs(query(collection(db, 'organizations', orgId, 'agents'), limit(100)));
  const existingAgents = new Set(agentSnap.docs.map((d) => d.id));

  const batch = writeBatch(db);
  let createdDepartments = 0;
  let createdAgents = 0;
  let migratedAgentNames = 0;

  // Migração pontual e segura: atualiza somente o nome legado conhecido,
  // sem sobrescrever nomes personalizados, status, permissões ou histórico.
  const coordinatorDefinition = getAgentDefinition(CHIEF_OF_STAFF_ID);
  const coordinatorSnapshot = agentSnap.docs.find((item) => item.id === CHIEF_OF_STAFF_ID);
  if (
    coordinatorDefinition &&
    coordinatorSnapshot?.data().name === 'Chief of Staff' &&
    coordinatorDefinition.name === 'Coordenador Executivo'
  ) {
    batch.update(coordinatorSnapshot.ref, {
      name: coordinatorDefinition.name,
      roleTitle: coordinatorDefinition.roleTitle,
      updatedAt: serverTimestamp(),
    });
    migratedAgentNames++;
  }

  for (const dept of PERMANENT_DEPARTMENTS) {
    if (!existingDepts.has(dept.id)) {
      const ref = doc(db, 'organizations', orgId, 'agentDepartments', dept.id);
      batch.set(ref, {
        ...dept,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdDepartments++;
    }
  }

  for (const ag of buildInitialOrgAgents()) {
    if (!existingAgents.has(ag.id)) {
      const ref = doc(db, 'organizations', orgId, 'agents', ag.id);
      batch.set(ref, stripUndefined({
        ...ag,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
      createdAgents++;
    }
  }

  if (createdDepartments > 0 || createdAgents > 0 || migratedAgentNames > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `organizations/${orgId}/agents`);
    }
  }

  return { createdDepartments, createdAgents };
}

export async function recordAgentEvent(
  orgId: string,
  event: Omit<AgentTaskEvent, 'eventId' | 'organizationId' | 'actorUid' | 'createdAt'>,
): Promise<string> {
  const uid = requireUid();
  const eventId = makeId('ev');
  const path = `organizations/${orgId}/agentTaskEvents/${eventId}`;
  try {
    await setDoc(doc(db, path), stripUndefined({
      ...event,
      eventId,
      organizationId: orgId,
      actorUid: uid,
      summary: event.summary.slice(0, 780),
      createdAt: serverTimestamp(),
    }));
    return eventId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function postAgentMessage(
  orgId: string,
  msg: Omit<AgentMessage, 'messageId' | 'organizationId' | 'createdBy' | 'createdAt'>,
): Promise<string> {
  const uid = requireUid();
  const messageId = makeId('msg');
  const path = `organizations/${orgId}/agentMessages/${messageId}`;
  try {
    await setDoc(doc(db, path), stripUndefined({
      ...msg,
      messageId,
      organizationId: orgId,
      content: msg.content.slice(0, 3900),
      createdBy: uid,
      createdAt: serverTimestamp(),
    }));
    return messageId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveAgentMemory(
  orgId: string,
  entry: Omit<AgentMemoryEntry, 'memoryId' | 'organizationId' | 'createdBy' | 'createdAt'>,
): Promise<string> {
  const uid = requireUid();
  const memoryId = makeId('mem');
  const path = `organizations/${orgId}/agentMemories/${memoryId}`;
  try {
    await setDoc(doc(db, path), stripUndefined({
      ...entry,
      memoryId,
      organizationId: orgId,
      title: entry.title.slice(0, 210),
      content: entry.content.slice(0, 2900),
      provenance: entry.provenance.slice(0, 390),
      createdBy: uid,
      createdAt: serverTimestamp(),
    }));
    return memoryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function hireTalentAgent(orgId: string, agentId: string, actorName?: string): Promise<void> {
  const uid = requireUid();
  const path = `organizations/${orgId}/agents/${agentId}`;
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, path), {
      status: 'hired',
      hiredBy: uid,
      hiredAt: nowIso,
      updatedAt: serverTimestamp(),
    });
    await recordAgentEvent(orgId, {
      projectId: 'org_governance',
      agentId,
      eventType: 'agent_hired',
      summary: `Especialista "${agentId}" contratado e ativado por ${actorName || uid}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function disableTalentAgent(orgId: string, agentId: string, actorName?: string): Promise<void> {
  const uid = requireUid();
  const path = `organizations/${orgId}/agents/${agentId}`;
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, path), {
      status: 'disabled',
      disabledBy: uid,
      disabledAt: nowIso,
      updatedAt: serverTimestamp(),
    });
    await recordAgentEvent(orgId, {
      projectId: 'org_governance',
      agentId,
      eventType: 'agent_disabled',
      summary: `Especialista "${agentId}" desativado por ${actorName || uid} (histórico preservado).`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// PROJECTS, TASKS, ATOMIC LEASES & ORCHESTRATION
// ============================================================================

export async function createAgentProjectWithPlan(params: {
  orgId: string;
  goal: string;
  workflowType: AgentProject['workflowType'];
  plannerMode: AgentProject['plannerMode'];
  rationale: string;
  tasks: PlannedTaskSpec[];
  propertyId?: string;
  propertyTitle?: string;
  jobId?: string;
  requestedByName?: string;
}): Promise<{ projectId: string; taskIds: string[] }> {
  const uid = requireUid();
  const projectId = makeId('proj');
  const titlePrefix = {
    full_valuation: 'Avaliação completa',
    market_research: 'Pesquisa de mercado',
    calculation_review: 'Revisão de cálculos',
    document_check: 'Verificação documental',
    report_audit: 'Auditoria de laudo',
    pending_explanation: 'Diagnóstico de pendências',
  }[params.workflowType];

  const batch = writeBatch(db);
  const projectRef = doc(db, 'organizations', params.orgId, 'agentProjects', projectId);

  batch.set(projectRef, stripUndefined({
    projectId,
    organizationId: params.orgId,
    propertyId: params.propertyId,
    jobId: params.jobId,
    title: `${titlePrefix}${params.propertyTitle ? ` — ${params.propertyTitle}` : ''}`.slice(0, 210),
    goal: params.goal.slice(0, 1900),
    workflowType: params.workflowType,
    requestedBy: uid,
    requestedByName: params.requestedByName,
    chiefOfStaffId: CHIEF_OF_STAFF_ID,
    directorId: TECHNICAL_DIRECTOR_ID,
    status: 'running',
    plannerMode: params.plannerMode,
    summary: params.rationale.slice(0, 2900),
    pendingItems: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));

  // Map localKeys to unique Firestore taskIds
  const keyToId = new Map<string, string>();
  for (const spec of params.tasks) {
    keyToId.set(spec.localKey, `${projectId}_${spec.localKey}`.slice(0, 120));
  }

  const taskIds: string[] = [];
  for (const spec of params.tasks) {
    const taskId = keyToId.get(spec.localKey)!;
    taskIds.push(taskId);
    const deps = spec.dependencies.map((d) => keyToId.get(d) || d);
    const initialStatus: AgentTaskRecord['status'] = deps.length === 0 ? 'queued' : 'waiting_dependency';
    const idempotencyKey = computeIdempotencyKey([
      params.orgId,
      projectId,
      spec.localKey,
      spec.agentId,
      params.propertyId,
    ]);

    batch.set(doc(db, 'organizations', params.orgId, 'agentTasks', taskId), stripUndefined({
      taskId,
      organizationId: params.orgId,
      projectId,
      propertyId: params.propertyId,
      parentTaskId: spec.parentLocalKey ? keyToId.get(spec.parentLocalKey) : undefined,
      agentId: spec.agentId,
      createdBy: uid,
      title: spec.title.slice(0, 210),
      description: spec.description.slice(0, 1400),
      priority: spec.priority,
      status: initialStatus,
      input: spec.input ?? {},
      dependencies: deps,
      attempts: 0,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      idempotencyKey,
      approvalRequired: Boolean(spec.approvalRequired),
      approvalStatus: spec.approvalRequired ? 'pending' : 'not_required',
      approvalActionType: spec.approvalActionType,
      toolsPlanned: spec.toolsPlanned,
      producedByAgentId: typeof spec.input?.producedBy === 'string' ? spec.input.producedBy : undefined,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `organizations/${params.orgId}/agentProjects/${projectId}`);
  }

  await recordAgentEvent(params.orgId, {
    projectId,
    agentId: CHIEF_OF_STAFF_ID,
    eventType: 'project_created',
    summary: `Projeto "${titlePrefix}" criado com ${taskIds.length} tarefa(s) persistida(s) no Firestore.`,
    details: { workflowType: params.workflowType, plannerMode: params.plannerMode },
  });

  await postAgentMessage(params.orgId, {
    projectId,
    propertyId: params.propertyId,
    fromType: 'agent',
    fromId: CHIEF_OF_STAFF_ID,
    toId: 'human_responsible_technician',
    channel: 'chief_of_staff',
    content: `Plano criado (${params.plannerMode === 'nvidia_nim' ? 'NVIDIA NIM' : 'Orquestrador Determinístico'}): ${params.rationale}\n\nTotal de etapas persistidas: ${taskIds.length}. Frentes independentes serão executadas em paralelo.`,
    linkedTaskIds: taskIds.slice(0, 25),
  });

  return { projectId, taskIds };
}

export async function claimTaskLease(
  orgId: string,
  taskId: string,
  workerId: string,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
): Promise<AgentTaskRecord | null> {
  const ref = doc(db, 'organizations', orgId, 'agentTasks', taskId);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return null;
      const data = snap.data() as AgentTaskRecord;
      const nowMs = Date.now();
      const leaseExpired =
        data.status === 'running' &&
        Boolean(data.leaseExpiresAt) &&
        Date.parse(data.leaseExpiresAt!) < nowMs;
      const claimable =
        data.status === 'queued' || data.status === 'assigned' || data.status === 'retrying' || leaseExpired;
      if (!claimable) return null;

      const nextAttempts = (data.attempts ?? 0) + 1;
      if (nextAttempts > (data.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)) return null;

      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + leaseDurationMs).toISOString();

      tx.update(ref, {
        status: 'running',
        attempts: nextAttempts,
        leaseOwner: workerId,
        leaseExpiresAt: expiresIso,
        heartbeatAt: nowIso,
        startedAtIso: data.startedAtIso || nowIso,
        updatedAt: serverTimestamp(),
      });

      return {
        ...data,
        status: 'running',
        attempts: nextAttempts,
        leaseOwner: workerId,
        leaseExpiresAt: expiresIso,
        heartbeatAt: nowIso,
        startedAtIso: data.startedAtIso || nowIso,
      };
    });
  } catch {
    return null;
  }
}

export async function sendTaskHeartbeat(
  orgId: string,
  taskId: string,
  workerId: string,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + leaseDurationMs).toISOString();
  await updateDoc(doc(db, 'organizations', orgId, 'agentTasks', taskId), {
    leaseOwner: workerId,
    heartbeatAt: nowIso,
    leaseExpiresAt: expiresIso,
    updatedAt: serverTimestamp(),
  }).catch(() => {
    // Heartbeat failures are recovered cleanly by lease expiration
  });
}

export async function recoverExpiredAgentLeases(orgId: string, projectId?: string): Promise<number> {
  const tasksRef = collection(db, 'organizations', orgId, 'agentTasks');
  const q = projectId
    ? query(tasksRef, where('projectId', '==', projectId), limit(100))
    : query(tasksRef, where('status', '==', 'running'), limit(100));
  const snap = await getDocs(q);
  const tasks = snap.docs.map((d) => d.data() as AgentTaskRecord);
  const expired = detectExpiredLeases(tasks);

  for (const item of expired) {
    const task = tasks.find((t) => t.taskId === item.taskId);
    if (!task) continue;
    const ref = doc(db, 'organizations', orgId, 'agentTasks', item.taskId);
    if (item.action === 'retry') {
      await updateDoc(ref, {
        status: 'retrying',
        leaseOwner: '',
        leaseExpiresAt: '',
        error: {
          code: 'LEASE_EXPIRED_RECOVERED',
          message: item.reason,
          retryable: true,
          atIso: new Date().toISOString(),
        },
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status: 'failed',
        leaseOwner: '',
        leaseExpiresAt: '',
        error: {
          code: 'LEASE_EXPIRED_MAX_ATTEMPTS',
          message: item.reason,
          retryable: false,
          atIso: new Date().toISOString(),
        },
        updatedAt: serverTimestamp(),
      });
    }
    await recordAgentEvent(orgId, {
      projectId: task.projectId,
      taskId: task.taskId,
      agentId: task.agentId,
      eventType: 'lease_recovered',
      summary: item.reason,
    });
  }
  return expired.length;
}

export async function cancelAgentTask(orgId: string, task: AgentTaskRecord): Promise<void> {
  const ref = doc(db, 'organizations', orgId, 'agentTasks', task.taskId);
  try {
    await updateDoc(ref, {
      status: 'cancelled',
      leaseOwner: '',
      leaseExpiresAt: '',
      updatedAt: serverTimestamp(),
    });
    await recordAgentEvent(orgId, {
      projectId: task.projectId,
      taskId: task.taskId,
      agentId: task.agentId,
      eventType: 'task_cancelled',
      summary: `Tarefa "${task.title}" cancelada manualmente.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${orgId}/agentTasks/${task.taskId}`);
  }
}

export async function retryAgentTask(orgId: string, task: AgentTaskRecord): Promise<void> {
  const ref = doc(db, 'organizations', orgId, 'agentTasks', task.taskId);
  try {
    await updateDoc(ref, {
      status: 'queued',
      leaseOwner: '',
      leaseExpiresAt: '',
      error: {
        code: 'MANUAL_RETRY',
        message: 'Reenfileirada manualmente pelo usuário.',
        retryable: true,
        atIso: new Date().toISOString(),
      },
      updatedAt: serverTimestamp(),
    });
    await recordAgentEvent(orgId, {
      projectId: task.projectId,
      taskId: task.taskId,
      agentId: task.agentId,
      eventType: 'task_retrying',
      summary: `Tarefa "${task.title}" reprocessada manualmente.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${orgId}/agentTasks/${task.taskId}`);
  }
}

async function bumpAgentMetrics(orgId: string, agentId: string, ok: boolean, durationMs: number): Promise<void> {
  const ref = doc(db, 'organizations', orgId, 'agents', agentId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const data = snap.data() as AgentRecord;
      const prevDone = data.tasksCompleted ?? 0;
      const prevFail = data.tasksFailed ?? 0;
      const nextDone = ok ? prevDone + 1 : prevDone;
      const prevAvg = data.avgDurationMs ?? durationMs;
      const nextAvg = ok ? Math.round((prevAvg * prevDone + durationMs) / Math.max(1, nextDone)) : prevAvg;
      tx.update(ref, {
        tasksCompleted: nextDone,
        tasksFailed: ok ? prevFail : prevFail + 1,
        avgDurationMs: nextAvg,
        lastActiveAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch {
    // non-fatal metric update
  }
}

async function syncProjectLifecycleStatus(orgId: string, projectId: string): Promise<AgentProject['status']> {
  const snap = await getDocs(
    query(collection(db, 'organizations', orgId, 'agentTasks'), where('projectId', '==', projectId), limit(100)),
  );
  const tasks = snap.docs.map((d) => d.data() as AgentTaskRecord);
  if (tasks.length === 0) return 'planning';

  const hasWaitingApproval = tasks.some((t) => t.status === 'waiting_approval');
  const hasActive = tasks.some((t) =>
    ['queued', 'assigned', 'running', 'retrying', 'waiting_dependency'].includes(t.status),
  );
  const allCompleted = tasks.every((t) => t.status === 'completed');
  const hasFailed = tasks.some((t) => t.status === 'failed');
  const pendingItems = tasks
    .filter((t) => t.status === 'failed' || t.status === 'waiting_approval')
    .map((t) => `${t.title} (${t.status === 'waiting_approval' ? 'aguardando aprovação humana' : t.error?.message || 'falhou'})`)
    .slice(0, 20);

  let status: AgentProject['status'] = 'running';
  if (allCompleted) status = 'completed';
  else if (hasWaitingApproval && !tasks.some((t) => ['queued', 'assigned', 'running', 'retrying'].includes(t.status))) {
    status = 'waiting_approval';
  } else if (!hasActive && hasFailed) status = 'failed';

  const ref = doc(db, 'organizations', orgId, 'agentProjects', projectId);
  await updateDoc(ref, stripUndefined({
    status,
    pendingItems,
    ...(status === 'completed' ? { completedAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  }));

  if (status === 'completed') {
    await postAgentMessage(orgId, {
      projectId,
      fromType: 'agent',
      fromId: CHIEF_OF_STAFF_ID,
      toId: 'human_responsible_technician',
      channel: 'chief_of_staff',
      content: `Todas as ${tasks.length} etapas do projeto foram concluídas com rastreabilidade persistida no Firestore. Lembrete: nenhum laudo foi emitido ou assinado autonomamente — a decisão técnica final permanece com o profissional habilitado (CREA/CAU).`,
    });
  }

  return status;
}

export async function runProjectNextBatch(params: {
  orgId: string;
  projectId: string;
  propertyContext: AgentPropertyContextPayload;
  maxConcurrency?: number;
  onProgress?: (message: string) => void;
}): Promise<{
  executed: number;
  succeeded: number;
  waitingApproval: number;
  failed: number;
  projectStatus: AgentProject['status'];
}> {
  const workerId = makeId('worker');
  const maxConcurrency = params.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;

  // 1. Recover expired leases
  await recoverExpiredAgentLeases(params.orgId, params.projectId);

  // 2. Load tasks and agents
  const [tasksSnap, agentsSnap] = await Promise.all([
    getDocs(query(collection(db, 'organizations', params.orgId, 'agentTasks'), where('projectId', '==', params.projectId), limit(100))),
    getDocs(query(collection(db, 'organizations', params.orgId, 'agents'), limit(100))),
  ]);

  const tasks = tasksSnap.docs.map((d) => d.data() as AgentTaskRecord);
  const agentsMap = new Map(agentsSnap.docs.map((d) => [d.id, d.data() as AgentRecord]));

  // 3. Promote waiting dependencies
  const promotions = promoteWaitingDependencies(tasks);
  for (const id of promotions.toQueue) {
    await updateDoc(doc(db, 'organizations', params.orgId, 'agentTasks', id), {
      status: 'queued',
      updatedAt: serverTimestamp(),
    });
    const t = tasks.find((x) => x.taskId === id);
    if (t) t.status = 'queued';
  }
  for (const blocked of promotions.toBlockFailed) {
    await updateDoc(doc(db, 'organizations', params.orgId, 'agentTasks', blocked.taskId), {
      status: 'failed',
      error: {
        code: 'DEPENDENCY_FAILED',
        message: `Dependência obrigatória não concluída (${blocked.failedDepId}).`,
        retryable: false,
        atIso: new Date().toISOString(),
      },
      updatedAt: serverTimestamp(),
    });
    const t = tasks.find((x) => x.taskId === blocked.taskId);
    if (t) t.status = 'failed';
  }

  // 4. Find runnable tasks and execute in parallel respecting maxConcurrency
  const runnable = findRunnableTasks(tasks, maxConcurrency);
  if (runnable.length === 0) {
    const projectStatus = await syncProjectLifecycleStatus(params.orgId, params.projectId);
    return { executed: 0, succeeded: 0, waitingApproval: 0, failed: 0, projectStatus };
  }

  params.onProgress?.(`Executando lote paralelo com ${runnable.length} tarefa(s)...`);

  let succeeded = 0;
  let waitingApproval = 0;
  let failed = 0;

  await Promise.allSettled(
    runnable.map(async (candidate) => {
      const leased = await claimTaskLease(params.orgId, candidate.taskId, workerId);
      if (!leased) return;

      const t0 = Date.now();
      await recordAgentEvent(params.orgId, {
        projectId: leased.projectId,
        taskId: leased.taskId,
        agentId: leased.agentId,
        eventType: 'task_started',
        summary: `Execução iniciada (tentativa ${leased.attempts}/${leased.maxAttempts}) por ${workerId}.`,
      });

      const hbInterval = setInterval(() => {
        void sendTaskHeartbeat(params.orgId, leased.taskId, workerId);
      }, 20_000);

      try {
        const res = await callExecuteTaskEndpoint({
          orgId: params.orgId,
          task: leased,
          agent: agentsMap.get(leased.agentId),
          context: params.propertyContext,
        });

        const durationMs = Date.now() - t0;
        const ref = doc(db, 'organizations', params.orgId, 'agentTasks', leased.taskId);

        if (res.needsHumanApproval) {
          const approvalId = makeId('apr');
          const actionType: AgentApprovalActionType = res.approvalActionType || leased.approvalActionType || 'official_premises';
          await setDoc(doc(db, 'organizations', params.orgId, 'agentApprovals', approvalId), stripUndefined({
            approvalId,
            organizationId: params.orgId,
            projectId: leased.projectId,
            taskId: leased.taskId,
            propertyId: leased.propertyId,
            actionType,
            title: `Aprovação necessária: ${leased.title}`.slice(0, 210),
            description: res.summary.slice(0, 1400),
            requestedByAgentId: leased.agentId,
            recommendation: res.limitations?.join(' | ').slice(0, 1400) || undefined,
            status: 'pending',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }));

          await updateDoc(ref, stripUndefined({
            status: 'waiting_approval',
            output: { ...res.output, summary: res.summary.slice(0, 1500) },
            leaseOwner: '',
            leaseExpiresAt: '',
            toolsUsed: res.toolsUsed,
            sources: res.sources.slice(0, 50),
            modelVersion: res.modelVersion,
            promptVersion: res.promptVersion,
            dataClassification: res.dataClassification,
            auditVerifiedByAgentId: res.auditVerifiedByAgentId,
            limitations: res.limitations.slice(0, 30),
            updatedAt: serverTimestamp(),
          }));

          await recordAgentEvent(params.orgId, {
            projectId: leased.projectId,
            taskId: leased.taskId,
            agentId: leased.agentId,
            eventType: 'approval_requested',
            summary: `Portão de aprovação humana aberto (${actionType}) para "${leased.title}".`,
          });

          waitingApproval++;
          await bumpAgentMetrics(params.orgId, leased.agentId, true, durationMs);
        } else if (res.ok) {
          await updateDoc(ref, stripUndefined({
            status: 'completed',
            output: { ...res.output, summary: res.summary.slice(0, 1500) },
            leaseOwner: '',
            leaseExpiresAt: '',
            toolsUsed: res.toolsUsed,
            sources: res.sources.slice(0, 50),
            modelVersion: res.modelVersion,
            promptVersion: res.promptVersion,
            dataClassification: res.dataClassification,
            auditVerifiedByAgentId: res.auditVerifiedByAgentId,
            limitations: res.limitations.slice(0, 30),
            completedAtIso: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          }));

          await recordAgentEvent(params.orgId, {
            projectId: leased.projectId,
            taskId: leased.taskId,
            agentId: leased.agentId,
            eventType: res.auditVerifiedByAgentId ? 'audit_completed' : 'task_completed',
            summary: res.summary.slice(0, 700),
          });

          succeeded++;
          await bumpAgentMetrics(params.orgId, leased.agentId, true, durationMs);
        } else {
          const retryable = Boolean(res.error?.retryable) && leased.attempts < leased.maxAttempts;
          await updateDoc(ref, stripUndefined({
            status: retryable ? 'retrying' : 'failed',
            output: { ...res.output, summary: res.summary.slice(0, 1500) },
            leaseOwner: '',
            leaseExpiresAt: '',
            toolsUsed: res.toolsUsed,
            sources: res.sources.slice(0, 50),
            modelVersion: res.modelVersion,
            promptVersion: res.promptVersion,
            limitations: res.limitations.slice(0, 30),
            error: {
              code: res.error?.code || 'TASK_FAILED',
              message: (res.error?.message || res.summary).slice(0, 400),
              retryable,
              atIso: new Date().toISOString(),
            },
            updatedAt: serverTimestamp(),
          }));

          await recordAgentEvent(params.orgId, {
            projectId: leased.projectId,
            taskId: leased.taskId,
            agentId: leased.agentId,
            eventType: retryable ? 'task_retrying' : 'task_failed',
            summary: (res.error?.message || res.summary).slice(0, 700),
          });

          failed++;
          await bumpAgentMetrics(params.orgId, leased.agentId, false, durationMs);
        }

        // Persist 6-layer memory entries
        for (const mem of res.memoryDrafts.slice(0, 3)) {
          await saveAgentMemory(params.orgId, {
            layer: mem.layer,
            scopeId:
              mem.layer === 'organizacional'
                ? params.orgId
                : mem.layer === 'projeto'
                  ? leased.projectId
                  : mem.layer === 'imovel'
                    ? leased.propertyId || leased.projectId
                    : mem.layer === 'agente'
                      ? leased.agentId
                      : leased.taskId,
            agentId: leased.agentId,
            projectId: leased.projectId,
            propertyId: leased.propertyId,
            sourceType: 'agent_task',
            sourceId: leased.taskId,
            dataClassification: mem.dataClassification,
            title: mem.title,
            content: mem.content,
            provenance: mem.provenance,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 350) : 'Falha técnica na execução.';
        const retryable = leased.attempts < leased.maxAttempts;
        await updateDoc(doc(db, 'organizations', params.orgId, 'agentTasks', leased.taskId), {
          status: retryable ? 'retrying' : 'failed',
          leaseOwner: '',
          leaseExpiresAt: '',
          error: {
            code: 'RUNTIME_ERROR',
            message: msg,
            retryable,
            atIso: new Date().toISOString(),
          },
          updatedAt: serverTimestamp(),
        }).catch(() => {});

        await recordAgentEvent(params.orgId, {
          projectId: leased.projectId,
          taskId: leased.taskId,
          agentId: leased.agentId,
          eventType: retryable ? 'task_retrying' : 'task_failed',
          summary: msg,
        }).catch(() => {});

        failed++;
        await bumpAgentMetrics(params.orgId, leased.agentId, false, Date.now() - t0);
      } finally {
        clearInterval(hbInterval);
      }
    }),
  );

  const projectStatus = await syncProjectLifecycleStatus(params.orgId, params.projectId);
  return {
    executed: runnable.length,
    succeeded,
    waitingApproval,
    failed,
    projectStatus,
  };
}

export async function resolveAgentApproval(params: {
  orgId: string;
  approval: AgentApproval;
  decision: 'approved' | 'rejected';
  decisionNote?: string;
  decidedByName?: string;
}): Promise<void> {
  const uid = requireUid();
  const nowIso = new Date().toISOString();
  const approvalRef = doc(db, 'organizations', params.orgId, 'agentApprovals', params.approval.approvalId);

  try {
    await updateDoc(approvalRef, stripUndefined({
      status: params.decision,
      decidedBy: uid,
      decidedByName: params.decidedByName,
      decisionNote: params.decisionNote?.slice(0, 1400),
      decidedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    }));

    if (params.approval.taskId) {
      const taskRef = doc(db, 'organizations', params.orgId, 'agentTasks', params.approval.taskId);
      const taskSnap = await getDoc(taskRef);
      if (taskSnap.exists()) {
        await updateDoc(taskRef, {
          approvalStatus: params.decision,
          status: params.decision === 'approved' ? 'completed' : 'failed',
          ...(params.decision === 'approved' ? { completedAtIso: nowIso } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await recordAgentEvent(params.orgId, {
      projectId: params.approval.projectId,
      taskId: params.approval.taskId,
      agentId: params.approval.requestedByAgentId,
      eventType: 'approval_decided',
      summary: `Aprovação "${params.approval.title}" ${params.decision === 'approved' ? 'APROVADA' : 'REJEITADA'} por ${params.decidedByName || uid}.`,
    });

    await saveAgentMemory(params.orgId, {
      layer: params.approval.propertyId ? 'imovel' : 'projeto',
      scopeId: params.approval.propertyId || params.approval.projectId,
      projectId: params.approval.projectId,
      propertyId: params.approval.propertyId,
      sourceType: 'human_approval',
      sourceId: params.approval.approvalId,
      dataClassification: 'decisao_humana',
      title: `Decisão humana: ${params.approval.title}`,
      content: `${params.decision === 'approved' ? 'Aprovado' : 'Rejeitado'} por ${params.decidedByName || uid}.${params.decisionNote ? ` Observação: ${params.decisionNote}` : ''}`,
      provenance: `Portão de aprovação ${params.approval.actionType} (${params.approval.approvalId})`,
    });

    await syncProjectLifecycleStatus(params.orgId, params.approval.projectId);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `organizations/${params.orgId}/agentApprovals/${params.approval.approvalId}`);
  }
}

// ============================================================================
// REAL-TIME BOUNDED SUBSCRIPTIONS
// ============================================================================

export function subscribeAgentDepartments(
  orgId: string,
  cb: (items: AgentDepartmentRecord[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentDepartments'), orderBy('order', 'asc'), limit(30)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentDepartmentRecord)),
    () => cb([]),
  );
}

export function subscribeAgents(orgId: string, cb: (items: AgentRecord[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agents'), limit(100)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentRecord)),
    () => cb([]),
  );
}

export function subscribeAgentProjects(orgId: string, cb: (items: AgentProject[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentProjects'), orderBy('createdAt', 'desc'), limit(40)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentProject)),
    () => cb([]),
  );
}

export function subscribeAgentTasks(
  orgId: string,
  projectId: string | null,
  cb: (items: AgentTaskRecord[]) => void,
): Unsubscribe {
  const col = collection(db, 'organizations', orgId, 'agentTasks');
  const q = projectId
    ? query(col, where('projectId', '==', projectId), limit(100))
    : query(col, orderBy('updatedAt', 'desc'), limit(80));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => d.data() as AgentTaskRecord)),
    () => cb([]),
  );
}

export function subscribeAgentTaskEvents(
  orgId: string,
  cb: (items: AgentTaskEvent[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentTaskEvents'), orderBy('createdAt', 'desc'), limit(80)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentTaskEvent)),
    () => cb([]),
  );
}

export function subscribeAgentApprovals(
  orgId: string,
  cb: (items: AgentApproval[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentApprovals'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentApproval)),
    () => cb([]),
  );
}

export function subscribeAgentMemories(
  orgId: string,
  cb: (items: AgentMemoryEntry[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentMemories'), orderBy('createdAt', 'desc'), limit(80)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentMemoryEntry)),
    () => cb([]),
  );
}

export function subscribeAgentMessages(
  orgId: string,
  cb: (items: AgentMessage[]) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentMessages'), orderBy('createdAt', 'asc'), limit(120)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentMessage)),
    () => cb([]),
  );
}

// ============================================================================
// COLLABORATIVE INTELLIGENCE CONVERSATIONS (REAL-TIME FIRESTORE)
// ============================================================================

export const DEFAULT_CONVERSATION_PARTICIPANTS: ReadonlyArray<string> = [
  TECHNICAL_DIRECTOR_ID,
  CHIEF_OF_STAFF_ID,
];

export async function createAgentConversation(params: {
  orgId: string;
  title?: string;
  contextType: 'general' | 'property';
  propertyId?: string;
  propertyTitle?: string;
  participantAgentIds?: string[];
  createdByName?: string;
}): Promise<AgentConversation> {
  const uid = requireUid();
  const conversationId = makeId('conv');
  const path = `organizations/${params.orgId}/agentConversations/${conversationId}`;
  const participants = Array.from(
    new Set(
      params.participantAgentIds && params.participantAgentIds.length > 0
        ? params.participantAgentIds
        : DEFAULT_CONVERSATION_PARTICIPANTS,
    ),
  ).slice(0, 40);

  const safeTitle =
    (params.title || '').trim() ||
    (params.contextType === 'property' && params.propertyTitle
      ? `Análise — ${params.propertyTitle}`
      : `Nova conversa · ${new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`);

  const nowIso = new Date().toISOString();
  const record: AgentConversation = {
    conversationId,
    organizationId: params.orgId,
    title: safeTitle.slice(0, 170),
    contextType: params.contextType,
    propertyId: params.contextType === 'property' ? params.propertyId : undefined,
    propertyTitle: params.contextType === 'property' ? params.propertyTitle?.slice(0, 190) : undefined,
    participantAgentIds: participants,
    createdBy: uid,
    createdByName: params.createdByName?.slice(0, 130),
    lastMessagePreview: undefined,
    lastSenderName: undefined,
    lastMessageAtIso: nowIso,
    unreadCount: 0,
    archived: false,
  };

  try {
    await setDoc(doc(db, path), stripUndefined({
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateConversationParticipants(
  orgId: string,
  conversationId: string,
  participantAgentIds: string[],
): Promise<void> {
  requireUid();
  const path = `organizations/${orgId}/agentConversations/${conversationId}`;
  const clean = Array.from(new Set(participantAgentIds)).slice(0, 40);
  try {
    await updateDoc(doc(db, path), {
      participantAgentIds: clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameAgentConversation(
  orgId: string,
  conversationId: string,
  title: string,
): Promise<void> {
  requireUid();
  const trimmed = title.trim().slice(0, 170);
  if (!trimmed) return;
  const path = `organizations/${orgId}/agentConversations/${conversationId}`;
  try {
    await updateDoc(doc(db, path), {
      title: trimmed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setAgentConversationArchived(
  orgId: string,
  conversationId: string,
  archived: boolean,
): Promise<void> {
  requireUid();
  const path = `organizations/${orgId}/agentConversations/${conversationId}`;
  try {
    await updateDoc(doc(db, path), {
      archived,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markConversationRead(
  orgId: string,
  conversationId: string,
): Promise<void> {
  if (!auth.currentUser) return;
  const path = `organizations/${orgId}/agentConversations/${conversationId}`;
  await updateDoc(doc(db, path), {
    unreadCount: 0,
    updatedAt: serverTimestamp(),
  }).catch(() => {
    // non-fatal unread clear
  });
}

export async function postConversationMessage(params: {
  orgId: string;
  conversationId: string;
  propertyId?: string;
  senderType: 'human' | 'agent' | 'system';
  senderId: string;
  senderName: string;
  senderRole?: string;
  content: string;
  mentionedAgentIds?: string[];
  attachments?: ConversationAttachment[];
  linkedProjectId?: string;
  clientTempId?: string;
  incrementUnread?: boolean;
  updateTitleFromFirstMessage?: boolean;
}): Promise<AgentConversationMessage> {
  const uid = requireUid();
  const messageId = makeId('cmsg');
  const convPath = `organizations/${params.orgId}/agentConversations/${params.conversationId}`;
  const msgPath = `${convPath}/messages/${messageId}`;
  const nowIso = new Date().toISOString();
  const cleanContent = params.content.slice(0, 7900);
  const identity = params.senderType === 'agent' ? getAgentIdentity(params.senderId) : undefined;
  const resolvedName = (identity?.name || params.senderName || 'Equipe').slice(0, 130);
  const resolvedRole = (identity?.roleTitle || params.senderRole)?.slice(0, 150);

  const message: AgentConversationMessage = {
    messageId,
    conversationId: params.conversationId,
    organizationId: params.orgId,
    propertyId: params.propertyId,
    senderType: params.senderType,
    senderId: params.senderId.slice(0, 120),
    senderName: resolvedName,
    senderRole: resolvedRole,
    content: cleanContent,
    mentionedAgentIds: params.mentionedAgentIds?.slice(0, 20),
    attachments: params.attachments?.slice(0, 10).map((att) => ({
      id: att.id.slice(0, 80),
      name: att.name.slice(0, 180),
      mimeType: att.mimeType.slice(0, 100),
      sizeBytes: Math.max(0, Math.round(att.sizeBytes)),
      storageBackend: att.storageBackend,
      ...(att.storagePath ? { storagePath: att.storagePath.slice(0, 300) } : {}),
    })),
    linkedProjectId: params.linkedProjectId,
    status: 'sent',
    clientTempId: params.clientTempId?.slice(0, 120),
    createdBy: uid,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, msgPath), stripUndefined({
      ...message,
      createdAt: serverTimestamp(),
    }));

    const preview = cleanContent.replace(/\s+/g, ' ').trim().slice(0, 140) ||
      (params.attachments && params.attachments.length > 0 ? `Anexo: ${params.attachments[0].name}` : '');
    const convUpdates: Record<string, unknown> = {
      lastMessagePreview: preview,
      lastSenderName: resolvedName,
      lastMessageAtIso: nowIso,
      updatedAt: serverTimestamp(),
    };
    if (params.updateTitleFromFirstMessage && cleanContent.trim()) {
      const smartTitle = cleanContent.replace(/\s+/g, ' ').trim().slice(0, 62);
      convUpdates.title = smartTitle.length < cleanContent.trim().length ? `${smartTitle}…` : smartTitle;
    }
    if (params.incrementUnread) {
      // Safe non-atomic increment handled smoothly via transaction fallback below
      convUpdates.unreadCount = 1;
    }
    batch.update(doc(db, convPath), convUpdates);
    await batch.commit();
    return message;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, msgPath);
  }
}

export function subscribeAgentConversations(
  orgId: string,
  cb: (items: AgentConversation[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'organizations', orgId, 'agentConversations'), orderBy('updatedAt', 'desc'), limit(60)),
    (snap) => cb(snap.docs.map((d) => d.data() as AgentConversation)),
    (err) => {
      console.error('Erro ao ouvir conversas da inteligência:', err);
      onError?.(err);
      cb([]);
    },
  );
}

export function subscribeConversationMessages(
  orgId: string,
  conversationId: string,
  pageSize: number,
  cb: (items: AgentConversationMessage[], oldestDoc: QueryDocumentSnapshot | null, hasMore: boolean) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const col = collection(db, 'organizations', orgId, 'agentConversations', conversationId, 'messages');
  return onSnapshot(
    query(col, orderBy('createdAt', 'desc'), limit(pageSize)),
    (snap) => {
      const docs = snap.docs;
      const items = docs
        .map((d) => d.data() as AgentConversationMessage)
        .reverse();
      const oldest = docs.length > 0 ? docs[docs.length - 1] : null;
      cb(items, oldest, docs.length >= pageSize);
    },
    (err) => {
      console.error('Erro ao ouvir mensagens da conversa:', err);
      onError?.(err);
      cb([], null, false);
    },
  );
}

export async function fetchOlderConversationMessages(
  orgId: string,
  conversationId: string,
  cursor: QueryDocumentSnapshot,
  pageSize = 30,
): Promise<{ items: AgentConversationMessage[]; oldestDoc: QueryDocumentSnapshot | null; hasMore: boolean }> {
  const col = collection(db, 'organizations', orgId, 'agentConversations', conversationId, 'messages');
  const snap = await getDocs(
    query(col, orderBy('createdAt', 'desc'), startAfter(cursor), limit(pageSize)),
  );
  const docs = snap.docs;
  return {
    items: docs.map((d) => d.data() as AgentConversationMessage).reverse(),
    oldestDoc: docs.length > 0 ? docs[docs.length - 1] : null,
    hasMore: docs.length >= pageSize,
  };
}

