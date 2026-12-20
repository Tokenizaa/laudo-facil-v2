import {
  Activity,
  AlertTriangle,
  Bot,
  BrainCircuit,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Lock,
  MessageSquare,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserMinus,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AGENT_TALENT_CATALOG,
  HUMAN_AUTHORITY_ID,
  PERMANENT_DEPARTMENTS,
  evaluateTalentFit,
  getAgentDefinition,
} from '../agents/catalog';
import {
  bootstrapAgentOrganization,
  cancelAgentTask,
  createAgentProjectWithPlan,
  disableTalentAgent,
  fetchAgentCatalogStatus,
  hireTalentAgent,
  postAgentMessage,
  recoverExpiredAgentLeases,
  requestAgentChat,
  requestAgentPlan,
  resolveAgentApproval,
  retryAgentTask,
  runProjectNextBatch,
  subscribeAgentApprovals,
  subscribeAgentDepartments,
  subscribeAgentMemories,
  subscribeAgentMessages,
  subscribeAgentProjects,
  subscribeAgentTaskEvents,
  subscribeAgentTasks,
  subscribeAgents,
  type AgentPropertyContextPayload,
  type AgentProviderStatus,
} from '../lib/agentService';
import {
  listCalculations,
  listFindings,
  listPhotos,
  listPropertyDocuments,
  listPropertyEvidence,
  listPropertyResearchCandidates,
  listReports,
  listSamples,
} from '../lib/dataService';
import {
  AGENT_MEMORY_LAYER_LABELS,
  AGENT_STATUS_LABELS,
  AGENT_TASK_STATUS_LABELS,
  APPROVAL_ACTION_LABELS,
  DATA_CLASSIFICATION_LABELS,
  type AgentApproval,
  type AgentDepartmentId,
  type AgentDepartmentRecord,
  type AgentMemoryEntry,
  type AgentMemoryLayer,
  type AgentMessage,
  type AgentProject,
  type AgentRecord,
  type AgentStatus,
  type AgentTaskEvent,
  type AgentTaskRecord,
} from '../types/agents';
import type { MemberRole, Organization, Property, TechnicalJob } from '../types/domain';

type HubTab = 'chief' | 'org' | 'activity' | 'approvals' | 'history';

const QUICK_COMMANDS: ReadonlyArray<{
  label: string;
  workflowType: AgentProject['workflowType'];
  prompt: string;
}> = [
  {
    label: 'Avaliação completa',
    workflowType: 'full_valuation',
    prompt: 'Realize uma avaliação completa deste imóvel.',
  },
  {
    label: 'Pesquisar comparáveis',
    workflowType: 'market_research',
    prompt: 'Pesquise imóveis comparáveis e classifique a natureza dos preços coletados.',
  },
  {
    label: 'Revisar cálculos',
    workflowType: 'calculation_review',
    prompt: 'Revise os cálculos de avaliação, estatísticas e premissas pelo motor oficial.',
  },
  {
    label: 'Verificar documentação',
    workflowType: 'document_check',
    prompt: 'Verifique a documentação do dossiê e aponte pendências e inconsistências.',
  },
  {
    label: 'Auditar laudo',
    workflowType: 'report_audit',
    prompt: 'Execute auditoria independente das fontes, cálculos e consistência técnica do laudo.',
  },
  {
    label: 'Explicar pendências',
    workflowType: 'pending_explanation',
    prompt: 'Explique por que o imóvel ainda possui pendências ou bloqueios para emissão.',
  },
];

const TASK_STATUS_STYLE: Record<AgentTaskRecord['status'], string> = {
  queued: 'bg-slate-100 text-slate-700 border-slate-200',
  assigned: 'bg-sky-50 text-sky-700 border-sky-200',
  running: 'bg-blue-50 text-blue-700 border-blue-200',
  waiting_dependency: 'bg-slate-50 text-slate-500 border-slate-200',
  waiting_approval: 'bg-amber-50 text-amber-800 border-amber-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
  retrying: 'bg-amber-50 text-amber-700 border-amber-200',
};

function formatDateTime(ts: unknown): string {
  if (!ts) return '—';
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed)
      ? new Date(parsed).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : ts;
  }
  const secs = (ts as { seconds?: number })?.seconds;
  if (typeof secs === 'number') {
    return new Date(secs * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  return '—';
}

interface IntelligenceCenterViewProps {
  org: Organization;
  role: MemberRole;
  currentUserName: string;
  properties: Property[];
  jobs: TechnicalJob[];
  initialPropertyId?: string | null;
  onOpenPropertyDossier?: (property: Property) => void;
}

export function IntelligenceCenterView({
  org,
  role,
  currentUserName,
  properties,
  jobs,
  initialPropertyId,
  onOpenPropertyDossier,
}: IntelligenceCenterViewProps) {
  const canWrite = role === 'admin' || role === 'revisor' || role === 'profissional' || role === 'avaliador' || role === 'perito';
  const canApproveOrHire = role === 'admin' || role === 'revisor';

  const [tab, setTab] = useState<HubTab>('chief');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(initialPropertyId || '');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const [departments, setDepartments] = useState<AgentDepartmentRecord[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [projects, setProjects] = useState<AgentProject[]>([]);
  const [tasks, setTasks] = useState<AgentTaskRecord[]>([]);
  const [events, setEvents] = useState<AgentTaskEvent[]>([]);
  const [approvals, setApprovals] = useState<AgentApproval[]>([]);
  const [memories, setMemories] = useState<AgentMemoryEntry[]>([]);
  const [messages, setMessages] = useState<AgentMessage[]>([]);

  const [providerStatus, setProviderStatus] = useState<AgentProviderStatus | null>(null);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Chat state
  const [promptInput, setPromptInput] = useState('');
  const [suggestedWorkflow, setSuggestedWorkflow] = useState<AgentProject['workflowType'] | null>(null);

  // Org & Talent Bank filters
  const [talentQuery, setTalentQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState<AgentDepartmentId | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<AgentStatus | 'all'>('all');
  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(null);

  // Approval notes
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  // Memory layer filter
  const [memoryLayerFilter, setMemoryLayerFilter] = useState<AgentMemoryLayer | 'all'>('all');

  useEffect(() => {
    if (initialPropertyId !== undefined && initialPropertyId !== null) {
      setSelectedPropertyId(initialPropertyId);
    }
  }, [initialPropertyId]);

  // Bootstrap departments + initial agents idempotently
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        setBootstrapping(true);
        if (canWrite) {
          await bootstrapAgentOrganization(org.id);
        }
        const cat = await fetchAgentCatalogStatus(org.id);
        if (active) setProviderStatus(cat.provider);
      } catch (err) {
        if (active) {
          setBanner({
            type: 'warn',
            text: err instanceof Error ? err.message : 'Não foi possível consultar o status do provedor NVIDIA NIM.',
          });
        }
      } finally {
        if (active) setBootstrapping(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [org.id, canWrite]);

  // Real-time bounded Firestore subscriptions
  useEffect(() => {
    const unsubs = [
      subscribeAgentDepartments(org.id, setDepartments),
      subscribeAgents(org.id, setAgents),
      subscribeAgentProjects(org.id, (items) => {
        setProjects(items);
        setSelectedProjectId((prev) => prev || items[0]?.projectId || null);
      }),
      subscribeAgentTaskEvents(org.id, setEvents),
      subscribeAgentApprovals(org.id, setApprovals),
      subscribeAgentMemories(org.id, setMemories),
      subscribeAgentMessages(org.id, setMessages),
    ];
    return () => unsubs.forEach((u) => u());
  }, [org.id]);

  useEffect(() => {
    return subscribeAgentTasks(org.id, selectedProjectId, setTasks);
  }, [org.id, selectedProjectId]);

  const activeProperty = useMemo(
    () => properties.find((p) => p.id === selectedPropertyId),
    [properties, selectedPropertyId],
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.projectId === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'pending'),
    [approvals],
  );

  const agentsById = useMemo(
    () => new Map(agents.map((a) => [a.id, a])),
    [agents],
  );

  const effectiveDepartments = departments.length > 0
    ? departments
    : PERMANENT_DEPARTMENTS.map((d) => ({ ...d }));

  const effectiveAgents = useMemo<AgentRecord[]>(() => {
    if (agents.length > 0) return agents;
    return AGENT_TALENT_CATALOG.map((def) => ({
      id: def.id,
      name: def.name,
      roleTitle: def.roleTitle,
      departmentId: def.departmentId,
      reportsTo: def.reportsTo,
      mission: def.mission,
      specialties: def.specialties,
      instructions: def.instructions,
      authorizedTools: def.authorizedTools,
      accessLevel: def.accessLevel,
      successCriteria: def.successCriteria,
      limitations: def.limitations,
      version: def.version,
      status: def.defaultStatus,
      isCore: def.isCore,
      canDelegateTo: def.canDelegateTo,
      canAudit: def.canAudit,
      tasksCompleted: 0,
      tasksFailed: 0,
    }));
  }, [agents]);

  const filteredAgents = useMemo(() => {
    const q = talentQuery.trim().toLowerCase();
    return effectiveAgents.filter((ag) => {
      if (deptFilter !== 'all' && ag.departmentId !== deptFilter) return false;
      if (statusFilter !== 'all' && ag.status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${ag.name} ${ag.roleTitle} ${ag.mission} ${ag.specialties.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [effectiveAgents, deptFilter, statusFilter, talentQuery]);

  const filteredMemories = useMemo(() => {
    if (memoryLayerFilter === 'all') return memories;
    return memories.filter((m) => m.layer === memoryLayerFilter);
  }, [memories, memoryLayerFilter]);

  const loadPropertyContext = useCallback(async (propertyId?: string): Promise<AgentPropertyContextPayload> => {
    const prop = propertyId ? properties.find((p) => p.id === propertyId) : activeProperty;
    if (!prop) return {};
    const linkedJob = jobs.find((j) => j.propertyId === prop.id);
    const [docs, evs, cands] = await Promise.all([
      listPropertyDocuments(org.id, prop.id).catch(() => []),
      listPropertyEvidence(org.id, prop.id).catch(() => []),
      listPropertyResearchCandidates(org.id, prop.id).catch(() => []),
    ]);

    if (!linkedJob) {
      return { property: prop, documents: docs, evidence: evs, candidates: cands };
    }

    const [samples, calcs, findings, photos, reports] = await Promise.all([
      listSamples(org.id, linkedJob.id).catch(() => []),
      listCalculations(org.id, linkedJob.id).catch(() => []),
      listFindings(org.id, linkedJob.id).catch(() => []),
      listPhotos(org.id, linkedJob.id).catch(() => []),
      listReports(org.id, linkedJob.id).catch(() => []),
    ]);

    return {
      property: prop,
      job: linkedJob,
      documents: docs,
      evidence: evs,
      candidates: cands,
      samples,
      calculations: calcs,
      findings,
      photos,
      report: reports[0],
      hasInspectionRecord: findings.length > 0 || photos.length > 0,
    };
  }, [org.id, properties, jobs, activeProperty]);

  const handleSendChat = async () => {
    const msg = promptInput.trim();
    if (!msg) return;
    setBusyMessage('Consultando Chief of Staff...');
    setBanner(null);
    try {
      await postAgentMessage(org.id, {
        projectId: selectedProjectId || undefined,
        propertyId: activeProperty?.id,
        fromType: 'human',
        fromId: HUMAN_AUTHORITY_ID,
        toId: 'chief_of_staff',
        channel: 'chief_of_staff',
        content: msg,
      });
      const res = await requestAgentChat({
        orgId: org.id,
        message: msg,
        propertyTitle: activeProperty ? `${activeProperty.code || ''} ${activeProperty.title}`.trim() : undefined,
        summaryCounts: {
          projetosAtivos: projects.filter((p) => p.status === 'running').length,
          tarefasAguardandoAprovacao: pendingApprovals.length,
          agentesAtivos: effectiveAgents.filter((a) => a.status === 'hired').length,
        },
        recentProjects: projects.slice(0, 5).map((p) => `${p.title} (${p.status})`),
        pendingApprovals: pendingApprovals.slice(0, 5).map((a) => a.title),
      });
      setSuggestedWorkflow(res.suggestedWorkflowType);
      await postAgentMessage(org.id, {
        projectId: selectedProjectId || undefined,
        propertyId: activeProperty?.id,
        fromType: 'agent',
        fromId: 'chief_of_staff',
        toId: HUMAN_AUTHORITY_ID,
        channel: 'chief_of_staff',
        content: res.reply,
        modelVersion: res.modelVersion,
      });
      if (res.providerWarning) {
        setBanner({ type: 'warn', text: res.providerWarning });
      }
      setPromptInput('');
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao conversar com o Chief of Staff.' });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleLaunchWorkflow = async (params: {
    workflowType?: AgentProject['workflowType'];
    prompt: string;
    autoRun?: boolean;
  }) => {
    if (!canWrite) {
      setBanner({ type: 'err', text: 'Seu perfil atual possui acesso somente leitura para acionar fluxos multiagente.' });
      return;
    }
    setBusyMessage('Planejando delegação multiagente...');
    setBanner(null);
    try {
      const plan = await requestAgentPlan({
        orgId: org.id,
        prompt: params.prompt,
        workflowType: params.workflowType,
        propertyId: activeProperty?.id,
        propertyTitle: activeProperty ? `${activeProperty.code || ''} ${activeProperty.title}`.trim() : undefined,
      });
      const linkedJob = activeProperty ? jobs.find((j) => j.propertyId === activeProperty.id) : undefined;
      const created = await createAgentProjectWithPlan({
        orgId: org.id,
        goal: params.prompt,
        workflowType: plan.workflowType,
        plannerMode: plan.plannerMode,
        rationale: plan.rationale,
        tasks: plan.tasks,
        propertyId: activeProperty?.id,
        propertyTitle: activeProperty?.title,
        jobId: linkedJob?.id,
        requestedByName: currentUserName,
      });
      setSelectedProjectId(created.projectId);
      setTab('activity');
      setSuggestedWorkflow(null);
      setPromptInput('');

      if (params.autoRun) {
        setBusyMessage('Executando ondas iniciais (com paralelismo departamental)...');
        const ctx = await loadPropertyContext(activeProperty?.id);
        let rounds = 0;
        let lastStatus: AgentProject['status'] = 'running';
        while (rounds < 6) {
          const batch = await runProjectNextBatch({
            orgId: org.id,
            projectId: created.projectId,
            propertyContext: ctx,
            onProgress: (m) => setBusyMessage(m),
          });
          lastStatus = batch.projectStatus;
          if (batch.executed === 0) break;
          rounds++;
        }
        setBanner({
          type: lastStatus === 'failed' ? 'warn' : 'ok',
          text:
            lastStatus === 'waiting_approval'
              ? 'Fluxo avançou até portão(ões) de aprovação humana. Acesse a aba "Aprovações" para decidir.'
              : lastStatus === 'completed'
                ? 'Fluxo concluído com rastreabilidade persistida no Firestore.'
                : `Execução processada (${rounds} lote(s)). Estado atual: ${lastStatus}.`,
        });
      } else {
        setBanner({
          type: 'ok',
          text: `Projeto criado com ${created.taskIds.length} tarefa(s) persistida(s). Clique em "Executar próximo lote" para rodar.`,
        });
      }
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao iniciar fluxo multiagente.' });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRunNextBatch = async (runUntilPause: boolean) => {
    if (!selectedProjectId) return;
    setBusyMessage('Carregando contexto real do imóvel e executando lote...');
    setBanner(null);
    try {
      const ctx = await loadPropertyContext(activeProject?.propertyId || activeProperty?.id);
      let rounds = 0;
      let totalExecuted = 0;
      let lastStatus: AgentProject['status'] = activeProject?.status || 'running';
      do {
        const res = await runProjectNextBatch({
          orgId: org.id,
          projectId: selectedProjectId,
          propertyContext: ctx,
          onProgress: (m) => setBusyMessage(m),
        });
        totalExecuted += res.executed;
        lastStatus = res.projectStatus;
        if (res.executed === 0) break;
        rounds++;
      } while (runUntilPause && rounds < 6);
      setBanner({
        type: lastStatus === 'failed' ? 'warn' : 'ok',
        text:
          totalExecuted === 0
            ? lastStatus === 'waiting_approval'
              ? 'Nenhuma tarefa pronta agora: aguardando aprovação humana na aba "Aprovações".'
              : 'Nenhuma tarefa elegível para execução imediata neste projeto.'
            : `${totalExecuted} tarefa(s) executada(s) em ${rounds} lote(s). Estado do projeto: ${lastStatus}.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao executar lote.' });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleRecoverLeases = async () => {
    setBusyMessage('Verificando leases expirados...');
    try {
      const count = await recoverExpiredAgentLeases(org.id, selectedProjectId || undefined);
      setBanner({
        type: 'ok',
        text: count > 0
          ? `${count} tarefa(s) com lease expirado foram recuperadas para retomada.`
          : 'Nenhum lease expirado encontrado.',
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao recuperar leases.' });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleApprovalDecision = async (approval: AgentApproval, decision: 'approved' | 'rejected') => {
    if (!canApproveOrHire) return;
    setBusyMessage(decision === 'approved' ? 'Registrando aprovação humana...' : 'Registrando rejeição humana...');
    try {
      await resolveAgentApproval({
        orgId: org.id,
        approval,
        decision,
        decisionNote: decisionNotes[approval.approvalId],
        decidedByName: currentUserName,
      });
      setBanner({
        type: 'ok',
        text: `Decisão "${decision === 'approved' ? 'Aprovado' : 'Rejeitado'}" registrada com trilha de auditoria e memória humana.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao registrar decisão humana.' });
    } finally {
      setBusyMessage(null);
    }
  };

  const handleHireOrDisable = async (agent: AgentRecord, action: 'hire' | 'disable') => {
    if (!canApproveOrHire) return;
    setBusyMessage(action === 'hire' ? `Contratando ${agent.name}...` : `Desativando ${agent.name}...`);
    try {
      if (action === 'hire') {
        await hireTalentAgent(org.id, agent.id, currentUserName);
        setBanner({ type: 'ok', text: `${agent.name} ativado e autorizado na organização.` });
      } else {
        await disableTalentAgent(org.id, agent.id, currentUserName);
        setBanner({ type: 'warn', text: `${agent.name} desativado. Histórico e execuções anteriores preservados.` });
      }
    } catch (err) {
      setBanner({ type: 'err', text: err instanceof Error ? err.message : 'Falha ao atualizar status do agente.' });
    } finally {
      setBusyMessage(null);
    }
  };

  const activeTasksCounts = useMemo(() => {
    const counts = { total: tasks.length, completed: 0, running: 0, queued: 0, waitingApproval: 0, failed: 0 };
    for (const t of tasks) {
      if (t.status === 'completed') counts.completed++;
      else if (t.status === 'running') counts.running++;
      else if (t.status === 'queued' || t.status === 'assigned' || t.status === 'retrying') counts.queued++;
      else if (t.status === 'waiting_approval') counts.waitingApproval++;
      else if (t.status === 'failed') counts.failed++;
    }
    return counts;
  }, [tasks]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <BrainCircuit className="h-5 w-5 text-blue-700" />
            <h1 className="text-xl font-semibold text-slate-900">Central de Inteligência</h1>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
              Sistema Multiagente
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Direção técnica, Chief of Staff, Orquestrador Global e 7 departamentos integrados aos motores reais do Laudo Fácil V2.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
            <Building2 className="h-3.5 w-3.5 text-slate-500" />
            <select
              aria-label="Imóvel em contexto"
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              className="bg-transparent text-slate-800 focus:outline-none max-w-[220px]"
            >
              <option value="">Organização (geral)</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ? `${p.code} — ` : ''}{p.title}
                </option>
              ))}
            </select>
          </div>

          {activeProperty && onOpenPropertyDossier && (
            <button
              type="button"
              onClick={() => onOpenPropertyDossier(activeProperty)}
              className="text-xs font-medium px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Abrir dossiê
            </button>
          )}
        </div>
      </div>

      {/* Infrastructure & Provider transparency strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className={`flex items-center justify-between px-3 py-2 rounded-md border ${
          providerStatus?.configured
            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
            : 'bg-amber-50/70 border-amber-200 text-amber-900'
        }`}>
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 shrink-0" />
            <span>
              <strong>Provedor IA:</strong> NVIDIA NIM ({providerStatus?.primaryModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b'})
              {providerStatus?.configured
                ? ' — ativo'
                : ' — NVIDIA_API_KEY ausente (execução com motores determinísticos reais)'}
            </span>
          </div>
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/80 border border-current/20 shrink-0 ml-2">
            Sem Gemini
          </span>
        </div>

        <div className="flex items-center gap-2 px-3 py-2 rounded-md border border-slate-200 bg-slate-50 text-slate-700">
          <Lock className="h-4 w-4 shrink-0 text-slate-500" />
          <span>
            <strong>Fila persistente:</strong> Firestore (retomável após recarregar/fechar; sem worker contínuo 24/7 no plano serverless atual).
          </span>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div className={`px-3 py-2 rounded-md border text-xs flex items-center justify-between ${
          banner.type === 'ok'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
            : banner.type === 'warn'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
        }`}>
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="ml-3 text-current opacity-70 hover:opacity-100 cursor-pointer">
            Fechar
          </button>
        </div>
      )}

      {busyMessage && (
        <div className="px-3 py-2 rounded-md border border-blue-200 bg-blue-50 text-blue-800 text-xs flex items-center gap-2">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          <span>{busyMessage}</span>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {([
          { key: 'chief', label: 'Chief of Staff', icon: MessageSquare, badge: 0 },
          { key: 'org', label: 'Organização & Talentos', icon: Network, badge: effectiveAgents.filter((a) => a.status === 'hired').length },
          { key: 'activity', label: 'Atividade & Tarefas', icon: Activity, badge: activeTasksCounts.total },
          { key: 'approvals', label: 'Aprovações', icon: ShieldAlert, badge: pendingApprovals.length },
          { key: 'history', label: 'Histórico & Memória', icon: History, badge: memories.length },
        ] as const).map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-blue-700 text-blue-800 bg-blue-50/40'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
              {t.badge > 0 && (
                <span className={`px-1.5 py-0.2 rounded text-[10px] ${
                  t.key === 'approvals' ? 'bg-amber-200 text-amber-900 font-semibold' : 'bg-slate-200 text-slate-700'
                }`}>
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHIEF OF STAFF */}
      {tab === 'chief' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 flex flex-col bg-white border border-slate-200 rounded-lg overflow-hidden min-h-[440px]">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-800">
                Canal Executivo — Chief of Staff
              </div>
              <span className="text-[11px] text-slate-500">
                {activeProperty ? `Imóvel: ${activeProperty.code || activeProperty.title}` : 'Contexto organizacional'}
              </span>
            </div>

            <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[420px]">
              {messages.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center space-y-2">
                  <BrainCircuit className="h-7 w-7 mx-auto text-slate-300" />
                  <p>Envie uma instrução ao Chief of Staff ou acione um fluxo rápido ao lado.</p>
                  <p className="text-[11px]">
                    Exemplo: &ldquo;Realize uma avaliação completa deste imóvel.&rdquo;
                  </p>
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.messageId}
                    className={`flex ${m.fromType === 'human' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-lg px-3 py-2 text-xs whitespace-pre-wrap border ${
                        m.fromType === 'human'
                          ? 'bg-blue-700 text-white border-blue-800'
                          : 'bg-slate-50 text-slate-800 border-slate-200'
                      }`}
                    >
                      <div className={`text-[10px] mb-1 font-medium ${m.fromType === 'human' ? 'text-blue-100' : 'text-slate-500'}`}>
                        {m.fromType === 'human' ? currentUserName : `Chief of Staff${m.modelVersion ? ` • ${m.modelVersion}` : ''}`}
                        {' • '}
                        {formatDateTime(m.createdAt)}
                      </div>
                      <div>{m.content}</div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-3 border-t border-slate-200 bg-slate-50 space-y-2">
              <textarea
                rows={2}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Descreva o que deseja que a organização de agentes execute..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busyMessage) || !promptInput.trim() || !canWrite}
                    onClick={handleSendChat}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Conversar
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyMessage) || !promptInput.trim() || !canWrite}
                    onClick={() => handleLaunchWorkflow({ prompt: promptInput.trim(), autoRun: true })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Criar e executar plano
                  </button>
                </div>
                {suggestedWorkflow && (
                  <button
                    type="button"
                    disabled={Boolean(busyMessage) || !canWrite}
                    onClick={() =>
                      handleLaunchWorkflow({
                        workflowType: suggestedWorkflow,
                        prompt: `Execute o fluxo ${suggestedWorkflow} conforme conversa com o Chief of Staff.`,
                        autoRun: true,
                      })
                    }
                    className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    Acionar fluxo sugerido ({suggestedWorkflow}) →
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Quick Workflow Triggers */}
          <div className="space-y-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
              <div className="text-xs font-semibold text-slate-800">Fluxos rápidos</div>
              <p className="text-[11px] text-slate-500">
                Cada fluxo persiste tarefas no Firestore, executa frentes paralelas independentes e abre portões de aprovação humana quando necessário.
              </p>
              <div className="space-y-1.5 pt-1">
                {QUICK_COMMANDS.map((cmd) => (
                  <button
                    key={cmd.workflowType}
                    type="button"
                    disabled={Boolean(busyMessage) || !canWrite}
                    onClick={() =>
                      handleLaunchWorkflow({
                        workflowType: cmd.workflowType,
                        prompt: cmd.prompt,
                        autoRun: true,
                      })
                    }
                    className="w-full text-left px-3 py-2 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 text-xs text-slate-800 font-medium transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {cmd.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
              <div className="font-semibold text-slate-800">Governança permanente</div>
              <ul className="space-y-1 text-[11px] text-slate-600 list-disc pl-4">
                <li>Nível 1: Responsável Técnico Humano (CREA/CAU)</li>
                <li>Nível 2: Diretor Técnico de IA</li>
                <li>Nível 3: Chief of Staff</li>
                <li>Nível 4: Orquestrador Global (serviço interno)</li>
                <li>7 Departamentos + Auditoria Independente (D07)</li>
                <li>Emissão e assinatura sempre humanas</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ORGANIZAÇÃO & BANCO DE TALENTOS */}
      {tab === 'org' && (
        <div className="space-y-4">
          {/* Org Chart Summary */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Organograma hierárquico permanente</h2>
              <span className="text-[11px] text-slate-500">
                {effectiveAgents.filter((a) => a.status === 'hired').length} ativo(s) •{' '}
                {effectiveAgents.filter((a) => a.status === 'available').length} no banco de talentos •{' '}
                {effectiveAgents.filter((a) => a.status === 'disabled').length} desativado(s)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded border border-slate-900 bg-slate-900 text-white">
                <div className="text-[10px] uppercase tracking-wider text-slate-300">Nível 1 — Autoridade</div>
                <div className="font-semibold mt-0.5">Responsável Técnico Humano</div>
              </div>
              <div className="p-2.5 rounded border border-blue-200 bg-blue-50 text-blue-950">
                <div className="text-[10px] uppercase tracking-wider text-blue-700">Nível 2 — Direção</div>
                <div className="font-semibold mt-0.5">Diretor Técnico de IA</div>
              </div>
              <div className="p-2.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-950">
                <div className="text-[10px] uppercase tracking-wider text-indigo-700">Nível 3 — Coordenação</div>
                <div className="font-semibold mt-0.5">Chief of Staff</div>
              </div>
              <div className="p-2.5 rounded border border-slate-300 bg-slate-100 text-slate-900">
                <div className="text-[10px] uppercase tracking-wider text-slate-600">Nível 4 — Infraestrutura</div>
                <div className="font-semibold mt-0.5">Orquestrador Global (serviço)</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
              {effectiveDepartments.filter((d) => d.id !== 'executive').map((dept) => {
                const deptAgents = effectiveAgents.filter((a) => a.departmentId === dept.id);
                const hiredCount = deptAgents.filter((a) => a.status === 'hired').length;
                return (
                  <button
                    key={dept.id}
                    type="button"
                    onClick={() => setDeptFilter(deptFilter === dept.id ? 'all' : dept.id)}
                    className={`text-left p-2.5 rounded-md border text-xs transition-colors cursor-pointer ${
                      deptFilter === dept.id
                        ? 'border-blue-600 bg-blue-50'
                        : 'border-slate-200 bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-blue-700">{dept.code}</span>
                      <span className="text-[10px] text-slate-500">{hiredCount}/{deptAgents.length} ativos</span>
                    </div>
                    <div className="font-medium text-slate-900 mt-0.5">{dept.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{dept.description}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Talent Bank Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap gap-2 items-center">
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px] border border-slate-200 rounded-md px-2.5 py-1.5 bg-slate-50">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={talentQuery}
                onChange={(e) => setTalentQuery(e.target.value)}
                placeholder="Buscar no banco de talentos (ex.: rural, regressão, ABNT, patologia)..."
                className="w-full bg-transparent text-xs focus:outline-none"
              />
            </div>

            <select
              aria-label="Filtrar por departamento"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value as AgentDepartmentId | 'all')}
              className="text-xs border border-slate-200 rounded-md px-2 py-1.5 bg-white"
            >
              <option value="all">Todos departamentos</option>
              {effectiveDepartments.map((d) => (
                <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
              ))}
            </select>

            <select
              aria-label="Filtrar por status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as AgentStatus | 'all')}
              className="text-xs border border-slate-200 rounded-md px-2 py-1.5 bg-white"
            >
              <option value="all">Todos os status</option>
              <option value="hired">Contratados e ativos</option>
              <option value="available">Banco de talentos (disponíveis)</option>
              <option value="disabled">Desativados</option>
            </select>
          </div>

          {/* Agent Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredAgents.map((ag) => {
              const expanded = expandedAgentId === ag.id;
              const def = getAgentDefinition(ag.id);
              const fit = talentQuery.trim() && def
                ? evaluateTalentFit(def, talentQuery.split(/\s+/).filter(Boolean))
                : null;
              return (
                <div key={ag.id} className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900">{ag.name}</span>
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                          ag.status === 'hired'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : ag.status === 'disabled'
                              ? 'bg-slate-100 text-slate-500 border-slate-200'
                              : 'bg-sky-50 text-sky-700 border-sky-200'
                        }`}>
                          {AGENT_STATUS_LABELS[ag.status]}
                        </span>
                        {ag.canAudit && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                            Auditor D07
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600">{ag.roleTitle}</div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {canApproveOrHire && ag.status !== 'hired' && (
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => handleHireOrDisable(ag, 'hire')}
                          className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded bg-blue-700 text-white hover:bg-blue-800 cursor-pointer"
                        >
                          <UserCheck className="h-3 w-3" />
                          Contratar
                        </button>
                      )}
                      {canApproveOrHire && ag.status === 'hired' && !ag.isCore && (
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => handleHireOrDisable(ag, 'disable')}
                          className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <UserMinus className="h-3 w-3" />
                          Desativar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedAgentId(expanded ? null : ag.id)}
                        className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
                        aria-label="Ver ficha técnica do agente"
                      >
                        {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600">{ag.mission}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>Reporta a: <strong className="text-slate-700">{ag.reportsTo}</strong></span>
                    <span>Concluídas: {ag.tasksCompleted} • Falhas: {ag.tasksFailed}</span>
                    {fit && fit.score > 0 && (
                      <span className="text-blue-700 font-medium">Aderência: {fit.score}%</span>
                    )}
                  </div>

                  {expanded && (
                    <div className="pt-2 border-t border-slate-100 space-y-2 text-[11px] text-slate-700">
                      <div>
                        <strong>Instruções:</strong> {ag.instructions}
                      </div>
                      <div>
                        <strong>Ferramentas autorizadas:</strong>{' '}
                        {ag.authorizedTools.length > 0 ? ag.authorizedTools.join(', ') : 'Nenhuma ferramenta direta'}
                      </div>
                      <div>
                        <strong>Critérios de sucesso:</strong>
                        <ul className="list-disc pl-4 mt-0.5 text-slate-600">
                          {ag.successCriteria.map((s) => <li key={s}>{s}</li>)}
                        </ul>
                      </div>
                      <div>
                        <strong>Limitações:</strong>
                        <ul className="list-disc pl-4 mt-0.5 text-slate-600">
                          {ag.limitations.map((l) => <li key={l}>{l}</li>)}
                        </ul>
                      </div>
                      <div className="text-slate-400">
                        Versão {ag.version} • Nível de acesso: {ag.accessLevel}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: ATIVIDADE & TAREFAS */}
      {tab === 'activity' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Selecionar projeto multiagente"
                value={selectedProjectId || ''}
                onChange={(e) => setSelectedProjectId(e.target.value || null)}
                className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white max-w-[340px]"
              >
                {projects.length === 0 ? (
                  <option value="">Nenhum projeto registrado</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.title} [{p.status}]
                    </option>
                  ))
                )}
              </select>

              {activeProject && (
                <span className="text-[11px] text-slate-500">
                  Planejador: {activeProject.plannerMode === 'nvidia_nim' ? 'NVIDIA NIM' : 'Determinístico'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(busyMessage) || !selectedProjectId || !canWrite}
                onClick={() => handleRunNextBatch(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                Executar próximo lote
              </button>
              <button
                type="button"
                disabled={Boolean(busyMessage) || !selectedProjectId || !canWrite}
                onClick={() => handleRunNextBatch(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Executar pendentes
              </button>
              <button
                type="button"
                disabled={Boolean(busyMessage) || !canWrite}
                onClick={handleRecoverLeases}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-900 text-xs font-medium hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Recuperar leases
              </button>
            </div>
          </div>

          {/* KPI Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500 text-[11px]">Total</div>
              <div className="text-lg font-semibold text-slate-900">{activeTasksCounts.total}</div>
            </div>
            <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500 text-[11px]">Concluídas</div>
              <div className="text-lg font-semibold text-emerald-700">{activeTasksCounts.completed}</div>
            </div>
            <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500 text-[11px]">Em execução / fila</div>
              <div className="text-lg font-semibold text-blue-700">{activeTasksCounts.running + activeTasksCounts.queued}</div>
            </div>
            <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500 text-[11px]">Aprovação humana</div>
              <div className="text-lg font-semibold text-amber-700">{activeTasksCounts.waitingApproval}</div>
            </div>
            <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500 text-[11px]">Falhas</div>
              <div className="text-lg font-semibold text-rose-700">{activeTasksCounts.failed}</div>
            </div>
          </div>

          {/* Tasks list */}
          <div className="space-y-2">
            {tasks.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
                Nenhuma tarefa persistida ainda. Inicie um fluxo na aba &ldquo;Chief of Staff&rdquo;.
              </div>
            ) : (
              tasks.map((t) => {
                const ag = agentsById.get(t.agentId);
                return (
                  <div key={t.taskId} className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{t.title}</span>
                          <span className={`text-[10px] font-medium px-2 py-0.5 rounded border ${TASK_STATUS_STYLE[t.status]}`}>
                            {AGENT_TASK_STATUS_LABELS[t.status]}
                          </span>
                          <span className="text-[10px] text-slate-500 uppercase">{t.priority}</span>
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5">
                          Agente: <strong>{ag?.name || t.agentId}</strong> • Tentativas: {t.attempts}/{t.maxAttempts}
                          {t.dependencies.length > 0 && ` • Depende de ${t.dependencies.length} etapa(s)`}
                        </div>
                      </div>

                      {canWrite && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(t.status === 'failed' || t.status === 'retrying') && (
                            <button
                              type="button"
                              onClick={() => retryAgentTask(org.id, t)}
                              className="text-[11px] font-medium px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Reprocessar
                            </button>
                          )}
                          {['queued', 'assigned', 'waiting_dependency', 'retrying'].includes(t.status) && (
                            <button
                              type="button"
                              onClick={() => cancelAgentTask(org.id, t)}
                              className="text-[11px] font-medium px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-600">{t.description}</p>

                    {typeof t.output?.summary === 'string' && (
                      <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px] text-slate-800 whitespace-pre-wrap">
                        {t.output.summary}
                      </div>
                    )}

                    {t.error?.message && (
                      <div className="p-2 rounded bg-rose-50 border border-rose-200 text-[11px] text-rose-800 flex items-start gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>{t.error.message}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                      <span>Idempotência: {t.idempotencyKey}</span>
                      {t.toolsUsed && t.toolsUsed.length > 0 && <span>Ferramentas: {t.toolsUsed.join(', ')}</span>}
                      {t.modelVersion && <span>Modelo: {t.modelVersion}</span>}
                      {t.leaseOwner && <span>Lease: {t.leaseOwner}</span>}
                      {t.auditVerifiedByAgentId && <span>Auditado por: {t.auditVerifiedByAgentId}</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 4: APROVAÇÕES HUMANAS */}
      {tab === 'approvals' && (
        <div className="space-y-3">
          {!canApproveOrHire && (
            <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>Apenas usuários com papel <strong>Admin</strong> ou <strong>Revisor</strong> podem aprovar ou rejeitar portões críticos.</span>
            </div>
          )}

          {approvals.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-xs text-slate-500">
              Nenhuma aprovação humana pendente ou registrada.
            </div>
          ) : (
            approvals.map((apr) => (
              <div key={apr.approvalId} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900">{apr.title}</span>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded border ${
                        apr.status === 'pending'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : apr.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}>
                        {apr.status === 'pending' ? 'Pendente' : apr.status === 'approved' ? 'Aprovado' : 'Rejeitado'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Tipo: {APPROVAL_ACTION_LABELS[apr.actionType]} • Solicitado por: {apr.requestedByAgentId}
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">{formatDateTime(apr.createdAt)}</span>
                </div>

                <p className="text-xs text-slate-700 whitespace-pre-wrap">{apr.description}</p>

                {apr.recommendation && (
                  <div className="text-[11px] p-2 rounded bg-slate-50 border border-slate-200 text-slate-600">
                    <strong>Pontos de atenção:</strong> {apr.recommendation}
                  </div>
                )}

                {apr.status === 'pending' && canApproveOrHire && (
                  <div className="space-y-2 pt-1">
                    <input
                      type="text"
                      value={decisionNotes[apr.approvalId] || ''}
                      onChange={(e) => setDecisionNotes((prev) => ({ ...prev, [apr.approvalId]: e.target.value }))}
                      placeholder="Justificativa técnica opcional para trilha de auditoria..."
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={() => handleApprovalDecision(apr, 'approved')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Aprovar
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={() => handleApprovalDecision(apr, 'rejected')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-rose-300 bg-rose-50 text-rose-800 text-xs font-medium hover:bg-rose-100 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Rejeitar
                      </button>
                    </div>
                  </div>
                )}

                {apr.status !== 'pending' && (
                  <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    <span>
                      Decidido por <strong>{apr.decidedByName || apr.decidedBy}</strong> em {formatDateTime(apr.decidedAtIso)}
                      {apr.decisionNote ? ` — "${apr.decisionNote}"` : ''}
                    </span>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 5: HISTÓRICO & MEMÓRIA */}
      {tab === 'history' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Memória persistente (6 camadas)</h2>
              <select
                aria-label="Filtrar camada de memória"
                value={memoryLayerFilter}
                onChange={(e) => setMemoryLayerFilter(e.target.value as AgentMemoryLayer | 'all')}
                className="text-[11px] border border-slate-200 rounded px-2 py-1 bg-white"
              >
                <option value="all">Todas camadas</option>
                {(Object.keys(AGENT_MEMORY_LAYER_LABELS) as AgentMemoryLayer[]).map((layer) => (
                  <option key={layer} value={layer}>{AGENT_MEMORY_LAYER_LABELS[layer]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {filteredMemories.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center">Nenhum registro de memória nesta camada.</div>
              ) : (
                filteredMemories.map((mem) => (
                  <div key={mem.memoryId} className="p-2.5 rounded border border-slate-200 bg-slate-50 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                      <span className="font-semibold text-blue-700">{AGENT_MEMORY_LAYER_LABELS[mem.layer]}</span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {DATA_CLASSIFICATION_LABELS[mem.dataClassification]}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-900">{mem.title}</div>
                    <div className="text-[11px] text-slate-700 whitespace-pre-wrap">{mem.content}</div>
                    <div className="text-[10px] text-slate-500">{mem.provenance} • {formatDateTime(mem.createdAt)}</div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Trilha imutável de eventos</h2>
            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {events.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center">Nenhum evento registrado ainda.</div>
              ) : (
                events.map((ev) => (
                  <div key={ev.eventId} className="p-2.5 rounded border border-slate-200 bg-white space-y-1">
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span className="font-semibold text-slate-700">{ev.eventType}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatDateTime(ev.createdAt)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-800">{ev.summary}</div>
                    <div className="text-[10px] text-slate-400">Agente: {ev.agentId}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {bootstrapping && (
        <div className="text-[11px] text-slate-400">Inicializando estrutura organizacional no Firestore...</div>
      )}
    </div>
  );
}
