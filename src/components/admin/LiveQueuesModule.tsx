import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Clock,
  PauseCircle,
  Play,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  Stethoscope,
  Users,
  UserX,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { getTodayISO } from '../../data/seedData';
import { ExtendedQueueStatus, QueueEntry } from '../../types/mediflow';
import {
  formatTimeShort,
  formatTimeSlot12h,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../../utils/queueCalculations';
import { DoctorAvatar, Modal, StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

export function formatWaitingDuration(checkedInAt: string, nowMs: number): string {
  const diffMin = Math.max(0, Math.round((nowMs - new Date(checkedInAt).getTime()) / 60_000));
  if (diffMin < 1) return '<1 min';
  if (diffMin < 60) return `${diffMin} min`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export interface LiveWaitingListDashboardProps {
  /** Strictly locks the dashboard to a single doctor (Doctor Portal). */
  lockedDoctorId?: string;
  /** Strictly locks the dashboard to a single hospital (Receptionist Portal). */
  lockedHospitalId?: string;
  /** Strictly locks the dashboard to a single branch (Receptionist Portal). */
  lockedBranchId?: string;
  /** Hides clinical Call/Start/Skip/Absent controls (Front Desk read-only view). */
  readOnlyClinicalActions?: boolean;
  /** Optional initial doctor filter for Admin views. */
  initialDoctorId?: string;
  /** Optional external branch filter sync. */
  externalBranchId?: string;
  /** Optional external department filter sync. */
  externalDepartmentId?: string;
  /** Optional external doctor filter sync. */
  externalDoctorId?: string;
  /** Optional callback when admin clicks a doctor row to focus controls. */
  onSelectDoctor?: (doctorId: string) => void;
  /** Hide summary cards when already shown by parent. */
  hideSummaryCards?: boolean;
}

interface WaitingRowItem {
  entry: QueueEntry;
  patientName: string;
  patientMrn: string;
  appointmentTimeLabel: string;
  doctorId: string;
  doctorName: string;
  doctorRoom: string;
  departmentId: string;
  departmentName: string;
  hospitalId: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  waitingDurationLabel: string;
  patientsAhead: number;
  queuePosition: number;
  estimatedWaitMinutes: number;
  isNextInQueue: boolean;
  canCall: boolean;
  callBlockedReason?: string;
  isPaused: boolean;
}

export const LiveWaitingListDashboard: React.FC<LiveWaitingListDashboardProps> = ({
  lockedDoctorId,
  lockedHospitalId,
  lockedBranchId,
  readOnlyClinicalActions = false,
  initialDoctorId,
  externalBranchId,
  externalDepartmentId,
  externalDoctorId,
  onSelectDoctor,
  hideSummaryCards = false,
}) => {
  const {
    state,
    session,
    callNextPatient,
    startConsultation,
    skipPatient,
    markPatientAbsent,
  } = useMediFlow();

  const enforcedHospitalId =
    lockedHospitalId ?? (session?.role === 'receptionist' ? session.hospitalId : undefined);
  const enforcedBranchId =
    lockedBranchId ?? (session?.role === 'receptionist' ? session.branchId : undefined);
  const isClinicalReadOnly = readOnlyClinicalActions || session?.role === 'receptionist';

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [hospitalFilter, setHospitalFilter] = useState<string>(enforcedHospitalId ?? 'all');
  const [branchFilter, setBranchFilter] = useState<string>(
    enforcedBranchId ?? externalBranchId ?? 'all'
  );
  const [departmentFilter, setDepartmentFilter] = useState<string>(externalDepartmentId ?? 'all');
  const [doctorFilter, setDoctorFilter] = useState<string>(
    lockedDoctorId ?? externalDoctorId ?? initialDoctorId ?? 'all'
  );
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (enforcedHospitalId) {
      setHospitalFilter(enforcedHospitalId);
    }
  }, [enforcedHospitalId]);

  useEffect(() => {
    if (enforcedBranchId) {
      setBranchFilter(enforcedBranchId);
    } else if (externalBranchId !== undefined) {
      setBranchFilter(externalBranchId);
    }
  }, [enforcedBranchId, externalBranchId]);

  useEffect(() => {
    if (externalDepartmentId !== undefined) setDepartmentFilter(externalDepartmentId);
  }, [externalDepartmentId]);

  useEffect(() => {
    if (lockedDoctorId) {
      setDoctorFilter(lockedDoctorId);
    } else if (externalDoctorId !== undefined) {
      setDoctorFilter(externalDoctorId);
    }
  }, [lockedDoctorId, externalDoctorId]);

  const isAuthorized = Boolean(
    session && (session.role === 'admin' || session.role === 'doctor' || session.role === 'receptionist')
  );
  const unauthorizedDoctorAccess = Boolean(
    session?.role === 'doctor' && lockedDoctorId && lockedDoctorId !== session.userId
  );

  // Scoped hospitals & branches authorized for current admin/doctor/receptionist
  const authorizedHospitals = useMemo(() => {
    if (!session) return [];
    const scopeHospital = enforcedHospitalId ?? session.hospitalId;
    if (scopeHospital) {
      return state.hospitals.filter((h) => h.id === scopeHospital);
    }
    return state.hospitals;
  }, [state.hospitals, session, enforcedHospitalId]);

  const effectiveHospitalId =
    enforcedHospitalId ??
    (hospitalFilter !== 'all' ? hospitalFilter : session?.hospitalId ?? 'all');

  const effectiveBranchFilter = enforcedBranchId ?? branchFilter;

  const availableBranches = useMemo(() => {
    return authorizedHospitals
      .filter((h) => effectiveHospitalId === 'all' || h.id === effectiveHospitalId)
      .flatMap((h) => h.branches.map((b) => ({ ...b, hospitalName: h.name })))
      .filter((b) => !enforcedBranchId || b.id === enforcedBranchId);
  }, [authorizedHospitals, effectiveHospitalId, enforcedBranchId]);

  const authorizedDoctors = useMemo(() => {
    if (lockedDoctorId) {
      return state.doctors.filter((d) => d.id === lockedDoctorId);
    }
    return state.doctors.filter((d) => {
      if (session?.hospitalId && d.hospitalId !== session.hospitalId) return false;
      if (effectiveHospitalId !== 'all' && d.hospitalId !== effectiveHospitalId) return false;
      if (effectiveBranchFilter !== 'all' && d.branchId !== effectiveBranchFilter) return false;
      if (departmentFilter !== 'all' && d.departmentId !== departmentFilter) return false;
      return true;
    });
  }, [
    state.doctors,
    lockedDoctorId,
    session?.hospitalId,
    effectiveHospitalId,
    effectiveBranchFilter,
    departmentFilter,
  ]);

  const scopedDoctors = useMemo(() => {
    if (lockedDoctorId) {
      return authorizedDoctors;
    }
    if (doctorFilter !== 'all') {
      return authorizedDoctors.filter((d) => d.id === doctorFilter);
    }
    return authorizedDoctors;
  }, [authorizedDoctors, lockedDoctorId, doctorFilter]);

  const scopedDoctorIdSet = useMemo(
    () => new Set(scopedDoctors.map((d) => d.id)),
    [scopedDoctors]
  );

  const today = getTodayISO();

  // Compute the 5 summary cards strictly within the active authorized scope
  const summaryStats = useMemo(() => {
    const scopedAppointmentsToday = state.appointments.filter(
      (a) =>
        a.date === today &&
        a.status !== 'cancelled' &&
        scopedDoctorIdSet.has(a.doctorId) &&
        (branchFilter === 'all' || lockedDoctorId ? true : a.branchId === branchFilter)
    );

    let waitingCount = 0;
    let consultingCount = 0;
    let completedCount = 0;
    const waitSamples: number[] = [];

    for (const doc of scopedDoctors) {
      const snap = getDoctorQueueSnapshot(state, doc.id);
      if (!snap) continue;
      waitingCount += snap.waitingEntries.length + (snap.calledEntry ? 1 : 0);
      if (snap.currentEntry) consultingCount += 1;
      completedCount += snap.completedEntries.length;

      for (const entry of snap.completedEntries) {
        if (typeof entry.actualWaitMinutes === 'number') {
          waitSamples.push(entry.actualWaitMinutes);
        }
      }
      for (const entry of snap.waitingEntries) {
        const pos = getPatientQueuePosition(state, entry.id);
        if (pos) waitSamples.push(pos.estimatedWaitMinutes);
      }
    }

    const avgWaitMinutes =
      waitSamples.length > 0
        ? Math.round(waitSamples.reduce((acc, n) => acc + n, 0) / waitSamples.length)
        : 0;

    return {
      totalAppointmentsToday: scopedAppointmentsToday.length,
      waitingPatients: waitingCount,
      currentlyConsulting: consultingCount,
      completedAppointments: completedCount,
      averageWaitingTimeMinutes: avgWaitMinutes,
    };
  }, [state, today, scopedDoctorIdSet, scopedDoctors, branchFilter, lockedDoctorId]);

  // Build ordered waiting list rows strictly sorted by actual queue order (NEVER alphabetical)
  const waitingRows = useMemo<WaitingRowItem[]>(() => {
    const rows: WaitingRowItem[] = [];

    for (const doc of scopedDoctors) {
      const snap = getDoctorQueueSnapshot(state, doc.id);
      if (!snap) continue;

      const canCallInThisQueue =
        !snap.currentEntry && !snap.calledEntry && !snap.meta.isPaused;
      const callBlockedReason = snap.meta.isPaused
        ? 'Queue is paused — resume first'
        : snap.currentEntry
          ? `Complete ${snap.currentEntry.tokenNumber} first`
          : snap.calledEntry
            ? `Start or clear ${snap.calledEntry.tokenNumber} first`
            : undefined;

      const orderedActive: QueueEntry[] = [
        ...(snap.calledEntry ? [snap.calledEntry] : []),
        ...snap.waitingEntries,
      ];

      for (const entry of orderedActive) {
        const pat = state.patients.find((p) => p.id === entry.patientId);
        const pos = getPatientQueuePosition(state, entry.id);
        const linkedAppt = entry.appointmentId
          ? state.appointments.find((a) => a.id === entry.appointmentId)
          : undefined;

        const isNextInQueue =
          entry.status === 'waiting' && snap.waitingEntries[0]?.id === entry.id;

        rows.push({
          entry,
          patientName: pat?.name ?? 'Registered Patient',
          patientMrn: pat?.mrn ?? '—',
          appointmentTimeLabel: linkedAppt
            ? formatTimeSlot12h(linkedAppt.timeSlot)
            : `Walk-in · ${formatTimeShort(entry.checkedInAt)}`,
          doctorId: doc.id,
          doctorName: doc.name,
          doctorRoom: doc.roomNumber,
          departmentId: doc.departmentId,
          departmentName: snap.department?.name ?? 'Outpatient Clinic',
          hospitalId: doc.hospitalId,
          branchId: doc.branchId,
          branchName: snap.branch?.name ?? 'Main Campus',
          branchCode: snap.branch?.code ?? 'OPD',
          waitingDurationLabel: formatWaitingDuration(entry.checkedInAt, nowMs),
          patientsAhead: pos?.patientsAhead ?? 0,
          queuePosition: pos?.queuePosition ?? 1,
          estimatedWaitMinutes: pos?.estimatedWaitMinutes ?? 0,
          isNextInQueue,
          canCall: canCallInThisQueue,
          callBlockedReason,
          isPaused: snap.meta.isPaused,
        });
      }
    }

    // Strict queue-order sort: CALLED first, then fewest patients ahead (preserves exact order within every doctor),
    // then emergency priority, then tokenSequence, then check-in timestamp.
    rows.sort((a, b) => {
      const aCalled = a.entry.status === 'called' ? 0 : 1;
      const bCalled = b.entry.status === 'called' ? 0 : 1;
      if (aCalled !== bCalled) return aCalled - bCalled;
      if (a.patientsAhead !== b.patientsAhead) return a.patientsAhead - b.patientsAhead;
      const aEmerg = a.entry.priority === 'emergency' ? 0 : 1;
      const bEmerg = b.entry.priority === 'emergency' ? 0 : 1;
      if (aEmerg !== bEmerg) return aEmerg - bEmerg;
      if (a.entry.tokenSequence !== b.entry.tokenSequence) {
        return a.entry.tokenSequence - b.entry.tokenSequence;
      }
      return new Date(a.entry.checkedInAt).getTime() - new Date(b.entry.checkedInAt).getTime();
    });

    // Apply search (patient name or token) and status filter
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== 'all') {
        const ext = row.entry.extendedStatus;
        if (statusFilter === 'CALLED' && row.entry.status !== 'called') return false;
        if (statusFilter === 'APPROACHING' && ext !== 'APPROACHING') return false;
        if (statusFilter === 'WAITING' && ext !== 'WAITING' && ext !== 'CHECKED_IN') return false;
        if (statusFilter === 'PAUSED' && ext !== 'PAUSED') return false;
      }
      if (!q) return true;
      return (
        row.patientName.toLowerCase().includes(q) ||
        row.entry.tokenNumber.toLowerCase().includes(q) ||
        row.patientMrn.toLowerCase().includes(q)
      );
    });
  }, [scopedDoctors, state, nowMs, searchQuery, statusFilter]);

  const handleManualRefresh = () => {
    setIsRefreshing(true);
    setNowMs(Date.now());
    window.setTimeout(() => setIsRefreshing(false), 220);
  };

  const hasActiveFilters =
    (!lockedDoctorId &&
      ((!enforcedHospitalId && hospitalFilter !== 'all') ||
        (!enforcedBranchId && branchFilter !== 'all') ||
        departmentFilter !== 'all' ||
        doctorFilter !== 'all')) ||
    statusFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    if (!lockedDoctorId) {
      if (!enforcedHospitalId) setHospitalFilter('all');
      if (!enforcedBranchId) setBranchFilter('all');
      setDepartmentFilter('all');
      setDoctorFilter('all');
    }
    setStatusFilter('all');
    setSearchQuery('');
  };

  if (!isAuthorized || unauthorizedDoctorAccess) {
    return (
      <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-5 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
        <div>
          <h3 className="text-sm font-semibold text-[#991B1B]">
            {t("Unauthorized Queue View")}
          </h3>
          <p className="text-xs text-[#7F1D1D] mt-1">
            {t("Live waiting lists are restricted to authorized hospital administrators and assigned doctors.")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 5 Prominent Summary Cards */}
      {!hideSummaryCards && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Total Appointments Today")}</span>
              <CalendarCheck className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              {summaryStats.totalAppointmentsToday}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Scheduled active visits")}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Waiting Patients")}</span>
              <Users className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#0F7655] tabular-nums mt-1.5">
              {summaryStats.waitingPatients}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Checked-in in live queue")}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Currently Consulting")}</span>
              <Stethoscope className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              {summaryStats.currentlyConsulting}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Active in room now")}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Completed Appointments")}</span>
              <CheckCircle2 className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              {summaryStats.completedAppointments}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Finished today")}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4 col-span-2 sm:col-span-1">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Average Waiting Time")}</span>
              <Clock className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              ~{summaryStats.averageWaitingTimeMinutes}{' '}
              <span className="text-sm font-normal text-[#546860]">{t("min")}</span>
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Live queue average")}</p>
          </div>
        </div>
      )}

      {/* Prominent Live Waiting List Table */}
      <section className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E8EFEA] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#10211B]">
                {t("Live Waiting List (")}{waitingRows.length})
              </h2>
              <span className="text-xs font-mono text-[#0F7655] tabular-nums">
                {t("· Queue Order")}
              </span>
            </div>
            <p className="text-xs text-[#546860] mt-0.5">
              {lockedDoctorId
                ? 'Strictly scoped to your assigned queue · Waiting durations and estimates update automatically'
                : 'Authorized hospital & branch queues · Each doctor maintains an independent queue sequence'}
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#546860]">
            <span className="font-mono tabular-nums">
              {t("Updated")}{' '} {formatTimeShort(state.lastUpdated)}
            </span>
            <button
              type="button"
              onClick={handleManualRefresh}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DCE5E0] bg-white hover:bg-[#F6F9F7] text-[#10211B] font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#0F7655] ${isRefreshing ? 'animate-spin' : ''}`} />
              {t("Refresh")}
            </button>
          </div>
        </div>

        {/* Search & Multi-Scope Filter Toolbar */}
        <div className="px-5 py-3 bg-[#FAFDFB] border-b border-[#E8EFEA] flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Search patient name or token (e.g. A-024)...")}
              aria-label={t("Search waiting list by patient name or queue token")}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#DCE5E0] rounded-lg text-[#10211B] focus:outline-none focus:border-[#0F7655]"
            />
          </div>

          {!lockedDoctorId && (
            <>
              {!enforcedHospitalId && authorizedHospitals.length > 1 && (
                <select
                  aria-label={t("Filter waiting list by hospital")}
                  value={hospitalFilter}
                  onChange={(e) => {
                    setHospitalFilter(e.target.value);
                    setBranchFilter('all');
                    setDoctorFilter('all');
                  }}
                  className="px-2.5 py-1.5 text-xs bg-white border border-[#DCE5E0] rounded-lg text-[#10211B] font-medium"
                >
                  <option value="all">{t("All Hospitals")}</option>
                  {authorizedHospitals.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              )}

              {!enforcedBranchId && (
                <select
                  aria-label={t("Filter waiting list by branch")}
                  value={branchFilter}
                  onChange={(e) => {
                    setBranchFilter(e.target.value);
                    setDoctorFilter('all');
                  }}
                  className="px-2.5 py-1.5 text-xs bg-white border border-[#DCE5E0] rounded-lg text-[#10211B] font-medium"
                >
                  <option value="all">{t("All Branches (")}{availableBranches.length})</option>
                  {availableBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label={t("Filter waiting list by department")}
                value={departmentFilter}
                onChange={(e) => {
                  setDepartmentFilter(e.target.value);
                  setDoctorFilter('all');
                }}
                className="px-2.5 py-1.5 text-xs bg-white border border-[#DCE5E0] rounded-lg text-[#10211B] font-medium"
              >
                <option value="all">{t("All Departments (")}{state.departments.length})</option>
                {state.departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>

              <select
                aria-label={t("Filter waiting list by doctor")}
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-[#DCE5E0] rounded-lg text-[#10211B] font-medium"
              >
                <option value="all">{t("All Doctors (")}{authorizedDoctors.length})</option>
                {authorizedDoctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name}
                  </option>
                ))}
              </select>
            </>
          )}

          <select
            aria-label={t("Filter waiting list by queue status")}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-[#DCE5E0] rounded-lg text-[#10211B] font-medium"
          >
            <option value="all">{t("All Active Statuses")}</option>
            <option value="CALLED">{t("Called")}</option>
            <option value="APPROACHING">{t("Approaching")}</option>
            <option value="WAITING">{t("Waiting")}</option>
            <option value="PAUSED">{t("Paused")}</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="text-xs font-semibold text-[#0F7655] hover:underline ml-auto"
            >
              {t("Reset Filters")}
            </button>
          )}
        </div>

        {/* Loading Skeleton State */}
        {isRefreshing ? (
          <div className="p-5 space-y-3" aria-busy="true" aria-label={t("Refreshing live waiting list")}>
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-11 rounded-lg bg-[#EEF4F0] animate-pulse"
              />
            ))}
          </div>
        ) : waitingRows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Users className="w-7 h-7 text-[#94A89F] mx-auto" />
            <p className="text-sm font-semibold text-[#10211B]">
              {t("No waiting patients match the current view")}
            </p>
            <p className="text-xs text-[#546860] max-w-md mx-auto">
              {t("Checked-in appointments and registered walk-ins appear here automatically in exact doctor queue order.")}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
              >
                {t("Clear Filters")}
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop 10-Column Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E8EFEA] text-[11px] font-semibold uppercase tracking-wider text-[#546860] bg-[#FAFDFB]">
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Queue Token")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Patient Name")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Appointment Time")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Doctor")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Department")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Waiting Duration")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Patients Ahead")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Est. Waiting Time")}</th>
                    <th className="py-3 px-3.5 whitespace-nowrap">{t("Current Status")}</th>
                    <th className="py-3 px-3.5 text-right whitespace-nowrap">{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECF2EE] text-sm">
                  {waitingRows.map((row) => {
                    const isCalled = row.entry.status === 'called';
                    return (
                      <tr
                        key={row.entry.id}
                        className={`transition-colors ${
                          isCalled
                            ? 'bg-[#ECF6F2]/70 border-l-2 border-l-[#0F7655]'
                            : row.isNextInQueue
                              ? 'bg-[#F7FBF9] border-l-2 border-l-[#0F7655]/70 hover:bg-[#F0F7F4]'
                              : 'hover:bg-[#FAFDFB]'
                        }`}
                      >
                        {/* 1. Queue Token */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-[#0F7655] tabular-nums">
                              {row.entry.tokenNumber}
                            </span>
                            {row.isNextInQueue && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0F7655]">
                                {t("· Next")}
                              </span>
                            )}
                            {row.entry.priority === 'emergency' && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[#B91C1C]">
                                {t("· Urgent")}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 2. Patient Name (no unrelated medical info) */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <div className="font-semibold text-[#10211B]">{row.patientName}</div>
                          <div className="text-[11px] font-mono text-[#647870]">
                            {row.patientMrn}
                          </div>
                        </td>

                        {/* 3. Appointment Time */}
                        <td className="py-3 px-3.5 font-mono text-xs text-[#10211B] tabular-nums whitespace-nowrap">
                          {row.appointmentTimeLabel}
                        </td>

                        {/* 4. Doctor */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          {onSelectDoctor && !lockedDoctorId ? (
                            <button
                              type="button"
                              onClick={() => onSelectDoctor(row.doctorId)}
                              className="text-left group"
                            >
                              <div className="text-xs font-semibold text-[#10211B] group-hover:text-[#0F7655]">
                                {row.doctorName}
                              </div>
                              <div className="text-[11px] text-[#647870]">{row.doctorRoom}</div>
                            </button>
                          ) : (
                            <div>
                              <div className="text-xs font-semibold text-[#10211B]">
                                {row.doctorName}
                              </div>
                              <div className="text-[11px] text-[#647870]">{row.doctorRoom}</div>
                            </div>
                          )}
                        </td>

                        {/* 5. Department */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <div className="text-xs font-medium text-[#10211B]">
                            {row.departmentName}
                          </div>
                          <div className="text-[11px] text-[#647870]">{row.branchName}</div>
                        </td>

                        {/* 6. Waiting Duration */}
                        <td className="py-3 px-3.5 font-mono text-xs font-semibold text-[#10211B] tabular-nums whitespace-nowrap">
                          {row.waitingDurationLabel}
                        </td>

                        {/* 7. Patients Ahead */}
                        <td className="py-3 px-3.5 font-mono text-xs font-bold text-[#10211B] tabular-nums whitespace-nowrap">
                          {row.patientsAhead}
                        </td>

                        {/* 8. Estimated Waiting Time */}
                        <td className="py-3 px-3.5 font-mono text-xs text-[#3C5048] tabular-nums whitespace-nowrap">
                          {isCalled ? 'Ready now' : `~${row.estimatedWaitMinutes} min`}
                        </td>

                        {/* 9. Current Status */}
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <StatusLabel status={row.entry.extendedStatus as ExtendedQueueStatus} />
                        </td>

                        {/* 10. Actions */}
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          {isClinicalReadOnly ? (
                            <span className="text-[11px] font-medium text-[#546860]">
                              {isCalled ? 'Called to Room' : 'Doctor Room Action'}
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              {isCalled ? (
                                <button
                                  type="button"
                                  onClick={() => startConsultation(row.doctorId, row.entry.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                                >
                                  <Play className="w-3 h-3" />
                                  {t("Start")}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!row.canCall}
                                  title={row.callBlockedReason ?? 'Call patient to consultation room'}
                                  onClick={() => callNextPatient(row.doctorId, row.entry.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg"
                                >
                                  <BellRing className="w-3 h-3" />
                                  {t("Call")}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => skipPatient(row.doctorId, row.entry.id)}
                                title={t("Skip patient")}
                                className="p-1.5 rounded-lg text-[#546860] hover:text-[#B45309] hover:bg-[#FEF3C7]/60"
                              >
                                <SkipForward className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => markPatientAbsent(row.doctorId, row.entry.id)}
                                title={t("Mark absent / no-show")}
                                className="p-1.5 rounded-lg text-[#546860] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60"
                              >
                                <UserX className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Readable Card Layout */}
            <div className="md:hidden divide-y divide-[#ECF2EE]">
              {waitingRows.map((row) => {
                const isCalled = row.entry.status === 'called';
                return (
                  <div
                    key={row.entry.id}
                    className={`p-4 space-y-2.5 ${
                      isCalled
                        ? 'bg-[#ECF6F2]/60 border-l-2 border-l-[#0F7655]'
                        : row.isNextInQueue
                          ? 'bg-[#F7FBF9] border-l-2 border-l-[#0F7655]/70'
                          : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-base font-bold text-[#0F7655] tabular-nums">
                            {row.entry.tokenNumber}
                          </span>
                          {row.isNextInQueue && (
                            <span className="text-[10px] font-bold uppercase text-[#0F7655]">
                              {t("· Next")}
                            </span>
                          )}
                          <StatusLabel status={row.entry.extendedStatus} />
                        </div>
                        <p className="text-sm font-semibold text-[#10211B] mt-0.5">
                          {row.patientName}{' '}
                          <span className="text-xs font-mono font-normal text-[#647870]">
                            ({row.patientMrn})
                          </span>
                        </p>
                      </div>
                      <span className="font-mono text-xs text-[#3C5048] tabular-nums">
                        {row.appointmentTimeLabel}
                      </span>
                    </div>

                    <div className="text-xs text-[#546860] flex flex-wrap gap-x-2 gap-y-0.5">
                      <span className="font-medium text-[#10211B]">{row.doctorName}</span>
                      <span>·</span>
                      <span>{row.departmentName}</span>
                      <span>·</span>
                      <span>{row.branchName}</span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
                      <div className="bg-[#F6F9F7] rounded-lg px-2.5 py-1.5">
                        <span className="block text-[10px] text-[#647870]">{t("Waited")}</span>
                        <span className="font-mono font-semibold text-[#10211B] tabular-nums">
                          {row.waitingDurationLabel}
                        </span>
                      </div>
                      <div className="bg-[#F6F9F7] rounded-lg px-2.5 py-1.5">
                        <span className="block text-[10px] text-[#647870]">{t("Ahead")}</span>
                        <span className="font-mono font-semibold text-[#10211B] tabular-nums">
                          {row.patientsAhead}
                        </span>
                      </div>
                      <div className="bg-[#F6F9F7] rounded-lg px-2.5 py-1.5">
                        <span className="block text-[10px] text-[#647870]">{t("Est. Wait")}</span>
                        <span className="font-mono font-semibold text-[#0F7655] tabular-nums">
                          {isCalled ? 'Ready' : `~${row.estimatedWaitMinutes}m`}
                        </span>
                      </div>
                    </div>

                    {!isClinicalReadOnly && (
                      <div className="flex items-center gap-2 pt-1">
                        {isCalled ? (
                          <button
                            type="button"
                            onClick={() => startConsultation(row.doctorId, row.entry.id)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0F7655] rounded-lg"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {t("Start Consultation")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!row.canCall}
                            onClick={() => callNextPatient(row.doctorId, row.entry.id)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] disabled:opacity-40 rounded-lg"
                          >
                            <BellRing className="w-3.5 h-3.5" />
                            {t("Call Patient")}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => skipPatient(row.doctorId, row.entry.id)}
                          className="px-3 py-2 text-xs font-semibold text-[#B45309] border border-[#DCE5E0] rounded-lg"
                        >
                          {t("Skip")}
                        </button>
                        <button
                          type="button"
                          onClick={() => markPatientAbsent(row.doctorId, row.entry.id)}
                          className="px-3 py-2 text-xs font-semibold text-[#B91C1C] border border-[#DCE5E0] rounded-lg"
                        >
                          {t("Absent")}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
};

export const LiveQueuesModule: React.FC<{
  lockedDoctorId?: string;
}> = ({ lockedDoctorId }) => {
  const {
    state,
    session,
    setSelectedDoctorId,
    callNextPatient,
    startConsultation,
    completeConsultation,
    skipPatient,
    markPatientAbsent,
    pauseQueue,
    resumeQueue,
    reportDoctorDelay,
  } = useMediFlow();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [branchFilter, setBranchFilter] = useState<string>('all');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Scope visible doctors strictly to authorized hospital (or locked doctor in Doctor Portal)
  const authorizedDoctors = useMemo(() => {
    if (lockedDoctorId) {
      return state.doctors.filter((d) => d.id === lockedDoctorId);
    }
    const byHospital = session?.hospitalId
      ? state.doctors.filter((d) => d.hospitalId === session.hospitalId)
      : state.doctors;
    if (branchFilter === 'all') return byHospital;
    return byHospital.filter((d) => d.branchId === branchFilter);
  }, [state.doctors, lockedDoctorId, session?.hospitalId, branchFilter]);

  const authorizedHospital = useMemo(
    () =>
      state.hospitals.find((h) => h.id === (session?.hospitalId ?? state.activeHospitalId)) ??
      state.hospitals[0],
    [state.hospitals, session?.hospitalId, state.activeHospitalId]
  );

  const activeDoctorId =
    lockedDoctorId ??
    (authorizedDoctors.some((d) => d.id === state.selectedDoctorId)
      ? state.selectedDoctorId
      : authorizedDoctors[0]?.id ?? '');

  const snapshot = activeDoctorId ? getDoctorQueueSnapshot(state, activeDoctorId) : null;

  const [delayModalOpen, setDelayModalOpen] = useState(false);
  const [delayMinutes, setDelayMinutes] = useState(15);
  const [delayReason, setDelayReason] = useState('Extended patient evaluation');

  const handleReportDelay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoctorId) return;
    reportDoctorDelay(activeDoctorId, Number(delayMinutes), delayReason);
    setDelayModalOpen(false);
  };

  const canCallSomeone =
    Boolean(snapshot) &&
    !snapshot!.currentEntry &&
    !snapshot!.calledEntry &&
    !snapshot!.meta.isPaused;

  return (
    <div className="space-y-6">
      {!lockedDoctorId && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#546860]">
              {t("Independent Doctor Queues · Scoped by Hospital, Branch, Doctor & Session")}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
              {t("Live Queue Management")}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {authorizedHospital && authorizedHospital.branches.length > 1 && (
              <select
                aria-label={t("Filter queues by hospital branch")}
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-[#DCE5E0] rounded-lg text-[#10211B]"
              >
                <option value="all">{t("All Branches (")}{authorizedHospital.name})</option>
                {authorizedHospital.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            {snapshot && (
              <div className="text-xs font-mono text-[#546860] tabular-nums">
                {t("Last updated:")}{' '} {formatTimeShort(snapshot.meta.lastUpdated)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Prominent 5 Summary Cards + 10-Column Live Waiting List Table */}
      <LiveWaitingListDashboard
        lockedDoctorId={lockedDoctorId}
        externalBranchId={!lockedDoctorId ? branchFilter : undefined}
        onSelectDoctor={!lockedDoctorId ? (docId) => setSelectedDoctorId(docId) : undefined}
      />

      {/* Doctor Queue Selector Strip (when in Admin mode) */}
      {!lockedDoctorId && (
        <div className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#546860]">
            {t("Select Doctor Queue for Room Controls")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
            {authorizedDoctors.map((doc) => {
              const snap = getDoctorQueueSnapshot(state, doc.id);
              const dept = state.departments.find((d) => d.id === doc.departmentId);
              const isSelected = doc.id === activeDoctorId;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedDoctorId(doc.id)}
                  className={`text-left p-3 rounded-xl border transition-colors ${
                    isSelected
                      ? 'bg-[#0F7655] text-white border-[#0F7655]'
                      : 'bg-white text-[#10211B] border-[#E2EAE6] hover:border-[#0F7655]'
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{doc.name}</div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      isSelected ? 'text-[#CBEFE1]' : 'text-[#647870]'
                    }`}
                  >
                    {dept?.name} · {snap?.branch?.code ?? 'OPD'}
                  </div>
                  <div className="mt-2 flex items-center justify-between font-mono text-xs tabular-nums">
                    <span>
                      {snap?.currentEntry
                        ? snap.currentEntry.tokenNumber
                        : snap?.calledEntry
                          ? `Call ${snap.calledEntry.tokenNumber}`
                          : 'Idle'}
                    </span>
                    <span className={isSelected ? 'text-[#CBEFE1]' : 'text-[#546860]'}>
                      {snap?.waitingEntries.length ?? 0} {t("wait")}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {snapshot && (
        <div className="space-y-6">
          {/* Active Doctor Header + All Queue Controls */}
          <section className="bg-white border border-[#E2EAE6] rounded-xl p-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#E8EFEA]">
              <div className="flex items-center gap-3.5">
                <DoctorAvatar
                  name={snapshot.doctor.name}
                  avatarUrl={snapshot.doctor.avatarUrl}
                  monogramBg={snapshot.doctor.monogramBg}
                  size="lg"
                />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-[#10211B]">{snapshot.doctor.name}</h2>
                    <span className="text-[#B8C7C0]">·</span>
                    <StatusLabel
                      status={snapshot.meta.isPaused ? 'paused' : snapshot.doctor.availability}
                    />
                  </div>
                  <div className="text-xs text-[#546860] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="inline-flex items-center gap-1 font-medium text-[#10211B]">
                      <Building2 className="w-3 h-3 text-[#0F7655]" />
                      {snapshot.hospital?.name} ({snapshot.branch?.name})
                    </span>
                    <span>·</span>
                    <span>{snapshot.department?.name}</span>
                    <span>·</span>
                    <span>{snapshot.doctor.roomNumber}</span>
                    <span>·</span>
                    <span className="font-mono text-[#0F7655]">{snapshot.sessionLabel}</span>
                  </div>
                  <div className="text-xs text-[#546860] mt-1 flex flex-wrap items-center gap-x-2">
                    <span className="font-mono tabular-nums">
                      {t("Dynamic pace: ~")}{snapshot.effectiveConsultationMinutes} {t("min/patient (baseline")}{' '}
                      {snapshot.doctor.consultationDuration}m)
                    </span>
                    {snapshot.meta.delayMinutes > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#B45309] font-semibold font-mono tabular-nums">
                          +{snapshot.meta.delayMinutes}{t("m delay (")}{snapshot.meta.delayReason})
                        </span>
                      </>
                    )}
                    {snapshot.meta.isPaused && (
                      <>
                        <span>·</span>
                        <span className="text-[#B45309] font-semibold">
                          {t("Paused:")}{' '} {snapshot.meta.pauseReason ?? 'Temporary hold'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Primary Queue Action Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {snapshot.currentEntry ? (
                  <button
                    type="button"
                    onClick={() => completeConsultation(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {t("Complete Consultation")}
                  </button>
                ) : snapshot.calledEntry ? (
                  <button
                    type="button"
                    onClick={() =>
                      startConsultation(snapshot.doctor.id, snapshot.calledEntry!.id)
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Stethoscope className="w-4 h-4" />
                    {t("Start Consultation (")}{snapshot.calledEntry.tokenNumber})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={snapshot.waitingEntries.length === 0 || snapshot.meta.isPaused}
                    onClick={() => callNextPatient(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                  >
                    <BellRing className="w-4 h-4" />
                    {t("Call Next Patient")}
                  </button>
                )}

                {snapshot.meta.isPaused ? (
                  <button
                    type="button"
                    onClick={() => resumeQueue(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg whitespace-nowrap"
                  >
                    <PlayCircle className="w-4 h-4" />
                    {t("Resume Queue")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => pauseQueue(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#B45309] bg-[#FEF3C7]/70 hover:bg-[#FEF3C7] rounded-lg whitespace-nowrap"
                  >
                    <PauseCircle className="w-4 h-4" />
                    {t("Pause Queue")}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setDelayMinutes(snapshot.meta.delayMinutes > 0 ? 0 : 15);
                    setDelayReason(snapshot.meta.delayReason ?? 'Extended patient evaluation');
                    setDelayModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#10211B] bg-white border border-[#D4DFD9] hover:border-[#0F7655] rounded-lg whitespace-nowrap"
                >
                  <Clock className="w-4 h-4 text-[#B45309]" />
                  {snapshot.meta.delayMinutes > 0 ? 'Update Delay' : 'Report Delay'}
                </button>
              </div>
            </div>

            {/* Active Consultation vs Called / Next Patient Split */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5">
              {/* Now Serving / In Consultation */}
              <div className="p-4 bg-[#F6F9F7] border border-[#DCE5E0] rounded-xl">
                <div className="flex items-center justify-between text-xs text-[#546860]">
                  <span className="font-semibold">{t("In Consultation")}</span>
                  <span className="font-mono tabular-nums">
                    {snapshot.currentEntry?.startedAt
                      ? `Started ${formatTimeShort(snapshot.currentEntry.startedAt)}`
                      : 'Room Open'}
                  </span>
                </div>

                {snapshot.currentEntry ? (() => {
                  const pat = state.patients.find(
                    (p) => p.id === snapshot.currentEntry?.patientId
                  );
                  return (
                    <div className="mt-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-3xl font-mono font-bold tabular-nums text-[#0F7655]">
                            {snapshot.currentEntry.tokenNumber}
                          </span>
                          <StatusLabel status={snapshot.currentEntry.extendedStatus} />
                        </div>
                        <div className="text-base font-semibold text-[#10211B] mt-1">
                          {pat?.name ?? 'Patient'}
                        </div>
                        <div className="text-xs text-[#546860] mt-0.5">
                          {pat?.mrn} ·{' '}
                          {snapshot.currentEntry.type === 'walk-in' ? 'Walk-in' : 'Appointment'} ·{' '}
                          {snapshot.currentEntry.reason}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => completeConsultation(snapshot.doctor.id)}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg whitespace-nowrap shrink-0"
                      >
                        {t("Complete Consultation")}
                      </button>
                    </div>
                  );
                })() : (
                  <div className="mt-3 py-3 text-sm text-[#546860]">
                    {snapshot.calledEntry
                      ? `Queue ${snapshot.calledEntry.tokenNumber} has been called. Click Start Consultation once the patient enters ${snapshot.doctor.roomNumber}.`
                      : 'Consultation room is open. Call the next waiting patient explicitly to begin.'}
                  </div>
                )}
              </div>

              {/* Called Patient (explicit step before Start Consultation) OR Next Patient in Line */}
              {snapshot.calledEntry ? (() => {
                const calledPat = state.patients.find(
                  (p) => p.id === snapshot.calledEntry?.patientId
                );
                return (
                  <div className="p-4 bg-[#ECF6F2] border border-[#0F7655] rounded-xl">
                    <div className="flex items-center justify-between text-xs text-[#0B5D43]">
                      <span className="font-semibold flex items-center gap-1.5">
                        <BellRing className="w-3.5 h-3.5" />
                        {t("Called Patient — Awaiting Entry")}
                      </span>
                      <span className="font-mono tabular-nums">
                        {t("Called")}{' '}
                        {snapshot.calledEntry.calledAt
                          ? formatTimeShort(snapshot.calledEntry.calledAt)
                          : 'Now'}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-3xl font-mono font-bold tabular-nums text-[#0F7655]">
                            {snapshot.calledEntry.tokenNumber}
                          </span>
                          <StatusLabel status="CALLED" />
                        </div>
                        <div className="text-base font-semibold text-[#10211B] mt-1">
                          {calledPat?.name ?? 'Patient'}
                        </div>
                        <div className="text-xs text-[#3C5048] mt-0.5">
                          {snapshot.calledEntry.type === 'walk-in' ? 'Walk-in' : 'Appointment'} {t("· Waited")}{' '} {formatWaitingDuration(snapshot.calledEntry.checkedInAt, nowMs)}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            startConsultation(snapshot.doctor.id, snapshot.calledEntry!.id)
                          }
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          {t("Start Consultation")}
                        </button>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              skipPatient(snapshot.doctor.id, snapshot.calledEntry!.id)
                            }
                            className="flex-1 px-2.5 py-1 text-xs font-semibold text-[#B45309] bg-white border border-[#DCE5E0] hover:bg-[#FFFBEB] rounded-lg whitespace-nowrap"
                          >
                            {t("Skip")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              markPatientAbsent(snapshot.doctor.id, snapshot.calledEntry!.id)
                            }
                            className="flex-1 px-2.5 py-1 text-xs font-semibold text-[#B91C1C] bg-white border border-[#DCE5E0] hover:bg-[#FEF2F2] rounded-lg whitespace-nowrap"
                          >
                            {t("No-Show")}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })() : (
                <div className="p-4 bg-white border border-[#E2EAE6] rounded-xl">
                  <div className="flex items-center justify-between text-xs text-[#546860]">
                    <span className="font-semibold">{t("Next Patient in Line")}</span>
                    <span className="font-mono tabular-nums">
                      {snapshot.waitingEntries.length} {t("waiting ·")}{' '} {snapshot.completedEntries.length}{' '}
                      {t("completed")}
                    </span>
                  </div>

                  {snapshot.nextEntry ? (() => {
                    const nextPat = state.patients.find(
                      (p) => p.id === snapshot.nextEntry?.patientId
                    );
                    const pos = getPatientQueuePosition(state, snapshot.nextEntry.id);
                    return (
                      <div className="mt-3 flex items-center justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-3xl font-mono font-bold tabular-nums text-[#10211B]">
                              {snapshot.nextEntry.tokenNumber}
                            </span>
                            <StatusLabel status={snapshot.nextEntry.extendedStatus} />
                          </div>
                          <div className="text-base font-semibold text-[#10211B] mt-1">
                            {nextPat?.name ?? 'Patient'}
                          </div>
                          <div className="text-xs text-[#546860] mt-0.5">
                            {t("Est. wait:")}{' '}
                            <span className="font-mono tabular-nums">
                              ~{pos?.estimatedWaitMinutes ?? 0} {t("min")}
                            </span>{' '}
                            {t("· Waited")}{' '} {formatWaitingDuration(snapshot.nextEntry.checkedInAt, nowMs)}
                          </div>
                        </div>
                        <div className="flex flex-col gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={!canCallSomeone}
                            onClick={() =>
                              callNextPatient(snapshot.doctor.id, snapshot.nextEntry!.id)
                            }
                            className="px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg whitespace-nowrap"
                          >
                            {t("Call Next Patient")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              skipPatient(snapshot.doctor.id, snapshot.nextEntry!.id)
                            }
                            className="px-3 py-1.5 text-xs font-medium text-[#546860] hover:text-[#B45309] rounded-lg whitespace-nowrap"
                          >
                            {t("Skip Patient")}
                          </button>
                        </div>
                      </div>
                    );
                  })() : (
                    <div className="mt-3 py-3 text-sm text-[#546860]">
                      {t("No waiting patients in queue. Checked-in appointments or walk-ins will appear here automatically.")}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Skipped / No-Show & Completed Summary Split */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E8EFEA]">
                <h3 className="text-sm font-semibold text-[#10211B]">
                  {t("Skipped & No-Show (")}{snapshot.skippedEntries.length + snapshot.absentEntries.length})
                </h3>
              </div>
              <div className="divide-y divide-[#ECF2EE]">
                {snapshot.skippedEntries.length + snapshot.absentEntries.length === 0 ? (
                  <div className="p-5 text-xs text-[#647870]">{t("No skipped or no-show entries.")}</div>
                ) : (
                  [...snapshot.skippedEntries, ...snapshot.absentEntries].map((entry) => {
                    const pat = state.patients.find((p) => p.id === entry.patientId);
                    return (
                      <div
                        key={entry.id}
                        className="px-5 py-3 flex items-center justify-between gap-2 text-sm"
                      >
                        <div>
                          <span className="font-mono font-semibold text-[#10211B]">
                            {entry.tokenNumber}
                          </span>{' '}
                          · {pat?.name} · <StatusLabel status={entry.extendedStatus} />
                        </div>
                        {entry.status === 'skipped' && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!canCallSomeone}
                              onClick={() => callNextPatient(snapshot.doctor.id, entry.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-40 rounded-lg"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {t("Call Again")}
                            </button>
                            <button
                              type="button"
                              onClick={() => markPatientAbsent(snapshot.doctor.id, entry.id)}
                              className="px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg"
                            >
                              {t("No-Show")}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E8EFEA]">
                <h3 className="text-sm font-semibold text-[#10211B]">
                  {t("Completed Consultations (")}{snapshot.completedEntries.length})
                </h3>
              </div>
              <div className="divide-y divide-[#ECF2EE] max-h-60 overflow-y-auto">
                {snapshot.completedEntries.length === 0 ? (
                  <div className="p-5 text-xs text-[#647870]">{t("No consultations completed yet.")}</div>
                ) : (
                  [...snapshot.completedEntries].reverse().map((entry) => {
                    const pat = state.patients.find((p) => p.id === entry.patientId);
                    return (
                      <div
                        key={entry.id}
                        className="px-5 py-3 flex items-center justify-between gap-2 text-sm"
                      >
                        <div>
                          <span className="font-mono font-semibold text-[#0F7655]">
                            {entry.tokenNumber}
                          </span>{' '}
                          · {pat?.name}
                        </div>
                        <span className="text-xs font-mono text-[#647870] tabular-nums">
                          {entry.actualConsultationMinutes
                            ? `${entry.actualConsultationMinutes}m · `
                            : ''}
                          {entry.completedAt ? formatTimeShort(entry.completedAt) : 'Done'}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Report Delay Modal */}
      <Modal
        open={delayModalOpen}
        onClose={() => setDelayModalOpen(false)}
        title={`Report Clinic Delay — ${snapshot?.doctor.name ?? ''}`}
        subtitle={t("Recalculates all waiting patients' dynamic estimates immediately and sends deduplicated alerts")}
        maxWidth="md"
      >
        <form onSubmit={handleReportDelay} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-2">
              {t("Delay Duration (Minutes)")}
            </label>
            <div className="flex flex-wrap gap-2 mb-2.5">
              {[0, 10, 15, 20, 30].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDelayMinutes(m)}
                  className={`px-3 py-1.5 text-xs font-mono rounded-lg border ${
                    delayMinutes === m
                      ? 'bg-[#0F7655] text-white border-[#0F7655]'
                      : 'bg-white text-[#10211B] border-[#D4DFD9]'
                  }`}
                >
                  {m === 0 ? 'Clear (0m)' : `+${m} min`}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={0}
              max={120}
              value={delayMinutes}
              onChange={(e) => setDelayMinutes(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Reason")}</label>
            <input
              type="text"
              value={delayReason}
              onChange={(e) => setDelayReason(e.target.value)}
              placeholder={t("Extended consultation or urgent inpatient review")}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setDelayModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {t("Apply Delay & Notify Queue")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
