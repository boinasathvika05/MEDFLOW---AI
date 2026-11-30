import React, { useState } from 'react';
import {
  HeartPulse,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  ArrowRight,
  ArrowLeft,
  CalendarCheck,
  Activity,
  MapPin,
  KeyRound,
  Lock,
  CheckCircle2,
  Building2,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';

type AuthView = 'landing' | 'admin-login' | 'doctor-login' | 'patient-login';

export const AuthFlow: React.FC = () => {
  const {
    state,
    loginAsAdmin,
    loginAsDoctor,
    activateDoctorInvitation,
    requestPatientOtp,
    verifyPatientOtp,
    registerAndLoginPatient,
  } = useMediFlow();

  const [view, setView] = useState<AuthView>('landing');
  const [hospitalImgErr, setHospitalImgErr] = useState(false);

  // Admin Login State
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminForgotSent, setAdminForgotSent] = useState(false);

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

  // === WELCOME / LANDING PAGE ===
  if (view === 'landing') {
    return (
      <div className="min-h-screen bg-[#F6F9F7] text-[#10211B] flex flex-col">
        {/* Clean 3-Zone Top Bar Contract */}
        <header className="bg-white border-b border-[#E2EAE6] sticky top-0 z-30">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-8">
            <a
              href="#top"
              className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-[#10211B] whitespace-nowrap shrink-0"
            >
              <span className="w-8 h-8 rounded-lg bg-[#0F7655] text-white flex items-center justify-center">
                <HeartPulse className="w-4 h-4" />
              </span>
              MediFlow AI
            </a>

            <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#546860]">
              <a href="#portals" className="hover:text-[#10211B] transition-colors whitespace-nowrap shrink-0">
                Access Portals
              </a>
              <a href="#capabilities" className="hover:text-[#10211B] transition-colors whitespace-nowrap shrink-0">
                Platform Capabilities
              </a>
              <a href="#network" className="hover:text-[#10211B] transition-colors whitespace-nowrap shrink-0">
                Demo Network
              </a>
            </nav>

            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setView('patient-login')}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Patient Sign In
              </button>
            </div>
          </div>
        </header>

        <main id="top" className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-8 py-10 lg:py-14 space-y-12">
          {/* Hero Split */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
              <p className="text-xs font-semibold text-[#0F7655]">
                Multi-Hospital Operations & Patient Coordination SaaS · Interactive Prototype
              </p>
              <h1 className="text-3xl sm:text-5xl font-display font-bold tracking-tight text-[#10211B] leading-[1.12]">
                Eliminate hospital waiting-room friction with live doctor queues.
              </h1>
              <p className="text-base text-[#495D55] leading-relaxed max-w-2xl">
                MediFlow AI unifies online appointment booking, receptionist walk-in registration, independent doctor live queues, automated approaching-turn alerts, indoor hospital navigation, and role-authorized dashboards into one commercial healthcare platform.
              </p>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#546860] pt-1">
                <span>Role-Separated Portals</span>
                <span aria-hidden="true">·</span>
                <span>Appointment & Walk-in Check-in</span>
                <span aria-hidden="true">·</span>
                <span>Live Queue Predictions</span>
                <span aria-hidden="true">·</span>
                <span>Indoor Wayfinding</span>
              </div>
            </div>

            <div className="lg:col-span-5 relative rounded-2xl overflow-hidden border border-[#DCE5E0] min-h-[260px] bg-[#102E23]">
              {!hospitalImgErr ? (
                <img
                  src={state.hospitals[0]?.imageUrl}
                  alt="Verdant Valley Medical Center Campus"
                  referrerPolicy="no-referrer"
                  onError={() => setHospitalImgErr(true)}
                  className="w-full h-full lg:h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-[#0F7655] to-[#0B3B2B]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A1F17]/85 via-[#0A1F17]/25 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 text-white">
                <div className="text-xs text-[#CBEFE1]">Featured Demo Network</div>
                <div className="text-lg font-bold mt-0.5">{state.hospitals[0]?.name}</div>
                <div className="text-xs text-[#D6F5E8] mt-0.5">
                  {state.hospitals.length} Hospitals ·{' '}
                  {state.hospitals.reduce((s, h) => s + h.branches.length, 0)} Branches ·{' '}
                  {state.doctors.length} Specialists
                </div>
              </div>
            </div>
          </section>

          {/* THREE DISTINCT LOGIN ENTRY CARDS */}
          <section id="portals" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-[#10211B]">
                  Select Your Authorized Portal
                </h2>
                <p className="text-sm text-[#546860] mt-0.5">
                  Administrators, doctors, and patients authenticate through separate portals with strict role boundaries.
                </p>
              </div>
              <span className="text-xs text-[#647870]">
                Prototype uses simulated demo authentication (not production SSO)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* 1. Hospital Administrator Login Card */}
              <article className="bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-2xl p-6 flex flex-col justify-between transition-colors">
                <div>
                  <div className="w-11 h-11 rounded-xl bg-[#ECF6F2] text-[#0F7655] flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-medium text-[#546860] mt-4">
                    Command Center · Multi-Branch Operations
                  </div>
                  <h3 className="text-lg font-bold text-[#10211B] mt-1">
                    Hospital Administrator Login
                  </h3>
                  <p className="text-sm text-[#546860] mt-2 leading-relaxed">
                    Manage branches, doctor invitations, staff, appointment check-ins, walk-in queues, beds, admissions, surgery theatres, lab, pharmacy, and analytics.
                  </p>
                </div>

                <div className="mt-6 pt-4 border-t border-[#ECF2EE] space-y-3">
                  <div className="text-xs text-[#647870]">
                    Invitation-only administrative access · Demo account ready
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminError('');
                      setAdminForgotSent(false);
                      setView('admin-login');
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors"
                  >
                    Enter Administrator Login
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </article>

              {/* 2. Doctor Login Card */}
              <article className="bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-2xl p-6 flex flex-col justify-between transition-colors">
                <div>
                  <div className="w-11 h-11 rounded-xl bg-[#ECF6F2] text-[#0F7655] flex items-center justify-center">
                    <Stethoscope className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-medium text-[#546860] mt-4">
                    Clinician Workspace · Independent Queues
                  </div>
                  <h3 className="text-lg font-bold text-[#10211B] mt-1">
                    Doctor Login
                  </h3>
                  <p className="text-sm text-[#546860] mt-2 leading-relaxed">
                    Control your outpatient queue, call and complete consultations, manage schedule and breaks, report delays, and activate hospital invitations.
                  </p>
                </div>

                <div className="mt-6 pt-4 border-t border-[#ECF2EE] space-y-3">
                  <div className="text-xs text-[#647870]">
                    Email or registered phone · Supports hospital invitation activation
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDocError('');
                      setDocInfo('');
                      setDocTab('signin');
                      setView('doctor-login');
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg transition-colors"
                  >
                    Enter Doctor Login
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </article>

              {/* 3. Patient Login Card */}
              <article className="bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-2xl p-6 flex flex-col justify-between transition-colors">
                <div>
                  <div className="w-11 h-11 rounded-xl bg-[#ECF6F2] text-[#0F7655] flex items-center justify-center">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-medium text-[#546860] mt-4">
                    Patient Companion · Live Queue Tracking
                  </div>
                  <h3 className="text-lg font-bold text-[#10211B] mt-1">
                    Patient Login
                  </h3>
                  <p className="text-sm text-[#546860] mt-2 leading-relaxed">
                    Search hospitals and doctors, book time slots, track real-time queue position and wait times, receive turn alerts, navigate indoor floors, and view lab and pharmacy updates.
                  </p>
                </div>

                <div className="mt-6 pt-4 border-t border-[#ECF2EE] space-y-3">
                  <div className="text-xs text-[#647870]">
                    Simulated OTP sign-in, new registration, or instant demo login
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPatError('');
                      setPatInfo('');
                      setPatOtpSent(null);
                      setPatTab('otp');
                      setView('patient-login');
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#10211B] bg-white border border-[#CBD8D1] hover:border-[#0F7655] hover:text-[#0F7655] rounded-lg transition-colors"
                  >
                    Enter Patient Login
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </article>
            </div>
          </section>

          {/* Key Platform Capabilities Strip */}
          <section
            id="capabilities"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2EAE6] rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-[#E8EFEA] overflow-hidden"
          >
            {[
              {
                icon: CalendarCheck,
                title: 'Booking & Reception Check-in',
                text: 'Online slot booking and receptionist walk-in registration automatically activate doctor-specific queues.',
              },
              {
                icon: Activity,
                title: 'Intelligent Live Queues',
                text: 'Independent doctor sessions with transparent wait estimates, delay broadcasts, and priority rules.',
              },
              {
                icon: MapPin,
                title: 'MediFlow Navigate',
                text: 'Interactive floor-wise hospital maps, accessible elevator routes, and department wayfinding.',
              },
              {
                icon: Building2,
                title: 'End-to-End Hospital Ops',
                text: 'Beds, admissions, surgery theatres, lab reports, pharmacy orders, and discoverable packages.',
              },
            ].map((c) => {
              const Icon = c.icon;
              return (
                <div key={c.title} className="p-5">
                  <Icon className="w-5 h-5 text-[#0F7655]" />
                  <h3 className="text-sm font-semibold text-[#10211B] mt-3">{c.title}</h3>
                  <p className="text-xs text-[#546860] mt-1 leading-relaxed">{c.text}</p>
                </div>
              );
            })}
          </section>
        </main>

        <footer id="network" className="border-t border-[#E2EAE6] bg-white">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#647870]">
            <span>MediFlow AI · Commercial Healthcare SaaS Prototype (Fictional Hospital Data)</span>
            <span>Simulated authentication & notifications for product demonstration</span>
          </div>
        </footer>
      </div>
    );
  }

  // === SEPARATE ADMIN LOGIN PAGE ===
  if (view === 'admin-login') {
    return (
      <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => setView('landing')}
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
                  <h1 className="text-xl font-bold text-[#10211B]">Hospital Administrator Login</h1>
                </div>
              </div>
              <p className="text-xs text-[#546860] mt-2 leading-relaxed">
                Restricted to authorized hospital administrators. Public self-registration is disabled; new admin accounts require hospital network invitation.
              </p>
            </div>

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

  // === SEPARATE DOCTOR LOGIN PAGE ===
  if (view === 'doctor-login') {
    return (
      <div className="min-h-screen bg-[#F6F9F7] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4">
          <button
            type="button"
            onClick={() => setView('landing')}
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
          onClick={() => setView('landing')}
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
