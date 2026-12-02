import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  LOGIN_PATHS,
  parseLoginTargetFromPath,
  PLATFORM_SUPER_ADMIN_EMAIL,
} from '../../services/rbacPolicy';
import {
  isFirebaseClientConfigured,
  signInSuperAdminWithGoogle,
} from '../../lib/firebaseClient';
import { LandingPage, PortalTarget } from '../landing/LandingPage';
import { HospitalRegistrationPage } from '../onboarding/HospitalRegistrationPage';

type AuthView = 'landing' | PortalTarget;

export interface AuthFlowProps {
  initialPortal?: AuthView;
  authNotice?: string;
}

export const AuthFlow: React.FC<AuthFlowProps> = ({ initialPortal, authNotice }) => {
  const {
    state,
    loginAsSuperAdmin,
    loginAsAdmin,
    loginAsReceptionist,
    loginAsPharmacist,
    loginAsDoctor,
    activateDoctorInvitation,
    requestPatientOtp,
    verifyPatientOtp,
    registerAndLoginPatient,
  } = useMediFlow();

  const [view, setView] = useState<AuthView>(() => {
    if (initialPortal) return initialPortal;
    if (typeof window !== 'undefined') {
      return parseLoginTargetFromPath(window.location.pathname) ?? 'landing';
    }
    return 'landing';
  });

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

  // Platform Super Admin Login State (Strictly Single Owner Account)
  const [saEmail, setSaEmail] = useState('');
  const [saPassphrase, setSaPassphrase] = useState('');
  const [saError, setSaError] = useState('');
  const [saLoadingGoogle, setSaLoadingGoogle] = useState(false);

  // Admin Login State (Hospital Administrator ONLY — decoupled from Pharmacist & Super Admin)
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminForgotSent, setAdminForgotSent] = useState(false);

  // Receptionist Login State (Dedicated Front Desk Role)
  const [recEmail, setRecEmail] = useState('');
  const [recPass, setRecPass] = useState('');
  const [recError, setRecError] = useState('');
  const [recForgotSent, setRecForgotSent] = useState(false);

  // Pharmacist Login State (Dedicated Branch Pharmacy Role)
  const [pharmEmail, setPharmEmail] = useState('');
  const [pharmPass, setPharmPass] = useState('');
  const [pharmError, setPharmError] = useState('');
  const [pharmForgotSent, setPharmForgotSent] = useState(false);

  // Doctor Login & Invitation Activation State
  const [docTab, setDocTab] = useState<'signin' | 'activate' | 'forgot'>('signin');
  const [docIdentifier, setDocIdentifier] = useState('');
  const [docPass, setDocPass] = useState('');
  const [invToken, setInvToken] = useState('');
  const [invPassword, setInvPassword] = useState('');
  const [docError, setDocError] = useState('');
  const [docInfo, setDocInfo] = useState('');

  // Patient Login / OTP / Registration / Recovery State
  const [patTab, setPatTab] = useState<'otp' | 'register' | 'recover'>('otp');
  const [patIdentifier, setPatIdentifier] = useState('');
  const [patOtpSent, setPatOtpSent] = useState<{ otp: string; patientName?: string } | null>(null);
  const [patOtpInput, setPatOtpInput] = useState('');
  const [patRegName, setPatRegName] = useState('');
  const [patRegPhone, setPatRegPhone] = useState('');
  const [patRegEmail, setPatRegEmail] = useState('');
  const [patRegAge, setPatRegAge] = useState(30);
  const [patRegGender, setPatRegGender] = useState<'Female' | 'Male' | 'Non-binary'>('Female');
  const [patError, setPatError] = useState('');
  const [patInfo, setPatInfo] = useState('');

  const pendingInvitations = state.doctorInvitations.filter((i) => i.status === 'pending');
  const activeReceptionists = state.staff.filter(
    (s) => s.staffRole === 'Receptionist' && s.active
  );

  const navigateAuthView = (next: AuthView) => {
    setView(next);
    if (typeof window !== 'undefined') {
      const targetPath = next === 'landing' ? '/' : LOGIN_PATHS[next];
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleSelectPortal = (portal: PortalTarget) => {
    if (portal === 'super-admin-login') {
      setSaError('');
    } else if (portal === 'admin-login') {
      setAdminError('');
      setAdminForgotSent(false);
    } else if (portal === 'receptionist-login') {
      setRecError('');
      setRecForgotSent(false);
    } else if (portal === 'pharmacist-login') {
      setPharmError('');
      setPharmForgotSent(false);
    } else if (portal === 'doctor-login') {
      setDocError('');
      setDocInfo('');
      setDocTab('signin');
    } else if (portal === 'patient-login') {
      setPatError('');
      setPatInfo('');
      setPatOtpSent(null);
      setPatTab('otp');
    }
    navigateAuthView(portal);
  };

  const renderNoticeBanner = () =>
    authNotice ? (
      <div className="p-3 text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl flex items-start gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{authNotice}</span>
      </div>
    ) : null;

  // === WELCOME / LANDING PAGE ===
  if (view === 'landing') {
    return <LandingPage onSelectPortal={handleSelectPortal} />;
  }

  // === PUBLIC HOSPITAL REGISTRATION & APPLICATION STATUS TRACKER ===
  if (view === 'hospital-register') {
    return <HospitalRegistrationPage onBack={() => navigateAuthView('landing')} />;
  }

  // === PLATFORM SUPER ADMIN OWNER LOGIN (Single Immutable Account) ===
  if (view === 'super-admin-login') {
    const firebaseReady = isFirebaseClientConfigured();

    const handleGoogleSuperAdminSignIn = async () => {
      setSaError('');
      setSaLoadingGoogle(true);
      try {
        const result = await signInSuperAdminWithGoogle();
        if (!result.ok) {
          setSaError(result.error ?? 'Google authentication failed.');
          return;
        }
        const loginRes = loginAsSuperAdmin({
          email: result.email ?? '',
          name: result.displayName,
          firebaseUid: result.uid,
          emailVerified: result.emailVerified,
          mode: 'firebase-auth',
        });
        if (!loginRes.ok) {
          setSaError(loginRes.message);
        }
      } finally {
        setSaLoadingGoogle(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#0F172A] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI
          </button>

          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-5 shadow-2xl">
            <div>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#0F172A] text-blue-400 flex items-center justify-center">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#2563EB]">
                    MediFlow AI · Platform Governance
                  </div>
                  <h1 className="text-xl font-display font-bold text-[#0F172A]">
                    Platform Super Admin
                  </h1>
                </div>
              </div>

              <p className="text-xs text-slate-600 mt-3 leading-relaxed">
                Restricted exclusively to the single registered MediFlow AI application creator. No other account can be promoted to or create a Super Admin.
              </p>
            </div>

            {renderNoticeBanner()}

            {saError && (
              <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {saError}
              </div>
            )}

            {firebaseReady && (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={saLoadingGoogle}
                  onClick={handleGoogleSuperAdminSignIn}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 rounded-xl transition-colors flex items-center justify-center gap-2 shadow-xs"
                >
                  <Lock className="w-4 h-4" />
                  {saLoadingGoogle
                    ? 'Verifying Owner Identity…'
                    : 'Sign in with Google (Firebase Auth)'}
                </button>
                <p className="text-[11px] text-slate-500 text-center">
                  Verified Google account must match the registered platform owner email.
                </p>
              </div>
            )}

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="shrink-0 mx-3 text-[11px] font-medium text-slate-400">
                Or Owner Local Verification
              </span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSaError('');
                const res = loginAsSuperAdmin({
                  email: saEmail,
                  passphrase: saPassphrase,
                  mode: 'simulated-demo',
                });
                if (!res.ok) setSaError(res.message);
              }}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Platform Owner Email
                </label>
                <input
                  type="email"
                  required
                  value={saEmail}
                  onChange={(e) => setSaEmail(e.target.value)}
                  placeholder={PLATFORM_SUPER_ADMIN_EMAIL}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Owner Verification Passphrase
                </label>
                <input
                  type="password"
                  required
                  value={saPassphrase}
                  onChange={(e) => setSaPassphrase(e.target.value)}
                  placeholder="Enter owner passphrase"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F172A] hover:bg-slate-800 rounded-xl transition-colors"
              >
                Verify &amp; Open Governance Console
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Owner Prototype Access</span>
                <span className="text-slate-400 font-mono text-[11px]">Single Account Lock</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSaError('');
                  const res = loginAsSuperAdmin({
                    email: PLATFORM_SUPER_ADMIN_EMAIL,
                    passphrase: 'SuperAdminOwner2026',
                    mode: 'simulated-demo',
                  });
                  if (!res.ok) setSaError(res.message);
                }}
                className="w-full py-2 text-xs font-semibold text-[#2563EB] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-xl transition-colors"
              >
                Continue as Platform Owner ({PLATFORM_SUPER_ADMIN_EMAIL})
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === SEPARATE ADMIN LOGIN PAGE (Strictly Hospital Administrator) ===
  if (view === 'admin-login') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-5 shadow-xs">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#2563EB]">MediFlow AI</div>
                  <h1 className="text-xl font-display font-bold text-[#0F172A]">
                    Hospital Administrator Login
                  </h1>
                </div>
              </div>

              <p className="text-xs text-slate-500 mt-2.5 leading-relaxed">
                Restricted to authorized administrators of approved, active hospitals. Unapproved or suspended hospitals cannot access operational modules.
              </p>
            </div>

            {renderNoticeBanner()}

            {adminError && (
              <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {adminError}
              </div>
            )}

            {adminForgotSent && (
              <div className="p-3 text-xs text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl">
                Simulated password recovery notice sent to hospital IT security desk (prototype mode).
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAdminError('');
                const res = loginAsAdmin(adminEmail, adminPass);
                if (!res.ok) setAdminError(res.message);
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Administrator Email
                </label>
                <input
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700">Password</label>
                  <button
                    type="button"
                    onClick={() => setAdminForgotSent(true)}
                    className="text-xs font-medium text-[#2563EB] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors"
              >
                Sign In to Command Center
              </button>
            </form>

            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Demo Admin Credentials</span>
                <span className="text-slate-400">Simulated Auth</span>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-slate-200 rounded-xl text-xs font-mono text-slate-700 space-y-1">
                <div>Email: admin@verdantvalley-demo.org</div>
                <div>Pass: AdminDemo2026</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAdminEmail('admin@verdantvalley-demo.org');
                  setAdminPass('AdminDemo2026');
                  loginAsAdmin('admin@verdantvalley-demo.org', 'AdminDemo2026');
                }}
                className="w-full py-2 text-xs font-semibold text-[#2563EB] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-xl transition-colors"
              >
                Quick Demo Sign In (Hospital Admin)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === SEPARATE RECEPTIONIST LOGIN PAGE ===
  if (view === 'receptionist-login') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-5 shadow-xs">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center">
                  <ClipboardList className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#2563EB]">MediFlow AI</div>
                  <h1 className="text-xl font-display font-bold text-[#0F172A]">
                    Receptionist Portal Login
                  </h1>
                </div>
              </div>

              <p className="text-xs text-slate-500 mt-2.5 leading-relaxed">
                Dedicated front desk login for branch-assigned hospital receptionists. Access is restricted to patient registration, appointments, walk-ins, check-in, and assigned branch queue overview.
              </p>
            </div>

            {renderNoticeBanner()}

            {recError && (
              <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {recError}
              </div>
            )}

            {recForgotSent && (
              <div className="p-3 text-xs text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl">
                Simulated password recovery request sent to your Hospital Administrator (prototype mode).
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setRecError('');
                const res = loginAsReceptionist(recEmail, recPass);
                if (!res.ok) setRecError(res.message);
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Receptionist Work Email
                </label>
                <input
                  type="email"
                  required
                  value={recEmail}
                  onChange={(e) => setRecEmail(e.target.value)}
                  placeholder="rachel.a@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700">Password</label>
                  <button
                    type="button"
                    onClick={() => setRecForgotSent(true)}
                    className="text-xs font-medium text-[#2563EB] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={recPass}
                  onChange={(e) => setRecPass(e.target.value)}
                  placeholder="Enter receptionist password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors"
              >
                Sign In to Front Desk Portal
              </button>
            </form>

            <div className="pt-4 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Demo Branch Receptionists</span>
                <span className="text-slate-400">Default: ReceptionDemo2026</span>
              </div>
              {activeReceptionists.map((staff) => {
                const branch = state.hospitals
                  .flatMap((h) => h.branches)
                  .find((b) => b.id === staff.branchId);
                return (
                  <button
                    key={staff.id}
                    type="button"
                    onClick={() =>
                      loginAsReceptionist(staff.email, staff.demoPassword ?? 'ReceptionDemo2026')
                    }
                    className="w-full text-left px-3 py-2 text-xs bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-xl flex items-center justify-between gap-2 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#1E3A8A] truncate">{staff.name}</div>
                      <div className="text-slate-600 truncate">
                        {branch?.name ?? staff.branchId} · {staff.email}
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === SEPARATE PHARMACIST LOGIN PAGE ===
  if (view === 'pharmacist-login') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-5 shadow-xs">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center">
                  <Pill className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#2563EB]">MediFlow AI</div>
                  <h1 className="text-xl font-display font-bold text-[#0F172A]">
                    Pharmacist Portal Login
                  </h1>
                </div>
              </div>

              <p className="text-xs text-slate-500 mt-2.5 leading-relaxed">
                Dedicated branch-isolated portal for licensed hospital pharmacists. Pharmacists manage prescriptions, stock, and billing for their assigned branch only.
              </p>
            </div>

            {renderNoticeBanner()}

            {pharmError && (
              <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {pharmError}
              </div>
            )}

            {pharmForgotSent && (
              <div className="p-3 text-xs text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl">
                Simulated password recovery notice sent to hospital pharmacy administration (prototype mode).
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPharmError('');
                const res = loginAsPharmacist(pharmEmail, pharmPass);
                if (!res.ok) setPharmError(res.message);
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pharmacist Email
                </label>
                <input
                  type="email"
                  required
                  value={pharmEmail}
                  onChange={(e) => setPharmEmail(e.target.value)}
                  placeholder="pharmacy.main@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700">Password</label>
                  <button
                    type="button"
                    onClick={() => setPharmForgotSent(true)}
                    className="text-xs font-medium text-[#2563EB] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={pharmPass}
                  onChange={(e) => setPharmPass(e.target.value)}
                  placeholder="Enter pharmacist password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors"
              >
                Sign In to Pharmacy Portal
              </button>
            </form>

            <div className="pt-4 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Demo Branch Pharmacists</span>
                <span className="text-slate-400">Pass: PharmacyDemo2026</span>
              </div>
              {state.pharmacyStores.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => loginAsPharmacist(st.pharmacistEmail, 'PharmacyDemo2026')}
                  className="w-full text-left px-3 py-2 text-xs bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-xl flex items-center justify-between gap-2 transition-colors"
                >
                  <div>
                    <div className="font-semibold text-[#1E3A8A]">{st.pharmacistName}</div>
                    <div className="text-slate-600">
                      {st.name} · {st.pharmacistEmail}
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === SEPARATE DOCTOR LOGIN PAGE ===
  if (view === 'doctor-login') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-5 shadow-xs">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center">
                <Stethoscope className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-[#2563EB]">MediFlow AI</div>
                <h1 className="text-xl font-display font-bold text-[#0F172A]">Doctor Portal Login</h1>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
              {(
                [
                  { id: 'signin', label: 'Sign In' },
                  { id: 'activate', label: 'Activate Invite' },
                  { id: 'forgot', label: 'Recover' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setDocTab(t.id);
                    setDocError('');
                    setDocInfo('');
                  }}
                  className={`py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    docTab === t.id ? 'bg-white text-[#2563EB] shadow-xs' : 'text-slate-500'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {renderNoticeBanner()}

            {docError && (
              <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
                {docError}
              </div>
            )}
            {docInfo && (
              <div className="p-3 text-xs text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl">
                {docInfo}
              </div>
            )}

            {docTab === 'signin' && (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setDocError('');
                    const res = loginAsDoctor(docIdentifier, docPass);
                    if (!res.ok) setDocError(res.message);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Doctor Email or Registered Phone
                    </label>
                    <input
                      type="text"
                      required
                      value={docIdentifier}
                      onChange={(e) => setDocIdentifier(e.target.value)}
                      placeholder="meera.sharma@verdantvalley-demo.org"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={docPass}
                      onChange={(e) => setDocPass(e.target.value)}
                      placeholder="Enter doctor password"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors"
                  >
                    Sign In to Doctor Dashboard
                  </button>
                </form>

                <div className="pt-4 border-t border-slate-100 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Demo Clinician Accounts (Simulated Auth)
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {state.doctors.slice(0, 3).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => loginAsDoctor(d.email, 'DoctorDemo2026')}
                        className="text-left px-3 py-2 text-xs bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-slate-200 rounded-xl flex items-center justify-between gap-2 transition-colors"
                      >
                        <span className="font-semibold text-[#0F172A]">{d.name}</span>
                        <span className="font-mono text-[#2563EB] truncate">{d.email}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {docTab === 'activate' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setDocError('');
                  const res = activateDoctorInvitation(invToken, invPassword);
                  if (!res.ok) setDocError(res.message);
                }}
                className="space-y-4"
              >
                <p className="text-xs text-slate-500">
                  Enter the invitation token issued by your Hospital Administrator to activate your doctor workspace.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hospital Invitation Token
                  </label>
                  <input
                    type="text"
                    required
                    value={invToken}
                    onChange={(e) => setInvToken(e.target.value)}
                    placeholder="INV-VV-7429"
                    className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Create Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={invPassword}
                    onChange={(e) => setInvPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl"
                >
                  Activate Account &amp; Sign In
                </button>

                {pendingInvitations.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 text-xs space-y-1.5">
                    <div className="font-semibold text-slate-700">
                      Pending Demo Invitations (Click to autofill):
                    </div>
                    {pendingInvitations.map((inv) => (
                      <button
                        key={inv.id}
                        type="button"
                        onClick={() => {
                          setInvToken(inv.token);
                          setInvPassword('DoctorDemo2026');
                        }}
                        className="w-full text-left px-3 py-2 bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-slate-200 rounded-xl flex items-center justify-between"
                      >
                        <span>{inv.name}</span>
                        <span className="font-mono font-semibold text-[#2563EB]">{inv.token}</span>
                      </button>
                    ))}
                  </div>
                )}
              </form>
            )}

            {docTab === 'forgot' && (
              <div className="space-y-3 text-sm">
                <p className="text-xs text-slate-500">
                  Enter your hospital clinician email to request a simulated password reset link.
                </p>
                <input
                  type="email"
                  value={docIdentifier}
                  onChange={(e) => setDocIdentifier(e.target.value)}
                  placeholder="doctor@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl"
                />
                <button
                  type="button"
                  onClick={() =>
                    setDocInfo('Simulated password reset instructions sent to your hospital email (demo mode).')
                  }
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl"
                >
                  Send Recovery Link
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // === SEPARATE PATIENT LOGIN PAGE (OTP + REGISTRATION + RECOVERY + DEMO) ===
  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4">
        <button
          type="button"
          onClick={() => navigateAuthView('landing')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to MediFlow AI Portals
        </button>

        <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-5 shadow-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center">
              <UserCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-semibold text-[#2563EB]">MediFlow AI</div>
              <h1 className="text-xl font-display font-bold text-[#0F172A]">
                Patient Portal Sign In
              </h1>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
            {(
              [
                { id: 'otp', label: 'OTP Sign In' },
                { id: 'register', label: 'Register' },
                { id: 'recover', label: 'Recover' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setPatTab(t.id);
                  setPatError('');
                  setPatInfo('');
                }}
                className={`py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  patTab === t.id ? 'bg-white text-[#2563EB] shadow-xs' : 'text-slate-500'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {renderNoticeBanner()}

          {patError && (
            <div className="p-3 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-xl">
              {patError}
            </div>
          )}
          {patInfo && (
            <div className="p-3 text-xs text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl">
              {patInfo}
            </div>
          )}

          {patTab === 'otp' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPatError('');
                  if (!patOtpSent) {
                    const res = requestPatientOtp(patIdentifier);
                    if (!res.ok || !res.data) {
                      setPatError(res.message);
                    } else {
                      setPatOtpSent(res.data);
                      setPatOtpInput(res.data.otp);
                    }
                  } else {
                    const res = verifyPatientOtp(patIdentifier, patOtpInput);
                    if (!res.ok) setPatError(res.message);
                  }
                }}
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mobile Number or Email
                  </label>
                  <input
                    type="text"
                    required
                    value={patIdentifier}
                    onChange={(e) => {
                      setPatIdentifier(e.target.value);
                      setPatOtpSent(null);
                    }}
                    placeholder="maya.patel@demo-mail.org or (503) 555-1001"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                {patOtpSent && (
                  <div className="space-y-3">
                    <div className="p-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl text-xs text-[#1E3A8A] flex items-center justify-between">
                      <span>Simulated OTP for {patOtpSent.patientName}:</span>
                      <span className="font-mono text-sm font-bold tracking-wider">
                        {patOtpSent.otp}
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Enter 6-Digit OTP
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={6}
                        value={patOtpInput}
                        onChange={(e) => setPatOtpInput(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest border border-slate-200 rounded-xl"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors"
                >
                  {patOtpSent ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      Verify OTP &amp; Sign In
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4" />
                      Send Simulated OTP
                    </>
                  )}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-100 space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  Instant Demo Patient Login (Simulated Auth)
                </div>
                <button
                  type="button"
                  onClick={() => verifyPatientOtp('maya.patel@demo-mail.org', '482910')}
                  className="w-full text-left px-3.5 py-2.5 text-xs bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-xl flex items-center justify-between gap-2 transition-colors"
                >
                  <div>
                    <div className="font-semibold text-[#1E3A8A]">Maya Patel (MRN-1001)</div>
                    <div className="text-slate-600">Active Token #024 · Dr. Meera Sharma Live Queue</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#2563EB] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => verifyPatientOtp('owen.f@demo-mail.org', '482910')}
                  className="w-full text-left px-3.5 py-2 text-xs bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-slate-200 rounded-xl flex items-center justify-between gap-2 transition-colors"
                >
                  <div>
                    <div className="font-semibold text-[#0F172A]">Owen Fitzgerald (MRN-1016)</div>
                    <div className="text-slate-500">Completed Consultation · Visit History &amp; Lab Updates</div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                </button>
              </div>
            </>
          )}

          {patTab === 'register' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setPatError('');
                const res = registerAndLoginPatient({
                  name: patRegName,
                  phone: patRegPhone,
                  email: patRegEmail,
                  age: patRegAge,
                  gender: patRegGender,
                });
                if (!res.ok) setPatError(res.message);
              }}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={patRegName}
                  onChange={(e) => setPatRegName(e.target.value)}
                  placeholder="Avery Chen"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile *</label>
                  <input
                    type="text"
                    required
                    value={patRegPhone}
                    onChange={(e) => setPatRegPhone(e.target.value)}
                    placeholder="(503) 555-8120"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={patRegEmail}
                    onChange={(e) => setPatRegEmail(e.target.value)}
                    placeholder="avery@demo-mail.org"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Age</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={patRegAge}
                    onChange={(e) => setPatRegAge(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Gender</label>
                  <select
                    value={patRegGender}
                    onChange={(e) => setPatRegGender(e.target.value as 'Female' | 'Male' | 'Non-binary')}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Non-binary">Non-binary</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl"
              >
                Create Patient Account &amp; Continue
              </button>
            </form>
          )}

          {patTab === 'recover' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">
                Enter your registered phone number or email to receive a simulated account recovery code.
              </p>
              <input
                type="text"
                value={patIdentifier}
                onChange={(e) => setPatIdentifier(e.target.value)}
                placeholder="Email or mobile number"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl"
              />
              <button
                type="button"
                onClick={() =>
                  setPatInfo('Simulated account recovery instructions generated. You may sign in with OTP or Demo Login.')
                }
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl"
              >
                <Lock className="w-4 h-4" />
                Recover Patient Access
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
