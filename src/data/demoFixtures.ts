/**
 * Fábrica centralizada de dados de demonstração (fixtures) do Laudo Fácil V2.
 *
 * Única fonte da verdade para dados fictícios usados:
 *  - pelo botão global "Carregar dados [DEMO]" do Dashboard;
 *  - pelos botoes "Preencher com dados de teste" de cada etapa do onboarding de criação de trabalho.
 *
 * Regras obrigatórias:
 *  - Todo registro e' marcado com isDemo: true e codigo/titulo com o prefixo "[DEMO]".
 *  - Nunca cria cadastro real de cliente, imóvel ou documento oficial.
 *  - Nao simula upload de arquivo real, assinatura, ART/RRT nem laudo tecnico emitido.
 *  - Nao dispara tarefas de agentes, notificacoes externas ou integracoes de producao.
 *  - Os dados pertencem a um unico cenario ficticio, coerente entre si.
 */

import type {
  Client,
  Property,
  TechnicalJob,
  PropertyDocument,
  PropertyEvidence,
  MarketSample,
  PropertyDocumentCategory,
  EvidenceKind,
  StatementNature,
  StorageBackend,
} from '../types/domain';

export const DEMO_PREFIX = '[DEMO]';
export const DEMO_NOTE = 'Registro fictício de demonstração. Não é um dado real.';
export const DEMO_ORG_NOTE = 'Cenario ficticio usado apenas para testar fluxos da plataforma.';

/** Identificadores determinísticos (por organizacao) para tornarmos a operacao idempotente. */
export const DEMO_IDS = {
  client: 'demo_cli_01',
  property: 'demo_prop_01',
  job: 'demo_job_01',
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

export interface DemoScenario {
  client: Client;
  property: Property;
  job: TechnicalJob;
  documents: PropertyDocument[];
  evidence: PropertyEvidence[];
  samples: MarketSample[];
}

/** Resultado da operacao global de carga de dados de demonstracao. */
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

/** Resultado da operacao de remocao de dados de demonstracao. */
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

/**
 * Constrói o cenario unico de demonstracao: um apartamento residencial urbano de
 * aproximadamente 80 m2, 2 quartos, 2 banheiros e 2 vagas de garagem, em Sao Paulo/SP.
 * Os dados sao coerentes entre si e pertencem ao mesmo contratante/imovel/trabalho.
 */
export function buildDemoScenario(orgId: string, createdBy: string): DemoScenario {
  const now = nowIso();
  const refDate = refDateIso();
  const dueDate = plusDaysIso(30);

  // --- 1. Cliente / contratante (ficticio) ---
  const client: Client = {
    id: DEMO_IDS.client,
    type: 'PF',
    name: `${DEMO_PREFIX} Maria Silva Santos`,
    document: '111.222.333-44',
    email: 'maria.silva@exemplo-demo.local',
    phone: '(11) 98765-4321',
    address: 'Rua Fictícia das Flores, 123, apto 82, Jardim Paulista',
    city: 'São Paulo',
    state: 'SP',
    notes: `${DEMO_NOTE} Contratante fictício usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  // --- 2. Imóvel objeto do trabalho (ficticio, coerente com o cliente) ---
  const property: Property = {
    id: DEMO_IDS.property,
    code: 'DEMO-U01',
    title: `${DEMO_PREFIX} Apartamento Residencial — Jardim Paulista (80 m²)`,
    category: 'urbano',
    propertyType: 'Apartamento',
    purpose: 'Garantia / Alienação fiduciária',
    requesterName: client.name,
    address: 'Alameda Exemplo, 420, apto 82',
    street: 'Alameda Exemplo',
    streetNumber: '420',
    complement: 'Apto 82',
    neighborhood: 'Jardim Paulista',
    city: 'São Paulo',
    state: 'SP',
    zipCode: '01426-000',
    latitude: -23.5642,
    longitude: -46.6548,
    geocodeSource: 'demo',
    geocodePrecision: 'manual',
    matricula: `${DEMO_PREFIX} 123.456/SP`,
    cartorio: `${DEMO_PREFIX} 2º Oficial de Registro de Imóveis`,
    inscricaoImobiliaria: `${DEMO_PREFIX} 12.345.678-0`,
    landArea: 0,
    builtArea: 142,
    privateArea: 80,
    usefulArea: 75,
    bedrooms: 2,
    bathrooms: 2,
    parkingSpaces: 2,
    floors: 12,
    constructiveStandard: 'Médio',
    conservationState: 'Bom (C)',
    apparentAge: 10,
    topography: 'Plano',
    infrastructure: 'Pavimentação, rede de água, esgoto, energia elétrica e fibra óptica.',
    surroundings: 'Bairro consolidado com comércio, serviços e transporte coletivo.',
    regionCharacteristics: 'Zona residencial nobre, proximidade com avenidas e metrô.',
    clientId: client.id,
    notes: `${DEMO_NOTE} Imóvel fictício usado apenas em cenários de teste.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  // --- 3. Trabalho tecnico (ficticio, vinculado ao cliente e ao imóvel) ---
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
      'Determinação do valor de mercado do imóvel na data de referência, com base no método comparativo direto de dados de mercado.',
    referenceDate: refDate,
    dueDate,
    valuationMethod: 'comparativo_direto',
    notes: `${DEMO_NOTE} Trabalho fictício criado apenas para testar o onboarding e os fluxos da plataforma.`,
    isDemo: true,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  // --- 4. Documentos de exemplo (metadata_only: nao ha arquivo real nem simulacao de oficial) ---
  const documents: PropertyDocument[] = [
    {
      id: DEMO_IDS.documentMatricula,
      propertyId: property.id,
      name: `${DEMO_PREFIX} Exemplo — Certidão de matrícula do imóvel`,
      category: 'matricula_registro' as PropertyDocumentCategory,
      issueDate: refDate,
      conferenceStatus: 'pendente',
      statementNature: 'informacao_documental' as StatementNature,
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

  // --- 5. Evidencias de exemplo (metadata_only: nao ha arquivo real) ---
  const evidence: PropertyEvidence[] = [
    {
      id: DEMO_IDS.evidenceFachada,
      propertyId: property.id,
      title: `${DEMO_PREFIX} Fotografia da fachada externa (ilustrativa)`,
      kind: 'fotografia' as EvidenceKind,
      description: 'Registro ilustrativo da fachada do edifício. Não constitui prova técnica.',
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
      statementNature: 'observacao_direta' as StatementNature,
      storageBackend: 'metadata_only' as StorageBackend,
      originalFileName: 'interna-exemplo-demo.jpg',
      mimeType: 'image/jpeg',
      isDemo: true,
      createdBy,
      createdAt: now,
    },
  ];

  // --- 6. Amostras de mercado de exemplo (coerentes com o imóvel: urbano, ~80 m2, São Paulo) ---
  const samples: MarketSample[] = [
    {
      id: DEMO_IDS.sample01,
      code: 'DEMO-AM-01',
      source: `${DEMO_PREFIX} Portal Imobiliário A`,
      collectionDate: refDate,
      address: 'Alameda Exemplo, 300, São Paulo/SP',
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
      source: `${DEMO_PREFIX} Cartório / Registro (ref.)`,
      collectionDate: refDate,
      address: 'Rua Fictícia das Flores, 80, São Paulo/SP',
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
      source: `${DEMO_PREFIX} Imobiliária Local B`,
      collectionDate: refDate,
      address: 'Avenida Fictícia Paulista, 1500, São Paulo/SP',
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
      source: `${DEMO_PREFIX} Portal Imobiliário C`,
      collectionDate: refDate,
      address: 'Rua Exemplo das Rosas, 210, São Paulo/SP',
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
      source: `${DEMO_PREFIX} Imobiliária Local D`,
      collectionDate: refDate,
      address: 'Alameda Exemplo, 560, São Paulo/SP',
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
      source: `${DEMO_PREFIX} Transação informada E`,
      collectionDate: refDate,
      address: 'Rua Fictícia das Flores, 310, São Paulo/SP',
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

  return { client, property, job, documents, evidence, samples };
}
