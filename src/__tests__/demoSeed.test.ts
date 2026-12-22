import { describe, expect, it, beforeEach, vi } from 'vitest';

// --- Mock de ./lib/firebase (auth/db usados pelo dataService) ---
vi.mock('../lib/firebase', () => ({
  auth: {
    currentUser: { uid: 'usuario_teste', email: 'teste@exemplo.local', emailVerified: true },
  },
  db: {},
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err;
  }),
  OperationType: {
    CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write',
  },
}));

// --- Mock do Firebase/Firestore (suporta múltiplos segmentos igual ao SDK real) ---
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  getDoc: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  getDocs: vi.fn().mockResolvedValue({ docs: [] }),
  serverTimestamp: vi.fn(() => 'server_timestamp'),
  writeBatch: vi.fn(() => ({
    set: vi.fn(),
    update: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  })),
}));

import { auth } from '../lib/firebase';
import { clearDemoData, seedExplicitDemoData } from '../lib/dataService';
import {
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

const mockMemberAndExistence = (
  recordExists: boolean,
  member: { role: string; status: string } | null = { role: 'admin', status: 'ativo' },
) => {
  getDocMock.mockImplementation(async (ref: { path: string }) => {
    if (ref.path.includes('/members/')) {
      return {
        exists: () => Boolean(member),
        data: () => member,
      };
    }
    return {
      exists: () => recordExists,
      data: () => ({}),
    };
  });
};

describe('seedExplicitDemoData (carga global de demonstração)', () => {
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

  it('cria todos os registros via setDoc respeitando schema do Firestore (sem id nem strings em timestamps)', async () => {
    mockMemberAndExistence(false);

    const result = await seedExplicitDemoData(ORG_ID);

    expect(result.created.clients).toBe(1);
    expect(result.created.properties).toBe(1);
    expect(result.created.jobs).toBe(1);
    expect(result.created.documents).toBe(5);
    expect(result.created.evidence).toBe(2);
    expect(result.created.samples).toBe(6);
    expect(result.created.auditLogs).toBe(1);
    expect(result.failures).toEqual([]);

    // Nenhum create deve usar updateDoc
    expect(updateDocMock).not.toHaveBeenCalled();

    // Nenhum payload gravado pode conter campo 'id' nem timestamp em string ISO
    for (const call of setDocMock.mock.calls) {
      const ref = call[0] as unknown as { path: string };
      const data = call[1] as Record<string, unknown>;
      if (ref.path.includes('/clients/') || ref.path.includes('/properties/') || ref.path.includes('/jobs/')) {
        expect('id' in data).toBe(false);
        if ('createdAt' in data) expect(data.createdAt).toBe('server_timestamp');
        if ('updatedAt' in data) expect(data.updatedAt).toBe('server_timestamp');
      }
    }

    // Todos os registros principais carregam isDemo: true
    const demoWritten = setDocMock.mock.calls
      .map((call) => call[1] as Record<string, unknown>)
      .filter((data) => 'isDemo' in data);
    expect(demoWritten.length).toBeGreaterThanOrEqual(16);
    expect(demoWritten.every((data) => data.isDemo === true)).toBe(true);
  });

  it('é idempotente: reexecutar não duplica, não envia isDemo/id no update e não atualiza evidence imutável', async () => {
    mockMemberAndExistence(true);
    const result2 = await seedExplicitDemoData(ORG_ID);

    expect(result2.created.clients).toBe(0);
    expect(result2.created.properties).toBe(0);
    expect(result2.created.jobs).toBe(0);
    expect(result2.created.documents).toBe(0);
    expect(result2.created.evidence).toBe(0);
    expect(result2.created.samples).toBe(0);
    expect(result2.existing.clients).toBe(1);
    expect(result2.existing.properties).toBe(1);
    expect(result2.existing.jobs).toBe(1);
    expect(result2.existing.documents).toBe(5);
    expect(result2.existing.evidence).toBe(2);
    expect(result2.existing.samples).toBe(6);
    expect(result2.failures).toEqual([]);

    for (const call of updateDocMock.mock.calls) {
      const ref = call[0] as unknown as { path: string };
      const data = call[1] as unknown as Record<string, unknown>;
      // evidence é imutável (allow update: if false)
      expect(ref.path.includes('/evidence/')).toBe(false);
      expect('id' in data).toBe(false);
      expect('createdBy' in data).toBe(false);
      expect('createdAt' in data).toBe(false);
      expect('isDemo' in data).toBe(false);
      expect(data.updatedAt).toBe('server_timestamp');
    }
  });

  it('bloqueia execução e não registra auditoria de sucesso quando usuário não tem vínculo ativo', async () => {
    mockMemberAndExistence(false, null);
    const result = await seedExplicitDemoData(ORG_ID);

    expect(result.created.clients).toBe(0);
    expect(result.created.auditLogs).toBe(0);
    expect(result.failures.length).toBeGreaterThan(0);
    expect(setDocMock).not.toHaveBeenCalled();
  });

  it('bloqueia execução quando usuário tem vínculo suspenso', async () => {
    mockMemberAndExistence(false, { role: 'admin', status: 'suspenso' });
    const result = await seedExplicitDemoData(ORG_ID);

    expect(result.created.clients).toBe(0);
    expect(result.created.auditLogs).toBe(0);
    expect(result.failures[0]).toMatch(/suspenso/i);
    expect(setDocMock).not.toHaveBeenCalled();
  });

  it('não silencia permission-denied durante verificação de existência e aborta sem gravar auditoria falsa', async () => {
    getDocMock.mockImplementation(async (ref: { path: string }) => {
      if (ref.path.includes('/members/')) {
        return { exists: () => true, data: () => ({ role: 'admin', status: 'ativo' }) };
      }
      throw Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' });
    });

    const result = await seedExplicitDemoData(ORG_ID);

    expect(result.created.clients).toBe(0);
    expect(result.created.auditLogs).toBe(0);
    expect(result.failures.length).toBe(1);
    expect(result.failures[0]).toMatch(/missing or insufficient permissions/i);
    expect(setDocMock).not.toHaveBeenCalled();
  });
});

describe('clearDemoData (remoção isolada da demonstração)', () => {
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

  it('remove apenas registros de demonstração', async () => {
    mockMemberAndExistence(false);
    await seedExplicitDemoData(ORG_ID);

    const result = await clearDemoData(ORG_ID);

    expect(result.removed.clients).toBe(1);
    expect(result.removed.properties).toBe(1);
    expect(result.removed.jobs).toBe(1);
    expect(result.failures).toEqual([]);

    const deletedPaths = deleteDocMock.mock.calls.map((call) => (call[0] as unknown as { path: string }).path);
    const mainPaths = demoPaths().slice(0, 3);
    for (const p of mainPaths) expect(deletedPaths).toContain(p);
  });
});
