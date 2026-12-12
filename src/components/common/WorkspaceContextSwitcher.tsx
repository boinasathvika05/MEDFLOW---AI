import React, { useEffect, useState } from 'react';
import { Building2, Check, ChevronDown, GitBranch, RefreshCw, ShieldCheck } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  fetchAuthorizedContextsApi,
  switchWorkspaceContextApi,
  type AuthorizedHospitalContextDto,
} from '../../services/apiClient';
import { t } from '../../i18n';

/**
 * Module 10 — Server-Validated Hospital & Branch Context Switcher.
 *
 * Displays ONLY hospitals and branches authorized by PostgreSQL memberships.
 * Switching contexts calls POST /api/auth/switch-context, verifies permission server-side,
 * updates the active workspace context, clears stale views, and triggers scoped data refresh.
 */
export const WorkspaceContextSwitcher: React.FC = () => {
  const {
    state,
    session,
    activeHospital,
    activeBranch,
    isDemoMode,
    setActiveHospitalBranch,
    notifyToast,
  } = useMediFlow();

  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [contexts, setContexts] = useState<AuthorizedHospitalContextDto[]>([]);

  useEffect(() => {
    let active = true;
    if (!session || session.role === 'patient') return;

    if (isDemoMode) {
      // Build authorized contexts strictly from current hospital/branch scope in demo mode
      const demoHospitals =
        session.role === 'super-admin'
          ? state.hospitals
          : state.hospitals.filter((h) => !session.hospitalId || h.id === session.hospitalId);
      setContexts(
        demoHospitals.map((h) => ({
          hospitalId: h.id,
          hospitalName: h.name,
          hospitalCode: h.mediflowRegNumber || h.id.slice(0, 8),
          defaultRole:
            session.role === 'admin'
              ? 'hospital_admin'
              : session.role === 'super-admin'
                ? 'hospital_admin'
                : session.role,
          allBranchesAccess: session.role === 'admin' || session.role === 'super-admin',
          branches: h.branches
            .filter(
              (b) =>
                session.role === 'admin' ||
                session.role === 'super-admin' ||
                !session.branchId ||
                b.id === session.branchId
            )
            .map((b) => ({
              branchId: b.id,
              branchName: b.name,
              role:
                session.role === 'admin'
                  ? 'hospital_admin'
                  : session.role === 'super-admin'
                    ? 'hospital_admin'
                    : session.role,
              membershipId: `demo-${h.id}-${b.id}`,
            })),
        }))
      );
      return;
    }

    fetchAuthorizedContextsApi().then((res) => {
      if (active && res.ok && res.data?.contexts) {
        setContexts(res.data.contexts);
      }
    });

    return () => {
      active = false;
    };
  }, [session?.userId, session?.role, session?.hospitalId, session?.branchId, isDemoMode, state.hospitals]);

  const handleSelectContext = async (hospitalId: string, branchId: string | null) => {
    setSwitching(true);
    try {
      if (!isDemoMode) {
        const res = await switchWorkspaceContextApi(hospitalId, branchId);
        if (!res.ok || !res.data?.authorized) {
          notifyToast(
            res.error || 'Access denied: you are not authorized for the selected hospital or branch.',
            'error'
          );
          return;
        }
      }

      const targetHospital = state.hospitals.find((h) => h.id === hospitalId);
      const resolvedBranchId = branchId || targetHospital?.branches[0]?.id || activeBranch.id;
      setActiveHospitalBranch(hospitalId, resolvedBranchId);
      notifyToast(t("Workspace context updated and scoped to authorized branch."), 'success');
      setOpen(false);
    } finally {
      setSwitching(false);
    }
  };

  if (!session || session.role === 'patient') return null;

  const hasMultipleOptions =
    contexts.length > 1 || contexts.some((c) => c.branches.length > 1);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={switching}
        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:border-[#2563EB] text-xs font-medium text-[#0F172A] transition-colors max-w-[260px]"
        title={t("Switch authorized hospital or branch workspace")}
      >
        {switching ? (
          <RefreshCw className="w-3.5 h-3.5 text-[#2563EB] animate-spin shrink-0" />
        ) : (
          <Building2 className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
        )}
        <span className="truncate">
          {activeHospital.name} · <span className="text-slate-500">{activeBranch.code || activeBranch.name}</span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            role="listbox"
            aria-label={t("Authorized hospital and branch contexts")}
            className="absolute right-0 mt-2 w-80 mf-glass-dropdown rounded-2xl z-50 overflow-hidden"
          >
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" />
                {t("Authorized Hospital & Branch Contexts")}
              </div>
              <span className="text-[10px] font-mono text-slate-500">
                {contexts.length} {t("hospital")}{contexts.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="max-h-72 overflow-y-auto p-2 space-y-2">
              {contexts.length === 0 ? (
                <p className="text-xs text-slate-500 p-3 text-center">
                  {t("Active workspace:")}{' '} {activeHospital.name} ({activeBranch.name})
                </p>
              ) : (
                contexts.map((ctx) => (
                  <div key={ctx.hospitalId} className="rounded-xl border border-slate-100 bg-slate-50/60 p-2">
                    <div className="flex items-center justify-between gap-2 px-1.5 pb-1.5">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#0F172A] truncate">
                          {ctx.hospitalName}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          {ctx.hospitalCode} · {ctx.defaultRole.replace('_', ' ')}
                        </p>
                      </div>
                      {ctx.allBranchesAccess && (
                        <span className="text-[10px] font-semibold text-[#2563EB] shrink-0">
                          {t("All Branches")}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      {ctx.branches.length > 0 ? (
                        ctx.branches.map((br) => {
                          const isCurrent =
                            activeHospital.id === ctx.hospitalId &&
                            activeBranch.id === br.branchId;
                          return (
                            <button
                              key={br.branchId}
                              type="button"
                              disabled={switching}
                              onClick={() => handleSelectContext(ctx.hospitalId, br.branchId)}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                                isCurrent
                                  ? 'bg-[#2563EB] text-white font-semibold'
                                  : 'bg-white text-slate-700 hover:bg-[#EFF6FF] border border-slate-200/70'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 truncate">
                                <GitBranch className="w-3 h-3 shrink-0" />
                                <span className="truncate">{br.branchName}</span>
                              </span>
                              <span className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`text-[10px] ${
                                    isCurrent ? 'text-blue-100' : 'text-slate-400'
                                  }`}
                                >
                                  {br.role.replace('_', ' ')}
                                </span>
                                {isCurrent && <Check className="w-3.5 h-3.5" />}
                              </span>
                            </button>
                          );
                        })
                      ) : (
                        <button
                          type="button"
                          disabled={switching}
                          onClick={() => handleSelectContext(ctx.hospitalId, null)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs ${
                            activeHospital.id === ctx.hospitalId
                              ? 'bg-[#2563EB] text-white font-semibold'
                              : 'bg-white text-slate-700 hover:bg-[#EFF6FF] border border-slate-200/70'
                          }`}
                        >
                          <span>{t("Select Hospital")}</span>
                          {activeHospital.id === ctx.hospitalId && <Check className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {!hasMultipleOptions && (
              <div className="px-3.5 py-2 border-t border-slate-100 text-[11px] text-slate-500">
                {t("Branch access is strictly governed by your approved hospital memberships.")}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
