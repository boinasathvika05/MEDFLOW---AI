-- =============================================================================
-- MediFlow AI — Read-Only Data-Integrity Preflight for Migration 007
-- File: supabase/scripts/preflight_migration_007.sql
--
-- PURPOSE:
--   Run BEFORE applying 007_mediflow_rls_fk_and_schema_hardening.sql.
--   Strictly READ-ONLY: NEVER deletes, updates, or mutates existing records.
--
-- PASS CRITERIA:
--   Checks 1–12 MUST return violation_count = 0 before applying Migration 007.
--   Check 13 is an operational compatibility audit identifying active doctors
--   who lack an approved hospital/branch membership matching their doctor row.
-- =============================================================================

SELECT '01_pg_version_lt_15' AS check_name,
       CASE WHEN current_setting('server_version_num')::int < 150000 THEN 1 ELSE 0 END AS violation_count,
       'BLOCKING: Column-scoped ON DELETE SET NULL (col) requires PostgreSQL 15+.' AS severity_note
UNION ALL
SELECT '02_hospital_memberships_active_status_conflict',
       count(*)::int,
       'BLOCKING: active=true while membership_status <> APPROVED or revoked_at IS NOT NULL.'
FROM public.hospital_memberships
WHERE active = true
  AND (membership_status IS DISTINCT FROM 'APPROVED' OR revoked_at IS NOT NULL)
UNION ALL
SELECT '03_hospital_memberships_cross_hospital_branch',
       count(*)::int,
       'BLOCKING: hospital_memberships.branch_id does not belong to hospital_memberships.hospital_id.'
FROM public.hospital_memberships hm
LEFT JOIN public.hospital_branches hb
  ON hb.id = hm.branch_id
 AND hb.hospital_id = hm.hospital_id
WHERE hm.branch_id IS NOT NULL
  AND hb.id IS NULL
UNION ALL
SELECT '04_hospital_promotions_cross_hospital_branch',
       count(*)::int,
       'BLOCKING: hospital_promotions.branch_id does not belong to hospital_promotions.hospital_id.'
FROM public.hospital_promotions hp
LEFT JOIN public.hospital_branches hb
  ON hb.id = hp.branch_id
 AND hb.hospital_id = hp.hospital_id
WHERE hp.branch_id IS NOT NULL
  AND hb.id IS NULL
UNION ALL
SELECT '05_pharmacy_order_items_cross_tenant_inventory',
       count(*)::int,
       'BLOCKING: pharmacy_order_items.inventory_item_id does not match (hospital_id, branch_id).'
FROM public.pharmacy_order_items poi
LEFT JOIN public.pharmacy_inventory_items pii
  ON pii.id = poi.inventory_item_id
 AND pii.hospital_id = poi.hospital_id
 AND pii.branch_id = poi.branch_id
WHERE poi.inventory_item_id IS NOT NULL
  AND pii.id IS NULL
UNION ALL
SELECT '06_document_access_approvals_request_mismatch',
       count(*)::int,
       'BLOCKING: document_access_approvals tenant tuple disagrees with parent document_access_requests.'
FROM public.document_access_approvals a
LEFT JOIN public.document_access_requests r
  ON r.id = a.request_id
 AND r.hospital_id = a.hospital_id
 AND r.branch_id = a.branch_id
 AND r.patient_id = a.patient_id
 AND r.doctor_id = a.doctor_id
WHERE r.id IS NULL
UNION ALL
SELECT '07_document_auth_codes_approval_mismatch',
       count(*)::int,
       'BLOCKING: document_auth_codes tenant tuple disagrees with parent document_access_approvals.'
FROM public.document_auth_codes c
LEFT JOIN public.document_access_approvals a
  ON a.id = c.approval_id
 AND a.request_id = c.request_id
 AND a.hospital_id = c.hospital_id
 AND a.branch_id = c.branch_id
 AND a.patient_id = c.patient_id
 AND a.doctor_id = c.doctor_id
WHERE a.id IS NULL
UNION ALL
SELECT '08_document_access_sessions_auth_code_mismatch',
       count(*)::int,
       'BLOCKING: document_access_sessions tenant tuple disagrees with parent document_auth_codes.'
FROM public.document_access_sessions s
LEFT JOIN public.document_auth_codes c
  ON c.id = s.auth_code_id
 AND c.approval_id = s.approval_id
 AND c.request_id = s.request_id
 AND c.hospital_id = s.hospital_id
 AND c.branch_id = s.branch_id
 AND c.patient_id = s.patient_id
 AND c.doctor_id = s.doctor_id
WHERE c.id IS NULL
UNION ALL
SELECT '09_document_access_audit_events_branch_mismatch',
       count(*)::int,
       'BLOCKING: document_access_audit_events.branch_id does not belong to hospital_id.'
FROM public.document_access_audit_events e
LEFT JOIN public.hospital_branches hb
  ON hb.id = e.branch_id
 AND hb.hospital_id = e.hospital_id
WHERE e.branch_id IS NOT NULL
  AND hb.id IS NULL
UNION ALL
SELECT '10_document_access_audit_events_doctor_mismatch',
       count(*)::int,
       'BLOCKING: document_access_audit_events.doctor_id does not belong to hospital_id.'
FROM public.document_access_audit_events e
LEFT JOIN public.doctors d
  ON d.id = e.doctor_id
 AND d.hospital_id = e.hospital_id
WHERE e.doctor_id IS NOT NULL
  AND d.id IS NULL
UNION ALL
SELECT '11_document_access_audit_events_document_mismatch',
       count(*)::int,
       'BLOCKING: document_access_audit_events.document_id does not belong to hospital_id.'
FROM public.document_access_audit_events e
LEFT JOIN public.patient_medical_documents pmd
  ON pmd.id = e.document_id
 AND pmd.hospital_id = e.hospital_id
WHERE e.document_id IS NOT NULL
  AND pmd.id IS NULL
UNION ALL
SELECT '12_document_access_audit_events_request_or_session_mismatch',
       (
         (SELECT count(*) FROM public.document_access_audit_events e
          LEFT JOIN public.document_access_requests r
            ON r.id = e.request_id AND r.hospital_id = e.hospital_id
          WHERE e.request_id IS NOT NULL AND r.id IS NULL)
         +
         (SELECT count(*) FROM public.document_access_audit_events e
          LEFT JOIN public.document_access_sessions s
            ON s.id = e.session_id AND s.hospital_id = e.hospital_id
          WHERE e.session_id IS NOT NULL AND s.id IS NULL)
       )::int,
       'BLOCKING: document_access_audit_events request_id or session_id does not belong to hospital_id.'
UNION ALL
SELECT '13_active_doctors_without_approved_branch_membership',
       count(*)::int,
       'ADVISORY: Active doctors with user_uid lacking approved branch membership will lose direct RLS doctor access after 007.'
FROM public.doctors d
WHERE d.active = true
  AND d.user_uid IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.hospital_memberships hm
    JOIN public.user_profiles up ON up.firebase_uid = hm.user_uid
    WHERE hm.user_uid = d.user_uid
      AND hm.hospital_id = d.hospital_id
      AND hm.role = 'doctor'
      AND hm.active = true
      AND hm.membership_status = 'APPROVED'
      AND hm.revoked_at IS NULL
      AND up.active = true
      AND (hm.all_branches_access = true OR hm.branch_id = d.branch_id)
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.user_branch_memberships ubm
    JOIN public.user_profiles up ON up.firebase_uid = ubm.user_uid
    WHERE ubm.user_uid = d.user_uid
      AND ubm.hospital_id = d.hospital_id
      AND ubm.branch_id = d.branch_id
      AND ubm.role = 'doctor'
      AND ubm.active = true
      AND ubm.membership_status = 'APPROVED'
      AND ubm.revoked_at IS NULL
      AND up.active = true
  )
ORDER BY check_name;
