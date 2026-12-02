import React, { useCallback, useEffect, useState } from 'react';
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
  FileText,
  FlaskConical,
  History,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PackageCheck,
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
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  AdminTab,
  DoctorTab,
  PatientTab,
  PharmacistTab,
  ReceptionistTab,
  UserRole,
} from '../../types/mediflow';
import {
  evaluatePortalRouteAccess,
  getDefaultTabForRole,
  getPortalPath,
} from '../../services/rbacPolicy';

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
import { NotificationsModule } from '../admin/NotificationsModule';
import { AnalyticsModule } from '../admin/AnalyticsModule';
import { SettingsModule } from '../admin/SettingsModule';
import { MediFlowAssistant } from '../assistant/MediFlowAssistant';

// Receptionist, Doctor, Pharmacist & Patient Portals
import { ReceptionistPortal } from '../receptionist/ReceptionistPortal';
import { DoctorPortal } from '../doctor/DoctorPortal';
import {
  PharmacyDashboardPortal,
  PharmacySectionId,
} from '../pharmacy/PharmacyDashboardPortal';
import { PatientPortal } from '../patient/PatientPortal';

interface NavGroup<T extends string> {
  label: string;
  items: Array<{ id: T; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const ADMIN_NAV_GROUPS: NavGroup<AdminTab>[] = [
  {
    label: 'Command',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'hospitals', label: 'Hospitals & Branches', icon: Building2 },
      { id: 'departments', label: 'Departments', icon: ClipboardList },
      { id: 'doctors', label: 'Doctors', icon: Stethoscope },
      { id: 'staff', label: 'Staff Management', icon: UserCheck },
      { id: 'patients', label: 'Patients', icon: Users },
    ],
  },
  {
    label: 'Outpatient & Queue Flow',
    items: [
      { id: 'appointments', label: 'Appointments', icon: CalendarCheck },
      { id: 'walkins', label: 'Walk-in Registration', icon: Ticket },
      { id: 'queues', label: 'Live Queue Management', icon: Activity },
    ],
  },
  {
    label: 'Inpatient & Diagnostics',
    items: [
      { id: 'beds', label: 'Bed & Room Mgmt', icon: BedDouble },
      { id: 'surgery', label: 'Surgery Management', icon: Scissors },
      { id: 'admissions', label: 'Admission & Discharge', icon: ClipboardList },
      { id: 'laboratory', label: 'Laboratory Mgmt', icon: FlaskConical },
      { id: 'pharmacy', label: 'Pharmacy Mgmt', icon: Pill },
    ],
  },
  {
    label: 'Navigation, Services & AI',
    items: [
      { id: 'navigation', label: 'Hospital Navigation', icon: Compass },
      { id: 'packages', label: 'Packages & Services', icon: Package },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'analytics', label: 'Analytics & Reports', icon: BarChart3 },
      { id: 'ai-assistant', label: 'AI Assistant', icon: Bot },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const RECEPTIONIST_NAV_GROUPS: NavGroup<ReceptionistTab>[] = [
  {
    label: 'FRONT DESK',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'patient-registration', label: 'Patient Registration', icon: UserPlus },
      { id: 'patient-search', label: 'Patient Search', icon: Search },
    ],
  },
  {
    label: 'APPOINTMENT OPERATIONS',
    items: [
      { id: 'book-appointment', label: 'Book Appointment', icon: CalendarCheck },
      { id: 'manage-appointments', label: 'Manage Appointments', icon: Calendar },
      { id: 'walkins', label: 'Walk-in Registration', icon: Ticket },
      { id: 'patient-checkin', label: 'Patient Check-in', icon: UserCheck },
    ],
  },
  {
    label: 'QUEUE OPERATIONS',
    items: [
      { id: 'live-queues', label: 'Live Queue Overview', icon: Activity },
      { id: 'doctor-availability', label: 'Doctor Availability', icon: Stethoscope },
      { id: 'waiting-patients', label: 'Waiting Patients', icon: Users },
    ],
  },
  {
    label: 'COMMUNICATION',
    items: [
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const DOCTOR_NAV_GROUPS: NavGroup<DoctorTab>[] = [
  {
    label: 'Clinician Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'profile', label: 'My Profile', icon: User },
      { id: 'schedule', label: 'My Schedule', icon: Calendar },
      { id: 'appointments', label: "Today's Appointments", icon: CalendarCheck },
    ],
  },
  {
    label: 'Live Consultation Queue',
    items: [
      { id: 'queue', label: 'Live Queue', icon: Activity },
      { id: 'waiting', label: 'Waiting Patients', icon: Users },
      { id: 'consultation', label: 'Consultation Status', icon: Stethoscope },
      { id: 'visit-info', label: 'Patient Visit Info', icon: ClipboardList },
    ],
  },
  {
    label: 'Medical Records (Consent)',
    items: [
      { id: 'medical-history', label: 'Patient Medical History', icon: FileText },
      { id: 'doc-access', label: 'Verify & Retrieved Docs', icon: Shield },
    ],
  },
  {
    label: 'Communication & AI',
    items: [
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'ai-assistant', label: 'AI Assistant', icon: Bot },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const PHARMACIST_NAV_GROUPS: NavGroup<PharmacistTab>[] = [
  {
    label: 'PHARMACY ORDERS',
    items: [
      { id: 'new-requests', label: 'New Requests', icon: Pill },
      { id: 'prescription-review', label: 'Prescription Review', icon: ClipboardCheck },
      { id: 'approved-orders', label: 'Approved Orders', icon: CheckCircle2 },
      { id: 'preparing-orders', label: 'Preparing Orders', icon: Box },
      { id: 'ready-pickup', label: 'Ready for Pickup', icon: PackageCheck },
      { id: 'delivery-orders', label: 'Delivery Orders', icon: Truck },
      { id: 'completed-orders', label: 'Completed Orders', icon: CheckCircle2 },
      { id: 'rejected-orders', label: 'Rejected Orders', icon: XCircle },
    ],
  },
  {
    label: 'INVENTORY & BILLING',
    items: [
      { id: 'inventory', label: 'Inventory Management', icon: Package },
      { id: 'billing', label: 'Billing', icon: Receipt },
    ],
  },
  {
    label: 'COMMUNICATION',
    items: [{ id: 'notifications', label: 'Pharmacy Alerts', icon: Bell }],
  },
];

const PATIENT_NAV_GROUPS: NavGroup<PatientTab>[] = [
  {
    label: 'Care & Booking',
    items: [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'hospital', label: 'Find Hospital', icon: Building2 },
      { id: 'doctors', label: 'Find Doctor', icon: Stethoscope },
      { id: 'departments', label: 'Departments', icon: ClipboardList },
      { id: 'booking', label: 'Appointment Booking', icon: CalendarCheck },
      { id: 'appointments', label: 'My Appointments', icon: Calendar },
    ],
  },
  {
    label: 'Live Visit & Wayfinding',
    items: [
      { id: 'queue', label: 'My Live Queue', icon: Clock },
      { id: 'navigation', label: 'Hospital Navigation', icon: Compass },
      { id: 'packages', label: 'Packages & Services', icon: Package },
    ],
  },
  {
    label: 'Records & Support',
    items: [
      { id: 'admissions', label: 'My Admissions', icon: BedDouble },
      { id: 'lab-reports', label: 'Lab Reports', icon: FlaskConical },
      { id: 'pharmacy', label: 'Pharmacy Orders', icon: Pill },
      { id: 'documents', label: 'My Medical Records', icon: FileText },
      { id: 'doc-requests', label: 'Document Access Requests', icon: Shield },
      { id: 'visit-history', label: 'Visit History', icon: History },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'profile', label: 'Profile', icon: User },
      { id: 'ai-assistant', label: 'AI Assistant', icon: Bot },
    ],
  },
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
  children: React.ReactNode;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-[#DCE5E0]">
      {/* Brand Lockup — NO role switcher anywhere */}
      <div className="px-5 py-4 border-b border-[#E5ECE8] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0F7655] flex items-center justify-center text-white font-bold text-sm shrink-0">
            MF
          </div>
          <div>
            <p className="text-sm font-bold text-[#10211B] leading-tight">MediFlow AI</p>
            <p className="text-[11px] font-semibold text-[#0F7655] leading-tight">{portalLabel}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-[#546860] hover:bg-[#F1F6F3]"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Role-Scoped Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-[#7A8F86] mb-1.5">
              {group.label}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left ${
                      active
                        ? 'bg-[#0F7655] text-white font-semibold'
                        : 'text-[#3C5048] hover:bg-[#F1F6F3] hover:text-[#10211B]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-[#546860]'}`} />
                    <span className="truncate flex-1">{item.label}</span>
                    {(badgeCounts?.[item.id] ?? 0) > 0 && (
                      <span
                        className={`font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                          active ? 'text-[#CBEFE1]' : 'text-[#0F7655]'
                        }`}
                      >
                        {badgeCounts![item.id]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Signed-in Session Footer + Logout ONLY (No Role Switcher) */}
      <div className="p-3.5 border-t border-[#E5ECE8] bg-[#FAFDFB] space-y-2.5">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#0F7655] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#10211B] truncate">{userName}</p>
            <p className="text-[11px] text-[#546860] truncate">{userSubtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5E0] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] hover:text-[#B91C1C] text-xs font-semibold text-[#3C5048] transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F9F7] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-[#0C1914]/40"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E5ECE8] px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-[#10211B] hover:bg-[#F1F6F3]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs font-semibold text-[#0F7655] truncate">{portalLabel}</span>
          </div>
          <div className="flex items-center gap-3">{headerRight}</div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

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
        <div className="flex items-center gap-3 text-xs text-[#546860]">
          <span className="hidden sm:inline font-medium text-[#10211B]">
            {activeHospital.name} · {activeBranch.name}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('queues')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ECF6F2] text-[#0F7655] font-semibold hover:bg-[#DDF0E8]"
          >
            <Activity className="w-3.5 h-3.5" />
            Live Queues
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
        <div className="flex items-center gap-3 text-xs text-[#546860]">
          <span className="hidden sm:inline font-medium text-[#10211B]">
            {assignedHospital.name} · {assignedBranch.name}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('patient-checkin')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ECF6F2] text-[#0F7655] font-semibold hover:bg-[#DDF0E8]"
          >
            <UserCheck className="w-3.5 h-3.5" />
            Check-In Desk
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
        <span className="text-xs font-medium text-[#546860] hidden sm:inline">
          {activeHospital.name} · Doctor Workspace
        </span>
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
        <span className="text-xs font-medium text-[#546860] hidden sm:inline">
          {activeHospital.name} · {assignedStore?.name ?? 'Branch Pharmacy'}
        </span>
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
    <PortalShell
      portalLabel="Patient Portal"
      userName={session?.name ?? 'Patient'}
      userSubtitle={session?.email ?? activeHospital.name}
      groups={PATIENT_NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={logout}
      badgeCounts={{ notifications: unreadPatientCount }}
      headerRight={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('notifications')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DCE5E0] bg-white text-[#10211B] text-xs font-semibold hover:border-[#0F7655]"
            aria-label={`View notifications (${unreadPatientCount} unread)`}
          >
            <Bell className="w-3.5 h-3.5 text-[#0F7655]" />
            <span className="hidden sm:inline">Alerts</span>
            {unreadPatientCount > 0 && (
              <span className="font-mono text-[#0F7655] font-bold tabular-nums">
                ({unreadPatientCount})
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#ECF6F2] text-[#0F7655] text-xs font-semibold hover:bg-[#DDF0E8]"
          >
            <Clock className="w-3.5 h-3.5" />
            My Live Queue
          </button>
        </div>
      }
    >
      <PatientPortal activeTab={activeTab} onNavigateTab={setActiveTab} />
    </PortalShell>
  );
};

