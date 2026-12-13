/**
 * Care operations: attendance, e-prescription signatures, document requests, invoices.
 *  A) pure logic (signature tamper-evidence, invoice math)
 *  B) database guarantees on embedded PostgreSQL (immutability, one open session, totals)
 *  C) HTTP: every new route denies unauthenticated callers
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { createApp } from '../server';
import { GSTIN_RE, canonicalRxPayload, computeInvoiceTotals, signRx, todayIST } from '../server/routes/careOperationsRoutes';
import { buildDiagnosticReportBundle, flagForResult } from '../server/services/fhirService';
import { ABHA_ADDRESS_RE, ABHA_NUMBER_RE } from '../server/routes/diagnosticsRoutes';
import { appointmentInstant, parseTimeSlot, planReminders, templateNameFor } from '../server/services/whatsappService';
import { toE164 } from '../server/routes/featuresRoutes';
import { validatePanoramaSize } from '../server/routes/tourRoutes';
import { formatInviteCode, hashInviteCode, normalizeCode, normalizeContact, randomCode } from '../server/routes/invitesRoutes';
import { lockedPortalForHost, roleAllowedOnLockedPortal } from '../src/utils/hostPortal';
import { buildInvoiceHtml, buildPrescriptionHtml, escapeHtml } from '../src/utils/printDocs';

let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); console.log(`  PASS ${name}`); }
  catch (e) { failed++; console.error(`  FAIL ${name}\n    ${(e as Error).message}`); }
}
const rejects = async (p: Promise<unknown>, re: RegExp) => {
  try { await p; } catch (e) { assert.match((e as Error).message, re); return; }
  assert.fail(`expected rejection matching ${re}`);
};

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = {
  rxCode: 'RX-AB12CD34', hospitalId: U(1), branchId: U(2), doctorId: U(3), patientId: U(4),
  signerLicense: 'LIC-9', signedAtIso: '2026-12-09T10:00:00.000Z', diagnosis: 'Fever', advice: 'Rest',
  items: [{ medicineName: 'Paracetamol', dosage: '500mg', frequency: 'TID', durationDays: 3, instructions: null }],
};

const PREREQ = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create schema if not exists auth;
  create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  grant usage on schema auth to authenticated, anon, service_role;
  grant usage on schema public to authenticated, anon, service_role;
  create schema if not exists storage;
  create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
  create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null, created_at timestamptz not null default now());
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
  grant select on storage.buckets to anon, authenticated, service_role;
  do $$ begin if not exists (select 1 from pg_publication where pubname='supabase_realtime') then create publication supabase_realtime; end if; end $$;
`;

async function main() {
  console.log('A) pure logic');
  await test('signature is stable and tamper-evident', () => {
    const sig = signRx(canonicalRxPayload(base));
    assert.equal(sig.length, 64);
    assert.equal(sig, signRx(canonicalRxPayload(base)));
    assert.notEqual(sig, signRx(canonicalRxPayload({ ...base, items: [{ ...base.items[0], dosage: '5000mg' }] })));
    assert.notEqual(sig, signRx(canonicalRxPayload({ ...base, patientId: U(99) })));
    assert.notEqual(sig, signRx(canonicalRxPayload({ ...base, signedAtIso: '2026-12-09T10:00:01.000Z' })));
  });
  await test('invoice totals: tax, discount, overflow guard', () => {
    const t = computeInvoiceTotals([{ quantity: 2, unitPriceCents: 50000 }, { quantity: 1, unitPriceCents: 25000 }], 18, 5000);
    assert.deepEqual(t, { subtotal: 125000, tax: 22500, discount: 5000, total: 142500 });
    assert.equal(computeInvoiceTotals([{ quantity: 1, unitPriceCents: 100 }], 0, 101), null);
  });

  await test('IST day boundary: 20:00 UTC is already the next day in India', () => {
    assert.equal(todayIST(new Date('2026-12-08T20:00:00Z')), '2026-12-09');
    assert.equal(todayIST(new Date('2026-12-08T10:00:00Z')), '2026-12-08');
  });
  await test('GSTIN format validation', () => {
    assert.ok(GSTIN_RE.test('36AABCU9603R1ZM'));
    assert.ok(!GSTIN_RE.test('36aabcu9603r1zm'));
    assert.ok(!GSTIN_RE.test('1234'));
  });
  await test('print documents escape all dynamic values and show hospital + GSTIN', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const seller = { legalName: 'Rainbow Care Pvt Ltd', displayName: 'Rainbow Hospital', address: 'Road 1, Hyderabad', phone: '1', email: 'a@b.c', gstin: '36AABCU9603R1ZM', footer: evil };
    const inv = buildInvoiceHtml({ invoice_number: 'INV-1', status: 'UNPAID', currency: 'INR', subtotal_cents: 1000, tax_cents: 0, discount_cents: 0, total_cents: 1000, payment_method: null, paid_at: null, created_at: '2026-12-09T05:00:00Z', items: [{ description: evil, quantity: 1, unit_price_cents: 1000, line_total_cents: 1000 }], seller_snapshot: seller }, evil, null);
    assert.ok(inv.includes('Rainbow Hospital') && inv.includes('36AABCU9603R1ZM'));
    assert.ok(!inv.includes('<img'), 'unescaped markup in invoice');
    const rx = buildPrescriptionHtml({ rx_code: 'RX-1', status: 'ISSUED', diagnosis: evil, advice: null, signer_name: evil, signer_license: 'L1', signed_at: '2026-12-09T05:00:00Z', signature_hash: 'a'.repeat(64), items: [{ medicine_name: evil, dosage: '1', frequency: '2', duration_days: 3, instructions: null }], seller }, evil, null);
    assert.ok(!rx.includes('<img') && rx.includes('Rainbow Hospital'));
    assert.equal(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
  });

  await test('panorama size rules: equirectangular 2:1 only, sane limits', () => {
    assert.equal(validatePanoramaSize(6000, 3000), null);
    assert.equal(validatePanoramaSize(8192, 4096), null);
    assert.match(validatePanoramaSize(4000, 3000) ?? '', /2:1/);
    assert.match(validatePanoramaSize(1000, 500) ?? '', /too small/);
    assert.match(validatePanoramaSize(20000, 10000) ?? '', /too large/);
    assert.match(validatePanoramaSize(6000.5, 3000) ?? '', /invalid/);
  });

  await test('subdomain portals: patient.* and doctor.* lock the app to one role', () => {
    assert.equal(lockedPortalForHost('patient.example.com', ''), 'patient');
    assert.equal(lockedPortalForHost('doctor.example.com', ''), 'doctor');
    assert.equal(lockedPortalForHost('app.example.com', ''), null);
    assert.equal(lockedPortalForHost('app.example.com', 'doctor'), 'doctor');
    assert.ok(roleAllowedOnLockedPortal('patient', 'patient'));
    assert.ok(!roleAllowedOnLockedPortal('admin', 'patient'));
    assert.ok(roleAllowedOnLockedPortal('admin', null));
  });

  await test('result flags: low, high, normal, and non-numeric', () => {
    assert.equal(flagForResult(9, 12, 16), 'LOW');
    assert.equal(flagForResult('18', 12, 16), 'HIGH');
    assert.equal(flagForResult(14, 12, 16), 'NORMAL');
    assert.equal(flagForResult('Positive', 12, 16), null);
    assert.equal(flagForResult(14, null, null), null);
  });
  await test('ABHA number and address formats', () => {
    assert.ok(ABHA_NUMBER_RE.test('12-3456-7890-1234') && !ABHA_NUMBER_RE.test('123456789012'));
    assert.ok(ABHA_ADDRESS_RE.test('sathvika@abdm') && ABHA_ADDRESS_RE.test('test.user@sbx') && !ABHA_ADDRESS_RE.test('x@gmail.com'));
  });
  await test('FHIR bundle: document with composition, patient, report and one observation per result', () => {
    const b = buildDiagnosticReportBundle({
      reportId: 'r1', reportCode: 'DR-1', testName: 'CBC', category: 'PATHOLOGY', issuedAt: '2026-12-09T05:00:00Z', conclusion: 'ok',
      results: [{ parameter: 'Hemoglobin', value: 9, unit: 'g/dL', refLow: 12, refHigh: 16, flag: 'LOW' }, { parameter: 'Smear', value: 'Normal' }],
      patient: { id: 'p1', name: 'A B', gender: 'Female', abhaNumber: '12-3456-7890-1234' },
      practitioner: { name: 'Dr X', license: 'L1' }, organization: { id: 'h1', name: 'Rainbow' },
    }) as { resourceType: string; type: string; entry: Array<{ resource: { resourceType: string; valueQuantity?: unknown; valueString?: string; identifier?: unknown } }> };
    assert.equal(b.resourceType, 'Bundle');
    assert.equal(b.type, 'document');
    const kinds = b.entry.map((e) => e.resource.resourceType);
    assert.equal(kinds[0], 'Composition');
    for (const k of ['Patient', 'Practitioner', 'Organization', 'DiagnosticReport']) assert.ok(kinds.includes(k), k);
    assert.equal(kinds.filter((k) => k === 'Observation').length, 2);
    const obs = b.entry.filter((e) => e.resource.resourceType === 'Observation');
    assert.ok(obs[0].resource.valueQuantity && obs[1].resource.valueString === 'Normal');
    assert.ok(JSON.stringify(b).includes('12-3456-7890-1234'));
  });

  console.log('B) database guarantees');
  const pg = new PGlite({ extensions: { pgcrypto } });
  await pg.waitReady;
  await pg.exec(PREREQ);
  const dir = path.resolve('supabase/migrations');
  for (const f of (await fs.readdir(dir)).filter((x) => /^\d{3}_.*\.sql$/.test(x)).sort()) {
    await pg.exec(await fs.readFile(path.join(dir, f), 'utf8'));
  }
  // Detach foreign keys to parent tables so we can test the guards in isolation.
  const fks = await pg.query<{ t: string; c: string }>(
    `select conrelid::regclass::text t, conname c from pg_constraint where contype='f' and conrelid::regclass::text in
     ('doctor_attendance_logs','e_prescriptions','patient_document_requests','invoices','hospital_billing_profiles','diagnostic_reports','patient_abha_links','staff_invitations','hospital_join_settings','checkin_verifications','hospital_gallery_images','hospital_features','whatsapp_consents','reminder_queue','indoor_tour_assets','indoor_tour_scenes','indoor_tour_hotspots','indoor_floors','indoor_navigation_nodes') and confrelid::regclass::text not in ('e_prescriptions','invoices','diagnostic_reports','indoor_tour_assets','indoor_tour_scenes')`
  );
  for (const r of fks.rows) await pg.exec(`alter table ${r.t} drop constraint ${r.c}`);

  const [H, B, D, P] = [U(1), U(2), U(3), U(4)];
  await test('attendance: one open session per doctor, closed rows immutable', async () => {
    await pg.exec(`insert into doctor_attendance_logs (hospital_id, branch_id, doctor_id) values ('${H}','${B}','${D}')`);
    await rejects(pg.exec(`insert into doctor_attendance_logs (hospital_id, branch_id, doctor_id) values ('${H}','${B}','${D}')`), /uq_attendance_one_open_session|duplicate/);
    await pg.exec(`update doctor_attendance_logs set clock_out_at = now() + interval '1 hour' where doctor_id='${D}' and clock_out_at is null`);
    await rejects(pg.exec(`update doctor_attendance_logs set note='x' where doctor_id='${D}'`), /immutable/);
    await rejects(pg.exec(`insert into doctor_attendance_logs (hospital_id, branch_id, doctor_id, clock_in_at, clock_out_at) values ('${H}','${B}','${U(5)}', now(), now() - interval '1 hour')`), /ck_attendance_out_after_in|check/);
    await pg.exec(`insert into doctor_attendance_logs (hospital_id, branch_id, doctor_id) values ('${H}','${B}','${D}')`);
  });

  await test('prescriptions: issued rows can only be voided; items immutable', async () => {
    const r = await pg.query<{ id: string }>(
      `insert into e_prescriptions (hospital_id, branch_id, doctor_id, patient_id, rx_code, signed_by_uid, signer_name, signer_license, signature_hash)
       values ('${H}','${B}','${D}','${P}','RX-T1','uid','Dr T','L1','${'a'.repeat(64)}') returning id`
    );
    const id = r.rows[0].id;
    await pg.exec(`insert into e_prescription_items (prescription_id, position, medicine_name, dosage, frequency, duration_days) values ('${id}',1,'Para','500mg','TID',3)`);
    await rejects(pg.exec(`update e_prescriptions set diagnosis='changed', status='VOID', void_reason='r' where id='${id}'`), /only be voided/);
    await rejects(pg.exec(`update e_prescriptions set advice='x' where id='${id}'`), /only be voided/);
    await rejects(pg.exec(`update e_prescription_items set dosage='9000mg' where prescription_id='${id}'`), /immutable/);
    await rejects(pg.exec(`delete from e_prescription_items where prescription_id='${id}'`), /immutable/);
    await rejects(pg.exec(`update e_prescriptions set status='VOID' where id='${id}'`), /void reason/);
    await pg.exec(`update e_prescriptions set status='VOID', void_reason='wrong patient', voided_at=now() where id='${id}'`);
    await rejects(pg.exec(`update e_prescriptions set void_reason='again' where id='${id}'`), /immutable/);
  });

  await test('document requests: open -> resolved, then frozen; identity immutable', async () => {
    const r = await pg.query<{ id: string }>(
      `insert into patient_document_requests (hospital_id, branch_id, patient_id, document_label, requested_by_uid, requested_by_role)
       values ('${H}','${B}','${P}','Previous X-ray','u','receptionist') returning id`
    );
    const id = r.rows[0].id;
    await rejects(pg.exec(`update patient_document_requests set document_label='other' where id='${id}'`), /identity/);
    await pg.exec(`update patient_document_requests set status='SUBMITTED', resolved_at=now() where id='${id}'`);
    await rejects(pg.exec(`update patient_document_requests set status='WAIVED' where id='${id}'`), /immutable/);
  });

  await test('invoices: totals enforced, paid needs method, paid/void frozen, items immutable', async () => {
    await rejects(pg.exec(`insert into invoices (hospital_id, branch_id, patient_id, invoice_number, subtotal_cents, tax_cents, discount_cents, total_cents, issued_by_uid, issued_by_role)
      values ('${H}','${B}','${P}','INV-BAD',1000,0,0,999,'u','receptionist')`), /ck_invoice_total|check/);
    const r = await pg.query<{ id: string }>(
      `insert into invoices (hospital_id, branch_id, patient_id, invoice_number, subtotal_cents, tax_cents, discount_cents, total_cents, issued_by_uid, issued_by_role)
       values ('${H}','${B}','${P}','INV-1',1000,180,100,1080,'u','receptionist') returning id`
    );
    const id = r.rows[0].id;
    await pg.exec(`insert into invoice_line_items (invoice_id, position, description, quantity, unit_price_cents, line_total_cents) values ('${id}',1,'Consult',1,1000,1000)`);
    await rejects(pg.exec(`insert into invoice_line_items (invoice_id, position, description, quantity, unit_price_cents, line_total_cents) values ('${id}',2,'Bad',2,1000,1)`), /check/);
    await rejects(pg.exec(`update invoices set status='PAID' where id='${id}'`), /ck_invoice_paid|check/);
    await rejects(pg.exec(`update invoices set total_cents=1, status='PAID', paid_at=now(), payment_method='CASH' where id='${id}'`), /check|immutable/);
    await rejects(pg.exec(`delete from invoice_line_items where invoice_id='${id}'`), /immutable/);
    await pg.exec(`update invoices set status='PAID', paid_at=now(), payment_method='UPI' where id='${id}'`);
    await rejects(pg.exec(`update invoices set status='VOID', void_reason='x' where id='${id}'`), /immutable/);
  });

  await test('billing profile: GSTIN checked by the database; invoices carry a seller snapshot', async () => {
    await pg.exec(`insert into hospital_billing_profiles (hospital_id, gstin) values ('${H}', '36AABCU9603R1ZM')`);
    await rejects(pg.exec(`insert into hospital_billing_profiles (hospital_id, gstin) values ('${U(9)}', 'BADGSTIN')`), /check/);
    await pg.exec(`insert into invoices (hospital_id, branch_id, patient_id, invoice_number, subtotal_cents, total_cents, issued_by_uid, issued_by_role, seller_snapshot)
      values ('${H}','${B}','${P}','INV-SNAP',100,100,'u','receptionist','{"gstin":"36AABCU9603R1ZM"}')`);
    const r = await pg.query<{ g: string }>(`select seller_snapshot->>'gstin' g from invoices where invoice_number='INV-SNAP'`);
    assert.equal(r.rows[0].g, '36AABCU9603R1ZM');
  });

  await test('diagnostic reports: final is immutable (retract only), never deleted; ABHA formats enforced', async () => {
    const ins = (code: string) => pg.exec(`insert into diagnostic_reports (hospital_id, branch_id, patient_id, report_code, test_name, results, issued_by_uid, issued_by_name, issued_by_role)
      values ('${H}','${B}','${P}','${code}','CBC','[{"parameter":"Hb","value":9}]','u','Dr X','doctor')`);
    await ins('DR-A');
    await rejects(pg.exec(`update diagnostic_reports set conclusion='changed' where report_code='DR-A'`), /retract|final/i);
    await rejects(pg.exec(`update diagnostic_reports set results='[]' , status='RETRACTED', retract_reason='x' where report_code='DR-A'`), /retract|final/i);
    await rejects(pg.exec(`update diagnostic_reports set status='RETRACTED' where report_code='DR-A'`), /check|retract/i);
    await pg.exec(`update diagnostic_reports set status='RETRACTED', retract_reason='wrong patient' where report_code='DR-A'`);
    await rejects(pg.exec(`update diagnostic_reports set retract_reason='again' where report_code='DR-A'`), /frozen/i);
    await rejects(pg.exec(`delete from diagnostic_reports where report_code='DR-A'`), /cannot be deleted/i);
    await rejects(ins('DR-A'), /unique|duplicate/i);
    await rejects(pg.exec(`insert into patient_abha_links (patient_id, abha_number) values ('${P}','123')`), /check/i);
    await pg.exec(`insert into patient_abha_links (patient_id, abha_number, abha_address) values ('${P}','12-3456-7890-1234','a.b@abdm')`);
    await rejects(pg.exec(`update patient_abha_links set verified=true where patient_id='${P}'`), /check/i);
  });


  await test('invite codes: random, separator-insensitive, hashed; contact normalisation', async () => {
    const c = randomCode(16);
    assert.equal(c.length, 16);
    assert.notEqual(c, randomCode(16));
    assert.equal(hashInviteCode(formatInviteCode(c)), hashInviteCode(c.toLowerCase()));
    assert.equal(hashInviteCode(c).length, 64);
    assert.equal(normalizeCode('ab-cd 12'), 'ABCD12');
    assert.equal(normalizeContact('  Asha@Example.com '), 'asha@example.com');
    assert.equal(normalizeContact('+91 98765 43210'), '9876543210');
  });

  await test('staff invitations: single-use, closed rows frozen, never deleted; check-in append-only', async () => {
    const hash = (n: string) => n.padEnd(64, '0');
    const ins = (n: string, role = 'receptionist', branch = `'${B}'`) =>
      pg.exec(`insert into staff_invitations (hospital_id, branch_id, role, invitee_name, token_hash, expires_at, invited_by_uid)
        values ('${H}', ${branch}, '${role}', 'Asha', '${hash(n)}', now() + interval '7 days', 'u')`);
    await ins('a');
    await rejects(ins('a'), /unique|duplicate/i);
    await rejects(ins('b', 'receptionist', 'null'), /ck_invite_branch_role|check/i);
    await rejects(ins('c', 'patient'), /check/i);
    await ins('d', 'hospital_admin', 'null');
    await rejects(pg.exec(`update staff_invitations set status='ACCEPTED' where token_hash='${hash('a')}'`), /check|ck_invite_accept/i);
    await rejects(pg.exec(`update staff_invitations set role='doctor', status='REVOKED' where token_hash='${hash('a')}'`), /immutable/i);
    await pg.exec(`update staff_invitations set status='ACCEPTED', accepted_by_uid='x', accepted_at=now() where token_hash='${hash('a')}'`);
    await rejects(pg.exec(`update staff_invitations set status='REVOKED' where token_hash='${hash('a')}'`), /closed/i);
    await rejects(pg.exec(`delete from staff_invitations where token_hash='${hash('a')}'`), /never deleted/i);

    await pg.exec(`insert into hospital_join_settings (hospital_id, join_code) values ('${H}','ABCD2345')`);
    await rejects(pg.exec(`update hospital_join_settings set join_code='abc' where hospital_id='${H}'`), /check/i);

    const v = (id: string, idOk: boolean, dOk: boolean, dec: string) =>
      pg.exec(`insert into checkin_verifications (hospital_id, branch_id, appointment_id, patient_id, verified_by_uid, id_verified, details_verified, decision)
        values ('${H}','${B}','${U(9)}','${P}','u',${idOk},${dOk},'${dec}')`);
    await rejects(v('x', true, false, 'APPROVED'), /ck_checkin_approved|check/i);
    await rejects(v('x', false, true, 'APPROVED'), /ck_checkin_approved|check/i);
    await v('x', true, true, 'APPROVED');
    await v('x', false, false, 'REJECTED');
    await rejects(pg.exec(`update checkin_verifications set decision='REJECTED'`), /append-only/i);
    await rejects(pg.exec(`delete from checkin_verifications`), /append-only/i);
  });


  await test('whatsapp: slot parsing, IST instants, reminder planning, E.164, template names', async () => {
    assert.deepEqual(parseTimeSlot('11:00'), { h: 11, m: 0 });
    assert.deepEqual(parseTimeSlot('02:15 PM'), { h: 14, m: 15 });
    assert.deepEqual(parseTimeSlot('12:05 AM'), { h: 0, m: 5 });
    assert.equal(parseTimeSlot('25:00'), null);
    assert.equal(parseTimeSlot('soon'), null);
    // 11:00 IST == 05:30 UTC
    assert.equal(appointmentInstant('2026-12-12', '11:00')!.toISOString(), '2026-12-12T05:30:00.000Z');
    const start = appointmentInstant('2026-12-12', '11:00')!;
    const early = planReminders(start, new Date('2026-12-10T00:00:00Z'));
    assert.deepEqual(early.map((p) => p.kind), ['APPT_24H', 'APPT_2H']);
    assert.equal(early[0].sendAfter.toISOString(), '2026-12-11T05:30:00.000Z');
    const lastMinute = planReminders(start, new Date('2026-12-12T01:00:00Z'));
    assert.deepEqual(lastMinute.map((p) => p.kind), ['APPT_2H']);
    assert.equal(planReminders(start, new Date('2026-12-12T05:00:00Z')).length, 0);
    assert.equal(toE164('98765 43210'), '+919876543210');
    assert.equal(toE164('+91 98765-43210'), '+919876543210');
    assert.equal(toE164('919876543210'), '+919876543210');
    assert.equal(toE164('12345'), null);
    assert.equal(templateNameFor('te'), 'appointment_reminder_te');
  });

  await test('virtual tour: 2:1 assets only, scene refs checked, hotspots limited, drafts default', async () => {
    const F = U(60), N = U(61), OTHER_B = U(62);
    await pg.exec(`insert into indoor_floors (id, hospital_id, branch_id, floor_number, floor_name, created_by_uid) values ('${F}','${H}','${B}',0,'Ground','u')`);
    await pg.exec(`insert into indoor_navigation_nodes (id, hospital_id, branch_id, floor_id, x, y, location_name, location_type) values ('${N}','${H}','${B}','${F}',1,1,'Pharmacy','PHARMACY')`);
    const asset = (id: string, w: number, h: number, mime = 'image/jpeg') => pg.exec(`insert into indoor_tour_assets (id, hospital_id, storage_path, content_type, width_px, height_px, uploaded_by_uid)
      values ('${id}','${H}','${H}/virtual-tour/${B}/${id}.jpg','${mime}',${w},${h},'u')`);
    await rejects(asset(U(70), 4000, 3000), /ck_tour_asset_equirect|check/i);
    await rejects(asset(U(70), 1000, 500), /check/i);
    await rejects(asset(U(70), 6000, 3000, 'image/png'), /check/i);
    for (let i = 0; i < 14; i++) await asset(U(71 + i), 6000, 3000);
    const scene = (id: string, asset_id: string, extra = '', floor = F, node = 'null') => pg.exec(`insert into indoor_tour_scenes (id, hospital_id, branch_id, floor_id, node_id, asset_id, title, created_by_uid)
      values ('${id}','${H}','${B}','${floor}',${node},'${asset_id}','Reception','u')`);
    await rejects(scene(U(90), U(71), '', U(99)), /Floor does not belong/);
    await rejects(scene(U(90), U(71), '', F, `'${U(98)}'`), /Destination does not belong/);
    await scene(U(90), U(71), '', F, `'${N}'`);
    await scene(U(91), U(72));
    const pub = await pg.query<{ published: boolean }>(`select published from indoor_tour_scenes where id='${U(90)}'`);
    assert.equal(pub.rows[0].published, false);
    await rejects(pg.exec(`update indoor_tour_scenes set branch_id='${OTHER_B}' where id='${U(90)}'`), /Floor does not belong/);
    const hs = (to: string, yaw = 10) => pg.exec(`insert into indoor_tour_hotspots (hospital_id, from_scene_id, to_scene_id, yaw) values ('${H}','${U(90)}','${to}',${yaw})`);
    await rejects(hs(U(90)), /ck_hotspot_not_self|check/i);
    await rejects(hs(U(91), 400), /check/i);
    await rejects(pg.exec(`insert into indoor_tour_hotspots (hospital_id, from_scene_id, to_scene_id, yaw) values ('${U(8)}','${U(90)}','${U(91)}',1)`), /foreign key|violates/i);
    for (let i = 0; i < 12; i++) await hs(U(91), i);
    await rejects(hs(U(91), 50), /at most 12/i);
    await pg.exec(`delete from indoor_tour_scenes where id='${U(91)}'`);
    const left = await pg.query<{ n: number }>(`select count(*)::int n from indoor_tour_hotspots where from_scene_id='${U(90)}'`);
    assert.equal(left.rows[0].n, 0, 'hotspots pointing at a deleted scene are removed with it');
  });

  await test('gallery limit, features default off, whatsapp consent + reminder queue rules', async () => {
    const img = (n: number) => pg.exec(`insert into hospital_gallery_images (hospital_id, storage_path, uploaded_by_uid) values ('${H}','${H}/gallery/${n}.png','u')`);
    for (let i = 0; i < 8; i++) await img(i);
    await rejects(img(9), /at most 8/i);
    await rejects(pg.exec(`insert into hospital_gallery_images (hospital_id, storage_path, uploaded_by_uid) values ('${U(8)}','${H}/gallery/0.png','u')`), /unique|duplicate|at most/i);
    await pg.exec(`insert into hospital_features (hospital_id) values ('${H}')`);
    const f = await pg.query<{ a: boolean; w: boolean }>(`select analytics_addon a, whatsapp_reminders w from hospital_features where hospital_id='${H}'`);
    assert.deepEqual(f.rows[0], { a: false, w: false });
    await rejects(pg.exec(`insert into whatsapp_consents (patient_id, phone_e164, consented, consented_at) values ('${P}','98765',true,now())`), /check/i);
    await rejects(pg.exec(`insert into whatsapp_consents (patient_id, phone_e164, consented) values ('${P}','+919876543210',true)`), /ck_wa_consent_time|check/i);
    await rejects(pg.exec(`insert into whatsapp_consents (patient_id, phone_e164, consented, language, consented_at) values ('${P}','+919876543210',true,'fr',now())`), /check/i);
    await pg.exec(`insert into whatsapp_consents (patient_id, phone_e164, consented, language, consented_at) values ('${P}','+919876543210',true,'te',now())`);
    const q = (kind: string, status = 'PENDING', sent = 'null') => pg.exec(`insert into reminder_queue (hospital_id, branch_id, patient_id, appointment_id, kind, send_after, status, sent_at)
      values ('${H}','${B}','${P}','${U(9)}','${kind}', now(), '${status}', ${sent})`);
    await q('APPT_24H');
    await rejects(q('APPT_24H'), /unique|duplicate/i);
    await rejects(q('APPT_2H', 'SENT'), /ck_reminder_sent|check/i);
    await q('APPT_2H', 'SENT', 'now()');
    await rejects(q('APPT_3H'), /check/i);
  });

  await test('anon has no access; authenticated is read-only', async () => {
    for (const t of ['doctor_attendance_logs', 'e_prescriptions', 'e_prescription_items', 'patient_document_requests', 'invoices', 'invoice_line_items', 'hospital_billing_profiles', 'diagnostic_reports', 'patient_abha_links', 'staff_invitations', 'hospital_join_settings', 'hospital_gallery_images', 'hospital_features', 'whatsapp_consents', 'reminder_queue', 'indoor_tour_assets', 'indoor_tour_scenes', 'indoor_tour_hotspots']) {
      const r = await pg.query<{ a: boolean; ai: boolean; ad: boolean; sd: boolean }>(
        `select has_table_privilege('anon','public.${t}','select') a,
                has_table_privilege('authenticated','public.${t}','insert') ai,
                has_table_privilege('authenticated','public.${t}','delete') ad,
                has_table_privilege('service_role','public.${t}','delete') sd from (select 1) x`
      );
      // the gallery is the one table where the server may delete (owner removes an image)
      assert.deepEqual(r.rows[0], { a: false, ai: false, ad: false, sd: t === 'hospital_gallery_images' || t.startsWith('indoor_tour_') }, t);
      const rls = await pg.query<{ r: boolean }>(`select relrowsecurity r from pg_class where oid='public.${t}'::regclass`);
      assert.equal(rls.rows[0].r, true, `${t} RLS`);
    }
  });
  await pg.close();

  console.log('C) HTTP authentication gate');
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const call = (method: string, url: string, body?: unknown) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { 'content-type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  const b = `/api/hospitals/${U(1)}/branches/${U(2)}`;
  await test('all new routes reject unauthenticated requests', async () => {
    const routes: Array<[string, string]> = [
      ['POST', `${b}/attendance/clock-in`], ['POST', `${b}/attendance/clock-out`], ['GET', `${b}/attendance/me`],
      ['GET', `${b}/attendance/report`], ['POST', `${b}/prescriptions`], ['GET', `${b}/prescriptions`],
      ['GET', `${b}/prescriptions/${U(7)}/verify`], ['POST', `${b}/prescriptions/${U(7)}/void`],
      ['POST', `${b}/document-requests`], ['GET', `${b}/document-requests`],
      ['POST', `${b}/document-requests/${U(7)}/resolve`], ['POST', `${b}/document-requests/${U(7)}/remind`],
      ['GET', `${b}/billing-profile`], ['GET', `${b}/diagnostic-reports`], ['POST', `${b}/diagnostic-reports`], ['GET', `${b}/diagnostic-reports/${U(1)}/fhir`], ['GET', '/api/patients/me/diagnostic-reports'], ['PUT', '/api/patients/me/abha'], ['GET', '/api/patients/me/abha'], ['PUT', `${b}/billing-profile`], ['POST', `${b}/invoices`], ['GET', `${b}/invoices`], ['POST', `${b}/invoices/${U(7)}/pay`],
      ['POST', `${b}/invoices/${U(7)}/void`], ['GET', `${b}/billing/summary`],
      ['GET', '/api/patients/me/prescriptions'], ['GET', '/api/patients/me/document-requests'],
      ['POST', `/api/patients/me/document-requests/${U(7)}/submit`], ['GET', '/api/patients/me/invoices'],
      ['POST', `/api/hospitals/${U(1)}/invitations`], ['GET', `/api/hospitals/${U(1)}/invitations`], ['POST', `/api/hospitals/${U(1)}/invitations/${U(7)}/revoke`],
      ['POST', '/api/invitations/accept'], ['GET', `/api/hospitals/${U(1)}/join-settings`], ['PUT', `/api/hospitals/${U(1)}/join-settings`],
      ['POST', '/api/patients/hospital-lookup'],
      ['POST', `/api/hospitals/${U(1)}/gallery`], ['GET', `/api/hospitals/${U(1)}/gallery`], ['DELETE', `/api/hospitals/${U(1)}/gallery/${U(7)}`],
      ['GET', `/api/patients/hospital-gallery/${U(1)}`], ['GET', `/api/hospitals/${U(1)}/features`], ['PUT', `/api/platform/hospitals/${U(1)}/features`],
      ['GET', '/api/patients/me/whatsapp'], ['PUT', '/api/patients/me/whatsapp'], ['GET', `${b}/reminders`],
      ['GET', `${b}/tour`], ['GET', `${b}/tour/admin`], ['POST', `${b}/tour/upload-target`], ['POST', `${b}/tour/scenes`], ['PATCH', `${b}/tour/scenes/${U(7)}`],
      ['DELETE', `${b}/tour/scenes/${U(7)}`], ['POST', `${b}/tour/scenes/${U(7)}/replace-image`], ['POST', `${b}/tour/hotspots`], ['DELETE', `${b}/tour/hotspots/${U(7)}`],
      ['GET', `${b}/tour/scenes/${U(7)}/image`], ['GET', `${b}/tour/admin/scenes/${U(7)}/image`],
      ['GET', '/api/internal/reminders/process'], ['POST', '/api/internal/reminders/process'], ['GET', `/api/hospitals/${U(1)}/analytics/export`], ['GET', `${b}/appointments/${U(7)}/checkin-verification`], ['POST', `${b}/appointments/${U(7)}/checkin-verification`],
    ];
    for (const [m, u] of routes) {
      const s = await call(m, u, m === 'POST' || m === 'PUT' ? {} : undefined);
      assert.ok(s === 401 || s === 403, `${m} ${u} returned ${s}`);
    }
  });
  server.close();

  if (failed) { console.error(`\ncare-operations: ${failed} failed`); process.exit(1); }
  console.log('\ncare-operations: all passed');
  process.exit(0);
}
main();
