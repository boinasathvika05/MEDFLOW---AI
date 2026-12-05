import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Isolated WaitLessTurn Demo Tenant Constants
 * Strictly scoped to Sunrise Multispeciality Hospital (MFH-2026-000001).
 * Demo sessions NEVER bypass Firebase Auth for production accounts and
 * NEVER grant Platform Super Admin privileges on production endpoints.
 */
export const DEMO_HOSPITAL_ID = '20000000-0000-4000-8000-000000000001';
export const DEMO_HOSPITAL_REG_NUMBER = 'MFH-2026-000001';
export const DEMO_BRANCH_ID = '20000000-0000-4000-8000-000000000011';
export const DEMO_OTHER_HOSPITAL_ID = '20000000-0000-4000-8000-000000000099';
export const DEMO_OTHER_BRANCH_ID = '20000000-0000-4000-8000-000000000098';

export type DemoRole =
  | 'platform_super_admin'
  | 'hospital_admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient';

export type DemoAccountKey =
  | 'super-admin'
  | 'hospital-admin'
  | 'receptionist'
  | 'doctor'
  | 'pharmacist'
  | 'patient'
  // Additional internal demo accounts for testing authorization boundaries (pending/rejected/suspended/other doctor)
  | 'doctor-cardiology'
  | 'patient-sneha'
  | 'patient-pending'
  | 'patient-rejected'
  | 'patient-suspended';

export interface DemoAccountRecord {
  accountKey: DemoAccountKey;
  primaryPortalAccount: boolean;
  uid: string;
  name: string;
  email: string;
  phone?: string;
  role: DemoRole;
  portalLabel: string;
  department?: string;
  hospitalId: string;
  branchId: string;
  doctorId?: string;
  patientId?: string;
  patientCode?: string;
  description: string;
}

/**
 * Authoritative server-side registry of demo accounts.
 * Roles, UIDs, and tenant boundaries are resolved strictly on the server—
 * never trusted from client request bodies.
 */
export const DEMO_ACCOUNT_REGISTRY: Record<DemoAccountKey, DemoAccountRecord> = {
  'super-admin': {
    accountKey: 'super-admin',
    primaryPortalAccount: true,
    uid: 'demo-wlt-super-admin',
    name: 'Demo Platform Owner',
    email: 'platform.demo@waitlessturn.test',
    role: 'platform_super_admin',
    portalLabel: 'Platform Super Admin',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    description:
      'Demo-tenant-scoped platform governance, audit trail review, and hospital oversight (isolated from production).',
  },
  'hospital-admin': {
    accountKey: 'hospital-admin',
    primaryPortalAccount: true,
    uid: 'demo-wlt-hospital-admin',
    name: 'Dr. Arjun Rao',
    email: 'admin.demo@waitlessturn.test',
    role: 'hospital_admin',
    portalLabel: 'Hospital Admin',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    description:
      'Sunrise Multispeciality Hospital command center, patient registration approvals, doctors, and live operations.',
  },
  receptionist: {
    accountKey: 'receptionist',
    primaryPortalAccount: true,
    uid: 'demo-wlt-receptionist',
    name: 'Priya Sharma',
    email: 'reception.demo@waitlessturn.test',
    role: 'receptionist',
    portalLabel: 'Receptionist',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    description:
      'Hyderabad Main Branch front desk: appointment lookup, payment verification, check-in, and queue token issuance.',
  },
  doctor: {
    accountKey: 'doctor',
    primaryPortalAccount: true,
    uid: 'demo-wlt-doc-ananya',
    name: 'Dr. Ananya Reddy',
    email: 'doctor.demo@waitlessturn.test',
    role: 'doctor',
    portalLabel: 'Doctor',
    department: 'General Medicine',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    doctorId: 'demo-doc-ananya',
    description:
      'General Medicine specialist: live queue calls, consultations, prescriptions, follow-ups, and authorized medical records.',
  },
  pharmacist: {
    accountKey: 'pharmacist',
    primaryPortalAccount: true,
    uid: 'demo-wlt-pharmacist',
    name: 'Rahul Verma',
    email: 'pharmacy.demo@waitlessturn.test',
    role: 'pharmacist',
    portalLabel: 'Pharmacist',
    department: 'Pharmacy',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    description:
      'Pharmacy dispensary: prescription intake, stock checks, order preparation, dispensing, and inventory control.',
  },
  patient: {
    accountKey: 'patient',
    primaryPortalAccount: true,
    uid: 'demo-wlt-pat-kiran',
    name: 'Kiran Kumar',
    email: 'patient.demo@waitlessturn.test',
    phone: '9000000001',
    role: 'patient',
    portalLabel: 'Patient',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: 'demo-pat-kiran',
    patientCode: 'PAT-1001',
    description:
      'Approved patient (PAT-1001): appointment booking, live token A001 tracking, private medical documents, and follow-ups.',
  },
  // Secondary demo accounts used for security/isolation testing
  'doctor-cardiology': {
    accountKey: 'doctor-cardiology',
    primaryPortalAccount: false,
    uid: 'demo-wlt-doc-vikram',
    name: 'Dr. Vikram Rao',
    email: 'vikram.rao@waitlessturn.test',
    role: 'doctor',
    portalLabel: 'Doctor',
    department: 'Cardiology',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    doctorId: 'demo-doc-vikram',
    description: 'Cardiology specialist at Sunrise Multispeciality Hospital.',
  },
  'patient-sneha': {
    accountKey: 'patient-sneha',
    primaryPortalAccount: false,
    uid: 'demo-wlt-pat-sneha',
    name: 'Sneha Reddy',
    email: 'sneha.reddy@waitlessturn.test',
    phone: '9000000002',
    role: 'patient',
    portalLabel: 'Patient',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: 'demo-pat-sneha',
    patientCode: 'PAT-1002',
    description: 'Approved patient (PAT-1002).',
  },
  'patient-pending': {
    accountKey: 'patient-pending',
    primaryPortalAccount: false,
    uid: 'demo-wlt-pat-rahul',
    name: 'Rahul Sharma',
    email: 'rahul.sharma@waitlessturn.test',
    phone: '9000000003',
    role: 'patient',
    portalLabel: 'Patient',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: 'demo-pat-rahul',
    patientCode: 'PAT-1003',
    description: 'Pending registration patient (PAT-1003).',
  },
  'patient-rejected': {
    accountKey: 'patient-rejected',
    primaryPortalAccount: false,
    uid: 'demo-wlt-pat-divya',
    name: 'Divya Rao',
    email: 'divya.rao@waitlessturn.test',
    phone: '9000000004',
    role: 'patient',
    portalLabel: 'Patient',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: 'demo-pat-divya',
    patientCode: 'PAT-1004',
    description: 'Rejected registration patient (PAT-1004).',
  },
  'patient-suspended': {
    accountKey: 'patient-suspended',
    primaryPortalAccount: false,
    uid: 'demo-wlt-pat-arjun',
    name: 'Arjun Kumar',
    email: 'arjun.kumar@waitlessturn.test',
    phone: '9000000005',
    role: 'patient',
    portalLabel: 'Patient',
    hospitalId: DEMO_HOSPITAL_ID,
    branchId: DEMO_BRANCH_ID,
    patientId: 'demo-pat-arjun',
    patientCode: 'PAT-1005',
    description: 'Suspended registration patient (PAT-1005).',
  },
};

export interface VerifiedDemoSession {
  v: 1;
  isDemo: true;
  accountKey: DemoAccountKey;
  uid: string;
  name: string;
  email: string;
  phone?: string;
  role: DemoRole;
  portalLabel: string;
  hospitalId: string;
  branchId: string;
  doctorId?: string;
  patientId?: string;
  patientCode?: string;
  iat: number;
  exp: number;
}

declare global {
  namespace Express {
    interface Request {
      demoUser?: VerifiedDemoSession;
    }
  }
}

// Per-process ephemeral CSPRNG fallback when DEMO_SESSION_SECRET is not provided in env
const EPHEMERAL_DEMO_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

function getDemoSigningSecret(): string {
  const configured = (process.env.DEMO_SESSION_SECRET || '').trim();
  return configured.length >= 24 ? configured : EPHEMERAL_DEMO_SIGNING_SECRET;
}

function hmacSign(data: string): string {
  return crypto.createHmac('sha256', getDemoSigningSecret()).update(data).digest('base64url');
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Mint an HMAC-SHA256 signed server-side demo session token for a known demo accountKey.
 * Uses the `wlt_demo.` prefix so Firebase RS256 token verification ALWAYS rejects it on production routes.
 */
export function issueDemoSessionToken(
  accountKey: DemoAccountKey,
  ttlSeconds = 2 * 60 * 60
): { token: string; session: VerifiedDemoSession } | null {
  const acct = DEMO_ACCOUNT_REGISTRY[accountKey];
  if (!acct) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const session: VerifiedDemoSession = {
    v: 1,
    isDemo: true,
    accountKey: acct.accountKey,
    uid: acct.uid,
    name: acct.name,
    email: acct.email,
    phone: acct.phone,
    role: acct.role,
    portalLabel: acct.portalLabel,
    hospitalId: acct.hospitalId,
    branchId: acct.branchId,
    doctorId: acct.doctorId,
    patientId: acct.patientId,
    patientCode: acct.patientCode,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };

  const payload = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const sig = hmacSign(`wlt_demo.${payload}`);
  return {
    token: `wlt_demo.${payload}.${sig}`,
    session,
  };
}

/**
 * Verify a server-signed demo session token.
 * Rejects malformed, tampered, expired, or unknown-account tokens.
 */
export function verifyDemoSessionToken(token: string): VerifiedDemoSession | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wlt_demo') return null;

  const [, payload, sig] = parts;
  const expectedSig = hmacSign(`wlt_demo.${payload}`);
  if (!timingSafeEquals(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as VerifiedDemoSession;
    if (
      parsed.v !== 1 ||
      parsed.isDemo !== true ||
      parsed.hospitalId !== DEMO_HOSPITAL_ID ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    // Re-bind to authoritative server registry so role/UID can never drift
    const registryRecord = DEMO_ACCOUNT_REGISTRY[parsed.accountKey];
    if (!registryRecord || registryRecord.uid !== parsed.uid || registryRecord.role !== parsed.role) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Short-lived HMAC-signed private document access token (Workflow 8).
 */
export function issueSignedDemoDocumentToken(input: {
  documentId: string;
  patientId: string;
  actorUid: string;
  actorRole: DemoRole;
  ttlSeconds?: number;
}): { signedToken: string; expiresAt: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + (input.ttlSeconds ?? 120);
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      purpose: 'demo_private_doc',
      documentId: input.documentId,
      patientId: input.patientId,
      actorUid: input.actorUid,
      actorRole: input.actorRole,
      hospitalId: DEMO_HOSPITAL_ID,
      exp,
    }),
    'utf8'
  ).toString('base64url');
  const sig = hmacSign(`wlt_doc.${payload}`);
  return {
    signedToken: `wlt_doc.${payload}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifySignedDemoDocumentToken(
  token: string,
  expectedDocumentId: string
): {
  documentId: string;
  patientId: string;
  actorUid: string;
  actorRole: DemoRole;
  hospitalId: string;
  exp: number;
} | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'wlt_doc') return null;

  const [, payload, sig] = parts;
  const expectedSig = hmacSign(`wlt_doc.${payload}`);
  if (!timingSafeEquals(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      v: number;
      purpose: string;
      documentId: string;
      patientId: string;
      actorUid: string;
      actorRole: DemoRole;
      hospitalId: string;
      exp: number;
    };
    if (
      parsed.v !== 1 ||
      parsed.purpose !== 'demo_private_doc' ||
      parsed.documentId !== expectedDocumentId ||
      parsed.hospitalId !== DEMO_HOSPITAL_ID ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isDemoModeEnabledOnServer(): boolean {
  const disabled = (process.env.DISABLE_DEMO_ENVIRONMENT || '').trim().toLowerCase();
  if (disabled === 'true') return false;
  // Fail closed in production: the demo environment (public demo logins) must be switched ON
  // explicitly with ENABLE_DEMO_ENVIRONMENT=true. Outside production it stays on by default.
  if (process.env.NODE_ENV === 'production') {
    return (process.env.ENABLE_DEMO_ENVIRONMENT || '').trim().toLowerCase() === 'true';
  }
  return true;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    return t || null;
  }
  return null;
}

/**
 * Express middleware authenticating a signed server-side demo session token.
 * Strictly isolated to `/api/demo/*` routes and Sunrise Multispeciality Hospital.
 */
export function authenticateDemoUser(req: Request, res: Response, next: NextFunction): void {
  if (!isDemoModeEnabledOnServer()) {
    res.status(403).json({
      error: 'Demo Mode is disabled on this server.',
      code: 'DEMO_MODE_DISABLED',
    });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: 'Authentication required. Sign in through the Demo Control Dashboard.',
      code: 'DEMO_AUTH_REQUIRED',
    });
    return;
  }

  const verified = verifyDemoSessionToken(token);
  if (!verified) {
    res.status(401).json({
      error: 'Invalid or expired demo session token.',
      code: 'DEMO_TOKEN_INVALID',
    });
    return;
  }

  req.demoUser = verified;
  next();
}

/**
 * Enforce strict server-side role authorization on demo routes.
 */
export function requireDemoRoles(allowedRoles: DemoRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.demoUser;
    if (!user) {
      res.status(401).json({ error: 'Demo authentication required.', code: 'DEMO_AUTH_REQUIRED' });
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      res.status(403).json({
        error: `Forbidden: role '${user.role}' is not authorized for this action.`,
        code: 'DEMO_ROLE_FORBIDDEN',
      });
      return;
    }
    next();
  };
}

export function getPrimaryDemoAccounts(): DemoAccountRecord[] {
  return Object.values(DEMO_ACCOUNT_REGISTRY).filter((a) => a.primaryPortalAccount);
}
