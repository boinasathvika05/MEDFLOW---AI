import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithPhoneNumber,
  RecaptchaVerifier,
  onAuthStateChanged,
  updateProfile,
  signOut,
  type Auth,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let activeRecaptchaVerifier: RecaptchaVerifier | null = null;

export interface FirebaseAuthResult {
  ok: boolean;
  email?: string;
  phoneNumber?: string;
  displayName?: string;
  uid?: string;
  emailVerified?: boolean;
  idToken?: string;
  error?: string;
  errorCode?: string;
}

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

function formatFirebaseError(err: unknown, fallback: string): { message: string; code?: string } {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return { message: 'Invalid email or password. Please verify your credentials.', code };
    case 'auth/email-already-in-use':
      return { message: 'An account with this email already exists. Sign in instead.', code };
    case 'auth/weak-password':
      return { message: 'Password must be at least 6 characters long.', code };
    case 'auth/invalid-email':
      return { message: 'Please enter a valid email address.', code };
    case 'auth/invalid-phone-number':
      return {
        message: 'Enter a valid mobile number in international E.164 format (e.g. +15035550194 or +919876543210).',
        code,
      };
    case 'auth/operation-not-allowed':
      return {
        message:
          'This sign-in method is not yet enabled in Firebase Console (Authentication → Sign-in method). Enable Email/Password or Phone in Firebase Console.',
        code,
      };
    case 'auth/unauthorized-domain':
      return {
        message:
          'This domain is not yet authorized in Firebase Console (Authentication → Settings → Authorized domains).',
        code,
      };
    case 'auth/too-many-requests':
      return {
        message: 'Too many authentication attempts. Please wait a few minutes and try again.',
        code,
      };
    case 'auth/popup-closed-by-user':
      return { message: 'Sign-in popup was closed before completion.', code };
    case 'auth/invalid-verification-code':
      return { message: 'Invalid SMS verification code. Check the 6-digit code and try again.', code };
    case 'auth/code-expired':
      return { message: 'The SMS verification code has expired. Request a new code.', code };
    case 'auth/billing-not-enabled':
      return {
        message:
          'Real SMS OTP requires Firebase Phone Auth billing or a configured test phone number in Firebase Console.',
        code,
      };
    default:
      return {
        message: err instanceof Error ? err.message : fallback,
        code,
      };
  }
}

async function userToAuthResult(user: User): Promise<FirebaseAuthResult> {
  const idToken = await user.getIdToken();
  return {
    ok: true,
    uid: user.uid,
    email: user.email || '',
    phoneNumber: user.phoneNumber || '',
    displayName: user.displayName || user.email?.split('@')[0] || user.phoneNumber || 'MediFlow User',
    emailVerified: user.emailVerified,
    idToken,
  };
}

export async function signInWithGoogle(): Promise<FirebaseAuthResult> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return { ok: false, error: 'Firebase client configuration is unavailable.' };
  }
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    return await userToAuthResult(credential.user);
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'Google sign-in was cancelled or failed.');
    return { ok: false, error: formatted.message, errorCode: formatted.code };
  }
}

export async function signInSuperAdminWithGoogle(): Promise<FirebaseAuthResult> {
  return signInWithGoogle();
}

export async function signInWithEmail(email: string, password: string): Promise<FirebaseAuthResult> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return { ok: false, error: 'Firebase client configuration is unavailable.' };
  }
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return await userToAuthResult(credential.user);
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'Email/password sign-in failed.');
    return { ok: false, error: formatted.message, errorCode: formatted.code };
  }
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<FirebaseAuthResult & { verificationEmailSent?: boolean }> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return { ok: false, error: 'Firebase client configuration is unavailable.' };
  }
  try {
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    if (displayName?.trim()) {
      await updateProfile(credential.user, { displayName: displayName.trim() });
    }
    let verificationEmailSent = false;
    try {
      await sendEmailVerification(credential.user);
      verificationEmailSent = true;
    } catch {
      // Non-fatal if verification email rate-limited
    }
    const base = await userToAuthResult(credential.user);
    return { ...base, verificationEmailSent };
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'Account registration failed.');
    return { ok: false, error: formatted.message, errorCode: formatted.code };
  }
}

export async function sendPasswordReset(email: string): Promise<{ ok: boolean; error?: string }> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return { ok: false, error: 'Firebase client configuration is unavailable.' };
  }
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    return { ok: false, error: 'Enter your email address first.' };
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
    return { ok: true };
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'Unable to send password reset email.');
    return { ok: false, error: formatted.message };
  }
}

export function clearRecaptchaVerifier(): void {
  if (activeRecaptchaVerifier) {
    try {
      activeRecaptchaVerifier.clear();
    } catch {
      // ignore cleanup error
    }
    activeRecaptchaVerifier = null;
  }
}

export async function sendRealPhoneOtp(
  phoneNumberE164: string,
  recaptchaContainerId: string
): Promise<{ ok: boolean; confirmationResult?: ConfirmationResult; error?: string; errorCode?: string }> {
  const auth = getFirebaseAuth();
  if (!auth) {
    return { ok: false, error: 'Firebase client configuration is unavailable.' };
  }

  const normalized = phoneNumberE164.trim().replace(/[\s()-]/g, '');
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    return {
      ok: false,
      error: 'Enter mobile number with country code in E.164 format (e.g. +919876543210 or +15035550194).',
    };
  }

  try {
    clearRecaptchaVerifier();
    activeRecaptchaVerifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
      size: 'invisible',
    });
    const confirmationResult = await signInWithPhoneNumber(auth, normalized, activeRecaptchaVerifier);
    return { ok: true, confirmationResult };
  } catch (err: unknown) {
    clearRecaptchaVerifier();
    const formatted = formatFirebaseError(err, 'Failed to send real SMS OTP.');
    return { ok: false, error: formatted.message, errorCode: formatted.code };
  }
}

export async function verifyRealPhoneOtp(
  confirmationResult: ConfirmationResult,
  smsCode: string
): Promise<FirebaseAuthResult> {
  try {
    const credential = await confirmationResult.confirm(smsCode.trim());
    clearRecaptchaVerifier();
    return await userToAuthResult(credential.user);
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'SMS OTP verification failed.');
    return { ok: false, error: formatted.message, errorCode: formatted.code };
  }
}

export async function getFreshIdToken(forceRefresh = false): Promise<string | null> {
  const auth = getFirebaseAuth();
  if (!auth || !auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export function subscribeToFirebaseAuth(callback: (user: User | null) => void): () => void {
  const auth = getFirebaseAuth();
  if (!auth) {
    callback(null);
    return () => undefined;
  }
  return onAuthStateChanged(auth, callback);
}

export async function signOutFirebaseClient(): Promise<void> {
  clearRecaptchaVerifier();
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await signOut(auth);
  } catch {
    // ignore sign-out cleanup errors
  }
}
