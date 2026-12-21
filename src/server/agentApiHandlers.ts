import {
  AGENT_TALENT_CATALOG,
  CHIEF_OF_STAFF_ID,
  PERMANENT_DEPARTMENTS,
  getAgentDefinition,
} from '../agents/catalog';
import { buildAgentSystemInstruction } from '../agents/agentConstitution';
import {
  buildWorkflowPlan,
  detectWorkflowTypeFromPrompt,
  verifyAgentTaskAuthorization,
} from '../agents/orchestratorEngine';
import type {
  AgentMemoryLayer,
  AgentProject,
  AgentRecord,
  AgentToolId,
  DataClassification,
  PlannedTaskSpec,
} from '../types/agents';
import {
  callNvidiaAgentModel,
  getNvidiaProviderInfo,
} from './agentNvidiaClient';
import {
  runAuthorizedAgentTool,
  type AgentToolContextSnapshot,
  type AgentToolExecutionResult,
} from './agentTools';

export const AGENT_SYSTEM_PROMPT_VERSION = 'multiagent-ptbr-v2.0.0';

const BASE_GUARDRAILS = [
  'Você integra o sistema operacional multiagente do Laudo Fácil V2 (BaseTécnica), especializado em engenharia de avaliações (ABNT NBR 14653) e vistorias/perícias (ABNT NBR 13752).',
  'REGRAS INEGOCIÁVEIS:',
  '1. Utilize EXCLUSIVAMENTE os dados, resultados de ferramentas e evidências fornecidos nesta requisição.',
  '2. NUNCA invente imóveis, preços, anúncios, áreas, coordenadas, matrículas, vistorias, datas, estatísticas ou textos literais de normas ABNT.',
  '3. Diferencie explicitamente "dado original", "dado extraído", "dado normalizado", "resultado calculado", "recomendação da IA" e "decisão humana".',
  '4. Diferencie sempre preço anunciado, valor efetivamente transacionado, valor fiscal/cadastral, estimativa e informação fornecida pelo usuário.',
  '5. NUNCA emita, assine ou aprove laudos finais autonomamente; indique claramente quando aprovação humana do responsável técnico (CREA/CAU) é obrigatória.',
  '6. Responda em português brasileiro profissional, claro, acessível e preciso. Use linguagem técnica nos relatórios quando necessário, mas explique os termos ao conversar com o usuário.',
].join('\n');

function sanitizeString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function sanitizeStringList(value: unknown, maxItems: number, maxLen = 180): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, maxLen))
    .slice(0, maxItems);
}

const VALID_TOOL_IDS = new Set<AgentToolId>([
  'searchMarketEvidence',
  'listMarketProviders',
  'analyzeComparable',
  'normalizeMarketData',
  'geocodeProperty',
  'analyzePropertyDocument',
  'inspectDossierCompleteness',
  'calculateValuation',
  'reviewCalculation',
  'checkTechnicalCompliance',
  'analyzeInspectionEvidence',
  'prepareTechnicalReport',
  'auditValuation',
  'retrieveGroundedEvidence',
]);

function sanitizeToolList(value: unknown): AgentToolId[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is AgentToolId => typeof item === 'string' && VALID_TOOL_IDS.has(item as AgentToolId));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export interface AgentPlanResponse {
  workflowType: AgentProject['workflowType'];
  plannerMode: 'nvidia_nim' | 'deterministic_workflow';
  modelVersion: string;
  promptVersion: string;
  rationale: string;
  providerWarning?: string;
  tasks: PlannedTaskSpec[];
}

export async function handleAgentsCatalog(): Promise<{
  constitutionVersion: string;
  departments: typeof PERMANENT_DEPARTMENTS;
  catalog: typeof AGENT_TALENT_CATALOG;
  provider: ReturnType<typeof getNvidiaProviderInfo>;
}> {
  return {
    constitutionVersion: '1.0.0',
    departments: PERMANENT_DEPARTMENTS,
    catalog: AGENT_TALENT_CATALOG,
    provider: getNvidiaProviderInfo(),
  };
}

export async function handleAgentsPlan(body: Record<string, unknown>): Promise<{
  status: number;
  payload: AgentPlanResponse | { error: string };
}> {
  const prompt = sanitizeString(body.prompt, 4000);
  if (!prompt) {
    return { status: 400, payload: { error: 'Informe uma solicitação para planejamento multiagente.' } };
  }

  const propertyId = sanitizeString(body.propertyId, 128) || undefined;
  const propertyTitle = sanitizeString(body.propertyTitle, 200) || undefined;
  const requestedWorkflow = sanitizeString(body.workflowType, 60) as AgentProject['workflowType'] | '';
  const allowedWorkflows: ReadonlyArray<AgentProject['workflowType']> = [
    'full_valuation',
    'market_research',
    'calculation_review',
    'document_check',
    'report_audit',
    'pending_explanation',
  ];

  const workflowType = allowedWorkflows.includes(requestedWorkflow as AgentProject['workflowType'])
    ? (requestedWorkflow as AgentProject['workflowType'])
    : detectWorkflowTypeFromPrompt(prompt);

  const tasks = buildWorkflowPlan({
    workflowType,
    propertyId,
    propertyTitle,
    userPrompt: prompt,
  });

  const provider = getNvidiaProviderInfo();
  let plannerMode: 'nvidia_nim' | 'deterministic_workflow' = 'deterministic_workflow';
  let modelVersion = 'deterministic-orchestrator-v1';
  let rationale = `Plano estruturado deterministicamente pelo Orquestrador Global para o fluxo "${workflowType}" com ${tasks.length} etapa(s), respeitando dependências e portões de aprovação humana.`;
  let providerWarning: string | undefined;

  if (provider.configured) {
    const aiRes = await callNvidiaAgentModel({
      systemInstruction: `${BASE_GUARDRAILS}\n${buildAgentSystemInstruction(getAgentDefinition(CHIEF_OF_STAFF_ID)!)}\nVocê está planejando a delegação. Explique a ordem de trabalho em linguagem simples e não afirme que as etapas foram executadas.`,
      userPrompt: JSON.stringify({
        solicitacao: prompt,
        imovel: propertyTitle || propertyId || 'não especificado',
        fluxoDetectado: workflowType,
        etapasPlanejadas: tasks.map((t) => ({
          key: t.localKey,
          agente: t.agentId,
          titulo: t.title,
          dependencias: t.dependencies,
          ferramentas: t.toolsPlanned,
        })),
        instrucao: 'Retorne JSON com {"rationale": "explicação técnica concisa em português (máx 450 caracteres) sobre ordem, frentes paralelas e aprovações humanas necessárias"}.',
      }),
      expectJson: true,
      timeoutMs: 14_000,
    });

    if (aiRes.status === 'success' && aiRes.parsedJson && typeof aiRes.parsedJson.rationale === 'string') {
      plannerMode = 'nvidia_nim';
      modelVersion = aiRes.model || provider.primaryModel;
      rationale = sanitizeString(aiRes.parsedJson.rationale, 800);
    } else {
      providerWarning = aiRes.error || 'NVIDIA NIM indisponível no momento; plano determinístico aplicado.';
    }
  } else {
    providerWarning = 'NVIDIA_API_KEY não configurada no servidor; plano estruturado deterministicamente pelo Orquestrador Global.';
  }

  return {
    status: 200,
    payload: {
      workflowType,
      plannerMode,
      modelVersion,
      promptVersion: AGENT_SYSTEM_PROMPT_VERSION,
      rationale,
      providerWarning,
      tasks,
    },
  };
}

export interface AgentExecuteTaskResponse {
  ok: boolean;
  summary: string;
  output: Record<string, unknown>;
  toolsUsed: AgentToolId[];
  sources: string[];
  limitations: string[];
  modelVersion: string;
  promptVersion: string;
  dataClassification: DataClassification;
  needsHumanApproval: boolean;
  approvalActionType?: string;
  auditVerifiedByAgentId?: string;
  memoryDrafts: Array<{
    layer: AgentMemoryLayer;
    dataClassification: DataClassification;
    title: string;
    content: string;
    provenance: string;
  }>;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}

function buildAgentRecordForAuth(rawAgent: unknown, fallbackAgentId: string): AgentRecord | undefined {
  if (isPlainObject(rawAgent) && typeof rawAgent.id === 'string') {
    const def = getAgentDefinition(rawAgent.id);
    const status = rawAgent.status === 'hired' || rawAgent.status === 'disabled' || rawAgent.status === 'available'
      ? rawAgent.status
      : def?.defaultStatus ?? 'available';
    const authorizedTools = Array.isArray(rawAgent.authorizedTools)
      ? sanitizeToolList(rawAgent.authorizedTools)
      : def?.authorizedTools ?? [];
    if (!def && typeof rawAgent.name !== 'string') return undefined;
    return {
      id: rawAgent.id,
      name: def?.name || sanitizeString(rawAgent.name, 140) || rawAgent.id,
      roleTitle: sanitizeString(rawAgent.roleTitle, 180) || def?.roleTitle || 'Agente',
      departmentId: (def?.departmentId ?? 'executive'),
      reportsTo: sanitizeString(rawAgent.reportsTo, 128) || def?.reportsTo || CHIEF_OF_STAFF_ID,
      mission: def?.mission ?? '',
      specialties: def?.specialties ?? [],
      instructions: def?.instructions ?? '',
      authorizedTools,
      accessLevel: def?.accessLevel ?? 'specialist',
      successCriteria: def?.successCriteria ?? [],
      limitations: def?.limitations ?? [],
      version: def?.version ?? '1.0.0',
      status,
      isCore: def?.isCore ?? false,
      canDelegateTo: def?.canDelegateTo,
      canAudit: def?.canAudit,
      tasksCompleted: 0,
      tasksFailed: 0,
    };
  }
  const def = getAgentDefinition(fallbackAgentId);
  if (!def) return undefined;
  return {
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
  };
}

export async function handleAgentsExecuteTask(body: Record<string, unknown>): Promise<{
  status: number;
  payload: AgentExecuteTaskResponse | { error: string };
}> {
  const taskRaw = isPlainObject(body.task) ? body.task : null;
  if (!taskRaw) {
    return { status: 400, payload: { error: 'Objeto task é obrigatório.' } };
  }

  const agentId = sanitizeString(taskRaw.agentId, 128);
  const taskTitle = sanitizeString(taskRaw.title, 220) || 'Tarefa multiagente';
  const taskDescription = sanitizeString(taskRaw.description, 1500);
  const toolsPlanned = sanitizeToolList(taskRaw.toolsPlanned);
  const input = isPlainObject(taskRaw.input) ? taskRaw.input : {};
  const producedByAgentId =
    sanitizeString(taskRaw.producedByAgentId, 128) ||
    sanitizeString(input.producedBy, 128) ||
    undefined;

  const agent = buildAgentRecordForAuth(body.agent, agentId);
  const isAuditTask =
    agent?.departmentId === 'quality_audit' ||
    toolsPlanned.includes('auditValuation');

  const authCheck = verifyAgentTaskAuthorization({
    agent,
    toolsToUse: toolsPlanned,
    producerAgentId: producedByAgentId,
    isAuditTask,
  });

  if (!authCheck.allowed || !agent) {
    return {
      status: 200,
      payload: {
        ok: false,
        summary: authCheck.deniedReason || 'Execução negada pela política de autorização.',
        output: { authorized: false },
        toolsUsed: [],
        sources: [],
        limitations: [authCheck.deniedReason || 'Agente não autorizado.'],
        modelVersion: 'policy-guard-v1',
        promptVersion: AGENT_SYSTEM_PROMPT_VERSION,
        dataClassification: 'recomendacao_ia',
        needsHumanApproval: false,
        memoryDrafts: [],
        error: {
          code: 'UNAUTHORIZED_AGENT_OR_TOOL',
          message: authCheck.deniedReason || 'Autorização negada.',
          retryable: false,
        },
      },
    };
  }

  const ctxRaw = isPlainObject(body.context) ? body.context : {};
  const contextSnapshot: AgentToolContextSnapshot = {
    property: isPlainObject(ctxRaw.property) ? (ctxRaw.property as unknown as AgentToolContextSnapshot['property']) : undefined,
    job: isPlainObject(ctxRaw.job) ? (ctxRaw.job as unknown as AgentToolContextSnapshot['job']) : undefined,
    documents: Array.isArray(ctxRaw.documents) ? (ctxRaw.documents as AgentToolContextSnapshot['documents']) : [],
    evidence: Array.isArray(ctxRaw.evidence) ? (ctxRaw.evidence as AgentToolContextSnapshot['evidence']) : [],
    samples: Array.isArray(ctxRaw.samples) ? (ctxRaw.samples as AgentToolContextSnapshot['samples']) : [],
    candidates: Array.isArray(ctxRaw.candidates) ? (ctxRaw.candidates as AgentToolContextSnapshot['candidates']) : [],
    calculations: Array.isArray(ctxRaw.calculations) ? (ctxRaw.calculations as AgentToolContextSnapshot['calculations']) : [],
    findings: Array.isArray(ctxRaw.findings) ? (ctxRaw.findings as AgentToolContextSnapshot['findings']) : [],
    photos: Array.isArray(ctxRaw.photos) ? (ctxRaw.photos as AgentToolContextSnapshot['photos']) : [],
    report: isPlainObject(ctxRaw.report) ? (ctxRaw.report as unknown as AgentToolContextSnapshot['report']) : undefined,
    hasInspectionRecord: Boolean(ctxRaw.hasInspectionRecord),
  };

  const toolResults: AgentToolExecutionResult[] = [];
  const toolsUsed: AgentToolId[] = [];
  const allSources: string[] = [];
  const allLimitations: string[] = [];

  for (const toolId of toolsPlanned) {
    try {
      const res = await runAuthorizedAgentTool(toolId, contextSnapshot, input);
      toolResults.push(res);
      toolsUsed.push(toolId);
      for (const s of res.sources) {
        if (!allSources.includes(s)) allSources.push(s);
      }
      for (const l of res.limitations) {
        if (!allLimitations.includes(l)) allLimitations.push(l);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 200) : 'Erro inesperado na ferramenta.';
      toolResults.push({
        toolId,
        ok: false,
        summary: `Falha ao executar ${toolId}: ${msg}`,
        data: {},
        sources: [],
        limitations: [msg],
      });
      toolsUsed.push(toolId);
      allLimitations.push(`Falha técnica em ${toolId}: ${msg}`);
    }
  }

  const deterministicSummary = toolResults.length > 0
    ? toolResults.map((r) => `[${r.toolId}] ${r.summary}`).join(' | ')
    : `Etapa "${taskTitle}" analisada sem ferramentas adicionais configuradas.`;

  let finalSummary = deterministicSummary.slice(0, 1200);
  let aiNarrative: string | undefined;
  let modelVersion = 'deterministic-engines-v1';

  const provider = getNvidiaProviderInfo();
  if (provider.configured && toolResults.length > 0) {
    const compactResults = toolResults.map((r) => ({
      toolId: r.toolId,
      ok: r.ok,
      summary: r.summary,
      limitations: r.limitations.slice(0, 6),
      sources: r.sources.slice(0, 6),
    }));
    const aiRes = await callNvidiaAgentModel({
      systemInstruction: `${BASE_GUARDRAILS}\n${buildAgentSystemInstruction(agent)}`,
      userPrompt: JSON.stringify({
        tarefa: taskTitle,
        descricao: taskDescription,
        resultadosFerramentasReais: compactResults,
        instrucao:
          'Redija uma síntese técnica concisa (máx 700 caracteres) baseada EXCLUSIVAMENTE nos resultados das ferramentas reais acima. Aponte pendências, limitações e se requer aprovação humana.',
      }),
      expectJson: false,
      timeoutMs: 16_000,
    });
    if (aiRes.status === 'success' && aiRes.text) {
      aiNarrative = aiRes.text.slice(0, 2000);
      finalSummary = aiRes.text.slice(0, 1000);
      modelVersion = aiRes.model || provider.primaryModel;
    } else if (aiRes.error) {
      allLimitations.push(`Síntese NVIDIA NIM indisponível (${aiRes.error}); resultado determinístico oficial preservado.`);
    }
  } else if (!provider.configured) {
    allLimitations.push('NVIDIA_API_KEY ausente neste ambiente: síntese textual executada apenas pelos motores determinísticos oficiais.');
  }

  const approvalRequired = Boolean(taskRaw.approvalRequired);
  const approvalActionType = sanitizeString(taskRaw.approvalActionType, 40) || undefined;
  const anyToolOk = toolResults.length === 0 || toolResults.some((r) => r.ok);
  const hasCalcTool = toolsUsed.includes('calculateValuation');
  const dataClassification: DataClassification = hasCalcTool ? 'resultado_calculado' : 'recomendacao_ia';

  const memoryDrafts: AgentExecuteTaskResponse['memoryDrafts'] = [
    {
      layer: 'tarefa',
      dataClassification,
      title: `${agent.name}: ${taskTitle}`.slice(0, 200),
      content: finalSummary.slice(0, 2500),
      provenance: `Ferramentas: ${toolsUsed.join(', ') || 'nenhuma'} | Modelo: ${modelVersion}`.slice(0, 380),
    },
  ];

  if (contextSnapshot.property?.id) {
    memoryDrafts.push({
      layer: hasCalcTool ? 'avaliacao' : 'imovel',
      dataClassification,
      title: `Evidência ${agent.roleTitle} — ${contextSnapshot.property.code || contextSnapshot.property.title}`.slice(0, 200),
      content: finalSummary.slice(0, 2500),
      provenance: `Agente ${agent.id} (${agent.version}) | Tarefa: ${taskTitle}`.slice(0, 380),
    });
  }

  return {
    status: 200,
    payload: {
      ok: anyToolOk,
      summary: finalSummary,
      output: {
        agentId: agent.id,
        agentName: agent.name,
        roleTitle: agent.roleTitle,
        deterministicSummary: deterministicSummary.slice(0, 1500),
        aiNarrative,
        toolResults: toolResults.map((r) => ({
          toolId: r.toolId,
          ok: r.ok,
          summary: r.summary,
          data: r.data,
          sources: r.sources.slice(0, 15),
          limitations: r.limitations.slice(0, 15),
        })),
      },
      toolsUsed,
      sources: allSources.slice(0, 50),
      limitations: allLimitations.slice(0, 30),
      modelVersion,
      promptVersion: AGENT_SYSTEM_PROMPT_VERSION,
      dataClassification,
      needsHumanApproval: approvalRequired,
      approvalActionType,
      auditVerifiedByAgentId: isAuditTask ? agent.id : undefined,
      memoryDrafts,
      error: anyToolOk
        ? undefined
        : {
            code: 'TOOL_DATA_INSUFFICIENT',
            message: allLimitations[0] || 'Dados insuficientes para concluir todas as ferramentas desta etapa.',
            retryable: false,
          },
    },
  };
}

export async function handleAgentsChat(body: Record<string, unknown>): Promise<{
  status: number;
  payload: {
    reply: string;
    modelVersion: string;
    suggestedWorkflowType: AgentProject['workflowType'];
    providerConfigured: boolean;
    providerWarning?: string;
  } | { error: string };
}> {
  const message = sanitizeString(body.message, 3000);
  if (!message) {
    return { status: 400, payload: { error: 'Escreva o que você precisa organizar, conferir ou analisar.' } };
  }

  const suggestedWorkflowType = detectWorkflowTypeFromPrompt(message);
  const propertyTitle = sanitizeString(body.propertyTitle, 200) || undefined;
  const activeCounts = isPlainObject(body.summaryCounts) ? body.summaryCounts : {};
  const recentProjects = sanitizeStringList(body.recentProjects, 8, 220);
  const pendingApprovals = sanitizeStringList(body.pendingApprovals, 8, 220);

  const provider = getNvidiaProviderInfo();
  if (provider.configured) {
    const aiRes = await callNvidiaAgentModel({
      systemInstruction: `${BASE_GUARDRAILS}\n${buildAgentSystemInstruction(getAgentDefinition(CHIEF_OF_STAFF_ID)!)}\nConverse com a pessoa, entenda o objetivo, identifique o fluxo adequado e indique uma continuidade útil. Não afirme que tarefas foram executadas antes da confirmação persistida.`,
      userPrompt: JSON.stringify({
        mensagemUsuario: message,
        imovelContexto: propertyTitle || 'organização (geral)',
        fluxoSugerido: suggestedWorkflowType,
        contadoresPersistidos: activeCounts,
        projetosRecentes: recentProjects,
        aprovacoesPendentes: pendingApprovals,
      }),
      expectJson: false,
      timeoutMs: 16_000,
    });

    if (aiRes.status === 'success' && aiRes.text) {
      return {
        status: 200,
        payload: {
          reply: aiRes.text.slice(0, 3500),
          modelVersion: aiRes.model || provider.primaryModel,
          suggestedWorkflowType,
          providerConfigured: true,
        },
      };
    }

    return {
      status: 200,
      payload: {
        reply: [
          `Recebi sua solicitação${propertyTitle ? ` para "${propertyTitle}"` : ''}.`,
          `Identifiquei o caminho de trabalho mais adequado: ${suggestedWorkflowType.replace(/_/g, ' ')}.`,
          `Aprovações humanas pendentes registradas: ${pendingApprovals.length}.`,
          'Ainda não iniciei nenhuma tarefa. O plano pode ser conferido e iniciado pelo comando de execução disponível nesta tela.',
        ].join('\n\n'),
        modelVersion: 'deterministic-chief-of-staff-v1',
        suggestedWorkflowType,
        providerConfigured: true,
        providerWarning: aiRes.error,
      },
    };
  }

  return {
    status: 200,
    payload: {
      reply: [
        'Sou o Coordenador Executivo. Neste momento, a análise avançada está indisponível, mas posso organizar sua solicitação em etapas claras.',
        `Imóvel em foco: ${propertyTitle || 'Visão geral da organização'}.`,
        `O caminho recomendado é: "${suggestedWorkflowType.replace(/_/g, ' ')}".`,
        pendingApprovals.length > 0
          ? `Aprovações humanas aguardando decisão (${pendingApprovals.length}): ${pendingApprovals.join('; ')}.`
          : 'Não há aprovações humanas pendentes registradas neste contexto.',
        'Se quiser avançar, use "Criar e executar plano" para conferir as etapas e iniciar o trabalho. Nenhuma tarefa foi executada ainda.',
      ].join('\n\n'),
      modelVersion: 'deterministic-chief-of-staff-v1',
      suggestedWorkflowType,
      providerConfigured: false,
      providerWarning: 'NVIDIA_API_KEY não configurada no servidor.',
    },
  };
}
