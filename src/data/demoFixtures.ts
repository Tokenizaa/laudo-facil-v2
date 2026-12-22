/**
 * Fábrica centralizada de dados de demonstração (fixtures) do Laudo Fácil V2.
 *
 * Única fonte da verdade para dados fictícios usados:
 *  - pelo botão global "Carregar dados [DEMO]" do Dashboard;
 *  - pelos botões "Preencher com dados de teste" das 7 etapas do FirstAccessOnboarding;
 *  - pelos botões "Preencher com dados de teste" do onboarding de criação de trabalho;
 *  - pelos geradores e testes de documentos/PDFs de demonstração.
 *
 * Regras obrigatórias:
 *  - Todo registro e' marcado com isDemo: true e codigo/titulo com o prefixo "[DEMO]".
 *  - Nunca cria cadastro real de cliente, imóvel ou documento oficial.
 *  - Nao simula upload de arquivo real, assinatura, ART/RRT nem laudo tecnico emitido.
 *  - Nao dispara tarefas de agentes, notificacoes externas ou integrocoes de producao.
 *  - Os dados pertencem a um unico cenario ficticio, coerente entre si.
 *  - As imagens sao selecionadas do catalogo persistido (IMAGE_CATALOG), nunca geradas
 *    durante o preenchimento demo.
 */

import type {
  CalculationRecord,
  Client,
  EvidenceKind,
  InspectionFinding,
  JobModality,
  MarketSample,
  Organization,
  Property,
  PropertyDocument,
  PropertyDocumentCategory,
  PropertyEvidence,
  StatementNature,
  StorageBackend,
  JobModality,
} from '../types/domain';
import { IMAGE_CATALOG } from './imageCatalog.ts';

export const DEMO_PREFIX = '[DEMO]';
export const DEMO_DATA_ORIGIN = 'demo_seed' as const;
export const DEMO_NOTE = 'Registro fictício de demonstração. Não é um dado real.';
export const DEMO_ORG_NOTE = 'Cenário fictício usado apenas para testar fluxos da plataforma.';
export const DEMO_DOCUMENT_BANNER =
  'DOCUMENTO DE DEMONSTRAÇÃO — DADOS FICTÍCIOS — SEM VALIDADE OFICIAL';

export type DemoScenarioType = 'urbano' | 'comercial' | 'rural';

/** Identificadores determinísticos (por organizacao) para tornarmos a operacao idempotente. */
export const DEMO_IDS = {
  organization: 'demo_org_01',
  user: 'demo_user_01',
  client: 'demo_cli_01',
  clientPJ: 'demo_cli_pj_01',
  property: 'demo_prop_01',
  commercialProperty: 'demo_prop_com_01',
  job: 'demo_job_01',
  inspectionJob: 'demo_job_vistoria_01',
  report: 'demo_rep_01',
  calculation: 'demo_calc_01',
  finding01: 'demo_find_01',
  finding02: 'demo_find_02',
  documentMatricula: 'demo_doc_matricula_01',
  documentIptu: 'demo_doc_iptu_01',
  documentEscritura: 'demo_doc_escritura_01',
  documentPlanta: 'demo_doc_planta_01',
  documentHabiteSe: 'demo_doc_habitese_01',
  evidenceFachada: 'demo_ev_fachada_01',
  evidenceInterna: 'demo_ev_interna_01',
  sample01: 'demo_smp_01',
  sample02: 'demo_smp_02',
  sample03: 'demo_smp_03',
  sample04: 'demo_smp_04',
  sample05: 'demo_smp_05',
  sample06: 'demo_smp_06',
} as const;

export interface DemoTechnicalResponsible {
  name: string;
  formation: string;
  councilType: 'CREA' | 'CAU' | 'OUTRO';
  registrationNumber: string;
  artRrtPlaceholder: string;
  email: string;
  phone: string;
}

export interface DemoUserSummary {
  uid: string;
  displayName: string;
  email: string;
  role: 'admin';
  status: 'ativo';
}

export interface DemoScenario {
  origin: typeof DEMO_DATA_ORIGIN;
  bannerText: string;
  organization: Organization;
  technicalResponsible: DemoTechnicalResponsible;
  demoUser: DemoUserSummary;
  ownerName: string;
  client: Client;
  clientPJ: Client;
  property: Property;
  commercialProperty: Property;
  job: TechnicalJob;
  inspectionJob: TechnicalJob;
  documents: PropertyDocument[];
  evidence: PropertyEvidence[];
  samples: MarketSample[];
  scenarioType: DemoScenarioType;
  imageIds: string[];
}

/** Resultado da operação global de carga de dados de demonstração. */
export interface DemoSeedResult {
  created: {
    clients: number;
    properties: number;
    jobs: number;
    documents: number;
    evidence: number;
    samples: number;
    auditLogs: number;
  };
  existing: {
    clients: number;
    properties: number;
    jobs: number;
    documents: number;
    evidence: number;
    samples: number;
  };
  failures: string[];
  warnings: string[];
}

export const emptySeedResult = (): DemoSeedResult => ({
  created: { clients: 0, properties: 0, jobs: 0, documents: 0, evidence: 0, samples: 0, auditLogs: 0 },
  existing: { clients: 0, properties: 0, jobs: 0, documents: 0, evidence: 0, samples: 0 },
  failures: [],
  warnings: [],
});

/** Resultado da operação de remoção de dados de demonstração. */
export interface DemoClearResult {
  removed: {
    clients: number;
    properties: number;
    jobs: number;
    documents: number;
    evidence: number;
    samples: number;
    auditLogs: number;
    historyEvents: number;
  };
  failures: string[];
}

const nowIso = (): string => new Date().toISOString();
const refDateIso = (): string => new Date().toISOString().slice(0, 10);
const plusDaysIso = (days: number): string =>
  new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

/** Seleciona imagens do catalogo coerentes com o tipo de imóvel e categoria. */
function selectCatalogImages(scenarioType: DemoScenarioType): string[] {
  const byCat = (cat: string, sub: string | null = null) =>
    IMAGE_CATALOG.filter(
      (i) => i.category === cat && (sub === null || i.subcategory === sub),
    );

  if (scenarioType === 'comercial') {
    return [
      // Fachada comercial, sala comercial, loja, corredor, elevador, placa de identificação
      ...byCat('A', 'fachadas_comerciais').slice(0, 2).map((i) => i.id),
      ...byCat('B', 'lojas').slice(0, 1).map((i) => i.id),
      ...byCat('B', 'escritorios').slice(0, 1).map((i) => i.id),
      ...byCat('B', 'corredores').slice(0, 1).map((i) => i.id),
      ...byCat('E', 'fotografias_gerais').slice(0, 1).map((i) => i.id),
      ...byCat('E', 'identificacao_ambientes').slice(0, 1).map((i) => i.id),
    ];
  }

  if (scenarioType === 'rural') {
    return [
      // Fazenda, terreno rural, galpão, cerca, poço, área externa rural
      ...byCat('A', 'terrenos_rurais').slice(0, 1).map((i) => i.id),
      ...byCat('A', 'areas_externas').slice(0, 1).map((i) => i.id),
      ...byCat('C', 'estruturas_rurais').slice(0, 1).map((i) => i.id),
      ...byCat('C', 'instalacoes').slice(0, 1).map((i) => i.id),
      ...byCat('E', 'fotografias_gerais').slice(0, 1).map((i) => i.id),
      ...byCat('E', 'condicoes_conservacao').slice(0, 1).map((i) => i.id),
    ];
  }

  // urbano (default): apartamento, sala, cozinha, quarto, banheiro, fachada residencial
  return [
    ...byCat('A', 'apartamentos').slice(0, 1).map((i) => i.id),
    ...byCat('A', 'fachadas_residenciais').slice(0, 1).map((i) => i.id),
    ...byCat('B', 'salas').slice(0, 1).map((i) => i.id),
    ...byCat('B', 'cozinhas').slice(0, 1).map((i) => i.id),
    ...byCat('B', 'quartos').slice(0, 1).map((i) => i.id),
    ...byCat('B', 'banheiros').slice(0, 1).map((i) => i.id),
    ...byCat('E', 'fotografias_gerais').slice(0, 1).map((i) => i.id),
    ...byCat('E', 'identificacao_ambientes').slice(0, 1).map((i) => i.id),
  ];
}

/**
 * Constrói um cenario de demonstracao para o tipo especificado.
 * Quando nao especificado, usa 'urbano' (compatibilidade com versões anteriores).
 */
export function buildDemoScenario(
  orgId: string,
  createdBy: string,
  scenarioType: DemoScenarioType = 'urbano',
): DemoScenario {
  const now = nowIso();
  const refDate = refDateIso();
  const dueDate = plusDaysIso(30);
  const imageIds = selectCatalogImages(scenarioType);

  if (scenarioType === 'comercial') {
    return buildCommercialScenario(orgId, createdBy, now, refDate, dueDate, imageIds);
  }
  if (scenarioType === 'rural') {
    return buildRuralScenario(orgId, createdBy, now, refDate, dueDate, imageIds);
  }
  return buildUrbanoScenario(orgId, createdBy, now, refDate, dueDate, imageIds);
}

/* ------------------------------------------------------------------ */
/* Cenario urbano (default, compatível com versões anteriores)        */
/* ------------------------------------------------------------------ */
function buildUrbanoScenario(
  orgId: string,
  createdBy: string,
  now: string,
  refDate: string,
  dueDate: string,
  imageIds: string[],
): DemoScenario {
  const client: Client = {
    id: DEMO_IDS.client,
    type: 'PF',
    name: `${DEMO_PREFIX} Maria Almeida Campos`,
    document: '000.000.000-00',
    email: 'maria.almeida@example.invalid',
    phone: '(00) 00000-0001',
    address: 'Rua Fictícia das Acácias, 000, Apto 00, Bairro Modelo — São Paulo/SP',
    city: 'São Paulo',
    state: 'SP',
    notes: `${DEMO_NOTE} Origem: ${DEMO_DATA_ORIGIN}. CPF, endereço e contatos exclusivamente fictícios para demonstração.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const property: Property = {
    id: DEMO_IDS.property,
    code: 'DEMO-U01',
    title: `${DEMO_PREFIX} Apartamento Residencial — Jardim Paulista (80 m²)`,
    category: 'urbano',
    propertyType: 'Apartamento',
    purpose: 'Garantia / Alienação fiduciária (Demonstração)',
    requesterName: client.name,
    ownerName,
    address: 'Alameda Exemplo Técnico, 000, Apto 82 (Endereço Fictício)',
    street: 'Alameda Exemplo Técnico',
    streetNumber: '000',
    complement: 'Apto 82',
    neighborhood: 'Jardim Paulista (Modelo)',
    city: 'São Paulo',
    state: 'SP',
    zipCode: '00000-000',
    latitude: -23.5642,
    longitude: -46.6548,
    geocodeSource: 'demo',
    geocodePrecision: 'manual',
    matricula: `${DEMO_PREFIX} MAT-000.001 (Fictícia)`,
    cartorio: `${DEMO_PREFIX} Ofício de Registro Fictício`,
    inscricaoImobiliaria: `${DEMO_PREFIX} IPTU-000.000-0`,
    landArea: 0,
    builtArea: 142,
    privateArea: 80,
    usefulArea: 75,
    bedrooms: 2,
    bathrooms: 2,
    parkingSpaces: 2,
    floors: 12,
    constructiveStandard: 'Médio',
    structuralSystem: 'Concreto armado e alvenaria de vedação (cenário fictício)',
    roofType: 'Laje impermeabilizada (cenário fictício)',
    facadeMaterial: 'Pastilha cerâmica e pintura acrílica (cenário fictício)',
    windowFrames: 'Alumínio anodizado (cenário fictício)',
    finishes: 'Piso laminado e porcelanato (cenário fictício)',
    installations: 'Elétrica, hidráulica e gás encanado (cenário fictício)',
    conservationState: 'Bom (C)',
    apparentAge: 10,
    topography: 'Plano',
    infrastructure: 'Pavimentação, rede de água, esgoto, energia elétrica e fibra óptica (cenário fictício).',
    surroundings: 'Bairro consolidado com comércio, serviços e transporte coletivo (cenário fictício).',
    regionCharacteristics: 'Região residencial urbana usada exclusivamente para simulação técnica.',
    clientId: client.id,
    notes: `${DEMO_NOTE} Origem: ${DEMO_DATA_ORIGIN}. Imóvel fictício usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const job: TechnicalJob = {
    id: DEMO_IDS.job,
    code: 'DEMO-AV-01',
    title: `${DEMO_PREFIX} Avaliação de Mercado — Apartamento Jardim Paulista`,
    modality: 'avaliacao_urbana' as JobModality,
    status: 'planejamento',
    clientId: client.id,
    propertyId: property.id,
    purpose: 'Garantia / Alienação fiduciária (Demonstração)',
    objective:
      'Determinação estimativa do valor de mercado em cenário fictício, utilizando o método comparativo direto de dados de mercado para validação da plataforma.',
    referenceDate: refDate,
    dueDate,
    valuationMethod: 'comparativo_direto',
    normativeEdition: 'ABNT NBR 14653 (referência estrutural — demonstração)',
    artRrtNumber: technicalResponsible.artRrtPlaceholder,
    estimatedValue: 924_000,
    notes: `${DEMO_NOTE} Origem: ${DEMO_DATA_ORIGIN}. Trabalho fictício criado apenas para testar o onboarding e os fluxos da plataforma.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const documents: PropertyDocument[] = [
    {
      id: DEMO_IDS.documentMatricula,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Certidão de matrícula do imóvel`,
      category: 'matricula_registro' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      sourceOrigin: DEMO_DATA_ORIGIN,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'matricula-exemplo-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de documento. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentIptu,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — IPTU exercício de referência`,
      category: 'documento_municipal' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      sourceOrigin: DEMO_DATA_ORIGIN,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'iptu-exemplo-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de documento. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentEscritura,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Escritura pública de compra e venda`,
      category: 'escritura' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      sourceOrigin: DEMO_DATA_ORIGIN,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'escritura-exemplo-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de documento. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentPlanta,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Planta do apartamento (ilustrativa)`,
      category: 'planta' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      sourceOrigin: DEMO_DATA_ORIGIN,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'planta-exemplo-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de planta. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentHabiteSe,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Habite-se (municipal, ilustrativo)`,
      category: 'habite_se' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      sourceOrigin: DEMO_DATA_ORIGIN,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'habite-se-exemplo-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de documento. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const evidence: PropertyEvidence[] = [
    {
      id: DEMO_IDS.evidenceFachada,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia da fachada externa (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo da fachada do edifício. Não constitui prova técnica.',
      origin: DEMO_DATA_ORIGIN,
      recordedDate: refDate,
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'fachada-exemplo-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
    {
      id: DEMO_IDS.evidenceInterna,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia do ambiente interno (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo do ambiente interno do apartamento.',
      origin: DEMO_DATA_ORIGIN,
      recordedDate: refDate,
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'interna-exemplo-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
  ];

  const samples: MarketSample[] = [
    {
      id: DEMO_IDS.sample01,
      code: 'DEMO-AM-01',
      source: `${DEMO_PREFIX} Portal Imobiliário A`,
      collectionDate: refDate,
      address: 'Alameda Modelo A, 001, São Paulo/SP (Fictício)',
      latitude: -23.562,
      longitude: -46.658,
      transactionType: 'oferta',
      totalPrice: 1_290_000,
      area: 112,
      unitPrice: 11518,
      standard: 'Médio',
      conservation: 'Bom',
      locationIndex: 1.0,
      ageYears: 12,
      bedrooms: 2,
      bathrooms: 2,
      parkingSpaces: 1,
      distanceKm: 0.4,
      notes: `${DEMO_NOTE} Amostra ilustrativa de mercado.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample02,
      code: 'DEMO-AM-02',
      source: `${DEMO_PREFIX} Referência Fictícia B`,
      collectionDate: refDate,
      address: 'Rua Modelo B, 002, São Paulo/SP (Fictício)',
      latitude: -23.565,
      longitude: -46.653,
      transactionType: 'transacao',
      totalPrice: 1_380_000,
      area: 124,
      unitPrice: 11129,
      standard: 'Médio',
      conservation: 'Bom (C)',
      locationIndex: 1.05,
      ageYears: 10,
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 2,
      distanceKm: 0.6,
      notes: `${DEMO_NOTE} Amostra ilustrativa de mercado.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample03,
      code: 'DEMO-AM-03',
      source: `${DEMO_PREFIX} Imobiliária Fictícia C`,
      collectionDate: refDate,
      address: 'Avenida Modelo C, 003, São Paulo/SP (Fictício)',
      latitude: -23.561,
      longitude: -46.656,
      transactionType: 'oferta',
      totalPrice: 1_180_000,
      area: 102,
      unitPrice: 11569,
      standard: 'Normal',
      conservation: 'Bom',
      locationIndex: 0.98,
      ageYears: 14,
      bedrooms: 2,
      bathrooms: 1,
      parkingSpaces: 1,
      distanceKm: 1.1,
      notes: `${DEMO_NOTE} Amostra ilustrativa de mercado.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample04,
      code: 'DEMO-AM-04',
      source: `${DEMO_PREFIX} Portal Imobiliário D`,
      collectionDate: refDate,
      address: 'Rua Modelo D, 004, São Paulo/SP (Fictício)',
      latitude: -23.568,
      longitude: -46.651,
      transactionType: 'oferta',
      totalPrice: 1_520_000,
      area: 132,
      unitPrice: 11515,
      standard: 'Alto',
      conservation: 'Bom (C)',
      locationIndex: 1.08,
      ageYears: 8,
      bedrooms: 3,
      bathrooms: 3,
      parkingSpaces: 2,
      distanceKm: 0.9,
      notes: `${DEMO_NOTE} Amostra ilustrativa de mercado.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample05,
      code: 'DEMO-AM-05',
      source: `${DEMO_PREFIX} Imobiliária Fictícia E`,
      collectionDate: refDate,
      address: 'Alameda Modelo E, 005, São Paulo/SP (Fictício)',
      latitude: -23.563,
      longitude: -46.655,
      transactionType: 'oferta',
      totalPrice: 1_345_000,
      area: 116,
      unitPrice: 11595,
      standard: 'Médio',
      conservation: 'Bom (C)',
      locationIndex: 1.02,
      ageYears: 11,
      bedrooms: 2,
      bathrooms: 2,
      parkingSpaces: 1,
      distanceKm: 0.5,
      notes: `${DEMO_NOTE} Amostra ilustrativa de mercado.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample06,
      code: 'DEMO-AM-06',
      source: `${DEMO_PREFIX} Referência Fictícia F`,
      collectionDate: refDate,
      address: 'Rua Modelo F, 006, São Paulo/SP (Fictício)',
      latitude: -23.566,
      longitude: -46.652,
      transactionType: 'transacao',
      totalPrice: 1_410_000,
      area: 120,
      unitPrice: 11750,
      standard: 'Médio',
      conservation: 'Bom (C)',
      locationIndex: 1.03,
      ageYears: 9,
      bedrooms: 2,
      bathrooms: 2,
      parkingSpaces: 2,
      distanceKm: 0.7,
      notes: `${DEMO_NOTE} Amostra ilustrativa de mercado.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { client, property, job, documents, evidence, samples, scenarioType: 'urbano', imageIds };
}

/* ------------------------------------------------------------------ */
/* Cenario comercial                                                  */
/* ------------------------------------------------------------------ */
function buildCommercialScenario(
  orgId: string,
  createdBy: string,
  now: string,
  refDate: string,
  dueDate: string,
  imageIds: string[],
): DemoScenario {
  const client: Client = {
    id: DEMO_IDS.client,
    type: 'PJ',
    name: `${DEMO_PREFIX} Comércio Exemplo Ltda`,
    document: '11.222.333/0001-44',
    email: 'contato@comercioexemplo.demo.local',
    phone: '(11) 3000-4321',
    address: 'Av. Fictícia das Nações, 1500, loja 12, Centro',
    city: 'São Paulo',
    state: 'SP',
    notes: `${DEMO_NOTE} Contratante fictício (PJ) usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const property: Property = {
    id: DEMO_IDS.property,
    code: 'DEMO-C01',
    title: `${DEMO_PREFIX} Loja Comercial — Centro (120 m²)`,
    category: 'urbano',
    propertyType: 'Loja',
    purpose: 'Locação Comercial',
    requesterName: client.name,
    address: 'Av. Fictícia das Nações, 1500, loja 12',
    street: 'Av. Fictícia das Nações',
    streetNumber: '1500',
    complement: 'Loja 12',
    neighborhood: 'Centro',
    city: 'São Paulo',
    state: 'SP',
    zipCode: '01001-000',
    latitude: -23.5505,
    longitude: -46.6333,
    geocodeSource: 'demo',
    geocodePrecision: 'manual',
    matricula: `${DEMO_PREFIX} 789.012/SP`,
    cartorio: `${DEMO_PREFIX} 1º Ofício de Registro de Imóveis`,
    inscricaoImobiliaria: `${DEMO_PREFIX} 98.765.432-1`,
    landArea: 0,
    builtArea: 150,
    privateArea: 120,
    usefulArea: 110,
    bedrooms: 0,
    bathrooms: 2,
    parkingSpaces: 0,
    floors: 1,
    constructiveStandard: 'Padrão Comercial',
    conservationState: 'Bom (B)',
    apparentAge: 15,
    topography: 'Plano',
    infrastructure: 'Pavimentação, água, esgoto, energia elétrica, fibra óptica e ar-condicionado central.',
    surroundings: 'Região comercial com grande fluxo de pedestres e transporte público.',
    regionCharacteristics: 'Polo comercial central, proximidade de bancos, correios e shopping.',
    clientId: client.id,
    notes: `${DEMO_NOTE} Imóvel fictício comercial usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const job: TechnicalJob = {
    id: DEMO_IDS.job,
    code: 'DEMO-CV-01',
    title: `${DEMO_PREFIX} Avaliação de Locação Comercial — Loja Centro`,
    modality: 'avaliacao_urbana' as JobModality,
    status: 'planejamento',
    clientId: client.id,
    propertyId: property.id,
    purpose: 'Locação Comercial (Demonstração)',
    objective:
      'Determinação do valor de locação mensal do imóvel comercial com base no método comparativo direto de locações similares na região.',
    referenceDate: refDate,
    dueDate,
    valuationMethod: 'comparativo_direto',
    notes: `${DEMO_NOTE} Trabalho fictício de locação comercial criado apenas para testar o onboarding.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const documents: PropertyDocument[] = [
    {
      id: DEMO_IDS.documentMatricula,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Certidão de matrícula do imóvel comercial`,
      category: 'matricula_registro' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'matricula-comercial-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de documento comercial. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentIptu,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — IPTU comercial exercício de referência`,
      category: 'documento_municipal' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'iptu-comercial-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de IPTU comercial. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentEscritura,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Contrato de locação comercial`,
      category: 'escritura' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'contrato-locacao-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de contrato. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentPlanta,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Planta da loja comercial (ilustrativa)`,
      category: 'planta' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'planta-loja-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de planta comercial. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentHabiteSe,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Alvará de funcionamento (ilustrativo)`,
      category: 'alvara_licenca' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'alvara-funcionamento-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de alvará. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const evidence: PropertyEvidence[] = [
    {
      id: DEMO_IDS.evidenceFachada,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia da fachada da loja (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo da fachada do estabelecimento comercial.',
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'fachada-loja-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
    {
      id: DEMO_IDS.evidenceInterna,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia do salão comercial (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo do ambiente interno da loja.',
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'salao-comercial-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
  ];

  const samples: MarketSample[] = [
    {
      id: DEMO_IDS.sample01,
      code: 'DEMO-CM-01',
      source: `${DEMO_PREFIX} Portal Imobiliário Comercial A`,
      collectionDate: refDate,
      address: 'Av. Fictícia das Nações, 1400, São Paulo/SP',
      latitude: -23.551,
      longitude: -46.634,
      transactionType: 'oferta',
      totalPrice: 4_500,
      area: 100,
      unitPrice: 45,
      standard: 'Médio',
      conservation: 'Bom',
      locationIndex: 1.1,
      ageYears: 12,
      bedrooms: 0,
      bathrooms: 1,
      parkingSpaces: 0,
      distanceKm: 0.3,
      notes: `${DEMO_NOTE} Amostra ilustrativa de locação comercial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample02,
      code: 'DEMO-CM-02',
      source: `${DEMO_PREFIX} Imobiliária Comercial B`,
      collectionDate: refDate,
      address: 'Rua Fictícia do Comércio, 300, São Paulo/SP',
      latitude: -23.552,
      longitude: -46.635,
      transactionType: 'oferta',
      totalPrice: 5_200,
      area: 120,
      unitPrice: 43,
      standard: 'Bom',
      conservation: 'Bom (C)',
      locationIndex: 1.05,
      ageYears: 10,
      bedrooms: 0,
      bathrooms: 2,
      parkingSpaces: 0,
      distanceKm: 0.5,
      notes: `${DEMO_NOTE} Amostra ilustrativa de locação comercial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample03,
      code: 'DEMO-CM-03',
      source: `${DEMO_PREFIX} Anúncio direto C`,
      collectionDate: refDate,
      address: 'Praça Fictícia Central, 50, São Paulo/SP',
      latitude: -23.549,
      longitude: -46.632,
      transactionType: 'oferta',
      totalPrice: 6_000,
      area: 140,
      unitPrice: 43,
      standard: 'Alto',
      conservation: 'Bom (C)',
      locationIndex: 1.2,
      ageYears: 8,
      bedrooms: 0,
      bathrooms: 2,
      parkingSpaces: 0,
      distanceKm: 0.2,
      notes: `${DEMO_NOTE} Amostra ilustrativa de locação comercial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { client, property, job, documents, evidence, samples, scenarioType: 'comercial', imageIds };
}

/* ------------------------------------------------------------------ */
/* Cenario rural                                                      */
/* ------------------------------------------------------------------ */
function buildRuralScenario(
  orgId: string,
  createdBy: string,
  now: string,
  refDate: string,
  dueDate: string,
  imageIds: string[],
): DemoScenario {
  const client: Client = {
    id: DEMO_IDS.client,
    type: 'PF',
    name: `${DEMO_PREFIX} Fazenda Exemplo Agropecuária`,
    document: '111.222.333-44',
    email: 'contato@fazendaexemplo.demo.local',
    phone: '(11) 99000-4321',
    address: 'Estrada Fictícia Rural, km 15, Zona Rural',
    city: 'Sorocaba',
    state: 'SP',
    notes: `${DEMO_NOTE} Contratante fictício rural usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const property: Property = {
    id: DEMO_IDS.property,
    code: 'DEMO-R01',
    title: `${DEMO_PREFIX} Fazenda Rural — Zona Rural de Sorocaba (50 ha)`,
    category: 'rural',
    propertyType: 'Fazenda',
    purpose: 'Garantia Agrícola',
    requesterName: client.name,
    address: 'Estrada Fictícia Rural, km 15',
    street: 'Estrada Fictícia Rural',
    streetNumber: 'km 15',
    complement: 'Sede da fazenda',
    neighborhood: 'Zona Rural',
    city: 'Sorocaba',
    state: 'SP',
    zipCode: '18000-000',
    latitude: -23.5000,
    longitude: -47.4500,
    geocodeSource: 'demo',
    geocodePrecision: 'manual',
    matricula: `${DEMO_PREFIX} 456.789/SP`,
    cartorio: `${DEMO_PREFIX} Ofício Único de Registro de Imóveis`,
    inscricaoImobiliaria: `${DEMO_PREFIX} 54.321.000-0`,
    landArea: 500000,
    builtArea: 450,
    privateArea: 400,
    usefulArea: 380,
    ruralAreaHa: 50,
    bedrooms: 3,
    bathrooms: 2,
    parkingSpaces: 4,
    floors: 2,
    constructiveStandard: 'Simples',
    conservationState: 'Bom (C)',
    apparentAge: 20,
    topography: 'Ondulado',
    infrastructure: 'Poço artesiano, energia elétrica, acesso de terra, cerca em tela.',
    surroundings: 'Área rural com vegetação nativa, pastagem e lavoura.',
    regionCharacteristics: 'Região agrícola, proximidade de rodovia municipal e cooperativa.',
    clientId: client.id,
    notes: `${DEMO_NOTE} Imóvel fictício rural usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const job: TechnicalJob = {
    id: DEMO_IDS.job,
    code: 'DEMO-RA-01',
    title: `${DEMO_PREFIX} Avaliação Rural — Fazenda Sorocaba`,
    modality: 'avaliacao_rural' as JobModality,
    status: 'planejamento',
    clientId: client.id,
    propertyId: property.id,
    purpose: 'Garantia Agrícola (Demonstração)',
    objective:
      'Determinação do valor de mercado da propriedade rural com base na produtividade da área e preços de terras similares na região.',
    referenceDate: refDate,
    dueDate,
    valuationMethod: 'comparativo_direto',
    notes: `${DEMO_NOTE} Trabalho fictício de avaliação rural criado apenas para testar o onboarding.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  const documents: PropertyDocument[] = [
    {
      id: DEMO_IDS.documentMatricula,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Certidão de matrícula do imóvel rural`,
      category: 'matricula_registro' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'matricula-rural-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de documento rural. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentIptu,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — ITR (Imposto Territorial Rural)`,
      category: 'documento_municipal' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'itr-rural-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de ITR. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentEscritura,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Escritura pública da fazenda`,
      category: 'escritura' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'escritura-fazenda-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de escritura rural. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentPlanta,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Planta da fazenda (ilustrativa)`,
      category: 'planta' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'planta-fazenda-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de planta rural. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.documentHabiteSe,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Licença ambiental rural (ilustrativo)`,
      category: 'documento_ambiental' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'licenca-ambiental-demo.pdf',
      mimeType: 'application/pdf',
      notes: `${DEMO_NOTE} Exemplo ilustrativo de licença ambiental. Não é um documento oficial.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const evidence: PropertyEvidence[] = [
    {
      id: DEMO_IDS.evidenceFachada,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia da sede da fazenda (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo da área externa da sede rural.',
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'sede-fazenda-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
    {
      id: DEMO_IDS.evidenceInterna,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia da área produtiva (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo da área de cultivo ou pastagem.',
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'area-produtiva-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
  ];

  const samples: MarketSample[] = [
    {
      id: DEMO_IDS.sample01,
      code: 'DEMO-RM-01',
      source: `${DEMO_PREFIX} Portal de Terras Rurais A`,
      collectionDate: refDate,
      address: 'Estrada Fictícia Rural, km 10, Sorocaba/SP',
      latitude: -23.495,
      longitude: -47.455,
      transactionType: 'oferta',
      totalPrice: 750_000,
      area: 500000,
      unitPrice: 1.5,
      standard: 'Simples',
      conservation: 'Bom',
      locationIndex: 0.8,
      ageYears: 15,
      bedrooms: 2,
      bathrooms: 1,
      parkingSpaces: 2,
      distanceKm: 3.0,
      notes: `${DEMO_NOTE} Amostra ilustrativa de propriedade rural.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample02,
      code: 'DEMO-RM-02',
      source: `${DEMO_PREFIX} Corretor de Imóveis Rurais B`,
      collectionDate: refDate,
      address: 'Estrada Rural Fictícia, km 20, Sorocaba/SP',
      latitude: -23.505,
      longitude: -47.445,
      transactionType: 'transacao',
      totalPrice: 900_000,
      area: 600000,
      unitPrice: 1.5,
      standard: 'Médio',
      conservation: 'Bom (C)',
      locationIndex: 0.9,
      ageYears: 12,
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 3,
      distanceKm: 5.0,
      notes: `${DEMO_NOTE} Amostra ilustrativa de propriedade rural.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEMO_IDS.sample03,
      code: 'DEMO-RM-03',
      source: `${DEMO_PREFIX} Leilão Judicial Rural C`,
      collectionDate: refDate,
      address: 'Estrada Fictícia, km 8, Sorocaba/SP',
      latitude: -23.498,
      longitude: -47.452,
      transactionType: 'oferta',
      totalPrice: 600_000,
      area: 400000,
      unitPrice: 1.5,
      standard: 'Simples',
      conservation: 'Regular',
      locationIndex: 0.7,
      ageYears: 25,
      bedrooms: 1,
      bathrooms: 1,
      parkingSpaces: 1,
      distanceKm: 7.0,
      notes: `${DEMO_NOTE} Amostra ilustrativa de propriedade rural.`,
      isDemo: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { client, property, job, documents, evidence, samples, scenarioType: 'rural', imageIds };
}
