import { UserRole } from '../types/mediflow';
import { PLATFORM_SUPER_ADMIN_EMAIL } from '../services/rbacPolicy';

export interface DemoAccountCredential {
  id: string;
  role: UserRole;
  portalLabel: string;
  name: string;
  subtitle: string;
  email: string;
  password: string;
  phone?: string;
  branchLabel: string;
  accentBg: string;
  accentText: string;
}

export interface DemoWorkflowStep {
  stepNumber: number;
  role: UserRole;
  accountId: string;
  title: string;
  actorName: string;
  portalBadge: string;
  actionSummary: string;
  tryNextHint: string;
}

export const DEMO_ACCOUNTS: DemoAccountCredential[] = [
  {
    id: 'demo-super-admin',
    role: 'super-admin',
    portalLabel: 'Platform Super Admin',
    name: 'Waitless Turn Platform Owner',
    subtitle: 'Global Governance · Hospital Approvals & Audit Logs',
    email: PLATFORM_SUPER_ADMIN_EMAIL || 'platform.demo@waitlessturn.test',
    password: 'DemoModeEnabled',
    branchLabel: 'All Hospitals (Platform)',
    accentBg: 'bg-slate-900',
    accentText: 'text-white',
  },
  {
    id: 'demo-admin-main',
    role: 'admin',
    portalLabel: 'Hospital Admin',
    name: 'Elena Rostova',
    subtitle: 'Verdant Valley Medical Center · Command Center',
    email: 'admin@verdantvalley-demo.org',
    password: 'AdminDemo2026',
    branchLabel: 'Brookside Main & Westside',
    accentBg: 'bg-[#EFF6FF]',
    accentText: 'text-[#1D4ED8]',
  },
  {
    id: 'demo-reception-main',
    role: 'receptionist',
    portalLabel: 'Receptionist',
    name: 'Rachel Alvarez',
    subtitle: 'Front Desk Check-In, Walk-Ins & Appointments',
    email: 'rachel.a@verdantvalley-demo.org',
    password: 'ReceptionDemo2026',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#F0FDF4]',
    accentText: 'text-[#15803D]',
  },
  {
    id: 'demo-reception-west',
    role: 'receptionist',
    portalLabel: 'Receptionist',
    name: 'Sonia Verma',
    subtitle: 'Westside Outpatient Front Desk',
    email: 'sonia.v@verdantvalley-demo.org',
    password: 'ReceptionDemo2026',
    branchLabel: 'Westside Outpatient Annex',
    accentBg: 'bg-[#F0FDF4]',
    accentText: 'text-[#15803D]',
  },
  {
    id: 'demo-doctor-cardio',
    role: 'doctor',
    portalLabel: 'Doctor',
    name: 'Dr. Meera Sharma',
    subtitle: 'Cardiology · Suite 204 · Live Queue (A-019..A-024)',
    email: 'meera.sharma@verdantvalley-demo.org',
    password: 'DoctorDemo2026',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#ECFDF5]',
    accentText: 'text-[#0F7655]',
  },
  {
    id: 'demo-doctor-gen',
    role: 'doctor',
    portalLabel: 'Doctor',
    name: 'Dr. Clara Lindholm',
    subtitle: 'Internal & Family Medicine · Suite 108',
    email: 'clara.lindholm@verdantvalley-demo.org',
    password: 'DoctorDemo2026',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#ECFDF5]',
    accentText: 'text-[#0F7655]',
  },
  {
    id: 'demo-doctor-derm',
    role: 'doctor',
    portalLabel: 'Doctor',
    name: 'Dr. Rohan Kulkarni',
    subtitle: 'Dermatology · Suite 218',
    email: 'rohan.kulkarni@verdantvalley-demo.org',
    password: 'DoctorDemo2026',
    branchLabel: 'Westside Outpatient Annex',
    accentBg: 'bg-[#ECFDF5]',
    accentText: 'text-[#0F7655]',
  },
  {
    id: 'demo-pharmacist-main',
    role: 'pharmacist',
    portalLabel: 'Pharmacist',
    name: 'Verdant Central Pharmacy',
    subtitle: 'Prescription Verification, Stock & Billing (RX-1001)',
    email: 'pharmacy.main@verdantvalley-demo.org',
    password: 'PharmacyDemo2026',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#FAF5FF]',
    accentText: 'text-[#7E22CE]',
  },
  {
    id: 'demo-pharmacist-west',
    role: 'pharmacist',
    portalLabel: 'Pharmacist',
    name: 'Westside Outpatient Pharmacy',
    subtitle: 'Westside Branch Dispensary & Inventory',
    email: 'pharmacy.west@verdantvalley-demo.org',
    password: 'PharmacyDemo2026',
    branchLabel: 'Westside Outpatient Annex',
    accentBg: 'bg-[#FAF5FF]',
    accentText: 'text-[#7E22CE]',
  },
  {
    id: 'demo-patient-maya',
    role: 'patient',
    portalLabel: 'Patient',
    name: 'Maya Patel',
    subtitle: 'MRN-1001 · Token A-024 · Consent DAR-SEED-101 · RX-1001',
    email: 'maya.patel@demo-mail.org',
    password: 'PatientDemo2026',
    phone: '(503) 555-1001',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#EFF6FF]',
    accentText: 'text-[#2563EB]',
  },
  {
    id: 'demo-patient-daniel',
    role: 'patient',
    portalLabel: 'Patient',
    name: 'Daniel Brooks',
    subtitle: 'MRN-1002 · Token A-019 (In Consultation w/ Dr. Meera)',
    email: 'daniel.brooks@demo-mail.org',
    password: 'PatientDemo2026',
    phone: '(503) 555-1002',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#EFF6FF]',
    accentText: 'text-[#2563EB]',
  },
  {
    id: 'demo-patient-hannah',
    role: 'patient',
    portalLabel: 'Patient',
    name: 'Hannah Kim',
    subtitle: 'MRN-1003 · Token A-020 (Next Approaching)',
    email: 'hannah.kim@demo-mail.org',
    password: 'PatientDemo2026',
    phone: '(503) 555-1003',
    branchLabel: 'Brookside Main Campus',
    accentBg: 'bg-[#EFF6FF]',
    accentText: 'text-[#2563EB]',
  },
];

export const PRIMARY_DEMO_ACCOUNTS_BY_ROLE: Record<UserRole, DemoAccountCredential> = {
  'super-admin': DEMO_ACCOUNTS.find((a) => a.id === 'demo-super-admin')!,
  admin: DEMO_ACCOUNTS.find((a) => a.id === 'demo-admin-main')!,
  receptionist: DEMO_ACCOUNTS.find((a) => a.id === 'demo-reception-main')!,
  doctor: DEMO_ACCOUNTS.find((a) => a.id === 'demo-doctor-cardio')!,
  pharmacist: DEMO_ACCOUNTS.find((a) => a.id === 'demo-pharmacist-main')!,
  patient: DEMO_ACCOUNTS.find((a) => a.id === 'demo-patient-maya')!,
};

export const DEMO_WORKFLOW_STEPS: DemoWorkflowStep[] = [
  {
    stepNumber: 1,
    role: 'super-admin',
    accountId: 'demo-super-admin',
    title: 'Hospital Governance',
    actorName: 'Platform Owner',
    portalBadge: 'Super Admin',
    actionSummary: 'Review Verdant Valley & pending hospital onboarding applications and audit logs.',
    tryNextHint: 'Open Hospital Applications or Document Verification, then continue to Hospital Admin.',
  },
  {
    stepNumber: 2,
    role: 'admin',
    accountId: 'demo-admin-main',
    title: 'Hospital Command',
    actorName: 'Elena Rostova',
    portalBadge: 'Hospital Admin',
    actionSummary: 'Monitor Brookside Main & Westside branches, live department queues, doctors, beds & campaigns.',
    tryNextHint: 'Check Live Queue Management or Staff, then continue to Front Desk Reception.',
  },
  {
    stepNumber: 3,
    role: 'receptionist',
    accountId: 'demo-reception-main',
    title: 'Front Desk Check-In',
    actorName: 'Rachel Alvarez',
    portalBadge: 'Receptionist',
    actionSummary: 'Maya Patel (VIS-1004 / Token A-024) is checked into Dr. Meera’s queue; register a walk-in or check in more appointments.',
    tryNextHint: 'Check in an upcoming appointment or walk-in, then jump to Dr. Meera’s console.',
  },
  {
    stepNumber: 4,
    role: 'doctor',
    accountId: 'demo-doctor-cardio',
    title: 'Live Consultation & Consent',
    actorName: 'Dr. Meera Sharma',
    portalBadge: 'Doctor',
    actionSummary: 'Complete Daniel Brooks (A-019), call next patient, and request or verify Maya Patel’s medical record access (DAR-SEED-101).',
    tryNextHint: 'Click Complete / Call Next in Live Queue, then switch to Maya Patel to see live updates.',
  },
  {
    stepNumber: 5,
    role: 'patient',
    accountId: 'demo-patient-maya',
    title: 'Patient Queue, Consent & Rx',
    actorName: 'Maya Patel',
    portalBadge: 'Patient',
    actionSummary: 'Track Token A-024 live, approve Dr. Meera’s record request for a 6-digit auth code, view RX-1001, and navigate indoors.',
    tryNextHint: 'Approve consent or place a pharmacy order, then finish at the Pharmacist portal.',
  },
  {
    stepNumber: 6,
    role: 'pharmacist',
    accountId: 'demo-pharmacist-main',
    title: 'Smart Pharmacy Fulfillment',
    actorName: 'Central Pharmacy',
    portalBadge: 'Pharmacist',
    actionSummary: 'Review Maya Patel’s prescription order RX-1001, dispense inventory, confirm billing & mark Ready for Pickup.',
    tryNextHint: 'Advance RX-1001 status and switch back to Maya Patel to see the real-time pickup alert.',
  },
];

export const DEMO_DOCTOR_INVITE_TOKEN = 'INV-VV-7429';
