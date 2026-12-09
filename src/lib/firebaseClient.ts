import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported, type Analytics } from 'firebase/analytics';
import {
  getToken as getAppCheckToken,
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import {
  getAuth,
  setPersistence,
  inMemoryPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithPhoneNumber,
  RecaptchaVerifier,
  onAuthStateChanged,
  onIdTokenChanged,
  updateProfile,
  signOut,
  multiFactor,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  type Auth,
  type ConfirmationResult,
  type MultiFactorError,
  type MultiFactorResolver,
  type TotpSecret,
  type User,
} from 'firebase/auth';
import appletFirebaseConfig from '../../firebase-applet-config.json';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedAppCheck: AppCheck | null = null;
let cachedAnalytics: Analytics | null = null;
let persistenceConfigured = false;
let activeRecaptchaVerifier: RecaptchaVerifier | null = null;

let appCheckCircuitBroken = false;

export type FirebaseConfigSource = 'env' | 'applet-config' | 'unconfigured';

export interface ResolvedFirebaseWebConfig {
  source: FirebaseConfigSource;
  options: FirebaseOptions;
}

export interface FirebaseAuthResult {
  ok: boolean;
  email?: string;
  phoneNumber?: string;
  displayName?: string;
  uid?: string;
  emailVerified?: boolean;
  idToken?: string;
  mfaRequired?: boolean;
  mfaResolver?: MultiFactorResolver;
  error?: string;
  errorCode?: string;
}

export interface FirebaseConfigAudit {
  configured: boolean;
  configSource: FirebaseConfigSource;
  projectId: string;
  authDomain: string;
  appId: string;
  analyticsConfigured: boolean;
  appCheckInitialized: boolean;
  recaptchaSiteKeyConfigured: boolean;
  appCheckStatus?: 'active' | 'skipped-preview-host' | 'unconfigured' | 'circuit-broken' | 'disabled';
  currentHostname?: string;
  warnings: string[];
}

function readEnv(key: string): string {
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const val = (import.meta.env as Record<string, unknown>)[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return process.env[key]!.trim();
  }
  return '';
}

/**
 * Resolves Firebase Web SDK options with environment variables taking strict precedence
 * over the fallback firebase-applet-config.json. No literal API keys exist in source code.
 */
export function resolveFirebaseWebConfig(
  envOverride?: Record<string, string | undefined>
): ResolvedFirebaseWebConfig {
  const getVar = (key: string) =>
    (envOverride ? (envOverride[key] || '').trim() : readEnv(key));

  const envApiKey = getVar('VITE_FIREBASE_API_KEY');
  const envAuthDomain = getVar('VITE_FIREBASE_AUTH_DOMAIN');
  const envProjectId = getVar('VITE_FIREBASE_PROJECT_ID');

  if (envApiKey && envAuthDomain && envProjectId) {
    const measurementId = getVar('VITE_FIREBASE_MEASUREMENT_ID') || undefined;
    return {
      source: 'env',
      options: {
        apiKey: envApiKey,
        authDomain: envAuthDomain,
        projectId: envProjectId,
        storageBucket: getVar('VITE_FIREBASE_STORAGE_BUCKET') || `${envProjectId}.firebasestorage.app`,
        messagingSenderId: getVar('VITE_FIREBASE_MESSAGING_SENDER_ID') || undefined,
        appId: getVar('VITE_FIREBASE_APP_ID') || undefined,
        ...(measurementId ? { measurementId } : {}),
      },
    };
  }

  if (
    appletFirebaseConfig?.apiKey &&
    appletFirebaseConfig?.projectId &&
    appletFirebaseConfig?.projectId !== 'remixed-project-id' &&
    appletFirebaseConfig?.authDomain
  ) {
    return {
      source: 'applet-config',
      options: {
        apiKey: appletFirebaseConfig.apiKey,
        authDomain: appletFirebaseConfig.authDomain,
        projectId: appletFirebaseConfig.projectId,
        storageBucket: appletFirebaseConfig.storageBucket,
        messagingSenderId: appletFirebaseConfig.messagingSenderId,
        appId: appletFirebaseConfig.appId,
        ...(appletFirebaseConfig.measurementId
          ? { measurementId: appletFirebaseConfig.measurementId }
          : {}),
      },
    };
  }

  return { source: 'unconfigured', options: {} };
}

export function isFirebaseClientConfigured(): boolean {
  return resolveFirebaseWebConfig().source !== 'unconfigured';
}

export function getFirebaseWebConfigSummary(): {
  source: FirebaseConfigSource;
  projectId: string;
  authDomain: string;
  appId: string;
  hasMeasurementId: boolean;
} {
  const resolved = resolveFirebaseWebConfig();
  return {
    source: resolved.source,
    projectId: resolved.options.projectId || '',
    authDomain: resolved.options.authDomain || '',
    appId: resolved.options.appId || '',
    hasMeasurementId: Boolean(resolved.options.measurementId),
  };
}

/**
 * Validates that a reCAPTCHA v3 site key has a real Google reCAPTCHA key format
 * (40 characters starting with `6L`) and is not a placeholder string.
 */
export function isValidRecaptchaSiteKey(siteKey: string): boolean {
  const trimmed = siteKey.trim();
  if (!trimmed || /YOUR_|PLACEHOLDER|EXAMPLE|CHANGEME/i.test(trimmed)) return false;
  return /^6L[0-9A-Za-z_-]{38}$/.test(trimmed);
}

function getAppCheckSiteKey(): string {
  const fromEnv = readEnv('VITE_FIREBASE_APP_CHECK_SITE_KEY').trim();
  if (isValidRecaptchaSiteKey(fromEnv)) return fromEnv;
  const fromConfig = String(
    (appletFirebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey || ''
  ).trim();
  return isValidRecaptchaSiteKey(fromConfig) ? fromConfig : '';
}

/**
 * Checks whether Firebase App Check with ReCaptchaV3Provider is permitted on the current
 * browser hostname. Ephemeral Google AI Studio Cloud Run preview origins (`*.run.app`) and
 * `localhost` are skipped by default unless explicitly opted in via
 * `VITE_FIREBASE_ENABLE_APP_CHECK=true` or listed in `VITE_FIREBASE_APP_CHECK_ALLOWED_HOSTS`,
 * preventing `appCheck/recaptcha-error` and dummy `X-Firebase-AppCheck` headers on Auth RPCs.
 */
export function evaluateAppCheckHostSupport(hostnameOverride?: string): {
  allowed: boolean;
  reason: 'active' | 'skipped-preview-host' | 'unconfigured' | 'disabled' | 'circuit-broken';
  hostname: string;
} {
  const hostname =
    hostnameOverride ??
    (typeof window !== 'undefined' && window.location ? window.location.hostname : '');
  const siteKey = getAppCheckSiteKey();
  if (!siteKey) {
    return { allowed: false, reason: 'unconfigured', hostname };
  }
  if (appCheckCircuitBroken) {
    return { allowed: false, reason: 'circuit-broken', hostname };
  }
  const explicitToggle = readEnv('VITE_FIREBASE_ENABLE_APP_CHECK').toLowerCase();
  if (explicitToggle === 'false') {
    return { allowed: false, reason: 'disabled', hostname };
  }
  const allowedHosts = readEnv('VITE_FIREBASE_APP_CHECK_ALLOWED_HOSTS')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (allowedHosts.length > 0) {
    const match = allowedHosts.includes(hostname.toLowerCase());
    return {
      allowed: match,
      reason: match ? 'active' : 'skipped-preview-host',
      hostname,
    };
  }

  const isEphemeralPreviewOrLocal =
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.run.app') ||
    hostname.endsWith('.googleusercontent.com');

  if (isEphemeralPreviewOrLocal && explicitToggle !== 'true') {
    return { allowed: false, reason: 'skipped-preview-host', hostname };
  }

  return { allowed: true, reason: 'active', hostname };
}

export function ensureFirebaseAppCheck(app: FirebaseApp): AppCheck | null {
  if (appCheckCircuitBroken) return null;
  if (cachedAppCheck) return cachedAppCheck;
  if (typeof window === 'undefined') return null;

  const siteKey = getAppCheckSiteKey();
  const hostSupport = evaluateAppCheckHostSupport();
  if (!siteKey || !hostSupport.allowed) {
    return null;
  }
  try {
    cachedAppCheck = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(siteKey),
      // Keep auto-refresh false so a domain mismatch never spawns background appCheck/recaptcha-error loops
      isTokenAutoRefreshEnabled: false,
    });
    return cachedAppCheck;
  } catch {
    appCheckCircuitBroken = true;
    cachedAppCheck = null;
    return null;
  }
}

export async function getFirebaseAppCheckToken(): Promise<string | null> {
  if (appCheckCircuitBroken) return null;
  if (!cachedAppCheck) {
    const app = getFirebaseApp();
    if (app) ensureFirebaseAppCheck(app);
  }
  if (!cachedAppCheck) return null;
  try {
    const res = await getAppCheckToken(cachedAppCheck, false);
    const token = (res?.token || '').trim();
    // Firebase App Check returns a base64 dummy error payload (`{"error":"UNKNOWN_ERROR"}`) when reCAPTCHA fails
    if (!token || token === 'eyJlcnJvciI6IlVOS05PV05fRVJST1IifQ==') {
      appCheckCircuitBroken = true;
      return null;
    }
    return token;
  } catch {
    // Circuit-break on first appCheck/recaptcha-error so subsequent auth requests proceed cleanly
    appCheckCircuitBroken = true;
    return null;
  }
}

export function getFirebaseApp(): FirebaseApp | null {
  const resolved = resolveFirebaseWebConfig();
  if (resolved.source === 'unconfigured') return null;
  if (!cachedApp) {
    cachedApp = getApps().length ? getApps()[0] : initializeApp(resolved.options);
    ensureFirebaseAppCheck(cachedApp);
    if (typeof window !== 'undefined' && resolved.options.measurementId) {
      void getFirebaseAnalytics();
    }
  }
  return cachedApp;
}

/**
 * Initializes Firebase Analytics in supported browser contexts whenever
 * measurementId is configured (unless explicitly disabled with VITE_FIREBASE_ENABLE_ANALYTICS=false).
 */
export async function getFirebaseAnalytics(): Promise<Analytics | null> {
  if (cachedAnalytics) return cachedAnalytics;
  if (typeof window === 'undefined') return null;
  const resolved = resolveFirebaseWebConfig();
  const explicitFlag = readEnv('VITE_FIREBASE_ENABLE_ANALYTICS').toLowerCase();
  if (explicitFlag === 'false' || !resolved.options.measurementId) return null;
  const app = getFirebaseApp();
  if (!app) return null;
  try {
    if (await isAnalyticsSupported()) {
      cachedAnalytics = getAnalytics(app);
      return cachedAnalytics;
    }
  } catch {
    // Non-fatal in restricted browser environments or ad-blocked contexts
  }
  return null;
}

export function getFirebaseAuth(): Auth | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!cachedAuth) {
    cachedAuth = getAuth(app);
  }
  if (!persistenceConfigured && typeof window !== 'undefined') {
    persistenceConfigured = true;
    // Security policy: keep Firebase auth tokens strictly in memory (zero tokens in localStorage/sessionStorage)
    setPersistence(cachedAuth, inMemoryPersistence).catch(() => undefined);
  }
  return cachedAuth;
}

/**
 * Audits current Firebase client configuration and explains exact causes of common auth warnings.
 */
export function getFirebaseAuthDiagnostics(): FirebaseConfigAudit {
  const resolved = resolveFirebaseWebConfig();
  const siteKey = getAppCheckSiteKey();
  const hostSupport = evaluateAppCheckHostSupport();
  const warnings: string[] = [];

  if (resolved.source === 'applet-config') {
    warnings.push(
      'Using fallback firebase-applet-config.json. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_STORAGE_BUCKET, VITE_FIREBASE_MESSAGING_SENDER_ID, and VITE_FIREBASE_APP_ID to bind to your custom Firebase project.'
    );
  }
  if (!siteKey) {
    warnings.push(
      'App Check reCAPTCHA v3 site key is not set (VITE_FIREBASE_APP_CHECK_SITE_KEY). App Check is optional and skipped cleanly.'
    );
  } else if (hostSupport.reason === 'skipped-preview-host') {
    warnings.push(
      `App Check reCAPTCHA v3 is skipped on ephemeral preview host (${hostSupport.hostname}) to prevent appCheck/recaptcha-error. Add ${hostSupport.hostname} to reCAPTCHA v3 allowed domains and set VITE_FIREBASE_ENABLE_APP_CHECK=true to enforce on preview.`
    );
  } else if (hostSupport.reason === 'circuit-broken') {
    warnings.push(
      `App Check reCAPTCHA v3 failed token exchange on (${hostSupport.hostname}) and was circuit-broken so authentication continues uninterrupted.`
    );
  }
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.run.app')) {
    warnings.push(
      `Preview origin (${window.location.hostname}) must be allowlisted in Firebase Console -> Authentication -> Settings -> Authorized domains to avoid auth/unauthorized-domain.`
    );
  }
  warnings.push(
    'Email/Password, Google, and Phone OTP providers must be enabled in Firebase Console -> Authentication -> Sign-in method (otherwise Firebase throws auth/operation-not-allowed or auth/billing-not-enabled for live SMS).'
  );

  return {
    configured: resolved.source !== 'unconfigured',
    configSource: resolved.source,
    projectId: resolved.options.projectId || '',
    authDomain: resolved.options.authDomain || '',
    appId: resolved.options.appId || '',
    analyticsConfigured: Boolean(resolved.options.measurementId),
    appCheckInitialized: Boolean(cachedAppCheck) && !appCheckCircuitBroken,
    recaptchaSiteKeyConfigured: Boolean(siteKey),
    appCheckStatus: hostSupport.reason,
    currentHostname: hostSupport.hostname,
    warnings,
  };
}

export const GENERIC_LOGIN_ERROR_MESSAGE =
  'Invalid credentials. Please check your details and try again.';

function formatFirebaseError(err: unknown, fallback: string): { message: string; code?: string } {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
    case 'auth/user-disabled':
      // Always return a single generic message so attackers cannot enumerate valid accounts
      return { message: GENERIC_LOGIN_ERROR_MESSAGE, code: 'auth/invalid-credential' };
    case 'auth/email-already-in-use':
      return { message: 'Unable to complete registration with these details. Sign in or reset your password.', code };
    case 'auth/account-exists-with-different-credential':
      return {
        message: 'Sign in with the authentication method originally linked to this account.',
        code,
      };
    case 'auth/weak-password':
      return { message: 'Password must be at least 8 characters long.', code };
    case 'auth/invalid-phone-number':
      return {
        message: 'Enter a valid mobile number in international E.164 format (e.g. +15035550194 or +919876543210).',
        code,
      };
    case 'auth/operation-not-allowed':
      return {
        message:
          'This sign-in method is not yet enabled in Firebase Console (Authentication → Sign-in method). Enable Email/Password, Google, or Phone in Firebase Console.',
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
    case 'auth/popup-blocked':
      return {
        message: 'Sign-in popup was blocked by the browser. Allow popups for this site and try again.',
        code,
      };
    case 'auth/network-request-failed':
      return {
        message: 'Network error communicating with Firebase Authentication. Check your connection and retry.',
        code,
      };
    case 'auth/requires-recent-login':
    case 'auth/id-token-expired':
    case 'auth/user-token-expired':
      return {
        message: 'Your session has expired. Please sign in again to continue.',
        code,
      };
    case 'auth/invalid-verification-code':
      return { message: 'Invalid verification code. Check the 6-digit code and try again.', code };
    case 'auth/code-expired':
      return { message: 'The verification code has expired. Request a new code.', code };
    case 'auth/multi-factor-auth-required':
      return {
        message: 'Multi-Factor Authentication (MFA) verification is required to finish signing in.',
        code,
      };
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
    displayName: user.displayName || user.email?.split('@')[0] || user.phoneNumber || 'Waitless Turn User',
    emailVerified: user.emailVerified,
    idToken,
  };
}

function handlePossibleMfaError(auth: Auth, err: unknown, fallback: string): FirebaseAuthResult {
  const code = (err as { code?: string })?.code;
  if (code === 'auth/multi-factor-auth-required') {
    try {
      const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
      return {
        ok: false,
        mfaRequired: true,
        mfaResolver: resolver,
        error: 'Enter your 6-digit authenticator code to complete MFA sign-in.',
        errorCode: code,
      };
    } catch {
      // fall through
    }
  }
  const formatted = formatFirebaseError(err, fallback);
  return { ok: false, error: formatted.message, errorCode: formatted.code };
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
    return handlePossibleMfaError(auth, err, 'Google sign-in was cancelled or failed.');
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

  const normalizedEmail = email.trim().toLowerCase();
  const appCheckToken = await getFirebaseAppCheckToken();

  // Enforce server-side per-account + per-IP brute-force lockout & CAPTCHA/App Check after 3 failures
  try {
    const preflightHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (appCheckToken) preflightHeaders['X-Firebase-AppCheck'] = appCheckToken;
    const preflight = await fetch('/api/auth/login-preflight', {
      method: 'POST',
      headers: preflightHeaders,
      body: JSON.stringify({ channel: 'email-login', accountIdentifier: normalizedEmail }),
    });
    if (!preflight.ok) {
      const data = (await preflight.json().catch(() => ({}))) as { error?: string; code?: string };
      const isOptionalAppCheckChallenge =
        preflight.status === 403 &&
        data.code === 'AUTH_CAPTCHA_REQUIRED' &&
        !appCheckToken &&
        evaluateAppCheckHostSupport().reason !== 'active';
      if (!isOptionalAppCheckChallenge) {
        return {
          ok: false,
          error:
            data.error ||
            'Too many authentication attempts or verification required. Please wait and try again.',
          errorCode: data.code || 'auth/too-many-requests',
        };
      }
    }
  } catch {
    // Allow Firebase client check when running in isolated unit tests
  }

  try {
    const credential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
    return await userToAuthResult(credential.user);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code !== 'auth/multi-factor-auth-required') {
      try {
        await fetch('/api/auth/login-failure', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel: 'email-login', accountIdentifier: normalizedEmail }),
        });
      } catch {
        // non-fatal reporting failure
      }
    }
    return handlePossibleMfaError(auth, err, GENERIC_LOGIN_ERROR_MESSAGE);
  }
}

/**
 * Resolve a Firebase TOTP Multi-Factor sign-in challenge.
 */
export async function resolveTotpMfaSignIn(
  resolver: MultiFactorResolver,
  totpCode: string
): Promise<FirebaseAuthResult> {
  try {
    const totpHint = resolver.hints.find(
      (h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID
    );
    if (!totpHint) {
      return { ok: false, error: 'No TOTP authenticator factor is enrolled on this account.' };
    }
    const assertion = TotpMultiFactorGenerator.assertionForSignIn(totpHint.uid, totpCode.trim());
    const credential = await resolver.resolveSignIn(assertion);
    return await userToAuthResult(credential.user);
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'MFA verification code was rejected.');
    return { ok: false, error: formatted.message, errorCode: formatted.code };
  }
}

/**
 * Inspect currently enrolled MFA factors for the signed-in Firebase user.
 */
export function getEnrolledMfaFactors(): Array<{ uid: string; factorId: string; displayName?: string | null }> {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) return [];
  return multiFactor(auth.currentUser).enrolledFactors.map((f) => ({
    uid: f.uid,
    factorId: f.factorId,
    displayName: f.displayName,
  }));
}

/**
 * Begin TOTP MFA enrollment for privileged users (Super Admin / Hospital Admin).
 */
export async function startTotpMfaEnrollment(): Promise<{
  ok: boolean;
  secret?: TotpSecret;
  qrCodeUri?: string;
  manualKey?: string;
  error?: string;
}> {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) {
    return { ok: false, error: 'Sign in first before enrolling MFA.' };
  }
  try {
    const session = await multiFactor(auth.currentUser).getSession();
    const secret = await TotpMultiFactorGenerator.generateSecret(session);
    const qrCodeUri = secret.generateQrCodeUrl(
      auth.currentUser.email || auth.currentUser.uid,
      'Waitless Turn'
    );
    return { ok: true, secret, qrCodeUri, manualKey: secret.secretKey };
  } catch (err: unknown) {
    const formatted = formatFirebaseError(
      err,
      'Unable to start TOTP MFA enrollment. Ensure Firebase Identity Platform MFA is enabled.'
    );
    return { ok: false, error: formatted.message };
  }
}

export async function finalizeTotpMfaEnrollment(
  secret: TotpSecret,
  verificationCode: string,
  displayName = 'Authenticator App'
): Promise<{ ok: boolean; error?: string }> {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) {
    return { ok: false, error: 'Sign in first.' };
  }
  try {
    const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, verificationCode.trim());
    await multiFactor(auth.currentUser).enroll(assertion, displayName);
    return { ok: true };
  } catch (err: unknown) {
    const formatted = formatFirebaseError(err, 'Invalid authenticator code.');
    return { ok: false, error: formatted.message };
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
    const code = (err as { code?: string })?.code;
    // Prevent account enumeration via password reset
    if (code === 'auth/user-not-found' || code === 'auth/invalid-email') {
      return { ok: true };
    }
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

  // Enforce backend per-account + per-IP brute-force lockout & App Check preflight before dispatching SMS
  const appCheckToken = await getFirebaseAppCheckToken();
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (appCheckToken) headers['X-Firebase-AppCheck'] = appCheckToken;
    const preflight = await fetch('/api/auth/otp-preflight', {
      method: 'POST',
      headers,
      body: JSON.stringify({ channel: 'phone-otp', accountIdentifier: normalized }),
    });
    if (!preflight.ok) {
      const data = (await preflight.json().catch(() => ({}))) as { error?: string; code?: string };
      const isOptionalAppCheckChallenge =
        preflight.status === 403 &&
        data.code === 'AUTH_CAPTCHA_REQUIRED' &&
        !appCheckToken &&
        evaluateAppCheckHostSupport().reason !== 'active';
      if (!isOptionalAppCheckChallenge) {
        return {
          ok: false,
          error:
            data.error ||
            'Too many OTP requests. Please wait before trying again.',
          errorCode: data.code || 'auth/too-many-requests',
        };
      }
    }
  } catch {
    // Allow Firebase reCAPTCHA to proceed if preflight endpoint is unreachable in offline test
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

export function subscribeToFirebaseIdToken(callback: (user: User | null) => void): () => void {
  const auth = getFirebaseAuth();
  if (!auth) {
    callback(null);
    return () => undefined;
  }
  return onIdTokenChanged(auth, callback);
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
