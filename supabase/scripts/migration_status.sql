-- MediFlow AI: which migrations are applied? Run in the Supabase SQL editor (read-only).
-- Each row checks a marker object created by that migration. Run the first migration
-- showing APPLIED = false, then every later one, in order (or paste ALL_MIGRATIONS_001_to_010.sql).
select * from (values
  ('001', 'phase1 schema',            to_regclass('public.hospitals') is not null),
  ('002', 'clinical operations',      to_regclass('public.appointments') is not null),
  ('003', 'pharmacy + records',       to_regclass('public.doc_access_approvals') is not null or exists (select 1 from pg_indexes where indexname='idx_doc_access_req_patient_status')),
  ('004', 'RLS + transactional ops',  exists (select 1 from pg_policies where schemaname='public' and tablename='appointments')),
  ('005', 'enterprise expansion',     exists (select 1 from pg_constraint where conname='uq_hospital_branches_hospital_id_id') and exists (select 1 from information_schema.columns where table_schema='public' and column_name='branch_id' and table_name='appointments')),
  ('006', 'patient reg. approval',    exists (select 1 from information_schema.columns where table_schema='public' and column_name='registration_status')),
  ('007', 'RLS/FK hardening',         exists (select 1 from pg_constraint where conname='chk_hospital_memberships_active_requires_approved')),
  ('008', 'anon lockdown',            not has_table_privilege('anon','public.audit_logs','select')),
  ('009', 'audit hash chain',         exists (select 1 from pg_proc where proname='verify_audit_log_chain') and exists (select 1 from information_schema.columns where table_name='audit_logs' and column_name='entry_hash')),
  ('010', 'grants + audit fix',       to_regclass('public.user_session_revocations') is not null and exists (select 1 from pg_trigger where tgname='trg_audit_logs_hash_chain'))
) as t(migration, name, applied)
order by migration;
