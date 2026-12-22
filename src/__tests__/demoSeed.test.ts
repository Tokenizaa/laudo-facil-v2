import { describe, expect, it, beforeEach, vi } from 'vitest';

// --- Mock de ./lib/firebase (auth/db usados pelo dataService) ---
vi.mock('../lib/firebase', () => ({
  auth: {
    currentUser: { uid: 'usuario_teste', email: 'teste@exemplo.local', emailVerified: true },
  },
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: {
    CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write',
  },
}));

// --- Mock do Firebase/Firestore (mocks obtidos via vi.mocked abaixo) ---
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, path: string) => ({ path })),
  getDoc: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  collection: vi.fn(() => ({})),
  getDocs: vi.fn().mockResolvedValue({ docs: [] }),
  serverTimestamp: vi.fn(() => 'server_timestamp'),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  })),
}));

import { auth } from '../lib/firebase';
import { clearDemoData, seedExplicitDemoData } from '../lib/dataService';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';
import { DEMO_IDS } from '../data/demoFixtures';

const ORG_ID = 'org_teste';
const getDocMock: any = vi.mocked(getDoc);
const setDocMock = vi.mocked(setDoc);
const updateDocMock = vi.mocked(updateDoc);
const deleteDocMock = vi.mocked(deleteDoc);

const demoPaths = () => [
  `organizations/${ORG_ID}/clients/${DEMO_IDS.client}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/documents/${DEMO_IDS.documentMatricula}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/documents/${DEMO_IDS.documentIptu}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/documents/${DEMO_IDS.documentEscritura}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/documents/${DEMO_IDS.documentPlanta}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/documents/${DEMO_IDS.documentHabiteSe}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/evidence/${DEMO_IDS.evidenceFachada}`,
  `organizations/${ORG_ID}/properties/${DEMO_IDS.property}/evidence/${DEMO_IDS.evidenceInterna}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}/samples/${DEMO_IDS.sample01}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}/samples/${DEMO_IDS.sample02}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}/samples/${DEMO_IDS.sample03}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}/samples/${DEMO_IDS.sample04}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}/samples/${DEMO_IDS.sample05}`,
  `organizations/${ORG_ID}/jobs/${DEMO_IDS.job}/samples/${DEMO_IDS.sample06}`,
];

describe('seedExplicitDemoData (carga global de demonstracao)', () => {
  beforeEach(() => {
    vi.mocked(auth).currentUser = {
      uid: 'usuario_teste',
      email: 'teste@exemplo.local',
      emailVerified: true,
    } as any;
    getDocMock.mockClear();
    setDocMock.mockClear();
    updateDocMock.mockClear();
    deleteDocMock.mockClear();
  });

  it('cria todos os registros com marcador DEMO em organizacao vazia', async () => {
    // getDoc retorna "nao existe" para tudo => contabiliza como criacao
    getDocMock.mockResolvedValue({ exists: () => false } as any);

    const result = await seedExplicitDemoData(ORG_ID);

    expect(result.created.clients).toBe(1);
    expect(result.created.properties).toBe(1);
    expect(result.created.jobs).toBe(1);
    expect(result.created.documents).toBe(5);
    expect(result.created.evidence).toBe(2);
    expect(result.created.samples).toBe(6);
    expect(result.failures).toEqual([]);

    // Todos os registros gravados carregam isDemo: true
    const written = [...setDocMock.mock.calls, ...updateDocMock.mock.calls]
      .map((call) => call[1])
      .filter((data: any) => data && typeof data === 'object' && 'isDemo' in data);
    expect(written.length).toBeGreaterThan(0);
    expect(written.every((data: any) => data.isDemo === true)).toBe(true);
  });

  it('e idempotente: reexecutar nao duplica (contabiliza como ja existentes)', async () => {
    getDocMock.mockResolvedValue({ exists: () => false } as any);
    await seedExplicitDemoData(ORG_ID);

    // Segunda execucao: getDoc retorna "existe" => contabiliza como ja existente
    getDocMock.mockResolvedValue({ exists: () => true } as any);
    const result2 = await seedExplicitDemoData(ORG_ID);

    expect(result2.created.clients).toBe(0);
    expect(result2.created.properties).toBe(0);
    expect(result2.created.jobs).toBe(0);
    expect(result2.existing.clients).toBe(1);
    expect(result2.existing.properties).toBe(1);
    expect(result2.existing.jobs).toBe(1);
    expect(result2.failures).toEqual([]);
  });
});

describe('clearDemoData (remocao isolada da demonstracao)', () => {
  beforeEach(() => {
    vi.mocked(auth).currentUser = {
      uid: 'usuario_teste',
      email: 'teste@exemplo.local',
      emailVerified: true,
    } as any;
    getDocMock.mockClear();
    setDocMock.mockClear();
    updateDocMock.mockClear();
    deleteDocMock.mockClear();
  });

  it('remove apenas registros de demonstracao', async () => {
    // Sementeia (getDoc => nao existe) para que o fluxo de remocao tenha alvos
    getDocMock.mockResolvedValue({ exists: () => false } as any);
    await seedExplicitDemoData(ORG_ID);

    const result = await clearDemoData(ORG_ID);

    // Registros principais sao deletados por ID deterministico
    expect(result.removed.clients).toBe(1);
    expect(result.removed.properties).toBe(1);
    expect(result.removed.jobs).toBe(1);
    expect(result.failures).toEqual([]);

    const deletedPaths = deleteDocMock.mock.calls.map((call) => call[0].path);
    const mainPaths = demoPaths().slice(0, 3); // cliente, imovel, trabalho
    for (const p of mainPaths) expect(deletedPaths).toContain(p);
  });
});
