import {
  AuthSession,
  AuthorizedPatientQueueView,
  Department,
  Doctor,
  DoctorQueueMeta,
  ExtendedQueueStatus,
  Hospital,
  HospitalBranch,
  MediFlowState,
  NotificationItem,
  NotificationType,
  QueueEntry,
  VisitRecord,
} from '../types/mediflow';

export const DEFAULT_QUEUE_SESSION_ID = 'sess-morning';
export const DEFAULT_QUEUE_SESSION_LABEL = 'Morning OPD Session';

export const QUEUE_APPROACHING_MESSAGE =
  'Your turn is approaching. Please stay near the consultation area.';
export const QUEUE_CALLED_MESSAGE =
  'Your doctor is ready. Please proceed to the consultation room.';

/**
 * Authoritative state transition table for all 11 queue statuses.
 */
export const VALID_QUEUE_TRANSITIONS: Record<ExtendedQueueStatus, ExtendedQueueStatus[]> = {
  BOOKED: ['CHECKED_IN', 'WAITING', 'CANCELLED'],
  CHECKED_IN: [
    'WAITING',
    'APPROACHING',
    'CALLED',
    'SKIPPED',
    'NO_SHOW',
    'CANCELLED',
    'PAUSED',
  ],
  WAITING: [
    'WAITING',
    'APPROACHING',
    'CALLED',
    'SKIPPED',
    'NO_SHOW',
    'CANCELLED',
    'PAUSED',
  ],
  APPROACHING: [
    'WAITING',
    'APPROACHING',
    'CALLED',
    'SKIPPED',
    'NO_SHOW',
    'CANCELLED',
    'PAUSED',
  ],
  CALLED: ['IN_CONSULTATION', 'SKIPPED', 'NO_SHOW', 'WAITING', 'APPROACHING', 'CANCELLED', 'PAUSED'],
  IN_CONSULTATION: ['COMPLETED'],
  PAUSED: ['PAUSED', 'WAITING', 'APPROACHING', 'CALLED', 'SKIPPED', 'NO_SHOW', 'CANCELLED'],
  SKIPPED: ['WAITING', 'APPROACHING', 'CALLED', 'NO_SHOW', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function validateQueueTransition(
  from: ExtendedQueueStatus,
  to: ExtendedQueueStatus
): boolean {
  return VALID_QUEUE_TRANSITIONS[from]?.includes(to) ?? false;
}

export function getQueueScopeKey(
  hospitalId: string,
  branchId: string,
  doctorId: string,
  sessionId: string = DEFAULT_QUEUE_SESSION_ID
): string {
  return `${hospitalId}::${branchId}::${doctorId}::${sessionId}`;
}

export function getDepartmentQueuePrefix(departmentId: string, dept?: Department): string {
  const fixed: Record<string, string> = {
    'dept-cardio': 'A',
    'dept-gen': 'B',
    'dept-neuro': 'N',
    'dept-peds': 'P',
    'dept-ortho': 'O',
    'dept-derm': 'D',
    'dept-gyn': 'M',
  };
  if (fixed[departmentId]) return fixed[departmentId];
  const codeChar = dept?.code?.trim().charAt(0).toUpperCase();
  return codeChar && /[A-Z]/.test(codeChar) ? codeChar : 'Q';
}

export function formatQueueNumber(
  seq: number,
  departmentId: string,
  dept?: Department
): string {
  const prefix = getDepartmentQueuePrefix(departmentId, dept);
  return `${prefix}-${String(seq).padStart(3, '0')}`;
}

export type NormalizedDoctorQueueMeta = DoctorQueueMeta & {
  hospitalId: string;
  sessionId: string;
  sessionLabel: string;
  revision: number;
};

export function getDoctorQueueMeta(
  state: MediFlowState,
  doctor: Doctor
): NormalizedDoctorQueueMeta {
  const existing = state.queueMeta[doctor.id];
  if (existing) {
    return {
      ...existing,
      hospitalId: existing.hospitalId || doctor.hospitalId,
      branchId: existing.branchId || doctor.branchId,
      sessionId: existing.sessionId || DEFAULT_QUEUE_SESSION_ID,
      sessionLabel: existing.sessionLabel || DEFAULT_QUEUE_SESSION_LABEL,
      revision: typeof existing.revision === 'number' ? existing.revision : 1,
    };
  }
  return {
    hospitalId: doctor.hospitalId,
    doctorId: doctor.id,
    branchId: doctor.branchId,
    sessionId: DEFAULT_QUEUE_SESSION_ID,
    sessionLabel: DEFAULT_QUEUE_SESSION_LABEL,
    isPaused: false,
    delayMinutes: 0,
    lastUpdated: state.lastUpdated,
    nextTokenSequence: 1,
    revision: 1,
  };
}

/**
 * Authorization guard for queue mutations (Admin scoped to hospital, Doctor scoped to own queue).
 */
export function canManageDoctorQueue(
  session: AuthSession | null,
  doctor: Doctor
): { allowed: boolean; reason?: string } {
  if (!session) {
    return { allowed: false, reason: 'Authentication required to manage live queues.' };
  }
  if (session.role === 'patient') {
    return { allowed: false, reason: 'Patients cannot modify clinical queue state.' };
  }
  if (session.role === 'doctor') {
    if (session.userId !== doctor.id) {
      return {
        allowed: false,
        reason: 'Doctors can only manage their own assigned live queue.',
      };
    }
    return { allowed: true };
  }
  if (session.role === 'admin') {
    if (session.hospitalId && session.hospitalId !== doctor.hospitalId) {
      return {
        allowed: false,
        reason: 'Hospital administrators can only manage queues within their authorized hospital.',
      };
    }
    return { allowed: true };
  }
  return { allowed: false, reason: 'Unauthorized role.' };
}

/**
 * Dynamic consultation pace calculator:
 * Combines doctor's historical consultation duration with actual completed consultations
 * from the active session (clamped against outliers).
 */
export function calculateDynamicConsultationPace(
  doctor: Doctor,
  completedEntries: QueueEntry[]
): number {
  const baseline = Math.max(5, doctor.consultationDuration || 15);
  const actualDurations: number[] = [];

  for (const entry of completedEntries) {
    if (
      typeof entry.actualConsultationMinutes === 'number' &&
      entry.actualConsultationMinutes > 0
    ) {
      actualDurations.push(Math.min(60, Math.max(4, entry.actualConsultationMinutes)));
      continue;
    }
    if (entry.startedAt && entry.completedAt) {
      const diffMins = Math.round(
        (new Date(entry.completedAt).getTime() - new Date(entry.startedAt).getTime()) / 60000
      );
      if (diffMins >= 3 && diffMins <= 90) {
        actualDurations.push(diffMins);
      }
    }
  }

  if (actualDurations.length === 0) {
    return baseline;
  }

  const sessionAvg =
    actualDurations.reduce((sum, mins) => sum + mins, 0) / actualDurations.length;
  // Smoothly blend session pace into historical pace (up to 65% weight once 3+ consults complete)
  const sessionWeight = Math.min(0.65, actualDurations.length * 0.22);
  return Math.max(5, Math.round(baseline * (1 - sessionWeight) + sessionAvg * sessionWeight));
}

export interface ScopedDoctorQueueSnapshot {
  hospital: Hospital | undefined;
  branch: HospitalBranch | undefined;
  doctor: Doctor;
  department: Department | undefined;
  meta: NormalizedDoctorQueueMeta;
  scopeKey: string;
  sessionId: string;
  sessionLabel: string;
  currentEntry: QueueEntry | null;
  calledEntry: QueueEntry | null;
  waitingEntries: QueueEntry[];
  completedEntries: QueueEntry[];
  skippedEntries: QueueEntry[];
  absentEntries: QueueEntry[];
  effectiveConsultationMinutes: number;
  currentRemainingMinutes: number;
  pauseBufferMinutes: number;
  estimatedNewWaitMinutes: number;
  avgActualWaitMinutes: number;
  isCongested: boolean;
}

export function getScopedDoctorQueueSnapshot(
  state: MediFlowState,
  doctorId: string,
  opts?: { branchId?: string; sessionId?: string; nowMs?: number }
): ScopedDoctorQueueSnapshot | null {
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) return null;

  const meta = getDoctorQueueMeta(state, doctor);
  const targetHospitalId = doctor.hospitalId;
  const targetBranchId = opts?.branchId ?? meta.branchId ?? doctor.branchId;
  const targetSessionId = opts?.sessionId ?? meta.sessionId ?? DEFAULT_QUEUE_SESSION_ID;
  const nowMs = opts?.nowMs ?? Date.now();

  const hospital = state.hospitals.find((h) => h.id === targetHospitalId);
  const branch = hospital?.branches.find((b) => b.id === targetBranchId);
  const department = state.departments.find((dp) => dp.id === doctor.departmentId);

  const scopedEntries = state.queueEntries.filter(
    (e) =>
      e.hospitalId === targetHospitalId &&
      e.branchId === targetBranchId &&
      e.doctorId === doctor.id &&
      (e.sessionId || DEFAULT_QUEUE_SESSION_ID) === targetSessionId
  );

  const currentEntry =
    scopedEntries.find((e) => e.status === 'in-consultation') ?? null;

  const calledEntry =
    scopedEntries.find((e) => e.status === 'called') ?? null;

  // Strictly active waiting entries only (excludes completed, cancelled, no-show, skipped, called, in-consultation)
  const waitingEntries = scopedEntries
    .filter((e) => e.status === 'waiting' && e.extendedStatus !== 'CANCELLED')
    .sort((a, b) => {
      if (a.priority === 'emergency' && b.priority !== 'emergency') return -1;
      if (b.priority === 'emergency' && a.priority !== 'emergency') return 1;
      if (a.tokenSequence !== b.tokenSequence) return a.tokenSequence - b.tokenSequence;
      return new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime();
    });

  const completedEntries = scopedEntries.filter((e) => e.status === 'completed');
  const skippedEntries = scopedEntries.filter((e) => e.status === 'skipped');
  const absentEntries = scopedEntries.filter((e) => e.status === 'absent');

  const effectiveConsultationMinutes = calculateDynamicConsultationPace(
    doctor,
    completedEntries
  );

  // Remaining time for currently active consultation
  let currentRemainingMinutes = 0;
  if (currentEntry) {
    const startedMs = currentEntry.startedAt
      ? new Date(currentEntry.startedAt).getTime()
      : nowMs;
    const elapsedMin = Math.max(0, (nowMs - startedMs) / 60000);
    currentRemainingMinutes = Math.max(
      2,
      Math.round(effectiveConsultationMinutes - elapsedMin)
    );
  }

  // Queue pause adds a transparent hold estimate
  let pauseBufferMinutes = 0;
  if (meta.isPaused) {
    const pausedMs = meta.pausedAt ? new Date(meta.pausedAt).getTime() : nowMs;
    const pausedElapsed = Math.max(0, Math.round((nowMs - pausedMs) / 60000));
    pauseBufferMinutes = Math.max(10, pausedElapsed + 5);
  }

  const estimatedNewWaitMinutes =
    currentRemainingMinutes +
    (calledEntry ? effectiveConsultationMinutes : 0) +
    waitingEntries.length * effectiveConsultationMinutes +
    meta.delayMinutes +
    pauseBufferMinutes;

  const completedWaits = completedEntries
    .map((e) => e.actualWaitMinutes)
    .filter((v): v is number => typeof v === 'number' && v >= 0);

  const avgActualWaitMinutes =
    completedWaits.length > 0
      ? Math.round(
          completedWaits.reduce((sum, n) => sum + n, 0) / completedWaits.length
        )
      : effectiveConsultationMinutes;

  return {
    hospital,
    branch,
    doctor,
    department,
    meta,
    scopeKey: getQueueScopeKey(
      targetHospitalId,
      targetBranchId,
      doctor.id,
      targetSessionId
    ),
    sessionId: targetSessionId,
    sessionLabel: meta.sessionLabel,
    currentEntry,
    calledEntry,
    waitingEntries,
    completedEntries,
    skippedEntries,
    absentEntries,
    effectiveConsultationMinutes,
    currentRemainingMinutes,
    pauseBufferMinutes,
    estimatedNewWaitMinutes,
    avgActualWaitMinutes,
    isCongested: waitingEntries.length >= state.queuePolicy.congestionThresholdWaiting,
  };
}

export interface CalculatedQueuePosition {
  entry: QueueEntry;
  hospital: Hospital | undefined;
  branch: HospitalBranch | undefined;
  doctor: Doctor;
  department: Department | undefined;
  meta: NormalizedDoctorQueueMeta;
  patientsAhead: number;
  queuePosition: number;
  estimatedWaitMinutes: number;
  effectiveConsultationMinutes: number;
  nowServingToken: string | null;
  progressPercent: number;
}

export function calculateQueuePositionFromEngine(
  state: MediFlowState,
  entryId: string,
  nowMs: number = Date.now()
): CalculatedQueuePosition | null {
  const entry = state.queueEntries.find((e) => e.id === entryId);
  if (!entry) return null;

  const snapshot = getScopedDoctorQueueSnapshot(state, entry.doctorId, {
    branchId: entry.branchId,
    sessionId: entry.sessionId || DEFAULT_QUEUE_SESSION_ID,
    nowMs,
  });
  if (!snapshot) return null;

  const nowServingToken =
    snapshot.currentEntry?.tokenNumber ?? snapshot.calledEntry?.tokenNumber ?? null;

  if (entry.status === 'completed') {
    return {
      entry,
      hospital: snapshot.hospital,
      branch: snapshot.branch,
      doctor: snapshot.doctor,
      department: snapshot.department,
      meta: snapshot.meta,
      patientsAhead: 0,
      queuePosition: 0,
      estimatedWaitMinutes: 0,
      effectiveConsultationMinutes: snapshot.effectiveConsultationMinutes,
      nowServingToken,
      progressPercent: 100,
    };
  }

  if (entry.status === 'in-consultation') {
    return {
      entry,
      hospital: snapshot.hospital,
      branch: snapshot.branch,
      doctor: snapshot.doctor,
      department: snapshot.department,
      meta: snapshot.meta,
      patientsAhead: 0,
      queuePosition: 0,
      estimatedWaitMinutes: 0,
      effectiveConsultationMinutes: snapshot.effectiveConsultationMinutes,
      nowServingToken: entry.tokenNumber,
      progressPercent: 86,
    };
  }

  if (entry.status === 'called') {
    const ahead = snapshot.currentEntry ? 1 : 0;
    const estWait = snapshot.currentEntry ? snapshot.currentRemainingMinutes : 0;
    return {
      entry,
      hospital: snapshot.hospital,
      branch: snapshot.branch,
      doctor: snapshot.doctor,
      department: snapshot.department,
      meta: snapshot.meta,
      patientsAhead: ahead,
      queuePosition: 1,
      estimatedWaitMinutes: estWait,
      effectiveConsultationMinutes: snapshot.effectiveConsultationMinutes,
      nowServingToken: snapshot.currentEntry?.tokenNumber ?? entry.tokenNumber,
      progressPercent: 72,
    };
  }

  if (entry.status === 'skipped' || entry.status === 'absent') {
    return {
      entry,
      hospital: snapshot.hospital,
      branch: snapshot.branch,
      doctor: snapshot.doctor,
      department: snapshot.department,
      meta: snapshot.meta,
      patientsAhead: 0,
      queuePosition: 0,
      estimatedWaitMinutes: 0,
      effectiveConsultationMinutes: snapshot.effectiveConsultationMinutes,
      nowServingToken,
      progressPercent: 0,
    };
  }

  // Active waiting patient
  const waitingIndex = snapshot.waitingEntries.findIndex((e) => e.id === entry.id);
  const safeWaitingIndex = waitingIndex === -1 ? snapshot.waitingEntries.length : waitingIndex;

  const activeConsultAhead = snapshot.currentEntry ? 1 : 0;
  const calledAhead = snapshot.calledEntry ? 1 : 0;
  const patientsAhead = safeWaitingIndex + calledAhead + activeConsultAhead;
  const queuePosition = patientsAhead + 1;

  const estimatedWaitMinutes = Math.max(
    0,
    (snapshot.currentEntry ? snapshot.currentRemainingMinutes : 0) +
      (snapshot.calledEntry ? snapshot.effectiveConsultationMinutes : 0) +
      safeWaitingIndex * snapshot.effectiveConsultationMinutes +
      snapshot.meta.delayMinutes +
      snapshot.pauseBufferMinutes
  );

  // Smooth stage-aligned progress (Checked In = 18%, Waiting = 35..52%, Approaching = 58..66%)
  const totalActive = Math.max(
    1,
    snapshot.waitingEntries.length + activeConsultAhead + calledAhead
  );
  const relativeRatio = Math.max(0, Math.min(1, (totalActive - patientsAhead) / totalActive));
  const progressPercent =
    entry.extendedStatus === 'APPROACHING'
      ? Math.max(54, Math.min(66, Math.round(48 + relativeRatio * 18)))
      : Math.max(22, Math.min(52, Math.round(22 + relativeRatio * 30)));

  return {
    entry,
    hospital: snapshot.hospital,
    branch: snapshot.branch,
    doctor: snapshot.doctor,
    department: snapshot.department,
    meta: snapshot.meta,
    patientsAhead,
    queuePosition,
    estimatedWaitMinutes,
    effectiveConsultationMinutes: snapshot.effectiveConsultationMinutes,
    nowServingToken,
    progressPercent,
  };
}

/**
 * Privacy-safe read projection for the Patient Portal.
 * Enforces strict authorization: a logged-in patient can NEVER read another patient's queue entry,
 * and the returned object strips all other patients' personal data.
 */
export function getAuthorizedPatientQueueView(
  state: MediFlowState,
  session: AuthSession | null,
  requestedPatientId?: string,
  nowMs: number = Date.now()
): {
  authorized: boolean;
  error?: string;
  view: AuthorizedPatientQueueView | null;
  pendingBookedCount: number;
} {
  if (!session) {
    return {
      authorized: false,
      error: 'Authentication required to view live queue status.',
      view: null,
      pendingBookedCount: 0,
    };
  }

  const effectivePatientId =
    session.role === 'patient'
      ? session.userId
      : requestedPatientId ?? state.selectedPatientId;

  if (
    session.role === 'patient' &&
    requestedPatientId &&
    requestedPatientId !== session.userId
  ) {
    return {
      authorized: false,
      error: 'Access denied: Patients may only access their own live queue record.',
      view: null,
      pendingBookedCount: 0,
    };
  }

  const pendingBookedCount = state.appointments.filter(
    (a) => a.patientId === effectivePatientId && a.status === 'confirmed'
  ).length;

  // Prefer active queue entry (in-consultation > called > waiting), else most recently completed entry
  const patientEntries = state.queueEntries
    .filter((e) => e.patientId === effectivePatientId)
    .sort((a, b) => new Date(b.checkedInAt).getTime() - new Date(a.checkedInAt).getTime());

  const activeEntry =
    patientEntries.find((e) => e.status === 'in-consultation') ??
    patientEntries.find((e) => e.status === 'called') ??
    patientEntries.find((e) => e.status === 'waiting') ??
    patientEntries.find((e) => e.status === 'completed') ??
    null;

  if (!activeEntry) {
    return { authorized: true, view: null, pendingBookedCount };
  }

  const calc = calculateQueuePositionFromEngine(state, activeEntry.id, nowMs);
  if (!calc) {
    return { authorized: true, view: null, pendingBookedCount };
  }

  const linkedAppt = activeEntry.appointmentId
    ? state.appointments.find((a) => a.id === activeEntry.appointmentId)
    : undefined;

  let calloutType: AuthorizedPatientQueueView['calloutType'] = 'none';
  let calloutMessage: string | undefined;

  if (activeEntry.extendedStatus === 'CALLED' || activeEntry.status === 'called') {
    calloutType = 'called';
    calloutMessage = QUEUE_CALLED_MESSAGE;
  } else if (
    activeEntry.extendedStatus === 'IN_CONSULTATION' ||
    activeEntry.status === 'in-consultation'
  ) {
    calloutType = 'in-consultation';
    calloutMessage = `Your consultation with ${calc.doctor.name} is currently in progress in ${calc.doctor.roomNumber}.`;
  } else if (activeEntry.status === 'completed' || activeEntry.extendedStatus === 'COMPLETED') {
    calloutType = 'completed';
    calloutMessage = `Your consultation with ${calc.doctor.name} is complete.`;
  } else if (calc.meta.isPaused) {
    calloutType = 'paused';
    calloutMessage = `Queue temporarily paused (${calc.meta.pauseReason ?? 'Clinician hold'}). Your place is preserved.`;
  } else if (
    activeEntry.extendedStatus === 'APPROACHING' ||
    (activeEntry.status === 'waiting' && calc.patientsAhead <= 2)
  ) {
    calloutType = 'approaching';
    calloutMessage = QUEUE_APPROACHING_MESSAGE;
  }

  return {
    authorized: true,
    pendingBookedCount,
    view: {
      entryId: activeEntry.id,
      patientId: activeEntry.patientId,
      visitId: activeEntry.visitId,
      appointmentId: activeEntry.appointmentId,
      hospitalId: activeEntry.hospitalId,
      hospitalName: calc.hospital?.name ?? 'MediFlow Hospital',
      branchId: activeEntry.branchId,
      branchName: calc.branch?.name ?? 'Main Campus',
      departmentId: activeEntry.departmentId,
      departmentName: calc.department?.name ?? 'Outpatient Clinic',
      departmentFloor: calc.department?.floor,
      doctorId: calc.doctor.id,
      doctorName: calc.doctor.name,
      doctorSpecialization: calc.doctor.specialization,
      roomNumber: calc.doctor.roomNumber,
      sessionId: activeEntry.sessionId || DEFAULT_QUEUE_SESSION_ID,
      sessionLabel: calc.meta.sessionLabel,
      queueNumber: activeEntry.tokenNumber,
      visitType: activeEntry.type,
      appointmentTimeLabel: linkedAppt
        ? `${linkedAppt.date} · ${linkedAppt.timeSlot}`
        : undefined,
      status: activeEntry.status,
      extendedStatus: activeEntry.extendedStatus,
      patientsAhead: calc.patientsAhead,
      queuePosition: calc.queuePosition,
      estimatedWaitMinutes: calc.estimatedWaitMinutes,
      isEstimatedWait: true,
      effectiveConsultationMinutes: calc.effectiveConsultationMinutes,
      nowServingQueueNumber: calc.nowServingToken,
      progressPercent: calc.progressPercent,
      isPaused: calc.meta.isPaused,
      pauseReason: calc.meta.pauseReason,
      delayMinutes: calc.meta.delayMinutes,
      delayReason: calc.meta.delayReason,
      checkedInAt: activeEntry.checkedInAt,
      calledAt: activeEntry.calledAt,
      startedAt: activeEntry.startedAt,
      completedAt: activeEntry.completedAt,
      lastUpdated: calc.meta.lastUpdated,
      calloutType,
      calloutMessage,
    },
  };
}

// ============================================================================
// INTERNAL NOTIFICATION & RECONCILIATION HELPERS
// ============================================================================

function makeEngineId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function appendDeduplicatedNotification(
  existing: NotificationItem[],
  item: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>,
  nowISO: string
): NotificationItem[] {
  if (item.dedupeKey && existing.some((n) => n.dedupeKey === item.dedupeKey)) {
    return existing;
  }
  const created: NotificationItem = {
    ...item,
    id: makeEngineId('notif'),
    createdAt: nowISO,
    read: false,
  };
  return [created, ...existing].slice(0, 120);
}

/**
 * Recalculates statuses (WAITING / APPROACHING / PAUSED) and emits deduplicated
 * notifications for all active waiting entries in a doctor's scoped queue.
 * Strictly NEVER emits approaching alerts for entries already IN_CONSULTATION or terminal.
 */
function reconcileDoctorQueueAndNotify(
  state: MediFlowState,
  doctor: Doctor,
  opts: {
    branchId?: string;
    sessionId?: string;
    nowMs: number;
    nowISO: string;
    revision: number;
    notifyDelayChange?: { delayMinutes: number; reason: string };
    skipPositionNotifyForEntryId?: string;
  }
): MediFlowState {
  const meta = getDoctorQueueMeta(state, doctor);
  const targetBranchId = opts.branchId ?? meta.branchId ?? doctor.branchId;
  const targetSessionId = opts.sessionId ?? meta.sessionId ?? DEFAULT_QUEUE_SESSION_ID;

  const snapshot = getScopedDoctorQueueSnapshot(state, doctor.id, {
    branchId: targetBranchId,
    sessionId: targetSessionId,
    nowMs: opts.nowMs,
  });
  if (!snapshot) return state;

  let notifications = [...state.notifications];
  const updatedById = new Map<string, QueueEntry>();
  const visitStatusById = new Map<string, ExtendedQueueStatus>();

  for (const entry of snapshot.waitingEntries) {
    // Guard: never send approaching alerts for non-waiting / active consult / terminal records
    if (entry.status !== 'waiting') continue;

    const calc = calculateQueuePositionFromEngine(state, entry.id, opts.nowMs);
    if (!calc) continue;

    const nextExtended: ExtendedQueueStatus = snapshot.meta.isPaused
      ? 'PAUSED'
      : calc.patientsAhead <= 2
        ? 'APPROACHING'
        : 'WAITING';

    const prevPos = entry.lastNotifiedPosition;
    const prevEst = entry.lastNotifiedEstimate;
    let emittedThresholdAlert = false;

    if (!snapshot.meta.isPaused) {
      if (calc.patientsAhead === 5) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'queue',
            type: 'five-ahead',
            title: `5 Patients Ahead — Queue ${entry.tokenNumber}`,
            message: `You have 5 patients ahead for ${doctor.name} (${doctor.roomNumber}). Estimated wait: ~${calc.estimatedWaitMinutes} min (approximate).`,
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-five-ahead`,
            channel: 'App Push (Simulated)',
          },
          opts.nowISO
        );
        emittedThresholdAlert = true;
      } else if (calc.patientsAhead === 3) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'queue',
            type: 'three-ahead',
            title: `3 Patients Ahead — Queue ${entry.tokenNumber}`,
            message: `You have 3 patients ahead for ${doctor.name} (${doctor.roomNumber}). Estimated wait: ~${calc.estimatedWaitMinutes} min (approximate).`,
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-three-ahead`,
            channel: 'SMS (Simulated)',
          },
          opts.nowISO
        );
        emittedThresholdAlert = true;
      } else if (calc.patientsAhead === 1) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'queue',
            type: 'one-ahead',
            title: `Turn Approaching — Queue ${entry.tokenNumber}`,
            message: `${QUEUE_APPROACHING_MESSAGE} (${doctor.name}, ${doctor.roomNumber}. Est. wait ~${calc.estimatedWaitMinutes} min.)`,
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-one-ahead`,
            channel: 'SMS (Simulated)',
          },
          opts.nowISO
        );
        emittedThresholdAlert = true;
      }

      if (
        !emittedThresholdAlert &&
        opts.skipPositionNotifyForEntryId !== entry.id &&
        prevPos !== undefined &&
        prevPos !== calc.queuePosition
      ) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'queue',
            type: 'queue-position-updated',
            title: `Queue Position Updated — #${calc.queuePosition}`,
            message: `Queue ${entry.tokenNumber} moved to position #${calc.queuePosition} (${calc.patientsAhead} ahead) for ${doctor.name}. Estimated wait: ~${calc.estimatedWaitMinutes} min.`,
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-pos-${calc.queuePosition}-rev-${opts.revision}`,
            channel: 'App Push (Simulated)',
          },
          opts.nowISO
        );
      }
    }

    if (opts.notifyDelayChange) {
      notifications = appendDeduplicatedNotification(
        notifications,
        {
          category: 'delay',
          type: 'doctor-delay',
          title:
            opts.notifyDelayChange.delayMinutes > 0
              ? `Doctor Delay +${opts.notifyDelayChange.delayMinutes} min — ${doctor.name}`
              : `Schedule On Track — ${doctor.name}`,
          message:
            opts.notifyDelayChange.delayMinutes > 0
              ? `${doctor.name} reported a ${opts.notifyDelayChange.delayMinutes}-minute delay (${opts.notifyDelayChange.reason}). Revised estimated wait for Queue ${entry.tokenNumber}: ~${calc.estimatedWaitMinutes} min.`
              : `${doctor.name}'s queue delay has been cleared. Revised estimated wait for Queue ${entry.tokenNumber}: ~${calc.estimatedWaitMinutes} min.`,
          recipientRole: 'patient',
          patientId: entry.patientId,
          doctorId: doctor.id,
          visitId: entry.visitId,
          tokenNumber: entry.tokenNumber,
          dedupeKey: `${entry.id}-delay-${opts.notifyDelayChange.delayMinutes}-rev-${opts.revision}`,
          channel: 'WhatsApp (Simulated)',
        },
        opts.nowISO
      );
    } else if (
      prevEst !== undefined &&
      Math.abs(prevEst - calc.estimatedWaitMinutes) >= 5 &&
      opts.skipPositionNotifyForEntryId !== entry.id
    ) {
      notifications = appendDeduplicatedNotification(
        notifications,
        {
          category: 'queue',
          type: 'wait-estimate-updated',
          title: `Wait Estimate Updated — Queue ${entry.tokenNumber}`,
          message: `Revised estimated waiting time for ${doctor.name} is now ~${calc.estimatedWaitMinutes} min (approximate).`,
          recipientRole: 'patient',
          patientId: entry.patientId,
          doctorId: doctor.id,
          visitId: entry.visitId,
          tokenNumber: entry.tokenNumber,
          dedupeKey: `${entry.id}-est-${calc.estimatedWaitMinutes}-rev-${opts.revision}`,
          channel: 'App Push (Simulated)',
        },
        opts.nowISO
      );
    }

    updatedById.set(entry.id, {
      ...entry,
      extendedStatus: nextExtended,
      lastNotifiedPosition: calc.queuePosition,
      lastNotifiedEstimate: calc.estimatedWaitMinutes,
    });
    if (entry.visitId) {
      visitStatusById.set(entry.visitId, nextExtended);
    }
  }

  return {
    ...state,
    queueEntries: state.queueEntries.map((e) => updatedById.get(e.id) ?? e),
    visits: state.visits.map((v) =>
      visitStatusById.has(v.id)
        ? { ...v, consultationStatus: visitStatusById.get(v.id)! }
        : v
    ),
    notifications,
    lastUpdated: opts.nowISO,
  };
}

// ============================================================================
// ATOMIC ENGINE TRANSITION FUNCTIONS
// ============================================================================

export interface QueueEngineResult<T = undefined> {
  ok: boolean;
  message: string;
  nextState: MediFlowState;
  data?: T;
}

/**
 * 1. Receptionist checks in a booked appointment -> creates active queue entry + queue number.
 *    Prevents duplicate queue entries for the same appointment, visit, or active (patient, doctor, branch, session).
 */
export function engineCheckInAppointment(
  state: MediFlowState,
  session: AuthSession | null,
  appointmentId: string,
  staffName: string = 'Front Desk Reception',
  nowMs: number = Date.now()
): QueueEngineResult<{ queueEntry: QueueEntry; visit: VisitRecord }> {
  const nowISO = new Date(nowMs).toISOString();
  const appt = state.appointments.find((a) => a.id === appointmentId);
  if (!appt) {
    return { ok: false, message: 'Appointment not found.', nextState: state };
  }
  if (appt.status === 'cancelled' || appt.status === 'completed') {
    return {
      ok: false,
      message: `Cannot check in a ${appt.status} appointment.`,
      nextState: state,
    };
  }

  const doctor = state.doctors.find((d) => d.id === appt.doctorId);
  const patient = state.patients.find((p) => p.id === appt.patientId);
  const dept = state.departments.find((dp) => dp.id === appt.departmentId);
  if (!doctor || !patient) {
    return { ok: false, message: 'Doctor or patient record not found.', nextState: state };
  }

  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  const sessionId = meta.sessionId || DEFAULT_QUEUE_SESSION_ID;

  // Duplicate prevention: same appointmentId, visitId, or active entry for same patient+doctor+branch+session
  const duplicateEntry = state.queueEntries.find(
    (q) =>
      (q.appointmentId === appt.id ||
        (appt.visitId && q.visitId === appt.visitId) ||
        (q.patientId === appt.patientId &&
          q.doctorId === doctor.id &&
          q.branchId === appt.branchId &&
          (q.sessionId || DEFAULT_QUEUE_SESSION_ID) === sessionId)) &&
      (q.status === 'waiting' || q.status === 'called' || q.status === 'in-consultation')
  );

  if (duplicateEntry || appt.status === 'checked-in') {
    return {
      ok: false,
      message: `Duplicate check-in blocked: ${patient.name} already holds active queue number ${duplicateEntry?.tokenNumber ?? ''}.`.trim(),
      nextState: state,
    };
  }

  const seq = meta.nextTokenSequence;
  const tokenNumber = formatQueueNumber(seq, appt.departmentId, dept);
  const queueEntryId = makeEngineId('q');
  const nextRevision = meta.revision + 1;

  const existingVisit = appt.visitId
    ? state.visits.find((v) => v.id === appt.visitId)
    : undefined;
  const visitId = existingVisit?.id ?? makeEngineId('vis');

  const newEntry: QueueEntry = {
    id: queueEntryId,
    visitId,
    tokenNumber,
    tokenSequence: seq,
    hospitalId: appt.hospitalId,
    branchId: appt.branchId,
    doctorId: doctor.id,
    departmentId: appt.departmentId,
    sessionId,
    patientId: appt.patientId,
    type: 'appointment',
    priority: 'normal',
    appointmentId: appt.id,
    status: 'waiting',
    extendedStatus: meta.isPaused ? 'PAUSED' : 'CHECKED_IN',
    reason: appt.reason,
    checkedInAt: nowISO,
  };

  const updatedVisit: VisitRecord = existingVisit
    ? {
        ...existingVisit,
        queueEntryId,
        visitStatus: 'CHECKED_IN',
        consultationStatus: meta.isPaused ? 'PAUSED' : 'CHECKED_IN',
        checkedInAt: nowISO,
        checkedInBy: staffName,
      }
    : {
        id: visitId,
        visitCode: `VIS-${Math.floor(1100 + Math.random() * 8800)}`,
        hospitalId: appt.hospitalId,
        branchId: appt.branchId,
        departmentId: appt.departmentId,
        doctorId: doctor.id,
        patientId: appt.patientId,
        visitType: 'appointment',
        appointmentId: appt.id,
        queueEntryId,
        visitStatus: 'CHECKED_IN',
        consultationStatus: meta.isPaused ? 'PAUSED' : 'CHECKED_IN',
        reason: appt.reason,
        createdAt: nowISO,
        checkedInAt: nowISO,
        checkedInBy: staffName,
      };

  const intermediateState: MediFlowState = {
    ...state,
    appointments: state.appointments.map((a) =>
      a.id === appt.id
        ? { ...a, status: 'checked-in', queueEntryId, visitId }
        : a
    ),
    visits: existingVisit
      ? state.visits.map((v) => (v.id === existingVisit.id ? updatedVisit : v))
      : [updatedVisit, ...state.visits],
    queueEntries: [...state.queueEntries, newEntry],
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...meta,
        nextTokenSequence: seq + 1,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    lastUpdated: nowISO,
  };

  const calc = calculateQueuePositionFromEngine(intermediateState, queueEntryId, nowMs);

  // Check-in & queue number assignment notification
  const withCheckInNotif: MediFlowState = {
    ...intermediateState,
    notifications: appendDeduplicatedNotification(
      intermediateState.notifications,
      {
        category: 'checkin',
        type: 'patient-checkin',
        title: `Checked In — Queue ${tokenNumber}`,
        message: `${patient.name} checked in for ${doctor.name} (${doctor.roomNumber}). Queue position #${calc?.queuePosition ?? 1} · Est. wait ~${calc?.estimatedWaitMinutes ?? 0} min (approximate).`,
        recipientRole: 'patient',
        patientId: patient.id,
        doctorId: doctor.id,
        visitId,
        tokenNumber,
        dedupeKey: `${queueEntryId}-checkin`,
        channel: 'SMS (Simulated)',
      },
      nowISO
    ),
  };

  const finalState = reconcileDoctorQueueAndNotify(withCheckInNotif, doctor, {
    branchId: appt.branchId,
    sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
    skipPositionNotifyForEntryId: queueEntryId,
  });

  const persistedEntry =
    finalState.queueEntries.find((e) => e.id === queueEntryId) ?? newEntry;

  return {
    ok: true,
    message: `Checked in ${patient.name} — Queue Number ${tokenNumber} issued.`,
    nextState: finalState,
    data: { queueEntry: persistedEntry, visit: updatedVisit },
  };
}

/**
 * 2. Receptionist registers a walk-in patient -> adds directly to selected doctor's scoped queue.
 *    Prevents duplicate active queue entries for the same patient in the same doctor/branch/session.
 */
export function engineRegisterWalkIn(
  state: MediFlowState,
  session: AuthSession | null,
  input: {
    hospitalId: string;
    branchId: string;
    departmentId: string;
    doctorId: string;
    patientId: string;
    reason: string;
    priority: 'normal' | 'emergency';
    staffName?: string;
    sessionId?: string;
  },
  nowMs: number = Date.now()
): QueueEngineResult<{ queueEntry: QueueEntry; visit: VisitRecord }> {
  const nowISO = new Date(nowMs).toISOString();
  const doctor = state.doctors.find((d) => d.id === input.doctorId);
  const patient = state.patients.find((p) => p.id === input.patientId);
  const dept = state.departments.find((dp) => dp.id === input.departmentId);

  if (!doctor || !patient) {
    return { ok: false, message: 'Selected doctor or patient not found.', nextState: state };
  }

  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  const sessionId = input.sessionId ?? meta.sessionId ?? DEFAULT_QUEUE_SESSION_ID;

  // Prevent duplicate active queue entries for the same patient + doctor + branch + session
  const existingActive = state.queueEntries.find(
    (q) =>
      q.patientId === input.patientId &&
      q.doctorId === doctor.id &&
      q.branchId === input.branchId &&
      (q.sessionId || DEFAULT_QUEUE_SESSION_ID) === sessionId &&
      (q.status === 'waiting' || q.status === 'called' || q.status === 'in-consultation')
  );

  if (existingActive) {
    return {
      ok: false,
      message: `Duplicate walk-in blocked: ${patient.name} is already active in ${doctor.name}'s queue (${existingActive.tokenNumber}).`,
      nextState: state,
    };
  }

  const seq = meta.nextTokenSequence;
  const tokenNumber = formatQueueNumber(seq, input.departmentId, dept);
  const queueEntryId = makeEngineId('q');
  const visitId = makeEngineId('vis');
  const nextRevision = meta.revision + 1;

  const newEntry: QueueEntry = {
    id: queueEntryId,
    visitId,
    tokenNumber,
    tokenSequence: seq,
    hospitalId: input.hospitalId,
    branchId: input.branchId,
    doctorId: doctor.id,
    departmentId: input.departmentId,
    sessionId,
    patientId: patient.id,
    type: 'walk-in',
    priority: input.priority,
    status: 'waiting',
    extendedStatus: meta.isPaused ? 'PAUSED' : 'CHECKED_IN',
    reason: input.reason.trim() || 'Walk-in outpatient consultation',
    checkedInAt: nowISO,
  };

  const newVisit: VisitRecord = {
    id: visitId,
    visitCode: `VIS-${Math.floor(1100 + Math.random() * 8800)}`,
    hospitalId: input.hospitalId,
    branchId: input.branchId,
    departmentId: input.departmentId,
    doctorId: doctor.id,
    patientId: patient.id,
    visitType: 'walk-in',
    queueEntryId,
    visitStatus: 'CHECKED_IN',
    consultationStatus: meta.isPaused ? 'PAUSED' : 'CHECKED_IN',
    reason: newEntry.reason,
    createdAt: nowISO,
    checkedInAt: nowISO,
    checkedInBy: input.staffName ?? 'Walk-in Registration Desk',
  };

  const intermediateState: MediFlowState = {
    ...state,
    visits: [newVisit, ...state.visits],
    queueEntries: [...state.queueEntries, newEntry],
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...meta,
        nextTokenSequence: seq + 1,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    lastUpdated: nowISO,
  };

  const calc = calculateQueuePositionFromEngine(intermediateState, queueEntryId, nowMs);

  const withCheckInNotif: MediFlowState = {
    ...intermediateState,
    notifications: appendDeduplicatedNotification(
      intermediateState.notifications,
      {
        category: 'checkin',
        type: 'patient-checkin',
        title: `Walk-in Checked In — Queue ${tokenNumber}`,
        message: `${patient.name} joined ${doctor.name}'s live queue (${doctor.roomNumber}). Position #${calc?.queuePosition ?? 1} · Est. wait ~${calc?.estimatedWaitMinutes ?? 0} min (approximate).`,
        recipientRole: 'patient',
        patientId: patient.id,
        doctorId: doctor.id,
        visitId,
        tokenNumber,
        dedupeKey: `${queueEntryId}-walkin-checkin`,
        channel: 'SMS (Simulated)',
      },
      nowISO
    ),
  };

  const finalState = reconcileDoctorQueueAndNotify(withCheckInNotif, doctor, {
    branchId: input.branchId,
    sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
    skipPositionNotifyForEntryId: queueEntryId,
  });

  const persistedEntry =
    finalState.queueEntries.find((e) => e.id === queueEntryId) ?? newEntry;

  return {
    ok: true,
    message: `Walk-in registered — Queue Number ${tokenNumber} issued for ${patient.name}.`,
    nextState: finalState,
    data: { queueEntry: persistedEntry, visit: newVisit },
  };
}

/**
 * 3. Doctor calls next eligible patient (or recalls a specific waiting/skipped entry) -> CALLED.
 *    Does NOT start consultation yet; doctor must explicitly start consultation next.
 */
export function engineCallNextPatient(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  opts?: { entryId?: string; branchId?: string; sessionId?: string; nowMs?: number }
): QueueEngineResult<{ calledEntry: QueueEntry }> {
  const nowMs = opts?.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();

  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }

  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const snapshot = getScopedDoctorQueueSnapshot(state, doctorId, {
    branchId: opts?.branchId,
    sessionId: opts?.sessionId,
    nowMs,
  });
  if (!snapshot) {
    return { ok: false, message: 'Queue not found.', nextState: state };
  }

  if (snapshot.meta.isPaused) {
    return {
      ok: false,
      message: 'Queue is paused. Resume the queue before calling the next patient.',
      nextState: state,
    };
  }

  if (snapshot.currentEntry) {
    return {
      ok: false,
      message: `Complete active consultation (${snapshot.currentEntry.tokenNumber}) before calling another patient.`,
      nextState: state,
    };
  }

  if (snapshot.calledEntry) {
    return {
      ok: false,
      message: `Queue ${snapshot.calledEntry.tokenNumber} is already called. Start their consultation, skip, or mark no-show first.`,
      nextState: state,
    };
  }

  const target = opts?.entryId
    ? state.queueEntries.find(
        (e) =>
          e.id === opts.entryId &&
          e.doctorId === doctor.id &&
          e.branchId === snapshot.meta.branchId &&
          (e.sessionId || DEFAULT_QUEUE_SESSION_ID) === snapshot.sessionId &&
          (e.status === 'waiting' || e.status === 'skipped')
      ) ?? null
    : snapshot.waitingEntries[0] ?? null;

  if (!target) {
    return {
      ok: false,
      message: 'No waiting patients available to call in this queue.',
      nextState: state,
    };
  }

  if (!validateQueueTransition(target.extendedStatus, 'CALLED')) {
    return {
      ok: false,
      message: `Invalid state transition from ${target.extendedStatus} to CALLED.`,
      nextState: state,
    };
  }

  const nextRevision = snapshot.meta.revision + 1;
  const calledEntry: QueueEntry = {
    ...target,
    status: 'called',
    extendedStatus: 'CALLED',
    calledAt: nowISO,
  };

  const patient = state.patients.find((p) => p.id === target.patientId);

  const intermediateState: MediFlowState = {
    ...state,
    queueEntries: state.queueEntries.map((e) => (e.id === target.id ? calledEntry : e)),
    visits: target.visitId
      ? state.visits.map((v) =>
          v.id === target.visitId ? { ...v, consultationStatus: 'CALLED' } : v
        )
      : state.visits,
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...snapshot.meta,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    notifications: appendDeduplicatedNotification(
      state.notifications,
      {
        category: 'queue',
        type: 'your-turn',
        title: `Doctor Ready — Queue ${target.tokenNumber}`,
        message: `${QUEUE_CALLED_MESSAGE} (${doctor.name} · ${doctor.roomNumber})`,
        recipientRole: 'patient',
        patientId: target.patientId,
        doctorId: doctor.id,
        visitId: target.visitId,
        tokenNumber: target.tokenNumber,
        dedupeKey: `${target.id}-called-rev-${nextRevision}`,
        channel: 'SMS (Simulated)',
      },
      nowISO
    ),
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: snapshot.meta.branchId,
    sessionId: snapshot.sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Called Queue ${target.tokenNumber}${patient ? ` (${patient.name})` : ''}. Ready to start consultation.`,
    nextState: finalState,
    data: { calledEntry },
  };
}

/**
 * 4. Doctor starts consultation for the CALLED patient -> IN_CONSULTATION.
 *    Enforces explicit Call-before-Start rule and blocks simultaneous consultations.
 */
export function engineStartConsultation(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  opts?: { entryId?: string; branchId?: string; sessionId?: string; nowMs?: number }
): QueueEngineResult<{ activeEntry: QueueEntry }> {
  const nowMs = opts?.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();

  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }

  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const snapshot = getScopedDoctorQueueSnapshot(state, doctorId, {
    branchId: opts?.branchId,
    sessionId: opts?.sessionId,
    nowMs,
  });
  if (!snapshot) {
    return { ok: false, message: 'Queue not found.', nextState: state };
  }

  if (snapshot.currentEntry) {
    return {
      ok: false,
      message: `Consultation already in progress for Queue ${snapshot.currentEntry.tokenNumber}. Complete it first.`,
      nextState: state,
    };
  }

  const target = opts?.entryId
    ? state.queueEntries.find(
        (e) =>
          e.id === opts.entryId &&
          e.doctorId === doctor.id &&
          e.branchId === snapshot.meta.branchId &&
          (e.sessionId || DEFAULT_QUEUE_SESSION_ID) === snapshot.sessionId
      ) ?? null
    : snapshot.calledEntry;

  if (!target) {
    return {
      ok: false,
      message: 'Please call the next patient before starting consultation.',
      nextState: state,
    };
  }

  if (target.status !== 'called' || target.extendedStatus !== 'CALLED') {
    return {
      ok: false,
      message: 'A patient must be explicitly called (CALLED) before starting consultation.',
      nextState: state,
    };
  }

  if (!validateQueueTransition(target.extendedStatus, 'IN_CONSULTATION')) {
    return {
      ok: false,
      message: `Invalid state transition from ${target.extendedStatus} to IN_CONSULTATION.`,
      nextState: state,
    };
  }

  const actualWaitMinutes = Math.max(
    0,
    Math.round((nowMs - new Date(target.checkedInAt).getTime()) / 60000)
  );
  const nextRevision = snapshot.meta.revision + 1;

  const activeEntry: QueueEntry = {
    ...target,
    status: 'in-consultation',
    extendedStatus: 'IN_CONSULTATION',
    startedAt: nowISO,
    actualWaitMinutes,
  };

  const patient = state.patients.find((p) => p.id === target.patientId);

  const intermediateState: MediFlowState = {
    ...state,
    doctors: state.doctors.map((d) =>
      d.id === doctor.id ? { ...d, availability: 'busy' } : d
    ),
    appointments: target.appointmentId
      ? state.appointments.map((a) =>
          a.id === target.appointmentId ? { ...a, status: 'in-consultation' } : a
        )
      : state.appointments,
    visits: target.visitId
      ? state.visits.map((v) =>
          v.id === target.visitId ? { ...v, consultationStatus: 'IN_CONSULTATION' } : v
        )
      : state.visits,
    queueEntries: state.queueEntries.map((e) => (e.id === target.id ? activeEntry : e)),
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...snapshot.meta,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: snapshot.meta.branchId,
    sessionId: snapshot.sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Consultation started for Queue ${target.tokenNumber}${patient ? ` (${patient.name})` : ''}.`,
    nextState: finalState,
    data: { activeEntry },
  };
}

/**
 * 5. Doctor completes active consultation -> COMPLETED.
 *    Updates remaining queue positions, dynamic consultation pace, wait estimates, and notifications.
 *    STRICT RULE: NEVER auto-starts or auto-calls the next consultation.
 */
export function engineCompleteConsultation(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  opts?: { branchId?: string; sessionId?: string; nowMs?: number }
): QueueEngineResult<{ completedEntry: QueueEntry }> {
  const nowMs = opts?.nowMs ?? Date.now();
  const nowISO = new Date(nowMs).toISOString();

  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }

  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const snapshot = getScopedDoctorQueueSnapshot(state, doctorId, {
    branchId: opts?.branchId,
    sessionId: opts?.sessionId,
    nowMs,
  });
  if (!snapshot || !snapshot.currentEntry) {
    return {
      ok: false,
      message: 'No active consultation in progress to complete.',
      nextState: state,
    };
  }

  const active = snapshot.currentEntry;
  if (!validateQueueTransition(active.extendedStatus, 'COMPLETED')) {
    return {
      ok: false,
      message: `Invalid state transition from ${active.extendedStatus} to COMPLETED.`,
      nextState: state,
    };
  }

  const startedMs = active.startedAt ? new Date(active.startedAt).getTime() : nowMs;
  const consultDiffMs = Math.max(0, nowMs - startedMs);
  // If completed within 15 seconds in demo clicks, retain baseline duration so wait pace doesn't collapse to 1m
  const actualConsultationMinutes =
    consultDiffMs >= 15000
      ? Math.max(1, Math.round(consultDiffMs / 60000))
      : Math.max(5, doctor.consultationDuration);

  const totalVisitMinutes = Math.max(
    1,
    Math.round((nowMs - new Date(active.checkedInAt).getTime()) / 60000)
  );

  const nextRevision = snapshot.meta.revision + 1;
  const completedEntry: QueueEntry = {
    ...active,
    status: 'completed',
    extendedStatus: 'COMPLETED',
    completedAt: nowISO,
    actualConsultationMinutes,
  };

  const patient = state.patients.find((p) => p.id === active.patientId);

  const intermediateState: MediFlowState = {
    ...state,
    doctors: state.doctors.map((d) =>
      d.id === doctor.id
        ? { ...d, availability: snapshot.meta.isPaused ? 'on-break' : 'available' }
        : d
    ),
    appointments: active.appointmentId
      ? state.appointments.map((a) =>
          a.id === active.appointmentId ? { ...a, status: 'completed' } : a
        )
      : state.appointments,
    visits: active.visitId
      ? state.visits.map((v) =>
          v.id === active.visitId
            ? {
                ...v,
                visitStatus: 'COMPLETED',
                consultationStatus: 'COMPLETED',
                consultationCompletedAt: nowISO,
                totalDurationMinutes: totalVisitMinutes,
              }
            : v
        )
      : state.visits,
    queueEntries: state.queueEntries.map((e) => (e.id === active.id ? completedEntry : e)),
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...snapshot.meta,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    notifications: appendDeduplicatedNotification(
      state.notifications,
      {
        category: 'consultation',
        type: 'consultation-completed',
        title: `Consultation Completed — Queue ${active.tokenNumber}`,
        message: `Your consultation with ${doctor.name} is complete. Thank you for visiting.`,
        recipientRole: 'patient',
        patientId: active.patientId,
        doctorId: doctor.id,
        visitId: active.visitId,
        tokenNumber: active.tokenNumber,
        dedupeKey: `${active.id}-completed`,
        channel: 'App Push (Simulated)',
      },
      nowISO
    ),
    lastUpdated: nowISO,
  };

  // Reconcile remaining waiting patients (positions, APPROACHING statuses, dynamic wait estimates & alerts)
  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: snapshot.meta.branchId,
    sessionId: snapshot.sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Completed consultation for Queue ${active.tokenNumber}${patient ? ` (${patient.name})` : ''}. Queue updated — ready to call next patient.`,
    nextState: finalState,
    data: { completedEntry },
  };
}

/**
 * 6. Skip a waiting or called patient -> SKIPPED (excluded from active waiting count).
 */
export function engineSkipPatient(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  entryId: string,
  nowMs: number = Date.now()
): QueueEngineResult {
  const nowISO = new Date(nowMs).toISOString();
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }
  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const target = state.queueEntries.find(
    (e) => e.id === entryId && e.doctorId === doctor.id
  );
  if (!target) {
    return { ok: false, message: 'Queue entry not found for this doctor.', nextState: state };
  }

  if (!validateQueueTransition(target.extendedStatus, 'SKIPPED')) {
    return {
      ok: false,
      message: `Cannot skip entry in ${target.extendedStatus} state.`,
      nextState: state,
    };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  const nextRevision = meta.revision + 1;

  const intermediateState: MediFlowState = {
    ...state,
    queueEntries: state.queueEntries.map((e) =>
      e.id === entryId
        ? { ...e, status: 'skipped', extendedStatus: 'SKIPPED' }
        : e
    ),
    visits: target.visitId
      ? state.visits.map((v) =>
          v.id === target.visitId ? { ...v, consultationStatus: 'SKIPPED' } : v
        )
      : state.visits,
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: { ...meta, lastUpdated: nowISO, revision: nextRevision },
    },
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: target.branchId,
    sessionId: target.sessionId || DEFAULT_QUEUE_SESSION_ID,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Queue ${target.tokenNumber} skipped and removed from active waiting count.`,
    nextState: finalState,
  };
}

/**
 * 7. Mark a patient as NO_SHOW -> NO_SHOW (excluded from active waiting count).
 */
export function engineMarkNoShow(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  entryId: string,
  nowMs: number = Date.now()
): QueueEngineResult {
  const nowISO = new Date(nowMs).toISOString();
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }
  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const target = state.queueEntries.find(
    (e) => e.id === entryId && e.doctorId === doctor.id
  );
  if (!target) {
    return { ok: false, message: 'Queue entry not found for this doctor.', nextState: state };
  }

  if (!validateQueueTransition(target.extendedStatus, 'NO_SHOW')) {
    return {
      ok: false,
      message: `Cannot mark no-show for entry in ${target.extendedStatus} state.`,
      nextState: state,
    };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  const nextRevision = meta.revision + 1;

  const intermediateState: MediFlowState = {
    ...state,
    queueEntries: state.queueEntries.map((e) =>
      e.id === entryId
        ? { ...e, status: 'absent', extendedStatus: 'NO_SHOW' }
        : e
    ),
    appointments: target.appointmentId
      ? state.appointments.map((a) =>
          a.id === target.appointmentId ? { ...a, status: 'cancelled' } : a
        )
      : state.appointments,
    visits: target.visitId
      ? state.visits.map((v) =>
          v.id === target.visitId
            ? { ...v, visitStatus: 'EXPIRED', consultationStatus: 'NO_SHOW' }
            : v
        )
      : state.visits,
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: { ...meta, lastUpdated: nowISO, revision: nextRevision },
    },
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: target.branchId,
    sessionId: target.sessionId || DEFAULT_QUEUE_SESSION_ID,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Queue ${target.tokenNumber} marked as No-Show.`,
    nextState: finalState,
  };
}

/**
 * 8. Pause a doctor's live queue.
 */
export function enginePauseQueue(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  reason: string = 'Short clinical break',
  nowMs: number = Date.now()
): QueueEngineResult {
  const nowISO = new Date(nowMs).toISOString();
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }
  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  if (meta.isPaused) {
    return { ok: true, message: `${doctor.name}'s queue is already paused.`, nextState: state };
  }

  const nextRevision = meta.revision + 1;
  const cleanReason = reason.trim() || 'Short clinical break';

  const intermediateState: MediFlowState = {
    ...state,
    doctors: state.doctors.map((d) =>
      d.id === doctor.id ? { ...d, availability: 'on-break' } : d
    ),
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...meta,
        isPaused: true,
        pauseReason: cleanReason,
        pausedAt: nowISO,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    notifications: appendDeduplicatedNotification(
      state.notifications,
      {
        category: 'queue',
        type: 'queue-paused',
        title: `Queue Paused — ${doctor.name}`,
        message: `${doctor.name}'s queue is temporarily paused (${cleanReason}). Waiting positions are preserved.`,
        recipientRole: 'all',
        doctorId: doctor.id,
        dedupeKey: `${doctor.id}-paused-rev-${nextRevision}`,
        channel: 'App Push (Simulated)',
      },
      nowISO
    ),
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Paused ${doctor.name}'s queue (${cleanReason}).`,
    nextState: finalState,
  };
}

/**
 * 9. Resume a paused queue.
 */
export function engineResumeQueue(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  nowMs: number = Date.now()
): QueueEngineResult {
  const nowISO = new Date(nowMs).toISOString();
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }
  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  if (!meta.isPaused) {
    return { ok: true, message: `${doctor.name}'s queue is already active.`, nextState: state };
  }

  const hasActiveConsult = state.queueEntries.some(
    (e) =>
      e.doctorId === doctor.id &&
      e.branchId === meta.branchId &&
      (e.sessionId || DEFAULT_QUEUE_SESSION_ID) === meta.sessionId &&
      e.status === 'in-consultation'
  );

  const nextRevision = meta.revision + 1;

  const intermediateState: MediFlowState = {
    ...state,
    doctors: state.doctors.map((d) =>
      d.id === doctor.id
        ? { ...d, availability: hasActiveConsult ? 'busy' : 'available' }
        : d
    ),
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...meta,
        isPaused: false,
        pauseReason: undefined,
        pausedAt: undefined,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    notifications: appendDeduplicatedNotification(
      state.notifications,
      {
        category: 'queue',
        type: 'queue-resumed',
        title: `Queue Resumed — ${doctor.name}`,
        message: `${doctor.name} has resumed outpatient consultations in ${doctor.roomNumber}.`,
        recipientRole: 'all',
        doctorId: doctor.id,
        dedupeKey: `${doctor.id}-resumed-rev-${nextRevision}`,
        channel: 'App Push (Simulated)',
      },
      nowISO
    ),
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
  });

  return {
    ok: true,
    message: `Resumed ${doctor.name}'s live queue.`,
    nextState: finalState,
  };
}

/**
 * 10. Doctor reports or clears a delay -> updates dynamic wait estimates & notifies waiting patients.
 */
export function engineReportDelay(
  state: MediFlowState,
  session: AuthSession | null,
  doctorId: string,
  delayMinutes: number,
  reason: string = 'Extended clinical consultation',
  nowMs: number = Date.now()
): QueueEngineResult {
  const nowISO = new Date(nowMs).toISOString();
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    return { ok: false, message: 'Doctor not found.', nextState: state };
  }
  const auth = canManageDoctorQueue(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor);
  const safeDelay = Math.max(0, Math.min(180, Math.round(delayMinutes)));
  const cleanReason = reason.trim() || 'Extended clinical consultation';
  const nextRevision = meta.revision + 1;

  const intermediateState: MediFlowState = {
    ...state,
    queueMeta: {
      ...state.queueMeta,
      [doctor.id]: {
        ...meta,
        delayMinutes: safeDelay,
        delayReason: safeDelay > 0 ? cleanReason : undefined,
        lastUpdated: nowISO,
        revision: nextRevision,
      },
    },
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    nowMs,
    nowISO,
    revision: nextRevision,
    notifyDelayChange: { delayMinutes: safeDelay, reason: cleanReason },
  });

  return {
    ok: true,
    message:
      safeDelay > 0
        ? `Reported +${safeDelay} min delay for ${doctor.name}. Waiting patients notified with revised estimates.`
        : `Cleared queue delay for ${doctor.name}. Wait estimates updated.`,
    nextState: finalState,
  };
}
