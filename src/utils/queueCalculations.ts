import {
  Appointment,
  Department,
  Doctor,
  DoctorQueueMeta,
  MediFlowState,
  QueueEntry,
} from '../types/mediflow';
import { getTodayISO } from '../data/seedData';

export interface DoctorQueueSnapshot {
  doctor: Doctor;
  meta: DoctorQueueMeta;
  currentEntry: QueueEntry | null;
  waitingEntries: QueueEntry[];
  skippedEntries: QueueEntry[];
  completedEntries: QueueEntry[];
  absentEntries: QueueEntry[];
  nextEntry: QueueEntry | null;
  activeCount: number;
  estimatedNewWaitMinutes: number;
  isCongested: boolean;
}

export interface PatientQueuePosition {
  entry: QueueEntry;
  doctor: Doctor;
  department: Department | undefined;
  meta: DoctorQueueMeta;
  nowServingToken: string | null;
  patientsAhead: number;
  waitingBeforeCount: number;
  estimatedWaitMinutes: number;
  progressPercent: number;
}

export function getDoctorQueueSnapshot(
  state: MediFlowState,
  doctorId: string
): DoctorQueueSnapshot | null {
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) return null;

  const meta: DoctorQueueMeta = state.queueMeta[doctorId] ?? {
    doctorId,
    branchId: doctor.branchId,
    isPaused: false,
    delayMinutes: 0,
    lastUpdated: state.lastUpdated,
    nextTokenSequence: 1,
  };

  const entries = state.queueEntries
    .filter((q) => q.doctorId === doctorId)
    .sort((a, b) => {
      // Emergency priority entries jump ahead among waiting entries
      if (a.status === 'waiting' && b.status === 'waiting' && a.priority !== b.priority) {
        return a.priority === 'emergency' ? -1 : 1;
      }
      return a.tokenSequence - b.tokenSequence;
    });

  const currentEntry = entries.find((e) => e.status === 'in-consultation') ?? null;
  const waitingEntries = entries.filter((e) => e.status === 'waiting');
  const skippedEntries = entries.filter((e) => e.status === 'skipped');
  const completedEntries = entries.filter((e) => e.status === 'completed');
  const absentEntries = entries.filter((e) => e.status === 'absent');
  const nextEntry = waitingEntries[0] ?? null;

  const activeCount = (currentEntry ? 1 : 0) + waitingEntries.length;
  const estimatedNewWaitMinutes =
    activeCount * doctor.consultationDuration + meta.delayMinutes;
  const threshold = state.queuePolicy?.congestionThresholdWaiting ?? 4;
  const isCongested = waitingEntries.length >= threshold || meta.delayMinutes >= 15;

  return {
    doctor,
    meta,
    currentEntry,
    waitingEntries,
    skippedEntries,
    completedEntries,
    absentEntries,
    nextEntry,
    activeCount,
    estimatedNewWaitMinutes,
    isCongested,
  };
}

export function getPatientQueuePosition(
  state: MediFlowState,
  entryId: string
): PatientQueuePosition | null {
  const entry = state.queueEntries.find((q) => q.id === entryId);
  if (!entry) return null;

  const snapshot = getDoctorQueueSnapshot(state, entry.doctorId);
  if (!snapshot) return null;

  const department = state.departments.find((d) => d.id === entry.departmentId);
  const nowServingToken = snapshot.currentEntry?.tokenNumber ?? null;

  if (entry.status === 'in-consultation' || entry.status === 'completed') {
    return {
      entry,
      doctor: snapshot.doctor,
      department,
      meta: snapshot.meta,
      nowServingToken,
      patientsAhead: 0,
      waitingBeforeCount: 0,
      estimatedWaitMinutes: 0,
      progressPercent: 100,
    };
  }

  if (entry.status !== 'waiting') {
    return {
      entry,
      doctor: snapshot.doctor,
      department,
      meta: snapshot.meta,
      nowServingToken,
      patientsAhead: 0,
      waitingBeforeCount: 0,
      estimatedWaitMinutes: 0,
      progressPercent: 0,
    };
  }

  const waitingIdx = snapshot.waitingEntries.findIndex((w) => w.id === entry.id);
  const waitingBeforeCount = waitingIdx >= 0 ? waitingIdx : 0;
  const patientsAhead = waitingBeforeCount + (snapshot.currentEntry ? 1 : 0);
  const estimatedWaitMinutes =
    patientsAhead * snapshot.doctor.consultationDuration + snapshot.meta.delayMinutes;

  const totalScale = Math.max(patientsAhead + snapshot.completedEntries.length + 1, 6);
  const completedShare = totalScale - patientsAhead;
  const progressPercent = Math.min(
    95,
    Math.max(12, Math.round((completedShare / totalScale) * 100))
  );

  return {
    entry,
    doctor: snapshot.doctor,
    department,
    meta: snapshot.meta,
    nowServingToken,
    patientsAhead,
    waitingBeforeCount,
    estimatedWaitMinutes,
    progressPercent,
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
