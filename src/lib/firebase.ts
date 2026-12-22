import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { normalizeEmail } from './authValidation';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
auth.languageCode = 'pt-BR';
export const db = initializeFirestore(
  app,
  { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
  firebaseConfig.firestoreDatabaseId,
);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export type GoogleSignInResult = { requiresStandalone: boolean; user?: User };

export const signInWithGoogle = async (): Promise<GoogleSignInResult> => {
  const credential = await signInWithPopup(auth, googleProvider);
  return { requiresStandalone: false, user: credential.user };
};

export interface EmailSignUpInput {
  fullName: string;
  email: string;
  password: string;
}

export const signUpWithEmail = async ({
  fullName,
  email,
  password,
}: EmailSignUpInput): Promise<{ user: User; verificationEmailSent: boolean }> => {
  const cleanEmail = normalizeEmail(email);
  const cleanName = fullName.trim().slice(0, 120);
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  if (cleanName.length >= 2) {
    try {
      await updateProfile(credential.user, { displayName: cleanName });
    } catch {
      // Non-fatal: displayName will also be saved in /users/{uid} once verified
    }
  }
  let verificationEmailSent = false;
  try {
    await sendEmailVerification(credential.user);
    verificationEmailSent = true;
  } catch (err) {
    console.warn('[Email Authentication] Falha ao enviar verificação inicial:', {
      code: (err as { code?: string })?.code ?? 'unknown',
    });
  }
  return { user: credential.user, verificationEmailSent };
};

export const signInWithEmail = async (email: string, password: string): Promise<User> => {
  const credential = await signInWithEmailAndPassword(auth, normalizeEmail(email), password);
  return credential.user;
};

export const sendPasswordReset = async (email: string): Promise<void> => {
  await sendPasswordResetEmail(auth, normalizeEmail(email));
};

export const resendVerificationEmail = async (user?: User | null): Promise<void> => {
  const target = user ?? auth.currentUser;
  if (!target) {
    const err = new Error('Sessão expirada.');
    Object.assign(err, { code: 'auth/requires-recent-login' });
    throw err;
  }
  await sendEmailVerification(target);
};

export const refreshCurrentUser = async (): Promise<User | null> => {
  const current = auth.currentUser;
  if (!current) return null;
  await current.reload();
  // Force ID token refresh so Firestore rules immediately see email_verified == true
  await current.getIdToken(true);
  return auth.currentUser;
};

export const logOutUser = () => signOut(auth);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore client appears offline — local cache/offline queue active.');
      return false;
    }
    // Permission denied on /test/connection is expected since default-deny applies
    return true;
  }
}
