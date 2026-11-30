import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BedDouble,
  CalendarCheck,
  Clock,
  FlaskConical,
  Pill,
  Stethoscope,
  Ticket,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useMediFlow } from '../../context/MediFlowContext';
import { AdminTab } from '../../types/mediflow';
import {
  computeDashboardMetrics,
  formatRelativeTime,
  getDoctorQueueSnapshot,
} from '../../utils/queueCalculations';
import { DoctorAvatar, StatusLabel } from '../shared/UIPrimitives';

interface AdminOverviewProps {
  onNavigate: (tab: AdminTab) => void;
}

export const AdminOverview: React.FC<AdminOverviewProps> = ({ onNavigate }) => {
  const { state, activeHospital, activeBranch } = useMediFlow();

  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [doctorFilter, setDoctorFilter] = useState<string>('all');

  const scopedMetrics = useMemo(
    () =>
      computeDashboardMetrics(state, {
        branchId: branchFilter,
        departmentId: deptFilter,
        doctorId: doctorFilter,
      }),
    [state, branchFilter, deptFilter, doctorFilter]
  );

  const allBranches = state.hospitals.flatMap((h) =>
    h.branches.map((b) => ({ ...b, hospitalName: h.name }))
  );

  const doctorSnapshots = useMemo(
    () =>
      state.doctors
        .filter((d) => (branchFilter === 'all' ? true : d.branchId === branchFilter))
        .filter((d) => (deptFilter === 'all' ? true : d.departmentId === deptFilter))
        .filter((d) => (doctorFilter === 'all' ? true : d.id === doctorFilter))
        .map((d) => getDoctorQueueSnapshot(state, d.id))
        .filter((s): s is NonNullable<typeof s> => Boolean(s)),
    [state, branchFilter, deptFilter, doctorFilter]
  );

  const congestionAlerts = doctorSnapshots.filter((s) => s.isCongested || s.meta.delayMinutes > 0);

  const deptChartData = useMemo(
    () =>
      state.departments.map((dept) => {
        const waiting = state.queueEntries.filter(
          (q) => q.departmentId === dept.id && q.status === 'waiting'
        ).length;
        const completed = state.queueEntries.filter(
          (q) => q.departmentId === dept.id && q.status === 'completed'
        ).length;
        const inConsult = state.queueEntries.filter(
          (q) => q.departmentId === dept.id && q.status === 'in-consultation'
        ).length;
        return {
          name: dept.code,
          fullName: dept.name,
          Waiting: waiting,
          InConsult: inConsult,
          Completed: completed,
        };
      }),
    [state.departments, state.queueEntries]
  );

  const pendingCheckIns = state.appointments.filter((a) => a.status === 'confirmed');

  return (
    <div className="space-y-6">
      {/* Header & Command Center Scope Filters */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Hospital Command Center · {activeHospital.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Live Hospital Operations Overview
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            Real-time queue throughput, appointment check-ins, walk-ins, bed capacity, surgeries, and diagnostics across {activeBranch.name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('queues')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold transition-colors"
          >
            <Ticket className="w-3.5 h-3.5" />
            Live Queue Board
          </button>
          <button
            type="button"
            onClick={() => onNavigate('walkins')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5E0] bg-white hover:bg-[#F6F9F7] text-[#10211B] text-xs font-semibold"
          >
            <UserPlus className="w-3.5 h-3.5 text-[#0F7655]" />
            Register Walk-in
          </button>
        </div>
      </div>

      {/* Interactive Scope Filter Bar */}
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-3.5 flex flex-wrap items-center gap-3 text-xs">
        <span className="font-semibold text-[#546860] uppercase tracking-wider text-[11px]">
          Command Filters:
        </span>
        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-[#DCE5E0] bg-[#F6F9F7] font-medium text-[#10211B]"
        >
          <option value="all">All Branches ({allBranches.length})</option>
          {allBranches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.hospitalName} — {b.name}
            </option>
          ))}
        </select>

        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-[#DCE5E0] bg-[#F6F9F7] font-medium text-[#10211B]"
        >
          <option value="all">All Departments ({state.departments.length})</option>
          {state.departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <select
          value={doctorFilter}
          onChange={(e) => setDoctorFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-[#DCE5E0] bg-[#F6F9F7] font-medium text-[#10211B]"
        >
          <option value="all">All Doctors ({state.doctors.length})</option>
          {state.doctors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        {(branchFilter !== 'all' || deptFilter !== 'all' || doctorFilter !== 'all') && (
          <button
            type="button"
            onClick={() => {
              setBranchFilter('all');
              setDeptFilter('all');
              setDoctorFilter('all');
            }}
            className="text-xs font-semibold text-[#0F7655] hover:underline ml-auto"
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* Primary KPI Grid (Row 1 — OPD & Queue Flow) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('doctors')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-[#546860]">
            <span className="text-xs font-medium">Doctors Active / Total</span>
            <Stethoscope className="w-4 h-4 text-[#0F7655]" />
          </div>
          <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
            {scopedMetrics.activeDoctors}
            <span className="text-sm font-normal text-[#546860]"> / {scopedMetrics.totalDoctors}</span>
          </p>
          <p className="text-xs text-[#0F7655] mt-1">
            {scopedMetrics.availableDoctors} currently available
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('appointments')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-[#546860]">
            <span className="text-xs font-medium">Today&apos;s Appointments</span>
            <CalendarCheck className="w-4 h-4 text-[#0F7655]" />
          </div>
          <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
            {scopedMetrics.todaysAppointments}
          </p>
          <p className="text-xs text-[#546860] mt-1">
            Walk-ins: <strong className="text-[#10211B]">{scopedMetrics.walkInRegistrations}</strong> · Cancel rate {scopedMetrics.cancellationRate}%
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('queues')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-[#546860]">
            <span className="text-xs font-medium">Patients Waiting / Consult</span>
            <Users className="w-4 h-4 text-[#0F7655]" />
          </div>
          <p className="text-2xl font-bold text-[#0F7655] tabular-nums mt-1.5">
            {scopedMetrics.patientsWaiting}
            <span className="text-sm font-normal text-[#546860]"> waiting · {scopedMetrics.inConsultationNow} in room</span>
          </p>
          <p className="text-xs text-[#546860] mt-1">
            {scopedMetrics.completedConsultations} completed today
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('queues')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center justify-between text-[#546860]">
            <span className="text-xs font-medium">Avg. Est. Wait / Visit Flow</span>
            <Clock className="w-4 h-4 text-[#0F7655]" />
          </div>
          <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
            ~{scopedMetrics.averageWaitTimeMinutes} <span className="text-sm font-normal text-[#546860]">min</span>
          </p>
          <p className="text-xs text-[#546860] mt-1">
            Checked In: <strong className="text-[#0F7655]">{scopedMetrics.checkedInVisits}</strong> · Completed:{' '}
            <strong className="text-[#10211B]">{scopedMetrics.completedVisits}</strong>
          </p>
        </button>
      </div>

      {/* Secondary KPI Strip (Row 2 — Inpatient, Surgery, Lab, Pharmacy) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('beds')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 flex items-center justify-between transition-colors"
        >
          <div>
            <p className="text-xs text-[#546860]">Bed Occupancy</p>
            <p className="text-lg font-bold text-[#10211B] tabular-nums mt-0.5">
              {scopedMetrics.availableBeds} available
              <span className="text-xs font-normal text-[#546860]"> / {scopedMetrics.totalBeds}</span>
            </p>
          </div>
          <BedDouble className="w-5 h-5 text-[#0F7655]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('admissions')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 flex items-center justify-between transition-colors"
        >
          <div>
            <p className="text-xs text-[#546860]">Admissions &amp; Surgeries</p>
            <p className="text-lg font-bold text-[#10211B] tabular-nums mt-0.5">
              {scopedMetrics.activeAdmissions} inpatient · {scopedMetrics.surgeriesToday} OT
            </p>
          </div>
          <Activity className="w-5 h-5 text-[#0F7655]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('laboratory')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 flex items-center justify-between transition-colors"
        >
          <div>
            <p className="text-xs text-[#546860]">Pending Lab Tests</p>
            <p className="text-lg font-bold text-[#10211B] tabular-nums mt-0.5">
              {scopedMetrics.pendingLabOrders} active
            </p>
          </div>
          <FlaskConical className="w-5 h-5 text-[#0F7655]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('pharmacy')}
          className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 flex items-center justify-between transition-colors"
        >
          <div>
            <p className="text-xs text-[#546860]">Pharmacy Queue</p>
            <p className="text-lg font-bold text-[#10211B] tabular-nums mt-0.5">
              {scopedMetrics.pendingPharmacyOrders} orders
            </p>
          </div>
          <Pill className="w-5 h-5 text-[#0F7655]" />
        </button>
      </div>

      {/* Alerts Row: Congestion & Pending Reception Check-ins */}
      {(congestionAlerts.length > 0 || pendingCheckIns.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {congestionAlerts.length > 0 && (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#92400E] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Queue Congestion &amp; Delay Alerts ({congestionAlerts.length})
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('queues')}
                  className="text-xs font-semibold text-[#92400E] hover:underline"
                >
                  Manage Queues →
                </button>
              </div>
              <div className="space-y-1.5">
                {congestionAlerts.map((snap) => (
                  <p key={snap.doctor.id} className="text-xs text-[#78350F]">
                    <strong>{snap.doctor.name}</strong> ({snap.doctor.roomNumber}):{' '}
                    {snap.waitingEntries.length} waiting
                    {snap.meta.delayMinutes > 0
                      ? ` · Delayed +${snap.meta.delayMinutes}m (${snap.meta.delayReason ?? 'Schedule variance'})`
                      : ' · High queue volume'}
                  </p>
                ))}
              </div>
            </div>
          )}

          {pendingCheckIns.length > 0 && (
            <div className="bg-[#F0F7F4] border border-[#CFE5DA] rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#0B5D43] flex items-center gap-1.5">
                  <CalendarCheck className="w-4 h-4" />
                  Scheduled Appointments Awaiting Reception Check-in ({pendingCheckIns.length})
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('appointments')}
                  className="text-xs font-semibold text-[#0F7655] hover:underline"
                >
                  Open Reception Desk →
                </button>
              </div>
              <div className="space-y-1">
                {pendingCheckIns.slice(0, 3).map((apt) => {
                  const pat = state.patients.find((p) => p.id === apt.patientId);
                  const doc = state.doctors.find((d) => d.id === apt.doctorId);
                  return (
                    <p key={apt.id} className="text-xs text-[#0B5D43]">
                      <strong>{pat?.name}</strong> ({apt.bookingCode} · {apt.timeSlot}) — {doc?.name} · Ready for manual check-in.
                    </p>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Analytics & Live Queues Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Department Throughput Chart */}
        <div className="xl:col-span-7 bg-white border border-[#DCE5E0] rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-[#10211B]">
                Department-Wise Live Patient Volume
              </h2>
              <p className="text-xs text-[#546860]">Waiting vs. In Consultation vs. Completed today</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-semibold text-[#0F7655] hover:underline inline-flex items-center gap-1"
            >
              Full Analytics <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={deptChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5ECE8" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#546860' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#546860' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #DCE5E0',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="Waiting" fill="#D97706" radius={[4, 4, 0, 0]} />
                <Bar dataKey="InConsult" fill="#0F7655" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Completed" fill="#94B5A7" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Live Doctor Queue Snapshot */}
        <div className="xl:col-span-5 bg-white border border-[#DCE5E0] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-[#10211B]">Live Doctor Queues</h2>
              <button
                type="button"
                onClick={() => onNavigate('queues')}
                className="text-xs font-semibold text-[#0F7655] hover:underline"
              >
                Control All
              </button>
            </div>
            <div className="divide-y divide-[#EDF2EF]">
              {doctorSnapshots.slice(0, 6).map((snap) => {
                const dept = state.departments.find((d) => d.id === snap.doctor.departmentId);
                return (
                  <div key={snap.doctor.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <DoctorAvatar
                        name={snap.doctor.name}
                        avatarUrl={snap.doctor.avatarUrl}
                        monogramBg={snap.doctor.monogramBg}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#10211B] truncate">
                          {snap.doctor.name}
                        </p>
                        <p className="text-xs text-[#546860] truncate">
                          {dept?.name} · {snap.doctor.roomNumber}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-mono font-bold text-[#0F7655] tabular-nums">
                        {snap.currentEntry ? `Serving ${snap.currentEntry.tokenNumber}` : 'Room Idle'}
                      </p>
                      <p className="text-[11px] text-[#546860] tabular-nums">
                        {snap.waitingEntries.length} waiting · ~{snap.estimatedNewWaitMinutes}m
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Operational Activity */}
      <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#10211B]">
            Recent Multi-Department Activity &amp; Simulated Alerts
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('notifications')}
            className="text-xs font-semibold text-[#0F7655] hover:underline"
          >
            View Notification Centre
          </button>
        </div>
        <div className="divide-y divide-[#EDF2EF]">
          {state.notifications.slice(0, 6).map((n) => (
            <div key={n.id} className="px-5 py-3 flex items-start justify-between gap-4 text-xs">
              <div>
                <p className="font-semibold text-[#10211B]">{n.title}</p>
                <p className="text-[#546860] mt-0.5">{n.message}</p>
              </div>
              <div className="text-right shrink-0">
                <StatusLabel status={n.category} />
                <p className="text-[11px] text-[#7A8F86] mt-0.5 tabular-nums">
                  {formatRelativeTime(n.createdAt)}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
