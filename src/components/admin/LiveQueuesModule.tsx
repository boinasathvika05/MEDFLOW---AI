import React, { useState } from 'react';
import {
  Play,
  CheckCircle2,
  SkipForward,
  UserX,
  PauseCircle,
  PlayCircle,
  Clock,
  RotateCcw,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  formatTimeShort,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../../utils/queueCalculations';
import { DoctorAvatar, Modal, StatusLabel } from '../shared/UIPrimitives';

export const LiveQueuesModule: React.FC<{
  lockedDoctorId?: string;
}> = ({ lockedDoctorId }) => {
  const {
    state,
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

  const activeDoctorId =
    lockedDoctorId ??
    (state.doctors.some((d) => d.id === state.selectedDoctorId)
      ? state.selectedDoctorId
      : state.doctors[0]?.id ?? '');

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

  return (
    <div className="space-y-6">
      {!lockedDoctorId && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#546860]">
              Independent Doctor Queues · Single Simultaneous Consultation Enforced
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
              Live Queue Management
            </h1>
          </div>
          {snapshot && (
            <div className="text-xs font-mono text-[#546860] tabular-nums">
              Last updated: {formatTimeShort(snapshot.meta.lastUpdated)}
            </div>
          )}
        </div>
      )}

      {/* Doctor Queue Selector Strip (when in Admin mode) */}
      {!lockedDoctorId && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
          {state.doctors.map((doc) => {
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
                  {dept?.name}
                </div>
                <div className="mt-2 flex items-center justify-between font-mono text-xs tabular-nums">
                  <span>{snap?.currentEntry ? `#${snap.currentEntry.tokenNumber}` : 'Idle'}</span>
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
          {/* Active Doctor Header + Queue Controls Bar */}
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
                  <div className="text-xs text-[#546860] mt-0.5 flex flex-wrap items-center gap-x-2">
                    <span>
                      {state.departments.find((d) => d.id === snapshot.doctor.departmentId)?.name}
                    </span>
                    <span>·</span>
                    <span>{snapshot.doctor.roomNumber}</span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">
                      {snapshot.doctor.consultationDuration} min / patient
                    </span>
                    {snapshot.meta.delayMinutes > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-[#B45309] font-semibold font-mono tabular-nums">
                          +{snapshot.meta.delayMinutes}m delay ({snapshot.meta.delayReason})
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
                ) : (
                  <button
                    type="button"
                    disabled={snapshot.waitingEntries.length === 0 || snapshot.meta.isPaused}
                    onClick={() => callNextPatient(snapshot.doctor.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Play className="w-4 h-4" />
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

            {/* Current Consultation vs Next Patient Split */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5">
              {/* Now Serving */}
              <div className="p-4 bg-[#F6F9F7] border border-[#DCE5E0] rounded-xl">
                <div className="flex items-center justify-between text-xs text-[#546860]">
                  <span className="font-semibold">Current Token / In Consultation</span>
                  <span className="font-mono tabular-nums">
                    {snapshot.currentEntry?.startedAt
                      ? `Started ${formatTimeShort(snapshot.currentEntry.startedAt)}`
                      : 'No active session'}
                  </span>
                </div>

                {snapshot.currentEntry ? (() => {
                  const pat = state.patients.find(
                    (p) => p.id === snapshot.currentEntry?.patientId
                  );
                  return (
                    <div className="mt-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-3xl font-mono font-bold tabular-nums text-[#0F7655]">
                          #{snapshot.currentEntry.tokenNumber}
                        </div>
                        <div className="text-base font-semibold text-[#10211B] mt-1">
                          {pat?.name ?? 'Patient'}
                        </div>
                        <div className="text-xs text-[#546860] mt-0.5">
                          {pat?.mrn} · {snapshot.currentEntry.type === 'walk-in' ? 'Walk-in' : 'Scheduled'} · {snapshot.currentEntry.reason}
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
                    Consultation room is currently open. Click <strong>Call Next Patient</strong> or start any waiting patient below.
                  </div>
                )}
              </div>

              {/* Next Up */}
              <div className="p-4 bg-white border border-[#E2EAE6] rounded-xl">
                <div className="flex items-center justify-between text-xs text-[#546860]">
                  <span className="font-semibold">Next Patient in Line</span>
                  <span className="font-mono tabular-nums">
                    {snapshot.waitingEntries.length} total waiting · {snapshot.completedEntries.length} completed
                  </span>
                </div>

                {snapshot.nextEntry ? (() => {
                  const nextPat = state.patients.find((p) => p.id === snapshot.nextEntry?.patientId);
                  const pos = getPatientQueuePosition(state, snapshot.nextEntry.id);
                  return (
                    <div className="mt-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-3xl font-mono font-bold tabular-nums text-[#10211B]">
                          #{snapshot.nextEntry.tokenNumber}
                        </div>
                        <div className="text-base font-semibold text-[#10211B] mt-1">
                          {nextPat?.name ?? 'Patient'}
                        </div>
                        <div className="text-xs text-[#546860] mt-0.5">
                          Est. wait: <span className="font-mono tabular-nums">{pos?.estimatedWaitMinutes ?? 0} min</span> · {snapshot.nextEntry.reason}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(snapshot.currentEntry) || snapshot.meta.isPaused}
                          onClick={() => startConsultation(snapshot.doctor.id, snapshot.nextEntry!.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg whitespace-nowrap"
                        >
                          Start Consultation
                        </button>
                        <button
                          type="button"
                          onClick={() => skipPatient(snapshot.doctor.id, snapshot.nextEntry!.id)}
                          className="px-3 py-1.5 text-xs font-medium text-[#546860] hover:text-[#B45309] rounded-lg whitespace-nowrap"
                        >
                          Skip Token
                        </button>
                      </div>
                    </div>
                  );
                })() : (
                  <div className="mt-3 py-3 text-sm text-[#546860]">
                    No waiting patients in queue. New walk-ins or appointment check-ins will appear here automatically.
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Waiting Queue Table */}
          <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E8EFEA] flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#10211B]">
                  Waiting Patients ({snapshot.waitingEntries.length})
                </h3>
                <p className="text-xs text-[#546860] mt-0.5">
                  Positions and estimated wait times recalculate live on every queue update
                </p>
              </div>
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
                      <th className="py-3 px-4">Token</th>
                      <th className="py-3 px-4">Position</th>
                      <th className="py-3 px-4">Patient</th>
                      <th className="py-3 px-4">Visit Type & Reason</th>
                      <th className="py-3 px-4 text-right">Est. Wait</th>
                      <th className="py-3 px-4 text-right">Queue Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECF2EE] text-sm">
                    {snapshot.waitingEntries.map((entry, idx) => {
                      const pat = state.patients.find((p) => p.id === entry.patientId);
                      const pos = getPatientQueuePosition(state, entry.id);

                      return (
                        <tr key={entry.id} className="hover:bg-[#FAFDFB]">
                          <td className="py-3.5 px-4 font-mono font-bold text-[#0F7655] tabular-nums whitespace-nowrap">
                            #{entry.tokenNumber}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-[#3C5048] tabular-nums whitespace-nowrap">
                            #{idx + 1} in queue · {pos?.patientsAhead ?? 0} ahead
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="font-semibold text-[#10211B] flex items-center gap-2">
                              <span>{pat?.name}</span>
                              {entry.priority === 'emergency' && (
                                <span className="text-[11px] font-bold text-[#B91C1C] uppercase">
                                  · Urgent Override
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-mono text-[#647870]">
                              {pat?.mrn} · Checked in {formatTimeShort(entry.checkedInAt)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="text-xs font-medium text-[#10211B] capitalize">
                              {entry.type}
                            </div>
                            <div className="text-xs text-[#546860] truncate max-w-[220px]">
                              {entry.reason}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-semibold text-[#10211B] tabular-nums whitespace-nowrap">
                            {pos?.estimatedWaitMinutes ?? 0} min
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={Boolean(snapshot.currentEntry) || snapshot.meta.isPaused}
                                onClick={() => startConsultation(snapshot.doctor.id, entry.id)}
                                title={
                                  snapshot.currentEntry
                                    ? 'Complete current consultation first'
                                    : 'Start consultation'
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg"
                              >
                                <Play className="w-3.5 h-3.5" />
                                Start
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
                                title="Mark absent"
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

          {/* Skipped / Completed Summary Split */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E8EFEA]">
                <h3 className="text-sm font-semibold text-[#10211B]">
                  Skipped & Absent Tokens ({snapshot.skippedEntries.length + snapshot.absentEntries.length})
                </h3>
              </div>
              <div className="divide-y divide-[#ECF2EE]">
                {snapshot.skippedEntries.length + snapshot.absentEntries.length === 0 ? (
                  <div className="p-5 text-xs text-[#647870]">No skipped or absent patients.</div>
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
                            #{entry.tokenNumber}
                          </span>{' '}
                          · {pat?.name} · <StatusLabel status={entry.status} />
                        </div>
                        {entry.status === 'skipped' && (
                          <button
                            type="button"
                            disabled={Boolean(snapshot.currentEntry) || snapshot.meta.isPaused}
                            onClick={() => startConsultation(snapshot.doctor.id, entry.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-40 rounded-lg"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Recall
                          </button>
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
                  Completed Consultations Today ({snapshot.completedEntries.length})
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
                            #{entry.tokenNumber}
                          </span>{' '}
                          · {pat?.name}
                        </div>
                        <span className="text-xs font-mono text-[#647870] tabular-nums">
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
        subtitle="Recalculates all patient wait estimates immediately and generates DEMO notifications"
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
              Apply Delay & Notify Queue
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
