import type { SupabaseClient } from '@supabase/supabase-js';
import { IS_DEMO_MODE, getTodayISO, getOffsetDateISO } from '../data/seedData';
import { supabaseClient } from '../lib/supabase';

// =============================================================================
// Waitless Turn — Schema-Compliant Mock Database Objects for Supabase Population
// Matches Migrations 001–007 (exact column names, CHECK constraints & composite FKs)
// =============================================================================

export interface DemoHospitalRow {
  id: string;
  mediflow_reg_number: string;
  legal_name: string;
  display_name: string;
  hospital_type: string;
  government_reg_number: string;
  registration_authority: string;
  address: string;
  state: string;
  district: string;
  pin_code: string;
  official_email: string;
  official_phone: string;
  onboarding_status: 'APPROVED';
  operational_active: boolean;
  logo_storage_bucket: string;
  logo_storage_path: string;
}

export interface DemoBranchRow {
  id: string;
  hospital_id: string;
  branch_code: string;
  name: string;
  address: string;
  city: string;
  phone: string;
  opd_hours: string;
  emergency_hours: string;
  active: boolean;
}

export interface DemoDepartmentRow {
  id: string;
  hospital_id: string;
  branch_id: string;
  code: string;
  name: string;
  floor: string;
  wing: string;
  active: boolean;
}

export interface DemoDoctorRow {
  id: string;
  hospital_id: string;
  branch_id: string;
  department_id: string;
  full_name: string;
  email: string;
  phone: string;
  specialization: string;
  license_number: string;
  room_number: string;
  active: boolean;
}

export interface DemoStaffRow {
  id: string;
  hospital_id: string;
  branch_id: string;
  department_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  staff_role: string;
  shift: string;
  active: boolean;
}

export interface DemoPatientRow {
  id: string;
  full_name: string;
  date_of_birth: string;
  gender: 'Female' | 'Male' | 'Non-binary';
  phone: string;
  email: string;
  emergency_contact: string;
  preferred_language: string;
  consent_notifications: boolean;
  consent_data_sharing: boolean;
  active: boolean;
  avatar_storage_bucket: string | null;
  avatar_storage_path: string | null;
}

export interface DemoPatientRegistrationRow {
  id: string;
  patient_id: string;
  hospital_id: string;
  primary_branch_id: string;
  hospital_mrn: string;
  registration_status: 'APPROVED' | 'PENDING' | 'REVOKED';
  active: boolean;
  decision_reason: string;
}

export interface DemoAppointmentRow {
  id: string;
  hospital_id: string;
  branch_id: string;
  department_id: string;
  doctor_id: string;
  patient_id: string;
  patient_registration_id: string;
  booking_code: string;
  appointment_date: string;
  time_slot: string;
  status: 'confirmed' | 'checked-in' | 'in-consultation' | 'completed';
  reason: string;
}

// Deterministic UUIDs aligned with supabase/scripts/seed_demo_workflow.sql
const HOSP_VV = '10000000-0000-4000-8000-000000000001';
const HOSP_CC = '10000000-0000-4000-8000-000000000002';

const BR_VV_MAIN = '10000000-0000-4000-8000-000000000011';
const BR_VV_WEST = '10000000-0000-4000-8000-000000000012';
const BR_CC_MAIN = '10000000-0000-4000-8000-000000000021';

const DEPT_VV_CARD = '10000000-0000-4000-8000-000000000101';
const DEPT_VV_ORTHO = '10000000-0000-4000-8000-000000000102';
const DEPT_VV_WEST_MED = '10000000-0000-4000-8000-000000000103';
const DEPT_CC_CARD = '10000000-0000-4000-8000-000000000104';

const DOC_ELENA = '10000000-0000-4000-8000-000000000201';
const DOC_MARCUS = '10000000-0000-4000-8000-000000000202';
const DOC_PRIYA = '10000000-0000-4000-8000-000000000203';
const DOC_KELLER = '10000000-0000-4000-8000-000000000204';

const PAT_AARAV = '10000000-0000-4000-8000-000000000301';
const PAT_SOPHIA = '10000000-0000-4000-8000-000000000302';
const PAT_LIAM = '10000000-0000-4000-8000-000000000303';
const PAT_MEERA = '10000000-0000-4000-8000-000000000304';

const REG_AARAV_VV = '10000000-0000-4000-8000-000000000311';
const REG_AARAV_CC = '10000000-0000-4000-8000-000000000312';
const REG_SOPHIA_VV = '10000000-0000-4000-8000-000000000313';
const REG_LIAM_VV = '10000000-0000-4000-8000-000000000314';
const REG_MEERA_VV_PEND = '10000000-0000-4000-8000-000000000315';

export const DEMO_HOSPITALS: DemoHospitalRow[] = [
  {
    id: HOSP_VV,
    mediflow_reg_number: 'MFH-2026-000101',
    legal_name: 'Verdant Valley Healthcare Systems LLC',
    display_name: 'Verdant Valley Medical Center',
    hospital_type: 'Multi-Specialty Tertiary Hospital',
    government_reg_number: 'OR-HOSP-2019-44812',
    registration_authority: 'Oregon Health Authority',
    address: '420 Cedar Grove Avenue, Brookside District',
    state: 'Oregon',
    district: 'Multnomah',
    pin_code: '97205',
    official_email: 'operations@verdantvalley-demo.org',
    official_phone: '+1-503-555-0194',
    onboarding_status: 'APPROVED',
    operational_active: true,
    logo_storage_bucket: 'hospital-assets',
    logo_storage_path: 'verdant-valley/brand/logo-primary.png',
  },
  {
    id: HOSP_CC,
    mediflow_reg_number: 'MFH-2026-000102',
    legal_name: 'Cedar Crest Specialty Institute Inc.',
    display_name: 'Cedar Crest Heart & Ortho Institute',
    hospital_type: 'Specialty Cardiac & Orthopedic Hospital',
    government_reg_number: 'OR-SPEC-2021-88904',
    registration_authority: 'Oregon Health Authority',
    address: '850 Hawthorne Medical Plaza',
    state: 'Oregon',
    district: 'Multnomah',
    pin_code: '97214',
    official_email: 'care@cedarcrest-demo.org',
    official_phone: '+1-503-555-0288',
    onboarding_status: 'APPROVED',
    operational_active: true,
    logo_storage_bucket: 'hospital-assets',
    logo_storage_path: 'cedar-crest/brand/logo-primary.png',
  },
];

export const DEMO_BRANCHES: DemoBranchRow[] = [
  {
    id: BR_VV_MAIN,
    hospital_id: HOSP_VV,
    branch_code: 'VV-MAIN',
    name: 'Brookside Main Campus',
    address: '420 Cedar Grove Ave',
    city: 'Portland, OR',
    phone: '+1-503-555-0194',
    opd_hours: 'Mon-Sat 08:00-20:00',
    emergency_hours: '24/7 Trauma Pavilion',
    active: true,
  },
  {
    id: BR_VV_WEST,
    hospital_id: HOSP_VV,
    branch_code: 'VV-WEST',
    name: 'Westlake Outpatient Annex',
    address: '1180 Westlake Commons Pkwy',
    city: 'Portland, OR',
    phone: '+1-503-555-0244',
    opd_hours: 'Mon-Fri 08:30-18:30',
    emergency_hours: 'Urgent Care 08:00-22:00',
    active: true,
  },
  {
    id: BR_CC_MAIN,
    hospital_id: HOSP_CC,
    branch_code: 'CC-MAIN',
    name: 'Cedar Crest Heart Pavilion',
    address: '850 Hawthorne Medical Plz',
    city: 'Portland, OR',
    phone: '+1-503-555-0288',
    opd_hours: 'Mon-Sat 07:30-19:00',
    emergency_hours: '24/7 Cardiac ER',
    active: true,
  },
];

export const DEMO_DEPARTMENTS: DemoDepartmentRow[] = [
  {
    id: DEPT_VV_CARD,
    hospital_id: HOSP_VV,
    branch_id: BR_VV_MAIN,
    code: 'CARD',
    name: 'Cardiology & Vascular Care',
    floor: 'Floor 2',
    wing: 'North Pavilion',
    active: true,
  },
  {
    id: DEPT_VV_ORTHO,
    hospital_id: HOSP_VV,
    branch_id: BR_VV_MAIN,
    code: 'ORTH',
    name: 'Orthopedics & Sports Med',
    floor: 'Floor 2',
    wing: 'East OPD Tower',
    active: true,
  },
  {
    id: DEPT_VV_WEST_MED,
    hospital_id: HOSP_VV,
    branch_id: BR_VV_WEST,
    code: 'IMED',
    name: 'Internal Medicine OPD',
    floor: 'Ground',
    wing: 'Westlake Wing',
    active: true,
  },
  {
    id: DEPT_CC_CARD,
    hospital_id: HOSP_CC,
    branch_id: BR_CC_MAIN,
    code: 'CSRG',
    name: 'Interventional Cardiology',
    floor: 'Floor 1',
    wing: 'Heart Pavilion',
    active: true,
  },
];

export const DEMO_DOCTORS: DemoDoctorRow[] = [
  {
    id: DOC_ELENA,
    hospital_id: HOSP_VV,
    branch_id: BR_VV_MAIN,
    department_id: DEPT_VV_CARD,
    full_name: 'Dr. Elena Vance',
    email: 'dr.vance@verdantvalley-demo.org',
    phone: '+1-503-555-0121',
    specialization: 'Interventional Cardiology',
    license_number: 'OR-MD-77101',
    room_number: '201A',
    active: true,
  },
  {
    id: DOC_MARCUS,
    hospital_id: HOSP_VV,
    branch_id: BR_VV_MAIN,
    department_id: DEPT_VV_ORTHO,
    full_name: 'Dr. Marcus Chen',
    email: 'dr.chen@verdantvalley-demo.org',
    phone: '+1-503-555-0122',
    specialization: 'Orthopedic Surgery',
    license_number: 'OR-MD-77102',
    room_number: '208B',
    active: true,
  },
  {
    id: DOC_PRIYA,
    hospital_id: HOSP_VV,
    branch_id: BR_VV_WEST,
    department_id: DEPT_VV_WEST_MED,
    full_name: 'Dr. Priya Nair',
    email: 'dr.nair@verdantvalley-demo.org',
    phone: '+1-503-555-0123',
    specialization: 'Internal Medicine',
    license_number: 'OR-MD-77103',
    room_number: 'W-104',
    active: true,
  },
  {
    id: DOC_KELLER,
    hospital_id: HOSP_CC,
    branch_id: BR_CC_MAIN,
    department_id: DEPT_CC_CARD,
    full_name: 'Dr. Hannah Keller',
    email: 'dr.keller@cedarcrest-demo.org',
    phone: '+1-503-555-0221',
    specialization: 'Electrophysiology',
    license_number: 'OR-MD-88201',
    room_number: 'C-110',
    active: true,
  },
];

export const DEMO_STAFF: DemoStaffRow[] = [
  {
    id: '10000000-0000-4000-8000-000000000251',
    hospital_id: HOSP_VV,
    branch_id: BR_VV_MAIN,
    department_id: null,
    full_name: 'Rachel Kim',
    email: 'reception.main@verdantvalley-demo.org',
    phone: '+1-503-555-0110',
    staff_role: 'Receptionist',
    shift: 'Morning',
    active: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000252',
    hospital_id: HOSP_VV,
    branch_id: BR_VV_MAIN,
    department_id: null,
    full_name: 'Maya Lin, PharmD',
    email: 'maya.lin@verdantvalley-demo.org',
    phone: '+1-503-555-0131',
    staff_role: 'Pharmacist',
    shift: 'Morning',
    active: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000253',
    hospital_id: HOSP_VV,
    branch_id: BR_VV_WEST,
    department_id: null,
    full_name: 'David Brooks, RPh',
    email: 'david.brooks@verdantvalley-demo.org',
    phone: '+1-503-555-0132',
    staff_role: 'Pharmacist',
    shift: 'Afternoon',
    active: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000254',
    hospital_id: HOSP_CC,
    branch_id: BR_CC_MAIN,
    department_id: null,
    full_name: 'Ananya Rao, PharmD',
    email: 'pharmacy@cedarcrest-demo.org',
    phone: '+1-503-555-0231',
    staff_role: 'Pharmacist',
    shift: 'Morning',
    active: true,
  },
];

export const DEMO_PATIENTS: DemoPatientRow[] = [
  {
    id: PAT_AARAV,
    full_name: 'Aarav Sharma',
    date_of_birth: '1988-04-14',
    gender: 'Male',
    phone: '+1-503-555-0901',
    email: 'aarav.sharma@patient-demo.org',
    emergency_contact: '+1-503-555-1901',
    preferred_language: 'English',
    consent_notifications: true,
    consent_data_sharing: true,
    active: true,
    avatar_storage_bucket: 'patient-avatars',
    avatar_storage_path: 'demo/aarav/avatar.png',
  },
  {
    id: PAT_SOPHIA,
    full_name: 'Sophia Alvarez',
    date_of_birth: '1993-09-22',
    gender: 'Female',
    phone: '+1-503-555-0902',
    email: 'sophia.alvarez@patient-demo.org',
    emergency_contact: '+1-503-555-1902',
    preferred_language: 'English',
    consent_notifications: true,
    consent_data_sharing: true,
    active: true,
    avatar_storage_bucket: 'patient-avatars',
    avatar_storage_path: 'demo/sophia/avatar.png',
  },
  {
    id: PAT_LIAM,
    full_name: "Liam O'Connor",
    date_of_birth: '1979-11-03',
    gender: 'Male',
    phone: '+1-503-555-0903',
    email: 'liam.oconnor@patient-demo.org',
    emergency_contact: '+1-503-555-1903',
    preferred_language: 'English',
    consent_notifications: true,
    consent_data_sharing: true,
    active: true,
    avatar_storage_bucket: null,
    avatar_storage_path: null,
  },
  {
    id: PAT_MEERA,
    full_name: 'Meera Patel',
    date_of_birth: '1996-02-19',
    gender: 'Female',
    phone: '+1-503-555-0904',
    email: 'meera.patel@patient-demo.org',
    emergency_contact: '+1-503-555-1904',
    preferred_language: 'English',
    consent_notifications: true,
    consent_data_sharing: false,
    active: true,
    avatar_storage_bucket: null,
    avatar_storage_path: null,
  },
];

export const DEMO_PATIENT_REGISTRATIONS: DemoPatientRegistrationRow[] = [
  {
    id: REG_AARAV_VV,
    patient_id: PAT_AARAV,
    hospital_id: HOSP_VV,
    primary_branch_id: BR_VV_MAIN,
    hospital_mrn: 'MRN-VV-1001',
    registration_status: 'APPROVED',
    active: true,
    decision_reason: 'Verified government ID & insurance.',
  },
  {
    id: REG_AARAV_CC,
    patient_id: PAT_AARAV,
    hospital_id: HOSP_CC,
    primary_branch_id: BR_CC_MAIN,
    hospital_mrn: 'MRN-CC-2001',
    registration_status: 'APPROVED',
    active: true,
    decision_reason: 'Secondary cardiac consult referral.',
  },
  {
    id: REG_SOPHIA_VV,
    patient_id: PAT_SOPHIA,
    hospital_id: HOSP_VV,
    primary_branch_id: BR_VV_MAIN,
    hospital_mrn: 'MRN-VV-1002',
    registration_status: 'APPROVED',
    active: true,
    decision_reason: 'Approved by Brookside Hospital Admin.',
  },
  {
    id: REG_LIAM_VV,
    patient_id: PAT_LIAM,
    hospital_id: HOSP_VV,
    primary_branch_id: BR_VV_WEST,
    hospital_mrn: 'MRN-VV-1003',
    registration_status: 'APPROVED',
    active: true,
    decision_reason: 'Approved for Westlake Outpatient Annex.',
  },
  {
    id: REG_MEERA_VV_PEND,
    patient_id: PAT_MEERA,
    hospital_id: HOSP_VV,
    primary_branch_id: BR_VV_MAIN,
    hospital_mrn: 'MRN-VV-1004',
    registration_status: 'PENDING',
    active: false,
    decision_reason: 'Awaiting Hospital Admin verification.',
  },
];

export function createDemoAppointments(): DemoAppointmentRow[] {
  const today = getTodayISO();
  const inTwoDays = getOffsetDateISO(2);
  return [
    {
      id: '10000000-0000-4000-8000-000000000401',
      hospital_id: HOSP_VV,
      branch_id: BR_VV_MAIN,
      department_id: DEPT_VV_CARD,
      doctor_id: DOC_ELENA,
      patient_id: PAT_AARAV,
      patient_registration_id: REG_AARAV_VV,
      booking_code: 'BK-VV-2026-001',
      appointment_date: today,
      time_slot: '09:00',
      status: 'completed',
      reason: 'Quarterly hypertension & ECG follow-up',
    },
    {
      id: '10000000-0000-4000-8000-000000000402',
      hospital_id: HOSP_VV,
      branch_id: BR_VV_MAIN,
      department_id: DEPT_VV_CARD,
      doctor_id: DOC_ELENA,
      patient_id: PAT_SOPHIA,
      patient_registration_id: REG_SOPHIA_VV,
      booking_code: 'BK-VV-2026-002',
      appointment_date: today,
      time_slot: '10:00',
      status: 'in-consultation',
      reason: 'Palpitations & lipid panel review',
    },
    {
      id: '10000000-0000-4000-8000-000000000403',
      hospital_id: HOSP_VV,
      branch_id: BR_VV_WEST,
      department_id: DEPT_VV_WEST_MED,
      doctor_id: DOC_PRIYA,
      patient_id: PAT_LIAM,
      patient_registration_id: REG_LIAM_VV,
      booking_code: 'BK-VV-2026-003',
      appointment_date: today,
      time_slot: '10:30',
      status: 'checked-in',
      reason: 'HbA1c medication titration',
    },
    {
      id: '10000000-0000-4000-8000-000000000404',
      hospital_id: HOSP_CC,
      branch_id: BR_CC_MAIN,
      department_id: DEPT_CC_CARD,
      doctor_id: DOC_KELLER,
      patient_id: PAT_AARAV,
      patient_registration_id: REG_AARAV_CC,
      booking_code: 'BK-CC-2026-004',
      appointment_date: inTwoDays,
      time_slot: '11:00',
      status: 'confirmed',
      reason: 'Electrophysiology second opinion',
    },
  ];
}

export const DEMO_APPOINTMENTS: DemoAppointmentRow[] = createDemoAppointments();

export const DEMO_DATABASE_OBJECTS = {
  hospitals: DEMO_HOSPITALS,
  branches: DEMO_BRANCHES,
  departments: DEMO_DEPARTMENTS,
  doctors: DEMO_DOCTORS,
  staff: DEMO_STAFF,
  patients: DEMO_PATIENTS,
  patientRegistrations: DEMO_PATIENT_REGISTRATIONS,
  appointments: DEMO_APPOINTMENTS,
};

export interface TableSeedResult {
  table: string;
  attempted: number;
  ok: boolean;
  error?: string;
}

export interface PopulateDemoSupabaseReport {
  ok: boolean;
  message: string;
  results: TableSeedResult[];
}

/**
 * Idempotently populates the mock demo dataset into Supabase in strict foreign-key order.
 * Strictly gated behind VITE_ENABLE_DEMO_MODE === 'true'.
 * Uses ON CONFLICT (id) DO NOTHING (ignoreDuplicates: true) so existing records are never overwritten.
 */
export async function populateDemoDataInSupabase(
  client: SupabaseClient | null = supabaseClient
): Promise<PopulateDemoSupabaseReport> {
  if (!IS_DEMO_MODE) {
    return {
      ok: false,
      message: 'Supabase demo population is disabled unless VITE_ENABLE_DEMO_MODE is set to "true".',
      results: [],
    };
  }

  if (!client) {
    return {
      ok: false,
      message:
        'Supabase client is not configured (set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY). Local demo data remains active.',
      results: [],
    };
  }

  const steps: Array<{ table: string; rows: Record<string, unknown>[] }> = [
    { table: 'hospitals', rows: DEMO_HOSPITALS as unknown as Record<string, unknown>[] },
    { table: 'hospital_branches', rows: DEMO_BRANCHES as unknown as Record<string, unknown>[] },
    { table: 'departments', rows: DEMO_DEPARTMENTS as unknown as Record<string, unknown>[] },
    { table: 'doctors', rows: DEMO_DOCTORS as unknown as Record<string, unknown>[] },
    { table: 'staff', rows: DEMO_STAFF as unknown as Record<string, unknown>[] },
    { table: 'patients', rows: DEMO_PATIENTS as unknown as Record<string, unknown>[] },
    {
      table: 'patient_hospital_registrations',
      rows: DEMO_PATIENT_REGISTRATIONS as unknown as Record<string, unknown>[],
    },
    {
      table: 'appointments',
      rows: createDemoAppointments() as unknown as Record<string, unknown>[],
    },
  ];

  const results: TableSeedResult[] = [];
  for (const step of steps) {
    const { error } = await client
      .from(step.table)
      .upsert(step.rows, { onConflict: 'id', ignoreDuplicates: true });

    if (error) {
      results.push({
        table: step.table,
        attempted: step.rows.length,
        ok: false,
        error: error.message,
      });
      const rlsHint =
        error.code === '42501'
          ? ' RLS prevented browser-level inserts — run supabase/scripts/seed_demo_workflow.sql in Supabase SQL Editor or use an authorized admin session.'
          : '';
      return {
        ok: false,
        message: `Stopped at ${step.table}: ${error.message}.${rlsHint}`,
        results,
      };
    }

    results.push({
      table: step.table,
      attempted: step.rows.length,
      ok: true,
    });
  }

  const totalRows = results.reduce((sum, r) => sum + r.attempted, 0);
  return {
    ok: true,
    message: `Populated ${totalRows} connected demo records across ${results.length} Supabase tables.`,
    results,
  };
}
