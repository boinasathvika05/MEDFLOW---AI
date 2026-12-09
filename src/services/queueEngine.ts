import {
  AnonymizedQueueTokenItem,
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
  'You are next. Please stay near the consultation area.';
export const QUEUE_TWO_AHEAD_MESSAGE =
  'You are getting closer. Only 2 patients ahead of you.';
export const QUEUE_CALLED_MESSAGE =
  'Your doctor is ready. Please proceed to the consultation room.';

export function getQueueSessionDate(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDoctorDisplayName(name: string): string {
  const trimmed = name.trim();
  if (/^dr\.?\s/i.test(trimmed)) return trimmed;
  return `Dr. ${trimmed}`;
}

function canNotifyPatient(state: MediFlowState, patientId?: string): boolean {
  if (!patientId) return true;
  const patient = state.patients.find((p) => p.id === patientId);
  return patient ? patient.consentNotifications !== false : true;
}

function buildNotificationContext(
  state: MediFlowState,
  doctor: Doctor,
  branchId?: string
): {
  hospitalId: string;
  hospitalName: string;
  branchId: string;
  branchName: string;
  doctorName: string;
} {
  const effectiveBranchId = branchId || doctor.branchId;
  const hospital = state.hospitals.find((h) => h.id === doctor.hospitalId);
  const branch = hospital?.branches.find((b) => b.id === effectiveBranchId);
  return {
    hospitalId: doctor.hospitalId,
    hospitalName: hospital?.name ?? 'Waitless Turn Hospital',
    branchId: effectiveBranchId,
    branchName: branch?.name ?? 'Main Campus',
    doctorName: formatDoctorDisplayName(doctor.name),
  };
}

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
  sessionId: string = DEFAULT_QUEUE_SESSION_ID,
  sessionDate: string = getQueueSessionDate()
): string {
  return `${hospitalId}::${branchId}::${doctorId}::${sessionId}::${sessionDate}`;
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
  sessionDate: string;
  revision: number;
};

export function getDoctorQueueMeta(
  state: MediFlowState,
  doctor: Doctor,
  nowMs: number = Date.now()
): NormalizedDoctorQueueMeta {
  const existing = state.queueMeta[doctor.id];
  const defaultDate = getQueueSessionDate(nowMs);
  if (existing) {
    return {
      ...existing,
      hospitalId: existing.hospitalId || doctor.hospitalId,
      branchId: existing.branchId || doctor.branchId,
      sessionId: existing.sessionId || DEFAULT_QUEUE_SESSION_ID,
      sessionLabel: existing.sessionLabel || DEFAULT_QUEUE_SESSION_LABEL,
      sessionDate: existing.sessionDate || defaultDate,
      revision: typeof existing.revision === 'number' ? existing.revision : 1,
    };
  }
  return {
    hospitalId: doctor.hospitalId,
    doctorId: doctor.id,
    branchId: doctor.branchId,
    sessionId: DEFAULT_QUEUE_SESSION_ID,
    sessionLabel: DEFAULT_QUEUE_SESSION_LABEL,
    sessionDate: defaultDate,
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
  if (session.role === 'receptionist') {
    return {
      allowed: false,
      reason: 'Receptionists cannot start, call, complete, pause, or override clinical consultations.',
    };
  }
  if (session.role === 'pharmacist') {
    return {
      allowed: false,
      reason: 'Pharmacists cannot manage clinical doctor queues.',
    };
  }
  return { allowed: false, reason: 'Unauthorized role.' };
}

/**
 * Authorization guard for front-desk queue intake & appointment queue coordination
 * (Admin within hospital, Receptionist strictly within assigned hospital + branch, Doctor for own queue).
 */
export function canPerformFrontDeskQueueAction(
  session: AuthSession | null,
  doctor: Doctor
): { allowed: boolean; reason?: string } {
  if (!session) {
    return { allowed: false, reason: 'Authentication required to perform front-desk queue operations.' };
  }
  if (session.role === 'receptionist') {
    if (session.hospitalId && session.hospitalId !== doctor.hospitalId) {
      return {
        allowed: false,
        reason: 'Cross-hospital access denied: receptionist cannot operate on another hospital.',
      };
    }
    if (session.branchId && session.branchId !== doctor.branchId) {
      return {
        allowed: false,
        reason: 'Branch isolation enforced: receptionists can only check in or register walk-ins for doctors in their assigned branch.',
      };
    }
    return { allowed: true };
  }
  return canManageDoctorQueue(session, doctor);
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
  opts?: { branchId?: string; sessionId?: string; sessionDate?: string; nowMs?: number }
): ScopedDoctorQueueSnapshot | null {
  const doctor = state.doctors.find((d) => d.id === doctorId);
  if (!doctor) return null;

  const nowMs = opts?.nowMs ?? Date.now();
  const meta = getDoctorQueueMeta(state, doctor, nowMs);
  const targetHospitalId = doctor.hospitalId;
  const targetBranchId = opts?.branchId ?? meta.branchId ?? doctor.branchId;
  const targetSessionId = opts?.sessionId ?? meta.sessionId ?? DEFAULT_QUEUE_SESSION_ID;
  const targetSessionDate = opts?.sessionDate ?? meta.sessionDate ?? getQueueSessionDate(nowMs);

  const hospital = state.hospitals.find((h) => h.id === targetHospitalId);
  const branch = hospital?.branches.find((b) => b.id === targetBranchId);
  const department = state.departments.find((dp) => dp.id === doctor.departmentId);

  const scopedEntries = state.queueEntries.filter(
    (e) =>
      e.hospitalId === targetHospitalId &&
      e.branchId === targetBranchId &&
      e.doctorId === doctor.id &&
      (e.sessionId || DEFAULT_QUEUE_SESSION_ID) === targetSessionId &&
      (e.sessionDate || targetSessionDate) === targetSessionDate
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
      targetSessionId,
      targetSessionDate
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
    sessionDate: entry.sessionDate,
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

  if (
    session.role === 'admin' &&
    session.hospitalId &&
    activeEntry.hospitalId !== session.hospitalId
  ) {
    return {
      authorized: false,
      error: 'Cross-hospital access denied: Hospital Admins may only view queues within their assigned hospital.',
      view: null,
      pendingBookedCount: 0,
    };
  }

  const calc = calculateQueuePositionFromEngine(state, activeEntry.id, nowMs);
  if (!calc) {
    return { authorized: true, view: null, pendingBookedCount };
  }

  const scopedSnapshot = getScopedDoctorQueueSnapshot(state, activeEntry.doctorId, {
    branchId: activeEntry.branchId,
    sessionId: activeEntry.sessionId || DEFAULT_QUEUE_SESSION_ID,
    sessionDate: activeEntry.sessionDate,
    nowMs,
  });

  // Build strictly anonymized active waiting sequence (token numbers only, ZERO other patient PII).
  // Completed, cancelled, skipped, and no-show entries are automatically excluded.
  const activeQueueTokens: AnonymizedQueueTokenItem[] = [];
  if (scopedSnapshot) {
    let seqPos = 0;
    if (scopedSnapshot.currentEntry) {
      seqPos += 1;
      activeQueueTokens.push({
        tokenNumber: scopedSnapshot.currentEntry.tokenNumber,
        position: seqPos,
        status: 'in-consultation',
        isCurrentPatient: scopedSnapshot.currentEntry.id === activeEntry.id,
        estimatedMinutesFromNow: 0,
      });
    }
    if (scopedSnapshot.calledEntry) {
      seqPos += 1;
      activeQueueTokens.push({
        tokenNumber: scopedSnapshot.calledEntry.tokenNumber,
        position: seqPos,
        status: 'called',
        isCurrentPatient: scopedSnapshot.calledEntry.id === activeEntry.id,
        estimatedMinutesFromNow: scopedSnapshot.currentEntry
          ? scopedSnapshot.currentRemainingMinutes
          : 0,
      });
    }
    scopedSnapshot.waitingEntries.forEach((entry, idx) => {
      seqPos += 1;
      const isNext = !scopedSnapshot.calledEntry && idx === 0;
      const estMins = Math.max(
        0,
        (scopedSnapshot.currentEntry ? scopedSnapshot.currentRemainingMinutes : 0) +
          (scopedSnapshot.calledEntry ? scopedSnapshot.effectiveConsultationMinutes : 0) +
          idx * scopedSnapshot.effectiveConsultationMinutes +
          scopedSnapshot.meta.delayMinutes +
          scopedSnapshot.pauseBufferMinutes
      );
      activeQueueTokens.push({
        tokenNumber: entry.tokenNumber,
        position: seqPos,
        status: isNext ? 'next' : 'waiting',
        isCurrentPatient: entry.id === activeEntry.id,
        estimatedMinutesFromNow: estMins,
      });
    });
  }

  const linkedAppt = activeEntry.appointmentId
    ? state.appointments.find((a) => a.id === activeEntry.appointmentId)
    : undefined;

  let calloutType: AuthorizedPatientQueueView['calloutType'] = 'none';
  let calloutMessage: string | undefined;

  const docDisplay = formatDoctorDisplayName(calc.doctor.name);

  if (activeEntry.extendedStatus === 'CALLED' || activeEntry.status === 'called') {
    calloutType = 'called';
    calloutMessage = `${docDisplay} is ready to see you. Please proceed to ${calc.doctor.roomNumber}.`;
  } else if (
    activeEntry.extendedStatus === 'IN_CONSULTATION' ||
    activeEntry.status === 'in-consultation'
  ) {
    calloutType = 'in-consultation';
    calloutMessage = `Your consultation with ${docDisplay} is currently in progress in ${calc.doctor.roomNumber}.`;
  } else if (activeEntry.status === 'completed' || activeEntry.extendedStatus === 'COMPLETED') {
    calloutType = 'completed';
    calloutMessage = `Your consultation with ${docDisplay} is complete.`;
  } else if (calc.meta.isPaused) {
    calloutType = 'paused';
    calloutMessage = `Queue temporarily paused (${calc.meta.pauseReason ?? 'Clinician hold'}). Your place is preserved.`;
  } else if (
    activeEntry.status === 'waiting' &&
    calc.patientsAhead === 1
  ) {
    calloutType = 'approaching';
    calloutMessage = 'You are next. Please stay near the consultation area.';
  } else if (
    activeEntry.extendedStatus === 'APPROACHING' ||
    (activeEntry.status === 'waiting' && calc.patientsAhead <= 2)
  ) {
    calloutType = 'approaching';
    calloutMessage =
      calc.patientsAhead === 2
        ? 'You are getting closer. Only 2 patients ahead of you.'
        : 'You are next. Please stay near the consultation area.';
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
      hospitalName: calc.hospital?.name ?? 'Waitless Turn Hospital',
      branchId: activeEntry.branchId,
      branchName: calc.branch?.name ?? 'Main Campus',
      departmentId: activeEntry.departmentId,
      departmentName: calc.department?.name ?? 'Outpatient Clinic',
      departmentFloor: calc.department?.floor,
      doctorId: calc.doctor.id,
      doctorName: calc.doctor.name,
      doctorSpecialization: calc.doctor.specialization,
      doctorAvatarUrl: calc.doctor.avatarUrl,
      doctorMonogramBg: calc.doctor.monogramBg,
      roomNumber: calc.doctor.roomNumber,
      sessionId: activeEntry.sessionId || DEFAULT_QUEUE_SESSION_ID,
      sessionLabel: calc.meta.sessionLabel,
      queueNumber: activeEntry.tokenNumber,
      visitType: activeEntry.type,
      appointmentDate: linkedAppt?.date ?? activeEntry.sessionDate,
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
      activeQueueTokens,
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
    sessionDate?: string;
    nowMs: number;
    nowISO: string;
    revision: number;
    notifyDelayChange?: { delayMinutes: number; reason: string };
    skipPositionNotifyForEntryId?: string;
    skipEstimateNotify?: boolean;
  }
): MediFlowState {
  const meta = getDoctorQueueMeta(state, doctor, opts.nowMs);
  const targetBranchId = opts.branchId ?? meta.branchId ?? doctor.branchId;
  const targetSessionId = opts.sessionId ?? meta.sessionId ?? DEFAULT_QUEUE_SESSION_ID;
  const targetSessionDate = opts.sessionDate ?? meta.sessionDate ?? getQueueSessionDate(opts.nowMs);

  const snapshot = getScopedDoctorQueueSnapshot(state, doctor.id, {
    branchId: targetBranchId,
    sessionId: targetSessionId,
    sessionDate: targetSessionDate,
    nowMs: opts.nowMs,
  });
  if (!snapshot) return state;

  const ctx = buildNotificationContext(state, doctor, targetBranchId);
  let notifications = [...state.notifications];
  const updatedById = new Map<string, QueueEntry>();
  const visitStatusById = new Map<string, ExtendedQueueStatus>();

  const milestoneSpecs: Array<{
    ahead: number;
    type: NotificationType;
    title: (token: string) => string;
    message: (token: string, est: number) => string;
    channel: NotificationItem['channel'];
  }> = [
    {
      ahead: 5,
      type: 'five-ahead',
      title: (token) => `5 Patients Ahead — Queue ${token}`,
      message: (_token, est) =>
        `There are 5 patients ahead of you. (${ctx.doctorName} · ${doctor.roomNumber} · Est. wait ~${est} min)`,
      channel: 'App Push (Simulated)',
    },
    {
      ahead: 3,
      type: 'three-ahead',
      title: (token) => `3 Patients Ahead — Queue ${token}`,
      message: (_token, est) =>
        `There are 3 patients ahead of you. (${ctx.doctorName} · ${doctor.roomNumber} · Est. wait ~${est} min)`,
      channel: 'SMS (Simulated)',
    },
    {
      ahead: 2,
      type: 'two-ahead',
      title: (token) => `2 Patients Ahead — Queue ${token}`,
      message: (_token, est) =>
        `You are getting closer. Only 2 patients ahead of you. (${ctx.doctorName} · ${doctor.roomNumber} · Est. wait ~${est} min)`,
      channel: 'SMS (Simulated)',
    },
    {
      ahead: 1,
      type: 'one-ahead',
      title: (token) => `You Are Next — Queue ${token}`,
      message: (_token, est) =>
        `You are next. Please stay near the consultation area. (${ctx.doctorName} · ${doctor.roomNumber} · Est. wait ~${est} min)`,
      channel: 'SMS (Simulated)',
    },
  ];

  for (const entry of snapshot.waitingEntries) {
    // Guard: strictly active waiting entries only (never called, in-consultation, skipped, absent, cancelled, completed)
    if (entry.status !== 'waiting' || entry.extendedStatus === 'CANCELLED') continue;

    const calc = calculateQueuePositionFromEngine(state, entry.id, opts.nowMs);
    if (!calc) continue;

    const nextExtended: ExtendedQueueStatus = snapshot.meta.isPaused
      ? 'PAUSED'
      : calc.patientsAhead <= 2
        ? 'APPROACHING'
        : 'WAITING';

    const prevAhead =
      entry.lastNotifiedPosition !== undefined
        ? Math.max(0, entry.lastNotifiedPosition - 1)
        : undefined;
    const prevEst = entry.lastNotifiedEstimate;
    const allowedToNotify = canNotifyPatient(state, entry.patientId);

    if (!snapshot.meta.isPaused && allowedToNotify) {
      // Trigger milestone ONLY when exact patientsAhead matches a milestone AND patient crossed down to it
      // (prevents duplicate alerts on refresh and prevents stale skipped milestones)
      const matchedMilestone = milestoneSpecs.find((m) => m.ahead === calc.patientsAhead);
      if (
        matchedMilestone &&
        (prevAhead === undefined || prevAhead > matchedMilestone.ahead)
      ) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'queue',
            type: matchedMilestone.type,
            title: matchedMilestone.title(entry.tokenNumber),
            message: matchedMilestone.message(entry.tokenNumber, calc.estimatedWaitMinutes),
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            appointmentId: entry.appointmentId,
            queueEntryId: entry.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-milestone-${matchedMilestone.ahead}`,
            channel: matchedMilestone.channel,
          },
          opts.nowISO
        );
      }
    }

    if (allowedToNotify) {
      if (opts.notifyDelayChange) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'delay',
            type: 'doctor-delay',
            title:
              opts.notifyDelayChange.delayMinutes > 0
                ? `Doctor Delay +${opts.notifyDelayChange.delayMinutes} min — ${ctx.doctorName}`
                : `Schedule On Track — ${ctx.doctorName}`,
            message:
              opts.notifyDelayChange.delayMinutes > 0
                ? `${ctx.doctorName} reported a ${opts.notifyDelayChange.delayMinutes}-minute delay (${opts.notifyDelayChange.reason}). Revised estimated wait for Queue ${entry.tokenNumber}: ~${calc.estimatedWaitMinutes} min.`
                : `${ctx.doctorName}'s queue delay has been cleared. Revised estimated wait for Queue ${entry.tokenNumber}: ~${calc.estimatedWaitMinutes} min.`,
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            appointmentId: entry.appointmentId,
            queueEntryId: entry.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-delay-${opts.notifyDelayChange.delayMinutes}-rev-${opts.revision}`,
            channel: 'WhatsApp (Simulated)',
          },
          opts.nowISO
        );
      } else if (
        !opts.skipEstimateNotify &&
        prevEst !== undefined &&
        Math.abs(prevEst - calc.estimatedWaitMinutes) >= 10 &&
        opts.skipPositionNotifyForEntryId !== entry.id
      ) {
        notifications = appendDeduplicatedNotification(
          notifications,
          {
            category: 'queue',
            type: 'wait-estimate-updated',
            title: `Wait Estimate Updated — Queue ${entry.tokenNumber}`,
            message: `Revised estimated waiting time for ${ctx.doctorName} is now ~${calc.estimatedWaitMinutes} min (approximate).`,
            recipientRole: 'patient',
            patientId: entry.patientId,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            appointmentId: entry.appointmentId,
            queueEntryId: entry.id,
            visitId: entry.visitId,
            tokenNumber: entry.tokenNumber,
            dedupeKey: `${entry.id}-est-${calc.estimatedWaitMinutes}-rev-${opts.revision}`,
            channel: 'App Push (Simulated)',
          },
          opts.nowISO
        );
      }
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

  const auth = canPerformFrontDeskQueueAction(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
  const sessionId = meta.sessionId || DEFAULT_QUEUE_SESSION_ID;
  const sessionDate = meta.sessionDate || getQueueSessionDate(nowMs);
  const ctx = buildNotificationContext(state, doctor, appt.branchId);

  // Duplicate prevention: same appointmentId, visitId (across all queues), or active entry for same patient+doctor+branch+session+date
  const duplicateEntry = state.queueEntries.find(
    (q) =>
      (q.appointmentId === appt.id ||
        (appt.visitId && q.visitId === appt.visitId) ||
        (q.patientId === appt.patientId &&
          q.doctorId === doctor.id &&
          q.branchId === appt.branchId &&
          (q.sessionId || DEFAULT_QUEUE_SESSION_ID) === sessionId &&
          (q.sessionDate || sessionDate) === sessionDate)) &&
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
    sessionDate,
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
        sessionDate,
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
    notifications: canNotifyPatient(intermediateState, patient.id)
      ? appendDeduplicatedNotification(
          intermediateState.notifications,
          {
            category: 'checkin',
            type: 'patient-checkin',
            title: `Checked In — Queue ${tokenNumber}`,
            message: `${patient.name} checked in for ${ctx.doctorName} (${doctor.roomNumber}). Queue position #${calc?.queuePosition ?? 1} · Est. wait ~${calc?.estimatedWaitMinutes ?? 0} min (approximate).`,
            recipientRole: 'patient',
            patientId: patient.id,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            appointmentId: appt.id,
            queueEntryId,
            visitId,
            tokenNumber,
            dedupeKey: `${queueEntryId}-checkin`,
            channel: 'SMS (Simulated)',
          },
          nowISO
        )
      : intermediateState.notifications,
  };

  const finalState = reconcileDoctorQueueAndNotify(withCheckInNotif, doctor, {
    branchId: appt.branchId,
    sessionId,
    sessionDate,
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

  const auth = canPerformFrontDeskQueueAction(session, doctor);
  if (!auth.allowed) {
    return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
  }

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
  const sessionId = input.sessionId ?? meta.sessionId ?? DEFAULT_QUEUE_SESSION_ID;
  const sessionDate = meta.sessionDate || getQueueSessionDate(nowMs);
  const ctx = buildNotificationContext(state, doctor, input.branchId);

  // Prevent duplicate active queue entries for the same patient + doctor + branch + session + date
  const existingActive = state.queueEntries.find(
    (q) =>
      q.patientId === input.patientId &&
      q.doctorId === doctor.id &&
      q.branchId === input.branchId &&
      (q.sessionId || DEFAULT_QUEUE_SESSION_ID) === sessionId &&
      (q.sessionDate || sessionDate) === sessionDate &&
      (q.status === 'waiting' || q.status === 'called' || q.status === 'in-consultation')
  );

  if (existingActive) {
    return {
      ok: false,
      message: `Duplicate walk-in blocked: ${patient.name} is already active in ${ctx.doctorName}'s queue (${existingActive.tokenNumber}).`,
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
    sessionDate,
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
        sessionDate,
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
    notifications: canNotifyPatient(intermediateState, patient.id)
      ? appendDeduplicatedNotification(
          intermediateState.notifications,
          {
            category: 'checkin',
            type: 'patient-checkin',
            title: `Walk-in Checked In — Queue ${tokenNumber}`,
            message: `${patient.name} joined ${ctx.doctorName}'s live queue (${doctor.roomNumber}). Position #${calc?.queuePosition ?? 1} · Est. wait ~${calc?.estimatedWaitMinutes ?? 0} min (approximate).`,
            recipientRole: 'patient',
            patientId: patient.id,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            queueEntryId,
            visitId,
            tokenNumber,
            dedupeKey: `${queueEntryId}-walkin-checkin`,
            channel: 'SMS (Simulated)',
          },
          nowISO
        )
      : intermediateState.notifications,
  };

  const finalState = reconcileDoctorQueueAndNotify(withCheckInNotif, doctor, {
    branchId: input.branchId,
    sessionId,
    sessionDate,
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
  const ctx = buildNotificationContext(state, doctor, snapshot.meta.branchId);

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
    notifications: canNotifyPatient(state, target.patientId)
      ? appendDeduplicatedNotification(
          state.notifications,
          {
            category: 'queue',
            type: 'your-turn',
            title: `Your Turn — Queue ${target.tokenNumber}`,
            message: `${ctx.doctorName} is ready to see you. Please proceed to ${doctor.roomNumber}.`,
            recipientRole: 'patient',
            patientId: target.patientId,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            appointmentId: target.appointmentId,
            queueEntryId: target.id,
            visitId: target.visitId,
            tokenNumber: target.tokenNumber,
            dedupeKey: `${target.id}-called-rev-${nextRevision}`,
            channel: 'SMS (Simulated)',
          },
          nowISO
        )
      : state.notifications,
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: snapshot.meta.branchId,
    sessionId: snapshot.sessionId,
    sessionDate: snapshot.meta.sessionDate,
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
  const ctx = buildNotificationContext(state, doctor, snapshot.meta.branchId);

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
    notifications: canNotifyPatient(state, target.patientId)
      ? appendDeduplicatedNotification(
          state.notifications,
          {
            category: 'consultation',
            type: 'consultation-started',
            title: `Consultation Started — Queue ${target.tokenNumber}`,
            message: `Your consultation with ${ctx.doctorName} is now in progress in ${doctor.roomNumber}.`,
            recipientRole: 'patient',
            patientId: target.patientId,
            doctorId: doctor.id,
            doctorName: ctx.doctorName,
            hospitalId: ctx.hospitalId,
            hospitalName: ctx.hospitalName,
            branchId: ctx.branchId,
            branchName: ctx.branchName,
            appointmentId: target.appointmentId,
            queueEntryId: target.id,
            visitId: target.visitId,
            tokenNumber: target.tokenNumber,
            dedupeKey: `${target.id}-consultation-started`,
            channel: 'App Push (Simulated)',
          },
          nowISO
        )
      : state.notifications,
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
    notifications: canNotifyPatient(state, active.patientId)
      ? appendDeduplicatedNotification(
          state.notifications,
          {
            category: 'consultation',
            type: 'consultation-completed',
            title: `Consultation Completed — Queue ${active.tokenNumber}`,
            message: `Your consultation with ${formatDoctorDisplayName(doctor.name)} is complete. Thank you for visiting.`,
            recipientRole: 'patient',
            patientId: active.patientId,
            doctorId: doctor.id,
            ...buildNotificationContext(state, doctor, snapshot.meta.branchId),
            appointmentId: active.appointmentId,
            queueEntryId: active.id,
            visitId: active.visitId,
            tokenNumber: active.tokenNumber,
            dedupeKey: `${active.id}-completed`,
            channel: 'App Push (Simulated)',
          },
          nowISO
        )
      : state.notifications,
    lastUpdated: nowISO,
  };

  // Reconcile remaining waiting patients (positions, APPROACHING statuses, dynamic wait estimates & alerts)
  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: snapshot.meta.branchId,
    sessionId: snapshot.sessionId,
    sessionDate: snapshot.meta.sessionDate,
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

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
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
    sessionDate: target.sessionDate,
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

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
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
    sessionDate: target.sessionDate,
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

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
  if (meta.isPaused) {
    return { ok: true, message: `${doctor.name}'s queue is already paused.`, nextState: state };
  }

  const nextRevision = meta.revision + 1;
  const cleanReason = reason.trim() || 'Short clinical break';
  const ctx = buildNotificationContext(state, doctor, meta.branchId);
  const preSnapshot = getScopedDoctorQueueSnapshot(state, doctor.id, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    sessionDate: meta.sessionDate,
    nowMs,
  });

  // Operational notice for Admin ONLY (never broadcast to unrelated patients)
  let nextNotifications = appendDeduplicatedNotification(
    state.notifications,
    {
      category: 'queue',
      type: 'queue-paused',
      title: `Queue Paused — ${ctx.doctorName}`,
      message: `${ctx.doctorName}'s queue is temporarily paused (${cleanReason}). Waiting positions are preserved.`,
      recipientRole: 'admin',
      doctorId: doctor.id,
      ...ctx,
      dedupeKey: `${doctor.id}-paused-admin-rev-${nextRevision}`,
      channel: 'App Push (Simulated)',
    },
    nowISO
  );

  // Individual notifications STRICTLY to active waiting/called patients in THIS doctor's queue
  const affectedEntries = [
    ...(preSnapshot?.calledEntry ? [preSnapshot.calledEntry] : []),
    ...(preSnapshot?.waitingEntries ?? []),
  ];
  for (const entry of affectedEntries) {
    if (!canNotifyPatient(state, entry.patientId)) continue;
    nextNotifications = appendDeduplicatedNotification(
      nextNotifications,
      {
        category: 'queue',
        type: 'queue-paused',
        title: `Queue Paused — Queue ${entry.tokenNumber}`,
        message: `${ctx.doctorName}'s queue is temporarily paused (${cleanReason}). Your place in line (${entry.tokenNumber}) is preserved.`,
        recipientRole: 'patient',
        patientId: entry.patientId,
        doctorId: doctor.id,
        ...ctx,
        appointmentId: entry.appointmentId,
        queueEntryId: entry.id,
        visitId: entry.visitId,
        tokenNumber: entry.tokenNumber,
        dedupeKey: `${entry.id}-paused-rev-${nextRevision}`,
        channel: 'App Push (Simulated)',
      },
      nowISO
    );
  }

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
    notifications: nextNotifications,
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    sessionDate: meta.sessionDate,
    nowMs,
    nowISO,
    revision: nextRevision,
    skipEstimateNotify: true,
  });

  return {
    ok: true,
    message: `Paused ${ctx.doctorName}'s queue (${cleanReason}).`,
    nextState: finalState,
  };
}

/**
 * 9. Resume a paused queue (notifies ONLY patients in this doctor's scoped queue).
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

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
  if (!meta.isPaused) {
    return { ok: true, message: `${doctor.name}'s queue is already active.`, nextState: state };
  }

  const preSnapshot = getScopedDoctorQueueSnapshot(state, doctor.id, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    sessionDate: meta.sessionDate,
    nowMs,
  });
  const hasActiveConsult = Boolean(preSnapshot?.currentEntry);
  const nextRevision = meta.revision + 1;
  const ctx = buildNotificationContext(state, doctor, meta.branchId);

  let nextNotifications = appendDeduplicatedNotification(
    state.notifications,
    {
      category: 'queue',
      type: 'queue-resumed',
      title: `Queue Resumed — ${ctx.doctorName}`,
      message: `${ctx.doctorName} has resumed outpatient consultations in ${doctor.roomNumber}.`,
      recipientRole: 'admin',
      doctorId: doctor.id,
      ...ctx,
      dedupeKey: `${doctor.id}-resumed-admin-rev-${nextRevision}`,
      channel: 'App Push (Simulated)',
    },
    nowISO
  );

  const affectedEntries = [
    ...(preSnapshot?.calledEntry ? [preSnapshot.calledEntry] : []),
    ...(preSnapshot?.waitingEntries ?? []),
  ];
  for (const entry of affectedEntries) {
    if (!canNotifyPatient(state, entry.patientId)) continue;
    nextNotifications = appendDeduplicatedNotification(
      nextNotifications,
      {
        category: 'queue',
        type: 'queue-resumed',
        title: `Queue Resumed — Queue ${entry.tokenNumber}`,
        message: `${ctx.doctorName} has resumed outpatient consultations in ${doctor.roomNumber}. Your queue (${entry.tokenNumber}) is moving again.`,
        recipientRole: 'patient',
        patientId: entry.patientId,
        doctorId: doctor.id,
        ...ctx,
        appointmentId: entry.appointmentId,
        queueEntryId: entry.id,
        visitId: entry.visitId,
        tokenNumber: entry.tokenNumber,
        dedupeKey: `${entry.id}-resumed-rev-${nextRevision}`,
        channel: 'App Push (Simulated)',
      },
      nowISO
    );
  }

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
    notifications: nextNotifications,
    lastUpdated: nowISO,
  };

  const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
    branchId: meta.branchId,
    sessionId: meta.sessionId,
    sessionDate: meta.sessionDate,
    nowMs,
    nowISO,
    revision: nextRevision,
    skipEstimateNotify: true,
  });

  return {
    ok: true,
    message: `Resumed ${ctx.doctorName}'s live queue.`,
    nextState: finalState,
  };
}

/**
 * 10. Doctor reports or clears a delay -> updates dynamic wait estimates & notifies ONLY waiting patients in this doctor's queue.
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

  const meta = getDoctorQueueMeta(state, doctor, nowMs);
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
    sessionDate: meta.sessionDate,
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

/**
 * 11. Cancel an appointment and cleanly remove any active queue entry while reconciling ONLY that doctor's queue.
 */
export function engineCancelAppointmentQueueEntry(
  state: MediFlowState,
  session: AuthSession | null,
  appointmentId: string,
  nowMs: number = Date.now()
): QueueEngineResult<{ affectedDoctorId?: string }> {
  const nowISO = new Date(nowMs).toISOString();
  const appt = state.appointments.find((a) => a.id === appointmentId);
  if (!appt) {
    return { ok: false, message: 'Appointment not found.', nextState: state };
  }
  if (appt.status === 'cancelled') {
    return { ok: false, message: 'Appointment is already cancelled.', nextState: state };
  }
  if (appt.status === 'completed' || appt.status === 'in-consultation') {
    return {
      ok: false,
      message: `Cannot cancel an appointment that is ${appt.status}.`,
      nextState: state,
    };
  }

  const doctor = state.doctors.find((d) => d.id === appt.doctorId);
  const isOwnerPatient = session?.role === 'patient' && session.userId === appt.patientId;
  if (!isOwnerPatient && doctor) {
    const auth = canPerformFrontDeskQueueAction(session, doctor);
    if (!auth.allowed) {
      return { ok: false, message: auth.reason ?? 'Unauthorized.', nextState: state };
    }
  } else if (!session) {
    return { ok: false, message: 'Authentication required.', nextState: state };
  }

  const linkedQueue = state.queueEntries.find(
    (q) =>
      (q.appointmentId === appt.id || (appt.queueEntryId && q.id === appt.queueEntryId)) &&
      (q.status === 'waiting' || q.status === 'called')
  );

  if (linkedQueue && !validateQueueTransition(linkedQueue.extendedStatus, 'CANCELLED')) {
    return {
      ok: false,
      message: `Cannot cancel queue entry in ${linkedQueue.extendedStatus} state.`,
      nextState: state,
    };
  }

  const meta = doctor ? getDoctorQueueMeta(state, doctor, nowMs) : null;
  const nextRevision = meta ? meta.revision + 1 : 1;
  const ctx = doctor ? buildNotificationContext(state, doctor, appt.branchId) : null;

  const notifications = canNotifyPatient(state, appt.patientId)
    ? appendDeduplicatedNotification(
        state.notifications,
        {
          category: 'appointment',
          type: 'appointment-cancellation',
          title: 'Appointment Cancelled',
          message: `Appointment ${appt.bookingCode} with ${ctx?.doctorName ?? 'your doctor'} on ${appt.date} at ${appt.timeSlot} was cancelled.`,
          recipientRole: 'patient',
          patientId: appt.patientId,
          doctorId: appt.doctorId,
          doctorName: ctx?.doctorName,
          hospitalId: ctx?.hospitalId ?? appt.hospitalId,
          hospitalName: ctx?.hospitalName,
          branchId: ctx?.branchId ?? appt.branchId,
          branchName: ctx?.branchName,
          appointmentId: appt.id,
          queueEntryId: linkedQueue?.id,
          visitId: appt.visitId,
          tokenNumber: linkedQueue?.tokenNumber,
          dedupeKey: `${appt.id}-cancelled`,
          channel: 'SMS (Simulated)',
        },
        nowISO
      )
    : state.notifications;

  const intermediateState: MediFlowState = {
    ...state,
    appointments: state.appointments.map((a) =>
      a.id === appt.id ? { ...a, status: 'cancelled' } : a
    ),
    visits: state.visits.map((v) =>
      v.appointmentId === appt.id || (appt.visitId && v.id === appt.visitId)
        ? { ...v, visitStatus: 'CANCELLED', consultationStatus: 'CANCELLED' }
        : v
    ),
    queueEntries: linkedQueue
      ? state.queueEntries.map((q) =>
          q.id === linkedQueue.id
            ? { ...q, status: 'absent', extendedStatus: 'CANCELLED' }
            : q
        )
      : state.queueEntries,
    queueMeta:
      doctor && meta && linkedQueue
        ? {
            ...state.queueMeta,
            [doctor.id]: {
              ...meta,
              lastUpdated: nowISO,
              revision: nextRevision,
            },
          }
        : state.queueMeta,
    notifications,
    lastUpdated: nowISO,
  };

  if (doctor && linkedQueue) {
    const finalState = reconcileDoctorQueueAndNotify(intermediateState, doctor, {
      branchId: linkedQueue.branchId,
      sessionId: linkedQueue.sessionId || DEFAULT_QUEUE_SESSION_ID,
      sessionDate: linkedQueue.sessionDate,
      nowMs,
      nowISO,
      revision: nextRevision,
    });
    return {
      ok: true,
      message: `Appointment ${appt.bookingCode} cancelled and Queue ${linkedQueue.tokenNumber} removed.`,
      nextState: finalState,
      data: { affectedDoctorId: doctor.id },
    };
  }

  return {
    ok: true,
    message: `Appointment ${appt.bookingCode} cancelled.`,
    nextState: intermediateState,
    data: { affectedDoctorId: appt.doctorId },
  };
}

/**
 * 12. Reschedule an appointment (and optionally transfer it to another doctor's independent queue).
 *     Validates transition, removes from old doctor's queue & reconciles it, and if already checked-in
 *     for today assigns a fresh independent token in the new doctor's queue without duplicates.
 */
export function engineReassignAppointmentDoctorQueue(
  state: MediFlowState,
  session: AuthSession | null,
  input: {
    appointmentId: string;
    newDate: string;
    newTimeSlot: string;
    newDoctorId?: string;
  },
  nowMs: number = Date.now()
): QueueEngineResult<{ affectedDoctorIds: string[]; newTokenNumber?: string }> {
  const nowISO = new Date(nowMs).toISOString();
  const today = getQueueSessionDate(nowMs);
  const appt = state.appointments.find((a) => a.id === input.appointmentId);
  if (!appt) {
    return { ok: false, message: 'Appointment not found.', nextState: state };
  }
  if (appt.status === 'cancelled' || appt.status === 'completed' || appt.status === 'in-consultation') {
    return {
      ok: false,
      message: `Cannot reschedule a ${appt.status} appointment.`,
      nextState: state,
    };
  }

  const oldDoctor = state.doctors.find((d) => d.id === appt.doctorId);
  const targetDoctorId = input.newDoctorId || appt.doctorId;
  const targetDoctor = state.doctors.find((d) => d.id === targetDoctorId);
  if (!oldDoctor || !targetDoctor) {
    return { ok: false, message: 'Doctor record not found.', nextState: state };
  }
  if (!targetDoctor.active) {
    return { ok: false, message: `${targetDoctor.name} is currently inactive.`, nextState: state };
  }

  const isOwnerPatient = session?.role === 'patient' && session.userId === appt.patientId;
  if (!isOwnerPatient) {
    const authOld = canPerformFrontDeskQueueAction(session, oldDoctor);
    const authNew = canPerformFrontDeskQueueAction(session, targetDoctor);
    if (!authOld.allowed || !authNew.allowed) {
      return {
        ok: false,
        message: authOld.reason ?? authNew.reason ?? 'Unauthorized.',
        nextState: state,
      };
    }
  }

  const slotConflict = state.appointments.some(
    (a) =>
      a.id !== appt.id &&
      a.doctorId === targetDoctor.id &&
      a.date === input.newDate &&
      a.timeSlot === input.newTimeSlot &&
      a.status !== 'cancelled'
  );
  if (slotConflict) {
    return {
      ok: false,
      message: `Time slot ${input.newTimeSlot} on ${input.newDate} is already booked for ${targetDoctor.name}.`,
      nextState: state,
    };
  }

  const activeOldEntry = state.queueEntries.find(
    (q) =>
      (q.appointmentId === appt.id || (appt.queueEntryId && q.id === appt.queueEntryId)) &&
      (q.status === 'waiting' || q.status === 'called')
  );

  const doctorChanged = targetDoctor.id !== oldDoctor.id;
  const movingOffToday = input.newDate !== today;
  const affectedDoctorIds: string[] = [];
  let workingState = state;
  let newQueueEntryId: string | undefined = appt.queueEntryId;
  let newTokenNumber: string | undefined;

  // Step A: If there is an active queue entry and either doctor changed or date moved off today, remove from old doctor's queue
  if (activeOldEntry && (doctorChanged || movingOffToday)) {
    if (!validateQueueTransition(activeOldEntry.extendedStatus, 'CANCELLED')) {
      return {
        ok: false,
        message: `Cannot transfer queue entry in ${activeOldEntry.extendedStatus} state.`,
        nextState: state,
      };
    }

    const oldMeta = getDoctorQueueMeta(workingState, oldDoctor, nowMs);
    const oldNextRev = oldMeta.revision + 1;
    workingState = {
      ...workingState,
      queueEntries: workingState.queueEntries.map((q) =>
        q.id === activeOldEntry.id
          ? { ...q, status: 'absent', extendedStatus: 'CANCELLED' }
          : q
      ),
      queueMeta: {
        ...workingState.queueMeta,
        [oldDoctor.id]: {
          ...oldMeta,
          lastUpdated: nowISO,
          revision: oldNextRev,
        },
      },
      lastUpdated: nowISO,
    };

    workingState = reconcileDoctorQueueAndNotify(workingState, oldDoctor, {
      branchId: activeOldEntry.branchId,
      sessionId: activeOldEntry.sessionId || DEFAULT_QUEUE_SESSION_ID,
      sessionDate: activeOldEntry.sessionDate,
      nowMs,
      nowISO,
      revision: oldNextRev,
    });
    affectedDoctorIds.push(oldDoctor.id);
    newQueueEntryId = undefined;
  }

  // Step B: If appointment was actively checked-in AND doctor changed AND new date is today, issue fresh entry in targetDoctor's independent queue
  const targetMeta = getDoctorQueueMeta(workingState, targetDoctor, nowMs);
  const targetSessionId = targetMeta.sessionId || DEFAULT_QUEUE_SESSION_ID;
  const targetSessionDate = input.newDate;
  const targetDept = workingState.departments.find((dp) => dp.id === targetDoctor.departmentId);
  const targetCtx = buildNotificationContext(workingState, targetDoctor, targetDoctor.branchId);

  if (activeOldEntry && doctorChanged && !movingOffToday) {
    // Guard against duplicate active entry for same visit or same patient+targetDoctor+branch+session+date
    const dupInTarget = workingState.queueEntries.find(
      (q) =>
        (q.visitId && appt.visitId && q.visitId === appt.visitId) ||
        (q.patientId === appt.patientId &&
          q.doctorId === targetDoctor.id &&
          q.branchId === targetDoctor.branchId &&
          (q.sessionId || DEFAULT_QUEUE_SESSION_ID) === targetSessionId &&
          (q.sessionDate || targetSessionDate) === targetSessionDate)
          ? q.status === 'waiting' || q.status === 'called' || q.status === 'in-consultation'
          : false
    );
    if (dupInTarget) {
      return {
        ok: false,
        message: `Transfer blocked: patient already holds active queue ${dupInTarget.tokenNumber} with ${targetCtx.doctorName}.`,
        nextState: state,
      };
    }

    const seq = targetMeta.nextTokenSequence;
    newTokenNumber = formatQueueNumber(seq, targetDoctor.departmentId, targetDept);
    newQueueEntryId = makeEngineId('q');
    const targetNextRev = targetMeta.revision + 1;

    const transferredEntry: QueueEntry = {
      id: newQueueEntryId,
      visitId: appt.visitId,
      tokenNumber: newTokenNumber,
      tokenSequence: seq,
      hospitalId: targetDoctor.hospitalId,
      branchId: targetDoctor.branchId,
      doctorId: targetDoctor.id,
      departmentId: targetDoctor.departmentId,
      sessionId: targetSessionId,
      sessionDate: targetSessionDate,
      patientId: appt.patientId,
      type: 'appointment',
      priority: activeOldEntry.priority,
      appointmentId: appt.id,
      status: 'waiting',
      extendedStatus: targetMeta.isPaused ? 'PAUSED' : 'CHECKED_IN',
      reason: appt.reason,
      checkedInAt: nowISO,
    };

    workingState = {
      ...workingState,
      appointments: workingState.appointments.map((a) =>
        a.id === appt.id
          ? {
              ...a,
              hospitalId: targetDoctor.hospitalId,
              branchId: targetDoctor.branchId,
              departmentId: targetDoctor.departmentId,
              doctorId: targetDoctor.id,
              date: input.newDate,
              timeSlot: input.newTimeSlot,
              status: 'checked-in',
              queueEntryId: newQueueEntryId,
            }
          : a
      ),
      visits: workingState.visits.map((v) =>
        v.appointmentId === appt.id || (appt.visitId && v.id === appt.visitId)
          ? {
              ...v,
              hospitalId: targetDoctor.hospitalId,
              branchId: targetDoctor.branchId,
              departmentId: targetDoctor.departmentId,
              doctorId: targetDoctor.id,
              queueEntryId: newQueueEntryId,
              visitStatus: 'CHECKED_IN',
              consultationStatus: targetMeta.isPaused ? 'PAUSED' : 'CHECKED_IN',
            }
          : v
      ),
      queueEntries: [...workingState.queueEntries, transferredEntry],
      queueMeta: {
        ...workingState.queueMeta,
        [targetDoctor.id]: {
          ...targetMeta,
          sessionDate: targetSessionDate,
          nextTokenSequence: seq + 1,
          lastUpdated: nowISO,
          revision: targetNextRev,
        },
      },
      lastUpdated: nowISO,
    };

    workingState = reconcileDoctorQueueAndNotify(workingState, targetDoctor, {
      branchId: targetDoctor.branchId,
      sessionId: targetSessionId,
      sessionDate: targetSessionDate,
      nowMs,
      nowISO,
      revision: targetNextRev,
      skipPositionNotifyForEntryId: newQueueEntryId,
    });
    affectedDoctorIds.push(targetDoctor.id);
  } else {
    // Update appointment & visit without inserting premature queue entry
    const nextApptStatus =
      activeOldEntry && movingOffToday ? 'confirmed' : appt.status;
    workingState = {
      ...workingState,
      appointments: workingState.appointments.map((a) =>
        a.id === appt.id
          ? {
              ...a,
              hospitalId: targetDoctor.hospitalId,
              branchId: targetDoctor.branchId,
              departmentId: targetDoctor.departmentId,
              doctorId: targetDoctor.id,
              date: input.newDate,
              timeSlot: input.newTimeSlot,
              status: nextApptStatus,
              queueEntryId: newQueueEntryId,
            }
          : a
      ),
      visits: workingState.visits.map((v) =>
        v.appointmentId === appt.id || (appt.visitId && v.id === appt.visitId)
          ? {
              ...v,
              hospitalId: targetDoctor.hospitalId,
              branchId: targetDoctor.branchId,
              departmentId: targetDoctor.departmentId,
              doctorId: targetDoctor.id,
              queueEntryId: newQueueEntryId,
              visitStatus: movingOffToday ? 'SCHEDULED' : v.visitStatus,
              consultationStatus: movingOffToday ? 'BOOKED' : v.consultationStatus,
            }
          : v
      ),
      lastUpdated: nowISO,
    };
  }

  if (canNotifyPatient(workingState, appt.patientId)) {
    workingState = {
      ...workingState,
      notifications: appendDeduplicatedNotification(
        workingState.notifications,
        {
          category: 'appointment',
          type: 'appointment-confirmation',
          title: newTokenNumber
            ? `Rescheduled — New Queue ${newTokenNumber}`
            : 'Appointment Rescheduled',
          message: newTokenNumber
            ? `Appointment ${appt.bookingCode} transferred to ${targetCtx.doctorName} (${targetDoctor.roomNumber}) on ${input.newDate} at ${input.newTimeSlot}. New queue token: ${newTokenNumber}.`
            : `Appointment ${appt.bookingCode} moved to ${input.newDate} at ${input.newTimeSlot} with ${targetCtx.doctorName}.`,
          recipientRole: 'patient',
          patientId: appt.patientId,
          doctorId: targetDoctor.id,
          ...targetCtx,
          appointmentId: appt.id,
          queueEntryId: newQueueEntryId,
          visitId: appt.visitId,
          tokenNumber: newTokenNumber,
          dedupeKey: `${appt.id}-resched-${targetDoctor.id}-${input.newDate}-${input.newTimeSlot}`,
          channel: 'SMS (Simulated)',
        },
        nowISO
      ),
    };
  }

  return {
    ok: true,
    message: newTokenNumber
      ? `Rescheduled to ${targetCtx.doctorName} — issued new Queue ${newTokenNumber}.`
      : `Appointment rescheduled to ${input.newDate} at ${input.newTimeSlot}.`,
    nextState: workingState,
    data: { affectedDoctorIds, newTokenNumber },
  };
}
