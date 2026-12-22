import {
  App as AdminApp,
  AppOptions,
  cert,
  getApps,
  initializeApp,
} from 'firebase-admin';
import { getFirestore, FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import * as fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __storeDir = path.dirname(fileURLToPath(import.meta.url));
let firebaseConfig: { firestoreDatabaseId?: string; projectId?: string } = {};
for (const candidate of [
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
  path.resolve(__storeDir, '../../firebase-applet-config.json'),
]) {
  if (fs.existsSync(candidate)) {
    try {
      firebaseConfig = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      break;
    } catch {
      // try next candidate
    }
  }
}
import { computeDocumentSha256, makeDocumentId } from '../lib/agentDocuments.ts';
import type {
  AgentDepartmentRecord,
  AgentDocumentEditInput,
  AgentDocumentScope,
  AgentRecord,
  AgentWorkspaceDocument,
  AgentDocumentVersion,
} from '../types/agents.ts';

export const FIRESTORE_DATABASE_ID: string =
  process.env.FIRESTORE_DATABASE_ID ||
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  '';

export class AdminFirestoreUnavailable extends Error {
  constructor(message = 'Firebase Admin SDK nao inicializado: credenciais de servico nao configuradas neste ambiente.') {
    super(message);
    this.name = 'AdminFirestoreUnavailable';
  }
}

let adminApp: AdminApp | null = null;
let adminDb: Firestore | null = null;
let adminInitializationError: Error | null = null;

function ensureAdminFirestore(): Firestore {
  if (adminDb) return adminDb;
  if (adminInitializationError) throw adminInitializationError;

  try {
    if (!FIRESTORE_DATABASE_ID || FIRESTORE_DATABASE_ID === '(default)') {
      throw new AdminFirestoreUnavailable(
        'Database ID nomeado do Firestore obrigatorio no Admin SDK; (default) nao e permitido.',
      );
    }

    let credentialOpts: AppOptions = {};
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
    const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;

    if (serviceAccountJson) {
      credentialOpts = { credential: cert(JSON.parse(serviceAccountJson)) };
    } else if (serviceAccountPath) {
      const keyFile = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      credentialOpts = { credential: cert(keyFile) };
    }

    const projectId =
      process.env.FIREBASE_PROJECT_ID ||
      (firebaseConfig as { projectId?: string }).projectId;
    if (!projectId) {
      throw new AdminFirestoreUnavailable('FIREBASE_PROJECT_ID ausente para inicializar o Admin SDK.');
    }
    credentialOpts.projectId = projectId;

    const existing = getApps().find((a) => a.name === 'laudo-facil-admin');
    adminApp = existing ?? initializeApp(credentialOpts, 'laudo-facil-admin');
    adminDb = getFirestore(adminApp, FIRESTORE_DATABASE_ID);
    return adminDb;
  } catch (err) {
    adminInitializationError = err instanceof Error ? err : new Error(String(err));
    throw adminInitializationError;
  }
}

export function isAdminFirestoreAvailable(): boolean {
  try {
    ensureAdminFirestore();
    return true;
  } catch {
    return false;
  }
}

export function getAdminFirestore(): Firestore {
  return ensureAdminFirestore();
}

function agentDocsRef(orgId: string): import('firebase-admin/firestore').CollectionReference<import('firebase-admin/firestore').DocumentData> {
  return getAdminFirestore()
    .collection('organizations')
    .doc(orgId)
    .collection('agentWorkspaceDocuments');
}

function versionsRef(orgId: string): import('firebase-admin/firestore').CollectionReference<import('firebase-admin/firestore').DocumentData> {
  return getAdminFirestore()
    .collection('organizations')
    .doc(orgId)
    .collection('agentDocumentVersions');
}

function stripUndefined<T extends object>(obj: T): T {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean as unknown as T;
}

export interface AgentDocumentRecord extends AgentWorkspaceDocument {
  createdAt?: unknown;
}

export async function listAgentDocuments(
  orgId: string,
  options: { scope?: AgentDocumentScope; agentId?: string; limit?: number } = {},
): Promise<AgentDocumentRecord[]> {
  const db = getAdminFirestore();
  let query = db
    .collection('organizations')
    .doc(orgId)
    .collection('agentWorkspaceDocuments')
    .orderBy('updatedAt', 'desc');
  if (options.scope) query = query.where('scope', '==', options.scope);
  if (options.agentId) query = query.where('agentId', '==', options.agentId);
  if (options.limit) query = query.limit(options.limit);

  const snap = await query.get();
  return snap.docs.map((d) => ({ documentId: d.id, ...d.data() } as AgentDocumentRecord));
}

export async function getAgentDocument(
  orgId: string,
  documentId: string,
): Promise<AgentWorkspaceDocument | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agentWorkspaceDocuments')
    .doc(documentId)
    .get();
  if (!snap.exists) return null;
  return snap.data() as AgentWorkspaceDocument;
}

export async function getAgentDocumentByAgentAndFile(
  orgId: string,
  scope: AgentDocumentScope,
  agentId: string | null,
  fileName: string,
): Promise<AgentWorkspaceDocument | null> {
  const documentId = makeDocumentId({ organizationId: orgId, scope, agentId, fileName });
  return getAgentDocument(orgId, documentId);
}

export async function listDocumentVersions(
  orgId: string,
  documentId: string,
): Promise<AgentDocumentVersion[]> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agentDocumentVersions')
    .where('documentId', '==', documentId)
    .orderBy('version', 'desc')
    .get();
  return snap.docs.map((d) => d.data() as AgentDocumentVersion);
}

export async function createDocumentVersion(
  orgId: string,
  input: AgentDocumentEditInput,
  authorUid: string,
): Promise<{ document: AgentWorkspaceDocument; version: AgentDocumentVersion; _conflict: boolean }> {
  const db = getAdminFirestore();
  const serverTs = FieldValue.serverTimestamp();

  const result = await db.runTransaction(async (tx: Transaction) => {
    const docRef = db
      .collection('organizations')
      .doc(orgId)
      .collection('agentWorkspaceDocuments')
      .doc(input.documentId);

    const existingSnap = await tx.get(docRef);
    let current: AgentWorkspaceDocument | null = null;
    if (existingSnap.exists) current = existingSnap.data() as AgentWorkspaceDocument;

    const sha256 = computeDocumentSha256(input.content);
    const nextVersion = current ? current.version + 1 : 1;
    const conflict = Boolean(current && current.sha256 !== sha256 && current.content !== input.content);

    const documentRecord: AgentWorkspaceDocument = {
      documentId: input.documentId,
      organizationId: orgId,
      agentId: current?.agentId ?? null,
      scope: current?.scope ?? 'individual',
      fileName: current?.fileName ?? '',
      content: input.content,
      originalPath: current?.originalPath ?? '',
      version: nextVersion,
      sha256: computeDocumentSha256(input.content),
      isLegacy: current?.isLegacy ?? false,
      updatedAt: serverTs,
      updatedBy: authorUid,
      changeNote: input.changeNote,
      migratedAt: current?.migratedAt,
    };

    tx.set(
      docRef,
      stripUndefined({
        ...documentRecord,
        ...(!existingSnap.exists ? { createdAt: serverTs } : {}),
      }),
      { merge: true },
    );

    const versionId = `adv_${orgId}_${input.documentId}_v${nextVersion}`;
    const versionRecord: AgentDocumentVersion = {
      versionId,
      documentId: input.documentId,
      organizationId: orgId,
      version: nextVersion,
      content: input.content,
      sha256,
      updatedBy: authorUid,
      updatedAt: serverTs,
      changeNote: input.changeNote,
    };
    const versionRef = db
      .collection('organizations')
      .doc(orgId)
      .collection('agentDocumentVersions')
      .doc(versionId);
    tx.set(versionRef, stripUndefined({ ...versionRecord, createdAt: serverTs }));

    return { document: documentRecord, version: versionRecord, _conflict: conflict };
  });
  return result;
}

export async function restoreDocumentVersion(
  orgId: string,
  documentId: string,
  version: number,
  authorUid: string,
): Promise<AgentWorkspaceDocument> {
  const db = getAdminFirestore();
  const serverTs = FieldValue.serverTimestamp();

  return await db.runTransaction(async (tx: Transaction) => {
    const docRef = db
      .collection('organizations')
      .doc(orgId)
      .collection('agentWorkspaceDocuments')
      .doc(documentId);
    const versionRef = db
      .collection('organizations')
      .doc(orgId)
      .collection('agentDocumentVersions')
      .doc(`adv_${orgId}_${documentId}_v${version}`);

    const [docSnap, versionSnap] = await Promise.all([tx.get(docRef), tx.get(versionRef)]);
    if (!docSnap.exists) throw new Error('Documento nao encontrado.');
    if (!versionSnap.exists) throw new Error('Versao solicitada nao encontrada.');

    const current = docSnap.data() as AgentWorkspaceDocument;
    const target = versionSnap.data() as AgentDocumentVersion;

    const sha256 = computeDocumentSha256(target.content);
    const restored: AgentWorkspaceDocument = {
      ...current,
      documentId,
      organizationId: orgId,
      content: target.content,
      version: current.version + 1,
      sha256,
      updatedAt: serverTs,
      updatedBy: authorUid,
      changeNote: `Restaurado da versao ${version} (hash ${target.sha256.slice(0, 12)})`,
      isLegacy: current.isLegacy,
      migratedAt: current.migratedAt,
    };
    tx.set(docRef, stripUndefined(restored), { merge: true });
    return restored;
  });
}

export async function documentExists(orgId: string, documentId: string): Promise<boolean> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agentWorkspaceDocuments')
    .doc(documentId)
    .get();
  return snap.exists;
}

// ---------------------------------------------------------------------------
// Registro de agentes e departamentos (cadastro operacional, fonte de verdade para execucao)
// ---------------------------------------------------------------------------

export async function getAgentRecord(orgId: string, agentId: string): Promise<AgentRecord | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agents')
    .doc(agentId)
    .get();
  if (!snap.exists) return null;
  return snap.data() as AgentRecord;
}

export async function listAgentRecords(orgId: string): Promise<AgentRecord[]> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agents')
    .limit(200)
    .get();
  return snap.docs.map((d) => d.data() as AgentRecord);
}

export async function getAgentDepartment(orgId: string, departmentId: string): Promise<AgentDepartmentRecord | null> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agentDepartments')
    .doc(departmentId)
    .get();
  if (!snap.exists) return null;
  return snap.data() as AgentDepartmentRecord;
}

export async function listAgentDepartments(orgId: string): Promise<AgentDepartmentRecord[]> {
  const db = getAdminFirestore();
  const snap = await db
    .collection('organizations')
    .doc(orgId)
    .collection('agentDepartments')
    .orderBy('order', 'asc')
    .limit(50)
    .get();
  return snap.docs.map((d) => d.data() as AgentDepartmentRecord);
}
