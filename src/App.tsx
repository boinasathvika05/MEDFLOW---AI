import React, { useEffect, useState } from 'react';
import { MediFlowProvider, useMediFlow } from './context/MediFlowContext';
import { AuroraBackground } from './components/ui/AuroraBackground';
import { isOwnerEntry, isOwnerHidden } from './lib/ownerEntry';
import { ToastStack } from './components/ui/ToastStack';
import { AuthFlow } from './components/auth/AuthFlow';
import { lockedPortalForHost, roleAllowedOnLockedPortal } from './utils/hostPortal';
import { DemoControlDashboard } from './components/demo/DemoControlDashboard';
import { DemoWorkflowBar } from './components/demo/DemoWorkflowBar';
import {
  AdminLayout,
  DoctorLayout,
  PatientLayout,
  PharmacistLayout,
  ReceptionistLayout,
  SuperAdminLayout,
} from './components/layouts/RoleLayouts';
import {
  evaluatePortalRouteAccess,
  parseLoginTargetFromPath,
  PortalLoginTarget,
  ROLE_TO_LOGIN_TARGET,
} from './services/rbacPolicy';
import { t } from './i18n';
import { LanguageSwitcher } from './i18n/LanguageSwitcher';

const MediFlowRouter: React.FC = () => {
  const { session, authInitializing, demoDashboardOpen, logout } = useMediFlow();
  const lockedPortal = lockedPortalForHost();
  const wrongPortal = !!session && !roleAllowedOnLockedPortal(session.role, lockedPortal);
  useEffect(() => { if (wrongPortal) logout(); }, [wrongPortal]);
  const [unauthRedirect, setUnauthRedirect] = useState<{
    portal?: PortalLoginTarget;
    notice?: string;
  }>({});

  // Direct URL protection for unauthenticated visits to protected portal paths
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (authInitializing || session) {
      setUnauthRedirect({});
      return;
    }

    const evaluateUnauthPath = () => {
      const pathname = window.location.pathname;
      if (isOwnerEntry()) {
        // Secret owner entrance: open the super admin login without revealing a public URL for it.
        setUnauthRedirect({ portal: 'super-admin-login' });
        return;
      }
      const directLogin = parseLoginTargetFromPath(pathname);
      if (directLogin === 'super-admin-login' && isOwnerHidden()) {
        window.history.replaceState({}, '', '/');
        setUnauthRedirect({});
        return;
      }
      if (directLogin) {
        setUnauthRedirect({ portal: directLogin });
        return;
      }

      const decision = evaluatePortalRouteAccess(null, pathname);
      if (!decision.allowed && decision.targetRole === 'super-admin' && isOwnerHidden()) {
        // Do not reveal that a super admin portal exists to anonymous visitors.
        window.history.replaceState({}, '', '/');
        setUnauthRedirect({});
        return;
      }
      if (!decision.allowed && decision.targetRole) {
        const loginTarget = ROLE_TO_LOGIN_TARGET[decision.targetRole];
        setUnauthRedirect({
          portal: loginTarget,
          notice: decision.deniedReason,
        });
        if (decision.redirectPath && window.location.pathname !== decision.redirectPath) {
          window.history.replaceState({}, '', decision.redirectPath);
        }
      } else {
        setUnauthRedirect({});
      }
    };

    evaluateUnauthPath();
    window.addEventListener('popstate', evaluateUnauthPath);
    return () => window.removeEventListener('popstate', evaluateUnauthPath);
  }, [session, authInitializing]);

  if (demoDashboardOpen) {
    return <DemoControlDashboard />;
  }

  if (authInitializing) {
    return (
      <div className="min-h-screen mf-aurora flex items-center justify-center p-4 overflow-hidden">
        <AuroraBackground />
        <div className="relative z-10 text-center space-y-3">
          <div className="w-10 h-10 border-2 border-sky-200 border-t-[#2584F0] rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-700">{t("Verifying your secure session…")}</p>
        </div>
      </div>
    );
  }

  if (!session || wrongPortal) {
    return (
      <AuthFlow
        initialPortal={unauthRedirect.portal ?? (lockedPortal ? (`${lockedPortal}-login` as PortalLoginTarget) : undefined)}
        authNotice={unauthRedirect.notice ?? (wrongPortal ? `This site is for ${lockedPortal}s only. Use the correct site for your role.` : undefined)}
      />
    );
  }

  if (session.role === 'super-admin') {
    return <SuperAdminLayout />;
  }

  if (session.role === 'admin') {
    return <AdminLayout />;
  }

  if (session.role === 'receptionist') {
    return <ReceptionistLayout />;
  }

  if (session.role === 'doctor') {
    return <DoctorLayout />;
  }

  if (session.role === 'pharmacist') {
    return <PharmacistLayout />;
  }

  return <PatientLayout />;
};

/** Language picker for the landing/login screens only; signed-in portals have it in the sidebar. */
function SignedOutLanguagePicker() {
  const { session } = useMediFlow();
  if (session) return null;
  return (
    <div style={{ position: 'fixed', top: 8, right: 8, zIndex: 70, opacity: 0.92 }}>
      <LanguageSwitcher className="mf-input text-xs" />
    </div>
  );
}

export default function App() {
  return (
    <MediFlowProvider>
      <MediFlowRouter />
      <DemoWorkflowBar />
      <SignedOutLanguagePicker />
      <ToastStack />
    </MediFlowProvider>
  );
}
