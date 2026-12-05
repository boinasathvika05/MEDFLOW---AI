import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { MediFlowProvider, useMediFlow } from './context/MediFlowContext';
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

const ToastStack: React.FC = () => {
  const { toasts, dismissToast } = useMediFlow();
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-20 lg:bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] sm:w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs font-medium bg-white ${
            t.tone === 'error'
              ? 'border-red-200 text-[#991B1B]'
              : t.tone === 'warning'
                ? 'border-amber-200 text-[#92400E]'
                : t.tone === 'info'
                  ? 'border-blue-200 text-[#0F172A]'
                  : 'border-emerald-200 text-[#166534]'
          }`}
        >
          {t.tone === 'error' || t.tone === 'warning' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : t.tone === 'info' ? (
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#2563EB]" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16A34A]" />
          )}
          <span className="flex-1 leading-snug">{t.title}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
            className="text-slate-400 hover:text-[#0F172A]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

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
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#2563EB] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-[#64748B]">Verifying Firebase session…</p>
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
