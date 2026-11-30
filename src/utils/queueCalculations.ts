import {
  Appointment,
  Department,
  Doctor,
  DoctorQueueMeta,
  Hospital,
  HospitalBranch,
  MediFlowState,
  QueueEntry,
} from '../types/mediflow';
import { getTodayISO } from '../data/seedData';
import {
  calculateQueuePositionFromEngine,
  getScopedDoctorQueueSnapshot,
} from '../services/queueEngine';

export interface DoctorQueueSnapshot {
  hospital: Hospital | undefined;
  branch: HospitalBranch | undefined;
  department: Department | undefined;
  doctor: Doctor;
  meta: DoctorQueueMeta;
  scopeKey: string;
  sessionId: string;
  sessionLabel: string;
  currentEntry: QueueEntry | null;
  calledEntry: QueueEntry | null;
  waitingEntries: QueueEntry[];
  skippedEntries: QueueEntry[];
  completedEntries: QueueEntry[];
  absentEntries: QueueEntry[];
  nextEntry: QueueEntry | null;
  activeCount: number;
  effectiveConsultationMinutes: number;
  currentRemainingMinutes: number;
  pauseBufferMinutes: number;
  estimatedNewWaitMinutes: number;
  isCongested: boolean;
}

export interface PatientQueuePosition {
  entry: QueueEntry;
  hospital: Hospital | undefined;
  branch: HospitalBranch | undefined;
  doctor: Doctor;
  department: Department | undefined;
  meta: DoctorQueueMeta;
  nowServingToken: string | null;
  patientsAhead: number;
  queuePosition: number;
  waitingBeforeCount: number;
  estimatedWaitMinutes: number;
  effectiveConsultationMinutes: number;
  isEstimated: true;
  progressPercent: number;
}

export function getDoctorQueueSnapshot(
  state: MediFlowState,
  doctorId: string,
  opts?: { branchId?: string; sessionId?: string; sessionDate?: string }
): DoctorQueueSnapshot | null {
  const scoped = getScopedDoctorQueueSnapshot(state, doctorId, opts);
  if (!scoped) return null;

  const nextEntry = scoped.waitingEntries[0] ?? null;
  const activeCount =
    (scoped.currentEntry ? 1 : 0) +
    (scoped.calledEntry ? 1 : 0) +
    scoped.waitingEntries.length;

  return {
    hospital: scoped.hospital,
    branch: scoped.branch,
    department: scoped.department,
    doctor: scoped.doctor,
    meta: scoped.meta,
    scopeKey: scoped.scopeKey,
    sessionId: scoped.sessionId,
    sessionLabel: scoped.sessionLabel,
    currentEntry: scoped.currentEntry,
    calledEntry: scoped.calledEntry,
    waitingEntries: scoped.waitingEntries,
    skippedEntries: scoped.skippedEntries,
    completedEntries: scoped.completedEntries,
    absentEntries: scoped.absentEntries,
    nextEntry,
    activeCount,
    effectiveConsultationMinutes: scoped.effectiveConsultationMinutes,
    currentRemainingMinutes: scoped.currentRemainingMinutes,
    pauseBufferMinutes: scoped.pauseBufferMinutes,
    estimatedNewWaitMinutes: scoped.estimatedNewWaitMinutes,
    isCongested: scoped.isCongested || scoped.meta.delayMinutes >= 15,
  };
}

export function getPatientQueuePosition(
  state: MediFlowState,
  entryId: string
): PatientQueuePosition | null {
  const calc = calculateQueuePositionFromEngine(state, entryId);
  if (!calc) return null;

  const waitingBeforeCount = Math.max(
    0,
    calc.patientsAhead -
      (calc.nowServingToken && calc.entry.status === 'waiting' ? 1 : 0)
  );

  return {
    entry: calc.entry,
    hospital: calc.hospital,
    branch: calc.branch,
    doctor: calc.doctor,
    department: calc.department,
    meta: calc.meta,
    nowServingToken: calc.nowServingToken,
    patientsAhead: calc.patientsAhead,
    queuePosition: calc.queuePosition,
    waitingBeforeCount,
    estimatedWaitMinutes: calc.estimatedWaitMinutes,
    effectiveConsultationMinutes: calc.effectiveConsultationMinutes,
    isEstimated: true,
    progressPercent: calc.progressPercent,
  };
}

export function generateTimeSlotsForDoctor(
  doctor: Doctor,
  date: string,
  appointments: Appointment[]
): Array<{ time: string; booked: boolean }> {
  const [startH, startM] = doctor.startTime.split(':').map(Number);
  const [endH, endM] = doctor.endTime.split(':').map(Number);

  const startTotal = startH * 60 + startM;
  const endTotal = endH * 60 + endM;
  const step = 30;

  const bookedSlots = new Set(
    appointments
      .filter(
        (a) =>
          a.doctorId === doctor.id &&
          a.date === date &&
          a.status !== 'cancelled'
      )
      .map((a) => a.timeSlot)
  );

  const slots: Array<{ time: string; booked: boolean }> = [];
  for (let mins = startTotal; mins + 15 <= endTotal; mins += step) {
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    const label = `${hh}:${mm}`;
    slots.push({ time: label, booked: bookedSlots.has(label) });
  }

  return slots;
}

export function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '--:--';
  }
}

export function formatTimeSlot12h(timeSlot?: string): string {
  if (!timeSlot) return 'Walk-in';
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeSlot.trim());
  if (!match) return timeSlot;
  const h = Number(match[1]);
  const m = match[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

export const formatSlotTime12h = formatTimeSlot12h;

export function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export interface DashboardMetrics {
  totalPatients: number;
  totalDoctors: number;
  activeDoctors: number;
  availableDoctors: number;
  todaysAppointments: number;
  checkedInVisits: number;
  completedVisits: number;
  walkInRegistrations: number;
  patientsWaiting: number;
  inConsultationNow: number;
  completedConsultations: number;
  cancelledAppointments: number;
  cancellationRate: number;
  averageWaitTimeMinutes: number;
  delayedDoctorsCount: number;
  congestedQueuesCount: number;
  pendingAdmissions: number;
  activeAdmissions: number;
  totalBeds: number;
  availableBeds: number;
  occupiedBeds: number;
  surgeriesToday: number;
  pendingLabOrders: number;
  pendingPharmacyOrders: number;
}

export function computeDashboardMetrics(
  state: MediFlowState,
  filters?: { hospitalId?: string; branchId?: string; departmentId?: string; doctorId?: string }
): DashboardMetrics {
  const today = getTodayISO();

  const matchScope = (item: { hospitalId?: string; branchId?: string; departmentId?: string; doctorId?: string }) => {
    if (filters?.hospitalId && filters.hospitalId !== 'all' && item.hospitalId && item.hospitalId !== filters.hospitalId) return false;
    if (filters?.branchId && filters.branchId !== 'all' && item.branchId && item.branchId !== filters.branchId) return false;
    if (filters?.departmentId && filters.departmentId !== 'all' && item.departmentId && item.departmentId !== filters.departmentId) return false;
    if (filters?.doctorId && filters.doctorId !== 'all' && item.doctorId && item.doctorId !== filters.doctorId) return false;
    return true;
  };

  const scopedDoctors = state.doctors.filter(matchScope);
  const scopedAppointments = state.appointments.filter(matchScope);
  const scopedQueues = state.queueEntries.filter(matchScope);
  const scopedVisits = state.visits.filter(matchScope);
  const scopedBeds = state.beds.filter((b) =>
    matchScope({ hospitalId: b.hospitalId, branchId: b.branchId, departmentId: b.departmentId })
  );
  const scopedAdmissions = state.admissions.filter((a) =>
    matchScope({ hospitalId: a.hospitalId, branchId: a.branchId, departmentId: a.departmentId })
  );

  const totalPatients = state.patients.length;
  const totalDoctors = scopedDoctors.length;
  const activeDoctors = scopedDoctors.filter((d) => d.active).length;
  const availableDoctors = scopedDoctors.filter((d) => d.active && d.availability === 'available').length;

  const todaysAppointments = scopedAppointments.filter(
    (a) => a.date === today && a.status !== 'cancelled'
  ).length;

  const checkedInVisits = scopedVisits.filter((v) => v.visitStatus === 'CHECKED_IN').length;
  const completedVisits = scopedVisits.filter((v) => v.visitStatus === 'COMPLETED').length;
  const walkInRegistrations = scopedQueues.filter((q) => q.type === 'walk-in').length;
  const patientsWaiting = scopedQueues.filter((q) => q.status === 'waiting').length;
  const inConsultationNow = scopedQueues.filter((q) => q.status === 'in-consultation').length;
  const completedConsultations = scopedQueues.filter((q) => q.status === 'completed').length;

  const totalAppointments = scopedAppointments.length;
  const cancelledAppointments = scopedAppointments.filter((a) => a.status === 'cancelled').length;
  const cancellationRate =
    totalAppointments > 0 ? Math.round((cancelledAppointments / totalAppointments) * 100) : 0;

  const waitSamples: number[] = [];
  for (const q of scopedQueues) {
    if (typeof q.actualWaitMinutes === 'number') {
      waitSamples.push(q.actualWaitMinutes);
    } else if (q.status === 'waiting') {
      const pos = getPatientQueuePosition(state, q.id);
      if (pos) waitSamples.push(pos.estimatedWaitMinutes);
    }
  }
  const averageWaitTimeMinutes =
    waitSamples.length > 0
      ? Math.round(waitSamples.reduce((sum, n) => sum + n, 0) / waitSamples.length)
      : 0;

  const delayedDoctorsCount = scopedDoctors.filter(
    (d) => (state.queueMeta[d.id]?.delayMinutes ?? 0) > 0
  ).length;

  const congestedQueuesCount = scopedDoctors.filter(
    (d) => getDoctorQueueSnapshot(state, d.id)?.isCongested
  ).length;

  const pendingAdmissions = scopedAdmissions.filter((a) => a.status === 'REQUESTED').length;
  const activeAdmissions = scopedAdmissions.filter(
    (a) => a.status === 'ADMITTED' || a.status === 'DISCHARGE_IN_PROGRESS'
  ).length;

  const totalBeds = scopedBeds.length;
  const availableBeds = scopedBeds.filter((b) => b.status === 'AVAILABLE').length;
  const occupiedBeds = scopedBeds.filter((b) => b.status === 'OCCUPIED').length;

  const surgeriesToday = state.surgeries.filter((s) => s.scheduledDate === today).length;
  const pendingLabOrders = state.labOrders.filter((l) => l.status !== 'REPORT_READY').length;
  const pendingPharmacyOrders = state.pharmacyOrders.filter((p) => p.status !== 'COLLECTED').length;

  return {
    totalPatients,
    totalDoctors,
    activeDoctors,
    availableDoctors,
    todaysAppointments,
    checkedInVisits,
    completedVisits,
    walkInRegistrations,
    patientsWaiting,
    inConsultationNow,
    completedConsultations,
    cancelledAppointments,
    cancellationRate,
    averageWaitTimeMinutes,
    delayedDoctorsCount,
    congestedQueuesCount,
    pendingAdmissions,
    activeAdmissions,
    totalBeds,
    availableBeds,
    occupiedBeds,
    surgeriesToday,
    pendingLabOrders,
    pendingPharmacyOrders,
  };
}
