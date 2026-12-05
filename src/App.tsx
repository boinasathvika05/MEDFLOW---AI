import React, { useEffect, useState } from 'react';
import { MediFlowProvider, useMediFlow } from './context/MediFlowContext';
import { AuroraBackground } from './components/ui/AuroraBackground';
import { ToastStack } from './components/ui/ToastStack';
import { AuthFlow } from './components/auth/AuthFlow';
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

const MediFlowRouter: React.FC = () => {
  const { session, authInitializing, demoDashboardOpen } = useMediFlow();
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
      const directLogin = parseLoginTargetFromPath(pathname);
      if (directLogin) {
        setUnauthRedirect({ portal: directLogin });
        return;
      }

      const decision = evaluatePortalRouteAccess(null, pathname);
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
          <div className="w-10 h-10 border-2 border-white/20 border-t-[#8B9CFF] rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-300">Verifying your secure session…</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthFlow
        initialPortal={unauthRedirect.portal}
        authNotice={unauthRedirect.notice}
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

export default function App() {
  return (
    <MediFlowProvider>
      <MediFlowRouter />
      <DemoWorkflowBar />
      <ToastStack />
    </MediFlowProvider>
  );
}
