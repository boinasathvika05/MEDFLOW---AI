import React, { useState } from 'react';
import { WaitlessMark } from '../common/WaitlessLogo';
import { motion, AnimatePresence } from 'motion/react';
import { AuroraBackground } from '../ui/AuroraBackground';
import {
  Activity,
  ArrowRight,
  Bell,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  Layers,
  Lock,
  MapPin,
  Menu,
  Network,
  Package,
  Pill,
  Play,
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
import { isOwnerHidden } from '../../lib/ownerEntry';
import { useOwnerKnock } from '../../lib/useOwnerKnock';
import { useMediFlow } from '../../context/MediFlowContext';
import { PRIMARY_DEMO_ACCOUNTS_BY_ROLE } from '../../data/demoAccounts';
import { useDemoAccountLogin } from '../demo/DemoWorkflowBar';
import { UserRole } from '../../types/mediflow';
import { t } from '../../i18n';
import { TrustStrip, PlatformHighlights, SecurityBand } from './LandingExtras';

export type PortalTarget =
  | 'super-admin-login'
  | 'admin-login'
  | 'receptionist-login'
  | 'doctor-login'
  | 'pharmacist-login'
  | 'patient-login'
  | 'hospital-register';

interface LandingPageProps {
  onSelectPortal: (portal: PortalTarget) => void;
}

const CAPABILITIES = [
  {
    icon: CalendarCheck,
    title: t("Smart Appointment Management"),
    description: t("Schedule slots, prevent booking conflicts and check patients in seamlessly at reception."),
  },
  {
    icon: Clock,
    title: t("Live Dynamic Doctor Queues"),
    description: t("Operate independent department doctor queues with live anonymized token progression and dynamic wait estimates."),
  },
  {
    icon: Bell,
    title: t("Real-Time Patient Notifications"),
    description: t("Notify patients automatically as their turn approaches, when called, or when clinic timings change."),
  },
  {
    icon: MapPin,
    title: t("Indoor and Outdoor Navigation"),
    description: t("Guide patients and visitors directly to departments, labs, pharmacies and hospital exits."),
  },
  {
    icon: Package,
    title: t("Hospital Services & Campaigns"),
    description: t("Organize preventive checkups, diagnostic bundles and hospital-scoped care announcements cleanly."),
  },
  {
    icon: Activity,
    title: t("Multi-Hospital SaaS Governance"),
    description: t("Onboard verified hospitals, assign Hospital Admins, isolate branches and maintain complete audit trails."),
  },
];

const JOURNEY_STEPS = [
  {
    step: '01',
    title: t("Book Appointment"),
    caption: t("Choose an approved hospital, specialist and open time slot."),
  },
  {
    step: '02',
    title: t("Check In"),
    caption: t("Reception confirms arrival and activates the live queue token."),
  },
  {
    step: '03',
    title: t("Track Live Queue"),
    caption: t("Follow live position, anonymized waiting sequence and turn alerts."),
  },
  {
    step: '04',
    title: t("Meet Doctor"),
    caption: t("Enter the consultation room right when explicitly called."),
  },
];

const HEALTHCARE_ENVIRONMENTS = [
  {
    icon: Building2,
    title: t("Hospitals"),
    summary: 'Unify outpatient clinics, reception desks, inpatient beds, diagnostics and pharmacy.',
    scope: 'Multi-department coordination',
  },
  {
    icon: Layers,
    title: t("Specialty Clinics"),
    summary: 'Streamline daily appointments, walk-in queues and clinician schedules without delays.',
    scope: 'Outpatient flow optimization',
  },
  {
    icon: Network,
    title: t("Multi-Branch Networks"),
    summary: 'Standardize queue policies, doctor directories and real-time visibility across campuses.',
    scope: 'Enterprise branch visibility',
  },
];

export const LandingPage: React.FC<LandingPageProps> = ({ onSelectPortal }) => {
  const { isDemoMode, openDemoDashboard, enterDemoPortal } = useMediFlow();
  const [portalModalOpen, setPortalModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const openPortal = (portal: PortalTarget) => {
    setPortalModalOpen(false);
    setMobileMenuOpen(false);
    onSelectPortal(portal);
  };

  // The platform-owner entrance is never advertised in production or when the owner is hidden.
  // The owner reaches it by typing the secret phrase (see useOwnerKnock) or via the secret URL.
  const showOwnerLinks = !(isOwnerHidden() || import.meta.env.PROD);
  useOwnerKnock(() => onSelectPortal('super-admin-login'));

  const launchDemoRole = (role: UserRole) => {
    setPortalModalOpen(false);
    setMobileMenuOpen(false);
    const keyMap = {
      'super-admin': 'super-admin',
      admin: 'hospital-admin',
      receptionist: 'receptionist',
      doctor: 'doctor',
      pharmacist: 'pharmacist',
      patient: 'patient',
    } as const;
    void enterDemoPortal(keyMap[role]);
  };

  return (
    <div data-wt-landing className="min-h-screen mf-canvas text-[#0F172A] flex flex-col">
      {/* 1. NAVIGATION */}
      <header className="sticky top-0 z-40 mf-glass-light border-x-0 border-t-0">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            <span className="w-8 h-8 rounded-xl mf-btn-primary text-white flex items-center justify-center">
              <WaitlessMark className="w-4 h-4" />
            </span>
            {t("Waitless Turn")}
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#product"
              className="hover:text-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              {t("Product")}
            </a>
            <a
              href="#solutions"
              className="hover:text-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              {t("Solutions")}
            </a>
            <a
              href="#features"
              className="hover:text-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              {t("Features")}
            </a>
            <button
              type="button"
              onClick={() => openPortal('hospital-register')}
              className="hover:text-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              {t("Hospital Onboarding")}
            </button>
          </nav>

          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void openDemoDashboard()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-amber-900 bg-amber-100/85 hover:bg-amber-200/85 border border-amber-300/80 rounded-xl whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {t("Explore Live Demo")}
            </button>
            <button
              type="button"
              onClick={() => openPortal('hospital-register')}
              className="px-3.5 py-2 text-sm font-semibold mf-btn-chase rounded-xl whitespace-nowrap shrink-0"
            >
              {t("Register Hospital")}
            </button>
            <button
              type="button"
              onClick={() => setPortalModalOpen(true)}
              className="px-4 py-2 text-sm font-semibold text-white mf-btn-primary rounded-xl whitespace-nowrap shrink-0"
            >
              {t("Portal Login")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={t("Toggle navigation menu")}
            className="md:hidden p-2 rounded-xl text-[#0F172A] hover:bg-sky-100/70"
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
              className="md:hidden mf-glass-modal border-x-0 px-5 py-4 space-y-3"
            >
              <div className="flex flex-col space-y-2.5 text-sm font-medium text-slate-600">
                <a href="#product" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#0F172A]">
                  {t("Product")}
                </a>
                <a href="#solutions" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#0F172A]">
                  {t("Solutions")}
                </a>
                <a href="#features" onClick={() => setMobileMenuOpen(false)} className="py-1 text-[#0F172A]">
                  {t("Features")}
                </a>
              </div>
              <div className="pt-3 border-t border-slate-200 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => openPortal('hospital-register')}
                  className="flex-1 py-2.5 text-sm font-semibold mf-btn-ghost-dark rounded-xl"
                >
                  {t("Register Hospital")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setPortalModalOpen(true);
                  }}
                  className="flex-1 py-2.5 text-sm font-semibold text-white mf-btn-primary rounded-xl"
                >
                  {t("Portal Login")}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main id="top" className="flex-1">
        {/* 2. HERO */}
        <section className="relative overflow-hidden mf-aurora">
          <AuroraBackground />
          <div className="relative z-10 max-w-[1200px] mx-auto px-5 sm:px-8 py-16 sm:py-24 lg:py-28">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-5 space-y-6"
              >
                <p className="inline-flex items-center gap-2 px-3 py-1 rounded-full mf-glass text-xs font-semibold text-[#1D6FE0]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#2584F0]" />
                  {t("Multi-Hospital SaaS Healthcare Platform")}
                </p>

                <h1 className="text-4xl sm:text-5xl lg:text-[54px] font-display font-bold tracking-tight text-[#0F172A] leading-[1.08]">
                  {t("A Smarter Way to")}{' '} <span className="mf-text-gradient">{t("Run Hospitals.")}</span>
                </h1>

                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-md">
                  {t("Connect hospital operations, automate live doctor queues and deliver transparent patient journeys across every department and branch.")}
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void openDemoDashboard()}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold mf-btn-ghost-dark rounded-xl whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-amber-500 text-amber-500" />
                    {t("Explore Live Demo")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPortalModalOpen(true)}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white mf-btn-primary rounded-xl whitespace-nowrap"
                  >
                    {t("Access Your Portal")}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openPortal('hospital-register')}
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold mf-btn-ghost-dark rounded-xl whitespace-nowrap"
                  >
                    <Building2 className="w-4 h-4" />
                    {t("Register Your Hospital")}
                  </button>
                </div>

                {/* Quiet Direct Role Access */}
                <div className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span>{t("Direct sign-in:")}</span>
                  <button
                    type="button"
                    onClick={() => openPortal('admin-login')}
                    className="font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                  >
                    {t("Hospital Admin")}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('receptionist-login')}
                    className="font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                  >
                    {t("Receptionist")}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('doctor-login')}
                    className="font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                  >
                    {t("Doctor")}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('pharmacist-login')}
                    className="font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                  >
                    {t("Pharmacist")}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => openPortal('patient-login')}
                    className="font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                  >
                    {t("Patient")}
                  </button>
                </div>

                <div className="mt-2 p-4 rounded-2xl mf-glass space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-display font-bold text-[#0F172A] flex items-center gap-1.5">
                        <Play className="w-3.5 h-3.5 text-[#1D6FE0] fill-[#1D6FE0]" />
                        {t("WaitLessTurn Live Demo · Sunrise Multispeciality Hospital")}
                      </p>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {t("One-click portal access across all 6 accounts & 9 live workflows")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openDemoDashboard()}
                      className="px-3 py-1.5 text-[11px] font-semibold text-white mf-btn-primary rounded-lg whitespace-nowrap shrink-0"
                    >
                      {t("Demo Dashboard →")}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {(
                      [
                        { role: 'super-admin' as UserRole, label: t("Super Admin"), actor: 'Demo Platform Owner' },
                        { role: 'admin' as UserRole, label: t("Hospital Admin"), actor: 'Dr. Arjun Rao' },
                        { role: 'receptionist' as UserRole, label: t("Receptionist"), actor: 'Priya Sharma' },
                        { role: 'doctor' as UserRole, label: t("Doctor"), actor: 'Dr. Ananya Reddy' },
                        { role: 'pharmacist' as UserRole, label: t("Pharmacist"), actor: 'Rahul Verma' },
                        { role: 'patient' as UserRole, label: t("Patient"), actor: 'Kiran Kumar' },
                      ] as const
                    )
                      .filter((item) => showOwnerLinks || item.role !== 'super-admin')
                      .map((item) => (
                      <button
                        key={item.role}
                        type="button"
                        onClick={() => launchDemoRole(item.role)}
                        className="px-2.5 py-2 text-left rounded-lg border border-sky-200/80 bg-white/70 hover:border-[#2563EB] hover:bg-white transition-colors"
                      >
                        <div className="text-[11px] font-bold text-[#0F172A] truncate">
                          {item.label}
                        </div>
                        <div className="text-[10px] text-slate-600 truncate">
                          {item.actor}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.42, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-7"
              >
                <motion.div animate={{ y: [0, -8, 0] }} transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }} className="rounded-2xl shadow-[0_28px_64px_-24px_rgba(29,111,224,0.32)] ring-1 ring-white/80">
                  <HeroDashboardPreview />
                </motion.div>
              </motion.div>
            </div>
          </div>
        </section>

        <TrustStrip />

        {/* 3. PRODUCT EXPERIENCE */}
        <section id="product" className="py-20 sm:py-24 bg-white border-y border-slate-200/70">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-sm font-semibold text-[#2563EB]">{t("Role-Separated Workspaces")}</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#0F172A]">
                {t("Six dedicated healthcare portals, synchronized in real time.")}
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-7">
              <article className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between gap-6 mf-lift">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-[#0F172A]">
                      {t("Hospital Admin Command")}
                    </h3>
                    <ShieldCheck className="w-5 h-5 text-[#2563EB] shrink-0" />
                  </div>
                  <p className="text-sm text-slate-600">
                    {t("Oversee queues, check-ins, beds, diagnostics, campaigns and branch operations from one hub.")}
                  </p>
                  <AdminPreviewCard />
                </div>

                <button
                  type="button"
                  onClick={() => openPortal('admin-login')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                >
                  {t("Open Hospital Admin Login")}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </article>

              <article className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between gap-6 mf-lift">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-[#0F172A]">
                      {t("Doctor Workspace")}
                    </h3>
                    <Stethoscope className="w-5 h-5 text-[#2563EB] shrink-0" />
                  </div>
                  <p className="text-sm text-slate-600">
                    {t("Manage independent queues, advance consultations and adjust session timing effortlessly.")}
                  </p>
                  <DoctorPreviewCard />
                </div>

                <button
                  type="button"
                  onClick={() => openPortal('doctor-login')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                >
                  {t("Open Doctor Login")}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </article>

              <article className="bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 flex flex-col justify-between gap-6 mf-lift">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-[#0F172A]">
                      {t("Patient Companion")}
                    </h3>
                    <UserCheck className="w-5 h-5 text-[#2563EB] shrink-0" />
                  </div>
                  <p className="text-sm text-slate-600">
                    {t("Book appointments, track live anonymized token queues and navigate every hospital floor.")}
                  </p>
                  <PatientPreviewCard />
                </div>

                <button
                  type="button"
                  onClick={() => openPortal('patient-login')}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors"
                >
                  {t("Open Patient Login")}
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
              <p className="text-sm font-semibold text-[#2563EB]">{t("Core Capabilities")}</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#0F172A]">
                {t("Purpose-built modules for connected care delivery.")}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.title}
                    className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-xs hover:border-[#2563EB]/50 transition-colors space-y-4"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-base font-display font-bold text-[#0F172A]">
                        {cap.title}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed">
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
              <p className="text-sm font-semibold text-[#2563EB]">{t("How It Works")}</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#0F172A]">
                {t("A clear patient flow from booking to consultation.")}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 relative">
              {JOURNEY_STEPS.map((item, idx) => (
                <div
                  key={item.step}
                  className="relative bg-[#F8FAFC] border border-slate-200/80 rounded-2xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-[#2563EB] tabular-nums">
                      {item.step}
                    </span>
                    {idx < JOURNEY_STEPS.length - 1 ? (
                      <ArrowRight className="w-4 h-4 text-slate-300 hidden lg:block" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-display font-bold text-[#0F172A]">
                      {item.title}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{item.caption}</p>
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
              <p className="text-sm font-semibold text-[#2563EB]">{t("Solutions")}</p>
              <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#0F172A]">
                {t("Built for Modern Healthcare Organizations.")}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {HEALTHCARE_ENVIRONMENTS.map((env) => {
                const Icon = env.icon;
                return (
                  <div
                    key={env.title}
                    className="bg-white rounded-2xl border border-slate-200/80 p-7 flex flex-col justify-between gap-6 shadow-xs"
                  >
                    <div className="space-y-4">
                      <div className="w-11 h-11 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                        <Icon className="w-5 h-5" />
                      </div>
                      <h3 className="text-xl font-display font-bold text-[#0F172A]">
                        {env.title}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed">{env.summary}</p>
                    </div>
                    <div className="pt-4 border-t border-slate-100 text-xs font-semibold text-[#2563EB]">
                      {env.scope}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 7. FINAL CTA */}
        <PlatformHighlights />
        <SecurityBand />

        <section className="pb-20 sm:pb-24 px-5 sm:px-8 bg-[#F8FAFC]">
          <div className="max-w-[1200px] mx-auto">
            <div className="relative overflow-hidden rounded-3xl mf-glass-banner px-8 py-14 sm:px-14 sm:py-20 text-center">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -right-24 w-80 h-80 rounded-full bg-[#3B9EFF]/20 blur-3xl"
              />
              <div className="relative z-10 max-w-2xl mx-auto space-y-6">
                <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-[#0F172A]">
                  {t("Make Every Hospital Visit More Connected.")}
                </h2>
                <p className="text-sm sm:text-base text-slate-600">
                  {t("Onboard your hospital network with verified governance or sign in directly to your dedicated role portal.")}
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setPortalModalOpen(true)}
                    className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold text-white mf-btn-primary rounded-xl transition-colors"
                  >
                    {t("Choose Portal")}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openPortal('hospital-register')}
                    className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold mf-btn-ghost-dark rounded-xl transition-colors"
                  >
                    <Building2 className="w-4 h-4" />
                    {t("Register Your Hospital")}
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
            <div className="flex items-center gap-2 text-base font-display font-bold text-[#0F172A]">
              <span className="w-7 h-7 rounded-lg bg-[#2563EB] text-white flex items-center justify-center">
                <WaitlessMark className="w-3.5 h-3.5" />
              </span>
              {t("Waitless Turn")}
            </div>
            <p className="text-xs text-slate-500">
              {t("Multi-hospital queue management, outpatient coordination, pharmacy operations and campus navigation platform.")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500">
            <button
              type="button"
              onClick={() => openPortal('hospital-register')}
              className="text-[#2563EB] font-semibold hover:underline"
            >
              {t("Register Hospital")}
            </button>
            <button
              type="button"
              onClick={() => openPortal('admin-login')}
              className="hover:text-[#0F172A] transition-colors"
            >
              {t("Hospital Admin")}
            </button>
            <button
              type="button"
              onClick={() => openPortal('receptionist-login')}
              className="hover:text-[#0F172A] transition-colors"
            >
              {t("Receptionist")}
            </button>
            <button
              type="button"
              onClick={() => openPortal('doctor-login')}
              className="hover:text-[#0F172A] transition-colors"
            >
              {t("Doctor")}
            </button>
            <button
              type="button"
              onClick={() => openPortal('pharmacist-login')}
              className="hover:text-[#0F172A] transition-colors"
            >
              {t("Pharmacist")}
            </button>
            <button
              type="button"
              onClick={() => openPortal('patient-login')}
              className="hover:text-[#0F172A] transition-colors"
            >
              {t("Patient")}
            </button>
            {showOwnerLinks && (
              <button
                type="button"
                onClick={() => openPortal('super-admin-login')}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-[#0F172A] transition-colors"
              >
                <Lock className="w-3 h-3" />
                {t("Platform Owner")}
              </button>
            )}
          </div>
        </div>
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 pb-6 text-xs text-slate-500 flex gap-4">
          <a href="/privacy.html" className="hover:text-[#2563EB]">{t("Privacy Policy")}</a>
          <a href="/terms.html" className="hover:text-[#2563EB]">{t("Terms of Service")}</a>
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
            className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="portal-modal-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-lg mf-glass-modal rounded-2xl overflow-hidden"
            >
              <div className="px-6 py-5 border-b border-slate-100 flex items-start justify-between gap-4">
                <div>
                  <h2
                    id="portal-modal-title"
                    className="text-lg font-display font-bold text-[#0F172A]"
                  >
                    {t("Choose Your Waitless Turn Portal")}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t("Each role uses its own isolated sign-in screen and strict workspace scope.")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPortalModalOpen(false)}
                  aria-label={t("Close portal selector")}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F172A] hover:bg-slate-100 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-2.5 max-h-[75vh] overflow-y-auto">
                {[
                  {
                    target: 'admin-login' as PortalTarget,
                    role: 'admin' as UserRole,
                    icon: ShieldCheck,
                    title: t("Hospital Administrator Login"),
                    subtitle: t("Hospital command center, branches, queues, staff & campaigns"),
                  },
                  {
                    target: 'receptionist-login' as PortalTarget,
                    role: 'receptionist' as UserRole,
                    icon: ClipboardList,
                    title: t("Receptionist Portal Login"),
                    subtitle: t("Front desk registration, appointments, walk-ins & check-in"),
                  },
                  {
                    target: 'doctor-login' as PortalTarget,
                    role: 'doctor' as UserRole,
                    icon: Stethoscope,
                    title: t("Doctor Portal Login"),
                    subtitle: t("Clinician workspace, live queue & schedule control"),
                  },
                  {
                    target: 'pharmacist-login' as PortalTarget,
                    role: 'pharmacist' as UserRole,
                    icon: Pill,
                    title: t("Pharmacist Portal Login"),
                    subtitle: t("Branch-isolated prescriptions, orders, inventory & billing"),
                  },
                  {
                    target: 'patient-login' as PortalTarget,
                    role: 'patient' as UserRole,
                    icon: UserCheck,
                    title: t("Patient Portal Login"),
                    subtitle: t("Appointments, live queue tracking, pharmacy & navigation"),
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.target}
                      className="w-full p-3.5 rounded-xl border border-slate-200 hover:border-[#2563EB] hover:bg-[#EFF6FF]/40 transition-colors flex items-center justify-between gap-3 group"
                    >
                      <button
                        type="button"
                        onClick={() => openPortal(item.target)}
                        className="flex-1 text-left flex items-center gap-3.5 min-w-0"
                      >
                        <span className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                          <Icon className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-display font-bold text-[#0F172A] truncate">
                            {item.title}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">{item.subtitle}</div>
                        </div>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        {isDemoMode && (
                          <button
                            type="button"
                            onClick={() => launchDemoRole(item.role)}
                            className="px-2.5 py-1.5 text-[11px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap"
                          >
                            {t("1-Click Demo")}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openPortal(item.target)}
                          aria-label={`Open ${item.title}`}
                          className="p-1 text-slate-400 group-hover:text-[#2563EB] transition-colors"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                <div className="pt-3 mt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => openPortal('hospital-register')}
                    className="p-3 rounded-xl border border-blue-200 bg-[#EFF6FF]/70 hover:bg-[#DBEAFE] text-left transition-colors"
                  >
                    <p className="text-xs font-display font-bold text-[#1D4ED8] flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5" />
                      {t("Register a Hospital")}
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {t("Submit verification documents for onboarding")}
                    </p>
                  </button>
                  {showOwnerLinks && (
                  <div className="p-3 rounded-xl mf-glass-banner text-left flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openPortal('super-admin-login')}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-xs font-display font-bold text-[#0F172A] flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#1D6FE0] shrink-0" />
                        {t("Platform Super Admin")}
                      </p>
                      <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                        {t("Application owner governance")}
                      </p>
                    </button>
                    {isDemoMode && (
                      <button
                        type="button"
                        onClick={() => launchDemoRole('super-admin')}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-white mf-btn-primary rounded-lg transition-colors shrink-0"
                      >
                        {t("Demo")}
                      </button>
                    )}
                  </div>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
