import { computeProgressiveRadiusPlan } from '../engine/dossierIntelligence';
import {
  buildRelaxationSteps,
  deduplicateCandidates,
  normalizeAndScoreCandidate,
  normalizeText,
  summarizeCandidatesCounts,
  type RawMarketListing,
} from '../engine/marketResearchEngine';
import type {
  MarketListingCandidate,
  MarketProviderExecutionResult,
  MarketProviderStatus,
  MarketResearchLifecycleStatus,
  MarketSearchCriteria,
} from '../types/domain';
import { findIbgeMunicipality } from './geocodeService';

const DEFAULT_TIMEOUT_MS = 9_000;
const USER_AGENT = 'BaseTecnica/1.0 (pesquisa-publica-gratuita)';

/**
 * Bloqueia SSRF: exige HTTPS, rejeita IPs privados/loopback/metadata
 * e verifica allowlist de hosts quando informada.
 */
export function validateSafeOutboundHttpsUrl(
  rawUrl: string,
  allowedHosts?: string[],
): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '[::1]' ||
      host.startsWith('[fc') ||
      host.startsWith('[fd') ||
      host.startsWith('[fe80:')
    ) {
      return null;
    }
    if (allowedHosts && allowedHosts.length > 0) {
      const allowed = allowedHosts.some(
        (h) => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`),
      );
      if (!allowed) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(
  url: URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url.toString(), {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...(init.headers || {}),
      },
      redirect: 'error',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseBrNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val !== 'string') return undefined;
  const cleaned = val
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
    .replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}


function parseCoordinate(value: unknown, min: number, max: number): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= min && value <= max ? value : undefined;
  }
  if (typeof value !== 'string' || !value.trim()) return undefined;
  // Coordenadas usam ponto decimal; não aplicar o parser monetário brasileiro,
  // que interpreta ponto seguido de três dígitos como separador de milhar.
  const parsed = Number(value.trim().replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function extractRecordField(rec: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(rec);
  for (const cand of candidates) {
    const exact = rec[cand];
    if (exact !== undefined && exact !== null && exact !== '') return exact;
    const found = keys.find((k) => normalizeText(k) === normalizeText(cand));
    if (found && rec[found] !== undefined && rec[found] !== null && rec[found] !== '') {
      return rec[found];
    }
  }
  return undefined;
}

/**
 * Converte uma linha da base oficial de ITBI de Porto Alegre em referência
 * de transmissão. A base_de_calculo é valor fiscal da guia, não preço
 * comprovadamente pago entre comprador e vendedor; por isso a limitação
 * acompanha cada amostra e a incorporação exige revisão profissional.
 */
export function mapPortoAlegreItbiRecord(
  rec: Record<string, unknown>,
  criteria: MarketSearchCriteria,
): RawMarketListing | null {
  const situation = normalizeText(String(extractRecordField(rec, ['situacao', 'status', 'situacao_guia']) ?? ''));
  const paymentDate = String(extractRecordField(rec, ['data_pagamento', 'data_pagto']) ?? '').trim();
  if (situation && situation !== 'pago') return null;
  if (!situation && !paymentDate) return null;

  const transferredPercent = parseBrNumber(
    extractRecordField(rec, ['perc_transmitido', 'perc_transmitida', 'percentual_transmitido']),
  );
  // Transmissões parciais não são comparáveis diretamente ao imóvel inteiro.
  if (transferredPercent !== undefined && transferredPercent < 99.99) return null;

  const totalPrice = parseBrNumber(
    extractRecordField(rec, [
      'base_de_calculo',
      'valor_avaliacao',
      'valor_transacao',
      'valor_declarado',
      'val_avaliacao',
    ]),
  );
  const isLand = /(terreno|lote|gleba)/.test(normalizeText(criteria.propertyType));
  const areaFields = isLand
    ? ['area_total_terreno', 'area_terreno', 'area_total', 'area']
    : ['area_constr_privativa', 'area_constr_total', 'area_construida', 'area_privativa', 'area_total'];
  const area = parseBrNumber(extractRecordField(rec, areaFields));
  if (!totalPrice || !area) return null;

  const neighborhood = String(extractRecordField(rec, ['bairro', 'nome_bairro']) ?? '').trim();
  const street = String(extractRecordField(rec, ['logradouro', 'nome_logradouro']) ?? '').trim();
  const number = String(extractRecordField(rec, ['n_endereco', 'numero', 'numero_endereco']) ?? '').trim();
  const unit = String(extractRecordField(rec, ['n_unidade', 'unidade']) ?? '').trim();
  const address = [street, number, unit ? `unidade ${unit}` : ''].filter(Boolean).join(', ');
  const publishedAt = paymentDate ||
    String(extractRecordField(rec, ['data_estimativa', 'data_escritura', 'data_transacao', 'data']) ?? '').trim();
  const externalId = String(extractRecordField(rec, ['_id', 'numero_guia']) ?? '').trim();

  return {
    providerId: 'itbi_poa_ckan',
    sourceName: 'Dados Abertos Porto Alegre — ITBI',
    externalId: externalId || undefined,
    listingUrl: 'https://dadosabertos.poa.br/dataset/itbi',
    title: `${criteria.propertyType || 'Imóvel'} — ${neighborhood || 'Porto Alegre'} (referência fiscal ITBI)`,
    description: 'Registro público de guia de ITBI com base de cálculo fiscal e dados físicos do imóvel; não representa necessariamente o preço efetivamente negociado.',
    propertyCategory: criteria.propertyCategory,
    propertyType: criteria.propertyType,
    transactionType: 'transacao',
    dataNature: 'transacao',
    usageTerms: 'Creative Commons Attribution — Dados Abertos Porto Alegre.',
    confidenceLevel: 'baixa',
    limitations: 'A base_de_calculo é valor fiscal da guia de ITBI, não preço comprovado de compra e venda. Confirmar situação paga, percentual transmitido, área, tipologia e aderência ao mercado antes de incorporar ao método comparativo.',
    totalPrice,
    area,
    address: address || undefined,
    neighborhood: neighborhood || undefined,
    city: 'Porto Alegre',
    state: 'RS',
    publishedAt: publishedAt || undefined,
  };
}



/** Adaptador do esquema oficial ITBI 2026 da Prefeitura do Recife. */
export function mapRecifeItbiRecord(
  rec: Record<string, unknown>,
  criteria: MarketSearchCriteria,
): RawMarketListing | null {
  const totalPrice = parseBrNumber(
    extractRecordField(rec, ['valor_avaliacao', 'valor_transacao', 'base_de_calculo', 'valor_declarado']),
  );
  const isLand = /(terreno|lote|gleba)/.test(normalizeText(criteria.propertyType));
  const area = parseBrNumber(
    extractRecordField(
      rec,
      isLand
        ? ['area_terreno', 'area_total_terreno', 'area']
        : ['area_construida', 'area_constr_privativa', 'area_constr_total', 'area'],
    ),
  );
  if (!totalPrice || !area) return null;

  const neighborhood = String(extractRecordField(rec, ['bairro', 'nome_bairro']) ?? '').trim();
  const street = String(extractRecordField(rec, ['logradouro', 'endereco']) ?? '').trim();
  const number = String(extractRecordField(rec, ['numero', 'n_endereco']) ?? '').trim();
  const complement = String(extractRecordField(rec, ['complemento']) ?? '').trim();
  const address = [street, number, complement].filter(Boolean).join(', ');
  const propertyType = String(
    extractRecordField(rec, ['tipo_imovel', 'tipo_construcao', 'tipo_ocupacao']) ?? criteria.propertyType,
  ).trim();
  const latitude = parseCoordinate(extractRecordField(rec, ['latitude']), -90, 90);
  const longitude = parseCoordinate(extractRecordField(rec, ['longitude']), -180, 180);
  const publishedAt = String(extractRecordField(rec, ['data_transacao', 'data']) ?? '').trim();
  const externalId = String(extractRecordField(rec, ['_id', 'sequencial']) ?? '').trim();

  return {
    providerId: 'itbi_recife_ckan',
    sourceName: 'Portal de Dados Abertos do Recife — ITBI',
    externalId: externalId || undefined,
    listingUrl: 'https://dados.recife.pe.gov.br/dataset/imposto-sobre-transmissao-de-bens-imoveis-itbi',
    title: `${propertyType || 'Imóvel'} — ${neighborhood || 'Recife'} (referência fiscal ITBI)`,
    description: 'Registro público de transação com recolhimento de ITBI; o valor_avaliacao é valor de avaliação informado na base e não comprova, isoladamente, o preço efetivamente negociado.',
    propertyCategory: criteria.propertyCategory,
    propertyType: propertyType || criteria.propertyType,
    transactionType: 'transacao',
    dataNature: 'transacao',
    usageTerms: 'Open Data Commons Open Database License (ODbL) — Portal de Dados Abertos do Recife.',
    confidenceLevel: 'baixa',
    limitations: 'Valor de avaliação informado na base de ITBI, não preço comprovado de compra e venda. Conferir data, tipologia, área, coordenadas e aderência ao mercado antes de incorporar ao método comparativo.',
    totalPrice,
    area,
    address: address || undefined,
    neighborhood: neighborhood || undefined,
    city: String(extractRecordField(rec, ['cidade', 'city']) ?? 'Recife').trim(),
    state: String(extractRecordField(rec, ['uf', 'estado']) ?? 'PE').trim().toUpperCase(),
    latitude,
    longitude,
    ageYears: (() => {
      const year = parseBrNumber(extractRecordField(rec, ['ano_construcao']));
      return year && year > 1800 && year <= new Date().getFullYear()
        ? new Date().getFullYear() - year
        : undefined;
    })(),
    standard: String(extractRecordField(rec, ['padrao_acabamento']) ?? '').trim() || undefined,
    conservation: String(extractRecordField(rec, ['estado_conservacao']) ?? '').trim() || undefined,
    publishedAt: publishedAt || undefined,
  };
}

interface CkanItbiConfig {
  providerId: string;
  cityNorm: string;
  stateNorm: string;
  displayCity: string;
  host: string;
  baseUrl: string;
  resourceIdEnv: string;
  defaultResourceId: string;
  packageId?: string;
  sortField: string;
  sourceLabel: string;
  portalUrl: string;
  usageTerms: string;
}

// Adaptadores gratuitos e oficiais de transações ITBI municipais via CKAN DataStore (zero credenciais comerciais).
const CKAN_ITBI_CONFIGS: CkanItbiConfig[] = [
  {
    providerId: 'itbi_poa_ckan',
    cityNorm: 'porto alegre',
    stateNorm: 'rs',
    displayCity: 'Porto Alegre/RS',
    host: 'dadosabertos.poa.br',
    baseUrl: 'https://dadosabertos.poa.br/api/3/action/datastore_search',
    resourceIdEnv: 'ITBI_POA_RESOURCE_ID',
    defaultResourceId: 'b4cf6e78-6cb9-41f7-8ef7-57dc67feda0c',
    packageId: 'dd8ee5be-06f4-4107-a3bf-5e15aebba6c1',
    sortField: 'data_estimativa',
    sourceLabel: 'Dados Abertos Porto Alegre — ITBI',
    portalUrl: 'https://dadosabertos.poa.br',
    usageTerms: 'Dados públicos municipais (Lei de Acesso à Informação — Lei nº 12.527/2011).',
  },
  {
    providerId: 'itbi_recife_ckan',
    cityNorm: 'recife',
    stateNorm: 'pe',
    displayCity: 'Recife/PE',
    host: 'dados.recife.pe.gov.br',
    baseUrl: 'https://dados.recife.pe.gov.br/api/3/action/datastore_search',
    resourceIdEnv: 'ITBI_RECIFE_RESOURCE_ID',
    defaultResourceId: 'fc95e204-a121-4b7a-94b2-e4420539c0d1',
    packageId: 'ae32808e-ab98-4fe4-bacf-a72b2ac14551',
    sortField: 'data_transacao',
    sourceLabel: 'Dados Abertos Recife — ITBI',
    portalUrl: 'https://dados.recife.pe.gov.br',
    usageTerms: 'Dados públicos municipais (portal Dados Abertos Recife).',
  },
];

// Catálogos CKAN públicos gratuitos para descoberta dinâmica nacional e municipal (zero scraping, zero chave).
const PUBLIC_CKAN_CATALOGS = [
  {
    providerId: 'dados_gov_br_ckan',
    name: 'Portal Brasileiro de Dados Abertos (dados.gov.br)',
    host: 'dados.gov.br',
    packageSearchUrl: 'https://dados.gov.br/api/3/action/package_search',
    portalBase: 'https://dados.gov.br/dados/conjuntos-dados',
    scope: 'nacional',
  },
  {
    providerId: 'sp_prefeitura_ckan',
    name: 'Dados Abertos Prefeitura de São Paulo',
    host: 'dados.prefeitura.sp.gov.br',
    packageSearchUrl: 'https://dados.prefeitura.sp.gov.br/api/3/action/package_search',
    portalBase: 'https://dados.prefeitura.sp.gov.br/dataset',
    cityFilter: 'sao paulo',
    stateFilter: 'sp',
  },
  {
    providerId: 'curitiba_ckan',
    name: 'Dados Abertos Curitiba / PR',
    host: 'dadosabertos.c3sl.ufpr.br',
    packageSearchUrl: 'https://dadosabertos.c3sl.ufpr.br/api/3/action/package_search',
    portalBase: 'https://dadosabertos.c3sl.ufpr.br/dataset',
    cityFilter: 'curitiba',
    stateFilter: 'pr',
  },
  {
    providerId: 'rio_ckan',
    name: 'DATA.RIO — Prefeitura do Rio de Janeiro',
    host: 'dados.rio',
    packageSearchUrl: 'https://dados.rio/api/3/action/package_search',
    portalBase: 'https://dados.rio/dataset',
    cityFilter: 'rio de janeiro',
    stateFilter: 'rj',
  },
];


async function resolveCkanItbiResourceId(cfg: CkanItbiConfig): Promise<string> {
  const override = (process.env[cfg.resourceIdEnv] || '').trim();
  if (override) return override;

  // Descobre automaticamente o recurso mais recente do conjunto oficial.
  if (cfg.packageId) {
    const url = validateSafeOutboundHttpsUrl(
      `https://${cfg.host}/api/3/action/package_show`,
      [cfg.host],
    );
    if (url) {
      url.searchParams.set('id', cfg.packageId);
      try {
        const data = (await fetchJsonWithTimeout(url, {}, 7_500)) as {
          success?: boolean;
          result?: { resources?: Array<{ id?: string; name?: string; state?: string; datastore_active?: boolean }> };
        };
        const resources = Array.isArray(data?.result?.resources) ? data.result.resources : [];
        const active = resources
          .filter((resource) =>
            Boolean(resource.id) &&
            resource.state !== 'deleted' &&
            resource.datastore_active === true &&
            /itbi/i.test(String(resource.name || '')),
          )
          .sort((a, b) => {
            const yearA = Number(String(a.name || '').match(/20\d{2}/)?.[0] || 0);
            const yearB = Number(String(b.name || '').match(/20\d{2}/)?.[0] || 0);
            return yearB - yearA;
          });
        if (active[0]?.id) return active[0].id;
      } catch {
        // O recurso estático validado permanece como fallback.
      }
    }
  }
  return cfg.defaultResourceId;
}

async function queryCkanItbi(
  cfg: CkanItbiConfig,
  criteria: MarketSearchCriteria,
): Promise<{ status: MarketProviderExecutionResult['status']; listings: RawMarketListing[]; message?: string }> {
  const resourceId = (await resolveCkanItbiResourceId(cfg)).trim();
  if (!resourceId) {
    return {
      status: 'nao_configurado',
      listings: [],
      message: `Resource ID opcional não informado (${cfg.resourceIdEnv}). Consulte ${cfg.portalUrl} para ativar o endpoint atualizado.`,
    };
  }

  const url = validateSafeOutboundHttpsUrl(cfg.baseUrl, [cfg.host]);
  if (!url) {
    return { status: 'erro', listings: [], message: 'URL do provedor CKAN bloqueada por validação SSRF.' };
  }
  url.searchParams.set('resource_id', resourceId);
  url.searchParams.set('limit', '100');
  url.searchParams.set('sort', `${cfg.sortField} desc`);
  const queryTerm = criteria.neighborhood?.trim() || (cfg.providerId === 'itbi_recife_ckan' ? criteria.propertyType?.trim() : undefined);
  if (queryTerm) {
    url.searchParams.set('q', queryTerm);
  }

  // Consulta três páginas em paralelo, ordenadas do registro mais recente para o mais antigo.
  // A falha de uma página não descarta os registros obtidos pelas demais.
  const pageResults = await Promise.all(
    [0, 100, 200].map(async (offset) => {
      try {
        const pageUrl = new URL(url.toString());
        pageUrl.searchParams.set('offset', String(offset));
        const data = (await fetchJsonWithTimeout(pageUrl)) as {
          success?: boolean;
          result?: { records?: Array<Record<string, unknown>> };
        };
        return data?.success && Array.isArray(data.result?.records) ? data.result.records : [];
      } catch {
        return [];
      }
    }),
  );
  const records = pageResults.flat();
  const successfulPage = pageResults.some((page) => page.length > 0);
  if (!successfulPage || records.length === 0) {
    return {
      status: 'vazio',
      listings: [],
      message: `Consulta pública gratuita executada em ${cfg.displayCity}, sem registros para os filtros.`,
    };
  }

  const mapper = cfg.providerId === 'itbi_poa_ckan' ? mapPortoAlegreItbiRecord : mapRecifeItbiRecord;
  const listings = records
    .map((rec) => mapper(rec, criteria))
    .filter((item): item is RawMarketListing => item !== null);

  return {
    status: 'sucesso',
    listings,
    message: `${listings.length} referência(s) fiscal(is) ITBI válida(s) (${cfg.displayCity}); registros cancelados, não pagos, parciais ou sem preço/área foram excluídos.`,
  };
}

function classifyCatalogDatasetNature(title: string, notes: string): RawMarketListing['dataNature'] {
  const txt = normalizeText(`${title} ${notes}`);
  if (/(itbi|transacao|transmissao imobiliaria|escritura)/.test(txt)) return 'cadastro_imobiliario';
  if (/(iptu|valor venal|planta generica|cadastro imobiliario|cadastro tecnico)/.test(txt)) {
    return 'cadastro_imobiliario';
  }
  if (/(indice|estatistica|censo|ibge|media|historico de precos|fipezap|sidra)/.test(txt)) {
    return 'estatistica_agregada';
  }
  return 'outra_referencia';
}

async function queryCkanCatalogDiscovery(
  catalog: (typeof PUBLIC_CKAN_CATALOGS)[number],
  criteria: MarketSearchCriteria,
): Promise<{ status: MarketProviderExecutionResult['status']; listings: RawMarketListing[]; message?: string }> {
  const url = validateSafeOutboundHttpsUrl(catalog.packageSearchUrl, [catalog.host]);
  if (!url) {
    return { status: 'erro', listings: [], message: 'URL do catálogo CKAN bloqueada por segurança SSRF.' };
  }

  const query =
    catalog.scope === 'nacional'
      ? `ITBI OR IPTU OR "valor venal" OR imobiliario ${criteria.city}`
      : 'ITBI OR IPTU OR "valor venal" OR imoveis';
  url.searchParams.set('q', query);
  url.searchParams.set('rows', '8');

  const data = (await fetchJsonWithTimeout(url, {}, 7_500)) as {
    success?: boolean;
    result?: {
      results?: Array<{
        id?: string;
        name?: string;
        title?: string;
        notes?: string;
        license_title?: string;
        metadata_modified?: string;
        organization?: { title?: string };
      }>;
    };
  };

  const datasets = Array.isArray(data?.result?.results) ? data.result.results : [];
  if (!data?.success || datasets.length === 0) {
    return {
      status: 'vazio',
      listings: [],
      message: `Nenhum conjunto público imobiliário localizado em ${catalog.name} para ${criteria.city}/${criteria.state}.`,
    };
  }

  const listings: RawMarketListing[] = datasets
    .filter((d) => Boolean(d?.title || d?.name))
    .map((d) => {
      const title = String(d.title || d.name || 'Conjunto de dados aberto').trim();
      const notes = String(d.notes || '').replace(/<[^>]+>/g, '').trim();
      const dataNature = classifyCatalogDatasetNature(title, notes);
      const slug = d.name || d.id || '';
      return {
        providerId: catalog.providerId,
        sourceName: `${catalog.name}${d.organization?.title ? ` · ${d.organization.title}` : ''}`,
        externalId: d.id || slug || undefined,
        listingUrl: slug ? `${catalog.portalBase}/${encodeURIComponent(slug)}` : catalog.portalBase,
        title: title.slice(0, 220),
        description: notes.slice(0, 600) || 'Conjunto de dados público descoberto em catálogo oficial aberto.',
        propertyCategory: criteria.propertyCategory,
        transactionType: 'transacao',
        dataNature,
        usageTerms: d.license_title || 'Licença pública do portal oficial (verificar termos na fonte).',
        confidenceLevel: 'informativa',
        limitations:
          'Referência de catálogo/base pública — NÃO é anúncio individual nem transação unitária pronta para regressão. Requer inspeção e extração do conjunto oficial.',
        city: criteria.city,
        state: criteria.state,
        publishedAt: d.metadata_modified ? d.metadata_modified.slice(0, 10) : undefined,
      };
    });

  return {
    status: listings.length > 0 ? 'sucesso' : 'vazio',
    listings,
    message: `${listings.length} fonte(s)/conjunto(s) público(s) descoberto(s) em ${catalog.name}.`,
  };
}

export function listMarketProviderStatuses(city?: string, state?: string): MarketProviderStatus[] {
  const cityNorm = normalizeText(city);
  const stateNorm = normalizeText(state);

  return [
    {
      providerId: 'ibge_localidades',
      name: 'IBGE Localidades (5.570 municípios)',
      kind: 'estatistica_oficial',
      dataNature: 'estatistica_agregada',
      transactionType: 'misto',
      configured: true,
      availableForCity: true,
      coverageNote: 'Cobertura nacional integral de identificação e código oficial de municípios brasileiros.',
      requiresContract: false,
      envVarsRequired: [],
      limitations: 'Fornece identificação territorial oficial; não fornece preços individuais de imóveis.',
      usageTerms: 'API pública oficial do IBGE (uso livre com citação da fonte).',
    },
    {
      providerId: 'dados_gov_br_ckan',
      name: 'Portal Brasileiro de Dados Abertos (dados.gov.br)',
      kind: 'catalogo_descoberta',
      dataNature: 'outra_referencia',
      transactionType: 'misto',
      configured: true,
      availableForCity: true,
      coverageNote: 'Descoberta dinâmica nacional de bases públicas de ITBI, IPTU e valor venal (sem chave).',
      requiresContract: false,
      envVarsRequired: [],
      limitations: 'Disponibilidade real varia conforme cada município/estado publicar bases abertas.',
      usageTerms: 'Portal oficial do Governo Federal (verificar licença de cada conjunto).',
    },
    {
      providerId: 'itbi_poa_ckan',
      name: 'Dados Abertos Porto Alegre — ITBI (CKAN)',
      kind: 'dados_abertos_publicos',
      dataNature: 'transacao',
      transactionType: 'transacao',
      configured: Boolean((process.env.ITBI_POA_RESOURCE_ID || CKAN_ITBI_CONFIGS[0].defaultResourceId).trim()),
      availableForCity: cityNorm ? cityNorm === 'porto alegre' && (!stateNorm || stateNorm === 'rs') : undefined,
      coverageNote: 'Transações públicas reais de ITBI em Porto Alegre/RS (sem credenciais).',
      requiresContract: false,
      envVarsRequired: [],
      limitations: 'Restrito a Porto Alegre/RS; valores declarados de transmissão (não anúncios de oferta).',
      usageTerms: 'Lei de Acesso à Informação (Lei nº 12.527/2011).',
    },
    {
      providerId: 'itbi_recife_ckan',
      name: 'Dados Abertos Recife — ITBI (CKAN)',
      kind: 'dados_abertos_publicos',
      dataNature: 'transacao',
      transactionType: 'transacao',
      configured: Boolean((process.env.ITBI_RECIFE_RESOURCE_ID || CKAN_ITBI_CONFIGS[1].defaultResourceId).trim()),
      availableForCity: cityNorm ? cityNorm === 'recife' && (!stateNorm || stateNorm === 'pe') : undefined,
      coverageNote: 'Base pública oficial de ITBI Recife com descoberta automática do recurso anual mais recente via CKAN; sem chave comercial.',
      requiresContract: false,
      envVarsRequired: [],
      limitations: 'Restrito a Recife/PE; valor de avaliação informado no ITBI não equivale necessariamente ao preço negociado. Recurso anual descoberto automaticamente; variável de ambiente serve apenas para sobrescrever.',
    },
    {
      providerId: 'ckan_capitais_publicos',
      name: 'Catálogos Públicos Municipais (SP, Curitiba, Rio)',
      kind: 'catalogo_descoberta',
      dataNature: 'cadastro_imobiliario',
      transactionType: 'misto',
      configured: true,
      availableForCity: cityNorm
        ? ['sao paulo', 'curitiba', 'rio de janeiro'].includes(cityNorm)
        : undefined,
      coverageNote: 'Descoberta gratuita em APIs CKAN municipais públicas sem autenticação.',
      requiresContract: false,
      envVarsRequired: [],
      limitations: 'Sujeito à disponibilidade momentânea do portal municipal; retorna metadados de datasets oficiais.',
    },
  ];
}

export interface ExecuteMarketSearchResult {
  searchId: string;
  executedAtIso: string;
  criteriaUsed: MarketSearchCriteria;
  adjustmentsApplied: string[];
  providersQueried: MarketProviderExecutionResult[];
  candidates: MarketListingCandidate[];
  counts: ReturnType<typeof summarizeCandidatesCounts>;
  warnings: string[];
  lifecycleStatus: MarketResearchLifecycleStatus;
  coverageNote: string;
  hasConfiguredCommercialProvider: boolean;
}

export async function executeMarketSearch(
  initialCriteria: MarketSearchCriteria,
): Promise<ExecuteMarketSearchResult> {
  const searchId = `msq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const executedAtIso = new Date().toISOString();
  const warnings: string[] = [];
  const adjustmentsApplied: string[] = [];
  const providersQueried: MarketProviderExecutionResult[] = [];
  const rawCollected: RawMarketListing[] = [];

  const cityNorm = normalizeText(initialCriteria.city);
  const stateNorm = normalizeText(initialCriteria.state);
  const radiusPlan = computeProgressiveRadiusPlan(
    initialCriteria.propertyCategory,
    initialCriteria.propertyType,
  );
  const startingCriteria: MarketSearchCriteria = {
    ...initialCriteria,
    radiusKm: initialCriteria.radiusKm || radiusPlan.initialKm,
  };

  // 1. Confirmação territorial nacional oficial via IBGE (aceita qualquer um dos 5.570 municípios)
  const tIbge = Date.now();
  try {
    const mun = await findIbgeMunicipality(startingCriteria.city, startingCriteria.state);
    if (mun) {
      providersQueried.push({
        providerId: 'ibge_localidades',
        name: 'IBGE Localidades (Território Oficial)',
        kind: 'estatistica_oficial',
        dataNature: 'estatistica_agregada',
        status: 'sucesso',
        returnedCount: 1,
        message: `Município validado oficialmente: ${mun.nome}/${mun.uf} (código IBGE ${mun.id}).`,
        elapsedMs: Date.now() - tIbge,
      });
    } else {
      providersQueried.push({
        providerId: 'ibge_localidades',
        name: 'IBGE Localidades (Território Oficial)',
        kind: 'estatistica_oficial',
        dataNature: 'estatistica_agregada',
        status: 'vazio',
        returnedCount: 0,
        message: `Não foi possível confirmar "${startingCriteria.city}/${startingCriteria.state}" na base IBGE neste momento.`,
        elapsedMs: Date.now() - tIbge,
      });
    }
  } catch (err) {
    providersQueried.push({
      providerId: 'ibge_localidades',
      name: 'IBGE Localidades (Território Oficial)',
      kind: 'estatistica_oficial',
      dataNature: 'estatistica_agregada',
      status: 'erro',
      returnedCount: 0,
      message: err instanceof Error ? `Falha IBGE: ${err.message}` : 'IBGE indisponível.',
      elapsedMs: Date.now() - tIbge,
    });
  }

  // 2. Transações públicas municipais estruturadas (CKAN DataStore ITBI)
  let matchedDirectItbi = false;
  if (startingCriteria.transactionFilter !== 'oferta' && startingCriteria.propertyCategory === 'urbano') {
    for (const cfg of CKAN_ITBI_CONFIGS) {
      if (cityNorm === cfg.cityNorm && (!stateNorm || stateNorm === cfg.stateNorm)) {
        matchedDirectItbi = true;
        const t0 = Date.now();
        try {
          const res = await queryCkanItbi(cfg, startingCriteria);
          providersQueried.push({
            providerId: cfg.providerId,
            name: cfg.sourceLabel,
            kind: 'dados_abertos_publicos',
            dataNature: 'transacao',
            status: res.status,
            returnedCount: res.listings.length,
            message: res.message,
            elapsedMs: Date.now() - t0,
          });
          rawCollected.push(...res.listings);
        } catch (err) {
          providersQueried.push({
            providerId: cfg.providerId,
            name: cfg.sourceLabel,
            kind: 'dados_abertos_publicos',
            dataNature: 'transacao',
            status: 'erro',
            returnedCount: 0,
            message: err instanceof Error ? `API pública indisponível: ${err.message}` : 'Falha na API pública ITBI.',
            elapsedMs: Date.now() - t0,
          });
        }
      }
    }
  }

  // 3. Descoberta dinâmica gratuita em catálogos públicos nacionais e municipais (CKAN package_search)
  const catalogsToQuery = PUBLIC_CKAN_CATALOGS.filter(
    (c) =>
      c.scope === 'nacional' ||
      (c.cityFilter === cityNorm && (!c.stateFilter || !stateNorm || c.stateFilter === stateNorm)),
  );

  await Promise.all(
    catalogsToQuery.map(async (cat) => {
      const t0 = Date.now();
      try {
        const res = await queryCkanCatalogDiscovery(cat, startingCriteria);
        providersQueried.push({
          providerId: cat.providerId,
          name: cat.name,
          kind: 'catalogo_descoberta',
          dataNature: 'outra_referencia',
          status: res.status,
          returnedCount: res.listings.length,
          message: res.message,
          elapsedMs: Date.now() - t0,
        });
        rawCollected.push(...res.listings);
      } catch (err) {
        providersQueried.push({
          providerId: cat.providerId,
          name: cat.name,
          kind: 'catalogo_descoberta',
          dataNature: 'outra_referencia',
          status: 'erro',
          returnedCount: 0,
          message: err instanceof Error ? `Catálogo indisponível: ${err.message}` : 'Falha temporária no catálogo.',
          elapsedMs: Date.now() - t0,
        });
      }
    }),
  );

  // Registro transparente de cobertura para transações diretas
  if (!matchedDirectItbi && startingCriteria.transactionFilter !== 'oferta') {
    providersQueried.push({
      providerId: 'itbi_municipal_direto',
      name: 'Extração direta ITBI municipal',
      kind: 'dados_abertos_publicos',
      dataNature: 'transacao',
      status: 'nao_suportado_municipio',
      returnedCount: 0,
      message: `${startingCriteria.city}/${startingCriteria.state || '--'} ainda não possui extração direta de transações ITBI estruturada (cobertura direta atual: Porto Alegre/RS e Recife/PE com resource_id). A busca em catálogos públicos foi executada normalmente.`,
    });
  }

  let normalized = deduplicateCandidates(
    rawCollected.map((r) => normalizeAndScoreCandidate(r, startingCriteria, searchId, executedAtIso)),
  );
  let counts = summarizeCandidatesCounts(normalized);

  // Registro de expansão progressiva controlada (quando faltam comparáveis individuais)
  if (startingCriteria.allowControlledRelaxation && counts.valid < startingCriteria.minSamples) {
    const steps = buildRelaxationSteps(startingCriteria);
    if (steps.length > 0) {
      adjustmentsApplied.push(
        `Plano progressivo (${radiusPlan.rationale}): ${steps[0].adjustmentLabel}`,
      );
    }
  }

  const errorCount = providersQueried.filter((p) => p.status === 'erro').length;
  const successDataCount = providersQueried.filter(
    (p) => p.status === 'sucesso' && p.providerId !== 'ibge_localidades',
  ).length;
  const realComparableCount = normalized.filter(
    (c) => (c.dataNature === 'anuncio' || c.dataNature === 'transacao') && c.totalPrice && c.area,
  ).length;

  let lifecycleStatus: MarketResearchLifecycleStatus;
  if (errorCount > 0 && successDataCount === 0 && counts.found === 0) {
    lifecycleStatus = 'falha_temporaria';
  } else if (counts.found === 0) {
    lifecycleStatus = 'sem_referencias';
  } else if (errorCount > 0 || realComparableCount === 0) {
    lifecycleStatus = 'parcial';
  } else {
    lifecycleStatus = 'concluida';
  }

  const coverageNote =
    realComparableCount > 0
      ? `${realComparableCount} referência(s) transacional(is) individual(is) encontrada(s) e ${counts.found - realComparableCount} registro(s) de catálogo/base pública.`
      : counts.found > 0
        ? `Foram descobertas ${counts.found} referência(s) em catálogos públicos oficiais, porém nenhum anúncio/transação individual pronto para cálculo. Complemente manualmente ou importe CSV/TSV.`
        : `Município aceito nacionalmente (${startingCriteria.city}/${startingCriteria.state}), porém nenhuma fonte pública gratuita retornou registros utilizáveis neste momento.`;

  warnings.push(
    'Pesquisa executada exclusivamente em fontes públicas e gratuitas (zero APIs comerciais, zero scraping não autorizado e zero dados fictícios).',
  );
  if (realComparableCount === 0) {
    warnings.push(
      'Nenhuma transação/anúncio individual gratuito foi obtido automaticamente para este município. Registre amostras manuais ou importe CSV/TSV para fundamentar a avaliação.',
    );
  }

  normalized.sort((a, b) => {
    const natureRank = (n?: MarketListingCandidate['dataNature']) =>
      n === 'transacao' ? 0 : n === 'anuncio' ? 1 : n === 'estatistica_agregada' ? 2 : 3;
    const nDiff = natureRank(a.dataNature) - natureRank(b.dataNature);
    if (nDiff !== 0) return nDiff;
    return (b.comparabilityScore ?? 0) - (a.comparabilityScore ?? 0);
  });

  return {
    searchId,
    executedAtIso,
    criteriaUsed: startingCriteria,
    adjustmentsApplied,
    providersQueried,
    candidates: normalized,
    counts,
    warnings,
    lifecycleStatus,
    coverageNote,
    hasConfiguredCommercialProvider: false,
  };
}

// --- Execução assíncrona em segundo plano (202 Accepted) com isolamento por organização e idempotência ---

export interface BackgroundSearchState {
  runId: string;
  orgId: string;
  propertyId: string;
  propertyFingerprint?: string;
  triggerReason: 'cadastro_inicial' | 'atualizacao_cadastral' | 'manual' | 'retomada';
  status: MarketResearchLifecycleStatus;
  startedAtIso: string;
  finishedAtIso?: string;
  result?: ExecuteMarketSearchResult;
  errorMessage?: string;
}

const backgroundRuns = new Map<string, BackgroundSearchState>();
const activeFingerprintRun = new Map<string, string>(); // key: orgId:propertyId:fingerprint -> runId

function pruneOldBackgroundRuns() {
  if (backgroundRuns.size <= 200) return;
  const entries = Array.from(backgroundRuns.entries()).sort((a, b) =>
    a[1].startedAtIso.localeCompare(b[1].startedAtIso),
  );
  for (const [key] of entries.slice(0, entries.length - 150)) {
    backgroundRuns.delete(key);
  }
}

export function startBackgroundMarketSearch(params: {
  orgId: string;
  propertyId: string;
  criteria: MarketSearchCriteria;
  propertyFingerprint?: string;
  triggerReason: BackgroundSearchState['triggerReason'];
  force?: boolean;
}): BackgroundSearchState {
  pruneOldBackgroundRuns();
  const fpKey = params.propertyFingerprint
    ? `${params.orgId}:${params.propertyId}:${params.propertyFingerprint}`
    : '';

  if (!params.force && fpKey) {
    const existingId = activeFingerprintRun.get(fpKey);
    const existing = existingId ? backgroundRuns.get(existingId) : undefined;
    if (existing && (existing.status === 'pesquisando' || existing.status === 'concluida' || existing.status === 'parcial')) {
      return existing;
    }
  }

  const runId = `prun_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const state: BackgroundSearchState = {
    runId,
    orgId: params.orgId,
    propertyId: params.propertyId,
    propertyFingerprint: params.propertyFingerprint,
    triggerReason: params.triggerReason,
    status: 'pesquisando',
    startedAtIso: new Date().toISOString(),
  };

  backgroundRuns.set(runId, state);
  if (fpKey) activeFingerprintRun.set(fpKey, runId);

  // Fire-and-forget no event loop do servidor: não bloqueia o salvamento do imóvel.
  void (async () => {
    try {
      const result = await executeMarketSearch(params.criteria);
      state.result = result;
      state.status = result.lifecycleStatus;
      state.finishedAtIso = new Date().toISOString();
    } catch (err) {
      state.status = 'falha_temporaria';
      state.errorMessage = err instanceof Error ? err.message : 'Falha temporária ao pesquisar fontes públicas.';
      state.finishedAtIso = new Date().toISOString();
    }
  })();

  return state;
}

export function getBackgroundMarketSearch(
  runId: string,
  orgId: string,
): BackgroundSearchState | null {
  const state = backgroundRuns.get(runId);
  if (!state || state.orgId !== orgId) return null;
  return state;
}
