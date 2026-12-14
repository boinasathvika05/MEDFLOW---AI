import React, { useCallback, useEffect, useState } from 'react';
import { WaitlessMark } from '../common/WaitlessLogo';
import { PatientAccessRequestsModule } from '../receptionist/PatientAccessRequestsModule';
import { PatientHospitalAccessGate } from '../patient/PatientHospitalAccessGate';
import {
  Activity,
  BarChart3,
  BedDouble,
  Bell,
  Bot,
  Box,
  Building2,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Compass,
  FileCheck2,
  FileText,
  FlaskConical,
  ImagePlus,
  Orbit,
  GitBranch,
  History,
  Home,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Package,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Pill,
  Receipt,
  Scissors,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Stethoscope,
  Ticket,
  Truck,
  User,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  AdminTab,
  DoctorTab,
  PatientTab,
  PharmacistTab,
  ReceptionistTab,
  SuperAdminTab,
  UserRole,
} from '../../types/mediflow';
import {
  evaluatePortalRouteAccess,
  getDefaultTabForRole,
  getPortalPath,
} from '../../services/rbacPolicy';

// Platform Super Admin View
import { SuperAdminPortal } from '../superadmin/SuperAdminPortal';

// Admin Views
import { AdminOverview } from '../admin/AdminOverview';
import { HospitalsBranchesModule, StaffManagementModule } from '../admin/HospitalsStaffModule';
import { DepartmentsModule } from '../admin/DepartmentsModule';
import { DoctorsModule } from '../admin/DoctorsModule';
import { PatientsModule } from '../admin/PatientsModule';
import { AppointmentsModule } from '../admin/AppointmentsModule';
import { WalkInsModule } from '../admin/WalkInsModule';
import { LiveQueuesModule } from '../admin/LiveQueuesModule';
import {
  AdmissionDischargeModule,
  BedManagementModule,
  SurgeryManagementModule,
} from '../admin/ClinicalOpsModules';
import { LaboratoryModule, PharmacyModule } from '../admin/LabPharmacyModules';
import { HospitalNavigationModule } from '../navigation/HospitalNavigationModule';
import { PackagesModule } from '../packages/PackagesModule';
import { PromotionsModule } from '../admin/PromotionsModule';
import { NotificationsModule } from '../admin/NotificationsModule';
import { AnalyticsModule } from '../admin/AnalyticsModule';
import { SettingsModule } from '../admin/SettingsModule';
import { MediFlowAssistant } from '../assistant/MediFlowAssistant';

// Receptionist, Doctor, Pharmacist & Patient Portals
import { ReceptionistPortal } from '../receptionist/ReceptionistPortal';
import { DoctorPortal } from '../doctor/DoctorPortal';
import { BillingModule, DiagnosticsModule, DoctorHoursReportModule } from '../careops/CareOpsModules';
import { StaffInvitesModule } from '../careops/InviteModules';
import { HospitalMediaModule } from '../careops/EngagementModules';
import {
  PharmacyDashboardPortal,
  PharmacySectionId,
} from '../pharmacy/PharmacyDashboardPortal';
import { PatientPortal } from '../patient/PatientPortal';
import { WorkspaceContextSwitcher } from '../common/WorkspaceContextSwitcher';
import { t } from '../../i18n';
import { LanguageSwitcher } from '../../i18n/LanguageSwitcher';
import { LegalLinks } from '../ui/LegalLinks';
import { VirtualTourBuilder } from '../tour/VirtualTourBuilder';

interface NavGroup<T extends string> {
  label: string;
  items: Array<{ id: T; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

interface MobileBottomNavItem<T extends string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SUPER_ADMIN_NAV_GROUPS: NavGroup<SuperAdminTab>[] = [
  {
    label: t("Platform Governance"),
    items: [
      { id: 'overview', label: t("Platform Overview"), icon: LayoutDashboard },
      { id: 'hospitals', label: t("Registered Hospitals"), icon: Building2 },
      { id: 'applications', label: t("Hospital Applications"), icon: ClipboardCheck },
      { id: 'documents', label: t("Document Verification"), icon: FileCheck2 },
      { id: 'branches', label: t("Network Branches"), icon: GitBranch },
    ],
  },
  {
    label: t("Access & Oversight"),
    items: [
      { id: 'hospital-admins', label: t("Hospital Admins"), icon: UserCog },
      { id: 'analytics', label: t("Platform Analytics"), icon: BarChart3 },
      { id: 'audit-logs', label: t("Audit & Security Logs"), icon: History },
      { id: 'settings', label: t("Platform Settings"), icon: Settings },
    ],
  },
];

const ADMIN_NAV_GROUPS: NavGroup<AdminTab>[] = [
  {
    label: t("Command"),
    items: [
      { id: 'overview', label: t("Overview"), icon: LayoutDashboard },
      { id: 'hospitals', label: t("Hospitals & Branches"), icon: Building2 },
      { id: 'departments', label: t("Departments"), icon: ClipboardList },
      { id: 'doctors', label: t("Doctors"), icon: Stethoscope },
      { id: 'staff', label: t("Staff Management"), icon: UserCheck },
      { id: 'patients', label: t("Patients"), icon: Users },
      { id: 'patient-requests', label: t("Patient Requests"), icon: UserCheck },
      { id: 'staff-invites', label: t("Staff Invites & Join"), icon: UserCheck },
      { id: 'hospital-media', label: t("Images & Add-ons"), icon: ImagePlus },
      { id: 'virtual-tour', label: t("360° Virtual Tour"), icon: Orbit },
      { id: 'diagnostics', label: t("Diagnostic Reports"), icon: FlaskConical },
      { id: 'doctor-hours', label: t("Doctor Working Hours"), icon: Clock },
      { id: 'billing', label: t("Billing & Invoices"), icon: Receipt },
    ],
  },
  {
    label: t("Outpatient & Queue Flow"),
    items: [
      { id: 'appointments', label: t("Appointments"), icon: CalendarCheck },
      { id: 'walkins', label: t("Walk-in Registration"), icon: Ticket },
      { id: 'queues', label: t("Live Queue Management"), icon: Activity },
    ],
  },
  {
    label: t("Inpatient & Diagnostics"),
    items: [
      { id: 'beds', label: t("Bed & Room Mgmt"), icon: BedDouble },
      { id: 'surgery', label: t("Surgery Management"), icon: Scissors },
      { id: 'admissions', label: t("Admission & Discharge"), icon: ClipboardList },
      { id: 'laboratory', label: t("Laboratory Mgmt"), icon: FlaskConical },
      { id: 'pharmacy', label: t("Pharmacy Mgmt"), icon: Pill },
    ],
  },
  {
    label: t("Engagement & Insights"),
    items: [
      { id: 'navigation', label: t("Hospital Navigation"), icon: Compass },
      { id: 'packages', label: t("Packages & Services"), icon: Package },
      { id: 'promotions', label: t("Promotions & Campaigns"), icon: Megaphone },
      { id: 'notifications', label: t("Notifications"), icon: Bell },
      { id: 'analytics', label: t("Analytics & Reports"), icon: BarChart3 },
      { id: 'ai-assistant', label: t("AI Assistant"), icon: Bot },
      { id: 'settings', label: t("Settings"), icon: Settings },
    ],
  },
];

const RECEPTIONIST_NAV_GROUPS: NavGroup<ReceptionistTab>[] = [
  {
    label: t("Front Desk"),
    items: [
      { id: 'dashboard', label: t("Dashboard"), icon: LayoutDashboard },
      { id: 'patient-requests', label: t("Patient Requests"), icon: UserCheck },
      { id: 'patient-registration', label: t("Patient Registration"), icon: UserPlus },
      { id: 'patient-search', label: t("Patient Search"), icon: Search },
      { id: 'document-requests', label: t("Document Reminders"), icon: Bell },
      { id: 'billing', label: t("Billing & Invoices"), icon: Receipt },
    ],
  },
  {
    label: t("Appointment Operations"),
    items: [
      { id: 'book-appointment', label: t("Book Appointment"), icon: CalendarCheck },
      { id: 'manage-appointments', label: t("Manage Appointments"), icon: Calendar },
      { id: 'walkins', label: t("Walk-in Registration"), icon: Ticket },
      { id: 'patient-checkin', label: t("Patient Check-in"), icon: UserCheck },
    ],
  },
  {
    label: t("Queue Operations"),
    items: [
      { id: 'live-queues', label: t("Live Queue Overview"), icon: Activity },
      { id: 'doctor-availability', label: t("Doctor Availability"), icon: Stethoscope },
      { id: 'waiting-patients', label: t("Waiting Patients"), icon: Users },
    ],
  },
  {
    label: t("Communication"),
    items: [
      { id: 'notifications', label: t("Notifications"), icon: Bell },
      { id: 'settings', label: t("Settings"), icon: Settings },
    ],
  },
];

const DOCTOR_NAV_GROUPS: NavGroup<DoctorTab>[] = [
  {
    label: t("Clinician Workspace"),
    items: [
      { id: 'overview', label: t("Overview"), icon: LayoutDashboard },
      { id: 'profile', label: t("My Profile"), icon: User },
      { id: 'schedule', label: t("My Schedule"), icon: Calendar },
      { id: 'appointments', label: t("Today's Appointments"), icon: CalendarCheck },
      { id: 'attendance', label: t("Working Hours"), icon: Clock },
      { id: 'prescriptions', label: t("E-Prescriptions"), icon: FileText },
      { id: 'diagnostics', label: t("Diagnostic Reports"), icon: FlaskConical },
    ],
  },
  {
    label: t("Live Consultation Queue"),
    items: [
      { id: 'queue', label: t("Live Queue"), icon: Activity },
      { id: 'waiting', label: t("Waiting Patients"), icon: Users },
      { id: 'consultation', label: t("Consultation Status"), icon: Stethoscope },
      { id: 'visit-info', label: t("Patient Visit Info"), icon: ClipboardList },
    ],
  },
  {
    label: t("Medical Records (Consent)"),
    items: [
      { id: 'medical-history', label: t("Patient Medical History"), icon: FileText },
      { id: 'doc-access', label: t("Verify & Retrieved Docs"), icon: Shield },
    ],
  },
  {
    label: t("Communication & AI"),
    items: [
      { id: 'notifications', label: t("Notifications"), icon: Bell },
      { id: 'ai-assistant', label: t("AI Assistant"), icon: Bot },
      { id: 'settings', label: t("Settings"), icon: Settings },
    ],
  },
];

const PHARMACIST_NAV_GROUPS: NavGroup<PharmacistTab>[] = [
  {
    label: t("Pharmacy Orders"),
    items: [
      { id: 'new-requests', label: t("New Requests"), icon: Pill },
      { id: 'prescription-review', label: t("Prescription Review"), icon: ClipboardCheck },
      { id: 'approved-orders', label: t("Approved Orders"), icon: CheckCircle2 },
      { id: 'preparing-orders', label: t("Preparing Orders"), icon: Box },
      { id: 'ready-pickup', label: t("Ready for Pickup"), icon: PackageCheck },
      { id: 'delivery-orders', label: t("Delivery Orders"), icon: Truck },
      { id: 'completed-orders', label: t("Completed Orders"), icon: CheckCircle2 },
      { id: 'rejected-orders', label: t("Rejected Orders"), icon: XCircle },
    ],
  },
  {
    label: t("Inventory & Billing"),
    items: [
      { id: 'inventory', label: t("Inventory Management"), icon: Package },
      { id: 'billing', label: t("Billing"), icon: Receipt },
    ],
  },
  {
    label: t("Communication"),
    items: [{ id: 'notifications', label: t("Pharmacy Alerts"), icon: Bell }],
  },
];

const PATIENT_NAV_GROUPS: NavGroup<PatientTab>[] = [
  {
    label: t("Care & Booking"),
    items: [
      { id: 'home', label: t("Home"), icon: Home },
      { id: 'hospital', label: t("Find Hospital"), icon: Building2 },
      { id: 'doctors', label: t("Find Doctor"), icon: Stethoscope },
      { id: 'departments', label: t("Departments"), icon: ClipboardList },
      { id: 'booking', label: t("Appointment Booking"), icon: CalendarCheck },
      { id: 'appointments', label: t("My Appointments"), icon: Calendar },
      { id: 'my-care', label: t("Prescriptions & Bills"), icon: FileText },
    ],
  },
  {
    label: t("Live Visit & Wayfinding"),
    items: [
      { id: 'queue', label: t("My Live Queue"), icon: Clock },
      { id: 'virtual-tour', label: t("360° Virtual Tour"), icon: Orbit },
      { id: 'navigation', label: t("Hospital Navigation"), icon: Compass },
      { id: 'packages', label: t("Packages & Services"), icon: Package },
    ],
  },
  {
    label: t("Records & Support"),
    items: [
      { id: 'admissions', label: t("My Admissions"), icon: BedDouble },
      { id: 'lab-reports', label: t("Lab Reports"), icon: FlaskConical },
      { id: 'pharmacy', label: t("Pharmacy Orders"), icon: Pill },
      { id: 'documents', label: t("My Medical Records"), icon: FileText },
      { id: 'doc-requests', label: t("Document Access Requests"), icon: Shield },
      { id: 'visit-history', label: t("Visit History"), icon: History },
      { id: 'notifications', label: t("Notifications"), icon: Bell },
      { id: 'profile', label: t("Profile"), icon: User },
      { id: 'ai-assistant', label: t("AI Assistant"), icon: Bot },
    ],
  },
];

const PATIENT_MOBILE_BOTTOM_NAV: MobileBottomNavItem<PatientTab>[] = [
  { id: 'home', label: t("Home"), icon: Home },
  { id: 'appointments', label: t("Visits"), icon: Calendar },
  { id: 'queue', label: t("Queue"), icon: Clock },
  { id: 'notifications', label: t("Alerts"), icon: Bell },
  { id: 'profile', label: t("Profile"), icon: User },
];

/**
 * Synchronizes active portal tab with the browser URL path and enforces direct-URL role guards.
 */
function usePortalTabUrlSync<T extends string>(role: UserRole): [T, (next: T) => void] {
  const { session, notifyToast } = useMediFlow();
  const defaultTab = getDefaultTabForRole(role) as T;

  const resolveFromLocation = useCallback((): T => {
    if (typeof window === 'undefined') return defaultTab;
    const decision = evaluatePortalRouteAccess(session, window.location.pathname);
    if (decision.allowed && decision.targetRole === role && decision.resolvedTab) {
      return decision.resolvedTab as T;
    }
    return defaultTab;
  }, [session, role, defaultTab]);

  const [activeTab, setActiveTabState] = useState<T>(() => resolveFromLocation());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const decision = evaluatePortalRouteAccess(session, window.location.pathname);
    if (!decision.allowed && decision.deniedReason) {
      notifyToast(decision.deniedReason, 'error');
    }
    const targetTab = (decision.resolvedTab as T) ?? defaultTab;
    setActiveTabState(targetTab);
    const canonicalPath = getPortalPath(role, targetTab);
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState({}, '', canonicalPath);
    }
  }, [role, session?.userId, defaultTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const decision = evaluatePortalRouteAccess(session, window.location.pathname);
      if (!decision.allowed) {
        if (decision.deniedReason) notifyToast(decision.deniedReason, 'error');
        const fallback = (decision.resolvedTab as T) ?? defaultTab;
        setActiveTabState(fallback);
        window.history.replaceState({}, '', getPortalPath(role, fallback));
        return;
      }
      if (decision.resolvedTab) {
        setActiveTabState(decision.resolvedTab as T);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [session, role, defaultTab, notifyToast]);

  const setActiveTab = useCallback(
    (next: T) => {
      setActiveTabState(next);
      if (typeof window !== 'undefined') {
        const nextPath = getPortalPath(role, next);
        if (window.location.pathname !== nextPath) {
          window.history.pushState({}, '', nextPath);
        }
      }
    },
    [role]
  );

  return [activeTab, setActiveTab];
}

const DemoModeTopStrip: React.FC = () => {
  const { isLiveDemoSession, demoServerState, openDemoDashboard } = useMediFlow();
  if (!isLiveDemoSession) return null;

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-amber-400 text-[#0F172A] rounded shrink-0">
          {t("DEMO MODE")}
        </span>
        <span className="font-medium text-amber-950 truncate">
          {demoServerState?.hospital.name ?? 'Sunrise Multispeciality Hospital'} ({demoServerState?.hospital.registrationNumber ?? 'MFH-2026-000001'}{t(") · Isolated Demo Tenant")}
        </span>
      </div>
      <button
        type="button"
        onClick={() => void openDemoDashboard()}
        className="text-[11px] font-semibold text-[#1D4ED8] hover:underline shrink-0"
      >
        {t("Return to Demo Dashboard →")}
      </button>
    </div>
  );
};

function PortalShell<T extends string>({
  portalLabel,
  userName,
  userSubtitle,
  groups,
  activeTab,
  onSelectTab,
  onLogout,
  badgeCounts,
  headerRight,
  sidebarTheme = 'light',
  mobileBottomNav,
  children,
}: {
  portalLabel: string;
  userName: string;
  userSubtitle: string;
  groups: NavGroup<T>[];
  activeTab: T;
  onSelectTab: (tab: T) => void;
  onLogout: () => void;
  badgeCounts?: Partial<Record<T, number>>;
  headerRight?: React.ReactNode;
  sidebarTheme?: 'light' | 'navy';
  mobileBottomNav?: MobileBottomNavItem<T>[];
  children: React.ReactNode;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const isNavy = sidebarTheme === 'navy';

  const renderSidebar = (collapsed: boolean, isMobileDrawer: boolean) => (
    <div
      className={`flex flex-col h-full border-r transition-colors ${
        isNavy
          ? 'mf-glass-sidebar text-[#0F172A]'
          : 'bg-white border-slate-200 text-[#0F172A]'
      }`}
    >
      {/* Brand Lockup — STRICTLY NO role switcher anywhere */}
      <div className="px-4 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl flex items-center justify-center text-white shrink-0 mf-btn-primary">
            <WaitlessMark className="w-4 h-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-display font-bold leading-tight truncate text-[#0F172A]">
                {t("Waitless Turn")}
              </p>
              <p className="text-[11px] font-semibold leading-tight truncate text-[#2563EB]">
                {portalLabel}
              </p>
            </div>
          )}
        </div>

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="p-1.5 rounded-lg text-slate-600 hover:bg-sky-100/70"
            aria-label={t("Close navigation")}
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setDesktopCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:flex p-1.5 rounded-lg transition-colors shrink-0 text-slate-500 hover:text-[#0F172A] hover:bg-sky-100/70"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Role-Scoped Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
        {groups.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <p className="px-3 text-[10px] font-bold uppercase tracking-wider mb-1.5 text-slate-500">
                {group.label}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const count = badgeCounts?.[item.id] ?? 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? `${item.label}${count > 0 ? ` (${count})` : ''}` : undefined}
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center ${
                      collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                    } py-2.5 rounded-xl text-xs font-medium text-left relative ${
                      active
                        ? 'text-white font-semibold'
                        : 'text-slate-600 hover:bg-[#EFF6FF] hover:text-[#0F172A]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId={`nav-pill-${isMobileDrawer ? 'm' : 'd'}`}
                        className="absolute inset-0 rounded-xl mf-btn-primary"
                        transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                      />
                    )}
                    <Icon
                      className={`relative w-4 h-4 shrink-0 ${
                        active ? 'text-white' : 'text-slate-500'
                      }`}
                    />
                    {!collapsed && <span className="relative truncate flex-1">{item.label}</span>}
                    {!collapsed && count > 0 && (
                      <span
                        className={`relative font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                          active ? 'text-blue-100' : 'text-[#2563EB]'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                    {collapsed && count > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#2563EB] ring-2 ring-white"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Signed-in Session Footer + Logout ONLY */}
      <div className="p-3 border-t border-slate-100 bg-[#F8FAFC] space-y-2.5">
        {!collapsed && (
          <div className="flex items-start gap-2.5 px-0.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#2563EB]" />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate text-[#0F172A]">
                {userName}
              </p>
              <p className="text-[11px] truncate text-slate-500">
                {userSubtitle}
              </p>
            </div>
          </div>
        )}
        {!collapsed && <LanguageSwitcher className="mf-input text-xs w-full mb-2" />}
        <button
          type="button"
          onClick={onLogout}
          title={collapsed ? 'Sign Out' : undefined}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-red-50 hover:border-red-200 hover:text-[#DC2626] text-xs font-semibold transition-colors"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          {!collapsed && <span>{t("Sign Out")}</span>}
        </button>
        {!collapsed && <LegalLinks className="mt-2" />}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen mf-canvas flex">
      {/* Collapsible Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-200 ${
          desktopCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebar(desktopCollapsed, false)}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileNavOpen && (
          <motion.div
            key="drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 lg:hidden flex"
          >
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              className="wt-drawer w-72 max-w-[85vw] h-full shadow-2xl"
            >
              {renderSidebar(false, true)}
            </motion.div>
            <div
              className="flex-1 bg-[#0B1020]/55 backdrop-blur-sm"
              onClick={() => setMobileNavOpen(false)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <DemoModeTopStrip />
        <header className="sticky top-0 z-30 mf-glass-light border-x-0 border-t-0 px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={t("Open navigation menu")}
              className="lg:hidden p-2 rounded-xl text-[#0F172A] hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs font-display font-bold text-[#2563EB] truncate">
              {portalLabel}
            </span>
          </div>
          <div className="flex items-center gap-3">{headerRight}</div>
        </header>

        <main
          className={`flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto ${
            mobileBottomNav ? 'pb-24 lg:pb-8' : ''
          }`}
        >
          <motion.div
            key={activeTab}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12, scale: 0.996 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.38, ease: [0.2, 0.7, 0.2, 1] }}
          >
            {children}
          </motion.div>
        </main>

        {/* Mobile Bottom Navigation Bar (Patient Portal): floating glass bar, sliding pill */}
        {mobileBottomNav && mobileBottomNav.length > 0 && (
          <nav
            aria-label={t("Mobile quick navigation")}
            className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-safe pointer-events-none"
          >
            <div
              className="pointer-events-auto mb-2 max-w-lg mx-auto grid h-16 p-1.5 rounded-[1.75rem] mf-glass-light shadow-[0_16px_40px_-12px_rgba(15,23,42,0.35)]"
              style={{ gridTemplateColumns: `repeat(${mobileBottomNav.length}, minmax(0, 1fr))` }}
            >
              {mobileBottomNav.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const count = badgeCounts?.[item.id] ?? 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] rounded-[1.25rem] text-[10px] font-medium ${
                      active ? 'text-white font-semibold' : 'text-slate-500'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="bottom-tab-pill"
                        className="absolute inset-0 rounded-[1.25rem] bg-gradient-to-b from-[#6D7BFF] to-[#2563EB] shadow-[0_10px_22px_-8px_rgba(79,99,255,0.85)]"
                        transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                      />
                    )}
                    <span className="relative">
                      <Icon className="w-5 h-5" />
                      {count > 0 && (
                        <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-mono font-bold flex items-center justify-center tabular-nums">
                          {count > 9 ? '9+' : count}
                        </span>
                      )}
                    </span>
                    <span className="relative leading-none">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </div>
    </div>
  );
}

export const SuperAdminLayout: React.FC = () => {
  const { state, session, logout } = useMediFlow();
  const [activeTab, setActiveTab] = usePortalTabUrlSync<SuperAdminTab>('super-admin');

  const pendingApplicationsCount = state.hospitalApplications.filter((a) =>
    ['SUBMITTED', 'PENDING_REVIEW', 'RESUBMITTED', 'ADDITIONAL_DOCUMENTS_REQUIRED'].includes(
      a.status
    )
  ).length;
  const pendingDocsCount = state.hospitalDocuments.filter(
    (d) => d.verificationStatus === 'PENDING_VERIFICATION'
  ).length;

  return (
    <PortalShell
      portalLabel="Platform Super Admin"
      userName={session?.name ?? 'Platform Owner'}
      userSubtitle={session?.email ?? 'Platform Governance'}
      groups={SUPER_ADMIN_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      sidebarTheme="navy"
      badgeCounts={{
        applications: pendingApplicationsCount,
        documents: pendingDocsCount,
      }}
      headerRight={
        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span className="hidden sm:inline font-medium text-[#0F172A]">
            {t("Waitless Turn SaaS Owner Console")}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('applications')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EFF6FF] text-[#2563EB] font-semibold hover:bg-[#DBEAFE] transition-colors"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            {t("Applications (")}{pendingApplicationsCount})
          </button>
        </div>
      }
    >
      <SuperAdminPortal activeTab={activeTab} onNavigateTab={setActiveTab} />
    </PortalShell>
  );
};

export const AdminLayout: React.FC = () => {
  const { state, session, activeHospital, activeBranch, logout } = useMediFlow();
  const [activeTab, setActiveTab] = usePortalTabUrlSync<AdminTab>('admin');

  const unreadAdminCount = state.notifications.filter((n) => !n.read).length;

  const renderPage = () => {
    switch (activeTab) {
      case 'overview':
        return <AdminOverview onNavigate={setActiveTab} />;
      case 'hospitals':
        return <HospitalsBranchesModule />;
      case 'departments':
        return <DepartmentsModule />;
      case 'doctors':
        return <DoctorsModule />;
      case 'staff':
        return <StaffManagementModule />;
      case 'patients':
        return <PatientsModule />;
      case 'patient-requests':
        return <PatientAccessRequestsModule hospitalId={session?.hospitalId ?? activeHospital.id} isAdmin />;
      case 'staff-invites':
        return <StaffInvitesModule />;
      case 'hospital-media':
        return <HospitalMediaModule />;
      case 'virtual-tour':
        return <VirtualTourBuilder />;
      case 'diagnostics':
        return <DiagnosticsModule />;
      case 'doctor-hours':
        return <DoctorHoursReportModule />;
      case 'billing':
        return <BillingModule isAdmin />;
      case 'appointments':
        return <AppointmentsModule />;
      case 'walkins':
        return <WalkInsModule />;
      case 'queues':
        return <LiveQueuesModule />;
      case 'beds':
        return <BedManagementModule />;
      case 'surgery':
        return <SurgeryManagementModule />;
      case 'admissions':
        return <AdmissionDischargeModule />;
      case 'laboratory':
        return <LaboratoryModule mode="admin" />;
      case 'pharmacy':
        return <PharmacyModule mode="admin" />;
      case 'navigation':
        return <HospitalNavigationModule isPatientMode={false} />;
      case 'packages':
        return <PackagesModule mode="admin" />;
      case 'promotions':
        return <PromotionsModule />;
      case 'notifications':
        return <NotificationsModule />;
      case 'analytics':
        return <AnalyticsModule />;
      case 'ai-assistant':
        return <MediFlowAssistant role="admin" embedded />;
      case 'settings':
        return <SettingsModule />;
      default:
        return <AdminOverview onNavigate={setActiveTab} />;
    }
  };

  return (
    <PortalShell
      portalLabel="Hospital Admin Command"
      userName={session?.name ?? 'Hospital Administrator'}
      userSubtitle={`${activeHospital.name} · ${activeBranch.code}`}
      groups={ADMIN_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      badgeCounts={{ notifications: unreadAdminCount }}
      headerRight={
        <div className="flex items-center gap-2.5 text-xs text-slate-600">
          <WorkspaceContextSwitcher />
          <button
            type="button"
            onClick={() => setActiveTab('queues')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EFF6FF] text-[#2563EB] font-semibold hover:bg-[#DBEAFE] transition-colors"
          >
            <Activity className="w-3.5 h-3.5" />
            {t("Live Queues")}
          </button>
        </div>
      }
    >
      {renderPage()}
    </PortalShell>
  );
};

export const ReceptionistLayout: React.FC = () => {
  const { state, session, activeHospital, activeBranch, logout } = useMediFlow();
  const [activeTab, setActiveTab] = usePortalTabUrlSync<ReceptionistTab>('receptionist');

  const assignedHospital =
    state.hospitals.find((h) => h.id === session?.hospitalId) ?? activeHospital;
  const assignedBranch =
    assignedHospital.branches.find((b) => b.id === session?.branchId) ?? activeBranch;

  const frontDeskCategories = new Set(['appointment', 'checkin', 'queue', 'delay']);
  const unreadBranchAlerts = state.notifications.filter(
    (n) =>
      !n.read &&
      frontDeskCategories.has(n.category) &&
      (!n.branchId || n.branchId === assignedBranch.id)
  ).length;

  return (
    <PortalShell
      portalLabel="Receptionist Portal"
      userName={session?.name ?? 'Receptionist'}
      userSubtitle={`${assignedHospital.name} · ${assignedBranch.code}`}
      groups={RECEPTIONIST_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      badgeCounts={{ notifications: unreadBranchAlerts }}
      headerRight={
        <div className="flex items-center gap-2.5 text-xs text-slate-600">
          <WorkspaceContextSwitcher />
          <button
            type="button"
            onClick={() => setActiveTab('patient-checkin')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EFF6FF] text-[#2563EB] font-semibold hover:bg-[#DBEAFE] transition-colors"
          >
            <UserCheck className="w-3.5 h-3.5" />
            {t("Check-In Desk")}
          </button>
        </div>
      }
    >
      <ReceptionistPortal activeTab={activeTab} onNavigateTab={setActiveTab} />
    </PortalShell>
  );
};

export const DoctorLayout: React.FC = () => {
  const { state, session, activeHospital, logout } = useMediFlow();
  const [activeTab, setActiveTab] = usePortalTabUrlSync<DoctorTab>('doctor');

  const doctorId = session?.role === 'doctor' ? session.userId : state.selectedDoctorId;
  const unreadDoctorCount = state.notifications.filter(
    (n) => !n.read && n.doctorId === doctorId
  ).length;

  return (
    <PortalShell
      portalLabel="Clinician Portal"
      userName={session?.name ?? 'Doctor'}
      userSubtitle={session?.email ?? activeHospital.name}
      groups={DOCTOR_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      badgeCounts={{ notifications: unreadDoctorCount }}
      headerRight={
        <div className="flex items-center gap-2.5">
          <WorkspaceContextSwitcher />
        </div>
      }
    >
      <DoctorPortal activeTab={activeTab} onNavigateTab={setActiveTab} />
    </PortalShell>
  );
};

export const PharmacistLayout: React.FC = () => {
  const { state, session, activeHospital, activeBranch, logout } = useMediFlow();
  const [activeTab, setActiveTab] = usePortalTabUrlSync<PharmacistTab>('pharmacist');

  const branchId = session?.branchId ?? activeBranch.id;
  const assignedStore =
    state.pharmacyStores.find((s) => s.branchId === branchId) ?? state.pharmacyStores[0];

  const branchOrders = state.smartPharmacyOrders.filter((o) => o.branchId === branchId);
  const unreadPharmacyAlerts = state.notifications.filter(
    (n) =>
      !n.read &&
      n.category === 'pharmacy' &&
      n.recipientRole === 'pharmacist' &&
      (!n.branchId || n.branchId === branchId)
  ).length;

  const badgeCounts: Partial<Record<PharmacistTab, number>> = {
    'new-requests': branchOrders.filter((o) => o.status === 'REQUESTED').length,
    'prescription-review': branchOrders.filter((o) => o.status === 'UNDER_REVIEW').length,
    'approved-orders': branchOrders.filter((o) =>
      ['APPROVED', 'PARTIALLY_APPROVED', 'AWAITING_PAYMENT', 'PAID'].includes(o.status)
    ).length,
    'preparing-orders': branchOrders.filter((o) => o.status === 'PREPARING').length,
    'ready-pickup': branchOrders.filter((o) => o.status === 'READY_FOR_PICKUP').length,
    'delivery-orders': branchOrders.filter(
      (o) =>
        o.fulfilmentMode === 'HOME_DELIVERY' &&
        !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(o.status)
    ).length,
    notifications: unreadPharmacyAlerts,
  };

  return (
    <PortalShell
      portalLabel="Pharmacist Portal"
      userName={session?.name ?? 'Pharmacist'}
      userSubtitle={assignedStore?.name ?? activeHospital.name}
      groups={PHARMACIST_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      badgeCounts={badgeCounts}
      headerRight={
        <div className="flex items-center gap-2.5">
          <WorkspaceContextSwitcher />
        </div>
      }
    >
      {activeTab === 'notifications' ? (
        <NotificationsModule
          filterBranchId={branchId}
          filterCategory="pharmacy"
          filterRecipientRole="pharmacist"
          hideSimulator
          titleOverride={`Pharmacy Alerts — ${assignedStore?.name ?? 'Assigned Branch'}`}
        />
      ) : (
        <PharmacyDashboardPortal
          activeSection={activeTab as PharmacySectionId}
          onSectionChange={(next) => setActiveTab(next)}
          hideInternalNav
        />
      )}
    </PortalShell>
  );
};

export const PatientLayout: React.FC = () => {
  const { state, session, activeHospital, logout } = useMediFlow();
  const [activeTab, setActiveTab] = usePortalTabUrlSync<PatientTab>('patient');

  const patientId = session?.role === 'patient' ? session.userId : state.selectedPatientId;
  const unreadPatientCount = state.notifications.filter(
    (n) =>
      !n.read &&
      n.patientId === patientId &&
      (n.recipientRole === 'patient' || n.recipientRole === 'all')
  ).length;

  return (
    <PatientHospitalAccessGate>
    <PortalShell
      portalLabel="Patient Portal"
      userName={session?.name ?? 'Patient'}
      userSubtitle={session?.email ?? activeHospital.name}
      groups={PATIENT_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      badgeCounts={{ notifications: unreadPatientCount }}
      mobileBottomNav={PATIENT_MOBILE_BOTTOM_NAV}
      headerRight={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('notifications')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[#0F172A] text-xs font-semibold hover:border-[#2563EB] transition-colors"
            aria-label={`View notifications (${unreadPatientCount} unread)`}
          >
            <Bell className="w-3.5 h-3.5 text-[#2563EB]" />
            <span className="hidden sm:inline">{t("Alerts")}</span>
            {unreadPatientCount > 0 && (
              <span className="font-mono text-[#2563EB] font-bold tabular-nums">
                ({unreadPatientCount})
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EFF6FF] text-[#2563EB] text-xs font-semibold hover:bg-[#DBEAFE] transition-colors"
          >
            <Clock className="w-3.5 h-3.5" />
            {t("Live Queue")}
          </button>
        </div>
      }
    >
      <PatientPortal activeTab={activeTab} onNavigateTab={setActiveTab} />
    </PortalShell>
    </PatientHospitalAccessGate>
  );
};
