/**
 * Fábrica centralizada de dados de demonstração (fixtures) do Laudo Fácil V2.
 *
 * Única fonte da verdade para dados fictícios usados:
 *  - pelo botão global "Carregar dados [DEMO]" do Dashboard;
 *  - pelos botões "Preencher com dados de teste" das 7 etapas do FirstAccessOnboarding;
 *  - pelos botões "Preencher com dados de teste" do onboarding de criação de trabalho;
 *  - pelos geradores e testes de documentos/PDFs de demonstração.
 *
 * Regras obrigatórias de fidedignidade e segurança:
 *  - Todos os nomes, empresas, endereços, e-mails, telefones e registros são 100% fictícios.
 *  - E-mails utilizam exclusivamente o domínio reservado RFC 2606 `@example.invalid`.
 *  - Telefones utilizam somente faixas zeradas/reservadas `(00) 0000-...`.
 *  - CPF, CNPJ, matrícula, inscrição municipal e CREA são marcadores fictícios não oficiais.
 *  - Todo registro é marcado com `isDemo: true`, prefixo `[DEMO]` e origem `demo_seed`.
 *  - Nenhum dado real é copiado ou sobrescrito; documentos gerados carregam tarja permanente:
 *    DOCUMENTO DE DEMONSTRAÇÃO — DADOS FICTÍCIOS — SEM VALIDADE OFICIAL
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
  TechnicalJob,
  TechnicalReport,
  ValuationMethod,
} from '../types/domain';

export const DEMO_PREFIX = '[DEMO]';
export const DEMO_DATA_ORIGIN = 'demo_seed' as const;
export const DEMO_NOTE = 'Registro fictício de demonstração. Não é um dado real.';
export const DEMO_ORG_NOTE = 'Cenário fictício usado apenas para testar fluxos da plataforma.';
export const DEMO_DOCUMENT_BANNER =
  'DOCUMENTO DE DEMONSTRAÇÃO — DADOS FICTÍCIOS — SEM VALIDADE OFICIAL';

/** Identificadores determinísticos (por organização) para idempotência. */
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
  findings: InspectionFinding[];
  calculation: CalculationRecord;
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

/** Helper único para detectar se qualquer texto ou entidade pertence a demonstração. */
export function isDemoMarked(entity?: {
  isDemo?: boolean;
  name?: string;
  title?: string;
  code?: string;
  notes?: string;
  source?: string;
  sourceOrigin?: string;
  origin?: string;
}): boolean {
  if (!entity) return false;
  if (entity.isDemo === true) return true;
  const hay = [
    entity.name,
    entity.title,
    entity.code,
    entity.notes,
    entity.source,
    entity.sourceOrigin,
    entity.origin,
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
  return (
    hay.includes('[DEMO]') ||
    hay.includes('DEMO_SEED') ||
    hay.includes('DOCUMENTO DE DEMONSTRA') ||
    hay.includes('DADOS FICT')
  );
}

/**
 * Constrói o cenário único e coerente de demonstração:
 *  - Empresa fictícia: [DEMO] Horizonte Avaliações & Engenharia Ltda.
 *  - Responsável técnico fictício: [DEMO] Eng. Helena Duarte Costa (DEMO-CREA-000000/SP)
 *  - Cliente PF contratante: [DEMO] Maria Almeida Campos (maria.almeida@example.invalid)
 *  - Cliente PJ opcional: [DEMO] Aurora Empreendimentos Fictícios Ltda.
 *  - Proprietário distinto: [DEMO] Carlos Eduardo Nogueira (Proprietário Fictício)
 *  - Imóvel residencial urbano (~80 m², 2 quartos, 2 banheiros, 2 vagas, endereço fictício)
 *  - Imóvel comercial opcional (sala comercial fictícia 65 m²)
 *  - Avaliação urbana + Vistoria de constatação vinculadas ao mesmo cliente/imóvel
 *  - Documentos, evidências, amostras e cálculo fictícios coerentes entre si.
 */
export function buildDemoScenario(orgId: string, createdBy: string): DemoScenario {
  const now = nowIso();
  const refDate = refDateIso();
  const dueDate = plusDaysIso(30);
  const ownerName = `${DEMO_PREFIX} Carlos Eduardo Nogueira (Proprietário Fictício)`;

  // --- 0. Responsável técnico, usuário demo e organização fictícia ---
  const technicalResponsible: DemoTechnicalResponsible = {
    name: `${DEMO_PREFIX} Eng. Helena Duarte Costa`,
    formation: 'Engenharia Civil (Perfil Fictício)',
    councilType: 'CREA',
    registrationNumber: 'DEMO-CREA-000000/SP',
    artRrtPlaceholder: 'DEMO-ART-0000000 (SEM VALIDADE)',
    email: 'helena.rt@example.invalid',
    phone: '(00) 0000-0001',
  };

  const demoUser: DemoUserSummary = {
    uid: createdBy || DEMO_IDS.user,
    displayName: `${DEMO_PREFIX} Usuário Demonstração`,
    email: 'usuario.demo@example.invalid',
    role: 'admin',
    status: 'ativo',
  };

  const organization: Organization = {
    id: orgId || DEMO_IDS.organization,
    name: `${DEMO_PREFIX} Horizonte Avaliações & Engenharia Ltda.`,
    cnpj: '00.000.000/0000-00',
    city: 'São Paulo',
    state: 'SP',
    address: 'Avenida Demonstração Técnica, 1000, Conjunto 00, Bairro Modelo (Endereço Fictício)',
    phone: '(00) 0000-0000',
    email: 'contato.horizonte@example.invalid',
    technicalResponsible: technicalResponsible.name,
    professionalRegistration: technicalResponsible.registrationNumber,
    onboardingCompleted: false,
    onboardingStep: 1,
    isDemo: true,
    ownerUid: demoUser.uid,
    createdAt: now,
    updatedAt: now,
  };

  // --- 1. Cliente PF / contratante (fictício) ---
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

  // --- 1b. Cliente PJ (variante fictícia opcional) ---
  const clientPJ: Client = {
    id: DEMO_IDS.clientPJ,
    type: 'PJ',
    name: `${DEMO_PREFIX} Aurora Empreendimentos Fictícios Ltda.`,
    document: '00.000.000/0001-00',
    email: 'contratante.aurora@example.invalid',
    phone: '(00) 0000-0002',
    address: 'Alameda Modelo Corporativo, 000, Sala 00, Centro Fictício — São Paulo/SP',
    city: 'São Paulo',
    state: 'SP',
    notes: `${DEMO_NOTE} Origem: ${DEMO_DATA_ORIGIN}. Pessoa jurídica fictícia para teste de cadastro PJ.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  // --- 2. Imóvel residencial objeto do trabalho (fictício, coerente com o cliente e proprietário distinto) ---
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

  // --- 2b. Imóvel comercial (variante fictícia opcional) ---
  const commercialProperty: Property = {
    id: DEMO_IDS.commercialProperty,
    code: 'DEMO-C01',
    title: `${DEMO_PREFIX} Sala Comercial — Ed. Modelo Central (65 m²)`,
    category: 'urbano',
    propertyType: 'Sala comercial',
    purpose: 'Locação / Valor de mercado (Demonstração)',
    requesterName: clientPJ.name,
    ownerName,
    address: 'Avenida Comercial Fictícia, 000, Sala 402 (Endereço Fictício)',
    street: 'Avenida Comercial Fictícia',
    streetNumber: '000',
    complement: 'Sala 402',
    neighborhood: 'Centro Modelo',
    city: 'São Paulo',
    state: 'SP',
    zipCode: '00000-001',
    matricula: `${DEMO_PREFIX} MAT-000.002 (Fictícia)`,
    cartorio: `${DEMO_PREFIX} Ofício de Registro Fictício`,
    inscricaoImobiliaria: `${DEMO_PREFIX} IPTU-000.000-1`,
    landArea: 0,
    builtArea: 88,
    privateArea: 65,
    usefulArea: 62,
    bathrooms: 1,
    parkingSpaces: 1,
    constructiveStandard: 'Médio',
    conservationState: 'Bom (C)',
    apparentAge: 8,
    topography: 'Plano',
    clientId: clientPJ.id,
    notes: `${DEMO_NOTE} Origem: ${DEMO_DATA_ORIGIN}. Imóvel comercial fictício para testes opcionais.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  // --- 3. Trabalho técnico: Avaliação (fictício, vinculado ao cliente e ao imóvel) ---
  const job: TechnicalJob = {
    id: DEMO_IDS.job,
    code: 'DEMO-AV-01',
    title: `${DEMO_PREFIX} Avaliação de Mercado — Apartamento Jardim Paulista`,
    modality: 'avaliacao_urbana',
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

  // --- 3b. Trabalho técnico: Vistoria (variante coerente com o mesmo imóvel/cliente) ---
  const inspectionJob: TechnicalJob = {
    id: DEMO_IDS.inspectionJob,
    code: 'DEMO-VS-01',
    title: `${DEMO_PREFIX} Vistoria de Constatação — Apartamento Jardim Paulista`,
    modality: 'vistoria_constatacao',
    status: 'planejamento',
    clientId: client.id,
    propertyId: property.id,
    purpose: 'Registro técnico das condições físicas (Demonstração)',
    objective:
      'Registro ilustrativo de constatações físicas e estado aparente de conservação do imóvel fictício.',
    referenceDate: refDate,
    dueDate,
    normativeEdition: 'ABNT NBR 13752 (referência estrutural — demonstração)',
    artRrtNumber: technicalResponsible.artRrtPlaceholder,
    notes: `${DEMO_NOTE} Origem: ${DEMO_DATA_ORIGIN}. Trabalho fictício de vistoria para validação documental.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  // --- 4. Documentos de exemplo (metadata_only: sem arquivo real nem simulação oficial) ---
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

  // --- 5. Evidências de exemplo (metadata_only: sem arquivo real) ---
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

  // --- 6. Amostras de mercado de exemplo (coerentes com o imóvel: urbano, ~80 m², endereços fictícios) ---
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

  // --- 7. Constatações ilustrativas de vistoria ---
  const findings: InspectionFinding[] = [
    {
      id: DEMO_IDS.finding01,
      number: 1,
      room: 'Sala de estar (fictício)',
      element: 'Pintura interna',
      category: 'Acabamento',
      statementType: 'constatacao',
      severity: 'baixa',
      description: 'Desgaste leve e esperado em pintura acrílica; sem sinais de infiltração no cenário fictício.',
      recommendation: 'Manutenção preventiva simples na próxima repintura.',
      createdBy,
      createdAt: now,
    },
    {
      id: DEMO_IDS.finding02,
      number: 2,
      room: 'Banheiro social (fictício)',
      element: 'Rejunte de box',
      category: 'Vedação',
      statementType: 'constatacao',
      severity: 'media',
      description: 'Falha pontual no rejunte do piso do box no cenário de demonstração.',
      recommendation: 'Substituir rejunte para prevenir percolação de umidade.',
      createdBy,
      createdAt: now,
    },
  ];

  // --- 8. Memória de cálculo ilustrativa (valores fictícios coerentes com as amostras) ---
  const calculation: CalculationRecord = {
    id: DEMO_IDS.calculation,
    versionNumber: 1,
    method: 'comparativo_direto',
    modelName: `${DEMO_PREFIX} Média Saneada Ilustrativa (R$/m²)`,
    summary: `${DEMO_DOCUMENT_BANNER}. Cálculo ilustrativo sobre 6 amostras fictícias.`,
    estimatedValue: 924_000,
    estimatedUnitValue: 11_550,
    minInterval80: 878_000,
    maxInterval80: 970_000,
    rSquared: 0.82,
    adjustedRSquared: 0.78,
    framingGrade: 'Ilustrativo — Sem validade oficial',
    precisionGrade: 'Demonstração',
    parameters: {
      origin: DEMO_DATA_ORIGIN,
      sampleCountTotal: samples.length,
      sampleCountUsed: samples.length,
      areaPrivativa: 80,
    },
    results: {
      banner: DEMO_DOCUMENT_BANNER,
      estimatedValue: 924_000,
      estimatedUnitValue: 11_550,
    },
    warnings: [DEMO_DOCUMENT_BANNER],
    createdBy,
    createdAt: now,
  };

  return {
    origin: DEMO_DATA_ORIGIN,
    bannerText: DEMO_DOCUMENT_BANNER,
    organization,
    technicalResponsible,
    demoUser,
    ownerName,
    client,
    clientPJ,
    property,
    commercialProperty,
    job,
    inspectionJob,
    documents,
    evidence,
    samples,
    findings,
    calculation,
  };
}

/** Constrói uma minuta de laudo técnico de demonstração pronta para geração de PDF. */
export function buildDemoReportDraft(scenario: DemoScenario): TechnicalReport {
  return {
    id: DEMO_IDS.report,
    title: `${DEMO_PREFIX} Laudo Técnico de Demonstração — ${scenario.property.title}`,
    templateId: 'avaliacao_urbana_padrao',
    templateVersion: '2.0.0',
    normativeEdition: 'ABNT NBR 14653 (referência estrutural — demonstração)',
    status: 'rascunho',
    locked: false,
    activeVersion: 1,
    responsibleName: scenario.technicalResponsible.name,
    responsibleCouncil: scenario.technicalResponsible.registrationNumber,
    artRrtNumber: scenario.technicalResponsible.artRrtPlaceholder,
    conclusions: `${DEMO_DOCUMENT_BANNER}. Valor ilustrativo de referência para teste de layout e exportação: R$ 924.000,00 (R$ 11.550,00/m² sobre 80 m² privativos fictícios).`,
    sections: [
      {
        id: 'sec_1',
        number: '1',
        title: 'Aviso de Demonstração e Objetivo',
        content: `${DEMO_DOCUMENT_BANNER}. Este documento foi gerado automaticamente a partir do cenário fictício centralizado (${DEMO_DATA_ORIGIN}) com o único objetivo de testar o preenchimento e a exportação documental do Laudo Fácil.`,
        autoSource: 'none',
      },
      {
        id: 'sec_2',
        number: '2',
        title: 'Caracterização do Imóvel Fictício',
        content: `Contratante: ${scenario.client.name}. Proprietário registral fictício: ${scenario.ownerName}. Localização de demonstração: ${scenario.property.address}, ${scenario.property.city}/${scenario.property.state}.`,
        autoSource: 'property_details',
      },
      {
        id: 'sec_3',
        number: '3',
        title: 'Amostras e Memória de Cálculo Ilustrativa',
        content: 'Elementos comparativos fictícios inseridos exclusivamente para validar tabelas, formatação monetária e geração de PDF.',
        autoSource: 'samples_and_calc',
      },
      {
        id: 'sec_4',
        number: '4',
        title: 'Constatações de Vistoria (Demonstração)',
        content: 'Registros ilustrativos de campo vinculados ao mesmo imóvel do cenário.',
        autoSource: 'findings',
      },
      {
        id: 'sec_5',
        number: '5',
        title: 'Caderno Fotográfico Ilustrativo (Demonstração)',
        content: 'Imagens sintéticas e ilustrativas vinculadas ao cenário de demonstração, sem vínculo com imóveis reais.',
        autoSource: 'photos',
      },
      {
        id: 'sec_6',
        number: '6',
        title: 'Conclusão de Demonstração',
        content: 'Encerramento técnico simulado sem validade jurídica, mercadológica ou profissional.',
        autoSource: 'conclusion',
      },
    ],
    createdBy: scenario.demoUser.uid,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Mapeia o cenário centralizado diretamente para os formulários das 7 etapas
 * do FirstAccessOnboarding, garantindo coerência total entre todas as etapas.
 */
export function getFirstAccessOnboardingDemoData(scenario: DemoScenario) {
  return {
    step1OrgForm: {
      name: scenario.organization.name,
      cnpj: scenario.organization.cnpj ?? '00.000.000/0000-00',
      city: scenario.organization.city ?? 'São Paulo',
      state: scenario.organization.state ?? 'SP',
      address: scenario.organization.address ?? '',
      phone: scenario.organization.phone ?? '(00) 0000-0000',
      email: scenario.organization.email ?? 'contato.horizonte@example.invalid',
      technicalResponsible: scenario.technicalResponsible.name,
      professionalRegistration: scenario.technicalResponsible.registrationNumber,
    },
    step2ResponsiblePreview: {
      orgName: scenario.organization.name,
      displayName: scenario.technicalResponsible.name,
      email: scenario.technicalResponsible.email,
      role: 'admin' as const,
      status: 'ativo' as const,
      registrationNumber: scenario.technicalResponsible.registrationNumber,
      formation: scenario.technicalResponsible.formation,
      note: `${DEMO_DOCUMENT_BANNER}. Prévia ilustrativa — sua conta autenticada real e seu UID não são alterados.`,
    },
    step3ClientFormPF: {
      type: 'PF' as const,
      name: scenario.client.name,
      document: scenario.client.document ?? '000.000.000-00',
      email: scenario.client.email ?? 'maria.almeida@example.invalid',
      phone: scenario.client.phone ?? '(00) 00000-0001',
      address: scenario.client.address ?? '',
      notes: scenario.client.notes ?? DEMO_NOTE,
    },
    step3ClientFormPJ: {
      type: 'PJ' as const,
      name: scenario.clientPJ.name,
      document: scenario.clientPJ.document ?? '00.000.000/0001-00',
      email: scenario.clientPJ.email ?? 'contratante.aurora@example.invalid',
      phone: scenario.clientPJ.phone ?? '(00) 0000-0002',
      address: scenario.clientPJ.address ?? '',
      notes: scenario.clientPJ.notes ?? DEMO_NOTE,
    },
    step4PropertyForm: {
      category: 'urbano' as const,
      propertyType: scenario.property.propertyType,
      title: scenario.property.title,
      purpose: scenario.property.purpose ?? 'Garantia / Alienação fiduciária (Demonstração)',
      ownerName: scenario.ownerName,
      address: scenario.property.address ?? '',
      city: scenario.property.city,
      state: scenario.property.state,
      zipCode: scenario.property.zipCode ?? '00000-000',
      landArea: String(scenario.property.landArea ?? 0),
      builtArea: String(scenario.property.builtArea ?? 142),
      matricula: scenario.property.matricula ?? `${DEMO_PREFIX} MAT-000.001 (Fictícia)`,
      notes: scenario.property.notes ?? DEMO_NOTE,
    },
    step5JobFormValuation: {
      family: 'avaliacao' as const,
      modality: 'avaliacao_urbana' as JobModality,
      title: scenario.job.title,
      purpose: scenario.job.purpose ?? 'Garantia / Alienação fiduciária (Demonstração)',
      objective: scenario.job.objective ?? '',
      valuationMethod: (scenario.job.valuationMethod ?? 'comparativo_direto') as ValuationMethod,
      notes: scenario.job.notes ?? DEMO_NOTE,
    },
    step5JobFormInspection: {
      family: 'vistoria' as const,
      modality: 'vistoria_constatacao' as JobModality,
      title: scenario.inspectionJob.title,
      purpose: scenario.inspectionJob.purpose ?? '',
      objective: scenario.inspectionJob.objective ?? '',
      valuationMethod: 'comparativo_direto' as ValuationMethod,
      notes: scenario.inspectionJob.notes ?? DEMO_NOTE,
    },
    step6DocumentForm: {
      scope: 'imovel' as const,
      category: 'matricula_registro' as PropertyDocumentCategory,
      label: scenario.documents[0]?.name ?? `${DEMO_PREFIX} Exemplo — Certidão de matrícula`,
      previewDocs: scenario.documents.slice(0, 3).map((d) => ({
        id: d.id,
        name: d.name,
        category: d.category,
        scope: 'imovel' as const,
        storageBackend: 'metadata_only' as const,
      })),
    },
    step7ReviewSummary: {
      bannerText: DEMO_DOCUMENT_BANNER,
      origin: DEMO_DATA_ORIGIN,
      note: 'Todos os campos de demonstração utilizam identificadores fictícios e não têm validade oficial.',
    },
  };
}
