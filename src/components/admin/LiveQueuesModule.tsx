import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Building2,
  CheckCircle2,
  Clock,
  PauseCircle,
  Play,
  PlayCircle,
  RotateCcw,
  SkipForward,
  Stethoscope,
  UserX,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  formatTimeShort,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../../utils/queueCalculations';
import { DoctorAvatar, Modal, StatusLabel } from '../shared/UIPrimitives';

function formatWaitingDuration(checkedInAt: string, nowMs: number): string {
  const diffMin = Math.max(0, Math.round((nowMs - new Date(checkedInAt).getTime()) / 60_000));
  if (diffMin < 1) return '<1 min';
  if (diffMin < 60) return `${diffMin} min`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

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
              Independent Doctor Queues · Scoped by Hospital, Branch, Doctor &amp; Session
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
              Live Queue Management
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {authorizedHospital && authorizedHospital.branches.length > 1 && (
              <select
                aria-label="Filter queues by hospital branch"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-[#DCE5E0] rounded-lg text-[#10211B]"
              >
                <option value="all">All Branches ({authorizedHospital.name})</option>
                {authorizedHospital.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            {snapshot && (
              <div className="text-xs font-mono text-[#546860] tabular-nums">
                Last updated: {formatTimeShort(snapshot.meta.lastUpdated)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Doctor Queue Selector Strip (when in Admin mode) */}
      {!lockedDoctorId && (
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
                    {snap?.waitingEntries.length ?? 0} wait
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {snapshot && (
        <div className="space-y-6">
          {/* Active Doctor Header + All 8 Queue Controls */}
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
                      Dynamic pace: ~{snapshot.effectiveConsultationMinutes} min/patient (baseline{' '}
                      {snapshot.doctor.consultationDuration}m)
                    </span>
                    {snapshot.meta.delayMinutes > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#B45309] font-semibold font-mono tabular-nums">
                          +{snapshot.meta.delayMinutes}m delay ({snapshot.meta.delayReason})
                        </span>
                      </>
                    )}
                    {snapshot.meta.isPaused && (
                      <>
                        <span>·</span>
                        <span className="text-[#B45309] font-semibold">
                          Paused: {snapshot.meta.pauseReason ?? 'Temporary hold'}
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
                    Complete Consultation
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
                    Start Consultation ({snapshot.calledEntry.tokenNumber})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={snapshot.waitingEntries.length === 0 || snapshot.meta.isPaused}
                    onClick={() => callNextPatient(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                  >
                    <BellRing className="w-4 h-4" />
                    Call Next Patient
                  </button>
                )}

                {snapshot.meta.isPaused ? (
                  <button
                    type="button"
                    onClick={() => resumeQueue(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg whitespace-nowrap"
                  >
                    <PlayCircle className="w-4 h-4" />
                    Resume Queue
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => pauseQueue(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#B45309] bg-[#FEF3C7]/70 hover:bg-[#FEF3C7] rounded-lg whitespace-nowrap"
                  >
                    <PauseCircle className="w-4 h-4" />
                    Pause Queue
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
                  <span className="font-semibold">In Consultation</span>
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
                        Complete Consultation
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
                        Called Patient — Awaiting Entry
                      </span>
                      <span className="font-mono tabular-nums">
                        Called{' '}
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
                          {snapshot.calledEntry.type === 'walk-in' ? 'Walk-in' : 'Appointment'} ·
                          Waited {formatWaitingDuration(snapshot.calledEntry.checkedInAt, nowMs)} ·{' '}
                          {snapshot.calledEntry.reason}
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
                          Start Consultation
                        </button>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              skipPatient(snapshot.doctor.id, snapshot.calledEntry!.id)
                            }
                            className="flex-1 px-2.5 py-1 text-xs font-semibold text-[#B45309] bg-white border border-[#DCE5E0] hover:bg-[#FFFBEB] rounded-lg whitespace-nowrap"
                          >
                            Skip
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              markPatientAbsent(snapshot.doctor.id, snapshot.calledEntry!.id)
                            }
                            className="flex-1 px-2.5 py-1 text-xs font-semibold text-[#B91C1C] bg-white border border-[#DCE5E0] hover:bg-[#FEF2F2] rounded-lg whitespace-nowrap"
                          >
                            No-Show
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })() : (
                <div className="p-4 bg-white border border-[#E2EAE6] rounded-xl">
                  <div className="flex items-center justify-between text-xs text-[#546860]">
                    <span className="font-semibold">Next Patient in Line</span>
                    <span className="font-mono tabular-nums">
                      {snapshot.waitingEntries.length} waiting · {snapshot.completedEntries.length}{' '}
                      completed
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
                            Est. wait:{' '}
                            <span className="font-mono tabular-nums">
                              ~{pos?.estimatedWaitMinutes ?? 0} min
                            </span>{' '}
                            · Waited {formatWaitingDuration(snapshot.nextEntry.checkedInAt, nowMs)}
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
                            Call Next Patient
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              skipPatient(snapshot.doctor.id, snapshot.nextEntry!.id)
                            }
                            className="px-3 py-1.5 text-xs font-medium text-[#546860] hover:text-[#B45309] rounded-lg whitespace-nowrap"
                          >
                            Skip Patient
                          </button>
                        </div>
                      </div>
                    );
                  })() : (
                    <div className="mt-3 py-3 text-sm text-[#546860]">
                      No waiting patients in queue. Checked-in appointments or walk-ins will appear here automatically.
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Waiting Queue Table */}
          <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E8EFEA] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#10211B]">
                  Waiting Patients ({snapshot.waitingEntries.length})
                </h3>
                <p className="text-xs text-[#546860] mt-0.5">
                  Positions, waiting durations, and dynamic wait estimates update automatically on every transition
                </p>
              </div>
              <span className="text-xs font-mono text-[#546860] tabular-nums">
                Est. wait for new arrival: ~{snapshot.estimatedNewWaitMinutes} min
              </span>
            </div>

            {snapshot.waitingEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#546860]">
                No patients currently waiting for {snapshot.doctor.name}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E8EFEA] text-xs font-semibold text-[#546860] bg-[#FAFDFB]">
                      <th className="py-3 px-4">Queue #</th>
                      <th className="py-3 px-4">Patient</th>
                      <th className="py-3 px-4">Type &amp; Reason</th>
                      <th className="py-3 px-4">Check-in Time</th>
                      <th className="py-3 px-4">Waiting</th>
                      <th className="py-3 px-4">Queue Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECF2EE] text-sm">
                    {snapshot.waitingEntries.map((entry) => {
                      const pat = state.patients.find((p) => p.id === entry.patientId);
                      const pos = getPatientQueuePosition(state, entry.id);

                      return (
                        <tr key={entry.id} className="hover:bg-[#FAFDFB]">
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-mono font-bold text-[#0F7655] tabular-nums">
                              {entry.tokenNumber}
                            </div>
                            <div className="text-[11px] font-mono text-[#647870] tabular-nums">
                              Pos #{pos?.queuePosition ?? 1} · {pos?.patientsAhead ?? 0} ahead
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#10211B] flex items-center gap-2">
                              <span>{pat?.name}</span>
                              {entry.priority === 'emergency' && (
                                <span className="text-[11px] font-bold text-[#B91C1C] uppercase">
                                  · Urgent
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono text-[#647870]">{pat?.mrn}</div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="text-xs font-semibold text-[#10211B] capitalize">
                              {entry.type === 'walk-in' ? 'Walk-in' : 'Appointment'}
                            </div>
                            <div className="text-xs text-[#546860] truncate max-w-[200px]">
                              {entry.reason}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-[#3C5048] tabular-nums whitespace-nowrap">
                            {formatTimeShort(entry.checkedInAt)}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-mono text-xs font-semibold text-[#10211B] tabular-nums">
                              {formatWaitingDuration(entry.checkedInAt, nowMs)}
                            </div>
                            <div className="text-[11px] font-mono text-[#647870] tabular-nums">
                              Est. ~{pos?.estimatedWaitMinutes ?? 0}m left
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <StatusLabel status={entry.extendedStatus} />
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!canCallSomeone}
                                onClick={() => callNextPatient(snapshot.doctor.id, entry.id)}
                                title={
                                  snapshot.currentEntry
                                    ? 'Complete active consultation first'
                                    : snapshot.calledEntry
                                      ? 'Start or clear currently called patient first'
                                      : 'Call this patient to room'
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg"
                              >
                                <BellRing className="w-3.5 h-3.5" />
                                Call
                              </button>
                              <button
                                type="button"
                                onClick={() => skipPatient(snapshot.doctor.id, entry.id)}
                                title="Skip patient"
                                className="p-1.5 rounded-lg text-[#546860] hover:text-[#B45309] hover:bg-[#FEF3C7]/60"
                              >
                                <SkipForward className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => markPatientAbsent(snapshot.doctor.id, entry.id)}
                                title="Mark no-show"
                                className="p-1.5 rounded-lg text-[#546860] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60"
                              >
                                <UserX className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Skipped / No-Show & Completed Summary Split */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E8EFEA]">
                <h3 className="text-sm font-semibold text-[#10211B]">
                  Skipped &amp; No-Show ({snapshot.skippedEntries.length + snapshot.absentEntries.length})
                </h3>
              </div>
              <div className="divide-y divide-[#ECF2EE]">
                {snapshot.skippedEntries.length + snapshot.absentEntries.length === 0 ? (
                  <div className="p-5 text-xs text-[#647870]">No skipped or no-show entries.</div>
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
                              Call Again
                            </button>
                            <button
                              type="button"
                              onClick={() => markPatientAbsent(snapshot.doctor.id, entry.id)}
                              className="px-2 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg"
                            >
                              No-Show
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
                  Completed Consultations ({snapshot.completedEntries.length})
                </h3>
              </div>
              <div className="divide-y divide-[#ECF2EE] max-h-60 overflow-y-auto">
                {snapshot.completedEntries.length === 0 ? (
                  <div className="p-5 text-xs text-[#647870]">No consultations completed yet.</div>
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
        subtitle="Recalculates all waiting patients' dynamic estimates immediately and sends deduplicated alerts"
        maxWidth="md"
      >
        <form onSubmit={handleReportDelay} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-2">
              Delay Duration (Minutes)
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
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">Reason</label>
            <input
              type="text"
              value={delayReason}
              onChange={(e) => setDelayReason(e.target.value)}
              placeholder="Extended consultation or urgent inpatient review"
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setDelayModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              Apply Delay &amp; Notify Queue
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
