import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { MediFlowProvider, useMediFlow } from './context/MediFlowContext';
import { AuthFlow } from './components/auth/AuthFlow';
import {
  AdminLayout,
  DoctorLayout,
  PatientLayout,
  PharmacistLayout,
  ReceptionistLayout,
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
      className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-xs font-medium bg-white ${
            t.tone === 'error'
              ? 'border-[#FECACA] text-[#991B1B]'
              : t.tone === 'warning'
                ? 'border-[#FDE68A] text-[#92400E]'
                : t.tone === 'info'
                  ? 'border-[#DCE5E0] text-[#10211B]'
                  : 'border-[#CFE5DA] text-[#0B5D43]'
          }`}
        >
          {t.tone === 'error' || t.tone === 'warning' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : t.tone === 'info' ? (
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#0F7655]" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#0F7655]" />
          )}
          <span className="flex-1 leading-snug">{t.title}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
            className="text-[#7A8F86] hover:text-[#10211B]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

const MediFlowRouter: React.FC = () => {
  const { session } = useMediFlow();
  const [unauthRedirect, setUnauthRedirect] = useState<{
    portal?: PortalLoginTarget;
    notice?: string;
  }>({});

  // Direct URL protection for unauthenticated visits to protected portal paths
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (session) {
      setUnauthRedirect({});
      return;
    }

    const evaluateUnauthPath = () => {
      const pathname = window.location.pathname;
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
        const directLogin = parseLoginTargetFromPath(pathname);
        if (directLogin) {
          setUnauthRedirect({ portal: directLogin });
        } else {
          setUnauthRedirect({});
        }
      }
    };

    evaluateUnauthPath();
    window.addEventListener('popstate', evaluateUnauthPath);
    return () => window.removeEventListener('popstate', evaluateUnauthPath);
  }, [session]);

  if (!session) {
    return (
      <AuthFlow
        initialPortal={unauthRedirect.portal}
        authNotice={unauthRedirect.notice}
      />
    );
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
      <ToastStack />
    </MediFlowProvider>
  );
}
