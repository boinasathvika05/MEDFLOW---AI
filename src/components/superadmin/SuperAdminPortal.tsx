import { HospitalFeatureToggles } from '../careops/EngagementModules';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Eye,
  FileCheck2,
  FileText,
  GitBranch,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import {
  HospitalApplication,
  HospitalDocumentVerificationStatus,
  HospitalVerificationDocument,
  SuperAdminTab,
} from '../../types/mediflow';
import {
  Button,
  Card,
  Drawer,
  EmptyState,
  Modal,
  SearchFilterBar,
  SegmentedTabs,
  StatCard,
  StatusLabel,
} from '../shared/UIPrimitives';
import { checkSupabaseReadOnlyHealth, SupabaseConnectivityReport } from '../../lib/supabase';
import { SecurityActivityPanel } from './SecurityActivityPanel';
import { t } from '../../i18n';

interface SuperAdminPortalProps {
  activeTab: SuperAdminTab;
  onNavigateTab: (tab: SuperAdminTab) => void;
}

export const SuperAdminPortal: React.FC<SuperAdminPortalProps> = ({
  activeTab,
  onNavigateTab,
}) => {
  const {
    state,
    session,
    approveHospitalApplication,
    rejectHospitalApplication,
    requestAdditionalHospitalDocuments,
    updateHospitalApplicationReview,
    verifyHospitalDocument,
    authorizeHospitalDocumentPreview,
    createHospitalDirect,
    setHospitalOperationalStatus,
    assignHospitalAdmin,
    activateHospitalAdminInvitation,
    revokeHospitalAdmin,
    attemptPromoteSuperAdmin,
  } = useMediFlow();

  const [search, setSearch] = useState('');
  const [appFilter, setAppFilter] = useState<string>('ALL');
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [requestDocsNote, setRequestDocsNote] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [showRequestDocsModal, setShowRequestDocsModal] = useState(false);
  const [showCreateHospitalModal, setShowCreateHospitalModal] = useState(false);
  const [showAssignAdminModal, setShowAssignAdminModal] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<HospitalVerificationDocument | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Create hospital direct form
  const [directForm, setDirectForm] = useState({
    legalName: '',
    displayName: '',
    hospitalType: 'Multi-Specialty Tertiary Hospital',
    governmentRegNumber: '',
    registrationAuthority: '',
    address: '',
    state: '',
    district: '',
    pinCode: '',
    officialEmail: '',
    officialPhone: '',
    bedCount: 150,
  });

  // Assign Hospital Admin form
  const [adminForm, setAdminForm] = useState({
    hospitalId: state.hospitals[0]?.id ?? '',
    inviteeName: '',
    email: '',
  });

  // Supabase health status
  const [supabaseHealth, setSupabaseHealth] = useState<SupabaseConnectivityReport | null>(null);
  const [serverSupabaseStatus, setServerSupabaseStatus] = useState<{
    configured: boolean;
    connected: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (activeTab === 'settings' || activeTab === 'overview') {
      void checkSupabaseReadOnlyHealth().then(setSupabaseHealth);
      void fetch('/api/supabase/health')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setServerSupabaseStatus(data);
        })
        .catch(() => null);
    }
  }, [activeTab]);

  const selectedApp: HospitalApplication | null = useMemo(
    () => state.hospitalApplications.find((a) => a.id === selectedAppId) ?? null,
    [state.hospitalApplications, selectedAppId]
  );

  const selectedAppDocs = useMemo(
    () =>
      selectedApp
        ? state.hospitalDocuments.filter((d) => d.applicationId === selectedApp.id)
        : [],
    [state.hospitalDocuments, selectedApp]
  );

  const selectedAppHistory = useMemo(
    () =>
      selectedApp
        ? state.hospitalApprovalHistory.filter((h) => h.applicationId === selectedApp.id)
        : [],
    [state.hospitalApprovalHistory, selectedApp]
  );

  const stats = useMemo(() => {
    const activeHospitals = state.hospitals.filter(
      (h) => (h.onboardingStatus ?? 'APPROVED') === 'APPROVED' && h.operationalActive !== false
    ).length;
    const suspendedHospitals = state.hospitals.filter(
      (h) => h.onboardingStatus === 'SUSPENDED' || h.operationalActive === false
    ).length;
    const pendingApps = state.hospitalApplications.filter((a) =>
      ['SUBMITTED', 'PENDING_REVIEW', 'RESUBMITTED', 'ADDITIONAL_DOCUMENTS_REQUIRED'].includes(
        a.status
      )
    ).length;
    const totalBranches = state.hospitals.reduce((acc, h) => acc + h.branches.length, 0);
    const activeAdmins = state.hospitalAdminInvitations.filter((i) => i.status === 'ACTIVE').length;
    const pendingDocs = state.hospitalDocuments.filter(
      (d) => d.verificationStatus === 'PENDING_VERIFICATION'
    ).length;
    return {
      totalHospitals: state.hospitals.length,
      activeHospitals,
      suspendedHospitals,
      pendingApps,
      totalBranches,
      activeAdmins,
      pendingDocs,
    };
  }, [state]);

  const openDocumentSecurePreview = (doc: HospitalVerificationDocument) => {
    const auth = authorizeHospitalDocumentPreview(doc.id);
    if (!auth.allowed || !auth.document) return;
    setPreviewDoc(auth.document);
  };

  const handleOpenApplication = (app: HospitalApplication) => {
    setSelectedAppId(app.id);
    setReviewerNotes(app.reviewerNotes ?? '');
    if (app.status === 'SUBMITTED' || app.status === 'RESUBMITTED') {
      updateHospitalApplicationReview(app.id, { status: 'PENDING_REVIEW' });
    }
  };

  const handleApproveSelected = async () => {
    if (!selectedApp) return;
    setBusyAction(true);
    try {
      await approveHospitalApplication(selectedApp.id, reviewerNotes);
    } finally {
      setBusyAction(false);
    }
  };

  const handleRejectSelected = () => {
    if (!selectedApp || !rejectReason.trim()) return;
    const res = rejectHospitalApplication(selectedApp.id, rejectReason);
    if (res.ok) {
      setRejectReason('');
      setShowRejectModal(false);
    }
  };

  const handleRequestDocsSelected = () => {
    if (!selectedApp || !requestDocsNote.trim()) return;
    const res = requestAdditionalHospitalDocuments(selectedApp.id, requestDocsNote);
    if (res.ok) {
      setRequestDocsNote('');
      setShowRequestDocsModal(false);
    }
  };

  const handleCreateDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      const res = await createHospitalDirect(directForm);
      if (res.ok) {
        setShowCreateHospitalModal(false);
        setDirectForm({
          legalName: '',
          displayName: '',
          hospitalType: 'Multi-Specialty Tertiary Hospital',
          governmentRegNumber: '',
          registrationAuthority: '',
          address: '',
          state: '',
          district: '',
          pinCode: '',
          officialEmail: '',
          officialPhone: '',
          bedCount: 150,
        });
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleAssignAdminSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = assignHospitalAdmin(adminForm);
    if (res.ok) {
      setShowAssignAdminModal(false);
      setAdminForm({ hospitalId: state.hospitals[0]?.id ?? '', inviteeName: '', email: '' });
    }
  };

  const filteredApplications = useMemo(() => {
    return state.hospitalApplications.filter((a) => {
      if (appFilter !== 'ALL' && a.status !== appFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        a.displayName.toLowerCase().includes(q) ||
        a.legalName.toLowerCase().includes(q) ||
        a.governmentRegNumber.toLowerCase().includes(q) ||
        a.representativeName.toLowerCase().includes(q) ||
        (a.mediflowRegNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [state.hospitalApplications, appFilter, search]);

  const filteredHospitals = useMemo(() => {
    if (!search.trim()) return state.hospitals;
    const q = search.toLowerCase();
    return state.hospitals.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        (h.mediflowRegNumber ?? '').toLowerCase().includes(q) ||
        (h.governmentRegNumber ?? '').toLowerCase().includes(q) ||
        h.city.toLowerCase().includes(q)
    );
  }, [state.hospitals, search]);

  return (
    <div className="space-y-6">
      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="mf-glass-banner rounded-2xl p-6">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#1D6FE0]">
                  {t("Waitless Turn Platform Governance · Single Owner Console")}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold text-[#0F172A] mt-1.5">
                  {t("Platform Super Admin Overview")}
                </h1>
                <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
                  {t("Owner account:")}{' '} <span className="font-mono font-semibold text-[#0F172A]">{session?.email}</span> {t("· Approve verified hospitals, issue MediFlow registration numbers (MFH-YYYY-XXXXXX), and enforce multi-tenant isolation across all partner institutions.")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() => onNavigateTab('applications')}
                >
                  <ClipboardCheck className="w-4 h-4" />
                  {t("Review Applications (")}{stats.pendingApps})
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => setShowCreateHospitalModal(true)}
                >
                  <Plus className="w-4 h-4" />
                  {t("Create Hospital")}
                </Button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={t("Registered Hospitals")}
              value={stats.totalHospitals}
              helper={`${stats.activeHospitals} active · ${stats.suspendedHospitals} suspended`}
              icon={<Building2 className="w-5 h-5" />}
              tone="blue"
            />
            <StatCard
              label={t("Pending Applications")}
              value={stats.pendingApps}
              helper={`${stats.pendingDocs} documents awaiting review`}
              icon={<FileCheck2 className="w-5 h-5" />}
              tone="amber"
            />
            <StatCard
              label={t("Active Hospital Admins")}
              value={stats.activeAdmins}
              helper={t("Verified email + MFA required")}
              icon={<UserCheck className="w-5 h-5" />}
              tone="green"
            />
            <StatCard
              label={t("Total Campus Branches")}
              value={stats.totalBranches}
              helper={`${state.platformAuditLogs.length} audit events logged`}
              icon={<GitBranch className="w-5 h-5" />}
              tone="purple"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#0F172A]">
                    {t("Pending Hospital Verification Queue")}
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {t("Unapproved hospitals remain locked out of operational modules until verified.")}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => onNavigateTab('applications')}>
                  {t("View All")}
                </Button>
              </div>
              <div className="divide-y divide-[#E2E8F0]">
                {state.hospitalApplications
                  .filter((a) => a.status !== 'APPROVED' && a.status !== 'REJECTED')
                  .map((app) => (
                    <div
                      key={app.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="text-sm font-semibold text-[#0F172A]">
                            {app.displayName}
                          </span>
                          <span className="text-xs text-[#94A3B8]">·</span>
                          <StatusLabel status={app.status} />
                        </div>
                        <p className="text-xs text-[#64748B] mt-1">
                          {t("Govt Reg:")}{' '} <span className="font-mono text-[#334155]">{app.governmentRegNumber}</span> ·{' '}
                          {app.district}, {app.state} {t("· Rep:")}{' '} {app.representativeName}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          onNavigateTab('applications');
                          handleOpenApplication(app);
                        }}
                      >
                        {t("Review Application")}
                      </Button>
                    </div>
                  ))}
                {state.hospitalApplications.filter(
                  (a) => a.status !== 'APPROVED' && a.status !== 'REJECTED'
                ).length === 0 && (
                  <p className="py-6 text-sm text-[#64748B] text-center">
                    {t("All submitted hospital applications have been reviewed.")}
                  </p>
                )}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-[#0F172A]">{t("Recent Governance Audit")}</h2>
                <Button variant="ghost" size="sm" onClick={() => onNavigateTab('audit-logs')}>
                  {t("Full Log")}
                </Button>
              </div>
              <div className="space-y-3">
                {state.platformAuditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="text-xs border-b border-[#F1F5F9] pb-2.5 last:border-0">
                    <p className="font-semibold text-[#0F172A]">{log.action.replace(/_/g, ' ')}</p>
                    <p className="text-[#475569] mt-0.5 leading-relaxed">{log.summary}</p>
                    <p className="text-[#94A3B8] mt-1 font-mono">
                      {log.actorEmail} · {new Date(log.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* REGISTERED HOSPITALS TAB */}
      {activeTab === 'hospitals' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#0F172A]">{t("Registered Hospitals")}</h1>
              <p className="text-sm text-[#64748B]">
                {t("Manage active, suspended, and directly provisioned tenant hospitals across Waitless Turn.")}
              </p>
            </div>
            <Button onClick={() => setShowCreateHospitalModal(true)}>
              <Plus className="w-4 h-4" />
              {t("Create Hospital Directly")}
            </Button>
          </div>

          <SearchFilterBar
            value={search}
            onChange={setSearch}
            placeholder={t("Search by hospital name, Waitless Turn ID (MFH-...), or Govt registration number...")}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredHospitals.map((h) => {
              const isActive = (h.onboardingStatus ?? 'APPROVED') === 'APPROVED' && h.operationalActive !== false;
              const branchCount = h.branches.length;
              const docCount = state.doctors.filter((d) => d.hospitalId === h.id).length;
              return (
                <Card key={h.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-semibold text-[#0F172A]">{h.name}</h3>
                        <span className="text-xs text-[#94A3B8]">·</span>
                        <StatusLabel status={isActive ? 'active' : 'suspended'} />
                      </div>
                      <p className="text-xs text-[#64748B] mt-0.5">{h.legalName || h.tagline}</p>
                    </div>
                    <span className="text-xs font-mono font-semibold text-[#2563EB] bg-[#EFF6FF] px-2.5 py-1 rounded-lg border border-[#BFDBFE] shrink-0">
                      {h.mediflowRegNumber || 'Legacy ID'}
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs bg-[#F8FAFC] rounded-xl p-3 border border-[#E2E8F0]">
                    <div>
                      <span className="text-[#64748B] block">{t("Internal UUID")}</span>
                      <span className="font-mono text-[#0F172A] break-all">{h.id}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">{t("Govt Registration No.")}</span>
                      <span className="font-mono text-[#0F172A]">{h.governmentRegNumber || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">{t("Primary Admin")}</span>
                      <span className="text-[#0F172A]">{h.primaryAdminEmail || 'Not assigned yet'}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">{t("Branches / Doctors")}</span>
                      <span className="text-[#0F172A] tabular-nums">
                        {branchCount} {t("branch")}{branchCount === 1 ? '' : 'es'} · {docCount} {t("doctors")}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-[#E2E8F0]">
                    <p className="text-xs font-semibold text-[#64748B] mb-1.5">{t("Paid add-ons")}</p>
                    <HospitalFeatureToggles hospitalId={h.id} />
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E2E8F0]">
                    <span className="text-xs text-[#64748B]">
                      {h.city} · {h.phone}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setAdminForm({ hospitalId: h.id, inviteeName: '', email: '' });
                          setShowAssignAdminModal(true);
                        }}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        {t("Assign Admin")}
                      </Button>
                      {isActive ? (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() =>
                            setHospitalOperationalStatus(
                              h.id,
                              'SUSPEND',
                              'Suspended by Platform Super Admin from Governance Console.'
                            )
                          }
                        >
                          {t("Suspend")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() =>
                            setHospitalOperationalStatus(
                              h.id,
                              'ACTIVATE',
                              'Reactivated by Platform Super Admin.'
                            )
                          }
                        >
                          {t("Activate")}
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* HOSPITAL APPLICATIONS TAB */}
      {activeTab === 'applications' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#0F172A]">{t("Hospital Onboarding Applications")}</h1>
              <p className="text-sm text-[#64748B]">
                {t("Inspect legal credentials, preview private documents securely, and issue MediFlow registration IDs upon approval.")}
              </p>
            </div>
          </div>

          <SearchFilterBar
            value={search}
            onChange={setSearch}
            placeholder={t("Filter applications by hospital name, legal entity, or Govt Reg No...")}
          >
            <SegmentedTabs
              activeId={appFilter}
              onChange={setAppFilter}
              options={[
                { id: 'ALL', label: t("All"), count: state.hospitalApplications.length },
                {
                  id: 'SUBMITTED',
                  label: t("Submitted"),
                  count: state.hospitalApplications.filter((a) => a.status === 'SUBMITTED').length,
                },
                {
                  id: 'PENDING_REVIEW',
                  label: t("In Review"),
                  count: state.hospitalApplications.filter((a) => a.status === 'PENDING_REVIEW').length,
                },
                {
                  id: 'ADDITIONAL_DOCUMENTS_REQUIRED',
                  label: t("Docs Needed"),
                  count: state.hospitalApplications.filter(
                    (a) => a.status === 'ADDITIONAL_DOCUMENTS_REQUIRED'
                  ).length,
                },
                {
                  id: 'APPROVED',
                  label: t("Approved"),
                  count: state.hospitalApplications.filter((a) => a.status === 'APPROVED').length,
                },
                {
                  id: 'REJECTED',
                  label: t("Rejected"),
                  count: state.hospitalApplications.filter((a) => a.status === 'REJECTED').length,
                },
              ]}
            />
          </SearchFilterBar>

          {filteredApplications.length === 0 ? (
            <EmptyState
              title={t("No matching applications")}
              description={t("Try adjusting your status filter or search query.")}
            />
          ) : (
            <Card padded={false} className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-semibold text-[#64748B]">
                    <tr>
                      <th className="px-4 py-3">{t("Hospital & Legal Name")}</th>
                      <th className="px-4 py-3">{t("Govt Reg / Waitless Turn ID")}</th>
                      <th className="px-4 py-3">{t("Representative")}</th>
                      <th className="px-4 py-3">{t("Docs")}</th>
                      <th className="px-4 py-3">{t("Status")}</th>
                      <th className="px-4 py-3 text-right">{t("Review")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredApplications.map((app) => {
                      const docs = state.hospitalDocuments.filter((d) => d.applicationId === app.id);
                      return (
                        <tr key={app.id} className="hover:bg-[#F8FAFC] transition-colors">
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-[#0F172A]">{app.displayName}</p>
                            <p className="text-xs text-[#64748B]">
                              {app.legalName} · {app.district}, {app.state}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs">
                            <p className="text-[#0F172A]">{app.governmentRegNumber}</p>
                            <p className="text-[#2563EB] mt-0.5">
                              {app.mediflowRegNumber || 'Issued after approval'}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            <p className="font-medium text-[#0F172A]">{app.representativeName}</p>
                            <p className="text-[#64748B]">{app.representativeEmail}</p>
                          </td>
                          <td className="px-4 py-3.5 text-xs tabular-nums text-[#334155]">
                            {docs.length} {t("file")}{docs.length === 1 ? '' : 's'}
                          </td>
                          <td className="px-4 py-3.5">
                            <StatusLabel status={app.status} />
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleOpenApplication(app)}
                            >
                              {t("Inspect & Decide")}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* VERIFICATION DOCUMENTS TAB */}
      {activeTab === 'documents' && (
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A]">{t("Private Verification Documents")}</h1>
            <p className="text-sm text-[#64748B]">
              {t("Stored in private non-public storage. Authorized exclusively for the Platform Super Admin.")}
            </p>
          </div>
          <SecurityActivityPanel />
          <Card padded={false} className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-semibold text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">{t("Document & Type")}</th>
                    <th className="px-4 py-3">{t("Hospital Application")}</th>
                    <th className="px-4 py-3">{t("Expiry / Version")}</th>
                    <th className="px-4 py-3">{t("Status")}</th>
                    <th className="px-4 py-3 text-right">{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {state.hospitalDocuments.map((doc) => {
                    const app = state.hospitalApplications.find((a) => a.id === doc.applicationId);
                    return (
                      <tr key={doc.id} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#0F172A]">{doc.fileName}</p>
                          <p className="text-xs text-[#64748B]">
                            {doc.documentType.replace(/_/g, ' ')} ·{' '}
                            {Math.max(1, Math.round(doc.fileSizeBytes / 1024))} {t("KB")}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-[#334155]">
                          {app?.displayName || doc.applicationId}
                        </td>
                        <td className="px-4 py-3 text-xs font-mono text-[#475569]">
                          v{doc.versionNumber} · {doc.expiryDate || 'No expiry'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusLabel status={doc.verificationStatus} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openDocumentSecurePreview(doc)}
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {t("Preview")}
                            </Button>
                            {doc.verificationStatus !== 'VERIFIED' && (
                              <Button
                                size="sm"
                                variant="success"
                                onClick={() => verifyHospitalDocument(doc.id, 'VERIFIED')}
                              >
                                {t("Verify")}
                              </Button>
                            )}
                            {doc.verificationStatus !== 'REPLACEMENT_REQUESTED' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  verifyHospitalDocument(
                                    doc.id,
                                    'REPLACEMENT_REQUESTED',
                                    'Please upload an updated legible copy.'
                                  )
                                }
                              >
                                {t("Request New")}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* BRANCHES TAB */}
      {activeTab === 'branches' && (
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A]">{t("Platform Hospital Branches")}</h1>
            <p className="text-sm text-[#64748B]">
              {t("Every branch holds its own unique UUID and human-readable branch code scoped under its parent hospital.")}
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {state.hospitals.flatMap((h) =>
              h.branches.map((b) => (
                <Card key={b.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-[#2563EB]">
                        {h.name} · {h.mediflowRegNumber || h.id}
                      </p>
                      <h3 className="text-base font-semibold text-[#0F172A] mt-0.5">{b.name}</h3>
                    </div>
                    <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#F1F5F9] text-[#0F172A]">
                      {b.code}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] mt-2">
                    {b.address}, {b.city} · {b.phone}
                  </p>
                  <p className="text-xs text-[#94A3B8] font-mono mt-2">{t("Branch UUID:")}{' '} {b.id}</p>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {/* HOSPITAL ADMINS TAB */}
      {activeTab === 'hospital-admins' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-[#0F172A]">{t("Hospital Admin Accounts")}</h1>
              <p className="text-sm text-[#64748B]">
                {t("Assign and revoke tenant-scoped Hospital Admins for approved hospitals. Verified email & MFA enrollment are mandatory.")}
              </p>
            </div>
            <Button onClick={() => setShowAssignAdminModal(true)}>
              <Plus className="w-4 h-4" />
              {t("Assign Hospital Admin")}
            </Button>
          </div>

          <Card padded={false} className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-semibold text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">{t("Administrator")}</th>
                    <th className="px-4 py-3">{t("Assigned Hospital")}</th>
                    <th className="px-4 py-3">{t("Security Verification")}</th>
                    <th className="px-4 py-3">{t("Status")}</th>
                    <th className="px-4 py-3 text-right">{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {state.hospitalAdminInvitations.map((inv) => (
                    <tr key={inv.id} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#0F172A]">{inv.inviteeName}</p>
                        <p className="text-xs text-[#64748B]">{inv.email}</p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-medium text-[#0F172A]">{inv.hospitalName}</p>
                        <p className="font-mono text-[#2563EB]">{inv.mediflowRegNumber || inv.hospitalId}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#475569]">
                        {t("Email:")}{' '} {inv.emailVerified ? 'Verified' : 'Pending'} {t("· MFA:")}{' '}
                        {inv.mfaEnrolled ? 'Enrolled' : 'Pending'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel status={inv.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {inv.status === 'PENDING' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                activateHospitalAdminInvitation({
                                  inviteToken: inv.inviteToken,
                                  emailVerified: true,
                                  mfaEnrolled: true,
                                })
                              }
                            >
                              {t("Verify Email + MFA")}
                            </Button>
                          )}
                          {inv.status !== 'REVOKED' && (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() =>
                                revokeHospitalAdmin(
                                  inv.id,
                                  'Revoked by Platform Super Admin.'
                                )
                              }
                            >
                              <UserX className="w-3.5 h-3.5" />
                              {t("Revoke")}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* ANALYTICS TAB */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A]">{t("Platform Analytics")}</h1>
            <p className="text-sm text-[#64748B]">
              {t("Cross-tenant onboarding funnel, verification throughput, and operational scale metrics.")}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label={t("Approved Hospitals")} value={stats.activeHospitals} icon={<CheckCircle2 className="w-5 h-5" />} tone="green" />
            <StatCard label={t("Total Doctors Onboarded")} value={state.doctors.length} icon={<Activity className="w-5 h-5" />} tone="blue" />
            <StatCard label={t("Registered Patients")} value={state.patients.length} icon={<UserCheck className="w-5 h-5" />} tone="purple" />
            <StatCard label={t("Active Queue Entries")} value={state.queueEntries.filter((q) => q.status === 'waiting' || q.status === 'called' || q.status === 'in-consultation').length} icon={<Building2 className="w-5 h-5" />} tone="amber" />
          </div>
          <Card>
            <h2 className="text-base font-semibold text-[#0F172A] mb-3">
              {t("Application Status Breakdown")}
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                'DRAFT',
                'SUBMITTED',
                'PENDING_REVIEW',
                'ADDITIONAL_DOCUMENTS_REQUIRED',
                'RESUBMITTED',
                'APPROVED',
                'REJECTED',
                'SUSPENDED',
              ].map((st) => {
                const count = state.hospitalApplications.filter((a) => a.status === st).length;
                return (
                  <div key={st} className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    <StatusLabel status={st} />
                    <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{count}</p>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* AUDIT LOGS TAB */}
      {activeTab === 'audit-logs' && (
        <div className="space-y-4">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A]">{t("Platform Activity & Security Audit Logs")}</h1>
            <p className="text-sm text-[#64748B]">
              {t("Immutable governance history covering hospital approvals, rejections, suspensions, admin revocations, and blocked privilege escalations.")}
            </p>
          </div>
          <Card padded={false} className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-semibold text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">{t("Timestamp")}</th>
                    <th className="px-4 py-3">{t("Action")}</th>
                    <th className="px-4 py-3">{t("Actor")}</th>
                    <th className="px-4 py-3">{t("Summary")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {state.platformAuditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3 text-xs font-mono text-[#64748B] whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-[#0F172A]">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#475569]">
                        {log.actorEmail} ({log.actorRole})
                      </td>
                      <td className="px-4 py-3 text-xs text-[#334155]">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* SETTINGS TAB */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-xl font-bold text-[#0F172A]">{t("Platform Governance & Security Settings")}</h1>
            <p className="text-sm text-[#64748B]">
              {t("Single-owner Super Admin enforcement, Supabase read-only connectivity readiness, and ID generation sequence status.")}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#0F172A]">
                    {t("Single Platform Super Admin Lock")}
                  </h2>
                  <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                    {t("Authorized owner account:")}{' '}
                    <span className="font-mono text-[#0F172A]">
                      {session?.email || 'Configured via server PLATFORM_SUPER_ADMIN_EMAIL'}
                    </span>{t(". No other user can be created or promoted to Platform Super Admin in application logic or database schema.")}
                  </p>
                  <div className="mt-4">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => attemptPromoteSuperAdmin('unauthorized-test@example.com')}
                    >
                      <ShieldAlert className="w-3.5 h-3.5 text-[#DC2626]" />
                      {t("Test Privilege Escalation Guard")}
                    </Button>
                  </div>
                </div>
              </div>
            </Card>

            <Card>
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#F0FDF4] text-[#16A34A] flex items-center justify-center shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-semibold text-[#0F172A]">
                    {t("Supabase Readiness & Safe Migration Status")}
                  </h2>
                  <p className="text-xs text-[#64748B] mt-1">
                    {t("Client check:")}{' '}
                    <span className="font-semibold text-[#0F172A]">
                      {supabaseHealth?.message || 'Checking...'}
                    </span>
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">
                    {t("Server check:")}{' '}
                    <span className="font-semibold text-[#0F172A]">
                      {serverSupabaseStatus?.message || 'Checking /api/supabase/health...'}
                    </span>
                  </p>
                  <p className="text-xs text-[#64748B] mt-2">
                    {t("Schema blueprint:")}{' '} <span className="font-mono">{t("supabase/migrations/001_mediflow_phase1_schema.sql")}</span>
                    {t(". Local demo persistence remains safely preserved until you apply the migration and configure runtime secrets.")}
                  </p>
                  <div className="mt-3">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        void checkSupabaseReadOnlyHealth().then(setSupabaseHealth);
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {t("Re-check Read-Only Health")}
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* APPLICATION REVIEW DRAWER */}
      <Drawer
        open={Boolean(selectedApp)}
        onClose={() => setSelectedAppId(null)}
        title={selectedApp?.displayName || 'Hospital Application'}
        subtitle={
          selectedApp
            ? `${selectedApp.legalName} · Govt Reg: ${selectedApp.governmentRegNumber}`
            : undefined
        }
      >
        {selectedApp && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-2 p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
              <div>
                <p className="text-xs text-[#64748B]">{t("Current Application Status")}</p>
                <StatusLabel status={selectedApp.status} className="text-sm" />
              </div>
              {selectedApp.mediflowRegNumber && (
                <div className="text-right">
                  <p className="text-xs text-[#64748B]">{t("Waitless Turn Registration ID")}</p>
                  <p className="text-sm font-mono font-bold text-[#2563EB]">
                    {selectedApp.mediflowRegNumber}
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-[#64748B] block">{t("Hospital Type")}</span>
                <span className="font-medium text-[#0F172A]">{selectedApp.hospitalType}</span>
              </div>
              <div>
                <span className="text-[#64748B] block">{t("Registration Authority")}</span>
                <span className="font-medium text-[#0F172A]">{selectedApp.registrationAuthority}</span>
              </div>
              <div className="col-span-2">
                <span className="text-[#64748B] block">{t("Address")}</span>
                <span className="font-medium text-[#0F172A]">
                  {selectedApp.address}, {selectedApp.district}, {selectedApp.state} {selectedApp.pinCode}
                </span>
              </div>
              <div>
                <span className="text-[#64748B] block">{t("Official Contact")}</span>
                <span className="font-medium text-[#0F172A]">
                  {selectedApp.officialEmail} · {selectedApp.officialPhone}
                </span>
              </div>
              <div>
                <span className="text-[#64748B] block">{t("Authorized Representative")}</span>
                <span className="font-medium text-[#0F172A]">
                  {selectedApp.representativeName} ({selectedApp.representativeDesignation})
                </span>
              </div>
            </div>

            {/* Verification Checklist */}
            <div className="border-t border-[#E2E8F0] pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2.5">
                {t("Verification Checklist")}
              </h3>
              <div className="space-y-2">
                {(
                  [
                    ['legalEntityVerified', 'Legal entity & hospital name match official registration'],
                    ['registrationNumberVerified', 'Government registration number verified with authority'],
                    ['addressVerified', 'Physical address, district, state & PIN proof confirmed'],
                    ['representativeAuthorized', 'Representative ID & board authorization letter valid'],
                    ['licencesValid', 'Clinical establishment & regulatory licences unexpired'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-2.5 text-xs text-[#334155] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedApp.checklist[key]}
                      onChange={(e) =>
                        updateHospitalApplicationReview(selectedApp.id, {
                          checklist: { [key]: e.target.checked },
                        })
                      }
                      className="rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            {/* Submitted Private Documents */}
            <div className="border-t border-[#E2E8F0] pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2.5">
                {t("Submitted Private Documents (")}{selectedAppDocs.length})
              </h3>
              <div className="space-y-2">
                {selectedAppDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0F172A] truncate">{doc.fileName}</p>
                      <div className="flex items-center gap-2 text-[11px] text-[#64748B] mt-0.5">
                        <span>{doc.documentType.replace(/_/g, ' ')}</span>
                        <span>·</span>
                        <StatusLabel status={doc.verificationStatus} />
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openDocumentSecurePreview(doc)}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {t("View")}
                      </Button>
                      {doc.verificationStatus !== 'VERIFIED' && (
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() => verifyHospitalDocument(doc.id, 'VERIFIED')}
                        >
                          {t("Verify")}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
                {selectedAppDocs.length === 0 && (
                  <p className="text-xs text-[#64748B]">{t("No documents uploaded yet.")}</p>
                )}
              </div>
            </div>

            {/* Reviewer Notes */}
            <div className="border-t border-[#E2E8F0] pt-4">
              <label className="text-xs font-semibold text-[#0F172A] block mb-1.5">
                {t("Reviewer Notes")}
              </label>
              <textarea
                rows={3}
                value={reviewerNotes}
                onChange={(e) => setReviewerNotes(e.target.value)}
                onBlur={() =>
                  updateHospitalApplicationReview(selectedApp.id, { reviewerNotes })
                }
                placeholder={t("Record verification remarks or licence check notes...")}
                className="w-full px-3 py-2 text-xs rounded-xl border border-[#CBD5E1] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            {/* Decision Buttons */}
            {selectedApp.status !== 'APPROVED' && (
              <div className="border-t border-[#E2E8F0] pt-4 flex flex-wrap items-center gap-2">
                <Button
                  variant="success"
                  disabled={busyAction}
                  onClick={handleApproveSelected}
                >
                  <ShieldCheck className="w-4 h-4" />
                  {t("Approve & Issue MFH ID")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setShowRequestDocsModal(true)}
                >
                  <FileText className="w-4 h-4" />
                  {t("Request Documents")}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => setShowRejectModal(true)}
                >
                  <XCircle className="w-4 h-4" />
                  {t("Reject")}
                </Button>
              </div>
            )}

            {/* Approval History */}
            <div className="border-t border-[#E2E8F0] pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-2.5 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" />
                {t("Approval History")}
              </h3>
              <div className="space-y-2">
                {selectedAppHistory.map((h) => (
                  <div key={h.id} className="text-xs p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="flex items-center justify-between gap-2">
                      <StatusLabel status={h.toStatus} />
                      <span className="text-[11px] font-mono text-[#94A3B8]">
                        {new Date(h.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-[#475569] mt-1">{h.notes}</p>
                    <p className="text-[11px] text-[#94A3B8] mt-0.5">{h.actorEmail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* SECURE DOCUMENT PREVIEW MODAL */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.fileName || 'Secure Document Preview'}
        subtitle={
          previewDoc
            ? `${previewDoc.documentType.replace(/_/g, ' ')} · Private Storage Key: ${previewDoc.storageKey}`
            : undefined
        }
        maxWidth="xl"
      >
        {previewDoc && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E40AF] flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              {t("Authorized Platform Super Admin private view. Public bucket access is permanently disabled.")}
            </div>
            {(() => {
              const safeDocUrl = sanitizeDisplayUrl(previewDoc.privatePreviewDataUrl, {
                allowDataImage: true,
                allowDataPdf: true,
              });
              if (!safeDocUrl) {
                return (
                  <div className="p-8 text-center rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-sm text-[#64748B]">
                    {t("Binary stored at")}{' '} <span className="font-mono">{previewDoc.storageKey}</span>.
                  </div>
                );
              }
              return previewDoc.mimeType === 'application/pdf' ? (
                <iframe
                  src={safeDocUrl}
                  title={previewDoc.fileName}
                  className="w-full h-[460px] rounded-xl border border-[#E2E8F0]"
                />
              ) : (
                <img
                  src={safeDocUrl}
                  alt={previewDoc.fileName}
                  className="max-h-[460px] mx-auto rounded-xl border border-[#E2E8F0]"
                />
              );
            })()}
          </div>
        )}
      </Modal>

      {/* REJECT APPLICATION MODAL */}
      <Modal
        open={showRejectModal}
        onClose={() => setShowRejectModal(false)}
        title={t("Reject Hospital Application")}
        subtitle={t("Provide a clear mandatory reason recorded in the approval history.")}
        maxWidth="md"
      >
        <div className="space-y-4">
          <textarea
            rows={4}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder={t("Explain why the hospital registration application cannot be approved...")}
            className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] focus:border-[#DC2626] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowRejectModal(false)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="danger"
              disabled={!rejectReason.trim()}
              onClick={handleRejectSelected}
            >
              {t("Confirm Rejection")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* REQUEST ADDITIONAL DOCUMENTS MODAL */}
      <Modal
        open={showRequestDocsModal}
        onClose={() => setShowRequestDocsModal(false)}
        title={t("Request Additional Documents")}
        subtitle={t("Specify missing certificates, renewals, or authorization letters required.")}
        maxWidth="md"
      >
        <div className="space-y-4">
          <textarea
            rows={4}
            value={requestDocsNote}
            onChange={(e) => setRequestDocsNote(e.target.value)}
            placeholder={t("e.g., Please upload the current year's Clinical Establishment Licence and notarized representative authorization letter.")}
            className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] focus:border-[#2563EB] focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowRequestDocsModal(false)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="primary"
              disabled={!requestDocsNote.trim()}
              onClick={handleRequestDocsSelected}
            >
              {t("Send Document Request")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* CREATE HOSPITAL DIRECT MODAL */}
      <Modal
        open={showCreateHospitalModal}
        onClose={() => setShowCreateHospitalModal(false)}
        title={t("Create Hospital Directly")}
        subtitle={t("Provision an approved hospital immediately with backend-generated UUID & MFH-YYYY-XXXXXX registration ID.")}
        maxWidth="lg"
      >
        <form onSubmit={handleCreateDirect} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Legal Hospital Name *")}</label>
              <input
                required
                value={directForm.legalName}
                onChange={(e) => setDirectForm({ ...directForm, legalName: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Display Name *")}</label>
              <input
                required
                value={directForm.displayName}
                onChange={(e) => setDirectForm({ ...directForm, displayName: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Govt Registration Number *")}</label>
              <input
                required
                value={directForm.governmentRegNumber}
                onChange={(e) => setDirectForm({ ...directForm, governmentRegNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Registration Authority *")}</label>
              <input
                required
                value={directForm.registrationAuthority}
                onChange={(e) => setDirectForm({ ...directForm, registrationAuthority: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Street Address *")}</label>
              <input
                required
                value={directForm.address}
                onChange={(e) => setDirectForm({ ...directForm, address: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("State *")}</label>
              <input
                required
                value={directForm.state}
                onChange={(e) => setDirectForm({ ...directForm, state: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("District / City *")}</label>
              <input
                required
                value={directForm.district}
                onChange={(e) => setDirectForm({ ...directForm, district: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Official Email *")}</label>
              <input
                required
                type="email"
                value={directForm.officialEmail}
                onChange={(e) => setDirectForm({ ...directForm, officialEmail: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Official Phone *")}</label>
              <input
                required
                value={directForm.officialPhone}
                onChange={(e) => setDirectForm({ ...directForm, officialPhone: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <Button variant="outline" onClick={() => setShowCreateHospitalModal(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={busyAction}>
              {t("Provision Hospital")}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ASSIGN HOSPITAL ADMIN MODAL */}
      <Modal
        open={showAssignAdminModal}
        onClose={() => setShowAssignAdminModal(false)}
        title={t("Assign Hospital Administrator")}
        subtitle={t("Issues a secure invitation scoped exclusively to an approved hospital. Verified email & MFA are required.")}
        maxWidth="md"
      >
        <form onSubmit={handleAssignAdminSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Approved Hospital *")}</label>
            <select
              required
              value={adminForm.hospitalId}
              onChange={(e) => setAdminForm({ ...adminForm, hospitalId: e.target.value })}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
            >
              {state.hospitals
                .filter((h) => (h.onboardingStatus ?? 'APPROVED') === 'APPROVED' && h.operationalActive !== false)
                .map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} ({h.mediflowRegNumber || h.id})
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Administrator Full Name *")}</label>
            <input
              required
              value={adminForm.inviteeName}
              onChange={(e) => setAdminForm({ ...adminForm, inviteeName: e.target.value })}
              placeholder={t("e.g. Dr. Arvind Nair")}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Official Hospital Email *")}</label>
            <input
              required
              type="email"
              value={adminForm.email}
              onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
              placeholder={t("admin@hospital-domain.org")}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
            />
          </div>
          <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {t("The invited Hospital Admin will be restricted solely to the selected hospital and cannot view or modify any other hospital on Waitless Turn.")}
            </span>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setShowAssignAdminModal(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit">{t("Send Secure Invitation")}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
