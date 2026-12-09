/**
 * Waitless Turn — Supabase Backend-Readiness Schema & RPC Blueprint
 *
 * IMPORTANT ARCHITECTURE NOTE:
 * In the current browser prototype, domain logic runs locally via pure TypeScript engines
 * (`medicalRecordsEngine.ts`, `pharmacyEngine.ts`) persisted in localStorage.
 * Client-side browser state is NOT a substitute for server-side Supabase PostgreSQL,
 * Row-Level Security (RLS), private Storage buckets, and Postgres RPC / Edge Functions.
 *
 * This blueprint maps every entity and backend function so Waitless Turn can connect
 * cleanly to Supabase PostgreSQL, Supabase Storage, and Supabase Realtime without redesigning UI flows.
 */

export const SUPABASE_TABLE_MAP = {
  // Module 1: Patient Medical Records & Patient-Controlled Document Access
  patientDocuments: 'patient_documents',
  documentAccessRequests: 'document_access_requests',
  documentAccessApprovals: 'document_access_approvals',
  documentAuthorizationCodes: 'document_authorization_codes',
  documentAccessSessions: 'document_access_sessions',
  documentAccessEvents: 'document_access_events',
  documentAccessLogs: 'document_access_logs',

  // Module 2: Smart Pharmacy Management & Ordering
  pharmacyMedicines: 'pharmacy_medicines',
  pharmacyInventory: 'pharmacy_inventory',
  pharmacyBatches: 'pharmacy_batches',
  pharmacyOrders: 'pharmacy_orders',
  pharmacyOrderItems: 'pharmacy_order_items',
  pharmacyPrescriptions: 'pharmacy_prescriptions',
  pharmacyBills: 'pharmacy_bills',
  pharmacyPayments: 'pharmacy_payments',
  pharmacyDeliveries: 'pharmacy_deliveries',
  pharmacyNotifications: 'pharmacy_notifications',
} as const;

export const SUPABASE_PRIVATE_BUCKETS = {
  medicalRecords: 'private-medical-records',
  pharmacyPrescriptions: 'private-pharmacy-prescriptions',
} as const;

export const SUPABASE_RPC_CONTRACTS = [
  'request_document_access(p_patient_id uuid, p_categories text[], p_reason text, p_appointment_id uuid)',
  'approve_document_access(p_request_id uuid, p_approved_categories text[])',
  'reject_document_access(p_request_id uuid, p_reason text)',
  'generate_authorization_code(p_approval_id uuid)',
  'verify_authorization_code(p_patient_id uuid, p_raw_code text, p_request_id uuid)',
  'retrieve_authorized_documents(p_session_id uuid, p_document_id uuid)',
  'revoke_document_access(p_session_id uuid, p_reason text)',
  'expire_document_sessions()',
] as const;

export const SUPABASE_REALTIME_CHANNELS = {
  patientDocumentRequests: (patientId: string) => `document_access_requests:patient:${patientId}`,
  doctorDocumentSessions: (doctorId: string) => `document_access_sessions:doctor:${doctorId}`,
  pharmacyBranchOrders: (branchId: string) => `pharmacy_orders:branch:${branchId}`,
  patientPharmacyOrders: (patientId: string) => `pharmacy_orders:patient:${patientId}`,
} as const;

/**
 * Reference PostgreSQL DDL & RLS summary for future Supabase migration.
 * Never store service_role keys in frontend code; enforce all checks in Postgres RLS + RPCs.
 */
export const SUPABASE_MIGRATION_BLUEPRINT_SQL = `
-- Private medical documents: readable ONLY by owning patient OR via security-definer RPC after verified session
-- create table patient_documents (
--   id uuid primary key default gen_random_uuid(),
--   patient_id uuid not null references patients(id),
--   hospital_id uuid not null references hospitals(id),
--   branch_id uuid not null references hospital_branches(id),
--   category text not null,
--   title text not null,
--   document_date date not null,
--   storage_path text not null unique,
--   mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png')),
--   file_size_bytes integer not null check (file_size_bytes <= 10485760),
--   uploaded_by_id uuid not null,
--   uploaded_by_role text not null,
--   created_at timestamptz not null default now()
-- );
--
-- Document authorization codes: stores ONLY salted SHA-256 hash (code_hash), never plaintext!
-- create table document_authorization_codes (
--   id uuid primary key default gen_random_uuid(),
--   request_id uuid not null references document_access_requests(id),
--   approval_id uuid not null references document_access_approvals(id),
--   patient_id uuid not null,
--   doctor_id uuid not null,
--   hospital_id uuid not null,
--   branch_id uuid not null,
--   code_hash text not null,
--   code_salt text not null,
--   expires_at timestamptz not null,
--   used_at timestamptz,
--   revoked_at timestamptz,
--   status text not null default 'ACTIVE'
-- );
--
-- Append-only audit events: REVOKE UPDATE, DELETE ON document_access_events FROM authenticated;
-- Storage buckets 'private-medical-records' and 'private-pharmacy-prescriptions' MUST be private (public = false)
-- and served ONLY via short-lived signed URLs issued after verify_authorization_code() / pharmacist role check.
`.trim();
