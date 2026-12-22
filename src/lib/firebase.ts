import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  updateProfile,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(
  app,
  { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
  firebaseConfig.firestoreDatabaseId,
);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Keep the original, proven Google popup flow. No redirect callback is
// required for this application: the Firebase auth observer handles the session.
export type GoogleSignInResult = { requiresStandalone: true } | { requiresStandalone: false };

const PRODUCTION_APP_URL = 'https://laudo-facil-v2.vercel.app/';

export const signInWithGoogle = async (): Promise<GoogleSignInResult> => {
  if (window.self !== window.top) {
    try {
      if (window.top) {
        window.top.location.assign(PRODUCTION_APP_URL);
        return { requiresStandalone: true };
      }
    } catch (navigationError) {
      console.warn('[Google Authentication] Top-level navigation was blocked:', navigationError);
    }
    const opened = window.open(PRODUCTION_APP_URL, '_blank');
    if (opened) {
      try { opened.opener = null; } catch { /* no-op */ }
      return { requiresStandalone: true };
    }
    const error = new Error('Abra a versão publicada em uma nova aba para entrar.');
    Object.assign(error, { code: 'auth/standalone-required' });
    throw error;
  }

  await signInWithPopup(auth, googleProvider);
  return { requiresStandalone: false };
};
export type EmailVerificationResult =
  | { status: 'sent'; email: string }
  | { status: 'already-verified'; email: string }
  | { status: 'error'; message: string };

/**
 * Cadastra um usuário com e-mail e senha, atualiza o nome de exibição e
 * envia o e-mail de verificação. Não faz login automático: o usuário deve
 * confirmar o e-mail antes de prosseguir para o onboarding.
 */
export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string,
): Promise<EmailVerificationResult> {
  const authInstance = getAuth();
  try {
    const userCredential = await createUserWithEmailAndPassword(authInstance, email.trim(), password);
    const user = userCredential.user;

    if (displayName && displayName.trim()) {
      await updateProfile(user, { displayName: displayName.trim().slice(0, 120) });
    }

    await sendEmailVerification(user, {
      url: `${typeof window !== 'undefined' ? window.location.origin : ''}/verify-email`,
    });

    return { status: 'sent', email: user.email ?? email };
  } catch (err) {
    const authError = err as { code?: string; message?: string };
    const friendlyErrors: Record<string, string> = {
      'auth/email-already-in-use': 'Este e-mail já está cadastrado. Tente entrar em vez de criar uma nova conta.',
      'auth/invalid-email': 'O e-mail informado é inválido.',
      'auth/weak-password': 'A senha é muito fraca. Use ao menos 6 caracteres.',
      'auth/operation-not-allowed': 'O cadastro por e-mail/senha não está habilitado.',
    };
    return {
      status: 'error',
      message: friendlyErrors[authError?.code ?? 'auth/unknown'] || 'Não foi possível criar a conta. Tente novamente.',
    };
  }
}

/**
 * Reenvia o e-mail de verificação para o usuário atualmente autenticado.
 */
export async function resendVerificationEmail(): Promise<EmailVerificationResult> {
  const authInstance = getAuth();
  const user = authInstance.currentUser;
  if (!user) {
    return { status: 'error', message: 'Nenhum usuário autenticado.' };
  }
  if (user.emailVerified) {
    return { status: 'already-verified', email: user.email ?? '' };
  }
  try {
    await sendEmailVerification(user, {
      url: `${typeof window !== 'undefined' ? window.location.origin : ''}/verify-email`,
    });
    return { status: 'sent', email: user.email ?? '' };
  } catch (err) {
    return {
      status: 'error',
      message: 'Não foi possível reenviar o e-mail de verificação. Tente novamente.',
    };
  }
}

/**
 * Recarrega o usuário do Firebase Auth para atualizar o estado de
 * verificação de e-mail e força a renovação do token de ID.
 */
export async function refreshVerifiedUser(): Promise<User | null> {
  const authInstance = getAuth();
  const user = authInstance.currentUser;
  if (!user) return null;
  await user.reload();
  await user.getIdToken(true);
  return getAuth().currentUser;
}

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
