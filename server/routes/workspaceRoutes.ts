import { scheduleAppointmentReminders } from '../services/whatsappService';
import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { getSupabaseServerClient } from '../config/env';
import {
  isPatientRegistrationOperational,
  type AuthenticatedUser,
  type createAuthMiddleware,
} from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import {
  can,
  getAllAuthorizedBranchIds,
  getAuthorizedBranchScopeForHospital,
  getAuthorizedHospitalIds,
  isSuperAdminOwnerValid,
  resolveEffectiveHospitalRole,
  RouteSchemas,
  validateRequest,
} from '../services/authorizationPolicy';
import { createRateLimiter } from '../utils/security';

const PHARMACY_TERMINAL_STATUSES = new Set(['DISPENSED', 'COMPLETED', 'CANCELLED', 'REJECTED']);
const PHARMACY_ORDER_TRANSITIONS: Record<string, string[]> = {
  REQUESTED: ['IN_REVIEW', 'CLARIFICATION_REQUIRED', 'READY_FOR_PAYMENT', 'CANCELLED', 'REJECTED'],
  IN_REVIEW: ['CLARIFICATION_REQUIRED', 'READY_FOR_PAYMENT', 'PREPARING', 'CANCELLED', 'REJECTED'],
  CLARIFICATION_REQUIRED: ['IN_REVIEW', 'READY_FOR_PAYMENT', 'CANCELLED', 'REJECTED'],
  READY_FOR_PAYMENT: ['PAID', 'CANCELLED', 'REJECTED'],
  PAID: ['PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DISPENSED', 'COMPLETED'],
  PREPARING: ['READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DISPENSED', 'COMPLETED', 'CANCELLED'],
  READY_FOR_PICKUP: ['DISPENSED', 'COMPLETED', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DISPENSED', 'COMPLETED'],
};

const RECONCILABLE_TABLES = new Set([
  'hospitals',
  'hospital_branches',
  'departments',
  'doctors',
  'staff',
  'patients',
  'patient_hospital_registrations',
  'appointments',
  'visits',
  'queue_sessions',
  'queue_entries',
  'notifications',
  'pharmacy_stores',
  'pharmacy_inventory_items',
  'pharmacy_orders',
  'pharmacy_bills',
  'pharmacy_payments',
  'patient_medical_documents',
  'document_access_requests',
  'document_access_sessions',
  'hospital_applications',
  'hospital_documents',
  'hospital_admin_invitations',
  'hospital_promotions',
]);

function getApprovedPatientHospitalIds(user: AuthenticatedUser): string[] {
  return Array.from(
    new Set(
      (user.patientRegistrations || [])
        .filter((r) => isPatientRegistrationOperational(r))
        .map((r) => r.hospitalId)
    )
  );
}

/**
 * Fetches strictly server-authorized PostgreSQL records for the verified user.
 * NEVER returns cross-tenant records or another patient's private data.
 */
async function fetchScopedWorkspaceTables(
  user: AuthenticatedUser,
  requestedTables?: Set<string>
): Promise<Record<string, unknown[]>> {
  const sb = getSupabaseServerClient();
  if (!sb) return {};

  const want = (table: string) => !requestedTables || requestedTables.has(table);
  const hospitalIds = getAuthorizedHospitalIds(user);
  const allBranchHospitalIds: string[] = [];
  const restrictedHospitalIds: string[] = [];
  const restrictedBranchIds: string[] = [];
  const restrictedHospitalBranchPairs: Array<{ hospitalId: string; branchId: string }> = [];

  for (const hId of hospitalIds) {
    const scope = getAuthorizedBranchScopeForHospital(user, hId);
    if (scope.allBranches) {
      allBranchHospitalIds.push(hId);
    } else if (scope.branchIds.length > 0) {
      restrictedHospitalIds.push(hId);
      for (const bId of scope.branchIds) {
        restrictedBranchIds.push(bId);
        restrictedHospitalBranchPairs.push({ hospitalId: hId, branchId: bId });
      }
    }
  }

  const hasStaffTenantScope =
    allBranchHospitalIds.length > 0 || restrictedHospitalBranchPairs.length > 0;

  // Applies exact per-hospital branch isolation so all-branch access in Hospital A
  // never widens branch-restricted memberships in Hospital B.
  const applyTenantBranchFilter = <T extends { in: Function; or: Function }>(
    query: T,
    branchColumn = 'branch_id'
  ): T => {
    if (allBranchHospitalIds.length > 0 && restrictedHospitalBranchPairs.length === 0) {
      return query.in('hospital_id', allBranchHospitalIds);
    }
    if (allBranchHospitalIds.length === 0 && restrictedHospitalBranchPairs.length > 0) {
      return query.in('hospital_id', restrictedHospitalIds).in(branchColumn, restrictedBranchIds);
    }
    const clauses = [
      ...allBranchHospitalIds.map((hId) => `hospital_id.eq.${hId}`),
      ...restrictedHospitalBranchPairs.map(
        ({ hospitalId, branchId }) => `and(hospital_id.eq.${hospitalId},${branchColumn}.eq.${branchId})`
      ),
    ];
    return query.or(clauses.join(','));
  };

  const approvedPatientHospitalIds = getApprovedPatientHospitalIds(user);
  const isSuperAdmin = isSuperAdminOwnerValid(user);
  const isPatient = user.platformRole === 'patient';
  const isDoctor = user.platformRole === 'doctor';
  const isReceptionist = user.platformRole === 'receptionist';
  const isPharmacist = user.platformRole === 'pharmacist';
  const isHospitalAdmin = user.platformRole === 'hospital_admin';

  const result: Record<string, unknown[]> = {};
  let cachedPublicApprovedHospitalIds: string[] | null = null;
  const getPublicApprovedHospitalIds = async (): Promise<string[]> => {
    if (cachedPublicApprovedHospitalIds !== null) return cachedPublicApprovedHospitalIds;
    if (Array.isArray(result.hospitals)) {
      cachedPublicApprovedHospitalIds = (result.hospitals as Array<{ id?: string }>)
        .map((h) => h.id)
        .filter((id): id is string => Boolean(id));
      return cachedPublicApprovedHospitalIds;
    }
    const { data } = await sb
      .from('hospitals')
      .select('id')
      .eq('onboarding_status', 'APPROVED')
      .eq('operational_active', true)
      .limit(100);
    cachedPublicApprovedHospitalIds = (data ?? [])
      .map((h: { id?: string }) => h.id)
      .filter((id): id is string => Boolean(id));
    return cachedPublicApprovedHospitalIds;
  };

  // 1. Hospitals & branches
  if (want('hospitals')) {
    let q = sb.from('hospitals').select('*, hospital_branches(*)').order('created_at', { ascending: false }).limit(100);
    if (isPatient) {
      q = q.eq('onboarding_status', 'APPROVED').eq('operational_active', true);
    } else if (!isSuperAdmin) {
      if (hospitalIds.length === 0) {
        result.hospitals = [];
      } else {
        q = q.in('id', hospitalIds);
      }
    }
    if (!result.hospitals) {
      const { data } = await q;
      result.hospitals = data ?? [];
    }
  }

  // 2. Departments & doctors (approved active hospitals only for patients; per-hospital branch-scoped for staff)
  if (want('departments')) {
    if (isPatient) {
      const publicHospitalIds = await getPublicApprovedHospitalIds();
      if (publicHospitalIds.length === 0) {
        result.departments = [];
      } else {
        const { data } = await sb
          .from('departments')
          .select('*')
          .in('hospital_id', publicHospitalIds)
          .limit(200);
        result.departments = data ?? [];
      }
    } else if (isSuperAdmin) {
      const { data } = await sb.from('departments').select('*').limit(200);
      result.departments = data ?? [];
    } else if (!hasStaffTenantScope) {
      result.departments = [];
    } else {
      const q = applyTenantBranchFilter(sb.from('departments').select('*').limit(200));
      const { data } = await q;
      result.departments = data ?? [];
    }
  }

  if (want('doctors')) {
    if (isPatient) {
      const publicHospitalIds = await getPublicApprovedHospitalIds();
      if (publicHospitalIds.length === 0) {
        result.doctors = [];
      } else {
        const { data } = await sb
          .from('doctors')
          .select('*')
          .eq('active', true)
          .in('hospital_id', publicHospitalIds)
          .limit(200);
        result.doctors = data ?? [];
      }
    } else if (isSuperAdmin) {
      const { data } = await sb.from('doctors').select('*').limit(200);
      result.doctors = data ?? [];
    } else if (!hasStaffTenantScope) {
      result.doctors = [];
    } else {
      const q = applyTenantBranchFilter(sb.from('doctors').select('*').limit(200));
      const { data } = await q;
      result.doctors = data ?? [];
    }
  }

  // 3. Staff (Admin / Super Admin / own branch staff — never patients)
  if (want('staff') && !isPatient) {
    if (isSuperAdmin) {
      const { data } = await sb.from('staff').select('*').limit(200);
      result.staff = data ?? [];
    } else if (hasStaffTenantScope) {
      const q = applyTenantBranchFilter(sb.from('staff').select('*').limit(200));
      const { data } = await q;
      result.staff = data ?? [];
    } else {
      result.staff = [];
    }
  }

  // 4. Patients (Patient sees ONLY own record; Hospital staff see APPROVED active registered patients)
  if (want('patients')) {
    if (isPatient) {
      if (user.patientId) {
        const { data } = await sb.from('patients').select('*').eq('id', user.patientId).limit(1);
        result.patients = data ?? [];
      } else {
        result.patients = [];
      }
    } else if (isSuperAdmin) {
      const { data } = await sb.from('patients').select('*').limit(200);
      result.patients = data ?? [];
    } else if (hasStaffTenantScope) {
      const regQ = applyTenantBranchFilter(
        sb
          .from('patient_hospital_registrations')
          .select('patient_id, hospital_mrn, patients(*)')
          .eq('registration_status', 'APPROVED')
          .eq('active', true)
          .limit(250),
        'primary_branch_id'
      );
      const { data: regs } = await regQ;
      result.patients = (regs ?? [])
        .map((r: any) => (r.patients ? { ...r.patients, hospital_mrn: r.hospital_mrn } : null))
        .filter(Boolean);
    } else {
      result.patients = [];
    }
  }

  // 5. Appointments & visits (Patients ONLY see data for APPROVED hospital registrations!)
  if (want('appointments')) {
    if (isPatient && user.patientId) {
      if (approvedPatientHospitalIds.length === 0) {
        result.appointments = [];
      } else {
        const { data } = await sb
          .from('appointments')
          .select('*')
          .eq('patient_id', user.patientId)
          .in('hospital_id', approvedPatientHospitalIds)
          .order('appointment_date', { ascending: false })
          .limit(100);
        result.appointments = data ?? [];
      }
    } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb
          .from('appointments')
          .select('*')
          .eq('doctor_id', user.doctorId)
          .order('appointment_date', { ascending: false })
          .limit(150)
      );
      const { data } = await q;
      result.appointments = data ?? [];
    } else if ((isHospitalAdmin || isReceptionist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb
          .from('appointments')
          .select('*')
          .order('appointment_date', { ascending: false })
          .limit(200)
      );
      const { data } = await q;
      result.appointments = data ?? [];
    } else if (isSuperAdmin) {
      const { data } = await sb.from('appointments').select('*').limit(100);
      result.appointments = data ?? [];
    } else {
      result.appointments = [];
    }
  }

  if (want('visits')) {
    if (isPatient && user.patientId) {
      if (approvedPatientHospitalIds.length === 0) {
        result.visits = [];
      } else {
        const { data } = await sb
          .from('visits')
          .select('*')
          .eq('patient_id', user.patientId)
          .in('hospital_id', approvedPatientHospitalIds)
          .limit(100);
        result.visits = data ?? [];
      }
    } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb.from('visits').select('*').eq('doctor_id', user.doctorId).limit(150)
      );
      const { data } = await q;
      result.visits = data ?? [];
    } else if ((isHospitalAdmin || isReceptionist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(sb.from('visits').select('*').limit(200));
      const { data } = await q;
      result.visits = data ?? [];
    } else {
      result.visits = [];
    }
  }

  // 6. Queue sessions & entries (Patient NEVER sees other patients' rows or unapproved hospitals!)
  if (want('queue_sessions')) {
    if (isPatient) {
      if (approvedPatientHospitalIds.length === 0) {
        result.queue_sessions = [];
      } else {
        const { data } = await sb
          .from('queue_sessions')
          .select('*')
          .in('hospital_id', approvedPatientHospitalIds)
          .limit(100);
        result.queue_sessions = data ?? [];
      }
    } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb.from('queue_sessions').select('*').eq('doctor_id', user.doctorId).limit(50)
      );
      const { data } = await q;
      result.queue_sessions = data ?? [];
    } else if ((isHospitalAdmin || isReceptionist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(sb.from('queue_sessions').select('*').limit(150));
      const { data } = await q;
      result.queue_sessions = data ?? [];
    } else {
      result.queue_sessions = [];
    }
  }

  if (want('queue_entries')) {
    if (isPatient && user.patientId) {
      if (approvedPatientHospitalIds.length === 0) {
        result.queue_entries = [];
      } else {
        const { data } = await sb
          .from('queue_entries')
          .select('*')
          .eq('patient_id', user.patientId)
          .in('hospital_id', approvedPatientHospitalIds)
          .order('checked_in_at', { ascending: false })
          .limit(50);
        const own = data ?? [];
        // Position / people-ahead / wait estimates need the other tokens in the same live queue.
        // Share them anonymised: token + status + timing only, never identity, reason or visit links.
        const sessionIds = [
          ...new Set(
            own
              .filter((r: Record<string, unknown>) => ['waiting', 'called', 'in-consultation'].includes(String(r.status)))
              .map((r: Record<string, unknown>) => String(r.session_id))
          ),
        ];
        let others: Record<string, unknown>[] = [];
        if (sessionIds.length > 0) {
          const { data: peers } = await sb
            .from('queue_entries')
            .select(
              'id, session_id, hospital_id, branch_id, department_id, doctor_id, token_number, token_sequence, entry_type, priority, status, extended_status, checked_in_at, called_at, started_at, completed_at, created_at, updated_at'
            )
            .in('session_id', sessionIds)
            .in('hospital_id', approvedPatientHospitalIds)
            .neq('patient_id', user.patientId)
            .in('status', ['waiting', 'called', 'in-consultation'])
            .order('token_sequence', { ascending: true })
            .limit(200);
          others = (peers ?? []).map((r: Record<string, unknown>) => ({
            ...r,
            patient_id: 'anonymous',
            reason: null,
            appointment_id: null,
            visit_id: null,
          }));
        }
        result.queue_entries = [...own, ...others];
      }
    } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb
          .from('queue_entries')
          .select('*')
          .eq('doctor_id', user.doctorId)
          .order('token_sequence', { ascending: true })
          .limit(150)
      );
      const { data } = await q;
      result.queue_entries = data ?? [];
    } else if ((isHospitalAdmin || isReceptionist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(sb.from('queue_entries').select('*').limit(250));
      const { data } = await q;
      result.queue_entries = data ?? [];
    } else {
      result.queue_entries = [];
    }
  }

  // 7. Notifications (strictly caller-scoped)
  if (want('notifications')) {
    if (isPatient && user.patientId) {
      const { data } = await sb
        .from('notifications')
        .select('*')
        .eq('patient_id', user.patientId)
        .order('created_at', { ascending: false })
        .limit(100);
      result.notifications = data ?? [];
    } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb
          .from('notifications')
          .select('*')
          .eq('doctor_id', user.doctorId)
          .order('created_at', { ascending: false })
          .limit(100)
      );
      const { data } = await q;
      result.notifications = data ?? [];
    } else if (hasStaffTenantScope && !isPatient && !isDoctor) {
      const q = applyTenantBranchFilter(
        sb
          .from('notifications')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100)
      );
      const { data } = await q;
      result.notifications = data ?? [];
    } else {
      result.notifications = [];
    }
  }

  // 8. Pharmacy stores, inventory, orders, bills, payments (Patients strictly scoped to APPROVED hospitals)
  if (want('pharmacy_stores')) {
    if (isPatient) {
      if (approvedPatientHospitalIds.length === 0) {
        result.pharmacy_stores = [];
      } else {
        const { data } = await sb
          .from('pharmacy_stores')
          .select('*')
          .in('hospital_id', approvedPatientHospitalIds)
          .limit(100);
        result.pharmacy_stores = data ?? [];
      }
    } else if (isSuperAdmin) {
      const { data } = await sb.from('pharmacy_stores').select('*').limit(100);
      result.pharmacy_stores = data ?? [];
    } else if (!hasStaffTenantScope) {
      result.pharmacy_stores = [];
    } else {
      const q = applyTenantBranchFilter(sb.from('pharmacy_stores').select('*').limit(100));
      const { data } = await q;
      result.pharmacy_stores = data ?? [];
    }
  }

  if (want('pharmacy_inventory_items') && (isSuperAdmin || isHospitalAdmin || isPharmacist || isPatient)) {
    if (isPatient) {
      if (approvedPatientHospitalIds.length === 0) {
        result.pharmacy_inventory_items = [];
      } else {
        const { data } = await sb
          .from('pharmacy_inventory_items')
          .select('*')
          .in('hospital_id', approvedPatientHospitalIds)
          .gt('quantity_on_hand', 0)
          .limit(300);
        result.pharmacy_inventory_items = data ?? [];
      }
    } else if (isSuperAdmin) {
      const { data } = await sb.from('pharmacy_inventory_items').select('*').limit(300);
      result.pharmacy_inventory_items = data ?? [];
    } else if (!hasStaffTenantScope) {
      result.pharmacy_inventory_items = [];
    } else {
      const q = applyTenantBranchFilter(sb.from('pharmacy_inventory_items').select('*').limit(300));
      const { data } = await q;
      result.pharmacy_inventory_items = data ?? [];
    }
  }

  if (want('pharmacy_orders') && (isPatient || isHospitalAdmin || isPharmacist || isSuperAdmin)) {
    if (isPatient && user.patientId) {
      if (approvedPatientHospitalIds.length === 0) {
        result.pharmacy_orders = [];
      } else {
        const { data } = await sb
          .from('pharmacy_orders')
          .select('*, pharmacy_order_items(*)')
          .eq('patient_id', user.patientId)
          .in('hospital_id', approvedPatientHospitalIds)
          .order('created_at', { ascending: false })
          .limit(100);
        result.pharmacy_orders = data ?? [];
      }
    } else if ((isHospitalAdmin || isPharmacist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(
        sb
          .from('pharmacy_orders')
          .select('*, pharmacy_order_items(*)')
          .order('created_at', { ascending: false })
          .limit(150)
      );
      const { data } = await q;
      result.pharmacy_orders = data ?? [];
    } else if (isSuperAdmin) {
      const { data } = await sb.from('pharmacy_orders').select('*').limit(100);
      result.pharmacy_orders = data ?? [];
    } else {
      result.pharmacy_orders = [];
    }
  }

  if (want('pharmacy_bills') && (isPatient || isHospitalAdmin || isPharmacist || isSuperAdmin)) {
    if (isPatient && user.patientId) {
      if (approvedPatientHospitalIds.length === 0) {
        result.pharmacy_bills = [];
      } else {
        const { data } = await sb
          .from('pharmacy_bills')
          .select('*')
          .eq('patient_id', user.patientId)
          .in('hospital_id', approvedPatientHospitalIds)
          .limit(100);
        result.pharmacy_bills = data ?? [];
      }
    } else if ((isHospitalAdmin || isPharmacist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(sb.from('pharmacy_bills').select('*').limit(150));
      const { data } = await q;
      result.pharmacy_bills = data ?? [];
    } else if (isSuperAdmin) {
      const { data } = await sb.from('pharmacy_bills').select('*').limit(100);
      result.pharmacy_bills = data ?? [];
    } else {
      result.pharmacy_bills = [];
    }
  }

  if (want('pharmacy_payments') && (isPatient || isHospitalAdmin || isPharmacist || isSuperAdmin)) {
    if (isPatient && user.patientId) {
      if (approvedPatientHospitalIds.length === 0) {
        result.pharmacy_payments = [];
      } else {
        const { data } = await sb
          .from('pharmacy_payments')
          .select('*')
          .eq('patient_id', user.patientId)
          .in('hospital_id', approvedPatientHospitalIds)
          .limit(100);
        result.pharmacy_payments = data ?? [];
      }
    } else if ((isHospitalAdmin || isPharmacist) && hasStaffTenantScope) {
      const q = applyTenantBranchFilter(sb.from('pharmacy_payments').select('*').limit(150));
      const { data } = await q;
      result.pharmacy_payments = data ?? [];
    } else if (isSuperAdmin) {
      const { data } = await sb.from('pharmacy_payments').select('*').limit(100);
      result.pharmacy_payments = data ?? [];
    } else {
      result.pharmacy_payments = [];
    }
  }

  // 9. Private medical records & access consent (Receptionist & Pharmacist STRICTLY EXCLUDED!)
  if (!isReceptionist && !isPharmacist) {
    if (want('patient_medical_documents')) {
      if (isPatient && user.patientId) {
        const { data } = await sb
          .from('patient_medical_documents')
          .select('*')
          .eq('patient_id', user.patientId)
          .order('created_at', { ascending: false })
          .limit(100);
        result.patient_medical_documents = data ?? [];
      } else if (isDoctor && user.doctorId && hospitalIds.length > 0) {
        // Doctors ONLY see documents covered by an active, unrevoked, unexpired consent session
        // scoped strictly to matching hospital, branch, patient, AND approved category.
        const { data: activeSessions } = await sb
          .from('document_access_sessions')
          .select('hospital_id, branch_id, patient_id, approved_categories')
          .eq('doctor_id', user.doctorId)
          .in('hospital_id', hospitalIds)
          .eq('status', 'ACTIVE')
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString());
        const sessions = (activeSessions ?? []) as Array<{
          hospital_id: string;
          branch_id: string;
          patient_id: string;
          approved_categories: string[] | null;
        }>;
        const patientIds = Array.from(new Set(sessions.map((s) => s.patient_id)));
        if (patientIds.length > 0) {
          const { data } = await sb
            .from('patient_medical_documents')
            .select('*')
            .in('patient_id', patientIds)
            .in('hospital_id', hospitalIds)
            .is('revoked_at', null)
            .limit(100);
          result.patient_medical_documents = (data ?? []).filter((doc: any) =>
            sessions.some(
              (s) =>
                s.hospital_id === doc.hospital_id &&
                (!s.branch_id || s.branch_id === doc.branch_id) &&
                s.patient_id === doc.patient_id &&
                (s.approved_categories || []).includes(doc.category)
            )
          );
        } else {
          result.patient_medical_documents = [];
        }
      }
    }

    if (want('document_access_requests')) {
      if (isPatient && user.patientId) {
        const { data } = await sb
          .from('document_access_requests')
          .select('*')
          .eq('patient_id', user.patientId)
          .order('created_at', { ascending: false })
          .limit(100);
        result.document_access_requests = data ?? [];
      } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
        const q = applyTenantBranchFilter(
          sb
            .from('document_access_requests')
            .select('*')
            .eq('doctor_id', user.doctorId)
            .order('created_at', { ascending: false })
            .limit(100)
        );
        const { data } = await q;
        result.document_access_requests = data ?? [];
      }
    }

    if (want('document_access_sessions')) {
      if (isPatient && user.patientId) {
        const { data } = await sb
          .from('document_access_sessions')
          .select('*')
          .eq('patient_id', user.patientId)
          .order('created_at', { ascending: false })
          .limit(100);
        result.document_access_sessions = data ?? [];
      } else if (isDoctor && user.doctorId && hasStaffTenantScope) {
        const q = applyTenantBranchFilter(
          sb
            .from('document_access_sessions')
            .select('*')
            .eq('doctor_id', user.doctorId)
            .order('created_at', { ascending: false })
            .limit(100)
        );
        const { data } = await q;
        result.document_access_sessions = data ?? [];
      }
    }
  }

  // 10. Platform governance & promotions
  if (isSuperAdmin) {
    if (want('hospital_applications')) {
      const { data } = await sb.from('hospital_applications').select('*').order('created_at', { ascending: false }).limit(100);
      result.hospital_applications = data ?? [];
    }
    if (want('hospital_documents')) {
      const { data } = await sb.from('hospital_documents').select('*').order('uploaded_at', { ascending: false }).limit(200);
      result.hospital_documents = data ?? [];
    }
    if (want('hospital_admin_invitations')) {
      const { data } = await sb.from('hospital_admin_invitations').select('*').order('created_at', { ascending: false }).limit(100);
      result.hospital_admin_invitations = data ?? [];
    }
  }

  if (want('hospital_promotions')) {
    if (isPatient) {
      const { data } = await sb
        .from('hospital_promotions')
        .select('*')
        .eq('active', true)
        .order('created_at', { ascending: false })
        .limit(100);
      result.hospital_promotions = data ?? [];
    } else if (isSuperAdmin) {
      const { data } = await sb
        .from('hospital_promotions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      result.hospital_promotions = data ?? [];
    } else if (hospitalIds.length > 0) {
      const { data } = await sb
        .from('hospital_promotions')
        .select('*')
        .in('hospital_id', hospitalIds)
        .order('created_at', { ascending: false })
        .limit(100);
      result.hospital_promotions = data ?? [];
    } else {
      result.hospital_promotions = [];
    }
  }

  return result;
}

export function createWorkspaceRouter(auth: ReturnType<typeof createAuthMiddleware>): Router {
  const router = Router();

  const appointmentCreateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'workspace-appt-create',
  });
  const pharmacyOrderCreateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'workspace-rx-order-create',
  });

  // =========================================================================
  // AUTHORITATIVE POSTGRESQL BOOTSTRAP & REALTIME RECONCILIATION
  // =========================================================================
  router.get(
    '/api/workspace/bootstrap',
    auth.authenticateFirebaseUser,
    auth.authorize('workspace:read'),
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({
          configured: false,
          error: 'PostgreSQL database is not configured. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
        });
        return;
      }

      try {
        const tables = await fetchScopedWorkspaceTables(user);
        res.json({
          configured: true,
          syncedAt: new Date().toISOString(),
          tables,
        });
      } catch {
        res.status(502).json({ configured: true, error: 'Failed to hydrate workspace from PostgreSQL.' });
      }
    }
  );

  router.get(
    '/api/workspace/reconcile',
    auth.authenticateFirebaseUser,
    auth.authorize('workspace:read'),
    validateRequest({ query: RouteSchemas.reconcileQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ configured: false, error: 'PostgreSQL database is not configured.' });
        return;
      }

      const rawTables = String(req.query.tables || '')
        .split(',')
        .map((t) => t.trim())
        .filter((t) => RECONCILABLE_TABLES.has(t));

      const requested = rawTables.length > 0 ? new Set(rawTables) : undefined;
      try {
        const tables = await fetchScopedWorkspaceTables(user, requested);
        res.json({
          configured: true,
          reconciledAt: new Date().toISOString(),
          tables,
        });
      } catch {
        res.status(502).json({ configured: true, error: 'Failed to reconcile records from PostgreSQL.' });
      }
    }
  );

  // =========================================================================
  // WORKFLOW 2 & 3: BRANCHES, DEPARTMENTS, STAFF & DOCTOR INVITATIONS
  // =========================================================================
  router.post(
    '/api/hospitals/:hospitalId/branches',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    auth.authorize('hospital:create_branch'),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createBranchBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { name, code, address, city, phone, opdHours, emergencyHours } = req.body as Record<string, string>;

      if (user.platformRole !== 'platform_super_admin') {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);
        if (!scope.allBranches) {
          res.status(403).json({
            error: 'Forbidden: branch-restricted hospital admins cannot create new branches.',
            code: 'FORBIDDEN_BRANCH_SCOPE',
          });
          return;
        }
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data: hospRow } = await sb
        .from('hospitals')
        .select('id')
        .eq('id', hospitalId)
        .maybeSingle();
      if (!hospRow) {
        res.status(404).json({ error: 'Hospital not found.' });
        return;
      }

      const { data, error } = await sb
        .from('hospital_branches')
        .insert({
          hospital_id: hospitalId,
          name: name.trim(),
          branch_code: code.trim().toUpperCase(),
          address: address?.trim() || '',
          city: city?.trim() || '',
          phone: phone?.trim() || '',
          opd_hours: opdHours?.trim() || '08:00 AM - 08:00 PM',
          emergency_hours: emergencyHours?.trim() || '24/7',
          active: true,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to create branch.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'BRANCH_CREATED',
        targetType: 'hospital_branches',
        targetId: data.id,
        hospitalId,
        branchId: data.id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });
      res.status(201).json({ branch: data });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/departments',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    auth.authorize('hospital:create_department', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId : undefined,
    })),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createDepartmentBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { branchId, code, name, floor, wing, description } = req.body as Record<string, string>;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data: branchRow } = await sb
        .from('hospital_branches')
        .select('id')
        .eq('id', branchId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();
      if (!branchRow) {
        res.status(404).json({ error: 'Hospital branch not found.' });
        return;
      }

      const deptCode = (code?.trim() || name.trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'DEPT').toUpperCase();
      const { data, error } = await sb
        .from('departments')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          code: deptCode,
          name: name.trim(),
          floor: floor?.trim() || 'Ground',
          wing: wing?.trim() || 'Main',
          description: description?.trim() || '',
          active: true,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to create department.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'DEPARTMENT_CREATED',
        targetType: 'departments',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });
      res.status(201).json({ department: data });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/staff',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin']),
    auth.authorize('hospital:create_staff', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId : undefined,
    })),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createStaffBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { branchId, fullName, email, phone, staffRole, userUid } = req.body as Record<string, string>;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data: branchRow } = await sb
        .from('hospital_branches')
        .select('id')
        .eq('id', branchId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();
      if (!branchRow) {
        res.status(404).json({ error: 'Hospital branch not found.' });
        return;
      }

      const { data, error } = await sb
        .from('staff')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          user_uid: userUid?.trim() || null,
          full_name: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone?.trim() || null,
          staff_role: staffRole.trim(),
          active: true,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to add staff member.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'STAFF_CREATED',
        targetType: 'staff',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });
      res.status(201).json({ staff: data });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/doctors',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin']),
    auth.authorize('hospital:create_doctor', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId : undefined,
    })),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createDoctorBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { branchId, departmentId, fullName, email, phone, specialization, licenseNumber, consultationFee, roomNumber } =
        req.body as Record<string, unknown>;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const [{ data: branchRow }, { data: deptRow }] = await Promise.all([
        sb
          .from('hospital_branches')
          .select('id')
          .eq('id', String(branchId))
          .eq('hospital_id', hospitalId)
          .maybeSingle(),
        sb
          .from('departments')
          .select('id')
          .eq('id', String(departmentId))
          .eq('hospital_id', hospitalId)
          .eq('branch_id', String(branchId))
          .maybeSingle(),
      ]);

      if (!branchRow || !deptRow) {
        res.status(404).json({ error: 'Target hospital branch or department not found.' });
        return;
      }

      const feeNumber = Number(consultationFee);
      const feeCents = Number.isFinite(feeNumber) && feeNumber >= 0 ? Math.round(feeNumber * 100) : 10000;
      const { data, error } = await sb
        .from('doctors')
        .insert({
          hospital_id: hospitalId,
          branch_id: String(branchId),
          department_id: String(departmentId),
          full_name: String(fullName).trim(),
          email: String(email).trim().toLowerCase(),
          phone: typeof phone === 'string' ? phone.trim() : null,
          specialization: typeof specialization === 'string' ? specialization.trim() : 'General Medicine',
          license_number:
            typeof licenseNumber === 'string' && licenseNumber.trim()
              ? licenseNumber.trim()
              : `LIC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          consultation_fee_cents: feeCents,
          room_number: typeof roomNumber === 'string' ? roomNumber.trim() : 'OPD-1',
          availability_status: 'Available',
          active: true,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to add doctor.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'DOCTOR_CREATED',
        targetType: 'doctors',
        targetId: data.id,
        hospitalId,
        branchId: String(branchId),
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });
      res.status(201).json({ doctor: data });
    }
  );

  // =========================================================================
  // WORKFLOW 5: APPOINTMENTS CREATE / RESCHEDULE / CANCEL
  // =========================================================================
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/appointments',
    auth.authenticateFirebaseUser,
    appointmentCreateLimiter,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'receptionist', 'doctor'],
      allowSuperAdmin: true,
    }),
    auth.authorize('appointment:create', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: req.params.branchId,
      patientId: typeof req.body?.patientId === 'string' ? req.body.patientId : undefined,
    })),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createAppointmentBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId } = req.params;
      const { departmentId, doctorId, patientId, appointmentDate, date, timeSlot, reason } = req.body as Record<
        string,
        string
      >;

      const effectivePatientId =
        user.platformRole === 'patient' ? user.patientId || '' : patientId || '';
      const effectiveApptDate = (appointmentDate || date || '').trim();

      if (!effectivePatientId) {
        res.status(400).json({ error: 'patientId is required when booking as staff.' });
        return;
      }

      const minAllowedDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      if (effectiveApptDate < minAllowedDate) {
        res.status(400).json({
          error: 'Appointments cannot be booked in the past.',
          code: 'PAST_APPOINTMENT_DATE',
        });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const [{ data: branchRow }, { data: deptRow }, { data: docRow }] = await Promise.all([
        sb.from('hospital_branches').select('id').eq('id', branchId).eq('hospital_id', hospitalId).maybeSingle(),
        sb
          .from('departments')
          .select('id')
          .eq('id', departmentId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle(),
        sb
          .from('doctors')
          .select('id')
          .eq('id', doctorId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('active', true)
          .maybeSingle(),
      ]);

      if (!branchRow || !deptRow || !docRow) {
        res.status(404).json({ error: 'Target branch, department, or doctor not found in this hospital.' });
        return;
      }

      // Verify approved patient registration exists in PostgreSQL (NEVER auto-approve a patient self-request)
      const { data: regRow } = await sb
        .from('patient_hospital_registrations')
        .select('id, registration_status, active')
        .eq('patient_id', effectivePatientId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (user.platformRole === 'patient') {
        if (
          !regRow ||
          (regRow.registration_status !== 'APPROVED' && regRow.registration_status !== 'ACTIVE') ||
          regRow.active === false
        ) {
          res.status(403).json({
            error: 'Forbidden: Hospital Admin approval is required before booking appointments at this hospital.',
            code: 'FORBIDDEN_PATIENT_NOT_APPROVED',
          });
          return;
        }
      } else if (!regRow) {
        res.status(404).json({
          error: 'Patient registration not found at this hospital.',
          code: 'RESOURCE_NOT_FOUND',
        });
        return;
      } else if (
        regRow.registration_status !== 'APPROVED' ||
        regRow.active === false
      ) {
        res.status(403).json({
          error: `Cannot book appointment: patient registration status is ${regRow.registration_status}.`,
          code: 'FORBIDDEN_PATIENT_NOT_APPROVED',
        });
        return;
      }

      // Enforce atomic slot collision prevention per doctor/date/timeSlot
      const { data: sameSlotAppts } = await sb
        .from('appointments')
        .select('id, status')
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .eq('doctor_id', doctorId)
        .eq('appointment_date', effectiveApptDate)
        .eq('time_slot', timeSlot.trim());

      const slotTaken = (sameSlotAppts ?? []).some(
        (a: { status?: string }) => !['cancelled', 'no-show'].includes(String(a.status || '').toLowerCase())
      );
      if (slotTaken) {
        res.status(409).json({
          error: 'This doctor time slot is already booked.',
          code: 'SLOT_ALREADY_BOOKED',
        });
        return;
      }

      const bookingCode = `APT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const { data, error } = await sb
        .from('appointments')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          department_id: departmentId,
          doctor_id: doctorId,
          patient_id: effectivePatientId,
          patient_registration_id: regRow.id,
          booking_code: bookingCode,
          appointment_date: effectiveApptDate,
          time_slot: timeSlot.trim(),
          reason: reason?.trim() || null,
          status: 'confirmed',
        })
        .select()
        .single();

      if (error) {
        res.status(409).json({ error: error.message || 'Failed to create appointment.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'APPOINTMENT_CREATED',
        targetType: 'appointments',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });

      // WhatsApp reminders (only queued when the hospital has the feature switched on); never blocks booking.
      void scheduleAppointmentReminders(data).catch(() => undefined);

      res.status(201).json({ appointment: data });
    }
  );

  router.patch(
    '/api/hospitals/:hospitalId/branches/:branchId/appointments/:appointmentId',
    auth.authenticateFirebaseUser,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'receptionist', 'doctor'],
      allowSuperAdmin: true,
    }),
    validateRequest({
      params: RouteSchemas.hospitalBranchAppointmentParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.updateAppointmentBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, appointmentId } = req.params;
      const { status, appointmentDate, timeSlot, cancellationReason } = req.body as Record<string, string>;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existing } = await sb
        .from('appointments')
        .select('*')
        .eq('id', appointmentId)
        .maybeSingle();

      if (!existing) {
        res.status(404).json({ error: 'Appointment not found in this branch.' });
        return;
      }

      const decision = can(user, 'appointment:update', {
        hospitalId,
        branchId,
        recordScoped: true,
        resourceHospitalId: existing.hospital_id,
        resourceBranchId: existing.branch_id,
        resourcePatientId: existing.patient_id,
        resourceDoctorId: existing.doctor_id,
        requestedStatus: status || null,
        ipAddress: req.ip,
      });

      if (!decision.allowed) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      const existingStatus = String(existing.status || '').toLowerCase();
      if (existingStatus === 'completed' || existingStatus === 'cancelled') {
        res.status(409).json({
          error: `Appointment is in terminal state '${existing.status}' and cannot be modified.`,
          code: 'APPOINTMENT_TERMINAL_STATE',
        });
        return;
      }

      if (appointmentDate || timeSlot) {
        const nextDate = (appointmentDate || existing.appointment_date || '').trim();
        const nextSlot = (timeSlot || existing.time_slot || '').trim();
        const { data: slotConflicts } = await sb
          .from('appointments')
          .select('id, status')
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('doctor_id', existing.doctor_id)
          .eq('appointment_date', nextDate)
          .eq('time_slot', nextSlot);
        const hasConflict = (slotConflicts ?? []).some(
          (a: { id?: string; status?: string }) =>
            a.id !== appointmentId && !['cancelled', 'no-show'].includes(String(a.status || '').toLowerCase())
        );
        if (hasConflict) {
          res.status(409).json({
            error: 'Requested reschedule slot is already booked.',
            code: 'SLOT_ALREADY_BOOKED',
          });
          return;
        }
      }

      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (status) {
        updates.status = status;
        if (status === 'cancelled') updates.cancelled_at = new Date().toISOString();
      }
      if (appointmentDate) updates.appointment_date = appointmentDate;
      if (timeSlot) updates.time_slot = timeSlot;
      if (cancellationReason) updates.cancel_reason = cancellationReason;

      const { data, error } = await sb
        .from('appointments')
        .update(updates)
        .eq('id', appointmentId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .select()
        .single();

      if (error || !data) {
        res.status(502).json({ error: 'Failed to update appointment.' });
        return;
      }

      res.json({ appointment: data });
    }
  );

  // =========================================================================
  // WORKFLOW 6: FULL QUEUE LIFECYCLE (Start, Complete, Skip, No-Show, Pause, Resume)
  // =========================================================================
  const handleQueueEntryTransition = (
    actionName: 'start' | 'complete' | 'skip' | 'no-show'
  ) => async (req: Request, res: Response) => {
    const user = req.authUser!;
    const { hospitalId, branchId, sessionId } = req.params;
    const { entryId } = req.body as { entryId?: string };

    const effectiveRole = resolveEffectiveHospitalRole(
      user,
      hospitalId,
      actionName === 'start' || actionName === 'complete'
        ? ['hospital_admin', 'doctor']
        : ['hospital_admin', 'doctor', 'receptionist'],
      branchId
    );
    if (!effectiveRole) {
      res.status(403).json({ error: 'Forbidden: insufficient branch authorization.' });
      return;
    }

    const sb = getSupabaseServerClient();
    if (!sb) {
      res.status(503).json({ error: 'PostgreSQL database is not configured.' });
      return;
    }

    const { data: sessionRow } = await sb
      .from('queue_sessions')
      .select('id, hospital_id, branch_id, doctor_id, revision')
      .eq('id', sessionId)
      .maybeSingle();

    if (!sessionRow || sessionRow.hospital_id !== hospitalId || sessionRow.branch_id !== branchId) {
      res.status(404).json({ error: 'Queue session not found in your authorized branch.' });
      return;
    }

    if (effectiveRole === 'doctor') {
      const { data: doctorRow } = await sb
        .from('doctors')
        .select('id')
        .eq('id', sessionRow.doctor_id)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .eq('user_uid', user.uid)
        .eq('active', true)
        .maybeSingle();
      if (!doctorRow) {
        res.status(403).json({ error: 'Forbidden: doctors can only manage their own queue.' });
        return;
      }
    }

    if (entryId) {
      const { data: entryMatch } = await sb
        .from('queue_entries')
        .select('id, status')
        .eq('id', entryId)
        .eq('session_id', sessionId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();
      if (!entryMatch) {
        res.status(404).json({ error: 'Queue entry not found in this branch session.' });
        return;
      }
    }

    const statusFilter =
      actionName === 'start'
        ? ['called']
        : actionName === 'complete'
          ? ['in-consultation']
          : ['waiting', 'called'];

    let entryQuery = sb
      .from('queue_entries')
      .select('*')
      .eq('session_id', sessionId)
      .eq('hospital_id', hospitalId)
      .eq('branch_id', branchId)
      .in('status', statusFilter);
    if (entryId) {
      entryQuery = entryQuery.eq('id', entryId);
    }

    const { data: targetEntry } = await entryQuery.limit(1).maybeSingle();
    if (!targetEntry) {
      res.status(409).json({ error: `No eligible queue entry found for '${actionName}'.` });
      return;
    }

    const nowIso = new Date().toISOString();
    const targetUpdate: Record<string, unknown> = { updated_at: nowIso };
    if (actionName === 'start') {
      targetUpdate.status = 'in-consultation';
      targetUpdate.extended_status = 'in-consultation';
      targetUpdate.started_at = nowIso;
    } else if (actionName === 'complete') {
      // STRICT BUSINESS RULE: Completing consultation NEVER auto-calls the next patient!
      targetUpdate.status = 'completed';
      targetUpdate.extended_status = 'completed';
      targetUpdate.completed_at = nowIso;
    } else if (actionName === 'skip') {
      targetUpdate.status = 'skipped';
      targetUpdate.extended_status = 'skipped';
    } else {
      targetUpdate.status = 'no-show';
      targetUpdate.extended_status = 'no-show';
    }

    const { data: updated, error } = await sb
      .from('queue_entries')
      .update(targetUpdate)
      .eq('id', targetEntry.id)
      .eq('hospital_id', hospitalId)
      .eq('branch_id', branchId)
      .select()
      .single();

    if (error) {
      res.status(502).json({ error: `Queue transition '${actionName}' failed.` });
      return;
    }

    await sb
      .from('queue_sessions')
      .update({ revision: (sessionRow.revision || 0) + 1, updated_at: nowIso })
      .eq('id', sessionId)
      .eq('hospital_id', hospitalId)
      .eq('branch_id', branchId);

    const eventTypeMap: Record<'start' | 'complete' | 'skip' | 'no-show', string> = {
      start: 'CONSULTATION_STARTED',
      complete: 'CONSULTATION_COMPLETED',
      skip: 'SKIPPED',
      'no-show': 'NO_SHOW',
    };
    await sb.from('queue_events').insert({
      session_id: sessionId,
      queue_entry_id: targetEntry.id,
      hospital_id: hospitalId,
      branch_id: branchId,
      doctor_id: sessionRow.doctor_id,
      event_type: eventTypeMap[actionName],
      from_status: targetEntry.status,
      to_status: String(targetUpdate.status),
      actor_uid: user.uid,
      actor_role: effectiveRole,
      payload: { token_number: targetEntry.token_number },
    });

    res.json({ entry: updated, autoCalledNext: false });
  };

  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/start',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'doctor']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queueActionBody,
    }),
    handleQueueEntryTransition('start')
  );
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/complete',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'doctor']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queueActionBody,
    }),
    handleQueueEntryTransition('complete')
  );
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/skip',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'doctor', 'receptionist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queueActionBody,
    }),
    handleQueueEntryTransition('skip')
  );
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/no-show',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'doctor', 'receptionist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queueActionBody,
    }),
    handleQueueEntryTransition('no-show')
  );

  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/queues/:sessionId/pause-state',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'doctor']),
    validateRequest({
      params: RouteSchemas.hospitalBranchSessionParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.queuePauseBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, sessionId } = req.params;
      const { isPaused, delayMinutes } = req.body as { isPaused?: boolean; delayMinutes?: number };
      const effectiveRole = resolveEffectiveHospitalRole(
        user,
        hospitalId,
        ['hospital_admin', 'doctor'],
        branchId
      );
      if (!effectiveRole) {
        res.status(403).json({ error: 'Forbidden: insufficient branch authorization.' });
        return;
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data: sessionRow } = await sb
        .from('queue_sessions')
        .select('id, hospital_id, branch_id, doctor_id, revision')
        .eq('id', sessionId)
        .maybeSingle();
      if (!sessionRow || sessionRow.hospital_id !== hospitalId || sessionRow.branch_id !== branchId) {
        res.status(404).json({ error: 'Queue session not found.' });
        return;
      }
      if (effectiveRole === 'doctor') {
        const { data: doctorRow } = await sb
          .from('doctors')
          .select('id')
          .eq('id', sessionRow.doctor_id)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .eq('user_uid', user.uid)
          .eq('active', true)
          .maybeSingle();
        if (!doctorRow) {
          res.status(403).json({ error: 'Forbidden: doctors can only modify their own queue.' });
          return;
        }
      }
      const { data, error } = await sb
        .from('queue_sessions')
        .update({
          ...(typeof isPaused === 'boolean' ? { is_paused: isPaused } : {}),
          ...(typeof delayMinutes === 'number' ? { delay_minutes: Math.max(0, delayMinutes) } : {}),
          revision: (sessionRow.revision || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sessionId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .select()
        .single();
      if (error) {
        res.status(502).json({ error: 'Failed to update queue pause/delay state.' });
        return;
      }
      res.json({ session: data });
    }
  );

  // =========================================================================
  // WORKFLOW 7: MARK NOTIFICATION READ
  // =========================================================================
  router.patch(
    '/api/notifications/:notificationId/read',
    auth.authenticateFirebaseUser,
    auth.authorize('notification:mark_read'),
    validateRequest({
      params: RouteSchemas.notificationParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.emptyBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { notificationId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existing } = await sb
        .from('notifications')
        .select('*')
        .eq('id', notificationId)
        .maybeSingle();

      if (!existing) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }

      const decision = can(user, 'notification:mark_read', {
        recordScoped: true,
        resourceHospitalId: existing.hospital_id,
        resourceBranchId: existing.branch_id,
        resourcePatientId: existing.patient_id,
        resourceDoctorId: existing.doctor_id,
        ipAddress: req.ip,
      });

      if (!decision.allowed) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      const { data, error } = await sb
        .from('notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('id', notificationId)
        .select()
        .maybeSingle();
      if (error || !data) {
        res.status(404).json({ error: 'Notification not found or unauthorized.' });
        return;
      }
      res.json({ notification: data });
    }
  );

  // =========================================================================
  // WORKFLOW 8: DOCTOR DOCUMENT ACCESS REQUEST & PATIENT REJECTION
  // =========================================================================
  router.post(
    '/api/medical-records/requests',
    auth.authenticateFirebaseUser,
    auth.authorize('medical_record:request_access', (req) => ({
      hospitalId: typeof req.body?.hospitalId === 'string' ? req.body.hospitalId : undefined,
      branchId: typeof req.body?.branchId === 'string' ? req.body.branchId : undefined,
      patientId: typeof req.body?.patientId === 'string' ? req.body.patientId : undefined,
    })),
    validateRequest({
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.requestMedicalDocAccessBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, departmentId, patientId, requestedCategories, reason } = req.body as {
        hospitalId: string;
        branchId: string;
        departmentId: string;
        patientId: string;
        requestedCategories: string[];
        reason?: string;
      };

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const [{ data: branchRow }, { data: deptRow }, { data: regRow }] = await Promise.all([
        sb.from('hospital_branches').select('id').eq('id', branchId).eq('hospital_id', hospitalId).maybeSingle(),
        sb
          .from('departments')
          .select('id')
          .eq('id', departmentId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle(),
        sb
          .from('patient_hospital_registrations')
          .select('id, registration_status, active')
          .eq('hospital_id', hospitalId)
          .eq('patient_id', patientId)
          .maybeSingle(),
      ]);

      if (!branchRow || !deptRow || !regRow || regRow.registration_status !== 'APPROVED' || regRow.active === false) {
        res.status(404).json({ error: 'Target branch, department, or registered patient not found.' });
        return;
      }

      const { data, error } = await sb
        .from('document_access_requests')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          department_id: departmentId,
          doctor_id: user.doctorId!,
          patient_id: patientId,
          requested_categories: requestedCategories,
          reason: reason?.trim() || 'Clinical consultation review',
          status: 'PENDING_PATIENT_APPROVAL',
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to create document access request.' });
        return;
      }
      res.status(201).json({ request: data });
    }
  );

  // =========================================================================
  // WORKFLOW 9: PHARMACY ORDER SUBMIT, STATUS TRANSITION & INVENTORY ADD
  // =========================================================================
  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/orders',
    auth.authenticateFirebaseUser,
    pharmacyOrderCreateLimiter,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'pharmacist'],
      allowSuperAdmin: true,
    }),
    auth.authorize('pharmacy:create_order', (req) => ({
      hospitalId: req.params.hospitalId,
      branchId: req.params.branchId,
      patientId: typeof req.body?.patientId === 'string' ? req.body.patientId : undefined,
    })),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createPharmacyOrderBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId } = req.params;
      const { pharmacyStoreId, patientId, fulfilmentMode, deliveryAddress, notes } = req.body as Record<string, string>;

      const effectivePatientId = user.platformRole === 'patient' ? user.patientId || '' : patientId || '';
      if (!effectivePatientId) {
        res.status(400).json({ error: 'patientId is required when creating a pharmacy order as staff.' });
        return;
      }
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const [{ data: storeRow }, { data: regRow }] = await Promise.all([
        sb
          .from('pharmacy_stores')
          .select('id')
          .eq('id', pharmacyStoreId)
          .eq('hospital_id', hospitalId)
          .eq('branch_id', branchId)
          .maybeSingle(),
        sb
          .from('patient_hospital_registrations')
          .select('id, registration_status, active')
          .eq('patient_id', effectivePatientId)
          .eq('hospital_id', hospitalId)
          .maybeSingle(),
      ]);

      if (!storeRow) {
        res.status(404).json({ error: 'Pharmacy store not found in this branch.' });
        return;
      }
      if (!regRow) {
        res.status(user.platformRole === 'patient' ? 403 : 404).json({
          error:
            user.platformRole === 'patient'
              ? 'Forbidden: Hospital Admin approval is required before placing pharmacy orders.'
              : 'Patient registration not found in this hospital.',
        });
        return;
      }
      if (regRow.registration_status !== 'APPROVED' || regRow.active === false) {
        res.status(403).json({
          error: 'Patient registration is not approved for pharmacy orders.',
          code: 'FORBIDDEN_PATIENT_NOT_APPROVED',
        });
        return;
      }

      const normalizedMode =
        fulfilmentMode === 'HOME_DELIVERY' || fulfilmentMode === 'DELIVERY'
          ? 'HOME_DELIVERY'
          : 'BRANCH_PICKUP';
      const { data, error } = await sb
        .from('pharmacy_orders')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          pharmacy_store_id: pharmacyStoreId,
          patient_id: effectivePatientId,
          order_code: `RX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          fulfilment_mode: normalizedMode,
          delivery_address: deliveryAddress?.trim() || null,
          status: 'REQUESTED',
          clarification_note: notes?.trim() || null,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to submit pharmacy order.' });
        return;
      }
      res.status(201).json({ order: data });
    }
  );

  router.patch(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/orders/:orderId/status',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchOrderParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.updatePharmacyOrderStatusBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, orderId } = req.params;
      const { status, pharmacistNotes } = req.body as { status: string; pharmacistNotes?: string };
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data: existing } = await sb
        .from('pharmacy_orders')
        .select('id, status')
        .eq('id', orderId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();

      if (!existing) {
        res.status(404).json({ error: 'Pharmacy order not found in your branch.' });
        return;
      }

      const currentStatus = String(existing.status || '').trim().toUpperCase();
      const targetStatus = status.trim().toUpperCase();
      if (PHARMACY_TERMINAL_STATUSES.has(currentStatus)) {
        res.status(409).json({
          error: `Pharmacy order is already in terminal state '${currentStatus}'.`,
          code: 'PHARMACY_ORDER_TERMINAL_STATE',
        });
        return;
      }
      const allowedNext = PHARMACY_ORDER_TRANSITIONS[currentStatus] || [];
      if (currentStatus !== targetStatus && !allowedNext.includes(targetStatus)) {
        res.status(409).json({
          error: `Invalid pharmacy order transition from '${currentStatus}' to '${targetStatus}'.`,
          code: 'INVALID_PHARMACY_ORDER_TRANSITION',
        });
        return;
      }

      const { data, error } = await sb
        .from('pharmacy_orders')
        .update({
          status: targetStatus,
          reviewed_by_uid: user.uid,
          ...(pharmacistNotes ? { clarification_note: pharmacistNotes.trim() } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .select()
        .single();
      if (error || !data) {
        res.status(404).json({ error: 'Pharmacy order not found in your branch.' });
        return;
      }
      res.json({ order: data });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/branches/:branchId/pharmacy/inventory',
    auth.authenticateFirebaseUser,
    auth.requireBranchAccess(['hospital_admin', 'pharmacist']),
    validateRequest({
      params: RouteSchemas.hospitalBranchParams,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createPharmacyInventoryBody,
    }),
    async (req: Request, res: Response) => {
      const { hospitalId, branchId } = req.params;
      const {
        pharmacyStoreId,
        sku,
        medicineName,
        genericName,
        dosageForm,
        strength,
        batchNumber,
        expiryDate,
        quantityOnHand,
        reorderThreshold,
        reorderLevel,
        unitPriceCents,
        prescriptionRequired,
      } = req.body as Record<string, unknown>;

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: storeRow } = await sb
        .from('pharmacy_stores')
        .select('id')
        .eq('id', String(pharmacyStoreId))
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();
      if (!storeRow) {
        res.status(404).json({ error: 'Pharmacy store not found in this branch.' });
        return;
      }

      const defaultExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const { data, error } = await sb
        .from('pharmacy_inventory_items')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          pharmacy_store_id: String(pharmacyStoreId),
          sku:
            typeof sku === 'string' && sku.trim()
              ? sku.trim().toUpperCase()
              : `SKU-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          medicine_name: String(medicineName).trim(),
          generic_name: typeof genericName === 'string' ? genericName.trim() : null,
          dosage_form: typeof dosageForm === 'string' && dosageForm.trim() ? dosageForm.trim() : 'Tablet',
          strength: typeof strength === 'string' ? strength.trim() : null,
          batch_number: typeof batchNumber === 'string' && batchNumber.trim() ? batchNumber.trim() : 'BATCH-01',
          expiry_date: typeof expiryDate === 'string' && expiryDate.trim() ? expiryDate.trim() : defaultExpiry,
          quantity_on_hand: Math.max(0, Math.floor(Number(quantityOnHand) || 0)),
          reorder_level: Math.max(0, Math.floor(Number(reorderLevel ?? reorderThreshold) || 20)),
          unit_price_cents: Math.max(0, Math.floor(Number(unitPriceCents) || 0)),
          requires_prescription: prescriptionRequired !== false,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to add inventory item.' });
        return;
      }
      res.status(201).json({ item: data });
    }
  );

  // =========================================================================
  // WORKFLOW 10: HOSPITAL PROMOTIONS CRUD (Approved + Active Hospitals Only)
  // =========================================================================
  router.get(
    '/api/hospitals/:hospitalId/promotions',
    auth.authenticateFirebaseUser,
    auth.requireApprovedPatientHospitalAccess({
      allowStaffRoles: ['hospital_admin', 'doctor', 'receptionist', 'pharmacist'],
      allowSuperAdmin: true,
    }),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
    }),
    async (req: Request, res: Response) => {
      const { hospitalId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }
      const { data, error } = await sb
        .from('hospital_promotions')
        .select('*')
        .eq('hospital_id', hospitalId)
        .order('created_at', { ascending: false });
      if (error) {
        res.status(502).json({ error: 'Failed to load hospital promotions.' });
        return;
      }
      res.json({ items: data ?? [] });
    }
  );

  router.post(
    '/api/hospitals/:hospitalId/promotions',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.createPromotionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId } = req.params;
      const { branchId, title, description, category, ctaLabel, validFrom, validUntil } = req.body as Record<
        string,
        string
      >;

      if (user.platformRole !== 'platform_super_admin') {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);
        if (!scope.allBranches) {
          if (!branchId || !scope.branchIds.includes(branchId)) {
            res.status(403).json({
              error: 'Forbidden: branch-restricted hospital admins may only create promotions for their authorized branch.',
              code: 'FORBIDDEN_BRANCH_SCOPE',
            });
            return;
          }
        }
      }

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      if (branchId) {
        const { data: branchRow } = await sb
          .from('hospital_branches')
          .select('id')
          .eq('id', branchId)
          .eq('hospital_id', hospitalId)
          .maybeSingle();
        if (!branchRow) {
          res.status(404).json({ error: 'Hospital branch not found.' });
          return;
        }
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const defaultUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const { data, error } = await sb
        .from('hospital_promotions')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId || null,
          title: title.trim(),
          description: description.trim(),
          category: category || 'health-package',
          cta_label: ctaLabel?.trim() || 'Learn More',
          valid_from: validFrom || todayIso,
          valid_until: validUntil || defaultUntil,
          active: true,
          created_by_uid: user.uid,
        })
        .select()
        .single();
      if (error) {
        res.status(409).json({ error: error.message || 'Failed to create hospital promotion.' });
        return;
      }
      res.status(201).json({ promotion: data });
    }
  );

  router.delete(
    '/api/hospitals/:hospitalId/promotions/:promotionId',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalPromotionParams,
      query: RouteSchemas.emptyQuery,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, promotionId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: existing } = await sb
        .from('hospital_promotions')
        .select('id, hospital_id, branch_id')
        .eq('id', promotionId)
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      if (!existing) {
        res.status(404).json({ error: 'Promotion not found.' });
        return;
      }

      if (user.platformRole !== 'platform_super_admin') {
        const scope = getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);
        if (!scope.allBranches && (!existing.branch_id || !scope.branchIds.includes(existing.branch_id))) {
          res.status(404).json({ error: 'Promotion not found.' });
          return;
        }
      }

      const { error } = await sb
        .from('hospital_promotions')
        .delete()
        .eq('id', promotionId)
        .eq('hospital_id', hospitalId);
      if (error) {
        res.status(502).json({ error: 'Failed to delete promotion.' });
        return;
      }
      res.json({ deleted: true });
    }
  );

  return router;
}
