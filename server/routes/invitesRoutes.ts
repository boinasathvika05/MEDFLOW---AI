/**
 * Secure staff invitations, hospital join settings (hide from directory / join code),
 * and reception check-in verification.
 *
 * Invitation codes are random, shown to the inviter exactly once, stored only as a SHA-256 hash,
 * single-use, expire in 7 days, can be locked to the invitee's email/phone, and every step is audited.
 */
import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getSupabaseServerClient } from '../config/env';
import { type createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import { RouteSchemas, uuidSchema, validateRequest } from '../services/authorizationPolicy';
import { revokeUserSessions } from '../services/sessionSecurityService';
import { createRateLimiter } from '../utils/security';

type Auth = ReturnType<typeof createAuthMiddleware>;

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function randomCode(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

/** Strip separators/case so "abcd-efgh" and "ABCDEFGH" are the same code. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashInviteCode(raw: string): string {
  return crypto.createHash('sha256').update(normalizeCode(raw)).digest('hex');
}

export function formatInviteCode(code: string): string {
  return code.match(/.{1,4}/g)?.join('-') ?? code;
}

/** Normalises an email (lowercase) or phone (last 10 digits) so a contact lock compares reliably. */
export function normalizeContact(raw: string): string {
  const v = raw.trim().toLowerCase();
  if (v.includes('@')) return v;
  const digits = v.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export const CHECKIN_PAYMENT_STATUSES = ['PAID', 'UNPAID', 'NOT_REQUIRED'] as const;

const Schemas = {
  invitationParams: z.object({ hospitalId: uuidSchema, invitationId: uuidSchema }).strict(),
  appointmentParams: z.object({ hospitalId: uuidSchema, branchId: uuidSchema, appointmentId: uuidSchema }).strict(),
  createInvite: z
    .object({
      role: z.enum(['hospital_admin', 'receptionist', 'doctor', 'pharmacist']),
      branchId: uuidSchema.optional(),
      inviteeName: z.string().trim().min(2).max(120),
      inviteeContact: z.string().trim().min(5).max(120).optional(),
    })
    .strict(),
  accept: z.object({ code: z.string().trim().min(8).max(40) }).strict(),
  joinSettings: z
    .object({ directoryVisible: z.boolean().optional(), regenerateCode: z.boolean().optional() })
    .strict()
    .refine((b) => b.directoryVisible !== undefined || b.regenerateCode === true, { message: 'Nothing to change.' }),
  lookup: z.object({ code: z.string().trim().min(8).max(20) }).strict(),
  verify: z
    .object({
      idVerified: z.boolean(),
      detailsVerified: z.boolean(),
      decision: z.enum(['APPROVED', 'REJECTED']),
      note: z.string().trim().max(300).optional(),
    })
    .strict()
    .refine((b) => b.decision === 'REJECTED' || (b.idVerified && b.detailsVerified), {
      message: 'Approve only after the photo ID and appointment details are both confirmed.',
    }),
};

function effectiveStatus(row: { status: string; expires_at: string }): string {
  return row.status === 'PENDING' && new Date(row.expires_at).getTime() < Date.now() ? 'EXPIRED' : row.status;
}

export function createInvitesRouter(auth: Auth): Router {
  const router = Router();
  const writeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 60, keyPrefix: 'invite-write' });
  const readLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 200, keyPrefix: 'invite-read' });
  const acceptLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 10, keyPrefix: 'invite-accept' });
  const lookupLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 15, keyPrefix: 'join-lookup' });
  const noDb = (res: Response) => res.status(503).json({ error: 'PostgreSQL database is not configured.' });

  // ---- Admin: create invitation -------------------------------------------------
  router.post(
    '/api/hospitals/:hospitalId/invitations',
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery, body: Schemas.createInvite }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const { role, branchId, inviteeName, inviteeContact } = req.body as z.infer<typeof Schemas.createInvite>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);

      if (role === 'hospital_admin' && user.platformRole !== 'platform_super_admin') {
        res.status(403).json({ error: 'Only the platform owner can invite a hospital administrator.' });
        return;
      }
      if (role !== 'hospital_admin' && !branchId) {
        res.status(400).json({ error: 'Choose the branch this person will work at.' });
        return;
      }
      if (branchId) {
        const { data: branch } = await sb
          .from('hospital_branches')
          .select('id')
          .eq('id', branchId)
          .eq('hospital_id', hospitalId)
          .maybeSingle();
        if (!branch) {
          res.status(404).json({ error: 'Branch not found in this hospital.' });
          return;
        }
      }

      const code = randomCode(16);
      const { data, error } = await sb
        .from('staff_invitations')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId ?? null,
          role,
          invitee_name: inviteeName,
          invitee_contact: inviteeContact ? normalizeContact(inviteeContact) : null,
          token_hash: hashInviteCode(code),
          expires_at: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
          invited_by_uid: user.uid,
        })
        .select('id, role, branch_id, invitee_name, expires_at, status, created_at')
        .single();
      if (error || !data) {
        res.status(502).json({ error: 'Could not create the invitation.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'STAFF_INVITATION_CREATED',
        targetType: 'staff_invitations',
        targetId: data.id,
        hospitalId,
        branchId: branchId ?? null,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { role, contactLocked: Boolean(inviteeContact) },
      });
      // The code is returned ONCE; only its hash is stored.
      res.status(201).json({ invitation: data, code: formatInviteCode(code) });
    }
  );

  // ---- Admin: invitation history --------------------------------------------------
  router.get(
    '/api/hospitals/:hospitalId/invitations',
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data, error } = await sb
        .from('staff_invitations')
        .select('id, role, branch_id, invitee_name, status, expires_at, accepted_at, revoked_at, created_at, invitee_contact')
        .eq('hospital_id', String(req.params.hospitalId))
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) {
        res.status(502).json({ error: 'Could not load invitations.' });
        return;
      }
      const invitations = (data ?? []).map((r: any) => ({
        id: r.id,
        role: r.role,
        branchId: r.branch_id,
        inviteeName: r.invitee_name,
        contactLocked: Boolean(r.invitee_contact),
        status: effectiveStatus(r),
        expiresAt: r.expires_at,
        acceptedAt: r.accepted_at,
        revokedAt: r.revoked_at,
        createdAt: r.created_at,
      }));
      res.json({ invitations });
    }
  );

  // ---- Admin: revoke --------------------------------------------------------------
  router.post(
    '/api/hospitals/:hospitalId/invitations/:invitationId/revoke',
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: Schemas.invitationParams, query: RouteSchemas.emptyQuery, body: z.object({}).strict() }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, invitationId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data, error } = await sb
        .from('staff_invitations')
        .update({ status: 'REVOKED', revoked_at: new Date().toISOString() })
        .eq('id', invitationId)
        .eq('hospital_id', hospitalId)
        .eq('status', 'PENDING')
        .select('id')
        .maybeSingle();
      if (error || !data) {
        res.status(409).json({ error: 'Only a pending invitation can be revoked.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'STAFF_INVITATION_REVOKED',
        targetType: 'staff_invitations',
        targetId: invitationId,
        hospitalId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
      });
      res.json({ ok: true });
    }
  );

  // ---- Invitee: accept (authenticated, rate limited, generic failures) -------------
  router.post(
    '/api/invitations/accept',
    auth.authenticateFirebaseUser,
    acceptLimiter,
    validateRequest({ query: RouteSchemas.emptyQuery, body: Schemas.accept }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const generic = () => res.status(400).json({ error: 'This invitation code is not valid. Ask your hospital for a new one.' });

      const { data: inv } = await sb
        .from('staff_invitations')
        .select('id, hospital_id, branch_id, role, invitee_contact, status, expires_at')
        .eq('token_hash', hashInviteCode(String(req.body.code)))
        .maybeSingle();
      if (!inv || effectiveStatus(inv) !== 'PENDING') {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'STAFF_INVITATION_ACCEPT_FAILED',
          targetType: 'staff_invitations',
          targetId: inv?.id ?? 'unknown',
          hospitalId: inv?.hospital_id ?? null,
          outcome: 'DENIED',
          requestId: req.requestId,
        });
        return generic();
      }

      if (inv.invitee_contact) {
        const { data: profile } = await sb
          .from('user_profiles')
          .select('email, phone')
          .eq('firebase_uid', user.uid)
          .maybeSingle();
        const mine = [profile?.email, profile?.phone, user.email]
          .filter((v): v is string => typeof v === 'string' && v.length > 0)
          .map(normalizeContact);
        if (!mine.includes(inv.invitee_contact)) {
          await recordAuditLog({
            actorUid: user.uid,
            actorEmail: user.email,
            actorRole: user.platformRole,
            action: 'STAFF_INVITATION_CONTACT_MISMATCH',
            targetType: 'staff_invitations',
            targetId: inv.id,
            hospitalId: inv.hospital_id,
            outcome: 'DENIED',
            requestId: req.requestId,
          });
          return generic();
        }
      }

      // Claim first (single-use, race-safe), then grant the membership.
      const { data: claimed } = await sb
        .from('staff_invitations')
        .update({ status: 'ACCEPTED', accepted_by_uid: user.uid, accepted_at: new Date().toISOString() })
        .eq('id', inv.id)
        .eq('status', 'PENDING')
        .select('id')
        .maybeSingle();
      if (!claimed) return generic();

      const { error: memErr } = await sb.from('hospital_memberships').upsert(
        {
          user_uid: user.uid,
          hospital_id: inv.hospital_id,
          branch_id: inv.branch_id,
          role: inv.role,
          active: true,
          membership_status: 'APPROVED',
          all_branches_access: inv.role === 'hospital_admin' && !inv.branch_id,
          assigned_by_uid: null,
          approved_at: new Date().toISOString(),
          revoked_at: null,
        },
        { onConflict: 'user_uid,hospital_id,role' }
      );
      if (memErr) {
        await recordAuditLog({
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.platformRole,
          action: 'STAFF_INVITATION_GRANT_FAILED',
          targetType: 'staff_invitations',
          targetId: inv.id,
          hospitalId: inv.hospital_id,
          outcome: 'FAILURE',
          requestId: req.requestId,
        });
        res.status(502).json({ error: 'Could not finish joining. Ask your hospital to send a new invitation.' });
        return;
      }

      await revokeUserSessions({
        targetUid: user.uid,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        reason: `INVITE_ACCEPTED_${String(inv.role).toUpperCase()}`,
        hospitalId: inv.hospital_id,
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'STAFF_INVITATION_ACCEPTED',
        targetType: 'staff_invitations',
        targetId: inv.id,
        hospitalId: inv.hospital_id,
        branchId: inv.branch_id,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { role: inv.role },
      });
      res.json({ ok: true, role: inv.role, requiresRelogin: true });
    }
  );

  // ---- Admin: join settings (directory visibility + join code for QR) ----------------
  router.get(
    '/api/hospitals/:hospitalId/join-settings',
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data } = await sb
        .from('hospital_join_settings')
        .select('directory_visible, join_code')
        .eq('hospital_id', String(req.params.hospitalId))
        .maybeSingle();
      res.json({ directoryVisible: data?.directory_visible ?? true, joinCode: data?.join_code ?? null });
    }
  );

  router.put(
    '/api/hospitals/:hospitalId/join-settings',
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireRecentReauth(),
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({ params: RouteSchemas.hospitalParam, query: RouteSchemas.emptyQuery, body: Schemas.joinSettings }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const body = req.body as z.infer<typeof Schemas.joinSettings>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: existing } = await sb
        .from('hospital_join_settings')
        .select('directory_visible, join_code')
        .eq('hospital_id', hospitalId)
        .maybeSingle();

      const directoryVisible = body.directoryVisible ?? existing?.directory_visible ?? true;
      // A hidden hospital must have a code, otherwise patients could never find it.
      let joinCode: string | null = existing?.join_code ?? null;
      if (body.regenerateCode || (!directoryVisible && !joinCode)) joinCode = randomCode(8);

      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { error } = await sb.from('hospital_join_settings').upsert(
          {
            hospital_id: hospitalId,
            directory_visible: directoryVisible,
            join_code: joinCode,
            updated_by_uid: user.uid,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'hospital_id' }
        );
        if (!error) {
          lastError = null;
          break;
        }
        lastError = error;
        if (error.code === '23505') joinCode = randomCode(8);
        else break;
      }
      if (lastError) {
        res.status(502).json({ error: 'Could not save the join settings.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'HOSPITAL_JOIN_SETTINGS_UPDATED',
        targetType: 'hospital_join_settings',
        targetId: hospitalId,
        hospitalId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { directoryVisible, codeRegenerated: Boolean(body.regenerateCode) },
      });
      res.json({ directoryVisible, joinCode });
    }
  );

  // ---- Patient: find a hospital by its join code (QR) ---------------------------------
  router.post(
    '/api/patients/hospital-lookup',
    auth.authenticateFirebaseUser,
    lookupLimiter,
    auth.authorize('patient:request_hospital_registration'),
    validateRequest({ query: RouteSchemas.emptyQuery, body: Schemas.lookup }),
    async (req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const code = normalizeCode(String(req.body.code));
      const notFound = () => res.status(404).json({ error: 'No hospital matches that code.' });
      if (code.length !== 8) return notFound();
      const { data: setting } = await sb
        .from('hospital_join_settings')
        .select('hospital_id')
        .eq('join_code', code)
        .maybeSingle();
      if (!setting) return notFound();
      const { data: h } = await sb
        .from('hospitals')
        .select('id, display_name, hospital_branches(id, name, active)')
        .eq('id', setting.hospital_id)
        .eq('onboarding_status', 'APPROVED')
        .eq('operational_active', true)
        .maybeSingle();
      if (!h) return notFound();
      const branches = ((h as any).hospital_branches ?? [])
        .filter((b: { active: boolean }) => b.active)
        .map((b: { id: string; name: string }) => ({ id: b.id, name: b.name }));
      if (branches.length === 0) return notFound();
      res.json({ hospital: { id: h.id, name: (h as any).display_name, branches } });
    }
  );

  // ---- Reception: check-in verification -------------------------------------------------
  const verifyBase = '/api/hospitals/:hospitalId/branches/:branchId/appointments/:appointmentId/checkin-verification';

  router.get(
    verifyBase,
    auth.authenticateFirebaseUser,
    readLimiter,
    auth.requireBranchAccess(['hospital_admin', 'receptionist']),
    validateRequest({ params: Schemas.appointmentParams, query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const { hospitalId, branchId, appointmentId } = req.params;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: appt } = await sb
        .from('appointments')
        .select('id, patient_id, doctor_id, booking_code, appointment_date, time_slot, reason, status')
        .eq('id', appointmentId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();
      if (!appt) {
        res.status(404).json({ error: 'Appointment not found in this branch.' });
        return;
      }
      const [{ data: patient }, { data: doctor }, { data: latest }] = await Promise.all([
        sb.from('patients').select('full_name, phone, date_of_birth').eq('id', appt.patient_id).maybeSingle(),
        sb.from('doctors').select('full_name, specialization').eq('id', appt.doctor_id).maybeSingle(),
        sb
          .from('checkin_verifications')
          .select('id, decision, id_verified, details_verified, payment_status, note, created_at')
          .eq('appointment_id', appointmentId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      res.json({
        appointment: {
          id: appt.id,
          bookingCode: appt.booking_code,
          date: appt.appointment_date,
          timeSlot: appt.time_slot,
          reason: appt.reason,
          status: appt.status,
          patientName: patient?.full_name ?? null,
          patientPhone: patient?.phone ?? null,
          patientDob: patient?.date_of_birth ?? null,
          doctorName: doctor?.full_name ?? null,
          doctorSpecialization: doctor?.specialization ?? null,
        },
        // Online payments are not enabled yet, so nothing is owed through the app.
        paymentStatus: 'NOT_REQUIRED',
        latest: latest ?? null,
      });
    }
  );

  router.post(
    verifyBase,
    auth.authenticateFirebaseUser,
    writeLimiter,
    auth.requireBranchAccess(['hospital_admin', 'receptionist']),
    validateRequest({ params: Schemas.appointmentParams, query: RouteSchemas.emptyQuery, body: Schemas.verify }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const { hospitalId, branchId, appointmentId } = req.params;
      const body = req.body as z.infer<typeof Schemas.verify>;
      const sb = getSupabaseServerClient();
      if (!sb) return noDb(res);
      const { data: appt } = await sb
        .from('appointments')
        .select('id, patient_id, status')
        .eq('id', appointmentId)
        .eq('hospital_id', hospitalId)
        .eq('branch_id', branchId)
        .maybeSingle();
      if (!appt) {
        res.status(404).json({ error: 'Appointment not found in this branch.' });
        return;
      }
      const status = String(appt.status || '').toLowerCase();
      if (['cancelled', 'completed', 'no-show'].includes(status)) {
        res.status(409).json({ error: `Cannot verify an appointment with status '${appt.status}'.` });
        return;
      }
      const { data, error } = await sb
        .from('checkin_verifications')
        .insert({
          hospital_id: hospitalId,
          branch_id: branchId,
          appointment_id: appointmentId,
          patient_id: appt.patient_id,
          verified_by_uid: user.uid,
          id_verified: body.idVerified,
          details_verified: body.detailsVerified,
          payment_status: 'NOT_REQUIRED',
          decision: body.decision,
          note: body.note ?? null,
        })
        .select('id, decision, id_verified, details_verified, payment_status, note, created_at')
        .single();
      if (error || !data) {
        res.status(502).json({ error: 'Could not save the verification.' });
        return;
      }
      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: body.decision === 'APPROVED' ? 'CHECKIN_VERIFIED' : 'CHECKIN_REJECTED',
        targetType: 'checkin_verifications',
        targetId: data.id,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { appointmentId },
      });
      res.status(201).json({ verification: data });
    }
  );

  return router;
}
