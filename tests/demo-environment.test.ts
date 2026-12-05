import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server';
import { DEMO_HOSPITAL_REG_NUMBER, DEMO_OTHER_HOSPITAL_ID } from '../server/services/demoAuthService';

interface JsonResp {
  status: number;
  body: any;
  rawText: string;
}

async function reqJson(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<JsonResp> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const rawText = await res.text();
  let body: any = null;
  try {
    body = rawText ? JSON.parse(rawText) : null;
  } catch {
    body = rawText;
  }
  return { status: res.status, body, rawText };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error('  ', err instanceof Error ? err.message : err);
  }
}

async function main() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  const tokens: Record<string, string> = {};

  try {
    // -----------------------------------------------------------------------
    // 1. Preloaded Demo Tenant & Overview Verification
    // -----------------------------------------------------------------------
    await test('Preloaded Sunrise Multispeciality Hospital overview matches specification', async () => {
      const r = await reqJson(baseUrl, '/api/demo/overview');
      assert.equal(r.status, 200);
      assert.equal(r.body.hospital.name, 'Sunrise Multispeciality Hospital');
      assert.equal(r.body.hospital.registrationNumber, DEMO_HOSPITAL_REG_NUMBER);
      assert.equal(r.body.hospital.branchName, 'Hyderabad Main Branch');
      assert.equal(r.body.hospital.address, 'Hyderabad, Telangana, India');
      assert.equal(r.body.hospital.operatingHours, '9:00 AM – 8:00 PM');
      assert.equal(r.body.hospital.departments.length, 6);
      assert.equal(r.body.doctors.length, 4);
      assert.equal(r.body.accounts.length, 6);
      assert.equal(r.body.liveQueue.length, 5);
      assert.deepEqual(
        r.body.liveQueue.map((q: any) => q.token),
        ['A001', 'A002', 'A003', 'A004', 'A005']
      );
      // Wait times must be calculated dynamically (> 0 for A001 & A005 waiting behind A003)
      const a001 = r.body.liveQueue.find((q: any) => q.token === 'A001');
      const a005 = r.body.liveQueue.find((q: any) => q.token === 'A005');
      assert.equal(a001.queuePosition, 1);
      assert.equal(a005.queuePosition, 2);
      assert.ok(a001.estimatedWaitMinutes > 0);
      assert.ok(a005.estimatedWaitMinutes > a001.estimatedWaitMinutes);
    });

    // -----------------------------------------------------------------------
    // 2. All 6 Demo Account Logins + Security Token Integrity
    // -----------------------------------------------------------------------
    await test('All 6 demo portal accounts authenticate via signed server sessions', async () => {
      const keys = [
        'super-admin',
        'hospital-admin',
        'receptionist',
        'doctor',
        'pharmacist',
        'patient',
        'doctor-cardiology',
        'patient-rejected',
        'patient-suspended',
      ];
      for (const key of keys) {
        const r = await reqJson(baseUrl, '/api/demo/session', {
          method: 'POST',
          body: { accountKey: key },
        });
        assert.equal(r.status, 201, `Failed login for ${key}`);
        assert.ok(typeof r.body.token === 'string' && r.body.token.startsWith('wlt_demo.'));
        tokens[key] = r.body.token;
      }

      // Verify exact preloaded 5 patients & 5 pharmacy items via Hospital Admin state
      const adminState = await reqJson(baseUrl, '/api/demo/state', {
        token: tokens['hospital-admin'],
      });
      assert.equal(adminState.status, 200);
      assert.equal(adminState.body.patients.length, 5);
      assert.equal(adminState.body.appointments.length, 4);
      assert.equal(adminState.body.pharmacyInventory.length, 5);
      assert.deepEqual(
        adminState.body.pharmacyInventory.map((i: any) => `${i.name}:${i.stock}:${i.priceInr}`),
        [
          'Paracetamol 500mg:100:20',
          'Cetirizine 10mg:80:35',
          'Vitamin D3:50:120',
          'Pantoprazole 40mg:60:45',
          'Amoxicillin 500mg:40:85',
        ]
      );
    });

    await test('Security: forged/tampered tokens & unknown account keys are rejected', async () => {
      const badKey = await reqJson(baseUrl, '/api/demo/session', {
        method: 'POST',
        body: { accountKey: 'root-admin' },
      });
      assert.equal(badKey.status, 400);

      const tamperedToken = `${tokens['patient'].slice(0, -4)}AAAA`;
      const badAuth = await reqJson(baseUrl, '/api/demo/state', { token: tamperedToken });
      assert.equal(badAuth.status, 401);
    });

    await test('Security: Demo Platform Super Admin is REJECTED on production Super Admin endpoints', async () => {
      const prodControlCenter = await reqJson(baseUrl, '/api/control-center/overview', {
        token: tokens['super-admin'],
      });
      assert.ok(
        prodControlCenter.status === 401 || prodControlCenter.status === 403,
        `Expected 401/403 on production control center, got ${prodControlCenter.status}`
      );

      const prodPlatform = await reqJson(baseUrl, '/api/platform/hospitals', {
        token: tokens['super-admin'],
      });
      assert.ok(
        prodPlatform.status === 401 || prodPlatform.status === 403,
        `Expected 401/403 on production platform hospitals, got ${prodPlatform.status}`
      );
    });

    // -----------------------------------------------------------------------
    // 3. WF1 — Patient Registration, Admin Approval & Cross-Hospital Isolation
    // -----------------------------------------------------------------------
    let newPatientId = '';
    await test('WF1: Patient registration creates Pending, blocks Receptionist approval, allows Hospital Admin approval', async () => {
      // Receptionist submits registration -> MUST be Pending
      const submitRes = await reqJson(baseUrl, '/api/demo/registrations', {
        method: 'POST',
        token: tokens['receptionist'],
        body: {
          name: 'Meera Nair',
          email: 'meera.nair@waitlessturn.test',
          phone: '9000000019',
          age: 31,
          gender: 'Female',
        },
      });
      assert.equal(submitRes.status, 201);
      assert.equal(submitRes.body.patient.approvalStatus, 'Pending');
      newPatientId = submitRes.body.patient.id;

      // Receptionist attempts to approve -> MUST be rejected (403)
      const recApprove = await reqJson(
        baseUrl,
        `/api/demo/registrations/${newPatientId}/decision`,
        {
          method: 'PATCH',
          token: tokens['receptionist'],
          body: { decision: 'Approved' },
        }
      );
      assert.equal(recApprove.status, 403);

      // Hospital Admin approves -> succeeds
      const adminApprove = await reqJson(
        baseUrl,
        `/api/demo/registrations/${newPatientId}/decision`,
        {
          method: 'PATCH',
          token: tokens['hospital-admin'],
          body: { decision: 'Approved' },
        }
      );
      assert.equal(adminApprove.status, 200);
      assert.equal(adminApprove.body.patient.approvalStatus, 'Approved');

      // Cross-hospital isolation: Approved patient at Sunrise CANNOT book at another hospital
      const crossHospital = await reqJson(baseUrl, '/api/demo/appointments', {
        method: 'POST',
        token: tokens['patient'],
        body: {
          hospitalId: DEMO_OTHER_HOSPITAL_ID,
          doctorId: 'demo-doc-ananya',
          timeSlot: '02:00 PM',
          reason: 'Cross-hospital attempt',
        },
      });
      assert.equal(crossHospital.status, 403);
      assert.equal(crossHospital.body.code, 'CROSS_HOSPITAL_ACCESS_DENIED');

      // Rejected & Suspended patients are strictly blocked from booking
      const rejectedAttempt = await reqJson(baseUrl, '/api/demo/appointments', {
        method: 'POST',
        token: tokens['patient-rejected'],
        body: { doctorId: 'demo-doc-ananya', timeSlot: '02:00 PM' },
      });
      assert.equal(rejectedAttempt.status, 403);

      const suspendedAttempt = await reqJson(baseUrl, '/api/demo/appointments', {
        method: 'POST',
        token: tokens['patient-suspended'],
        body: { doctorId: 'demo-doc-ananya', timeSlot: '02:00 PM' },
      });
      assert.equal(suspendedAttempt.status, 403);
    });

    // -----------------------------------------------------------------------
    // 4. WF2 — Appointment Booking & Duplicate / Unavailable Slot Blocking
    // -----------------------------------------------------------------------
    let bookedApptId = '';
    await test('WF2: Appointment booking works & blocks duplicate and unavailable slots', async () => {
      const slotsRes = await reqJson(baseUrl, '/api/demo/slots?doctorId=demo-doc-ananya', {
        token: tokens['patient'],
      });
      assert.equal(slotsRes.status, 200);
      assert.ok(slotsRes.body.slots.length > 0);

      // Unavailable slot blocked
      const unavail = await reqJson(baseUrl, '/api/demo/appointments', {
        method: 'POST',
        token: tokens['patient'],
        body: { doctorId: 'demo-doc-ananya', timeSlot: '01:00 PM', reason: 'Lunch slot test' },
      });
      assert.equal(unavail.status, 409);
      assert.equal(unavail.body.code, 'SLOT_UNAVAILABLE');

      // Valid open slot booked
      const book = await reqJson(baseUrl, '/api/demo/appointments', {
        method: 'POST',
        token: tokens['patient'],
        body: { doctorId: 'demo-doc-ananya', timeSlot: '11:30 AM', reason: 'Follow-up headache check' },
      });
      assert.equal(book.status, 201);
      assert.equal(book.body.appointment.paymentStatus, 'UNVERIFIED');
      bookedApptId = book.body.appointment.id;

      // Duplicate booking on same doctor + date + slot blocked
      const dup = await reqJson(baseUrl, '/api/demo/appointments', {
        method: 'POST',
        token: tokens['receptionist'],
        body: {
          patientId: newPatientId,
          doctorId: 'demo-doc-ananya',
          timeSlot: '11:30 AM',
          reason: 'Duplicate slot test',
        },
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.code, 'DUPLICATE_SLOT_BOOKING');
    });

    // -----------------------------------------------------------------------
    // 5. WF3 — Reception Payment Verification Required Before Check-In
    // -----------------------------------------------------------------------
    await test('WF3: Unverified payment blocks check-in; verified payment enables check-in & token generation', async () => {
      // Unverified check-in MUST fail (400 PAYMENT_UNVERIFIED)
      const unverifiedCheckIn = await reqJson(
        baseUrl,
        `/api/demo/appointments/${bookedApptId}/check-in`,
        {
          method: 'POST',
          token: tokens['receptionist'],
          body: {},
        }
      );
      assert.equal(unverifiedCheckIn.status, 400);
      assert.equal(unverifiedCheckIn.body.code, 'PAYMENT_UNVERIFIED');

      // Receptionist verifies demo payment
      const verifyPay = await reqJson(
        baseUrl,
        `/api/demo/appointments/${bookedApptId}/verify-payment`,
        {
          method: 'POST',
          token: tokens['receptionist'],
          body: { paymentMethodNote: 'Demo UPI Confirmed (No Real Charge)' },
        }
      );
      assert.equal(verifyPay.status, 200);
      assert.equal(verifyPay.body.appointment.paymentStatus, 'VERIFIED');

      // Now check-in succeeds and creates Token A006
      const checkIn = await reqJson(
        baseUrl,
        `/api/demo/appointments/${bookedApptId}/check-in`,
        {
          method: 'POST',
          token: tokens['receptionist'],
          body: {},
        }
      );
      assert.equal(checkIn.status, 200);
      assert.equal(checkIn.body.appointment.status, 'Checked In');
      assert.equal(checkIn.body.queueEntry.token, 'A006');
      assert.ok(checkIn.body.queueEntry.queuePosition >= 1);
      assert.ok(checkIn.body.queueEntry.estimatedWaitMinutes > 0);
    });

    // -----------------------------------------------------------------------
    // 6. WF4 — Live Waiting List Progression & Wait Time Recalculation
    // -----------------------------------------------------------------------
    await test('WF4: Doctor calls next patient, recalculates positions & completes consultation', async () => {
      // Before calling next, A005 is position 2 in Dr. Ananya's waiting list
      const before = await reqJson(baseUrl, '/api/demo/overview');
      const a005Before = before.body.liveQueue.find((q: any) => q.token === 'A005');
      assert.equal(a005Before.queuePosition, 2);

      // Call next -> A003 completes, A001 (Kiran Kumar) becomes In Consultation, A005 becomes #1
      const callRes = await reqJson(baseUrl, '/api/demo/queue/call-next', {
        method: 'POST',
        token: tokens['doctor'],
        body: {},
      });
      assert.equal(callRes.status, 200);
      assert.equal(callRes.body.calledEntry.token, 'A001');
      assert.equal(callRes.body.calledEntry.status, 'In Consultation');

      const a005After = callRes.body.queue.find((q: any) => q.token === 'A005');
      assert.equal(a005After.queuePosition, 1);
      assert.ok(a005After.estimatedWaitMinutes < a005Before.estimatedWaitMinutes);
    });

    // -----------------------------------------------------------------------
    // 7. WF5 & WF6 — Consultation, Prescription, Pharmacy Dispense & Guards
    // -----------------------------------------------------------------------
    let pharmacyOrderId = '';
    await test('WF5: Doctor records clinical notes, diagnosis & prescription visible to Pharmacy', async () => {
      const consultRes = await reqJson(baseUrl, '/api/demo/consultations', {
        method: 'POST',
        token: tokens['doctor'],
        body: {
          patientId: 'demo-pat-kiran',
          clinicalNotes: 'Mild seasonal viral fever; normal chest auscultation.',
          diagnosis: 'Seasonal Viral URI',
          prescriptionItems: [
            { inventoryItemId: 'demo-inv-para', dosage: '1 tab TID × 3d', quantity: 10 },
            { inventoryItemId: 'demo-inv-ceti', dosage: '1 tab HS × 5d', quantity: 5 },
          ],
        },
      });
      assert.equal(consultRes.status, 201);
      assert.ok(consultRes.body.prescription.rxNumber.startsWith('RX-'));
      assert.ok(consultRes.body.pharmacyOrder.orderCode.startsWith('PH-'));
      pharmacyOrderId = consultRes.body.pharmacyOrder.id;

      // Pharmacist sees the new prescription order immediately
      const pharmState = await reqJson(baseUrl, '/api/demo/state', {
        token: tokens['pharmacist'],
      });
      assert.equal(pharmState.status, 200);
      assert.ok(pharmState.body.pharmacyOrders.some((o: any) => o.id === pharmacyOrderId));
    });

    await test('WF6: Pharmacy dispenses order, reduces inventory & blocks duplicate dispense and negative stock', async () => {
      // Prepare order
      const prepRes = await reqJson(
        baseUrl,
        `/api/demo/pharmacy/orders/${pharmacyOrderId}/status`,
        {
          method: 'PATCH',
          token: tokens['pharmacist'],
          body: { status: 'Preparing' },
        }
      );
      assert.equal(prepRes.status, 200);

      // Dispense order
      const dispenseRes = await reqJson(
        baseUrl,
        `/api/demo/pharmacy/orders/${pharmacyOrderId}/status`,
        {
          method: 'PATCH',
          token: tokens['pharmacist'],
          body: { status: 'Dispensed' },
        }
      );
      assert.equal(dispenseRes.status, 200);
      const para = dispenseRes.body.inventory.find((i: any) => i.id === 'demo-inv-para');
      const ceti = dispenseRes.body.inventory.find((i: any) => i.id === 'demo-inv-ceti');
      assert.equal(para.stock, 90); // 100 - 10
      assert.equal(ceti.stock, 75); // 80 - 5

      // Duplicate dispense MUST be blocked (409)
      const dupDispense = await reqJson(
        baseUrl,
        `/api/demo/pharmacy/orders/${pharmacyOrderId}/status`,
        {
          method: 'PATCH',
          token: tokens['pharmacist'],
          body: { status: 'Dispensed' },
        }
      );
      assert.equal(dupDispense.status, 409);
      assert.equal(dupDispense.body.code, 'DUPLICATE_DISPENSE_BLOCKED');

      // Negative stock prevention: prescribe 99 Amoxicillin (only 40 in stock) -> dispense MUST fail (409)
      const overRx = await reqJson(baseUrl, '/api/demo/consultations', {
        method: 'POST',
        token: tokens['doctor'],
        body: {
          patientId: 'demo-pat-kiran',
          clinicalNotes: 'Over-stock guard test',
          diagnosis: 'Stock Guard Test',
          completeQueue: false,
          prescriptionItems: [{ inventoryItemId: 'demo-inv-amox', dosage: '1 tab', quantity: 99 }],
        },
      });
      assert.equal(overRx.status, 201);
      const overDispense = await reqJson(
        baseUrl,
        `/api/demo/pharmacy/orders/${overRx.body.pharmacyOrder.id}/status`,
        {
          method: 'PATCH',
          token: tokens['pharmacist'],
          body: { status: 'Dispensed' },
        }
      );
      assert.equal(overDispense.status, 409);
      assert.equal(overDispense.body.code, 'INSUFFICIENT_STOCK');
    });

    // -----------------------------------------------------------------------
    // 8. WF7 — Follow-Up Creation & Patient Acceptance Creates Appointment
    // -----------------------------------------------------------------------
    await test('WF7: Doctor follow-up request accepted by Patient creates appointment visible to Receptionist', async () => {
      const fuRes = await reqJson(baseUrl, '/api/demo/followups', {
        method: 'POST',
        token: tokens['doctor'],
        body: {
          patientId: 'demo-pat-kiran',
          recommendedSlot: '03:00 PM',
          reason: 'Post-viral recovery follow-up',
        },
      });
      assert.equal(fuRes.status, 201);
      const followUpId = fuRes.body.followUp.id;

      const acceptRes = await reqJson(baseUrl, `/api/demo/followups/${followUpId}/respond`, {
        method: 'PATCH',
        token: tokens['patient'],
        body: { action: 'accept' },
      });
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.body.followUp.status, 'Accepted');
      assert.ok(acceptRes.body.appointment?.id);

      // Verify Receptionist sees the newly created follow-up appointment
      const recState = await reqJson(baseUrl, '/api/demo/state', {
        token: tokens['receptionist'],
      });
      assert.ok(
        recState.body.appointments.some((a: any) => a.id === acceptRes.body.appointment.id)
      );
    });

    // -----------------------------------------------------------------------
    // 9. WF8 — Private Document Upload, Signed URL, Unauthorized Block & Audit
    // -----------------------------------------------------------------------
    await test('WF8: Private document signed URL works for authorized doctor & blocks unauthorized users with audit logs', async () => {
      const uploadRes = await reqJson(baseUrl, '/api/demo/documents', {
        method: 'POST',
        token: tokens['patient'],
        body: {
          title: 'Chest X-Ray Summary (Demo)',
          category: 'Diagnostic & Scan Reports',
          authorizedDoctorIds: ['demo-doc-ananya'],
        },
      });
      assert.equal(uploadRes.status, 201);
      const docId = uploadRes.body.document.id;

      // Authorized Doctor (Dr. Ananya Reddy) requests signed URL & downloads
      const signedRes = await reqJson(baseUrl, `/api/demo/documents/${docId}/signed-url`, {
        method: 'POST',
        token: tokens['doctor'],
        body: {},
      });
      assert.equal(signedRes.status, 200);
      assert.ok(signedRes.body.signedUrl.includes('/api/demo/documents/'));

      const downloadRes = await reqJson(baseUrl, signedRes.body.signedUrl);
      assert.equal(downloadRes.status, 200);
      assert.ok(downloadRes.rawText.includes('Chest X-Ray Summary'));

      // Unauthorized Doctor (Dr. Vikram Rao) MUST be blocked (403)
      const unauthDoc = await reqJson(baseUrl, `/api/demo/documents/${docId}/signed-url`, {
        method: 'POST',
        token: tokens['doctor-cardiology'],
        body: {},
      });
      assert.equal(unauthDoc.status, 403);
      assert.equal(unauthDoc.body.code, 'DOCUMENT_ACCESS_FORBIDDEN');

      // Pharmacist MUST be blocked (403)
      const unauthPharm = await reqJson(baseUrl, `/api/demo/documents/${docId}/signed-url`, {
        method: 'POST',
        token: tokens['pharmacist'],
        body: {},
      });
      assert.equal(unauthPharm.status, 403);

      // Tampered signed URL MUST be blocked (403)
      const badDownload = await reqJson(
        baseUrl,
        `/api/demo/documents/${docId}/download?token=wlt_doc.invalid.sig`
      );
      assert.equal(badDownload.status, 403);

      // Audit logs captured both allowed and denied document events
      const saState = await reqJson(baseUrl, '/api/demo/state', {
        token: tokens['super-admin'],
      });
      assert.ok(
        saState.body.auditLogs.some((l: any) => l.action === 'DEMO_PRIVATE_DOCUMENT_ACCESSED')
      );
      assert.ok(
        saState.body.auditLogs.some(
          (l: any) => l.action === 'DEMO_PRIVATE_DOCUMENT_ACCESS_DENIED' && l.outcome === 'DENIED'
        )
      );
    });

    // -----------------------------------------------------------------------
    // 10. WF9 — All 9 Workflows Tracked as Passed + Notifications Verified
    // -----------------------------------------------------------------------
    await test('WF9: Cross-portal notifications & all 9 workflow statuses computed as Passed', async () => {
      const ov = await reqJson(baseUrl, '/api/demo/overview');
      assert.equal(ov.status, 200);
      for (const wf of ov.body.workflows) {
        assert.equal(wf.status, 'Passed', `Expected WF${wf.number} (${wf.title}) to be Passed, got ${wf.status}`);
      }
      assert.ok(ov.body.metrics.notificationsGenerated >= 8);
    });

    // -----------------------------------------------------------------------
    // 11. Safe Repeatable Demo Environment Reset
    // -----------------------------------------------------------------------
    await test('Reset requires confirmation and cleanly restores initial state repeatedly', async () => {
      const missingConfirm = await reqJson(baseUrl, '/api/demo/reset', {
        method: 'POST',
        body: {},
      });
      assert.equal(missingConfirm.status, 400);

      // Reset #1
      const reset1 = await reqJson(baseUrl, '/api/demo/reset', {
        method: 'POST',
        token: tokens['hospital-admin'],
        body: { confirm: true },
      });
      assert.equal(reset1.status, 200);
      assert.equal(reset1.body.resetCount, 1);
      assert.equal(reset1.body.overview.metrics.registeredPatients, 5);
      assert.equal(reset1.body.overview.liveQueue.length, 5);

      // Verify Paracetamol stock is back to 100
      const adminAfter = await reqJson(baseUrl, '/api/demo/state', {
        token: tokens['hospital-admin'],
      });
      const para = adminAfter.body.pharmacyInventory.find((i: any) => i.id === 'demo-inv-para');
      assert.equal(para.stock, 100);

      // Reset #2 (repeatable)
      const reset2 = await reqJson(baseUrl, '/api/demo/reset', {
        method: 'POST',
        body: { confirm: true },
      });
      assert.equal(reset2.status, 200);
      assert.equal(reset2.body.resetCount, 2);
    });
  } finally {
    server.close();
  }

  console.log(`\nDemo Environment Integration Suite: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
