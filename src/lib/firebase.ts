import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, getRedirectResult, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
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

// Resolve a pending redirect before subscribing to auth state. Popup is the
// primary Chrome flow; redirect is only a fallback when the browser blocks it.
export let authRedirectError: { code: string; message: string } | null = null;

export const authRedirectReady = getRedirectResult(auth).catch((error: unknown) => {
  const authError = error as { code?: string; message?: string };
  authRedirectError = {
    code: typeof authError?.code === 'string' ? authError.code : 'auth/redirect-result-failed',
    message: typeof authError?.message === 'string' ? authError.message : String(error),
  };
  console.error('[Google Authentication] Redirect result failed:', authRedirectError);
  return null;
});

export type GoogleSignInResult = { requiresStandalone: true } | { requiresStandalone: false };

const PRODUCTION_APP_URL = 'https://laudo-facil-v2.vercel.app/';

// AI Studio embeds the preview in a cross-origin frame. OAuth must run on the
// deployed origin, never inside the embedded preview.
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

    const error = new Error('Não foi possível abrir a versão publicada. Acesse https://laudo-facil-v2.vercel.app/ em uma nova aba.');
    Object.assign(error, { code: 'auth/standalone-required' });
    throw error;
  }

  try {
    // Start the popup directly in the click gesture. Awaiting another operation
    // first can make Chrome treat the popup as unsolicited and block it.
    await signInWithPopup(auth, googleProvider);
    return { requiresStandalone: false };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code !== 'auth/popup-blocked') throw error;

    // Full-page redirect is the fallback only when Chrome explicitly blocks
    // the popup; it is not the default path because third-party storage
    // partitioning can interrupt Firebase's cross-domain redirect helper.
    await signInWithRedirect(auth, googleProvider);
    return { requiresStandalone: false };
  }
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
