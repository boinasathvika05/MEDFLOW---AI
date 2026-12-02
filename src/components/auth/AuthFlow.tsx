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
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { LOGIN_PATHS, parseLoginTargetFromPath } from '../../services/rbacPolicy';
import { LandingPage, PortalTarget } from '../landing/LandingPage';

type AuthView = 'landing' | PortalTarget;

export interface AuthFlowProps {
  initialPortal?: AuthView;
  authNotice?: string;
}

export const AuthFlow: React.FC<AuthFlowProps> = ({ initialPortal, authNotice }) => {
  const {
    state,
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

  // Admin Login State (Hospital Administrator ONLY — decoupled from Pharmacist)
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
    if (portal === 'admin-login') {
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
    } else {
      setPatError('');
      setPatInfo('');
      setPatOtpSent(null);
      setPatTab('otp');
    }
    navigateAuthView(portal);
  };

  const renderNoticeBanner = () =>
    authNotice ? (
      <div className="p-3 text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{authNotice}</span>
      </div>
    ) : null;

  // === WELCOME / LANDING PAGE ===
  if (view === 'landing') {
    return <LandingPage onSelectPortal={handleSelectPortal} />;
  }

  // === SEPARATE ADMIN LOGIN PAGE (Strictly Hospital Administrator) ===
  if (view === 'admin-login') {
    return (
      <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#546860] hover:text-[#10211B]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-[#DCE5E0] rounded-2xl p-7 space-y-5">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0F7655] text-white flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-medium text-[#0F7655]">MediFlow AI</div>
                  <h1 className="text-xl font-bold text-[#10211B]">
                    Hospital Administrator Login
                  </h1>
                </div>
              </div>

              <p className="text-xs text-[#546860] mt-2.5 leading-relaxed">
                Restricted to authorized hospital administrators. Public self-registration is disabled; new admin accounts require hospital network provisioning.
              </p>
            </div>

            {renderNoticeBanner()}

            {adminError && (
              <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {adminError}
              </div>
            )}

            {adminForgotSent && (
              <div className="p-3 text-xs text-[#0B5D43] bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg">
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
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  Administrator Email
                </label>
                <input
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#3C5048]">Password</label>
                  <button
                    type="button"
                    onClick={() => setAdminForgotSent(true)}
                    className="text-xs font-medium text-[#0F7655] hover:underline"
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
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors"
              >
                Sign In to Command Center
              </button>
            </form>

            {/* Demo Credentials Helper */}
            <div className="pt-4 border-t border-[#ECF2EE] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#3C5048]">Demo Admin Credentials</span>
                <span className="text-[#647870]">Simulated Auth</span>
              </div>
              <div className="p-3 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg text-xs font-mono text-[#3C5048] space-y-1">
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
                className="w-full py-2 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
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
      <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#546860] hover:text-[#10211B]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-[#DCE5E0] rounded-2xl p-7 space-y-5">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0F7655] text-white flex items-center justify-center">
                  <ClipboardList className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-medium text-[#0F7655]">MediFlow AI</div>
                  <h1 className="text-xl font-bold text-[#10211B]">
                    Receptionist Portal Login
                  </h1>
                </div>
              </div>

              <p className="text-xs text-[#546860] mt-2.5 leading-relaxed">
                Dedicated front desk login for branch-assigned hospital receptionists. Access is restricted to patient registration, appointments, walk-ins, check-in, and assigned branch queue overview.
              </p>
            </div>

            {renderNoticeBanner()}

            {recError && (
              <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {recError}
              </div>
            )}

            {recForgotSent && (
              <div className="p-3 text-xs text-[#0B5D43] bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg">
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
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  Receptionist Work Email
                </label>
                <input
                  type="email"
                  required
                  value={recEmail}
                  onChange={(e) => setRecEmail(e.target.value)}
                  placeholder="rachel.a@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#3C5048]">Password</label>
                  <button
                    type="button"
                    onClick={() => setRecForgotSent(true)}
                    className="text-xs font-medium text-[#0F7655] hover:underline"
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
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors"
              >
                Sign In to Front Desk Portal
              </button>
            </form>

            {/* Active Branch Receptionist Quick Demo Accounts */}
            <div className="pt-4 border-t border-[#ECF2EE] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#3C5048]">Demo Branch Receptionists</span>
                <span className="text-[#647870]">Default: ReceptionDemo2026</span>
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
                    className="w-full text-left px-3 py-2 text-xs bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0B4F39] truncate">{staff.name}</div>
                      <div className="text-[#3C5048] truncate">
                        {branch?.name ?? staff.branchId} · {staff.email}
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#0F7655] shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // === SEPARATE PHARMACIST LOGIN PAGE (Decoupled from Admin Login) ===
  if (view === 'pharmacist-login') {
    return (
      <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#546860] hover:text-[#10211B]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-[#DCE5E0] rounded-2xl p-7 space-y-5">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0F7655] text-white flex items-center justify-center">
                  <Pill className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-medium text-[#0F7655]">MediFlow AI</div>
                  <h1 className="text-xl font-bold text-[#10211B]">
                    Pharmacist Portal Login
                  </h1>
                </div>
              </div>

              <p className="text-xs text-[#546860] mt-2.5 leading-relaxed">
                Dedicated branch-isolated portal for licensed hospital pharmacists. Pharmacists manage prescriptions, stock, and billing for their assigned branch only and cannot access private clinical records.
              </p>
            </div>

            {renderNoticeBanner()}

            {pharmError && (
              <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {pharmError}
              </div>
            )}

            {pharmForgotSent && (
              <div className="p-3 text-xs text-[#0B5D43] bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg">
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
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  Pharmacist Email
                </label>
                <input
                  type="email"
                  required
                  value={pharmEmail}
                  onChange={(e) => setPharmEmail(e.target.value)}
                  placeholder="pharmacy.main@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[#3C5048]">Password</label>
                  <button
                    type="button"
                    onClick={() => setPharmForgotSent(true)}
                    className="text-xs font-medium text-[#0F7655] hover:underline"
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
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors"
              >
                Sign In to Pharmacy Portal
              </button>
            </form>

            <div className="pt-4 border-t border-[#ECF2EE] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#3C5048]">Demo Branch Pharmacists</span>
                <span className="text-[#647870]">Pass: PharmacyDemo2026</span>
              </div>
              {state.pharmacyStores.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => loginAsPharmacist(st.pharmacistEmail, 'PharmacyDemo2026')}
                  className="w-full text-left px-3 py-2 text-xs bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold text-[#0B4F39]">{st.pharmacistName}</div>
                    <div className="text-[#3C5048]">
                      {st.name} · {st.pharmacistEmail}
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[#0F7655] shrink-0" />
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
      <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => navigateAuthView('landing')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#546860] hover:text-[#10211B]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to MediFlow AI Portals
          </button>

          <div className="bg-white border border-[#DCE5E0] rounded-2xl p-7 space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-[#0F7655] text-white flex items-center justify-center">
                <Stethoscope className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-medium text-[#0F7655]">MediFlow AI</div>
                <h1 className="text-xl font-bold text-[#10211B]">Doctor Portal Login</h1>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-[#F1F6F3] rounded-lg">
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
                  className={`py-1.5 text-xs font-semibold rounded-md ${
                    docTab === t.id ? 'bg-white text-[#0B5D43] shadow-xs' : 'text-[#546860]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {renderNoticeBanner()}

            {docError && (
              <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {docError}
              </div>
            )}
            {docInfo && (
              <div className="p-3 text-xs text-[#0B5D43] bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg">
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
                    <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                      Doctor Email or Registered Phone
                    </label>
                    <input
                      type="text"
                      required
                      value={docIdentifier}
                      onChange={(e) => setDocIdentifier(e.target.value)}
                      placeholder="meera.sharma@verdantvalley-demo.org"
                      className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={docPass}
                      onChange={(e) => setDocPass(e.target.value)}
                      placeholder="Enter doctor password"
                      className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                  >
                    Sign In to Doctor Dashboard
                  </button>
                </form>

                <div className="pt-4 border-t border-[#ECF2EE] space-y-2">
                  <div className="text-xs font-semibold text-[#3C5048]">
                    Demo Clinician Accounts (Simulated Auth)
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {state.doctors.slice(0, 3).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => loginAsDoctor(d.email, 'DoctorDemo2026')}
                        className="text-left px-3 py-2 text-xs bg-[#F6F9F7] hover:bg-[#ECF6F2] border border-[#E2EAE6] rounded-lg flex items-center justify-between gap-2"
                      >
                        <span className="font-semibold text-[#10211B]">{d.name}</span>
                        <span className="font-mono text-[#0F7655] truncate">{d.email}</span>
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
                <p className="text-xs text-[#546860]">
                  Enter the invitation token issued by your Hospital Administrator to activate your doctor workspace.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                    Hospital Invitation Token
                  </label>
                  <input
                    type="text"
                    required
                    value={invToken}
                    onChange={(e) => setInvToken(e.target.value)}
                    placeholder="INV-VV-7429"
                    className="w-full px-3.5 py-2.5 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                    Create Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={invPassword}
                    onChange={(e) => setInvPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                >
                  Activate Account & Sign In
                </button>

                {pendingInvitations.length > 0 && (
                  <div className="pt-3 border-t border-[#ECF2EE] text-xs space-y-1.5">
                    <div className="font-semibold text-[#3C5048]">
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
                        className="w-full text-left px-3 py-2 bg-[#F6F9F7] hover:bg-[#ECF6F2] border border-[#E2EAE6] rounded-lg flex items-center justify-between"
                      >
                        <span>{inv.name}</span>
                        <span className="font-mono font-semibold text-[#0F7655]">{inv.token}</span>
                      </button>
                    ))}
                  </div>
                )}
              </form>
            )}

            {docTab === 'forgot' && (
              <div className="space-y-3 text-sm">
                <p className="text-xs text-[#546860]">
                  Enter your hospital clinician email to request a simulated password reset link.
                </p>
                <input
                  type="email"
                  value={docIdentifier}
                  onChange={(e) => setDocIdentifier(e.target.value)}
                  placeholder="doctor@verdantvalley-demo.org"
                  className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg"
                />
                <button
                  type="button"
                  onClick={() =>
                    setDocInfo('Simulated password reset instructions sent to your hospital email (demo mode).')
                  }
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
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
    <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-4">
        <button
          type="button"
          onClick={() => navigateAuthView('landing')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#546860] hover:text-[#10211B]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to MediFlow AI Portals
        </button>

        <div className="bg-white border border-[#DCE5E0] rounded-2xl p-7 space-y-5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#0F7655] text-white flex items-center justify-center">
              <UserCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-medium text-[#0F7655]">MediFlow AI</div>
              <h1 className="text-xl font-bold text-[#10211B]">Patient Portal Sign In</h1>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-[#F1F6F3] rounded-lg">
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
                className={`py-1.5 text-xs font-semibold rounded-md ${
                  patTab === t.id ? 'bg-white text-[#0B5D43] shadow-xs' : 'text-[#546860]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {renderNoticeBanner()}

          {patError && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {patError}
            </div>
          )}
          {patInfo && (
            <div className="p-3 text-xs text-[#0B5D43] bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg">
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
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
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
                    className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
                  />
                </div>

                {patOtpSent && (
                  <div className="space-y-3">
                    <div className="p-3 bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg text-xs text-[#0B5D43] flex items-center justify-between">
                      <span>Simulated OTP for {patOtpSent.patientName}:</span>
                      <span className="font-mono text-sm font-bold tracking-wider">
                        {patOtpSent.otp}
                      </span>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                        Enter 6-Digit OTP
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={6}
                        value={patOtpInput}
                        onChange={(e) => setPatOtpInput(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest border border-[#D4DFD9] rounded-lg"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                >
                  {patOtpSent ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      Verify OTP & Sign In
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4" />
                      Send Simulated OTP
                    </>
                  )}
                </button>
              </form>

              <div className="pt-4 border-t border-[#ECF2EE] space-y-2">
                <div className="text-xs font-semibold text-[#3C5048]">
                  Instant Demo Patient Login (Simulated Auth)
                </div>
                <button
                  type="button"
                  onClick={() => verifyPatientOtp('maya.patel@demo-mail.org', '482910')}
                  className="w-full text-left px-3.5 py-2.5 text-xs bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold text-[#0B4F39]">Maya Patel (MRN-1001)</div>
                    <div className="text-[#3C5048]">Active Token #024 · Dr. Meera Sharma Live Queue</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#0F7655] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => verifyPatientOtp('owen.f@demo-mail.org', '482910')}
                  className="w-full text-left px-3.5 py-2 text-xs bg-[#F6F9F7] hover:bg-[#ECF6F2] border border-[#E2EAE6] rounded-lg flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold text-[#10211B]">Owen Fitzgerald (MRN-1016)</div>
                    <div className="text-[#546860]">Completed Consultation · Visit History & Lab Updates</div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[#0F7655] shrink-0" />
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
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={patRegName}
                  onChange={(e) => setPatRegName(e.target.value)}
                  placeholder="Avery Chen"
                  className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">Mobile *</label>
                  <input
                    type="text"
                    required
                    value={patRegPhone}
                    onChange={(e) => setPatRegPhone(e.target.value)}
                    placeholder="(503) 555-8120"
                    className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">Email</label>
                  <input
                    type="email"
                    value={patRegEmail}
                    onChange={(e) => setPatRegEmail(e.target.value)}
                    placeholder="avery@demo-mail.org"
                    className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">Age</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={patRegAge}
                    onChange={(e) => setPatRegAge(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">Gender</label>
                  <select
                    value={patRegGender}
                    onChange={(e) => setPatRegGender(e.target.value as 'Female' | 'Male' | 'Non-binary')}
                    className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                    <option value="Non-binary">Non-binary</option>
                  </select>
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                Create Patient Account & Continue
              </button>
            </form>
          )}

          {patTab === 'recover' && (
            <div className="space-y-3">
              <p className="text-xs text-[#546860]">
                Enter your registered phone number or email to receive a simulated account recovery code.
              </p>
              <input
                type="text"
                value={patIdentifier}
                onChange={(e) => setPatIdentifier(e.target.value)}
                placeholder="Email or mobile number"
                className="w-full px-3.5 py-2.5 text-sm border border-[#D4DFD9] rounded-lg"
              />
              <button
                type="button"
                onClick={() =>
                  setPatInfo('Simulated account recovery instructions generated. You may sign in with OTP or Demo Login.')
                }
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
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
