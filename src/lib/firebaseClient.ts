import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, Auth } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

export function isFirebaseClientConfigured(): boolean {
  return Boolean(firebaseConfig?.apiKey && firebaseConfig?.projectId && firebaseConfig?.authDomain);
}

export function getFirebaseAuth(): Auth | null {
  if (!isFirebaseClientConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  return cachedAuth;
}

export async function signInSuperAdminWithGoogle(): Promise<{
  ok: boolean;
  email?: string;
  displayName?: string;
  uid?: string;
  emailVerified?: boolean;
  idToken?: string;
  error?: string;
}> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return { ok: false, error: 'Firebase client configuration is unavailable.' };
  }
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    const user = credential.user;
    const idToken = await user.getIdToken();
    return {
      ok: true,
      email: user.email || '',
      displayName: user.displayName || 'Platform Super Admin',
      uid: user.uid,
      emailVerified: user.emailVerified,
      idToken,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
    return { ok: false, error: message };
  }
}

export async function signOutFirebaseClient(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await signOut(auth);
  } catch {
    // ignore sign-out cleanup errors
  }
}
