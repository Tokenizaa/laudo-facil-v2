import {
  AlertTriangle,
  CheckSquare,
  ExternalLink,
  RefreshCw,
  Search,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildSearchCriteriaFromProperty,
  candidateToMarketSampleInput,
  canonicalizeUrl,
  summarizeCandidatesCounts,
} from '../engine/marketResearchEngine';
import { formatBRL, formatNumber } from '../engine/valuationEngine';
import {
  listMarketCandidates,
  listMarketSearches,
  saveMarketCandidatesBatch,
  saveMarketSearch,
  saveSample,
  updateMarketCandidateReview,
} from '../lib/dataService';
import { auth } from '../lib/firebase';
import {
  DATA_NATURE_LABELS,
  type MarketListingCandidate,
  type MarketProviderExecutionResult,
  type MarketProviderStatus,
  type MarketSample,
  type MarketSearchCriteria,
  type MarketSearchQueryRecord,
  type Property,
  type TechnicalJob,
} from '../types/domain';

interface MarketResearchPanelProps {
  orgId: string;
  job: TechnicalJob;
  property?: Property;
  existingSamples: MarketSample[];
  canWrite: boolean;
  onSamplesChanged: () => Promise<void>;
}

const PROVIDER_EXEC_LABEL: Record<MarketProviderExecutionResult['status'], string> = {
  sucesso: 'Dados retornados',
  vazio: 'Sem resultados',
  nao_configurado: 'Não configurado',
  nao_suportado_municipio: 'Fora de cobertura',
  erro: 'Falha na consulta',
};

const REVIEW_STATUS_LABEL: Record<MarketListingCandidate['reviewStatus'], string> = {
  pendente: 'Válido (pendente)',
  incorporado: 'Incorporado',
  descartado: 'Descartado',
  duplicado: 'Duplicado',
  incompleto: 'Incompleto',
};

export function MarketResearchPanel({
  orgId,
  job,
  property,
  existingSamples,
  canWrite,
  onSamplesChanged,
}: MarketResearchPanelProps) {
  const initial = useMemo(() => buildSearchCriteriaFromProperty(property), [property]);
  const [criteria, setCriteria] = useState<MarketSearchCriteria>(initial.criteria);
  const [missingAttributes, setMissingAttributes] = useState<string[]>(initial.missingAttributes);

  const [providers, setProviders] = useState<MarketProviderStatus[]>([]);
  const [searches, setSearches] = useState<MarketSearchQueryRecord[]>([]);
  const [candidates, setCandidates] = useState<MarketListingCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [searching, setSearching] = useState(false);
  const [incorporating, setIncorporating] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [discardReason, setDiscardReason] = useState('');
  const [discardTargetId, setDiscardTargetId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const built = buildSearchCriteriaFromProperty(property);
    setCriteria(built.criteria);
    setMissingAttributes(built.missingAttributes);
  }, [property]);

  const loadPersisted = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const [sList, cList] = await Promise.all([
        listMarketSearches(orgId, job.id),
        listMarketCandidates(orgId, job.id),
      ]);
      setSearches(sList);
      setCandidates(cList);
    } catch {
      // ignore if user has no candidates yet
    } finally {
      setLoadingSaved(false);
    }
  }, [orgId, job.id]);

  const loadProviders = useCallback(async () => {
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const res = await fetch('/api/market/providers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId, city: criteria.city, state: criteria.state }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { providers?: MarketProviderStatus[] };
      if (Array.isArray(data.providers)) {
        setProviders(data.providers);
      }
    } catch {
      // silent status refresh failure
    }
  }, [orgId, criteria.city, criteria.state]);

  useEffect(() => {
    loadPersisted();
  }, [loadPersisted]);

  useEffect(() => {
    loadProviders();
  }, [loadProviders]);

  const latestSearch = searches[0];
  const counts = useMemo(() => summarizeCandidatesCounts(candidates), [candidates]);

  const selectableCandidates = useMemo(
    () =>
      candidates.filter((c) => {
        const nature = c.dataNature ?? 'anuncio';
        return (
          (nature === 'anuncio' || nature === 'transacao') &&
          (c.reviewStatus === 'pendente' || c.reviewStatus === 'incompleto') &&
          typeof c.totalPrice === 'number' &&
          c.totalPrice > 0 &&
          typeof c.area === 'number' &&
          c.area > 0
        );
      }),
    [candidates],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRunSearch = async () => {
    if (!criteria.city.trim() || !criteria.propertyType.trim()) {
      setMessage({
        type: 'err',
        text: 'Informe município e tipologia do imóvel (nos critérios ou no cadastro do imóvel) antes de pesquisar.',
      });
      return;
    }

    setSearching(true);
    setMessage(null);
    setSelectedIds(new Set());

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setMessage({ type: 'err', text: 'Sessão expirada. Faça login novamente.' });
        return;
      }

      const res = await fetch('/api/market/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId, criteria }),
      });

      const body = (await res.json()) as {
        error?: string;
        searchId?: string;
        executedAtIso?: string;
        criteriaUsed?: MarketSearchCriteria;
        adjustmentsApplied?: string[];
        providersQueried?: MarketProviderExecutionResult[];
        candidates?: MarketListingCandidate[];
        counts?: MarketSearchQueryRecord['counts'];
        warnings?: string[];
        hasConfiguredCommercialProvider?: boolean;
      };

      if (!res.ok) {
        setMessage({ type: 'err', text: body.error || `Falha na pesquisa (HTTP ${res.status}).` });
        return;
      }

      const returnedCandidates = Array.isArray(body.candidates) ? body.candidates : [];
      const searchId = body.searchId || `msq_${Date.now().toString(36)}`;

      await saveMarketSearch(
        orgId,
        job.id,
        {
          propertyId: property?.id,
          executedAtIso: body.executedAtIso || new Date().toISOString(),
          criteria: body.criteriaUsed || criteria,
          adjustmentsApplied: body.adjustmentsApplied || [],
          providersQueried: body.providersQueried || [],
          counts: body.counts || summarizeCandidatesCounts(returnedCandidates),
          warnings: body.warnings || [],
        },
        searchId,
      );

      if (returnedCandidates.length > 0) {
        await saveMarketCandidatesBatch(orgId, job.id, returnedCandidates);
      }

      await loadPersisted();
      await loadProviders();

      if (returnedCandidates.length === 0) {
        setMessage({
          type: 'warn',
          text:
            body.warnings?.[0] ||
            'Consulta concluída sem comparáveis reais retornados pelas fontes ativas. Nenhum dado fictício foi gerado.',
        });
      } else {
        setMessage({
          type: 'ok',
          text: `Pesquisa registrada: ${returnedCandidates.length} candidato(s) coletado(s) e analisado(s). Revise e selecione os que deseja incorporar ao cálculo.`,
        });
      }
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro de comunicação ao executar a pesquisa.',
      });
    } finally {
      setSearching(false);
    }
  };

  const handleIncorporateSelected = async () => {
    const chosen = candidates.filter((c) => {
      const nature = c.dataNature ?? 'anuncio';
      return (
        selectedIds.has(c.id) &&
        (nature === 'anuncio' || nature === 'transacao') &&
        c.reviewStatus !== 'incorporado' &&
        c.totalPrice &&
        c.area
      );
    });
    if (chosen.length === 0) return;

    setIncorporating(true);
    setMessage(null);
    let incorporated = 0;

    try {
      for (const cand of chosen) {
        const nextNum = existingSamples.length + incorporated + 1;
        const code = `AM-${String(nextNum).padStart(2, '0')}`;
        const input = candidateToMarketSampleInput(cand, code);
        const sampleId = await saveSample(orgId, job.id, input);
        await updateMarketCandidateReview(orgId, job.id, cand.id, {
          reviewStatus: 'incorporado',
          incorporatedSampleId: sampleId,
        });
        incorporated++;
      }
      setSelectedIds(new Set());
      await loadPersisted();
      await onSamplesChanged();
      setMessage({
        type: 'ok',
        text: `${incorporated} comparável(is) incorporado(s) à base de amostras com proveniência completa.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao incorporar comparáveis selecionados.',
      });
    } finally {
      setIncorporating(false);
    }
  };

  const handleDiscardCandidate = async (candidateId: string) => {
    const reason = discardReason.trim() || 'Descartado manualmente pelo avaliador.';
    try {
      await updateMarketCandidateReview(orgId, job.id, candidateId, {
        reviewStatus: 'descartado',
        exclusionReason: reason,
      });
      setDiscardTargetId(null);
      setDiscardReason('');
      await loadPersisted();
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha ao descartar candidato.',
      });
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
      {/* Header & Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Pesquisa automatizada de imóveis comparáveis
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Consulta fontes públicas gratuitas (IBGE, dados.gov.br, catálogos municipais CKAN e ITBI aberto), sem APIs comerciais pagas, sem scraping não autorizado e sem dados simulados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            {showFilters ? 'Ocultar critérios' : 'Ajustar critérios'}
          </button>
          {canWrite && (
            <button
              type="button"
              disabled={searching}
              onClick={handleRunSearch}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {searching ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              {searching ? 'Pesquisando fontes...' : 'Pesquisar imóveis comparáveis'}
            </button>
          )}
        </div>
      </div>

      {/* Criteria Summary */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-700 space-y-1">
        <p className="tabular-nums">
          <strong className="font-semibold text-slate-900">Critérios derivados:</strong>{' '}
          {criteria.propertyCategory === 'rural' ? 'Rural' : 'Urbano'} · {criteria.propertyType} ·{' '}
          {criteria.city || 'Município não definido'}/{criteria.state || '--'}
          {criteria.neighborhood ? ` (${criteria.neighborhood})` : ''} · Raio {criteria.radiusKm} km
          {criteria.minArea || criteria.maxArea
            ? ` · Área ${criteria.minArea ?? '—'}–${criteria.maxArea ?? '—'} m²`
            : ''}
          {criteria.bedrooms ? ` · ${criteria.bedrooms} dorm.` : ''}
          {` · Filtro: ${criteria.transactionFilter === 'todos' ? 'ofertas e transações' : criteria.transactionFilter}`}
        </p>
        {missingAttributes.length > 0 && (
          <p className="text-amber-800">
            Atributos ausentes no imóvel (recomenda-se completar ou ajustar manualmente): {missingAttributes.join(', ')}.
          </p>
        )}
      </div>

      {/* Editable Filters */}
      {showFilters && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 border border-slate-200 rounded-lg p-4 bg-white text-xs">
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Município *</label>
            <input
              value={criteria.city}
              onChange={(e) => setCriteria({ ...criteria, city: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">UF</label>
            <input
              value={criteria.state}
              maxLength={2}
              onChange={(e) => setCriteria({ ...criteria, state: e.target.value.toUpperCase() })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 uppercase"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Bairro</label>
            <input
              value={criteria.neighborhood ?? ''}
              onChange={(e) => setCriteria({ ...criteria, neighborhood: e.target.value || undefined })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Tipologia *</label>
            <input
              value={criteria.propertyType}
              onChange={(e) => setCriteria({ ...criteria, propertyType: e.target.value })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Raio (km)</label>
            <input
              type="number"
              min={0.5}
              max={200}
              step={0.5}
              value={criteria.radiusKm}
              onChange={(e) => setCriteria({ ...criteria, radiusKm: Number(e.target.value) || 2 })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Tipo de dado</label>
            <select
              value={criteria.transactionFilter}
              onChange={(e) =>
                setCriteria({
                  ...criteria,
                  transactionFilter: e.target.value as MarketSearchCriteria['transactionFilter'],
                })
              }
              className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
            >
              <option value="todos">Ofertas e transações</option>
              <option value="oferta">Apenas ofertas</option>
              <option value="transacao">Apenas transações</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Área mín. (m²)</label>
            <input
              type="number"
              value={criteria.minArea ?? ''}
              onChange={(e) =>
                setCriteria({ ...criteria, minArea: e.target.value === '' ? undefined : Number(e.target.value) })
              }
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Área máx. (m²)</label>
            <input
              type="number"
              value={criteria.maxArea ?? ''}
              onChange={(e) =>
                setCriteria({ ...criteria, maxArea: e.target.value === '' ? undefined : Number(e.target.value) })
              }
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-1">Meta mínima</label>
            <input
              type="number"
              min={3}
              max={50}
              value={criteria.minSamples}
              onChange={(e) => setCriteria({ ...criteria, minSamples: Number(e.target.value) || 6 })}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
            />
          </div>
          <label className="col-span-2 lg:col-span-3 flex items-center gap-2 pt-4 cursor-pointer">
            <input
              type="checkbox"
              checked={criteria.allowControlledRelaxation !== false}
              onChange={(e) => setCriteria({ ...criteria, allowControlledRelaxation: e.target.checked })}
              className="h-4 w-4 accent-blue-700"
            />
            <span className="text-slate-700">
              Permitir ampliação controlada de raio/área com registro (nunca mistura categorias)
            </span>
          </label>
        </div>
      )}

      {/* Provider Status Matrix */}
      {providers.length > 0 && (
        <div className="border-t border-slate-100 pt-4 space-y-2">
          <p className="text-xs font-semibold text-slate-800">Situação real das fontes de dados</p>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Fonte</th>
                  <th className="px-3 py-2 font-medium">Natureza</th>
                  <th className="px-3 py-2 font-medium">Situação</th>
                  <th className="px-3 py-2 font-medium">Observação / Limitação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {providers.map((p) => (
                  <tr key={p.providerId}>
                    <td className="px-3 py-2 font-medium text-slate-900">{p.name}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {p.kind === 'comercial_api'
                        ? 'API comercial B2B'
                        : p.kind === 'catalogo_descoberta'
                          ? 'Catálogo público CKAN'
                          : p.kind === 'estatistica_oficial'
                            ? 'Estatística oficial'
                            : 'Dados abertos (ITBI)'}
                    </td>
                    <td className="px-3 py-2">
                      {p.configured ? (
                        <span className="text-emerald-800 font-medium">
                          {p.availableForCity === false ? 'Configurada (outro município)' : 'Configurada'}
                        </span>
                      ) : (
                        <span className="text-amber-800 font-medium">Não configurada</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{p.limitations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {message && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : message.type === 'warn'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{message.text}</span>
        </div>
      )}

      {/* Latest Search Audit Trail */}
      {latestSearch && (
        <div className="border-t border-slate-100 pt-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-slate-800">
              Última consulta ({new Date(latestSearch.executedAtIso).toLocaleString('pt-BR')})
            </p>
            <p className="font-mono text-[11px] text-slate-500">{latestSearch.id}</p>
          </div>
          {latestSearch.providersQueried && latestSearch.providersQueried.length > 0 && (
            <div className="grid sm:grid-cols-2 gap-2">
              {latestSearch.providersQueried.map((pq) => (
                <div key={pq.providerId} className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2">
                  <p className="font-medium text-slate-900">
                    {pq.name} · {PROVIDER_EXEC_LABEL[pq.status]} ({pq.returnedCount})
                  </p>
                  {pq.message && <p className="text-[11px] text-slate-600 mt-0.5">{pq.message}</p>}
                </div>
              ))}
            </div>
          )}
          {latestSearch.adjustmentsApplied && latestSearch.adjustmentsApplied.length > 0 && (
            <div className="rounded border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
              <strong className="font-semibold">Ajustes de critério aplicados:</strong>{' '}
              {latestSearch.adjustmentsApplied.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Candidates Counts & Selective Incorporation */}
      <div className="border-t border-slate-100 pt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
            <span><strong className="text-slate-900">{counts.found}</strong> encontrados</span>
            <span><strong className="text-emerald-800">{counts.valid}</strong> válidos</span>
            <span><strong className="text-slate-700">{counts.duplicated}</strong> duplicados</span>
            <span><strong className="text-amber-800">{counts.incomplete}</strong> incompletos</span>
            <span><strong className="text-slate-700">{counts.incompatible}</strong> incompatíveis</span>
            <span><strong className="text-blue-800">{counts.incorporated}</strong> incorporados</span>
          </div>

          {canWrite && selectableCandidates.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.size === selectableCandidates.length) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(selectableCandidates.map((c) => c.id)));
                  }
                }}
                className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                {selectedIds.size === selectableCandidates.length ? 'Limpar seleção' : 'Selecionar válidos'}
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0 || incorporating}
                onClick={handleIncorporateSelected}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                {incorporating ? 'Incorporando...' : `Incorporar selecionados (${selectedIds.size})`}
              </button>
            </div>
          )}
        </div>

        {loadingSaved ? (
          <p className="text-xs text-slate-500 py-4 text-center">Carregando histórico de candidatos...</p>
        ) : candidates.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
            Nenhum candidato coletado ainda para este trabalho. Clique em &ldquo;Pesquisar imóveis comparáveis&rdquo; para consultar as fontes reais disponíveis.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="px-2.5 py-2 w-8"></th>
                  <th className="px-2.5 py-2 font-medium">Fonte / Link</th>
                  <th className="px-2.5 py-2 font-medium">Tipo</th>
                  <th className="px-2.5 py-2 font-medium">Local / Dist.</th>
                  <th className="px-2.5 py-2 font-medium text-right">Preço</th>
                  <th className="px-2.5 py-2 font-medium text-right">Área (m²)</th>
                  <th className="px-2.5 py-2 font-medium text-right">R$/m²</th>
                  <th className="px-2.5 py-2 font-medium text-right">Score</th>
                  <th className="px-2.5 py-2 font-medium">Situação</th>
                  <th className="px-2.5 py-2 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {candidates.slice(0, 100).map((c) => {
                  const nature = c.dataNature ?? 'anuncio';
                  const canSelect =
                    canWrite &&
                    (nature === 'anuncio' || nature === 'transacao') &&
                    (c.reviewStatus === 'pendente' || c.reviewStatus === 'incompleto') &&
                    Boolean(c.totalPrice && c.area);
                  const checked = selectedIds.has(c.id);
                  const safeLink = canonicalizeUrl(c.listingUrl);
                  return (
                    <tr
                      key={c.id}
                      className={
                        c.reviewStatus === 'descartado' || c.reviewStatus === 'duplicado'
                          ? 'bg-slate-50/70 text-slate-400'
                          : 'hover:bg-slate-50/50'
                      }
                    >
                      <td className="px-2.5 py-2">
                        {canSelect ? (
                          <button type="button" onClick={() => toggleSelect(c.id)} className="cursor-pointer">
                            {checked ? (
                              <CheckSquare className="h-3.5 w-3.5 text-blue-700" />
                            ) : (
                              <Square className="h-3.5 w-3.5 text-slate-400" />
                            )}
                          </button>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2 max-w-[200px]">
                        <p className="font-medium text-slate-900 truncate">{c.sourceName}</p>
                        {safeLink && (
                          <a
                            href={safeLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline mt-0.5"
                          >
                            Ver origem <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {c.validationIssues && c.validationIssues.length > 0 && (
                          <p className="text-[10px] text-amber-800 mt-0.5">{c.validationIssues.join(' · ')}</p>
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <p>{DATA_NATURE_LABELS[c.dataNature ?? (c.transactionType === 'transacao' ? 'transacao' : 'anuncio')]}</p>
                        <p className="text-[10px] text-slate-500">{c.propertyType || '—'}</p>
                      </td>
                      <td className="px-2.5 py-2">
                        <p>{c.neighborhood || c.address || c.city || '—'}</p>
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          {c.distanceKm !== undefined ? `${c.distanceKm.toFixed(2)} km` : 'Sem coord.'}
                        </p>
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                        {c.totalPrice ? formatBRL(c.totalPrice) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                        {c.area ? formatNumber(c.area) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                        {c.unitPrice ? formatBRL(c.unitPrice) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums">
                        {c.comparabilityScore ?? 0}
                      </td>
                      <td className="px-2.5 py-2">
                        <p className="font-medium">{REVIEW_STATUS_LABEL[c.reviewStatus]}</p>
                        {c.exclusionReason && (
                          <p className="text-[10px] text-slate-500 max-w-[160px] truncate" title={c.exclusionReason}>
                            {c.exclusionReason}
                          </p>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        {canWrite && c.reviewStatus !== 'incorporado' && c.reviewStatus !== 'descartado' && (
                          <button
                            type="button"
                            onClick={() => {
                              setDiscardTargetId(c.id);
                              setDiscardReason('');
                            }}
                            className="text-red-700 hover:underline cursor-pointer"
                          >
                            Descartar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Inline Discard Justification Modal */}
        {discardTargetId && (
          <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
            <input
              value={discardReason}
              onChange={(e) => setDiscardReason(e.target.value)}
              placeholder="Justificativa técnica do descarte (ex.: padrão construtivo divergente)"
              className="flex-1 rounded border border-red-200 bg-white px-3 py-1.5"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDiscardTargetId(null)}
                className="px-2.5 py-1.5 text-slate-600 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleDiscardCandidate(discardTargetId)}
                className="rounded bg-red-700 px-3 py-1.5 text-white font-medium hover:bg-red-800 cursor-pointer"
              >
                Confirmar descarte
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
