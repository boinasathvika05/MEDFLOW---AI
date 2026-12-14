import React, { useEffect, useState } from 'react';
import { lockedPortalForHost } from '../../utils/hostPortal';
import type { ConfirmationResult } from 'firebase/auth';
import { isOwnerEntry, isOwnerHidden, isOwnerUnlockedClient } from '../../lib/ownerEntry';
import { AuroraBackground } from '../ui/AuroraBackground';
import { FloatingField } from '../ui/FloatingField';
import {
  ShieldCheck,
  Stethoscope,
  UserCheck,
  ArrowRight,
  ArrowLeft,
  KeyRound,
  Lock,
  CheckCircle2,
  ClipboardList,
  Pill,
  AlertCircle,
  ShieldAlert,
  Smartphone,
  Mail,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  LOGIN_PATHS,
  parseLoginTargetFromPath,
} from '../../services/rbacPolicy';
import {
  clearRecaptchaVerifier,
  isFirebaseClientConfigured,
  registerWithEmail,
  sendPasswordReset,
  sendRealPhoneOtp,
  signInWithEmail,
  signInWithGoogle,
  verifyRealPhoneOtp,
} from '../../lib/firebaseClient';
import { UserRole } from '../../types/mediflow';
import { careApi } from '../../services/careApi';
import { DEMO_ACCOUNTS, DEMO_DOCTOR_INVITE_TOKEN } from '../../data/demoAccounts';
import { LandingPage, PortalTarget } from '../landing/LandingPage';
import { HospitalRegistrationPage } from '../onboarding/HospitalRegistrationPage';
import { t } from '../../i18n';
import { LegalStrip } from '../ui/LegalLinks';

type AuthView = 'landing' | PortalTarget;

export interface AuthFlowProps {
  initialPortal?: AuthView;
  authNotice?: string;
}

const PHONE_RECAPTCHA_ID = 'mediflow-firebase-phone-recaptcha';

const AuthFlowInner: React.FC<AuthFlowProps> = ({ initialPortal, authNotice }) => {
  const {
    state,
    isDemoMode,
    openDemoDashboard,
    enterDemoPortal,
    authenticateWithFirebase,
    loginAsSuperAdmin,
    loginAsAdmin,
    loginAsReceptionist,
    loginAsPharmacist,
    loginAsDoctor,
    loginAsPatientDemo,
    activateDoctorInvitation,
  } = useMediFlow();

  const lockedPortal = lockedPortalForHost();
  const [view, setViewRaw] = useState<AuthView>(() => {
    if (initialPortal) return initialPortal;
    if (lockedPortal) return `${lockedPortal}-login` as AuthView;
    if (typeof window !== 'undefined') {
      return parseLoginTargetFromPath(window.location.pathname) ?? 'landing';
    }
    return 'landing';
  });

  // On a locked subdomain the public landing page is never shown; "back" returns to that portal's sign-in.
  const setView = (v: AuthView) =>
    setViewRaw(lockedPortal && v === 'landing' ? (`${lockedPortal}-login` as AuthView) : v);

  useEffect(() => {
    if (initialPortal) {
      setView(initialPortal);
    }
  }, [initialPortal]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setView(parseLoginTargetFromPath(window.location.pathname) ?? 'landing');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    return () => {
      clearRecaptchaVerifier();
    };
  }, [view]);

  // Shared Firebase loading/feedback state
  const [busy, setBusy] = useState(false);

  // Platform Super Admin Login State
  const [saEmail, setSaEmail] = useState('');
  const [saPassword, setSaPassword] = useState('');
  const [saError, setSaError] = useState('');
  const [saInfo, setSaInfo] = useState('');

  // Staff Login State (Admin, Receptionist, Pharmacist)
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffError, setStaffError] = useState('');
  const [staffInfo, setStaffInfo] = useState('');
  // First-time staff: single-use invite code from the hospital (optional on later sign-ins)
  const [inviteCode, setInviteCode] = useState('');
  const [inviteNotice, setInviteNotice] = useState('');

  // Doctor Login & Invitation Activation State
  const [docTab, setDocTab] = useState<'signin' | 'activate' | 'forgot'>('signin');
  const [docEmail, setDocEmail] = useState('');
  const [docPassword, setDocPassword] = useState('');
  const [invToken, setInvToken] = useState('');
  const [invPassword, setInvPassword] = useState('');
  const [docError, setDocError] = useState('');
  const [docInfo, setDocInfo] = useState('');

  // Patient Login (Real Phone SMS OTP, Email/Password, Google, Register, Password Reset)
  const [patTab, setPatTab] = useState<'phone-otp' | 'email' | 'register' | 'recover'>('phone-otp');
  const [patPhone, setPatPhone] = useState('');
  const [patSmsCode, setPatSmsCode] = useState('');
  const [patConfirmation, setPatConfirmation] = useState<ConfirmationResult | null>(null);
  const [patEmail, setPatEmail] = useState('');
  const [patPassword, setPatPassword] = useState('');
  const [patRegName, setPatRegName] = useState('');
  const [patRegPhone, setPatRegPhone] = useState('');
  const [patRegEmail, setPatRegEmail] = useState('');
  const [patRegPassword, setPatRegPassword] = useState('');
  const [patRegAge, setPatRegAge] = useState(30);
  const [patRegGender, setPatRegGender] = useState<'Female' | 'Male' | 'Non-binary'>('Female');
  const [patError, setPatError] = useState('');
  const [patInfo, setPatInfo] = useState('');

  const firebaseReady = isFirebaseClientConfigured();
  const pendingInvitations = state.doctorInvitations.filter((i) => i.status === 'pending');

  const navigateAuthView = (next: AuthView) => {
    clearRecaptchaVerifier();
    setView(next);
    if (typeof window !== 'undefined') {
      const targetPath = next === 'landing' ? '/' : LOGIN_PATHS[next];
      const hideOwnerUrl = next === 'super-admin-login' && isOwnerHidden();
      if (!hideOwnerUrl && window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleSelectPortal = (portal: PortalTarget) => {
    setSaError('');
    setSaInfo('');
    setStaffError('');
    setStaffInfo('');
    setDocError('');
    setDocInfo('');
    setPatError('');
    setPatInfo('');
    setPatConfirmation(null);
    setPatSmsCode('');
    setDocTab('signin');
    setPatTab('phone-otp');
    navigateAuthView(portal);
  };

  const renderNoticeBanner = () =>
    inviteNotice ? (
      <div className="p-3 text-xs text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl flex items-start gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{inviteNotice}</span>
      </div>
    ) : authNotice && (!initialPortal || initialPortal === view) ? (
      <div className="p-3 text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl flex items-start gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{authNotice}</span>
      </div>
    ) : null;

  const completeFirebasePortalAuth = async (
    role: UserRole,
    idToken: string | undefined,
    setErr: (msg: string) => void,
    hints?: { displayName?: string; phone?: string; age?: number; gender?: 'Female' | 'Male' | 'Non-binary' }
  ) => {
    // First-time staff enter the single-use code their hospital sent; it grants the membership, then they sign in again.
    if (inviteCode.trim() && role !== 'patient' && role !== 'super-admin' && idToken) {
      const accepted = await careApi.acceptInvite(inviteCode.trim(), idToken);
      if (!accepted.ok) {
        setErr(accepted.error || 'That invitation code is not valid.');
        return;
      }
      setInviteCode('');
      setInviteNotice('Invitation accepted. Sign in again to open your workspace.');
      return;
    }
    const res = await authenticateWithFirebase({
      expectedRole: role,
      idToken,
      ...hints,
    });
    if (!res.ok) {
      setErr(res.message);
    }
  };

  const handleGooglePortalLogin = async (
    role: UserRole,
    setErr: (msg: string) => void
  ) => {
    setErr('');
    setBusy(true);
    try {
      const result = await signInWithGoogle();
      if (!result.ok) {
        setErr(result.error || 'Google authentication failed.');
        return;
      }
      await completeFirebasePortalAuth(role, result.idToken, setErr, {
        displayName: result.displayName,
        phone: result.phoneNumber,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleEmailPortalLogin = async (
    role: UserRole,
    email: string,
    password: string,
    setErr: (msg: string) => void
  ) => {
    setErr('');
    if (isDemoMode) {
      const cleanEmail = email.trim().toLowerCase();
      const matchedDemo = DEMO_ACCOUNTS.find(
        (a) => a.role === role && a.email.toLowerCase() === cleanEmail
      );
      if (matchedDemo) {
        const res =
          role === 'super-admin'
            ? loginAsSuperAdmin({
                email: cleanEmail,
                name: matchedDemo.name,
                passphrase: password || matchedDemo.password,
                mode: 'simulated-demo',
              })
            : role === 'admin'
              ? loginAsAdmin(cleanEmail, password)
              : role === 'receptionist'
                ? loginAsReceptionist(cleanEmail, password)
                : role === 'doctor'
                  ? loginAsDoctor(cleanEmail, password)
                  : role === 'pharmacist'
                    ? loginAsPharmacist(cleanEmail, password)
                    : loginAsPatientDemo(cleanEmail);
        if (!res.ok) setErr(res.message);
        return;
      }
    }

    setBusy(true);
    try {
      const result = await signInWithEmail(email, password);
      if (!result.ok) {
        setErr(result.error || 'Email/password sign-in failed.');
        return;
      }
      await completeFirebasePortalAuth(role, result.idToken, setErr, {
        displayName: result.displayName,
        phone: result.phoneNumber,
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async (
    email: string,
    setErr: (msg: string) => void,
    setInfo: (msg: string) => void
  ) => {
    setErr('');
    setInfo('');
    setBusy(true);
    try {
      const res = await sendPasswordReset(email);
      if (!res.ok) {
        setErr(res.error || 'Unable to send password reset email.');
        return;
      }
      setInfo(
        'If an account exists for that email address, a password reset link has been sent. Check your inbox.'
      );
    } finally {
      setBusy(false);
    }
  };

  // === WELCOME / LANDING PAGE ===
  if (view === 'landing') {
    return <LandingPage onSelectPortal={handleSelectPortal} />;
  }

  // === PUBLIC HOSPITAL REGISTRATION & APPLICATION STATUS TRACKER ===
  if (view === 'hospital-register') {
    return <HospitalRegistrationPage onBack={() => navigateAuthView('landing')} />;
  }

  // When the owner entrance is hidden, the login form only renders after the secret URL or secret phrase was used.
  // (UI convenience only: the real protection is server-side MFA, IP allow-list and role checks.)
  if (view === 'super-admin-login' && isOwnerHidden() && !isOwnerEntry() && !isOwnerUnlockedClient()) {
    return <LandingPage onSelectPortal={handleSelectPortal} />;
  }

  // === 1. PLATFORM SUPER ADMIN OWNER LOGIN (Single Immutable Creator Account) ===
  if (view === 'super-admin-login') {
    return (
      <div className="min-h-screen mf-aurora relative overflow-hidden flex flex-col items-center justify-center p-4">
        <AuroraBackground />
        <div className="relative z-10 w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#0F172A] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t("Back to Waitless Turn")}
          </button>

          <div className="mf-enter mf-glass-modal rounded-3xl p-7 space-y-5">
            <div>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#2563EB] border border-sky-200/80 flex items-center justify-center">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#2563EB]">
                    {t("Waitless Turn · Platform Governance")}
                  </div>
                  <h1 className="text-xl font-display font-bold text-[#0F172A]">
                    {t("Platform Super Admin")}
                  </h1>
                </div>
              </div>
              <p className="text-xs text-slate-600 mt-3 leading-relaxed">
                {t("Restricted exclusively to the single verified Waitless Turn application creator via real Firebase Authentication.")}
              </p>
            </div>

            {renderNoticeBanner()}

            {saError && (
              <div role="alert" className="p-3 text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {saError}
              </div>
            )}
            {saInfo && (
              <div className="p-3 text-xs text-[#15803D] bg-green-50 border border-green-200 rounded-xl">
                {saInfo}
              </div>
            )}

            {firebaseReady && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleGooglePortalLogin('super-admin', setSaError)}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2 shadow-xs"
              >
                <Lock className="w-4 h-4" />
                {busy ? 'Verifying Owner Identity…' : 'Sign in with Google (Firebase Auth)'}
              </button>
            )}

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="shrink-0 mx-3 text-[11px] font-medium text-slate-400">
                {t("Or Firebase Email & Password")}
              </span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleEmailPortalLogin('super-admin', saEmail, saPassword, setSaError);
              }}
              className="space-y-3.5"
            >
              <FloatingField label={t("Platform Owner Email")} type="email"
                  required
                  value={saEmail}
                  onChange={(e) => setSaEmail(e.target.value)}
                  placeholder={t("owner@organization.org")} />

              <FloatingField label={t("Password")} type="password"
                  required
                  value={saPassword}
                  onChange={(e) => setSaPassword(e.target.value)}
                  placeholder={t("Enter Firebase account password")} />

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors"
              >
                {busy ? 'Authenticating…' : 'Verify & Open Governance Console'}
              </button>

              <button
                type="button"
                disabled={busy || !saEmail.trim()}
                onClick={() => handlePasswordReset(saEmail, setSaError, setSaInfo)}
                className="w-full text-xs font-medium text-[#2563EB] hover:underline disabled:opacity-50"
              >
                {t("Send Password Reset Email")}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <button
                type="button"
                onClick={() => void openDemoDashboard()}
                className="w-full py-2.5 px-3 text-xs font-semibold text-[#0F172A] bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-xl transition-colors"
              >
                {t("Explore Live Demo (All 6 Portals) →")}
              </button>
              <button
                type="button"
                onClick={() => void enterDemoPortal('super-admin')}
                className="w-full p-2.5 text-left bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-blue-200 rounded-xl transition-colors flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#1D4ED8] truncate">
                    {t("Demo Platform Owner (Isolated Demo Tenant)")}
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 truncate">
                    {t("platform.demo@waitlessturn.test")}
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-[#1D4ED8] shrink-0">
                  {t("1-Click Sign In →")}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === 2. STAFF PORTALS (Hospital Admin / Receptionist / Pharmacist) ===
  if (
    view === 'admin-login' ||
    view === 'receptionist-login' ||
    view === 'pharmacist-login'
  ) {
    const portalMeta =
      view === 'admin-login'
        ? {
            role: 'admin' as UserRole,
            badge: 'Hospital Operations Command',
            title: t("Hospital Admin Sign In"),
            desc: t("Sign in with your verified Firebase account assigned by the Platform Super Admin."),
            icon: <ShieldCheck className="w-5 h-5" />,
            accentBg: 'bg-[#EFF6FF] text-[#2563EB]',
            btnClass: 'mf-btn-primary',
          }
        : view === 'receptionist-login'
          ? {
              role: 'receptionist' as UserRole,
              badge: 'Front Desk & Patient Check-In',
              title: t("Receptionist Sign In"),
              desc: t("Sign in with your branch-assigned Firebase staff email and password."),
              icon: <ClipboardList className="w-5 h-5" />,
              accentBg: 'bg-[#F0FDF4] text-[#15803D]',
              btnClass: 'bg-[#15803D] hover:bg-[#166534]',
            }
          : {
              role: 'pharmacist' as UserRole,
              badge: 'Branch Pharmacy & Inventory',
              title: t("Pharmacist Sign In"),
              desc: t("Sign in with your branch pharmacy Firebase account to manage orders and stock."),
              icon: <Pill className="w-5 h-5" />,
              accentBg: 'bg-[#FAF5FF] text-[#7E22CE]',
              btnClass: 'bg-[#7E22CE] hover:bg-[#6B21A8]',
            };

    return (
      <div className="min-h-screen mf-aurora relative overflow-hidden flex flex-col items-center justify-center p-4">
        <AuroraBackground />
        <div className="relative z-10 w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#0F172A] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t("Back to Waitless Turn")}
          </button>

          <div className="mf-enter mf-glass-modal rounded-3xl p-7 space-y-5">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${portalMeta.accentBg}`}>
                {portalMeta.icon}
              </div>
              <div>
                <div className="text-xs font-semibold text-[#64748B]">{portalMeta.badge}</div>
                <h1 className="text-xl font-display font-bold text-[#0F172A]">{portalMeta.title}</h1>
              </div>
            </div>

            <p className="text-xs text-[#64748B] leading-relaxed">{portalMeta.desc}</p>

            {renderNoticeBanner()}

            {staffError && (
              <div role="alert" className="p-3 text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {staffError}
              </div>
            )}
            {staffInfo && (
              <div className="p-3 text-xs text-[#15803D] bg-green-50 border border-green-200 rounded-xl">
                {staffInfo}
              </div>
            )}

            {firebaseReady && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleGooglePortalLogin(portalMeta.role, setStaffError)}
                className="w-full py-2.5 px-4 text-sm font-semibold text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4 text-[#2563EB]" />
                {busy ? 'Authenticating…' : 'Continue with Google (Firebase Auth)'}
              </button>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleEmailPortalLogin(portalMeta.role, staffEmail, staffPassword, setStaffError);
              }}
              className="space-y-3.5"
            >
              <FloatingField label={t("Work Email Address")} type="email"
                  required
                  value={staffEmail}
                  onChange={(e) => setStaffEmail(e.target.value)}
                  placeholder={t("name@hospital.org")} />

              <FloatingField label={t("Password")} type="password"
                  required
                  value={staffPassword}
                  onChange={(e) => setStaffPassword(e.target.value)}
                  placeholder={t("Enter your password")} />

              {portalMeta.role !== 'patient' && (
                <FloatingField label={t("Invite code (first time only)")} type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    placeholder={t("XXXX-XXXX-XXXX-XXXX")} />
              )}

              <button
                type="submit"
                disabled={busy}
                className={`w-full py-2.5 text-sm font-semibold text-white disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2 ${portalMeta.btnClass}`}
              >
                {busy ? 'Verifying…' : 'Sign In'}
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={busy || !staffEmail.trim()}
                onClick={() => handlePasswordReset(staffEmail, setStaffError, setStaffInfo)}
                className="w-full text-xs font-medium text-[#2563EB] hover:underline disabled:opacity-50"
              >
                {t("Forgot password? Send Firebase reset email")}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <button
                type="button"
                onClick={() => void openDemoDashboard()}
                className="w-full py-2.5 px-3 text-xs font-semibold text-[#0F172A] bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-xl transition-colors"
              >
                {t("Explore Live Demo (Sunrise Multispeciality Hospital) →")}
              </button>
              <button
                type="button"
                onClick={() =>
                  void enterDemoPortal(
                    portalMeta.role === 'admin'
                      ? 'hospital-admin'
                      : portalMeta.role === 'receptionist'
                        ? 'receptionist'
                        : 'pharmacist'
                  )
                }
                className="w-full p-2.5 text-left bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-slate-200 hover:border-[#2563EB] rounded-xl transition-colors flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#0F172A] truncate">
                    {portalMeta.role === 'admin'
                      ? 'Dr. Arjun Rao · Hospital Admin'
                      : portalMeta.role === 'receptionist'
                        ? 'Priya Sharma · Receptionist'
                        : 'Rahul Verma · Pharmacist'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 truncate">
                    {portalMeta.role === 'admin'
                      ? 'admin.demo@waitlessturn.test'
                      : portalMeta.role === 'receptionist'
                        ? 'reception.demo@waitlessturn.test'
                        : 'pharmacy.demo@waitlessturn.test'}
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-[#2563EB] shrink-0">
                  {t("1-Click Sign In →")}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === 3. DOCTOR PORTAL LOGIN & INVITATION ACTIVATION ===
  if (view === 'doctor-login') {
    return (
      <div className="min-h-screen mf-aurora relative overflow-hidden flex flex-col items-center justify-center p-4">
        <AuroraBackground />
        <div className="relative z-10 w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#0F172A] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t("Back to Waitless Turn")}
          </button>

          <div className="mf-enter mf-glass-modal rounded-3xl p-7 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#0F7655] flex items-center justify-center">
                <Stethoscope className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-[#0F7655]">{t("Clinician Workspace")}</div>
                <h1 className="text-xl font-display font-bold text-[#0F172A]">{t("Doctor Portal")}</h1>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-[#F1F5F9] rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setDocTab('signin');
                  setDocError('');
                  setDocInfo('');
                }}
                className={`py-2 rounded-lg transition-colors ${
                  docTab === 'signin' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                {t("Sign In")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDocTab('activate');
                  setDocError('');
                  setDocInfo('');
                }}
                className={`py-2 rounded-lg transition-colors ${
                  docTab === 'activate' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                {t("Activate Invite")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDocTab('forgot');
                  setDocError('');
                  setDocInfo('');
                }}
                className={`py-2 rounded-lg transition-colors ${
                  docTab === 'forgot' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                {t("Reset")}
              </button>
            </div>

            {renderNoticeBanner()}

            {docError && (
              <div role="alert" className="p-3 text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {docError}
              </div>
            )}
            {docInfo && (
              <div className="p-3 text-xs text-[#15803D] bg-green-50 border border-green-200 rounded-xl">
                {docInfo}
              </div>
            )}

            {docTab === 'signin' && (
              <div className="space-y-4">
                {firebaseReady && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleGooglePortalLogin('doctor', setDocError)}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2"
                  >
                    <Lock className="w-4 h-4 text-[#0F7655]" />
                    {busy ? 'Authenticating…' : 'Continue with Google (Firebase Auth)'}
                  </button>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleEmailPortalLogin('doctor', docEmail, docPassword, setDocError);
                  }}
                  className="space-y-3.5"
                >
                  <FloatingField label={t("Clinician Email")} type="email"
                      required
                      value={docEmail}
                      onChange={(e) => setDocEmail(e.target.value)}
                      placeholder={t("doctor@hospital.org")} />
                  <FloatingField label={t("Password")} type="password"
                      required
                      value={docPassword}
                      onChange={(e) => setDocPassword(e.target.value)}
                      placeholder={t("Enter your password")} />
                  <FloatingField label={t("Invite code (first time only)")} type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder={t("XXXX-XXXX-XXXX-XXXX")} />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-60 rounded-xl transition-colors"
                  >
                    {busy ? 'Signing in…' : 'Open Doctor Console'}
                  </button>
                </form>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <button
                    type="button"
                    onClick={() => void openDemoDashboard()}
                    className="w-full py-2.5 px-3 text-xs font-semibold text-[#0F172A] bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-xl transition-colors"
                  >
                    {t("Explore Live Demo (All 6 Portals) →")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void enterDemoPortal('doctor')}
                    className="w-full p-2.5 text-left bg-[#F8FAFC] hover:bg-[#ECFDF5] border border-slate-200 hover:border-[#0F7655] rounded-xl transition-colors flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#0F172A] truncate">
                        {t("Dr. Ananya Reddy · General Medicine")}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        {t("doctor.demo@waitlessturn.test")}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-[#0F7655] shrink-0">
                      {t("1-Click Sign In →")}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {docTab === 'activate' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setDocError('');
                  setDocInfo('');
                  const inv = pendingInvitations.find(
                    (i) => i.token.toUpperCase() === invToken.trim().toUpperCase()
                  );
                  if (!inv) {
                    setDocError('Invalid or expired invitation token.');
                    return;
                  }
                  setBusy(true);
                  try {
                    const fbRes = await registerWithEmail(inv.email, invPassword, inv.name);
                    if (!fbRes.ok && fbRes.errorCode !== 'auth/email-already-in-use') {
                      setDocError(fbRes.error || 'Could not create clinician Firebase account.');
                      return;
                    }
                    const actRes = activateDoctorInvitation(invToken, invPassword);
                    if (!actRes.ok) {
                      setDocError(actRes.message);
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
                className="space-y-3.5"
              >
                <p className="text-xs text-[#64748B]">
                  {t("Enter the hospital invitation code issued by your Hospital Admin to activate your Firebase clinician account.")}
                </p>
                <FloatingField label={t("Invitation Token")} type="text"
                    required
                    value={invToken}
                    onChange={(e) => setInvToken(e.target.value)}
                    placeholder={t("e.g. DOC-INV-XXXX")} />
                <FloatingField label={t("Set Password (min 6 characters)")} type="password"
                    required
                    minLength={6}
                    value={invPassword}
                    onChange={(e) => setInvPassword(e.target.value)} />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-60 rounded-xl transition-colors"
                >
                  {busy ? 'Activating…' : 'Activate Clinician Account'}
                </button>
                {isDemoMode && pendingInvitations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setInvToken(pendingInvitations[0]?.token ?? DEMO_DOCTOR_INVITE_TOKEN);
                      setInvPassword('DoctorDemo2026');
                    }}
                    className="w-full py-2 text-xs font-semibold text-[#0F7655] bg-[#ECFDF5] hover:bg-[#D1FAE5] rounded-xl transition-colors"
                  >
                    {t("Fill Demo Invite Token (")}{pendingInvitations[0]?.token ?? DEMO_DOCTOR_INVITE_TOKEN} · {pendingInvitations[0]?.name ?? 'Dr. Henrik Solberg'})
                  </button>
                )}
              </form>
            )}

            {docTab === 'forgot' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handlePasswordReset(docEmail, setDocError, setDocInfo);
                }}
                className="space-y-3.5"
              >
                <FloatingField label={t("Registered Clinician Email")} type="email"
                    required
                    value={docEmail}
                    onChange={(e) => setDocEmail(e.target.value)}
                    placeholder={t("doctor@hospital.org")} />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-60 rounded-xl transition-colors"
                >
                  {t("Send Firebase Password Reset Email")}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  // === 4. PATIENT PORTAL LOGIN (Real Phone SMS OTP, Email/Password, Google, Registration) ===
  return (
    <div className="min-h-screen mf-aurora relative overflow-hidden flex flex-col items-center justify-center p-4">
        <AuroraBackground />
      <div className="relative z-10 w-full max-w-md space-y-4">
        <button
          type="button"
          onClick={() => navigateAuthView('landing')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#0F172A] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {t("Back to Waitless Turn")}
        </button>

        <div className="mf-enter mf-glass-modal rounded-3xl p-7 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-[#2563EB]">
                {t("Real-Time Firebase Authentication")}
              </div>
              <h1 className="text-xl font-display font-bold text-[#0F172A]">{t("Patient Portal")}</h1>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1 p-1 bg-[#F1F5F9] rounded-xl text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => {
                setPatTab('phone-otp');
                setPatError('');
                setPatInfo('');
              }}
              className={`py-2 rounded-lg transition-colors ${
                patTab === 'phone-otp' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              {t("SMS OTP")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPatTab('email');
                setPatError('');
                setPatInfo('');
              }}
              className={`py-2 rounded-lg transition-colors ${
                patTab === 'email' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              {t("Email")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPatTab('register');
                setPatError('');
                setPatInfo('');
              }}
              className={`py-2 rounded-lg transition-colors ${
                patTab === 'register' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              {t("Register")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPatTab('recover');
                setPatError('');
                setPatInfo('');
              }}
              className={`py-2 rounded-lg transition-colors ${
                patTab === 'recover' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              {t("Reset")}
            </button>
          </div>

          {renderNoticeBanner()}

          {patError && (
            <div role="alert" className="p-3 text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
              {patError}
            </div>
          )}
          {patInfo && (
            <div className="p-3 text-xs text-[#15803D] bg-green-50 border border-green-200 rounded-xl flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{patInfo}</span>
            </div>
          )}

          {/* Invisible reCAPTCHA mount container for real Firebase Phone SMS OTP */}
          <div id={PHONE_RECAPTCHA_ID} />

          {firebaseReady && (patTab === 'phone-otp' || patTab === 'email') && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleGooglePortalLogin('patient', setPatError)}
              className="w-full py-2.5 px-4 text-sm font-semibold text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4 text-[#2563EB]" />
              {busy ? 'Authenticating…' : 'Continue with Google (Firebase Auth)'}
            </button>
          )}

          {patTab === 'phone-otp' && (
            <div className="space-y-3.5">
              {!patConfirmation ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPatError('');
                    setPatInfo('');
                    setBusy(true);
                    try {
                      const res = await sendRealPhoneOtp(patPhone, PHONE_RECAPTCHA_ID);
                      if (!res.ok || !res.confirmationResult) {
                        setPatError(res.error || 'Unable to dispatch SMS OTP.');
                        return;
                      }
                      setPatConfirmation(res.confirmationResult);
                      setPatInfo(`Real SMS verification code sent to ${patPhone.trim()}.`);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="space-y-3.5"
                >
                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      {t("Mobile Number (with Country Code)")}
                    </label>
                    <div className="relative">
                      <Smartphone className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        required
                        value={patPhone}
                        onChange={(e) => setPatPhone(e.target.value)}
                        placeholder={t("+919876543210 or +15035550194")}
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-xl focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-1">
                      {t("Delivered via Firebase Phone Authentication (real SMS — no hardcoded OTPs).")}
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors"
                  >
                    {busy ? 'Sending SMS OTP…' : 'Send Real SMS OTP'}
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setPatError('');
                    setBusy(true);
                    try {
                      const res = await verifyRealPhoneOtp(patConfirmation, patSmsCode);
                      if (!res.ok) {
                        setPatError(res.error || 'Invalid SMS verification code.');
                        return;
                      }
                      await completeFirebasePortalAuth('patient', res.idToken, setPatError, {
                        phone: res.phoneNumber || patPhone,
                      });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="space-y-3.5"
                >
                  <div>
                    <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                      {t("6-Digit SMS Verification Code")}
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        maxLength={6}
                        value={patSmsCode}
                        onChange={(e) => setPatSmsCode(e.target.value.replace(/\D/g, ''))}
                        placeholder={t("Enter 6-digit SMS code")}
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono tracking-widest border border-[#CBD5E1] rounded-xl focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={busy || patSmsCode.length < 6}
                    className="w-full py-2.5 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors"
                  >
                    {busy ? 'Verifying Code…' : 'Verify SMS & Sign In'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPatConfirmation(null);
                      setPatSmsCode('');
                      setPatInfo('');
                    }}
                    className="w-full text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                  >
                    {t("Change mobile number / Resend OTP")}
                  </button>
                </form>
              )}
            </div>
          )}

          {patTab === 'email' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleEmailPortalLogin('patient', patEmail, patPassword, setPatError);
              }}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  {t("Email Address")}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={patEmail}
                    onChange={(e) => setPatEmail(e.target.value)}
                    placeholder={t("you@example.com")}
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-[#CBD5E1] rounded-xl"
                  />
                </div>
              </div>
              <FloatingField label={t("Password")} type="password"
                  required
                  value={patPassword}
                  onChange={(e) => setPatPassword(e.target.value)}
                  placeholder={t("Enter your password")} />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors"
              >
                {busy ? 'Signing in…' : 'Sign In with Email'}
              </button>
            </form>
          )}

          {patTab === 'register' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPatError('');
                setPatInfo('');
                setBusy(true);
                try {
                  const regRes = await registerWithEmail(patRegEmail, patRegPassword, patRegName);
                  if (!regRes.ok) {
                    setPatError(regRes.error || 'Could not create patient account.');
                    return;
                  }
                  if (regRes.verificationEmailSent) {
                    setPatInfo('Account created! A Firebase email verification link has been sent.');
                  }
                  await completeFirebasePortalAuth('patient', regRes.idToken, setPatError, {
                    displayName: patRegName,
                    phone: patRegPhone,
                    age: patRegAge,
                    gender: patRegGender,
                  });
                } finally {
                  setBusy(false);
                }
              }}
              className="space-y-3"
            >
              <FloatingField label={t("Full Name")} type="text"
                  required
                  value={patRegName}
                  onChange={(e) => setPatRegName(e.target.value)}
                  placeholder={t("Your full name")} />
              <div className="grid grid-cols-2 gap-3">
                <FloatingField label={t("Age")} type="number"
                    min={1}
                    max={120}
                    value={patRegAge}
                    onChange={(e) => setPatRegAge(Number(e.target.value) || 30)} />
                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] mb-1">{t("Gender")}</label>
                  <select
                    value={patRegGender}
                    onChange={(e) =>
                      setPatRegGender(e.target.value as 'Female' | 'Male' | 'Non-binary')
                    }
                    className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-xl bg-white"
                  >
                    <option value="Female">{t("Female")}</option>
                    <option value="Male">{t("Male")}</option>
                    <option value="Non-binary">{t("Non-binary")}</option>
                  </select>
                </div>
              </div>
              <FloatingField label={t("Mobile Number")} type="tel"
                  required
                  value={patRegPhone}
                  onChange={(e) => setPatRegPhone(e.target.value)}
                  placeholder="+919876543210" />
              <FloatingField label={t("Email Address")} type="email"
                  required
                  value={patRegEmail}
                  onChange={(e) => setPatRegEmail(e.target.value)}
                  placeholder={t("you@example.com")} />
              <FloatingField label={t("Password (min 6 characters)")} type="password"
                  required
                  minLength={6}
                  value={patRegPassword}
                  onChange={(e) => setPatRegPassword(e.target.value)} />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors"
              >
                {busy ? 'Creating Account…' : 'Create Firebase Patient Account'}
              </button>
            </form>
          )}

          {patTab === 'recover' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handlePasswordReset(patEmail, setPatError, setPatInfo);
              }}
              className="space-y-3.5"
            >
              <FloatingField label={t("Registered Email Address")} type="email"
                  required
                  value={patEmail}
                  onChange={(e) => setPatEmail(e.target.value)}
                  placeholder={t("you@example.com")} />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold text-white mf-btn-primary disabled:opacity-60 rounded-xl transition-colors"
              >
                {t("Send Password Reset Email")}
              </button>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <button
              type="button"
              onClick={() => void openDemoDashboard()}
              className="w-full py-2.5 px-3 text-xs font-semibold text-[#0F172A] bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-xl transition-colors"
            >
              {t("Explore Live Demo (All 6 Portals) →")}
            </button>
            <button
              type="button"
              onClick={() => void enterDemoPortal('patient')}
              className="w-full p-2.5 text-left bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-slate-200 hover:border-[#2563EB] rounded-xl transition-colors flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#0F172A] truncate">
                  {t("Kiran Kumar")}{' '} <span className="font-medium text-slate-500">· 9000000001</span>
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate">
                  {t("patient.demo@waitlessturn.test")}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {t("PAT-1001 · Approved · Token A001 · Sunrise Multispeciality Hospital")}
                </div>
              </div>
              <span className="text-[11px] font-semibold text-[#2563EB] shrink-0">
                {t("1-Click Sign In →")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AuthFlow: React.FC<AuthFlowProps> = (props) => (
  <>
    <AuthFlowInner {...props} />
    <LegalStrip />
  </>
);
