import {
  computeProgressiveRadiusPlan,
  computePropertyResearchFingerprint,
  hasSufficientLocationForSearch,
} from '../engine/dossierIntelligence';
import { buildSearchCriteriaFromProperty, summarizeCandidatesCounts } from '../engine/marketResearchEngine';
import type {
  GeocodeResult,
  MarketListingCandidate,
  MarketProviderExecutionResult,
  MarketResearchLifecycleStatus,
  MarketSearchCriteria,
  Property,
  PropertyResearchRun,
} from '../types/domain';
import {
  logPropertyHistory,
  savePropertyResearchCandidatesBatch,
  savePropertyResearchRun,
  updatePropertyResearchState,
} from './dataService';
import { auth } from './firebase';

interface AutoSearchResponse {
  runId: string;
  propertyId: string;
  status: MarketResearchLifecycleStatus;
  startedAtIso: string;
  finishedAtIso?: string;
  result?: {
    searchId: string;
    executedAtIso: string;
    criteriaUsed: MarketSearchCriteria;
    adjustmentsApplied: string[];
    providersQueried: MarketProviderExecutionResult[];
    candidates: MarketListingCandidate[];
    counts: PropertyResearchRun['counts'];
    warnings: string[];
    lifecycleStatus: MarketResearchLifecycleStatus;
    coverageNote: string;
  };
  errorMessage?: string;
  error?: string;
}

const emptyCounts = (): PropertyResearchRun['counts'] => ({
  found: 0,
  valid: 0,
  duplicated: 0,
  incomplete: 0,
  incompatible: 0,
  discarded: 0,
  incorporated: 0,
});

export async function lookupAddressFree(
  orgId: string,
  input: {
    zipCode?: string;
    street?: string;
    streetNumber?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
  },
): Promise<GeocodeResult> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Sessão expirada. Faça login novamente para consultar o endereço.');
  }
  const res = await fetch('/api/geocode/lookup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ orgId, ...input }),
  });
  const data = (await res.json()) as GeocodeResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Falha ao normalizar endereço (HTTP ${res.status}).`);
  }
  return data;
}

export function buildInitialResearchCriteria(
  property: Partial<Property>,
  overrides?: Partial<MarketSearchCriteria>,
): MarketSearchCriteria {
  const built = buildSearchCriteriaFromProperty(property as Property);
  const plan = computeProgressiveRadiusPlan(
    property.category || 'urbano',
    property.propertyType,
  );
  return {
    ...built.criteria,
    radiusKm: overrides?.radiusKm ?? plan.initialKm,
    ...overrides,
  };
}

/**
 * Dispara a pesquisa automática em segundo plano (202 Accepted), registra o estado
 * inicial no Firestore e retorna imediatamente sem bloquear a navegação do usuário.
 */
export async function triggerPropertyAutoResearch(params: {
  orgId: string;
  property: Property;
  triggerReason: PropertyResearchRun['triggerReason'];
  criteriaOverrides?: Partial<MarketSearchCriteria>;
  force?: boolean;
}): Promise<{ started: boolean; runId?: string; criteria?: MarketSearchCriteria; fingerprint?: string; reason?: string }> {
  const { orgId, property, triggerReason, criteriaOverrides, force } = params;
  const locCheck = hasSufficientLocationForSearch(property);
  if (!locCheck.sufficient) {
    try {
      await updatePropertyResearchState(orgId, property.id, {
        marketResearchStatus: 'aguardando_pesquisa',
        marketResearchCoverageNote: `Aguardando localização mínima (${locCheck.missing.join(', ')}).`,
      });
    } catch {
      // non-fatal
    }
    return { started: false, reason: `Localização insuficiente: ${locCheck.missing.join(', ')}.` };
  }

  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    return { started: false, reason: 'Sessão não autenticada.' };
  }

  const criteria = buildInitialResearchCriteria(property, criteriaOverrides);
  const fingerprint = computePropertyResearchFingerprint(property);

  const res = await fetch('/api/market/auto-search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      orgId,
      propertyId: property.id,
      criteria,
      propertyFingerprint: fingerprint,
      triggerReason,
      force: Boolean(force),
    }),
  });

  const body = (await res.json()) as AutoSearchResponse;
  if (!res.ok || !body.runId) {
    const errMsg = body.error || `Não foi possível iniciar pesquisa (HTTP ${res.status}).`;
    try {
      await updatePropertyResearchState(orgId, property.id, {
        marketResearchStatus: 'falha_temporaria',
        marketResearchError: errMsg,
        marketResearchFingerprint: fingerprint,
      });
    } catch {
      // non-fatal
    }
    return { started: false, reason: errMsg };
  }

  // Persist initial run document immediately (best-effort)
  try {
    await savePropertyResearchRun(
      orgId,
      property.id,
      body.runId,
      {
        status: body.status,
        triggerReason,
        propertyFingerprint: fingerprint,
        startedAtIso: body.startedAtIso,
        finishedAtIso: body.finishedAtIso,
        criteria,
        counts: body.result?.counts ?? emptyCounts(),
        coverageNote:
          body.result?.coverageNote ?? 'Consulta às fontes públicas gratuitas iniciada em segundo plano.',
        errorMessage: body.errorMessage,
        attemptNumber: 1,
      },
      false,
    );
  } catch {
    // If the runId already exists (idempotent hit), update is harmless to skip
  }

  await updatePropertyResearchState(orgId, property.id, {
    marketResearchStatus: body.status,
    marketResearchLastRunId: body.runId,
    marketResearchLastRunAt: body.startedAtIso,
    marketResearchFingerprint: fingerprint,
    marketResearchError: body.errorMessage ?? '',
    marketResearchCoverageNote:
      body.result?.coverageNote ?? 'Consulta às fontes públicas gratuitas em andamento.',
  });

  if (body.result && body.status !== 'pesquisando') {
    await persistCompletedAutoResearch(orgId, property.id, body, fingerprint);
  }

  return { started: true, runId: body.runId, criteria, fingerprint };
}

async function persistCompletedAutoResearch(
  orgId: string,
  propertyId: string,
  body: AutoSearchResponse,
  fingerprint?: string,
): Promise<void> {
  const result = body.result;
  const counts = result?.counts ?? summarizeCandidatesCounts(result?.candidates ?? []);
  try {
    await savePropertyResearchRun(
      orgId,
      propertyId,
      body.runId,
      {
        status: body.status,
        triggerReason: 'manual',
        startedAtIso: body.startedAtIso,
        finishedAtIso: body.finishedAtIso || new Date().toISOString(),
        criteria: result?.criteriaUsed ?? {
          propertyCategory: 'urbano',
          propertyType: '',
          city: '',
          state: '',
          radiusKm: 2,
          minSamples: 6,
          transactionFilter: 'todos',
        },
        adjustmentsApplied: result?.adjustmentsApplied ?? [],
        providersQueried: result?.providersQueried ?? [],
        counts,
        warnings: result?.warnings ?? [],
        coverageNote: result?.coverageNote,
        errorMessage: body.errorMessage,
      },
      true,
    );
  } catch {
    // ignore secondary update mismatch if already finalized
  }

  if (result?.candidates && result.candidates.length > 0) {
    await savePropertyResearchCandidatesBatch(orgId, propertyId, result.candidates);
  }

  await updatePropertyResearchState(orgId, propertyId, {
    marketResearchStatus: body.status,
    marketResearchLastRunId: body.runId,
    marketResearchLastRunAt: body.finishedAtIso || body.startedAtIso,
    marketResearchFingerprint: fingerprint,
    marketResearchCount: result?.candidates.length ?? 0,
    marketResearchError: body.errorMessage ?? '',
    marketResearchCoverageNote:
      result?.coverageNote ??
      (body.status === 'falha_temporaria' ? body.errorMessage || 'Falha temporária.' : undefined),
  });

  await logPropertyHistory(orgId, propertyId, {
    eventType: 'atualizacao_tecnica',
    title:
      body.status === 'concluida'
        ? 'Pesquisa de mercado concluída'
        : body.status === 'parcial'
          ? 'Pesquisa de mercado parcial'
          : body.status === 'sem_referencias'
            ? 'Pesquisa sem referências disponíveis'
            : 'Falha temporária na pesquisa de mercado',
    summary:
      result?.coverageNote ||
      body.errorMessage ||
      `${result?.candidates.length ?? 0} referência(s) pública(s) analisada(s).`,
    entityType: 'research_run',
    entityId: body.runId,
  });
}

/**
 * Consulta o status da execução em segundo plano até atingir estado terminal
 * e persiste o resultado completo (execução + candidatos + estado do imóvel).
 */
export async function pollPropertyAutoResearch(params: {
  orgId: string;
  propertyId: string;
  runId: string;
  propertyFingerprint?: string;
  maxAttempts?: number;
  intervalMs?: number;
  signal?: AbortSignal;
  onUpdate?: (status: MarketResearchLifecycleStatus, finished: boolean) => void;
}): Promise<AutoSearchResponse | null> {
  const {
    orgId,
    propertyId,
    runId,
    propertyFingerprint,
    maxAttempts = 18,
    intervalMs = 2000,
    signal,
    onUpdate,
  } = params;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) return null;
    const token = await auth.currentUser?.getIdToken();
    if (!token) return null;

    const res = await fetch('/api/market/auto-search/status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId, runId }),
      signal,
    });

    if (res.status === 404) {
      // Server restarted or job evicted from memory: mark as temporary failure ready to resume
      await updatePropertyResearchState(orgId, propertyId, {
        marketResearchStatus: 'falha_temporaria',
        marketResearchError: 'Execução em segundo plano expirada ou interrompida. Clique em Retomar pesquisa.',
        marketResearchLastRunId: runId,
      });
      onUpdate?.('falha_temporaria', true);
      return null;
    }

    if (!res.ok) {
      await new Promise((r) => setTimeout(r, intervalMs));
      continue;
    }

    const body = (await res.json()) as AutoSearchResponse;
    if (body.status !== 'pesquisando') {
      await persistCompletedAutoResearch(orgId, propertyId, body, propertyFingerprint);
      onUpdate?.(body.status, true);
      return body;
    }

    onUpdate?.('pesquisando', false);
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  // Timeout gracefully without leaving UI stuck
  await updatePropertyResearchState(orgId, propertyId, {
    marketResearchStatus: 'falha_temporaria',
    marketResearchError: 'Tempo limite de acompanhamento atingido. Use Retomar pesquisa para verificar novamente.',
  });
  onUpdate?.('falha_temporaria', true);
  return null;
}
