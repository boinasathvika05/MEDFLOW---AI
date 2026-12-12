import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  PauseCircle,
  Play,
  PlayCircle,
  Save,
  SkipForward,
  Stethoscope,
  UserX,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { DoctorAvailability, DoctorTab } from '../../types/mediflow';
import {
  formatTimeShort,
  getDoctorQueueSnapshot,
} from '../../utils/queueCalculations';
import { getTodayISO } from '../../data/seedData';
import { DoctorAvatar, StatusLabel } from '../shared/UIPrimitives';
import { LiveQueuesModule, LiveWaitingListDashboard } from '../admin/LiveQueuesModule';
import { NotificationsModule } from '../admin/NotificationsModule';
import { MediFlowAssistant } from '../assistant/MediFlowAssistant';
import { DiagnosticsModule, DoctorAttendanceModule, DoctorPrescriptionsModule } from '../careops/CareOpsModules';
import { DoctorMedicalAccessModule } from '../records/DoctorMedicalAccessModule';
import { t } from '../../i18n';

interface DoctorPortalProps {
  activeTab: DoctorTab;
  onNavigateTab: (tab: DoctorTab) => void;
}

export const DoctorPortal: React.FC<DoctorPortalProps> = ({ activeTab }) => {
  const {
    state,
    session,
    activeHospital,
    setDoctorAvailability,
    updateDoctor,
    callNextPatient,
    startConsultation,
    completeConsultation,
    pauseQueue,
    resumeQueue,
    reportDoctorDelay,
    skipPatient,
    markPatientAbsent,
  } = useMediFlow();

  const doctorId = session?.role === 'doctor' ? session.userId : state.selectedDoctorId;
  const doctor = state.doctors.find((d) => d.id === doctorId) ?? state.doctors[0];
  const dept = state.departments.find((d) => d.id === doctor?.departmentId);
  const snapshot = doctor ? getDoctorQueueSnapshot(state, doctor.id) : null;
  const today = getTodayISO();

  const [durationInput, setDurationInput] = useState(doctor?.consultationDuration ?? 15);
  const [breakInput, setBreakInput] = useState(doctor?.breakWindow ?? '13:00 – 13:45');
  const [leaveDateInput, setLeaveDateInput] = useState('');
  const [bioInput, setBioInput] = useState(doctor?.bio ?? '');
  const [delayMinutes, setDelayMinutes] = useState(15);
  const [delayReason, setDelayReason] = useState('Extended patient evaluation');

  const todayAppointments = useMemo(
    () =>
      state.appointments
        .filter((a) => a.doctorId === doctor?.id && a.date === today)
        .sort((a, b) => a.timeSlot.localeCompare(b.timeSlot)),
    [state.appointments, doctor?.id, today]
  );

  const doctorVisits = useMemo(
    () => state.visits.filter((v) => v.doctorId === doctor?.id),
    [state.visits, doctor?.id]
  );

  if (!doctor || !snapshot) {
    return (
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-sm text-[#546860]">
        {t("No clinician profile is bound to this session.")}
      </div>
    );
  }

  const handleSaveSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    const nextLeaves =
      leaveDateInput.trim() && !(doctor.leaveDates ?? []).includes(leaveDateInput.trim())
        ? [...(doctor.leaveDates ?? []), leaveDateInput.trim()]
        : doctor.leaveDates ?? [];
    updateDoctor(doctor.id, {
      consultationDuration: Math.max(5, Math.min(60, Number(durationInput) || 15)),
      breakWindow: breakInput.trim(),
      leaveDates: nextLeaves,
    });
    setLeaveDateInput('');
  };

  if (activeTab === 'attendance') {
    return <DoctorAttendanceModule />;
  }

  if (activeTab === 'diagnostics') {
    return <DiagnosticsModule />;
  }

  if (activeTab === 'prescriptions') {
    return <DoctorPrescriptionsModule />;
  }

  if (activeTab === 'queue') {
    return (
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-[#F0F7F4] border border-[#CFE5DA] text-xs text-[#0B5D43]">
          <strong>{t("Explicit Consultation Control:")}</strong> {t("Call the next patient (")}<strong>{t("CALLED")}</strong>{t("), then click")}{' '} <strong>{t("Start Consultation")}</strong> {t("once they enter")}{' '} {doctor.roomNumber}{t(". Completing a consultation updates all remaining queue positions, wait estimates, and notifications without auto-starting the next patient.")}
        </div>
        <LiveQueuesModule lockedDoctorId={doctor.id} />
      </div>
    );
  }

  if (activeTab === 'notifications') {
    return <NotificationsModule filterDoctorId={doctor.id} compactHeader />;
  }

  if (activeTab === 'ai-assistant') {
    return <MediFlowAssistant role="doctor" embedded />;
  }

  if (activeTab === 'medical-history') {
    return <DoctorMedicalAccessModule doctor={doctor} mode="history" />;
  }

  if (activeTab === 'doc-access') {
    return <DoctorMedicalAccessModule doctor={doctor} mode="access" />;
  }

  if (activeTab === 'profile') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Clinician Identity")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">{t("My Profile")}</h1>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-4 border-b border-[#E5ECE8] pb-5">
            <DoctorAvatar
              name={doctor.name}
              avatarUrl={doctor.avatarUrl}
              monogramBg={doctor.monogramBg}
              size="xl"
            />
            <div>
              <h2 className="text-xl font-bold text-[#10211B]">{doctor.name}</h2>
              <p className="text-sm text-[#546860]">
                {doctor.specialization} · {dept?.name} · {doctor.roomNumber}
              </p>
              <p className="text-xs font-mono text-[#0F7655] mt-1">
                {t("Reg:")}{' '} {doctor.registrationNumber} · {doctor.experience} {t("years experience ·")}{' '} {activeHospital.name}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs text-[#546860]">{t("Registered Email")}</p>
              <p className="font-medium text-[#10211B]">{doctor.email}</p>
            </div>
            <div>
              <p className="text-xs text-[#546860]">{t("Contact Phone")}</p>
              <p className="font-mono text-[#10211B]">{doctor.phone}</p>
            </div>
            <div>
              <p className="text-xs text-[#546860]">{t("Working Days & Hours")}</p>
              <p className="font-medium text-[#10211B]">
                {doctor.workingDays.join(', ')} · {doctor.startTime} – {doctor.endTime}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#546860]">{t("Consultation Fee & Avg. Duration")}</p>
              <p className="font-mono text-[#10211B]">
                ${doctor.consultationFee} · {doctor.consultationDuration} {t("min / patient")}
              </p>
            </div>
          </div>
          <div className="pt-3 border-t border-[#E5ECE8]">
            <label className="block text-xs font-semibold text-[#10211B] mb-1.5">
              {t("Outpatient Bio Summary")}
            </label>
            <textarea
              rows={3}
              value={bioInput}
              onChange={(e) => setBioInput(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
            <button
              type="button"
              onClick={() => updateDoctor(doctor.id, { bio: bioInput.trim() })}
              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
            >
              <Save className="w-3.5 h-3.5" />
              {t("Save Profile Summary")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'schedule') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Clinician Timing & Queue Estimation")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("My Schedule, Breaks & Consultation Duration")}
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {t("Updating your average consultation duration recalculates estimated patient wait times live across your queue.")}
          </p>
        </div>

        <form onSubmit={handleSaveSchedule} className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-5 max-w-2xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Estimated Consultation Duration (Minutes)")}
              </label>
              <input
                type="number"
                min={5}
                max={60}
                value={durationInput}
                onChange={(e) => setDurationInput(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Daily Break Window")}
              </label>
              <input
                type="text"
                value={breakInput}
                onChange={(e) => setBreakInput(e.target.value)}
                placeholder="13:00 – 13:45"
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Current Availability Status")}
              </label>
              <select
                value={doctor.availability}
                onChange={(e) =>
                  setDoctorAvailability(doctor.id, e.target.value as DoctorAvailability)
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="available">{t("Available")}</option>
                <option value="busy">{t("Busy (In Consultation)")}</option>
                <option value="on-break">{t("On Break")}</option>
                <option value="off-duty">{t("Off Duty")}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Add Upcoming Leave Date")}
              </label>
              <input
                type="date"
                value={leaveDateInput}
                onChange={(e) => setLeaveDateInput(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          {(doctor.leaveDates ?? []).length > 0 && (
            <div className="text-xs text-[#546860]">
              {t("Recorded Leave Dates:")}{' '}
              <strong className="text-[#10211B]">{(doctor.leaveDates ?? []).join(', ')}</strong>
            </div>
          )}

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
          >
            <Save className="w-4 h-4" />
            {t("Save Schedule & Recalculate Queue")}
          </button>
        </form>
      </div>
    );
  }

  if (activeTab === 'appointments') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {today} · {doctor.roomNumber}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Today's Appointments (")}{todayAppointments.length})
          </h1>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#F6F9F7] border-b border-[#E5ECE8] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                  <th className="px-4 py-3">{t("Time")}</th>
                  <th className="px-4 py-3">{t("Booking Code")}</th>
                  <th className="px-4 py-3">{t("Patient")}</th>
                  <th className="px-4 py-3">{t("Reason")}</th>
                  <th className="px-4 py-3">{t("Status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF2EF]">
                {todayAppointments.map((apt) => {
                  const pat = state.patients.find((p) => p.id === apt.patientId);
                  return (
                    <tr key={apt.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-[#10211B]">
                        {apt.timeSlot}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#0F7655]">
                        {apt.bookingCode}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#10211B]">
                        {pat?.name} <span className="text-xs text-[#546860]">({pat?.mrn})</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#546860]">{apt.reason}</td>
                      <td className="px-4 py-3">
                        <StatusLabel status={apt.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'waiting') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              {t("Active Waiting Room ·")}{' '} {doctor.roomNumber}
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              {t("My Live Waiting List")}
            </h1>
          </div>
          <button
            type="button"
            disabled={
              Boolean(snapshot.currentEntry) ||
              Boolean(snapshot.calledEntry) ||
              snapshot.waitingEntries.length === 0 ||
              snapshot.meta.isPaused
            }
            onClick={() => callNextPatient(doctor.id)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 text-white text-sm font-semibold"
          >
            <Play className="w-4 h-4" />
            {t("Call Next Waiting Patient")}
          </button>
        </div>

        <LiveWaitingListDashboard lockedDoctorId={doctor.id} />
      </div>
    );
  }

  if (activeTab === 'consultation') {
    const cur = snapshot.currentEntry;
    const curPatient = cur ? state.patients.find((p) => p.id === cur.patientId) : null;
    const curVisit = cur?.visitId ? state.visits.find((v) => v.id === cur.visitId) : null;
    const called = snapshot.calledEntry;
    const calledPatient = called ? state.patients.find((p) => p.id === called.patientId) : null;

    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Active Consultation Room ·")}{' '} {doctor.roomNumber} · {snapshot.sessionLabel}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Consultation Status")}
          </h1>
        </div>

        <div className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-5">
          {cur && curPatient ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-4">
                <div>
                  <p className="text-xs font-mono font-bold text-[#0F7655]">
                    {t("ACTIVE QUEUE")}{' '} {cur.tokenNumber} · {curVisit?.visitCode ?? 'OPD Visit'}
                  </p>
                  <h2 className="text-2xl font-bold text-[#10211B] mt-1">{curPatient.name}</h2>
                  <p className="text-sm text-[#546860] mt-0.5">
                    {curPatient.mrn} · {curPatient.age} {t("yrs ·")}{' '} {curPatient.gender} {t("· Blood")}{' '} {curPatient.bloodGroup}
                  </p>
                </div>
                <div className="text-right">
                  <StatusLabel status={cur.extendedStatus} className="text-sm" />
                  <p className="text-xs text-[#546860] mt-1">
                    {t("Started")}{' '} {cur.startedAt ? formatTimeShort(cur.startedAt) : 'Now'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="p-4 rounded-xl bg-[#F6F9F7] border border-[#E5ECE8]">
                  <p className="text-xs font-semibold text-[#546860]">{t("Reason for Visit")}</p>
                  <p className="text-[#10211B] font-medium mt-1">{cur.reason}</p>
                </div>
                <div className="p-4 rounded-xl bg-[#F6F9F7] border border-[#E5ECE8]">
                  <p className="text-xs font-semibold text-[#546860]">{t("Queue Synchronization")}</p>
                  <p className="text-xs text-[#0B5D43] mt-1">
                    {t("Completing marks this consultation")}{' '} <strong>{t("COMPLETED")}</strong>{t(", updates remaining waiting positions, recalculates dynamic wait estimates, and prepares you to explicitly call the next patient.")}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => completeConsultation(doctor.id)}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
              >
                <CheckCircle2 className="w-4 h-4" />
                {t("Complete Consultation")}
              </button>
            </>
          ) : called && calledPatient ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-4">
                <div>
                  <p className="text-xs font-mono font-bold text-[#0F7655]">
                    {t("CALLED TO ROOM · QUEUE")}{' '} {called.tokenNumber}
                  </p>
                  <h2 className="text-2xl font-bold text-[#10211B] mt-1">{calledPatient.name}</h2>
                  <p className="text-sm text-[#546860] mt-0.5">
                    {calledPatient.mrn} · {called.type === 'walk-in' ? 'Walk-in' : 'Appointment'} · {called.reason}
                  </p>
                </div>
                <StatusLabel status="CALLED" className="text-sm" />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => startConsultation(doctor.id, called.id)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
                >
                  <Play className="w-4 h-4" />
                  {t("Start Consultation")}
                </button>
                <button
                  type="button"
                  onClick={() => skipPatient(doctor.id, called.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#B45309] hover:bg-[#FFFBEB]"
                >
                  <SkipForward className="w-4 h-4" />
                  {t("Skip Patient")}
                </button>
                <button
                  type="button"
                  onClick={() => markPatientAbsent(doctor.id, called.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                >
                  <UserX className="w-4 h-4" />
                  {t("Mark No-Show")}
                </button>
              </div>
            </div>
          ) : (
            <div className="text-center py-8 space-y-3">
              <Stethoscope className="w-9 h-9 text-[#0F7655] mx-auto" />
              <h2 className="text-lg font-semibold text-[#10211B]">{t("No Active Consultation")}</h2>
              <p className="text-sm text-[#546860]">
                {snapshot.waitingEntries.length} {t("patient(s) waiting in your queue.")}
              </p>
              <button
                type="button"
                disabled={snapshot.waitingEntries.length === 0 || snapshot.meta.isPaused}
                onClick={() => callNextPatient(doctor.id)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 text-white text-sm font-semibold"
              >
                <Play className="w-4 h-4" />
                {t("Call Next Patient")}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'visit-info') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Authorized Visit Lifecycle Records")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Patient Visit Information (")}{doctorVisits.length})
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {t("Scoped strictly to visits assigned to")}{' '} {doctor.name}{t(", displaying live Visit status and Consultation status.")}
          </p>
        </div>

        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-[#F6F9F7] border-b border-[#E5ECE8] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                  <th className="px-4 py-3">{t("Visit Code")}</th>
                  <th className="px-4 py-3">{t("Patient")}</th>
                  <th className="px-4 py-3">{t("Visit Status")}</th>
                  <th className="px-4 py-3">{t("Consultation Status")}</th>
                  <th className="px-4 py-3">{t("Reason")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF2EF]">
                {doctorVisits.map((v) => {
                  const pat = state.patients.find((p) => p.id === v.patientId);
                  return (
                    <tr key={v.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-[#0F7655]">
                        {v.visitCode}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#10211B]">
                        {pat?.name} <span className="text-xs text-[#546860]">({pat?.mrn})</span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel status={v.visitStatus} />
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel status={v.consultationStatus} />
                      </td>
                      <td className="px-4 py-3 text-xs text-[#546860]">{v.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'settings') {
    return (
      <div className="space-y-6 max-w-2xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Clinician Preferences")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Doctor Portal Settings")}
          </h1>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-4 text-sm">
          <p className="text-[#546860]">
            {t("Signed in as")}{' '} <strong className="text-[#10211B]">{doctor.name}</strong> ({doctor.email}{t("). Administrative controls (hospital settings, other doctors' records, billing, and surgery scheduling) are strictly isolated from the Doctor Portal.")}
          </p>
          <div className="pt-3 border-t border-[#E5ECE8] space-y-3">
            <p className="text-xs font-semibold text-[#10211B]">{t("Report Queue Delay Broadcast")}</p>
            <div className="flex flex-wrap gap-2">
              <input
                type="number"
                min={0}
                max={120}
                value={delayMinutes}
                onChange={(e) => setDelayMinutes(Number(e.target.value))}
                className="w-24 px-3 py-2 text-sm font-mono border border-[#DCE5E0] rounded-lg"
              />
              <input
                type="text"
                value={delayReason}
                onChange={(e) => setDelayReason(e.target.value)}
                className="flex-1 px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
              <button
                type="button"
                onClick={() => reportDoctorDelay(doctor.id, delayMinutes, delayReason)}
                className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
              >
                {t("Update Delay")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Default: Doctor Overview
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-[#DCE5E0] rounded-xl p-5">
        <div className="flex items-center gap-4">
          <DoctorAvatar
            name={doctor.name}
            avatarUrl={doctor.avatarUrl}
            monogramBg={doctor.monogramBg}
            size="lg"
          />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              {t("Clinician Dashboard ·")}{' '} {dept?.name} · {doctor.roomNumber}
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              {doctor.name}
            </h1>
            <p className="text-xs text-[#546860] mt-0.5">
              {doctor.startTime} – {doctor.endTime} · {doctor.consultationDuration} {t("min avg consultation · Status:")}{' '}
              <StatusLabel status={doctor.availability} />
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {snapshot.currentEntry ? (
            <button
              type="button"
              onClick={() => completeConsultation(doctor.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
            >
              <CheckCircle2 className="w-4 h-4" />
              {t("Complete")}{' '} {snapshot.currentEntry.tokenNumber}
            </button>
          ) : snapshot.calledEntry ? (
            <button
              type="button"
              onClick={() => startConsultation(doctor.id, snapshot.calledEntry!.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
            >
              <Stethoscope className="w-4 h-4" />
              {t("Start Consultation (")}{snapshot.calledEntry.tokenNumber})
            </button>
          ) : (
            <button
              type="button"
              disabled={snapshot.waitingEntries.length === 0 || snapshot.meta.isPaused}
              onClick={() => callNextPatient(doctor.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 text-white text-xs font-semibold"
            >
              <Play className="w-4 h-4" />
              {t("Call Next Patient")}
            </button>
          )}
          {snapshot.meta.isPaused ? (
            <button
              type="button"
              onClick={() => resumeQueue(doctor.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#ECF6F2] text-[#0F7655] text-xs font-semibold"
            >
              <PlayCircle className="w-4 h-4" />
              {t("Resume Queue")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => pauseQueue(doctor.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FFFBEB] text-[#B45309] text-xs font-semibold"
            >
              <PauseCircle className="w-4 h-4" />
              {t("Pause Queue")}
            </button>
          )}
        </div>
      </div>

      {/* Prominent 5 Summary Cards + 10-Column Live Waiting List Table + Doctor Room Controls */}
      <LiveQueuesModule lockedDoctorId={doctor.id} />
    </div>
  );
};
