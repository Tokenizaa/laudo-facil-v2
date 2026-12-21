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

// Resolve a pending Google redirect before the app subscribes to the auth state.
export const authRedirectReady = getRedirectResult(auth).catch((error: unknown) => {
  console.warn('[Google Authentication] Redirect result could not be resolved:', error);
  return null;
});

export type GoogleSignInResult = { requiresStandalone: true } | { requiresStandalone: false };

const PRODUCTION_APP_URL = 'https://laudo-facil-v2.vercel.app/';

// The AI Studio preview is embedded in a cross-origin frame. Do not start
// Firebase OAuth there: move the top-level browser window to the deployed app.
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

    // Fallback for browsers that prohibit top-level navigation from this frame.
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
    await signInWithPopup(auth, googleProvider);
    return { requiresStandalone: false };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'auth/popup-blocked') {
      await signInWithRedirect(auth, googleProvider);
      return { requiresStandalone: false };
    }
    throw error;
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
