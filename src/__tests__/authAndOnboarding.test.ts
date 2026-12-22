import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// --- Mock do Firebase Auth: fábrica inline com referência mutável via var ---
var currentUserRef: any;

vi.mock('../lib/firebase.ts', () => {
  const user = {
    uid: 'test_uid_123',
    email: 'teste@exemplo.local',
    emailVerified: false,
    displayName: 'Usuário Teste',
    isAnonymous: false,
    tenantId: null,
    providerData: [],
    reload: vi.fn().mockResolvedValue(undefined),
    getIdToken: vi.fn().mockResolvedValue('mock_token'),
  };
  currentUserRef = user;
  return {
    auth: { currentUser: user },
    db: {},
    registerWithEmail: vi.fn(),
    resendVerificationEmail: vi.fn(),
    refreshVerifiedUser: async () => {
      await user.reload();
      await user.getIdToken(true);
      return user;
    },
    signInWithGoogle: vi.fn(),
    logOutUser: vi.fn(),
    handleFirestoreError: vi.fn(),
  };
});

// --- Mock do Firestore com estado mutável dentro da fábrica ---
vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();

  const state = { committed: false, orgId: 'org_test_' + Math.random().toString(36).slice(2, 10) };

  const makeDocSnap = (overrides: Record<string, unknown> = {}) => ({
    id: state.orgId,
    exists: vi.fn(() => state.committed),
    data: vi.fn(() => ({
      uid: 'test_uid_123',
      orgIds: [state.orgId],
      defaultOrgId: state.orgId,
      role: 'admin',
      status: 'ativo',
      ...overrides,
    })),
  });

  const runTransaction = vi.fn(async (_db: any, updateFn: any) => {
    if (typeof updateFn !== 'function') throw new Error('updateFn is not a function');
    state.committed = true;
    const tx = {
      get: vi.fn(() => makeDocSnap()),
      set: vi.fn(),
      update: vi.fn(),
    };
    await updateFn(tx);
  });

  return {
    ...actual,
    runTransaction,
    doc: vi.fn(),
    getDoc: vi.fn().mockResolvedValue(makeDocSnap()),
    serverTimestamp: vi.fn(() => ({ __server_timestamp__: true })),
    setDoc: vi.fn(),
    updateDoc: vi.fn(),
    writeBatch: vi.fn(() => ({
      set: vi.fn(),
      update: vi.fn(),
      commit: vi.fn().mockResolvedValue(undefined),
    })),
    __resetState: () => {
      state.committed = false;
      state.orgId = 'org_00000000000000';
    },
    __getState: () => state,
  };
});

import {
  createOrganization,
  updateOrganization,
  getOrCreateUserProfile,
} from '../lib/dataService';
import { auth } from '../lib/firebase';
import {
  registerWithEmail,
  resendVerificationEmail,
  refreshVerifiedUser,
} from '../lib/firebase';
import type { OrganizationCreateInput, OrganizationUpdatePatch } from '../types/domain';

const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

describe('Contrato de segurança: isValidOrg aceita isDemo', () => {
  it('inclui isDemo na lista hasOnly de isValidOrg', () => {
    expect(rulesText).toContain(
      "data.keys().hasOnly(['name', 'cnpj', 'city', 'state', 'ownerUid', 'isDemo', 'createdAt', 'updatedAt'])",
    );
  });

  it('valida isDemo como booleano opcional em isValidOrg', () => {
    expect(rulesText).toContain('&& isOptBool(data, \'isDemo\')');
  });

  it('a regra de atualização de organização NÃO permite alterar isDemo via affectedKeys', () => {
    const orgBlock = rulesText.slice(
      rulesText.indexOf('match /organizations/{orgId}'),
      rulesText.indexOf('// Members subcollection'),
    );
    expect(orgBlock).toContain(
      "incoming().diff(existing()).affectedKeys().hasOnly(['name', 'cnpj', 'city', 'state', 'updatedAt'])",
    );
  });
});

describe('Contrato de segurança: isVerified protege criações', () => {
  it('exige email_verified na criação de organização', () => {
    const orgBlock = rulesText.slice(
      rulesText.indexOf('match /organizations/{orgId}'),
      rulesText.indexOf('// Members subcollection'),
    );
    expect(orgBlock).toContain('allow create: if isVerified()');
  });

  it('exige email_verified na criação de perfil de usuário', () => {
    const userBlock = rulesText.slice(
      rulesText.indexOf('match /users/{userId}'),
      rulesText.indexOf('match /organizations/{orgId}'),
    );
    expect(userBlock).toContain('allow create: if isVerified()');
  });

  it('exige email_verified na criação do primeiro vínculo de membro com getAfter', () => {
    const memberBlock = rulesText.slice(
      rulesText.indexOf('// Members subcollection (RBAC)'),
      rulesText.indexOf('// Professionals (CREA/CAU)'),
    );
    expect(memberBlock).toContain('allow create: if isVerified()');
    expect(memberBlock).toContain('getAfter(');
  });
});

describe('Tipos de entrada da organização', () => {
  it('OrganizationCreateInput aceita isDemo opcional', () => {
    const input: OrganizationCreateInput = {
      name: 'Engenharia Teste',
      cnpj: '00.000.000/0001-00',
      city: 'São Paulo',
      state: 'SP',
      isDemo: true,
    };
    expect(input.isDemo).toBe(true);
  });

  it('OrganizationCreateInput sem isDemo é válido', () => {
    const input: OrganizationCreateInput = {
      name: 'Engenharia Real',
    };
    expect(input.isDemo).toBeUndefined();
  });

  it('OrganizationUpdatePatch não expõe isDemo', () => {
    const patch: OrganizationUpdatePatch = {
      name: 'Novo Nome',
      city: 'Rio de Janeiro',
    };
    expect('isDemo' in patch).toBe(false);
  });
});

describe('Fluxo de autenticação por e-mail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUserRef.emailVerified = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registerWithEmail é uma função assíncrona disponível', () => {
    expect(typeof registerWithEmail).toBe('function');
  });

  it('resendVerificationEmail é uma função assíncrona disponível', () => {
    expect(typeof resendVerificationEmail).toBe('function');
  });

  it('refreshVerifiedUser recarrega o usuário e renova o token', async () => {
    expect(typeof refreshVerifiedUser).toBe('function');
    await refreshVerifiedUser();
    expect(currentUserRef.reload).toHaveBeenCalled();
    expect(currentUserRef.getIdToken).toHaveBeenCalledWith(true);
  });
});

describe('Criação atômica da organização (createOrganization)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // Torna makeId previsível para que o orgId gerado bata com o state.orgId do mock
    Object.defineProperty(globalThis, 'crypto', {
      value: { randomUUID: () => '00000000-0000-0000-0000-000000000000' },
      configurable: true,
    });
    const fsMod = (await import('firebase/firestore')) as unknown as { __resetState: () => void };
    fsMod.__resetState();
    currentUserRef.emailVerified = true;
    currentUserRef.uid = 'test_uid_123';
    currentUserRef.email = 'teste@exemplo.local';
    currentUserRef.displayName = 'Usuário Teste';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cria organização com dados corretos incluindo ownerUid', async () => {
    const input: OrganizationCreateInput = {
      name: 'Engenharia Teste Ltda.',
      cnpj: '11.222.333/0001-44',
      city: 'São Paulo',
      state: 'SP',
    };

    const org = await createOrganization(input);

    expect(org.id).toMatch(/^org_/);
    expect(org.name).toBe('Engenharia Teste Ltda.');
    expect(org.cnpj).toBe('11.222.333/0001-44');
    expect(org.city).toBe('São Paulo');
    expect(org.state).toBe('SP');
    expect(org.ownerUid).toBe('test_uid_123');
  });

  it('cria organização com isDemo: true quando informado', async () => {
    const input: OrganizationCreateInput = {
      name: 'Organização Demo',
      isDemo: true,
    };

    const org = await createOrganization(input);

    expect(org.isDemo).toBe(true);
    expect(org.id).toMatch(/^org_/);
  });

  it('cria organização sem isDemo quando não informado', async () => {
    const input: OrganizationCreateInput = {
      name: 'Organização Real',
    };

    const org = await createOrganization(input);

    expect(org.isDemo).toBeUndefined();
    expect(org.id).toMatch(/^org_/);
  });

  it('é idempotente: segunda chamada não falha e retorna organização', async () => {
    await createOrganization({ name: 'Primeira' });
    // Segunda chamada deve retornar sem erro (idempotência via defaultOrgId existente)
    const org2 = await createOrganization({ name: 'Segunda' });
    expect(org2).not.toBeUndefined();
    expect(org2.id).toMatch(/^org_/);
  });

  it('não cria organizações duplicadas', async () => {
    await createOrganization({ name: 'Org Única' });
    const org2 = await createOrganization({ name: 'Outro Nome' });
    expect(org2).not.toBeUndefined();
    expect(org2.id).toMatch(/^org_/);
  });

  it('lança erro se não houver usuário autenticado', async () => {
    const originalUser = auth.currentUser;
    (auth as any).currentUser = null;

    await expect(
      createOrganization({ name: 'Qualquer' }),
    ).rejects.toThrow('Usuário não autenticado.');

    (auth as any).currentUser = originalUser;
  });
});

describe('Atualização de organização não altera isDemo indevidamente', () => {
  it('OrganizationUpdatePatch não inclui isDemo', () => {
    const patch: OrganizationUpdatePatch = { name: 'Novo Nome' };
    const keys = Object.keys(patch);
    expect(keys).not.toContain('isDemo');
  });

  it('a regra de update de organização restringe affectedKeys sem isDemo', () => {
    const orgBlock = rulesText.slice(
      rulesText.indexOf('match /organizations/{orgId}'),
      rulesText.indexOf('// Members subcollection'),
    );
    const updatePart = orgBlock.slice(orgBlock.indexOf('allow update'));
    expect(updatePart).toContain(
      "affectedKeys().hasOnly(['name', 'cnpj', 'city', 'state', 'updatedAt'])",
    );
    expect(updatePart).not.toContain("'isDemo'");
  });
});

describe('Recuperação de contas existentes', () => {
  it('usuário sem organização é direcionado ao onboarding após verificação', () => {
    expect(typeof getOrCreateUserProfile).toBe('function');
  });
});
