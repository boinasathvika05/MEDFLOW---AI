import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Bell,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  HeartPulse,
  Layers,
  MapPin,
  Menu,
  Network,
  Package,
  Pill,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AdminPreviewCard,
  DoctorPreviewCard,
  HeroDashboardPreview,
  PatientPreviewCard,
} from './LandingPreviews';

export type PortalTarget =
  | 'admin-login'
  | 'receptionist-login'
  | 'doctor-login'
  | 'pharmacist-login'
  | 'patient-login';

interface LandingPageProps {
  onSelectPortal: (portal: PortalTarget) => void;
}

const CAPABILITIES = [
  {
    icon: CalendarCheck,
    title: 'Smart Appointment Management',
    description: 'Schedule slots, prevent booking conflicts and check patients in seamlessly at reception.',
  },
  {
    icon: Clock,
    title: 'Live Doctor Queues',
    description: 'Operate independent doctor queues with automatic progression and dynamic wait estimates.',
  },
  {
    icon: Bell,
    title: 'Real-Time Patient Notifications',
    description: 'Notify patients automatically as their consultation approaches or clinic timings change.',
  },
  {
    icon: MapPin,
    title: 'Indoor and Outdoor Navigation',
    description: 'Guide patients and visitors directly to departments, labs, pharmacies and hospital exits.',
  },
  {
    icon: Package,
    title: 'Hospital Services and Packages',
    description: 'Organize preventive checkups, diagnostic bundles and specialty care packages in one catalog.',
  },
  {
    icon: Activity,
    title: 'Intelligent Hospital Operations',
    description: 'Coordinate outpatient clinics, beds, admissions, surgery theatres, labs and pharmacy together.',
  },
];

const JOURNEY_STEPS = [
  {
    step: '01',
    title: 'Book Appointment',
    caption: 'Choose a hospital, specialist and open time slot.',
  },
  {
    step: '02',
    title: 'Check In',
    caption: 'Reception confirms arrival and activates the queue token.',
  },
  {
    step: '03',
    title: 'Track Queue',
    caption: 'Follow live position, wait estimates and turn alerts.',
  },
  {
    step: '04',
    title: 'Meet Doctor',
    caption: 'Enter the consultation room right when called.',
  },
];

const HEALTHCARE_ENVIRONMENTS = [
  {
    icon: Building2,
    title: 'Hospitals',
    summary: 'Unify outpatient clinics, reception desks, inpatient beds, diagnostics and pharmacy.',
    scope: 'Multi-department coordination',
  },
  {
    icon: Layers,
    title: 'Clinics',
    summary: 'Streamline daily appointments, walk-in queues and clinician schedules without delays.',
    scope: 'Outpatient flow optimization',
  },
  {
    icon: Network,
    title: 'Multi-Branch Healthcare Networks',
    summary: 'Standardize queue policies, doctor directories and real-time visibility across campuses.',
    scope: 'Enterprise branch visibility',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onSelectPortal }) => {
  const [portalModalOpen, setPortalModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const openPortal = (portal: PortalTarget) => {
    setPortalModalOpen(false);
    setMobileMenuOpen(false);
    onSelectPortal(portal);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#102A43] flex flex-col">
      {/* 1. NAVIGATION */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-[#102A43] whitespace-nowrap shrink-0"
          >
            <span className="w-8 h-8 rounded-lg bg-[#0D9488] text-white flex items-center justify-center">
              <HeartPulse className="w-4 h-4" />
            </span>
            MediFlow AI
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#64748B]">
            <a
              href="#product"
              className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0"
            >
              Product
            </a>
            <a
              href="#solutions"
              className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0"
            >
              Solutions
            </a>
            <a
              href="#features"
              className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#about"
              className="hover:text-[#102A43] transition-colors whitespace-nowrap shrink-0"
            >
              About
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => setPortalModalOpen(true)}
              className="text-sm font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors whitespace-nowrap shrink-0"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => setPortalModalOpen(true)}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Get Started
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            className="md:hidden p-2 rounded-lg text-[#102A43] hover:bg-slate-100 transition-colors"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              className="md:hidden bg-white border-b border-slate-200 px-5 py-4 space-y-3"
            >
              <div className="flex flex-col space-y-2.5 text-sm font-medium text-[#64748B]">
                <a href="#product" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#102A43]">
                  Product
                </a>
                <a href="#solutions" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#102A43]">
                  Solutions
                </a>
                <a href="#features" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#102A43]">
                  Features
                </a>
                <a href="#about" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#102A43]">
                  About
                </a>
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setPortalModalOpen(true);
                  }}
                  className="flex-1 py-2.5 text-sm font-semibold text-[#102A43] border border-slate-200 rounded-lg"
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setPortalModalOpen(true);
                  }}
                  className="flex-1 py-2.5 text-sm font-semibold text-white bg-[#0D9488] rounded-lg"
                >
                  Get Started
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main id="top" className="flex-1">
        {/* 2. HERO */}
        <section className="relative overflow-hidden bg-gradient-to-b from-[#CCFBF1]/35 via-[#F8FAFC] to-[#F8FAFC]">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-16 sm:py-24 lg:py-28">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-5 space-y-6"
              >
                <p className="text-sm font-semibold text-[#0D9488]">
                  Connected Healthcare Operations
                </p>

                <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-display font-bold tracking-tight text-[#102A43] leading-[1.08]">
                  A Smarter Way to Run Hospitals.
                </h1>

                <p className="text-base sm:text-lg text-[#64748B] leading-relaxed max-w-md">
                  Connect hospital operations, simplify patient journeys and bring real-time visibility to every department.
                </p>

                <div className="flex flex-wrap items-center gap-3.5 pt-1">
                  <a
                    href="#product"
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl transition-colors whitespace-nowrap"
                  >
                    Explore MediFlow
                    <ArrowRight className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setPortalModalOpen(true)}
                    className="inline-flex items-center justify-center px-6 py-3 text-sm font-semibold text-[#102A43] bg-white border border-slate-200 hover:border-[#102A43] rounded-xl transition-colors whitespace-nowrap"
                  >
                    Hospital Login
                  </button>
                </div>

                {/* Quiet Direct Role Access */}
                <div className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B]">
                  <span>Direct portal access:</span>
                  <button
                    type="button"
                    onClick={() => openPortal('admin-login')}
                    className="font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                  >
                    Admin
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('receptionist-login')}
                    className="font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                  >
                    Receptionist
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('doctor-login')}
                    className="font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                  >
                    Doctor
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('pharmacist-login')}
                    className="font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                  >
                    Pharmacist
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('patient-login')}
                    className="font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                  >
                    Patient
                  </button>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.42, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-7"
              >
                <HeroDashboardPreview />
              </motion.div>
            </div>
          </div>
        </section>

        {/* 3. PRODUCT EXPERIENCE */}
        <section id="product" className="py-20 sm:py-24 bg-white border-y border-slate-200/70">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-sm font-semibold text-[#0D9488]">Product Experience</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#102A43]">
                Five dedicated workspaces, synchronized in real time.
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-7">
              {/* Admin Command Center */}
              <article className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between gap-6 hover:border-[#0D9488]/60 transition-colors">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-[#102A43]">
                      Admin Command Center
                    </h3>
                    <ShieldCheck className="w-5 h-5 text-[#0D9488] shrink-0" />
                  </div>
                  <p className="text-sm text-[#64748B]">
                    Oversee queues, check-ins, beds, diagnostics and branch operations from one hub.
                  </p>
                  <AdminPreviewCard />
                </div>

                <button
                  type="button"
                  onClick={() => openPortal('admin-login')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                >
                  Open Admin Login
                  <ArrowRight className="w-4 h-4" />
                </button>
              </article>

              {/* Doctor Workspace */}
              <article className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between gap-6 hover:border-[#0D9488]/60 transition-colors">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-[#102A43]">
                      Doctor Workspace
                    </h3>
                    <Stethoscope className="w-5 h-5 text-[#0D9488] shrink-0" />
                  </div>
                  <p className="text-sm text-[#64748B]">
                    Manage independent queues, advance consultations and adjust session timing effortlessly.
                  </p>
                  <DoctorPreviewCard />
                </div>

                <button
                  type="button"
                  onClick={() => openPortal('doctor-login')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                >
                  Open Doctor Login
                  <ArrowRight className="w-4 h-4" />
                </button>
              </article>

              {/* Patient Companion */}
              <article className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between gap-6 hover:border-[#0D9488]/60 transition-colors">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-[#102A43]">
                      Patient Companion
                    </h3>
                    <UserCheck className="w-5 h-5 text-[#0D9488] shrink-0" />
                  </div>
                  <p className="text-sm text-[#64748B]">
                    Book appointments, track live token progress and navigate every hospital floor.
                  </p>
                  <PatientPreviewCard />
                </div>

                <button
                  type="button"
                  onClick={() => openPortal('patient-login')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#102A43] hover:text-[#0D9488] transition-colors"
                >
                  Open Patient Login
                  <ArrowRight className="w-4 h-4" />
                </button>
              </article>
            </div>
          </div>
        </section>

        {/* 4. CORE CAPABILITIES */}
        <section id="features" className="py-20 sm:py-24 bg-[#F8FAFC]">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-sm font-semibold text-[#0D9488]">Core Capabilities</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#102A43]">
                Purpose-built modules for connected care delivery.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.title}
                    className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-[0_8px_28px_-16px_rgba(16,42,67,0.08)] hover:border-[#0D9488]/50 transition-colors space-y-4"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#CCFBF1]/70 text-[#0D9488] flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-base font-display font-bold text-[#102A43]">
                        {cap.title}
                      </h3>
                      <p className="text-sm text-[#64748B] leading-relaxed">
                        {cap.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 5. HOW IT WORKS */}
        <section className="py-20 sm:py-24 bg-white border-y border-slate-200/70">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-12">
            <div className="max-w-xl space-y-3">
              <p className="text-sm font-semibold text-[#0D9488]">How It Works</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#102A43]">
                A clear patient flow from booking to consultation.
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 relative">
              {JOURNEY_STEPS.map((item, idx) => (
                <div
                  key={item.step}
                  className="relative bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-[#0D9488] tabular-nums">
                      {item.step}
                    </span>
                    {idx < JOURNEY_STEPS.length - 1 ? (
                      <ArrowRight className="w-4 h-4 text-slate-300 hidden lg:block" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-[#0D9488]" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-display font-bold text-[#102A43]">
                      {item.title}
                    </h3>
                    <p className="text-sm text-[#64748B] leading-relaxed">{item.caption}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 6. BUILT FOR MODERN HEALTHCARE */}
        <section id="solutions" className="py-20 sm:py-24 bg-[#F8FAFC]">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-sm font-semibold text-[#0D9488]">Solutions</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#102A43]">
                Built for Modern Healthcare.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {HEALTHCARE_ENVIRONMENTS.map((env) => {
                const Icon = env.icon;
                return (
                  <div
                    key={env.title}
                    className="bg-white rounded-2xl border border-slate-200/80 p-7 flex flex-col justify-between gap-6 shadow-[0_8px_28px_-16px_rgba(16,42,67,0.08)]"
                  >
                    <div className="space-y-4">
                      <div className="w-11 h-11 rounded-xl bg-[#102A43] text-[#CCFBF1] flex items-center justify-center">
                        <Icon className="w-5 h-5" />
                      </div>
                      <h3 className="text-xl font-display font-bold text-[#102A43]">
                        {env.title}
                      </h3>
                      <p className="text-sm text-[#64748B] leading-relaxed">{env.summary}</p>
                    </div>
                    <div className="pt-4 border-t border-slate-100 text-xs font-medium text-[#0D9488]">
                      {env.scope}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 7. FINAL CTA */}
        <section className="pb-20 sm:pb-24 px-5 sm:px-8 bg-[#F8FAFC]">
          <div className="max-w-[1200px] mx-auto">
            <div className="relative overflow-hidden rounded-3xl bg-[#102A43] px-8 py-14 sm:px-14 sm:py-20 text-center">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#0D9488]/25 blur-3xl"
              />
              <div className="relative z-10 max-w-2xl mx-auto space-y-6">
                <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-white">
                  Make Every Hospital Visit More Connected.
                </h2>
                <p className="text-sm sm:text-base text-slate-300">
                  Access the Hospital Admin, Receptionist, Doctor, Pharmacist or Patient portal in seconds.
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setPortalModalOpen(true)}
                    className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-[#0D9488] hover:bg-[#14B8A6] rounded-xl transition-colors"
                  >
                    Get Started
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER / ABOUT */}
      <footer id="about" className="bg-white border-t border-slate-200/80">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-base font-display font-bold text-[#102A43]">
              <span className="w-7 h-7 rounded-lg bg-[#0D9488] text-white flex items-center justify-center">
                <HeartPulse className="w-3.5 h-3.5" />
              </span>
              MediFlow AI
            </div>
            <p className="text-xs text-[#64748B]">
              Hospital queue management, outpatient coordination and campus navigation platform.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#64748B]">
            <button
              type="button"
              onClick={() => openPortal('admin-login')}
              className="hover:text-[#102A43] transition-colors"
            >
              Admin Portal
            </button>
            <button
              type="button"
              onClick={() => openPortal('receptionist-login')}
              className="hover:text-[#102A43] transition-colors"
            >
              Receptionist Portal
            </button>
            <button
              type="button"
              onClick={() => openPortal('doctor-login')}
              className="hover:text-[#102A43] transition-colors"
            >
              Doctor Portal
            </button>
            <button
              type="button"
              onClick={() => openPortal('pharmacist-login')}
              className="hover:text-[#102A43] transition-colors"
            >
              Pharmacist Portal
            </button>
            <button
              type="button"
              onClick={() => openPortal('patient-login')}
              className="hover:text-[#102A43] transition-colors"
            >
              Patient Portal
            </button>
          </div>
        </div>
      </footer>

      {/* CLEAN ROLE-SEPARATED PORTAL ACCESS MODAL */}
      <AnimatePresence>
        {portalModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setPortalModalOpen(false);
            }}
            className="fixed inset-0 z-50 bg-[#102A43]/45 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="portal-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-5 border-b border-slate-100 flex items-start justify-between gap-4">
                <div>
                  <h2
                    id="portal-modal-title"
                    className="text-lg font-display font-bold text-[#102A43]"
                  >
                    Choose Your MediFlow AI Portal
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Select a role to proceed to its dedicated sign-in screen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPortalModalOpen(false)}
                  aria-label="Close portal selector"
                  className="p-1.5 rounded-lg text-[#64748B] hover:text-[#102A43] hover:bg-slate-100 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-2.5 max-h-[75vh] overflow-y-auto">
                {[
                  {
                    target: 'admin-login' as PortalTarget,
                    icon: ShieldCheck,
                    title: 'Hospital Administrator Login',
                    subtitle: 'Command center, branches, queues, staff & hospital settings',
                  },
                  {
                    target: 'receptionist-login' as PortalTarget,
                    icon: ClipboardList,
                    title: 'Receptionist Portal Login',
                    subtitle: 'Front desk registration, appointments, walk-ins & check-in',
                  },
                  {
                    target: 'doctor-login' as PortalTarget,
                    icon: Stethoscope,
                    title: 'Doctor Portal Login',
                    subtitle: 'Clinician workspace, live queue & schedule control',
                  },
                  {
                    target: 'pharmacist-login' as PortalTarget,
                    icon: Pill,
                    title: 'Pharmacist Portal Login',
                    subtitle: 'Branch-isolated prescriptions, orders, inventory & billing',
                  },
                  {
                    target: 'patient-login' as PortalTarget,
                    icon: UserCheck,
                    title: 'Patient Portal Login',
                    subtitle: 'Appointments, live queue tracking, pharmacy & navigation',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.target}
                      type="button"
                      onClick={() => openPortal(item.target)}
                      className="w-full text-left p-3.5 rounded-xl border border-slate-200 hover:border-[#0D9488] hover:bg-[#CCFBF1]/20 transition-colors flex items-center justify-between gap-4 group"
                    >
                      <div className="flex items-center gap-3.5">
                        <span className="w-10 h-10 rounded-xl bg-[#CCFBF1]/70 text-[#0D9488] flex items-center justify-center shrink-0">
                          <Icon className="w-5 h-5" />
                        </span>
                        <div>
                          <div className="text-sm font-display font-bold text-[#102A43]">
                            {item.title}
                          </div>
                          <div className="text-xs text-[#64748B] mt-0.5">{item.subtitle}</div>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-[#64748B] group-hover:text-[#0D9488] group-hover:translate-x-0.5 transition-all shrink-0" />
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
