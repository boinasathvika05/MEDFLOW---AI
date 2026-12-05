-- =============================================================================
-- MediFlow AI — Full End-to-End Connected Demo Workflow Seed Script
-- File: supabase/scripts/seed_demo_workflow.sql
--
-- PURPOSE:
--   Seeds a complete, referentially connected multi-hospital, multi-branch
--   demo dataset covering ALL 6 portals and ALL operational workflows across
--   Migrations 001–007:
--     1. Platform Super Admin & Hospital Onboarding Pipeline
--        (hospitals, hospital_applications, hospital_documents,
--         hospital_approval_history, hospital_admin_invitations,
--         hospital_subscriptions)
--     2. Multi-Hospital & Multi-Branch Memberships
--        (user_profiles, hospital_branches, hospital_memberships,
--         user_branch_memberships, hospital_promotions)
--     3. Clinical Operations, Appointments, Visits & Live Queue
--        (departments, doctors, staff, patients, patient_hospital_registrations,
--         appointments, visits, queue_sessions, queue_entries, queue_events,
--         notifications)
--     4. Smart Pharmacy Fulfillment, Inventory Ledger, Billing & Payments
--        (pharmacy_stores, pharmacy_inventory_items, pharmacy_inventory_logs,
--         pharmacy_orders, pharmacy_order_items, pharmacy_bills,
--         pharmacy_payments)
--     5. Patient-Controlled Medical Records & Consent Workflow
--        (patient_medical_documents, document_access_requests,
--         document_access_approvals, document_auth_codes,
--         document_access_sessions, document_access_audit_events)
--     6. Indoor Hospital Navigation Graph & BLE Beacons
--        (indoor_floors, indoor_navigation_nodes, indoor_navigation_edges,
--         indoor_positioning_beacons)
--     7. Security & Append-Only Audit Trails
--        (user_login_history, audit_logs)
--
-- SAFETY:
--   - Strictly idempotent (safe to re-run via ON CONFLICT DO NOTHING).
--   - NEVER deletes or modifies existing records.
--   - Respects single Platform Super Admin index (reuses existing Super Admin
--     profile if already present).
--   - 100% compliant with all composite FKs, CHECK constraints, and RLS rules
--     in Migrations 001–007.
-- =============================================================================

begin;

do $$
declare
  -- Resolve existing Platform Super Admin UID if present, otherwise seed one cleanly
  v_super_uid text;

  -- Demo Staff & Patient Firebase UIDs
  v_admin_vv_uid       constant text := 'demo-uid-admin-verdant-main';
  v_admin_vv_west_uid  constant text := 'demo-uid-admin-verdant-west';
  v_admin_cc_uid       constant text := 'demo-uid-admin-cedar-main';
  v_rec_vv_main_uid    constant text := 'demo-uid-rec-verdant-main';
  v_doc_elena_uid      constant text := 'demo-uid-doc-elena-vance';
  v_doc_marcus_uid     constant text := 'demo-uid-doc-marcus-chen';
  v_doc_priya_uid      constant text := 'demo-uid-doc-priya-nair';
  v_doc_keller_uid     constant text := 'demo-uid-doc-hannah-keller';
  v_doc_pending_uid    constant text := 'demo-uid-doc-pending-review';
  v_pharm_maya_uid     constant text := 'demo-uid-pharm-maya-lin';
  v_pharm_david_uid    constant text := 'demo-uid-pharm-david-brooks';
  v_pharm_cc_uid       constant text := 'demo-uid-pharm-cedar-main';
  v_applicant_uid      constant text := 'demo-uid-applicant-summit';

  v_pat_aarav_uid      constant text := 'demo-uid-pat-aarav-sharma';
  v_pat_sophia_uid     constant text := 'demo-uid-pat-sophia-alvarez';
  v_pat_liam_uid       constant text := 'demo-uid-pat-liam-oconnor';
  v_pat_meera_uid      constant text := 'demo-uid-pat-meera-patel';
  v_pat_noah_uid       constant text := 'demo-uid-pat-noah-brooks';

  -- Deterministic UUIDs: Hospitals & Branches
  v_hosp_vv            constant uuid := '10000000-0000-4000-8000-000000000001';
  v_hosp_cc            constant uuid := '10000000-0000-4000-8000-000000000002';
  v_br_vv_main         constant uuid := '10000000-0000-4000-8000-000000000011';
  v_br_vv_west         constant uuid := '10000000-0000-4000-8000-000000000012';
  v_br_cc_main         constant uuid := '10000000-0000-4000-8000-000000000021';

  -- Onboarding Pipeline
  v_app_vv_approved    constant uuid := '10000000-0000-4000-8000-000000000051';
  v_app_summit_pending constant uuid := '10000000-0000-4000-8000-000000000052';
  v_hdoc_vv_reg        constant uuid := '10000000-0000-4000-8000-000000000061';
  v_hdoc_summit_reg    constant uuid := '10000000-0000-4000-8000-000000000062';
  v_hdoc_summit_lic    constant uuid := '10000000-0000-4000-8000-000000000063';
  v_inv_admin_vv       constant uuid := '10000000-0000-4000-8000-000000000071';
  v_sub_vv             constant uuid := '10000000-0000-4000-8000-000000000081';
  v_sub_cc             constant uuid := '10000000-0000-4000-8000-000000000082';

  -- Departments
  v_dept_vv_card       constant uuid := '10000000-0000-4000-8000-000000000101';
  v_dept_vv_ortho      constant uuid := '10000000-0000-4000-8000-000000000102';
  v_dept_vv_west_med   constant uuid := '10000000-0000-4000-8000-000000000103';
  v_dept_cc_card       constant uuid := '10000000-0000-4000-8000-000000000104';

  -- Doctors
  v_doc_elena          constant uuid := '10000000-0000-4000-8000-000000000201';
  v_doc_marcus         constant uuid := '10000000-0000-4000-8000-000000000202';
  v_doc_priya          constant uuid := '10000000-0000-4000-8000-000000000203';
  v_doc_keller         constant uuid := '10000000-0000-4000-8000-000000000204';

  -- Staff
  v_staff_rec_vv       constant uuid := '10000000-0000-4000-8000-000000000251';
  v_staff_pharm_maya   constant uuid := '10000000-0000-4000-8000-000000000252';
  v_staff_pharm_david  constant uuid := '10000000-0000-4000-8000-000000000253';
  v_staff_pharm_cc     constant uuid := '10000000-0000-4000-8000-000000000254';

  -- Patients & Hospital Registrations
  v_pat_aarav          constant uuid := '10000000-0000-4000-8000-000000000301';
  v_pat_sophia         constant uuid := '10000000-0000-4000-8000-000000000302';
  v_pat_liam           constant uuid := '10000000-0000-4000-8000-000000000303';
  v_pat_meera          constant uuid := '10000000-0000-4000-8000-000000000304';
  v_pat_noah           constant uuid := '10000000-0000-4000-8000-000000000305';

  v_reg_aarav_vv       constant uuid := '10000000-0000-4000-8000-000000000311';
  v_reg_aarav_cc       constant uuid := '10000000-0000-4000-8000-000000000312';
  v_reg_sophia_vv      constant uuid := '10000000-0000-4000-8000-000000000313';
  v_reg_liam_vv        constant uuid := '10000000-0000-4000-8000-000000000314';
  v_reg_meera_vv_pend  constant uuid := '10000000-0000-4000-8000-000000000315';
  v_reg_noah_cc_rev    constant uuid := '10000000-0000-4000-8000-000000000316';

  -- Appointments, Visits & Live Queue
  v_appt_aarav_vv      constant uuid := '10000000-0000-4000-8000-000000000401';
  v_appt_sophia_vv     constant uuid := '10000000-0000-4000-8000-000000000402';
  v_appt_liam_west     constant uuid := '10000000-0000-4000-8000-000000000403';
  v_appt_aarav_cc      constant uuid := '10000000-0000-4000-8000-000000000404';

  v_visit_aarav_vv     constant uuid := '10000000-0000-4000-8000-000000000451';
  v_visit_sophia_vv    constant uuid := '10000000-0000-4000-8000-000000000452';
  v_visit_liam_west    constant uuid := '10000000-0000-4000-8000-000000000453';

  v_qsession_elena     constant uuid := '10000000-0000-4000-8000-000000000501';
  v_qsession_marcus    constant uuid := '10000000-0000-4000-8000-000000000502';
  v_qsession_priya     constant uuid := '10000000-0000-4000-8000-000000000503';

  v_qentry_aarav       constant uuid := '10000000-0000-4000-8000-000000000511';
  v_qentry_sophia      constant uuid := '10000000-0000-4000-8000-000000000512';
  v_qentry_liam        constant uuid := '10000000-0000-4000-8000-000000000513';

  -- Pharmacy Stores, Inventory, Orders, Bills & Payments
  v_store_vv_main      constant uuid := '10000000-0000-4000-8000-000000000601';
  v_store_vv_west      constant uuid := '10000000-0000-4000-8000-000000000602';
  v_store_cc_main      constant uuid := '10000000-0000-4000-8000-000000000603';

  v_inv_vv_atorva      constant uuid := '10000000-0000-4000-8000-000000000611';
  v_inv_vv_amlodipine  constant uuid := '10000000-0000-4000-8000-000000000612';
  v_inv_vv_amox        constant uuid := '10000000-0000-4000-8000-000000000613';
  v_inv_west_metformin constant uuid := '10000000-0000-4000-8000-000000000614';
  v_inv_west_para      constant uuid := '10000000-0000-4000-8000-000000000615';
  v_inv_cc_clopi       constant uuid := '10000000-0000-4000-8000-000000000616';

  v_ord_aarav_done     constant uuid := '10000000-0000-4000-8000-000000000651';
  v_ord_sophia_ready   constant uuid := '10000000-0000-4000-8000-000000000652';
  v_ord_liam_review    constant uuid := '10000000-0000-4000-8000-000000000653';

  v_bill_aarav         constant uuid := '10000000-0000-4000-8000-000000000671';
  v_bill_sophia        constant uuid := '10000000-0000-4000-8000-000000000672';

  -- Medical Records & Consent Workflow
  v_doc_aarav_lab      constant uuid := '10000000-0000-4000-8000-000000000701';
  v_doc_aarav_mri      constant uuid := '10000000-0000-4000-8000-000000000702';
  v_doc_aarav_rx       constant uuid := '10000000-0000-4000-8000-000000000703';
  v_doc_sophia_lab     constant uuid := '10000000-0000-4000-8000-000000000704';

  v_dreq_aarav_active  constant uuid := '10000000-0000-4000-8000-000000000711';
  v_dreq_sophia_pend   constant uuid := '10000000-0000-4000-8000-000000000712';
  v_dapp_aarav         constant uuid := '10000000-0000-4000-8000-000000000721';
  v_dcode_aarav        constant uuid := '10000000-0000-4000-8000-000000000731';
  v_dsess_aarav        constant uuid := '10000000-0000-4000-8000-000000000741';

  -- Indoor Navigation Floors, Nodes, Edges & Beacons
  v_fl_vv_g            constant uuid := '10000000-0000-4000-8000-000000000801';
  v_fl_vv_2            constant uuid := '10000000-0000-4000-8000-000000000802';
  v_fl_west_g          constant uuid := '10000000-0000-4000-8000-000000000803';
  v_fl_cc_g            constant uuid := '10000000-0000-4000-8000-000000000804';

  v_nd_vv_ent          constant uuid := '10000000-0000-4000-8000-000000000811';
  v_nd_vv_rec          constant uuid := '10000000-0000-4000-8000-000000000812';
  v_nd_vv_pharm        constant uuid := '10000000-0000-4000-8000-000000000813';
  v_nd_vv_elev_g       constant uuid := '10000000-0000-4000-8000-000000000814';
  v_nd_vv_elev_2       constant uuid := '10000000-0000-4000-8000-000000000815';
  v_nd_vv_card_201     constant uuid := '10000000-0000-4000-8000-000000000816';
  v_nd_vv_lab_2        constant uuid := '10000000-0000-4000-8000-000000000817';
  v_nd_west_ent        constant uuid := '10000000-0000-4000-8000-000000000821';
  v_nd_west_med        constant uuid := '10000000-0000-4000-8000-000000000822';
  v_nd_cc_ent          constant uuid := '10000000-0000-4000-8000-000000000831';

begin
  -- ---------------------------------------------------------------------------
  -- 1. USER PROFILES (ALL 6 PORTALS)
  -- ---------------------------------------------------------------------------
  select firebase_uid into v_super_uid
  from public.user_profiles
  where platform_role = 'platform_super_admin'
  limit 1;

  if v_super_uid is null then
    v_super_uid := 'demo-uid-platform-super-admin';
    insert into public.user_profiles (
      firebase_uid, email, full_name, phone, platform_role, email_verified, mfa_enrolled, active
    ) values (
      v_super_uid, 'boinasathvika05@gmail.com', 'MediFlow Platform Owner', '+1-503-555-0001',
      'platform_super_admin', true, true, true
    ) on conflict do nothing;
  end if;

  insert into public.user_profiles (
    firebase_uid, email, full_name, phone, platform_role, email_verified, mfa_enrolled, active
  ) values
    (v_admin_vv_uid,      'admin@verdantvalley-demo.org',       'Claire Bennett',     '+1-503-555-0101', 'hospital_admin', true,  true,  true),
    (v_admin_vv_west_uid, 'west.admin@verdantvalley-demo.org',  'Owen Gallagher',     '+1-503-555-0102', 'hospital_admin', true,  true,  true),
    (v_admin_cc_uid,      'admin@cedarcrest-demo.org',          'Nadia Foster',       '+1-503-555-0201', 'hospital_admin', true,  true,  true),
    (v_rec_vv_main_uid,   'reception.main@verdantvalley-demo.org','Rachel Kim',       '+1-503-555-0110', 'receptionist',   true,  false, true),
    (v_doc_elena_uid,     'dr.vance@verdantvalley-demo.org',    'Dr. Elena Vance',    '+1-503-555-0121', 'doctor',         true,  true,  true),
    (v_doc_marcus_uid,    'dr.chen@verdantvalley-demo.org',     'Dr. Marcus Chen',    '+1-503-555-0122', 'doctor',         true,  true,  true),
    (v_doc_priya_uid,     'dr.nair@verdantvalley-demo.org',     'Dr. Priya Nair',     '+1-503-555-0123', 'doctor',         true,  true,  true),
    (v_doc_keller_uid,    'dr.keller@cedarcrest-demo.org',      'Dr. Hannah Keller',  '+1-503-555-0221', 'doctor',         true,  true,  true),
    (v_doc_pending_uid,   'dr.pending@verdantvalley-demo.org',  'Dr. Samuel Reyes',   '+1-503-555-0129', 'doctor',         true,  false, true),
    (v_pharm_maya_uid,    'maya.lin@verdantvalley-demo.org',    'Maya Lin, PharmD',   '+1-503-555-0131', 'pharmacist',     true,  true,  true),
    (v_pharm_david_uid,   'david.brooks@verdantvalley-demo.org','David Brooks, RPh',  '+1-503-555-0132', 'pharmacist',     true,  true,  true),
    (v_pharm_cc_uid,      'pharmacy@cedarcrest-demo.org',       'Ananya Rao, PharmD', '+1-503-555-0231', 'pharmacist',     true,  true,  true),
    (v_applicant_uid,     'founder@summithorizon-demo.org',     'Dr. Victor Alvarez', '+1-503-555-0301', 'hospital_admin', true,  false, true),
    (v_pat_aarav_uid,     'aarav.sharma@patient-demo.org',      'Aarav Sharma',       '+1-503-555-0901', 'patient',        true,  false, true),
    (v_pat_sophia_uid,    'sophia.alvarez@patient-demo.org',    'Sophia Alvarez',     '+1-503-555-0902', 'patient',        true,  false, true),
    (v_pat_liam_uid,      'liam.oconnor@patient-demo.org',      'Liam O''Connor',     '+1-503-555-0903', 'patient',        true,  false, true),
    (v_pat_meera_uid,     'meera.patel@patient-demo.org',       'Meera Patel',        '+1-503-555-0904', 'patient',        true,  false, true),
    (v_pat_noah_uid,      'noah.brooks@patient-demo.org',       'Noah Brooks',        '+1-503-555-0905', 'patient',        true,  false, true)
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 2. HOSPITALS, BRANCHES, SUBSCRIPTIONS & ONBOARDING PIPELINE
  -- ---------------------------------------------------------------------------
  insert into public.hospitals (
    id, mediflow_reg_number, legal_name, display_name, hospital_type,
    government_reg_number, registration_authority, address, state, district, pin_code,
    official_email, official_phone, onboarding_status, operational_active,
    approved_at, approved_by_uid, logo_storage_bucket, logo_storage_path
  ) values
    (
      v_hosp_vv, 'MFH-2026-000101', 'Verdant Valley Healthcare Systems LLC',
      'Verdant Valley Medical Center', 'Multi-Specialty Tertiary Hospital',
      'OR-HOSP-2019-44812', 'Oregon Health Authority',
      '420 Cedar Grove Avenue, Brookside District', 'Oregon', 'Multnomah', '97205',
      'operations@verdantvalley-demo.org', '+1-503-555-0194',
      'APPROVED', true, now() - interval '90 days', v_super_uid,
      'hospital-assets', 'verdant-valley/brand/logo-primary.png'
    ),
    (
      v_hosp_cc, 'MFH-2026-000102', 'Cedar Crest Specialty Institute Inc.',
      'Cedar Crest Heart & Ortho Institute', 'Specialty Cardiac & Orthopedic Hospital',
      'OR-SPEC-2021-88904', 'Oregon Health Authority',
      '850 Hawthorne Medical Plaza', 'Oregon', 'Multnomah', '97214',
      'care@cedarcrest-demo.org', '+1-503-555-0288',
      'APPROVED', true, now() - interval '45 days', v_super_uid,
      'hospital-assets', 'cedar-crest/brand/logo-primary.png'
    )
  on conflict do nothing;

  insert into public.hospital_branches (
    id, hospital_id, branch_code, name, address, city, phone, opd_hours, emergency_hours, active
  ) values
    (v_br_vv_main, v_hosp_vv, 'VV-MAIN', 'Brookside Main Campus',      '420 Cedar Grove Ave',       'Portland, OR', '+1-503-555-0194', 'Mon-Sat 08:00-20:00', '24/7 Trauma Pavilion', true),
    (v_br_vv_west, v_hosp_vv, 'VV-WEST', 'Westlake Outpatient Annex',  '1180 Westlake Commons Pkwy','Portland, OR', '+1-503-555-0244', 'Mon-Fri 08:30-18:30', 'Urgent Care 08:00-22:00', true),
    (v_br_cc_main, v_hosp_cc, 'CC-MAIN', 'Cedar Crest Heart Pavilion', '850 Hawthorne Medical Plz', 'Portland, OR', '+1-503-555-0288', 'Mon-Sat 07:30-19:00', '24/7 Cardiac ER', true)
  on conflict do nothing;

  insert into public.hospital_subscriptions (
    id, hospital_id, plan_tier, status, seat_limit, branch_limit, monthly_price_cents, currency, renews_at, updated_by_uid
  ) values
    (v_sub_vv, v_hosp_vv, 'ENTERPRISE', 'ACTIVE', 250, 10, 149900, 'USD', now() + interval '25 days', v_super_uid),
    (v_sub_cc, v_hosp_cc, 'STANDARD',   'ACTIVE',  80,  4,  69900, 'USD', now() + interval '18 days', v_super_uid)
  on conflict do nothing;

  insert into public.hospital_applications (
    id, hospital_id, legal_name, display_name, hospital_type, government_reg_number,
    registration_authority, address, state, district, pin_code, official_email, official_phone,
    representative_name, representative_designation, representative_email, representative_phone,
    branch_count, status, applicant_uid, reviewer_notes, submitted_at, reviewed_at, reviewed_by_uid
  ) values
    (
      v_app_vv_approved, v_hosp_vv, 'Verdant Valley Healthcare Systems LLC',
      'Verdant Valley Medical Center', 'Multi-Specialty Tertiary Hospital',
      'OR-HOSP-2019-44812', 'Oregon Health Authority',
      '420 Cedar Grove Avenue', 'Oregon', 'Multnomah', '97205',
      'operations@verdantvalley-demo.org', '+1-503-555-0194',
      'Claire Bennett', 'Chief Operations Officer', 'admin@verdantvalley-demo.org', '+1-503-555-0101',
      2, 'APPROVED', v_admin_vv_uid, 'All state clinical licenses verified.',
      now() - interval '95 days', now() - interval '90 days', v_super_uid
    ),
    (
      v_app_summit_pending, null, 'Summit Horizon Specialty Clinic PC',
      'Summit Horizon Diagnostics & Care', 'Outpatient Specialty Clinic',
      'OR-CLIN-2025-99104', 'Oregon Health Authority',
      '2100 NW Flanders Street', 'Oregon', 'Multnomah', '97210',
      'onboarding@summithorizon-demo.org', '+1-503-555-0300',
      'Dr. Victor Alvarez', 'Medical Director', 'founder@summithorizon-demo.org', '+1-503-555-0301',
      1, 'PENDING_REVIEW', v_applicant_uid, 'Awaiting final fire-safety NOC review.',
      now() - interval '2 days', null, null
    )
  on conflict do nothing;

  insert into public.hospital_documents (
    id, application_id, hospital_id, document_type, file_name, mime_type, file_size_bytes,
    storage_bucket, storage_path, verification_status, uploaded_by_uid, verified_at, verified_by_uid
  ) values
    (v_hdoc_vv_reg,     v_app_vv_approved,    v_hosp_vv, 'Hospital Registration Certificate', 'vv-state-reg.pdf',     'application/pdf', 245120, 'hospital-verification-docs', 'demo/verdant-valley/vv-state-reg.pdf', 'VERIFIED',             v_admin_vv_uid,  now() - interval '91 days', v_super_uid),
    (v_hdoc_summit_reg, v_app_summit_pending, null,      'Hospital Registration Certificate', 'summit-reg-cert.pdf',  'application/pdf', 198400, 'hospital-verification-docs', 'demo/summit-horizon/reg-cert.pdf',     'VERIFIED',             v_applicant_uid, now() - interval '1 day',   v_super_uid),
    (v_hdoc_summit_lic, v_app_summit_pending, null,      'Clinical Establishments License',   'summit-clinical.pdf',  'application/pdf', 312000, 'hospital-verification-docs', 'demo/summit-horizon/clinical-lic.pdf', 'PENDING_VERIFICATION', v_applicant_uid, null,                       null)
  on conflict do nothing;

  insert into public.hospital_approval_history (
    id, application_id, hospital_id, from_status, to_status, actor_uid, actor_role, notes
  ) values
    ('10000000-0000-4000-8000-000000000091', v_app_vv_approved,    v_hosp_vv, 'PENDING_REVIEW', 'APPROVED',       v_super_uid,     'platform_super_admin', 'Approved after credential verification.'),
    ('10000000-0000-4000-8000-000000000092', v_app_summit_pending, null,      'SUBMITTED',      'PENDING_REVIEW', v_super_uid,     'platform_super_admin', 'Assigned for compliance review.')
  on conflict do nothing;

  insert into public.hospital_admin_invitations (
    id, hospital_id, email, invitee_name, token_hash, status, invited_by_uid, expires_at, accepted_at
  ) values (
    v_inv_admin_vv, v_hosp_vv, 'admin@verdantvalley-demo.org', 'Claire Bennett',
    'demo_sha256_invite_token_vv_admin_001', 'ACCEPTED', v_super_uid,
    now() + interval '7 days', now() - interval '89 days'
  ) on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 3. HOSPITAL & BRANCH MEMBERSHIPS (STRICTLY OBEYING 005/007 INVARIANTS)
  -- ---------------------------------------------------------------------------
  insert into public.hospital_memberships (
    id, user_uid, hospital_id, branch_id, role, active, membership_status, all_branches_access, assigned_by_uid, approved_by_uid, approved_at
  ) values
    -- Verdant Valley: Hospital-wide Admin + Branch-restricted Westlake Admin
    ('10000000-0000-4000-8000-000000000151', v_admin_vv_uid,      v_hosp_vv, null,         'hospital_admin', true,  'APPROVED', true,  v_super_uid,    v_super_uid,    now() - interval '89 days'),
    ('10000000-0000-4000-8000-000000000152', v_admin_vv_west_uid, v_hosp_vv, v_br_vv_west, 'hospital_admin', true,  'APPROVED', false, v_super_uid,    v_super_uid,    now() - interval '60 days'),
    -- Verdant Valley Operational Staff
    ('10000000-0000-4000-8000-000000000153', v_rec_vv_main_uid,   v_hosp_vv, v_br_vv_main, 'receptionist',   true,  'APPROVED', false, v_admin_vv_uid, v_admin_vv_uid, now() - interval '70 days'),
    ('10000000-0000-4000-8000-000000000154', v_doc_elena_uid,     v_hosp_vv, v_br_vv_main, 'doctor',         true,  'APPROVED', false, v_admin_vv_uid, v_admin_vv_uid, now() - interval '70 days'),
    ('10000000-0000-4000-8000-000000000155', v_doc_marcus_uid,    v_hosp_vv, v_br_vv_main, 'doctor',         true,  'APPROVED', false, v_admin_vv_uid, v_admin_vv_uid, now() - interval '65 days'),
    ('10000000-0000-4000-8000-000000000156', v_pharm_maya_uid,    v_hosp_vv, v_br_vv_main, 'pharmacist',     true,  'APPROVED', false, v_admin_vv_uid, v_admin_vv_uid, now() - interval '65 days'),
    ('10000000-0000-4000-8000-000000000157', v_pharm_david_uid,   v_hosp_vv, v_br_vv_west, 'pharmacist',     true,  'APPROVED', false, v_admin_vv_uid, v_admin_vv_uid, now() - interval '50 days'),
    -- Pending Doctor Membership (active=false, membership_status='PENDING' for Admin approval queue)
    ('10000000-0000-4000-8000-000000000158', v_doc_pending_uid,   v_hosp_vv, v_br_vv_main, 'doctor',         false, 'PENDING',  false, v_admin_vv_uid, null,           null),
    -- Cedar Crest Staff
    ('10000000-0000-4000-8000-000000000161', v_admin_cc_uid,      v_hosp_cc, null,         'hospital_admin', true,  'APPROVED', true,  v_super_uid,    v_super_uid,    now() - interval '44 days'),
    ('10000000-0000-4000-8000-000000000162', v_doc_keller_uid,    v_hosp_cc, v_br_cc_main, 'doctor',         true,  'APPROVED', false, v_admin_cc_uid, v_admin_cc_uid, now() - interval '40 days'),
    ('10000000-0000-4000-8000-000000000163', v_pharm_cc_uid,      v_hosp_cc, v_br_cc_main, 'pharmacist',     true,  'APPROVED', false, v_admin_cc_uid, v_admin_cc_uid, now() - interval '40 days')
  on conflict do nothing;

  -- Granular multi-branch assignment via user_branch_memberships (Dr. Priya Nair at Westlake Annex)
  insert into public.user_branch_memberships (
    id, user_uid, hospital_id, branch_id, role, membership_status, active, approved_by_uid, approved_at
  ) values
    ('10000000-0000-4000-8000-000000000171', v_doc_priya_uid,     v_hosp_vv, v_br_vv_west, 'doctor',         'APPROVED', true,  v_admin_vv_uid, now() - interval '55 days'),
    ('10000000-0000-4000-8000-000000000172', v_admin_vv_west_uid, v_hosp_vv, v_br_vv_west, 'hospital_admin', 'APPROVED', true,  v_super_uid,    now() - interval '60 days')
  on conflict do nothing;

  -- Hospital Promotions (Hospital-Wide + Branch-Specific)
  insert into public.hospital_promotions (
    id, hospital_id, branch_id, title, description, category, valid_from, valid_until, active, created_by_uid
  ) values
    ('10000000-0000-4000-8000-000000000181', v_hosp_vv, null,         'Annual Preventive Heart & Wellness Package', 'Comprehensive lipid profile, ECG, and physician consult across all Verdant Valley campuses.', 'health-package',      current_date - 5, current_date + 45, true, v_admin_vv_uid),
    ('10000000-0000-4000-8000-000000000182', v_hosp_vv, v_br_vv_main, 'Brookside Cardiology Screening Week',        'Walk-in blood pressure & ECG screening at Brookside Floor 2 Cardiology Pavilion.',           'preventive-campaign', current_date - 2, current_date + 20, true, v_admin_vv_uid),
    ('10000000-0000-4000-8000-000000000183', v_hosp_vv, v_br_vv_west, 'Westlake Same-Day Lab Diagnostics Drive',    'Extended evening outpatient phlebotomy hours at Westlake Outpatient Annex.',                 'department-awareness',current_date,     current_date + 30, true, v_admin_vv_west_uid),
    ('10000000-0000-4000-8000-000000000184', v_hosp_cc, v_br_cc_main, 'Cedar Crest Cardiac Rehab Orientation',      'Post-procedure supervised physiotherapy and cardiac nutrition counseling.',                  'hospital-announcement',current_date,    current_date + 30, true, v_admin_cc_uid)
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 4. DEPARTMENTS, DOCTORS, STAFF, PATIENTS & REGISTRATIONS
  -- ---------------------------------------------------------------------------
  insert into public.departments (id, hospital_id, branch_id, code, name, floor, wing, active)
  values
    (v_dept_vv_card,     v_hosp_vv, v_br_vv_main, 'CARD', 'Cardiology & Vascular Care', 'Floor 2', 'North Pavilion', true),
    (v_dept_vv_ortho,    v_hosp_vv, v_br_vv_main, 'ORTH', 'Orthopedics & Sports Med',   'Floor 2', 'East OPD Tower', true),
    (v_dept_vv_west_med, v_hosp_vv, v_br_vv_west, 'IMED', 'Internal Medicine OPD',      'Ground',  'Westlake Wing',  true),
    (v_dept_cc_card,     v_hosp_cc, v_br_cc_main, 'CSRG', 'Interventional Cardiology',  'Floor 1', 'Heart Pavilion', true)
  on conflict do nothing;

  insert into public.doctors (
    id, hospital_id, branch_id, department_id, user_uid,
    full_name, email, specialization, license_number, room_number, active
  ) values
    (v_doc_elena,  v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena_uid,  'Dr. Elena Vance',   'dr.vance@verdantvalley-demo.org',  'Interventional Cardiology', 'OR-MD-77101', '201A', true),
    (v_doc_marcus, v_hosp_vv, v_br_vv_main, v_dept_vv_ortho,    v_doc_marcus_uid, 'Dr. Marcus Chen',   'dr.chen@verdantvalley-demo.org',   'Orthopedic Surgery',        'OR-MD-77102', '208B', true),
    (v_doc_priya,  v_hosp_vv, v_br_vv_west, v_dept_vv_west_med, v_doc_priya_uid,  'Dr. Priya Nair',    'dr.nair@verdantvalley-demo.org',   'Internal Medicine',         'OR-MD-77103', 'W-104', true),
    (v_doc_keller, v_hosp_cc, v_br_cc_main, v_dept_cc_card,     v_doc_keller_uid, 'Dr. Hannah Keller', 'dr.keller@cedarcrest-demo.org',    'Electrophysiology',         'OR-MD-88201', 'C-110', true)
  on conflict do nothing;

  insert into public.staff (
    id, hospital_id, branch_id, department_id, user_uid, full_name, email, phone, staff_role, shift, active
  ) values
    (v_staff_rec_vv,      v_hosp_vv, v_br_vv_main, null, v_rec_vv_main_uid, 'Rachel Kim',         'reception.main@verdantvalley-demo.org','+1-503-555-0110', 'Receptionist', 'Morning',   true),
    (v_staff_pharm_maya,  v_hosp_vv, v_br_vv_main, null, v_pharm_maya_uid,  'Maya Lin, PharmD',   'maya.lin@verdantvalley-demo.org',      '+1-503-555-0131', 'Pharmacist',   'Morning',   true),
    (v_staff_pharm_david, v_hosp_vv, v_br_vv_west, null, v_pharm_david_uid, 'David Brooks, RPh',  'david.brooks@verdantvalley-demo.org',  '+1-503-555-0132', 'Pharmacist',   'Afternoon', true),
    (v_staff_pharm_cc,    v_hosp_cc, v_br_cc_main, null, v_pharm_cc_uid,    'Ananya Rao, PharmD', 'pharmacy@cedarcrest-demo.org',         '+1-503-555-0231', 'Pharmacist',   'Morning',   true)
  on conflict do nothing;

  insert into public.patients (
    id, user_uid, full_name, phone, email, date_of_birth, gender, emergency_contact,
    avatar_storage_bucket, avatar_storage_path
  ) values
    (v_pat_aarav,  v_pat_aarav_uid,  'Aarav Sharma',   '+1-503-555-0901', 'aarav.sharma@patient-demo.org',   '1988-04-14', 'Male',   '+1-503-555-1901', 'patient-avatars', 'demo/aarav/avatar.png'),
    (v_pat_sophia, v_pat_sophia_uid, 'Sophia Alvarez', '+1-503-555-0902', 'sophia.alvarez@patient-demo.org', '1993-09-22', 'Female', '+1-503-555-1902', 'patient-avatars', 'demo/sophia/avatar.png'),
    (v_pat_liam,   v_pat_liam_uid,   'Liam O''Connor', '+1-503-555-0903', 'liam.oconnor@patient-demo.org',   '1979-11-03', 'Male',   '+1-503-555-1903', null, null),
    (v_pat_meera,  v_pat_meera_uid,  'Meera Patel',    '+1-503-555-0904', 'meera.patel@patient-demo.org',    '1996-02-19', 'Female', '+1-503-555-1904', null, null),
    (v_pat_noah,   v_pat_noah_uid,   'Noah Brooks',    '+1-503-555-0905', 'noah.brooks@patient-demo.org',    '1984-07-08', 'Male',   '+1-503-555-1905', null, null)
  on conflict do nothing;

  -- Multi-hospital patient registrations (APPROVED, PENDING, REVOKED)
  insert into public.patient_hospital_registrations (
    id, patient_id, hospital_id, primary_branch_id, hospital_mrn,
    registration_status, active, registered_by_uid, approved_by_uid, approved_at, revoked_at, decision_reason
  ) values
    (v_reg_aarav_vv,      v_pat_aarav,  v_hosp_vv, v_br_vv_main, 'MRN-VV-1001', 'APPROVED', true,  v_pat_aarav_uid,  v_admin_vv_uid, now() - interval '40 days', null,                    'Verified government ID & insurance.'),
    (v_reg_aarav_cc,      v_pat_aarav,  v_hosp_cc, v_br_cc_main, 'MRN-CC-2001', 'APPROVED', true,  v_pat_aarav_uid,  v_admin_cc_uid, now() - interval '20 days', null,                    'Secondary cardiac consult referral.'),
    (v_reg_sophia_vv,     v_pat_sophia, v_hosp_vv, v_br_vv_main, 'MRN-VV-1002', 'APPROVED', true,  v_rec_vv_main_uid,v_admin_vv_uid, now() - interval '25 days', null,                    'Approved by Brookside Hospital Admin.'),
    (v_reg_liam_vv,       v_pat_liam,   v_hosp_vv, v_br_vv_west, 'MRN-VV-1003', 'APPROVED', true,  v_pat_liam_uid,   v_admin_vv_uid, now() - interval '15 days', null,                    'Approved for Westlake Outpatient Annex.'),
    (v_reg_meera_vv_pend, v_pat_meera,  v_hosp_vv, v_br_vv_main, 'MRN-VV-1004', 'PENDING',  false, v_pat_meera_uid,  null,           null,                       null,                    'Awaiting Hospital Admin verification.'),
    (v_reg_noah_cc_rev,   v_pat_noah,   v_hosp_cc, v_br_cc_main, 'MRN-CC-2005', 'REVOKED',  false, v_pat_noah_uid,   v_admin_cc_uid, now() - interval '30 days', now() - interval '3 days','Patient transferred care out of network.')
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 5. APPOINTMENTS, VISITS, LIVE QUEUE SESSIONS, ENTRIES, EVENTS & NOTIFICATIONS
  -- ---------------------------------------------------------------------------
  insert into public.appointments (
    id, hospital_id, branch_id, department_id, doctor_id, patient_id,
    patient_registration_id, booking_code, appointment_date, time_slot, status, reason
  ) values
    (v_appt_aarav_vv,  v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena,  v_pat_aarav,  v_reg_aarav_vv,  'BK-VV-2026-001', current_date,     '09:00', 'completed',       'Quarterly hypertension & ECG follow-up'),
    (v_appt_sophia_vv, v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena,  v_pat_sophia, v_reg_sophia_vv, 'BK-VV-2026-002', current_date,     '10:00', 'in-consultation', 'Palpitations & lipid panel review'),
    (v_appt_liam_west, v_hosp_vv, v_br_vv_west, v_dept_vv_west_med, v_doc_priya,  v_pat_liam,   v_reg_liam_vv,   'BK-VV-2026-003', current_date,     '10:30', 'checked-in',      'HbA1c medication titration'),
    (v_appt_aarav_cc,  v_hosp_cc, v_br_cc_main, v_dept_cc_card,     v_doc_keller, v_pat_aarav,  v_reg_aarav_cc,  'BK-CC-2026-004', current_date + 2, '11:00', 'confirmed',       'Electrophysiology second opinion')
  on conflict do nothing;

  insert into public.visits (
    id, hospital_id, branch_id, department_id, doctor_id, patient_id, appointment_id,
    visit_code, visit_type, visit_status, reason,
    checked_in_at, consultation_started_at, completed_at, total_duration_minutes
  ) values
    (v_visit_aarav_vv,  v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena, v_pat_aarav,  v_appt_aarav_vv,  'VIS-VV-1001', 'appointment', 'COMPLETED',       'Hypertension & ECG follow-up', now() - interval '90 minutes', now() - interval '75 minutes', now() - interval '55 minutes', 20),
    (v_visit_sophia_vv, v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena, v_pat_sophia, v_appt_sophia_vv, 'VIS-VV-1002', 'appointment', 'IN_CONSULTATION', 'Palpitations & lipid review',  now() - interval '35 minutes', now() - interval '10 minutes', null, null),
    (v_visit_liam_west, v_hosp_vv, v_br_vv_west, v_dept_vv_west_med, v_doc_priya, v_pat_liam,   v_appt_liam_west, 'VIS-VV-1003', 'appointment', 'WAITING',         'HbA1c medication titration',   now() - interval '20 minutes', null,                          null, null)
  on conflict do nothing;

  insert into public.queue_sessions (
    id, hospital_id, branch_id, department_id, doctor_id, session_date, session_label, next_token_sequence
  ) values
    (v_qsession_elena,  v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena,  current_date, 'Morning Cardiology OPD',   3),
    (v_qsession_marcus, v_hosp_vv, v_br_vv_main, v_dept_vv_ortho,    v_doc_marcus, current_date, 'Morning Orthopedics OPD',  1),
    (v_qsession_priya,  v_hosp_vv, v_br_vv_west, v_dept_vv_west_med, v_doc_priya,  current_date, 'Westlake Internal Med OPD', 2)
  on conflict do nothing;

  insert into public.queue_entries (
    id, session_id, hospital_id, branch_id, department_id, doctor_id, patient_id,
    appointment_id, visit_id, token_number, token_sequence, entry_type, priority,
    status, extended_status, actual_wait_minutes, actual_consultation_minutes
  ) values
    (v_qentry_aarav,  v_qsession_elena, v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena, v_pat_aarav,  v_appt_aarav_vv,  v_visit_aarav_vv,  'C-001', 1, 'appointment', 'normal', 'completed',       'completed',       15, 20),
    (v_qentry_sophia, v_qsession_elena, v_hosp_vv, v_br_vv_main, v_dept_vv_card,     v_doc_elena, v_pat_sophia, v_appt_sophia_vv, v_visit_sophia_vv, 'C-002', 2, 'appointment', 'normal', 'in-consultation', 'in-consultation', 25, null),
    (v_qentry_liam,   v_qsession_priya, v_hosp_vv, v_br_vv_west, v_dept_vv_west_med, v_doc_priya, v_pat_liam,   v_appt_liam_west, v_visit_liam_west, 'W-001', 1, 'appointment', 'normal', 'waiting',         'waiting',         null, null)
  on conflict do nothing;

  insert into public.queue_events (
    id, session_id, queue_entry_id, hospital_id, branch_id, doctor_id,
    event_type, from_status, to_status, actor_uid, actor_role, payload
  ) values
    ('10000000-0000-4000-8000-000000000551', v_qsession_elena, v_qentry_aarav,  v_hosp_vv, v_br_vv_main, v_doc_elena, 'CHECK_IN',               null,              'waiting',         v_rec_vv_main_uid, 'receptionist', '{"token":"C-001"}'::jsonb),
    ('10000000-0000-4000-8000-000000000552', v_qsession_elena, v_qentry_aarav,  v_hosp_vv, v_br_vv_main, v_doc_elena, 'CONSULTATION_COMPLETED', 'in-consultation', 'completed',       v_doc_elena_uid,   'doctor',       '{"durationMinutes":20}'::jsonb),
    ('10000000-0000-4000-8000-000000000553', v_qsession_elena, v_qentry_sophia, v_hosp_vv, v_br_vv_main, v_doc_elena, 'CONSULTATION_STARTED',   'called',          'in-consultation', v_doc_elena_uid,   'doctor',       '{"room":"201A"}'::jsonb),
    ('10000000-0000-4000-8000-000000000554', v_qsession_priya, v_qentry_liam,   v_hosp_vv, v_br_vv_west, v_doc_priya, 'CHECK_IN',               null,              'waiting',         v_pat_liam_uid,    'patient',      '{"token":"W-001"}'::jsonb)
  on conflict do nothing;

  insert into public.notifications (
    id, hospital_id, branch_id, patient_id, doctor_id, recipient_uid, recipient_role,
    category, notification_type, title, message, queue_entry_id, appointment_id, visit_id, token_number, channel
  ) values
    ('10000000-0000-4000-8000-000000000581', v_hosp_vv, v_br_vv_main, v_pat_sophia, v_doc_elena,  v_pat_sophia_uid, 'patient', 'queue',           'consultation-started', 'Now Consulting — Room 201A',         'Dr. Elena Vance is ready to see you in Room 201A (Token C-002).',    v_qentry_sophia, v_appt_sophia_vv, v_visit_sophia_vv, 'C-002', 'in-app'),
    ('10000000-0000-4000-8000-000000000582', v_hosp_vv, v_br_vv_main, v_pat_sophia, v_doc_marcus, v_pat_sophia_uid, 'patient', 'medical-records', 'access-requested',     'Medical Record Access Request',       'Dr. Marcus Chen requested temporary access to your Lab Reports.',    null,            null,             null,              null,    'in-app'),
    ('10000000-0000-4000-8000-000000000583', v_hosp_vv, v_br_vv_main, v_pat_sophia, null,         v_pat_sophia_uid, 'patient', 'pharmacy',        'order-ready',          'Pharmacy Order Ready for Pickup',     'Order ORD-VV-2026-002 is packed and ready at Brookside Pharmacy.',   null,            null,             null,              null,    'in-app'),
    ('10000000-0000-4000-8000-000000000584', v_hosp_vv, v_br_vv_west, v_pat_liam,   v_doc_priya,  v_pat_liam_uid,   'patient', 'checkin',         'checked-in',           'Checked In at Westlake Annex',        'You are #1 in Dr. Priya Nair''s queue (Token W-001).',               v_qentry_liam,   v_appt_liam_west, v_visit_liam_west, 'W-001', 'in-app')
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 6. SMART PHARMACY WORKFLOW (STORES, INVENTORY, LOGS, ORDERS, BILLS, PAYMENTS)
  -- ---------------------------------------------------------------------------
  insert into public.pharmacy_stores (id, hospital_id, branch_id, store_code, name, license_number, active)
  values
    (v_store_vv_main, v_hosp_vv, v_br_vv_main, 'VV-PH-01', 'Verdant Brookside 24/7 Pharmacy', 'OR-RX-44101', true),
    (v_store_vv_west, v_hosp_vv, v_br_vv_west, 'VV-PH-02', 'Westlake Outpatient Pharmacy',    'OR-RX-44102', true),
    (v_store_cc_main, v_hosp_cc, v_br_cc_main, 'CC-PH-01', 'Cedar Crest Cardiac Pharmacy',    'OR-RX-88201', true)
  on conflict do nothing;

  insert into public.pharmacy_inventory_items (
    id, hospital_id, branch_id, pharmacy_store_id, sku, medicine_name, dosage_form,
    batch_number, expiry_date, quantity_on_hand, unit_price_cents, active
  ) values
    (v_inv_vv_atorva,      v_hosp_vv, v_br_vv_main, v_store_vv_main, 'VV-ATOR-20', 'Atorvastatin 20mg',  'Tablet',  'B-AV-2601', current_date + 240, 120, 1200, true),
    (v_inv_vv_amlodipine,  v_hosp_vv, v_br_vv_main, v_store_vv_main, 'VV-AMLO-05', 'Amlodipine 5mg',     'Tablet',  'B-AM-2602', current_date + 210,  95,  850, true),
    (v_inv_vv_amox,        v_hosp_vv, v_br_vv_main, v_store_vv_main, 'VV-AMOX-50', 'Amoxicillin 500mg',  'Capsule', 'B-AX-2603', current_date + 180,  70,  950, true),
    (v_inv_west_metformin, v_hosp_vv, v_br_vv_west, v_store_vv_west, 'VW-METF-50', 'Metformin 500mg ER', 'Tablet',  'B-MF-2604', current_date + 300, 140,  700, true),
    (v_inv_west_para,      v_hosp_vv, v_br_vv_west, v_store_vv_west, 'VW-PARA-65', 'Paracetamol 650mg',  'Tablet',  'B-PR-2605', current_date + 270, 200,  350, true),
    (v_inv_cc_clopi,       v_hosp_cc, v_br_cc_main, v_store_cc_main, 'CC-CLOP-75', 'Clopidogrel 75mg',   'Tablet',  'B-CL-2606', current_date + 220,  85, 1650, true)
  on conflict do nothing;

  insert into public.pharmacy_orders (
    id, hospital_id, branch_id, pharmacy_store_id, patient_id, order_code,
    fulfilment_mode, status, subtotal_cents, tax_cents, total_cents
  ) values
    (v_ord_aarav_done,   v_hosp_vv, v_br_vv_main, v_store_vv_main, v_pat_aarav,  'ORD-VV-2026-001', 'BRANCH_PICKUP', 'COMPLETED',        2050, 103, 2153),
    (v_ord_sophia_ready, v_hosp_vv, v_br_vv_main, v_store_vv_main, v_pat_sophia, 'ORD-VV-2026-002', 'BRANCH_PICKUP', 'READY_FOR_PICKUP', 1200,  60, 1260),
    (v_ord_liam_review,  v_hosp_vv, v_br_vv_west, v_store_vv_west, v_pat_liam,   'ORD-VV-2026-003', 'HOME_DELIVERY', 'UNDER_REVIEW',     1400,  70, 1470)
  on conflict do nothing;

  insert into public.pharmacy_order_items (
    id, hospital_id, branch_id, pharmacy_order_id, inventory_item_id,
    medicine_name, requested_qty, approved_qty, unit_price_cents, line_total_cents, item_status
  ) values
    ('10000000-0000-4000-8000-000000000661', v_hosp_vv, v_br_vv_main, v_ord_aarav_done,   v_inv_vv_atorva,      'Atorvastatin 20mg',  1, 1, 1200, 1200, 'APPROVED'),
    ('10000000-0000-4000-8000-000000000662', v_hosp_vv, v_br_vv_main, v_ord_aarav_done,   v_inv_vv_amlodipine,  'Amlodipine 5mg',     1, 1,  850,  850, 'APPROVED'),
    ('10000000-0000-4000-8000-000000000663', v_hosp_vv, v_br_vv_main, v_ord_sophia_ready, v_inv_vv_atorva,      'Atorvastatin 20mg',  1, 1, 1200, 1200, 'APPROVED'),
    ('10000000-0000-4000-8000-000000000664', v_hosp_vv, v_br_vv_west, v_ord_liam_review,  v_inv_west_metformin, 'Metformin 500mg ER', 2, 0,  700, 1400, 'PENDING')
  on conflict do nothing;

  insert into public.pharmacy_inventory_logs (
    id, hospital_id, branch_id, inventory_item_id, reference_order_id,
    change_type, quantity_delta, balance_after, actor_uid, notes
  ) values
    ('10000000-0000-4000-8000-000000000665', v_hosp_vv, v_br_vv_main, v_inv_vv_atorva,     null,             'RESTOCK',   122, 122, v_pharm_maya_uid, 'Monthly supplier restock.'),
    ('10000000-0000-4000-8000-000000000666', v_hosp_vv, v_br_vv_main, v_inv_vv_atorva,     v_ord_aarav_done, 'DISPENSED',  -1, 121, v_pharm_maya_uid, 'Dispensed for ORD-VV-2026-001.'),
    ('10000000-0000-4000-8000-000000000667', v_hosp_vv, v_br_vv_main, v_inv_vv_atorva,     v_ord_sophia_ready,'DISPENSED', -1, 120, v_pharm_maya_uid, 'Packed for ORD-VV-2026-002.')
  on conflict do nothing;

  insert into public.pharmacy_bills (
    id, hospital_id, branch_id, pharmacy_order_id, patient_id, invoice_number,
    subtotal_cents, tax_cents, discount_cents, total_cents, billing_status, issued_by_uid
  ) values
    (v_bill_aarav,  v_hosp_vv, v_br_vv_main, v_ord_aarav_done,   v_pat_aarav,  'INV-VV-2026-001', 2050, 103, 0, 2153, 'PAID', v_pharm_maya_uid),
    (v_bill_sophia, v_hosp_vv, v_br_vv_main, v_ord_sophia_ready, v_pat_sophia, 'INV-VV-2026-002', 1200,  60, 0, 1260, 'PAID', v_pharm_maya_uid)
  on conflict do nothing;

  insert into public.pharmacy_payments (
    id, hospital_id, branch_id, pharmacy_bill_id, pharmacy_order_id, patient_id,
    amount_cents, payment_method, payment_status, transaction_reference, idempotency_key
  ) values
    ('10000000-0000-4000-8000-000000000681', v_hosp_vv, v_br_vv_main, v_bill_aarav,  v_ord_aarav_done,   v_pat_aarav,  2153, 'CARD', 'SUCCEEDED', 'TXN-VV-DEMO-001', 'idem-vv-pay-001'),
    ('10000000-0000-4000-8000-000000000682', v_hosp_vv, v_br_vv_main, v_bill_sophia, v_ord_sophia_ready, v_pat_sophia, 1260, 'UPI',  'SUCCEEDED', 'TXN-VV-DEMO-002', 'idem-vv-pay-002')
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 7. PRIVATE MEDICAL RECORDS & PATIENT-CONTROLLED CONSENT CHAIN
  -- ---------------------------------------------------------------------------
  insert into public.patient_medical_documents (
    id, hospital_id, branch_id, patient_id, doctor_id, visit_id,
    category, title, file_name, mime_type, file_size_bytes,
    storage_bucket, storage_path, is_private, uploaded_by_uid, uploaded_by_role
  ) values
    (v_doc_aarav_lab,  v_hosp_vv, v_br_vv_main, v_pat_aarav,  v_doc_elena, v_visit_aarav_vv,  'Lab Report',          'Comprehensive Lipid & Metabolic Panel', 'aarav-lipid-2026.pdf', 'application/pdf', 184320, 'private-medical-records', 'demo/hosp-vv/pat-aarav/lipid-2026.pdf',  true, v_pat_aarav_uid,  'patient'),
    (v_doc_aarav_mri,  v_hosp_vv, v_br_vv_main, v_pat_aarav,  v_doc_elena, v_visit_aarav_vv,  'Radiology / Imaging', 'Cardiac Echo & Stress Imaging',         'aarav-echo-2026.pdf',  'application/pdf', 524288, 'private-medical-records', 'demo/hosp-vv/pat-aarav/echo-2026.pdf',   true, v_pat_aarav_uid,  'patient'),
    (v_doc_aarav_rx,   v_hosp_vv, v_br_vv_main, v_pat_aarav,  v_doc_elena, v_visit_aarav_vv,  'Prescription',        'Cardiology Maintenance Rx (Q2)',        'aarav-rx-q2.pdf',      'application/pdf',  96400, 'private-medical-records', 'demo/hosp-vv/pat-aarav/rx-q2.pdf',       true, v_doc_elena_uid,  'doctor'),
    (v_doc_sophia_lab, v_hosp_vv, v_br_vv_main, v_pat_sophia, v_doc_elena, v_visit_sophia_vv, 'Lab Report',          'Thyroid & Electrolyte Panel',           'sophia-lab-2026.pdf',  'application/pdf', 142000, 'private-medical-records', 'demo/hosp-vv/pat-sophia/lab-2026.pdf',   true, v_pat_sophia_uid, 'patient')
  on conflict do nothing;

  -- Consent Chain 1 (Active): Dr. Elena Vance approved for Aarav's 'Lab Report' ONLY (MRI remains hidden)
  -- Consent Chain 2 (Pending): Dr. Marcus Chen awaiting Sophia's approval
  insert into public.document_access_requests (
    id, hospital_id, branch_id, patient_id, doctor_id, department_id, appointment_id,
    requested_categories, reason, status
  ) values
    (v_dreq_aarav_active, v_hosp_vv, v_br_vv_main, v_pat_aarav,  v_doc_elena,  v_dept_vv_card,  v_appt_aarav_vv,  array['Lab Report', 'Prescription'], 'Review baseline lipid trends for statin dosing', 'ACTIVE'),
    (v_dreq_sophia_pend,  v_hosp_vv, v_br_vv_main, v_pat_sophia, v_doc_marcus, v_dept_vv_ortho, null,             array['Lab Report'],                 'Pre-orthopedic clearance lab review',            'PENDING_PATIENT_APPROVAL')
  on conflict do nothing;

  insert into public.document_access_approvals (
    id, request_id, hospital_id, branch_id, patient_id, doctor_id, approved_categories, status
  ) values (
    v_dapp_aarav, v_dreq_aarav_active, v_hosp_vv, v_br_vv_main, v_pat_aarav, v_doc_elena,
    array['Lab Report'], 'APPROVED'
  ) on conflict do nothing;

  insert into public.document_auth_codes (
    id, request_id, approval_id, hospital_id, branch_id, patient_id, doctor_id,
    code_hash, code_salt, code_hint, status, expires_at, used_at
  ) values (
    v_dcode_aarav, v_dreq_aarav_active, v_dapp_aarav, v_hosp_vv, v_br_vv_main, v_pat_aarav, v_doc_elena,
    'demo_sha256_hash_used_code_001', 'demo_salt_001', '48****', 'USED',
    now() + interval '15 minutes', now() - interval '5 minutes'
  ) on conflict do nothing;

  insert into public.document_access_sessions (
    id, request_id, approval_id, auth_code_id, hospital_id, branch_id, patient_id, doctor_id,
    approved_categories, status, expires_at
  ) values (
    v_dsess_aarav, v_dreq_aarav_active, v_dapp_aarav, v_dcode_aarav, v_hosp_vv, v_br_vv_main, v_pat_aarav, v_doc_elena,
    array['Lab Report'], 'ACTIVE', now() + interval '55 minutes'
  ) on conflict do nothing;

  insert into public.document_access_audit_events (
    id, hospital_id, branch_id, patient_id, doctor_id, document_id, request_id, session_id,
    event_type, actor_uid, actor_role, details
  ) values
    ('10000000-0000-4000-8000-000000000751', v_hosp_vv, v_br_vv_main, v_pat_aarav, v_doc_elena, null,            v_dreq_aarav_active, null,          'REQUEST_CREATED',   v_doc_elena_uid, 'doctor',  '{"requestedCategories":["Lab Report","Prescription"]}'::jsonb),
    ('10000000-0000-4000-8000-000000000752', v_hosp_vv, v_br_vv_main, v_pat_aarav, v_doc_elena, null,            v_dreq_aarav_active, v_dsess_aarav, 'SESSION_ACTIVATED', v_pat_aarav_uid, 'patient', '{"approvedCategories":["Lab Report"]}'::jsonb),
    ('10000000-0000-4000-8000-000000000753', v_hosp_vv, v_br_vv_main, v_pat_aarav, v_doc_elena, v_doc_aarav_lab, v_dreq_aarav_active, v_dsess_aarav, 'SIGNED_URL_ISSUED', v_doc_elena_uid, 'doctor',  '{"ttlSeconds":120}'::jsonb)
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 8. INDOOR HOSPITAL NAVIGATION GRAPH (FLOORS, NODES, EDGES & BLE BEACONS)
  -- ---------------------------------------------------------------------------
  insert into public.indoor_floors (id, hospital_id, branch_id, floor_number, floor_name, is_active, created_by_uid)
  values
    (v_fl_vv_g,   v_hosp_vv, v_br_vv_main, 0, 'Brookside Ground Atrium',        true, v_admin_vv_uid),
    (v_fl_vv_2,   v_hosp_vv, v_br_vv_main, 2, 'Brookside Floor 2 — Cardiology', true, v_admin_vv_uid),
    (v_fl_west_g, v_hosp_vv, v_br_vv_west, 0, 'Westlake Outpatient Ground',     true, v_admin_vv_west_uid),
    (v_fl_cc_g,   v_hosp_cc, v_br_cc_main, 0, 'Cedar Crest Main Concourse',     true, v_admin_cc_uid)
  on conflict do nothing;

  insert into public.indoor_navigation_nodes (
    id, hospital_id, branch_id, floor_id, x, y, location_name, location_type, is_public, is_wheelchair_accessible
  ) values
    (v_nd_vv_ent,      v_hosp_vv, v_br_vv_main, v_fl_vv_g,   10.0, 10.0, 'Main Atrium Entrance',     'ENTRANCE',   true, true),
    (v_nd_vv_rec,      v_hosp_vv, v_br_vv_main, v_fl_vv_g,   25.0, 10.0, 'Central Reception Desk',   'RECEPTION',  true, true),
    (v_nd_vv_pharm,    v_hosp_vv, v_br_vv_main, v_fl_vv_g,   42.0, 18.0, 'Brookside 24/7 Pharmacy',  'PHARMACY',   true, true),
    (v_nd_vv_elev_g,   v_hosp_vv, v_br_vv_main, v_fl_vv_g,   30.0, 26.0, 'North Elevator (Ground)',  'ELEVATOR',   true, true),
    (v_nd_vv_elev_2,   v_hosp_vv, v_br_vv_main, v_fl_vv_2,   30.0, 26.0, 'North Elevator (Floor 2)', 'ELEVATOR',   true, true),
    (v_nd_vv_card_201, v_hosp_vv, v_br_vv_main, v_fl_vv_2,   48.0, 26.0, 'Cardiology — Room 201A',   'DEPARTMENT', true, true),
    (v_nd_vv_lab_2,    v_hosp_vv, v_br_vv_main, v_fl_vv_2,   16.0, 34.0, 'Diagnostics Laboratory',   'LABORATORY', true, true),
    (v_nd_west_ent,    v_hosp_vv, v_br_vv_west, v_fl_west_g, 10.0, 10.0, 'Westlake Plaza Entrance',  'ENTRANCE',   true, true),
    (v_nd_west_med,    v_hosp_vv, v_br_vv_west, v_fl_west_g, 28.0, 14.0, 'Internal Medicine Suite',  'DEPARTMENT', true, true),
    (v_nd_cc_ent,      v_hosp_cc, v_br_cc_main, v_fl_cc_g,   12.0, 12.0, 'Heart Pavilion Entrance',  'ENTRANCE',   true, true)
  on conflict do nothing;

  insert into public.indoor_navigation_edges (
    id, hospital_id, branch_id, from_node_id, to_node_id, distance_meters,
    is_wheelchair_accessible, is_floor_transition, transition_type, bidirectional
  ) values
    ('10000000-0000-4000-8000-000000000841', v_hosp_vv, v_br_vv_main, v_nd_vv_ent,    v_nd_vv_rec,      15.0, true, false, 'WALKWAY',  true),
    ('10000000-0000-4000-8000-000000000842', v_hosp_vv, v_br_vv_main, v_nd_vv_rec,    v_nd_vv_pharm,    19.5, true, false, 'WALKWAY',  true),
    ('10000000-0000-4000-8000-000000000843', v_hosp_vv, v_br_vv_main, v_nd_vv_rec,    v_nd_vv_elev_g,   16.8, true, false, 'WALKWAY',  true),
    ('10000000-0000-4000-8000-000000000844', v_hosp_vv, v_br_vv_main, v_nd_vv_elev_g, v_nd_vv_elev_2,    8.0, true, true,  'ELEVATOR', true),
    ('10000000-0000-4000-8000-000000000845', v_hosp_vv, v_br_vv_main, v_nd_vv_elev_2, v_nd_vv_card_201, 18.0, true, false, 'WALKWAY',  true),
    ('10000000-0000-4000-8000-000000000846', v_hosp_vv, v_br_vv_main, v_nd_vv_elev_2, v_nd_vv_lab_2,    16.2, true, false, 'WALKWAY',  true),
    ('10000000-0000-4000-8000-000000000847', v_hosp_vv, v_br_vv_west, v_nd_west_ent,  v_nd_west_med,    18.4, true, false, 'WALKWAY',  true)
  on conflict do nothing;

  insert into public.indoor_positioning_beacons (
    id, hospital_id, branch_id, floor_id, node_id, protocol, hardware_identifier, x, y
  ) values
    ('10000000-0000-4000-8000-000000000861', v_hosp_vv, v_br_vv_main, v_fl_vv_g,   v_nd_vv_ent,      'BLE_IBEACON', 'VV-BLE-001-ATRIUM', 10.0, 10.0),
    ('10000000-0000-4000-8000-000000000862', v_hosp_vv, v_br_vv_main, v_fl_vv_2,   v_nd_vv_card_201, 'BLE_IBEACON', 'VV-BLE-201-CARDIO', 48.0, 26.0),
    ('10000000-0000-4000-8000-000000000863', v_hosp_vv, v_br_vv_west, v_fl_west_g, v_nd_west_ent,    'BLE_IBEACON', 'VW-BLE-001-PLAZA',  10.0, 10.0)
  on conflict do nothing;

  -- ---------------------------------------------------------------------------
  -- 9. SECURITY LOGIN HISTORY & APPEND-ONLY AUDIT LOGS
  -- ---------------------------------------------------------------------------
  insert into public.user_login_history (
    id, user_uid, email, auth_provider, surface, mfa_verified, outcome
  ) values
    ('10000000-0000-4000-8000-000000000901', v_super_uid,     'boinasathvika05@gmail.com',     'password', 'control-center', true,  'SUCCESS'),
    ('10000000-0000-4000-8000-000000000902', v_admin_vv_uid,  'admin@verdantvalley-demo.org',  'password', 'hospital-app',   true,  'SUCCESS'),
    ('10000000-0000-4000-8000-000000000903', v_doc_elena_uid, 'dr.vance@verdantvalley-demo.org','password','hospital-app',   true,  'SUCCESS'),
    ('10000000-0000-4000-8000-000000000904', v_pat_aarav_uid, 'aarav.sharma@patient-demo.org', 'password', 'hospital-app',   false, 'SUCCESS')
  on conflict do nothing;

  insert into public.user_session_revocations (
    user_uid, revoked_before, reason, revoked_by_uid
  ) values (
    v_pat_noah_uid, now() - interval '3 days', 'Care transferred out of Cedar Crest network — prior sessions revoked.', v_admin_cc_uid
  ) on conflict do nothing;

  insert into public.audit_logs (
    id, actor_uid, actor_role, action, target_type, target_id, hospital_id, branch_id, outcome
  ) values
    ('10000000-0000-4000-8000-000000000951', v_super_uid,    'platform_super_admin', 'HOSPITAL_APPROVED',            'hospitals',                      v_hosp_vv::text,        v_hosp_vv, null,         'SUCCESS'),
    ('10000000-0000-4000-8000-000000000952', v_admin_vv_uid, 'hospital_admin',       'PATIENT_REGISTRATION_APPROVED','patient_hospital_registrations', v_reg_aarav_vv::text,   v_hosp_vv, v_br_vv_main, 'SUCCESS'),
    ('10000000-0000-4000-8000-000000000953', v_doc_elena_uid,'doctor',               'MEDICAL_RECORD_SIGNED_URL',    'patient_medical_documents',      v_doc_aarav_lab::text,  v_hosp_vv, v_br_vv_main, 'SUCCESS'),
    ('10000000-0000-4000-8000-000000000954', v_pharm_maya_uid,'pharmacist',          'PHARMACY_ORDER_DISPENSED',     'pharmacy_orders',                v_ord_aarav_done::text, v_hosp_vv, v_br_vv_main, 'SUCCESS')
  on conflict do nothing;
end $$;

commit;
