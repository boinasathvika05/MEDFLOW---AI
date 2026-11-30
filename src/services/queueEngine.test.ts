import assert from 'node:assert/strict';
import { createSeedData } from '../data/seedData';
import { AuthSession } from '../types/mediflow';
import {
  calculateQueuePositionFromEngine,
  engineCallNextPatient,
  engineCheckInAppointment,
  engineCompleteConsultation,
  engineMarkNoShow,
  enginePauseQueue,
  engineRegisterWalkIn,
  engineReportDelay,
  engineResumeQueue,
  engineSkipPatient,
  engineStartConsultation,
  getAuthorizedPatientQueueView,
  getScopedDoctorQueueSnapshot,
  QUEUE_CALLED_MESSAGE,
} from './queueEngine';

const adminSession: AuthSession = {
  role: 'admin',
  userId: 'admin-verdant-01',
  name: 'Rachel Alvarez',
  email: 'admin@verdantvalley-demo.org',
  hospitalId: 'hosp-verdant-01',
  branchId: 'br-main',
  loggedInAt: new Date().toISOString(),
  mode: 'simulated-demo',
};

const doctorMeeraSession: AuthSession = {
  role: 'doctor',
  userId: 'doc-meera',
  name: 'Dr. Meera Sharma',
  email: 'meera.sharma@verdantvalley-demo.org',
  hospitalId: 'hosp-verdant-01',
  branchId: 'br-main',
  loggedInAt: new Date().toISOString(),
  mode: 'simulated-demo',
};

const doctorKenjiSession: AuthSession = {
  role: 'doctor',
  userId: 'doc-kenji',
  name: 'Dr. Kenji Tanaka',
  email: 'kenji.tanaka@verdantvalley-demo.org',
  hospitalId: 'hosp-verdant-01',
  branchId: 'br-main',
  loggedInAt: new Date().toISOString(),
  mode: 'simulated-demo',
};

const patientMayaSession: AuthSession = {
  role: 'patient',
  userId: 'pat-01',
  name: 'Maya Patel',
  email: 'maya.patel@demo.mediflow.org',
  loggedInAt: new Date().toISOString(),
  mode: 'simulated-demo',
};

const patientClaireSession: AuthSession = {
  role: 'patient',
  userId: 'pat-03',
  name: 'Claire Bennett',
  email: 'claire.bennett@demo.mediflow.org',
  loggedInAt: new Date().toISOString(),
  mode: 'simulated-demo',
};

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`PASS [${passed}]: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

// 1. Appointment patient checks in and receives a queue number
test('1. Appointment patient checks in and receives a queue number', () => {
  const base = createSeedData();
  // apt-08 is a confirmed appointment for pat-11 with doc-kenji (Neurology)
  const res = engineCheckInAppointment(base, adminSession, 'apt-08', 'Front Desk');
  assert.equal(res.ok, true);
  assert.ok(res.data?.queueEntry.tokenNumber.startsWith('N-'));
  assert.equal(res.data?.queueEntry.status, 'waiting');
  assert.equal(res.data?.visit.visitStatus, 'CHECKED_IN');
  const updatedAppt = res.nextState.appointments.find((a) => a.id === 'apt-08');
  assert.equal(updatedAppt?.status, 'checked-in');
});

// 2. Walk-in patient joins the correct doctor queue
test('2. Walk-in patient joins the correct doctor queue', () => {
  const base = createSeedData();
  const res = engineRegisterWalkIn(base, adminSession, {
    hospitalId: 'hosp-verdant-01',
    branchId: 'br-main',
    departmentId: 'dept-neuro',
    doctorId: 'doc-kenji',
    patientId: 'pat-12',
    reason: 'Sudden tension headache',
    priority: 'normal',
  });
  assert.equal(res.ok, true);
  assert.equal(res.data?.queueEntry.doctorId, 'doc-kenji');
  assert.equal(res.data?.queueEntry.branchId, 'br-main');
  assert.equal(res.data?.queueEntry.type, 'walk-in');
  assert.ok(res.data?.queueEntry.tokenNumber.startsWith('N-'));
});

// 3. Patient sees the correct queue position
test('3. Patient sees the correct queue position', () => {
  const base = createSeedData();
  // Seeded doc-meera: A-019 in consultation, A-020..A-023 waiting, A-024 (pat-01 Maya) is 5th waiting -> 5 ahead, position #6
  const viewRes = getAuthorizedPatientQueueView(base, patientMayaSession);
  assert.equal(viewRes.authorized, true);
  assert.ok(viewRes.view);
  assert.equal(viewRes.view.queueNumber, 'A-024');
  assert.equal(viewRes.view.patientsAhead, 5);
  assert.equal(viewRes.view.queuePosition, 6);
  assert.equal(viewRes.view.isEstimatedWait, true);
  assert.ok(viewRes.view.estimatedWaitMinutes > 0);
});

// 4 & 5. Doctor calls next patient -> patient sees CALLED status & notification
test('4 & 5. Doctor calls next patient and patient sees CALLED status & Doctor Ready notification', () => {
  let state = createSeedData();
  // First complete current consultation (A-019) for doc-meera
  const comp = engineCompleteConsultation(state, doctorMeeraSession, 'doc-meera');
  assert.equal(comp.ok, true);
  state = comp.nextState;

  // Now call next waiting patient (A-020, pat-03 Claire)
  const call = engineCallNextPatient(state, doctorMeeraSession, 'doc-meera');
  assert.equal(call.ok, true);
  assert.equal(call.data?.calledEntry.tokenNumber, 'A-020');
  assert.equal(call.data?.calledEntry.status, 'called');
  assert.equal(call.data?.calledEntry.extendedStatus, 'CALLED');
  state = call.nextState;

  // Patient Claire views her live queue -> CALLED + exact callout message
  const claireView = getAuthorizedPatientQueueView(state, patientClaireSession);
  assert.equal(claireView.authorized, true);
  assert.equal(claireView.view?.extendedStatus, 'CALLED');
  assert.equal(claireView.view?.calloutType, 'called');
  assert.equal(claireView.view?.calloutMessage, QUEUE_CALLED_MESSAGE);

  // Notification delivered to Claire with exact doctor-ready message
  const calledNotif = state.notifications.find(
    (n) => n.patientId === 'pat-03' && n.type === 'your-turn' && n.message.includes(QUEUE_CALLED_MESSAGE)
  );
  assert.ok(calledNotif, 'Expected doctor-ready notification for CALLED patient');
});

// 6. Doctor starts consultation (and cannot start before calling)
test('6. Doctor starts consultation explicitly after calling (and cannot start uncalled patient)', () => {
  let state = createSeedData();
  state = engineCompleteConsultation(state, doctorMeeraSession, 'doc-meera').nextState;

  // Attempting to start consultation before calling must fail
  const prematureStart = engineStartConsultation(state, doctorMeeraSession, 'doc-meera');
  assert.equal(prematureStart.ok, false);

  // Call next patient -> CALLED
  const called = engineCallNextPatient(state, doctorMeeraSession, 'doc-meera');
  assert.equal(called.ok, true);
  state = called.nextState;

  // Start consultation -> IN_CONSULTATION
  const started = engineStartConsultation(state, doctorMeeraSession, 'doc-meera');
  assert.equal(started.ok, true);
  assert.equal(started.data?.activeEntry.status, 'in-consultation');
  assert.equal(started.data?.activeEntry.extendedStatus, 'IN_CONSULTATION');
});

// 7 & 8. Completing consultation marks COMPLETED without auto-starting next, and remaining patients update
test('7 & 8. Complete consultation does NOT auto-start next patient and updates remaining positions & waits', () => {
  let state = createSeedData();
  const mayaBefore = calculateQueuePositionFromEngine(state, 'q-c-24');
  assert.equal(mayaBefore?.patientsAhead, 5);
  assert.equal(mayaBefore?.queuePosition, 6);

  const comp = engineCompleteConsultation(state, doctorMeeraSession, 'doc-meera');
  assert.equal(comp.ok, true);
  state = comp.nextState;

  const snap = getScopedDoctorQueueSnapshot(state, 'doc-meera');
  assert.equal(snap?.currentEntry, null, 'Must NOT auto-start next consultation');
  assert.equal(snap?.calledEntry, null, 'Must NOT auto-call next patient');

  const completedEntry = state.queueEntries.find((e) => e.id === 'q-c-19');
  assert.equal(completedEntry?.extendedStatus, 'COMPLETED');

  // Maya (q-c-24) moved from 5 ahead (pos #6) to 4 ahead (pos #5) and lower estimated wait
  const mayaAfter = calculateQueuePositionFromEngine(state, 'q-c-24');
  assert.equal(mayaAfter?.patientsAhead, 4);
  assert.equal(mayaAfter?.queuePosition, 5);
  assert.ok((mayaAfter?.estimatedWaitMinutes ?? 999) < (mayaBefore?.estimatedWaitMinutes ?? 0));
});

// 9. Doctor pauses and resumes the queue
test('9. Doctor pauses and resumes the queue', () => {
  let state = createSeedData();
  const pauseRes = enginePauseQueue(state, doctorMeeraSession, 'doc-meera', 'Urgent case review');
  assert.equal(pauseRes.ok, true);
  state = pauseRes.nextState;

  const mayaPaused = getAuthorizedPatientQueueView(state, patientMayaSession);
  assert.equal(mayaPaused.view?.isPaused, true);
  assert.equal(mayaPaused.view?.extendedStatus, 'PAUSED');

  // Calling next while paused must be blocked
  const blockedCall = engineCallNextPatient(state, doctorMeeraSession, 'doc-meera');
  assert.equal(blockedCall.ok, false);

  // Resume restores active WAITING / APPROACHING statuses
  const resumeRes = engineResumeQueue(state, doctorMeeraSession, 'doc-meera');
  assert.equal(resumeRes.ok, true);
  state = resumeRes.nextState;

  const mayaResumed = getAuthorizedPatientQueueView(state, patientMayaSession);
  assert.equal(mayaResumed.view?.isPaused, false);
  assert.equal(mayaResumed.view?.extendedStatus, 'WAITING');
});

// 10. Doctor reports a delay and wait estimates + notifications update
test('10. Doctor reports a delay and wait estimates + notifications update', () => {
  const base = createSeedData();
  const before = calculateQueuePositionFromEngine(base, 'q-c-24');
  const delayRes = engineReportDelay(base, doctorMeeraSession, 'doc-meera', 20, 'Emergency consult');
  assert.equal(delayRes.ok, true);

  const after = calculateQueuePositionFromEngine(delayRes.nextState, 'q-c-24');
  assert.equal((after?.estimatedWaitMinutes ?? 0) - (before?.estimatedWaitMinutes ?? 0), 20);

  const delayNotif = delayRes.nextState.notifications.find(
    (n) => n.patientId === 'pat-01' && n.type === 'doctor-delay'
  );
  assert.ok(delayNotif, 'Expected delay alert notification for waiting patient');
});

// 11. No-show and skipped patients are excluded from active waiting count
test('11. No-show and skipped patients are excluded from active waiting count', () => {
  let state = createSeedData();
  const initialWaiting = getScopedDoctorQueueSnapshot(state, 'doc-meera')?.waitingEntries.length ?? 0;

  // Skip q-c-20 and mark q-c-21 no-show
  const skipRes = engineSkipPatient(state, doctorMeeraSession, 'doc-meera', 'q-c-20');
  assert.equal(skipRes.ok, true);
  state = skipRes.nextState;

  const noShowRes = engineMarkNoShow(state, doctorMeeraSession, 'doc-meera', 'q-c-21');
  assert.equal(noShowRes.ok, true);
  state = noShowRes.nextState;

  const snap = getScopedDoctorQueueSnapshot(state, 'doc-meera');
  assert.equal(snap?.waitingEntries.length, initialWaiting - 2);
  assert.equal(snap?.skippedEntries.some((e) => e.id === 'q-c-20'), true);
  assert.equal(snap?.absentEntries.some((e) => e.id === 'q-c-21'), true);

  // Maya moved forward by 2 positions (5 ahead -> 3 ahead)
  const mayaPos = calculateQueuePositionFromEngine(state, 'q-c-24');
  assert.equal(mayaPos?.patientsAhead, 3);
  assert.equal(mayaPos?.queuePosition, 4);
});

// 12. Duplicate queue entries are prevented
test('12. Duplicate queue entries are prevented for both appointment check-ins and walk-ins', () => {
  let state = createSeedData();
  const firstCheckIn = engineCheckInAppointment(state, adminSession, 'apt-08');
  assert.equal(firstCheckIn.ok, true);
  state = firstCheckIn.nextState;

  const duplicateCheckIn = engineCheckInAppointment(state, adminSession, 'apt-08');
  assert.equal(duplicateCheckIn.ok, false);

  const duplicateWalkIn = engineRegisterWalkIn(state, adminSession, {
    hospitalId: 'hosp-verdant-01',
    branchId: 'br-main',
    departmentId: 'dept-neuro',
    doctorId: 'doc-kenji',
    patientId: 'pat-11',
    reason: 'Duplicate attempt',
    priority: 'normal',
  });
  assert.equal(duplicateWalkIn.ok, false);
});

// 13. Different doctors, branches, and sessions maintain independent queues
test('13. Independent queues across different doctors, branches, and sessions', () => {
  let state = createSeedData();
  // Add walk-in to doc-kenji Morning session
  const r1 = engineRegisterWalkIn(state, adminSession, {
    hospitalId: 'hosp-verdant-01',
    branchId: 'br-main',
    departmentId: 'dept-neuro',
    doctorId: 'doc-kenji',
    patientId: 'pat-12',
    reason: 'Morning consult',
    priority: 'normal',
    sessionId: 'sess-morning',
  });
  assert.equal(r1.ok, true);
  state = r1.nextState;

  // Same patient in an Afternoon session with doc-kenji is independent
  const r2 = engineRegisterWalkIn(state, adminSession, {
    hospitalId: 'hosp-verdant-01',
    branchId: 'br-main',
    departmentId: 'dept-neuro',
    doctorId: 'doc-kenji',
    patientId: 'pat-12',
    reason: 'Afternoon follow-up',
    priority: 'normal',
    sessionId: 'sess-afternoon',
  });
  assert.equal(r2.ok, true);
  state = r2.nextState;

  const meeraSnap = getScopedDoctorQueueSnapshot(state, 'doc-meera');
  const kenjiMorning = getScopedDoctorQueueSnapshot(state, 'doc-kenji', { sessionId: 'sess-morning' });
  const kenjiAfternoon = getScopedDoctorQueueSnapshot(state, 'doc-kenji', { sessionId: 'sess-afternoon' });

  assert.equal(meeraSnap?.waitingEntries.length, 5);
  assert.equal(kenjiMorning?.waitingEntries.length, 1);
  assert.equal(kenjiAfternoon?.waitingEntries.length, 1);
  assert.notEqual(meeraSnap?.scopeKey, kenjiMorning?.scopeKey);
  assert.notEqual(kenjiMorning?.scopeKey, kenjiAfternoon?.scopeKey);
});

// 14. Privacy & Authorization: patients cannot view another patient's queue info; doctors cannot mutate another doctor's queue
test('14. Strict patient privacy and cross-role/doctor authorization guards', () => {
  const base = createSeedData();

  // Patient Maya requesting Claire's (pat-03) queue must be denied
  const unauthorizedView = getAuthorizedPatientQueueView(base, patientMayaSession, 'pat-03');
  assert.equal(unauthorizedView.authorized, false);
  assert.equal(unauthorizedView.view, null);

  // Patient Maya's own authorized view contains zero other patient PII fields
  const ownView = getAuthorizedPatientQueueView(base, patientMayaSession);
  assert.equal(ownView.authorized, true);
  const serialized = JSON.stringify(ownView.view);
  assert.equal(serialized.includes('Daniel Brooks'), false);
  assert.equal(serialized.includes('Claire Bennett'), false);
  assert.equal(serialized.includes('pat-02'), false);
  assert.equal(serialized.includes('pat-03'), false);

  // Dr. Kenji cannot mutate Dr. Meera's queue
  const crossDoctorCall = enginePauseQueue(base, doctorKenjiSession, 'doc-meera', 'Unauthorized');
  assert.equal(crossDoctorCall.ok, false);

  // Patient cannot mutate any doctor's queue
  const patientMutation = engineCompleteConsultation(base, patientMayaSession, 'doc-meera');
  assert.equal(patientMutation.ok, false);
});

console.log(`\nALL ${passed} LIVE QUEUE ENGINE TEST GROUPS PASSED!`);
