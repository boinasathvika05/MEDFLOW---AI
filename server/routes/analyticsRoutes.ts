import { getHospitalFeatures } from '../services/featureService';
import { Router, type Request, type Response } from 'express';
import {
  ENV,
  getSupabaseServerClient,
  isFirebaseConfigured,
  isSupabaseConfigured,
  isSupabaseJwtBridgeConfigured,
} from '../config/env';
import type { createAuthMiddleware } from '../middleware/auth';
import { recordAuditLog } from '../services/auditService';
import {
  can,
  getAuthorizedBranchScopeForHospital,
  RouteSchemas,
  validateRequest,
} from '../services/authorizationPolicy';
import { escapeSqlLikePattern } from '../utils/security';

type AnalyticsPeriod = 'daily' | 'monthly' | 'annual';

function resolvePeriodRange(
  period: AnalyticsPeriod,
  startParam?: string,
  endParam?: string
): {
  startIso: string;
  endIso: string;
  prevStartIso: string;
  prevEndIso: string;
} {
  const now = new Date();
  let end = endParam ? new Date(endParam) : now;
  if (Number.isNaN(end.getTime())) end = now;

  let start: Date;
  if (startParam) {
    start = new Date(startParam);
    if (Number.isNaN(start.getTime())) {
      start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    }
  } else if (period === 'daily') {
    start = new Date(end.getTime() - 14 * 24 * 60 * 60 * 1000);
  } else if (period === 'annual') {
    start = new Date(end.getFullYear(), 0, 1);
  } else {
    start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  }

  const spanMs = Math.max(24 * 60 * 60 * 1000, end.getTime() - start.getTime());
  const prevEnd = new Date(start.getTime());
  const prevStart = new Date(start.getTime() - spanMs);

  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    prevStartIso: prevStart.toISOString(),
    prevEndIso: prevEnd.toISOString(),
  };
}

function pctChange(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function createAnalyticsAndControlCenterRouter(
  auth: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  // =========================================================================
  // MODULE 4 — HOSPITAL ADMIN ANALYTICS (Real PostgreSQL Data Only)
  // =========================================================================
  router.get(
    '/api/hospitals/:hospitalId/analytics',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.analyticsQuery,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const requestedBranchId = req.query.branchId ? String(req.query.branchId).trim() : null;

      const decision = can(user, 'hospital:view_analytics', {
        hospitalId,
        branchId: requestedBranchId,
        ipAddress: req.ip,
      });
      if (!decision.allowed) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      const branchScope =
        user.platformRole === 'platform_super_admin'
          ? { allBranches: true, branchIds: [] as string[] }
          : getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);

      const periodRaw = String(req.query.period || 'monthly').toLowerCase();
      const period: AnalyticsPeriod =
        periodRaw === 'daily' || periodRaw === 'annual' ? periodRaw : 'monthly';
      const { startIso, endIso, prevStartIso, prevEndIso } = resolvePeriodRange(
        period,
        req.query.startDate ? String(req.query.startDate) : undefined,
        req.query.endDate ? String(req.query.endDate) : undefined
      );

      const generatedAt = new Date().toISOString();
      const advancedUnlocked =
        user.platformRole === 'platform_super_admin' || (await getHospitalFeatures(hospitalId)).analyticsAddon;
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({
          error: 'PostgreSQL database is not configured; live analytics are unavailable.',
          code: 'DB_UNAVAILABLE',
        });
        return;
      }

      if (requestedBranchId) {
        const { data: branchRow } = await sb
          .from('hospital_branches')
          .select('id')
          .eq('id', requestedBranchId)
          .eq('hospital_id', hospitalId)
          .maybeSingle();
        if (!branchRow) {
          res.status(404).json({ error: 'Hospital branch not found.' });
          return;
        }
      }

      const branchId = requestedBranchId;
      const scopedBranchIds =
        branchId
          ? [branchId]
          : !branchScope.allBranches && branchScope.branchIds.length > 0
            ? branchScope.branchIds
            : null;

      const branchFilter = (query: any, col = 'branch_id') => {
        if (branchId) return query.eq(col, branchId);
        if (scopedBranchIds) return query.in(col, scopedBranchIds);
        return query;
      };

      const [
        regCurr,
        regPrev,
        apptCurr,
        apptPrev,
        queueCurr,
        visitsCurr,
        doctorsRes,
        deptsRes,
        ordersCurr,
        paymentsCurr,
        paymentsPrev,
        invLogsCurr,
      ] = await Promise.all([
        branchFilter(
          sb
            .from('patient_hospital_registrations')
            .select('id, registered_at', { count: 'exact' })
            .eq('hospital_id', hospitalId)
            .gte('registered_at', startIso)
            .lte('registered_at', endIso),
          'primary_branch_id'
        ),
        branchFilter(
          sb
            .from('patient_hospital_registrations')
            .select('id', { count: 'exact', head: true })
            .eq('hospital_id', hospitalId)
            .gte('registered_at', prevStartIso)
            .lt('registered_at', prevEndIso),
          'primary_branch_id'
        ),
        branchFilter(
          sb
            .from('appointments')
            .select('id, status, department_id, doctor_id, created_at')
            .eq('hospital_id', hospitalId)
            .gte('created_at', startIso)
            .lte('created_at', endIso)
        ),
        branchFilter(
          sb
            .from('appointments')
            .select('id', { count: 'exact', head: true })
            .eq('hospital_id', hospitalId)
            .gte('created_at', prevStartIso)
            .lt('created_at', prevEndIso)
        ),
        branchFilter(
          sb
            .from('queue_entries')
            .select('id, status, doctor_id, checked_in_at, started_at, completed_at')
            .eq('hospital_id', hospitalId)
            .gte('checked_in_at', startIso)
            .lte('checked_in_at', endIso)
        ),
        branchFilter(
          sb
            .from('visits')
            .select('id, doctor_id, created_at')
            .eq('hospital_id', hospitalId)
            .gte('created_at', startIso)
            .lte('created_at', endIso)
        ),
        branchFilter(
          sb
            .from('doctors')
            .select('id, full_name, specialization, department_id, active')
            .eq('hospital_id', hospitalId)
        ),
        branchFilter(
          sb.from('departments').select('id, name').eq('hospital_id', hospitalId)
        ),
        branchFilter(
          sb
            .from('pharmacy_orders')
            .select('id, status, created_at')
            .eq('hospital_id', hospitalId)
            .gte('created_at', startIso)
            .lte('created_at', endIso)
        ),
        branchFilter(
          sb
            .from('pharmacy_payments')
            .select('id, amount_cents, payment_status, paid_at')
            .eq('hospital_id', hospitalId)
            .gte('paid_at', startIso)
            .lte('paid_at', endIso)
        ),
        branchFilter(
          sb
            .from('pharmacy_payments')
            .select('id, amount_cents, payment_status')
            .eq('hospital_id', hospitalId)
            .gte('paid_at', prevStartIso)
            .lt('paid_at', prevEndIso)
        ),
        branchFilter(
          sb
            .from('pharmacy_inventory_logs')
            .select('id, quantity_delta, change_type, created_at')
            .eq('hospital_id', hospitalId)
            .gte('created_at', startIso)
            .lte('created_at', endIso)
        ),
      ]);

      const appointments = (apptCurr.data || []) as Array<{
        id: string;
        status: string;
        department_id: string | null;
        doctor_id: string | null;
        created_at: string;
      }>;
      const queues = (queueCurr.data || []) as Array<{
        id: string;
        status: string;
        doctor_id: string | null;
        checked_in_at: string | null;
        started_at: string | null;
        completed_at: string | null;
      }>;
      const visits = (visitsCurr.data || []) as Array<{
        id: string;
        doctor_id: string | null;
        created_at: string;
      }>;
      const doctors = (doctorsRes.data || []) as Array<{
        id: string;
        full_name: string;
        specialization: string;
        department_id: string | null;
        active: boolean;
      }>;
      const departments = (deptsRes.data || []) as Array<{ id: string; name: string }>;
      const orders = (ordersCurr.data || []) as Array<{ id: string; status: string; created_at: string }>;
      const payments = (paymentsCurr.data || []) as Array<{
        id: string;
        amount_cents: number;
        payment_status: string;
        paid_at: string;
      }>;
      const prevPayments = (paymentsPrev.data || []) as Array<{
        id: string;
        amount_cents: number;
        payment_status: string;
      }>;
      const invLogs = (invLogsCurr.data || []) as Array<{
        id: string;
        quantity_delta: number;
        change_type: string;
        created_at: string;
      }>;

      // Average waiting time computed strictly from real checked_in_at -> started_at timestamps
      const waitDurationsMin: number[] = [];
      for (const q of queues) {
        if (q.checked_in_at && q.started_at) {
          const diffMin =
            (Date.parse(q.started_at) - Date.parse(q.checked_in_at)) / 60000;
          if (diffMin >= 0 && diffMin <= 480) {
            waitDurationsMin.push(diffMin);
          }
        }
      }
      const avgWaitTimeMinutes =
        waitDurationsMin.length > 0
          ? Number(
              (
                waitDurationsMin.reduce((a, b) => a + b, 0) / waitDurationsMin.length
              ).toFixed(1)
            )
          : 0;

      const settledPayments = payments.filter(
        (p) => !p.payment_status || ['SUCCEEDED', 'PAID', 'SETTLED', 'COMPLETED'].includes(p.payment_status.toUpperCase())
      );
      const totalRevenue = Number(
        (settledPayments.reduce((sum, p) => sum + Number(p.amount_cents || 0), 0) / 100).toFixed(2)
      );
      const prevRevenue = Number(
        (
          prevPayments
            .filter(
              (p) => !p.payment_status || ['SUCCEEDED', 'PAID', 'SETTLED', 'COMPLETED'].includes(p.payment_status.toUpperCase())
            )
            .reduce((sum, p) => sum + Number(p.amount_cents || 0), 0) / 100
        ).toFixed(2)
      );

      const inventoryUnitsConsumed = invLogs
        .filter((l) => Number(l.quantity_delta) < 0)
        .reduce((sum, l) => sum + Math.abs(Number(l.quantity_delta || 0)), 0);
      const inventoryUnitsRestocked = invLogs
        .filter((l) => Number(l.quantity_delta) > 0)
        .reduce((sum, l) => sum + Number(l.quantity_delta || 0), 0);

      // Department performance
      const deptNameById = new Map(departments.map((d) => [d.id, d.name]));
      const deptCounts = new Map<string, { name: string; appointments: number; completed: number }>();
      for (const d of departments) {
        deptCounts.set(d.id, { name: d.name, appointments: 0, completed: 0 });
      }
      for (const a of appointments) {
        const key = a.department_id || 'unassigned';
        const existing = deptCounts.get(key) || {
          name: deptNameById.get(key) || 'General Outpatient',
          appointments: 0,
          completed: 0,
        };
        existing.appointments += 1;
        if (String(a.status || '').toLowerCase() === 'completed') existing.completed += 1;
        deptCounts.set(key, existing);
      }

      // Doctor utilization
      const doctorUtilization = doctors.map((doc) => {
        const docAppts = appointments.filter((a) => a.doctor_id === doc.id);
        const docVisits = visits.filter((v) => v.doctor_id === doc.id);
        const docCompleted = docAppts.filter(
          (a) => String(a.status || '').toLowerCase() === 'completed'
        ).length;
        return {
          doctorId: doc.id,
          doctorName: doc.full_name,
          specialty: doc.specialization,
          appointments: docAppts.length,
          consultations: docVisits.length || docCompleted,
          completionRatePct:
            docAppts.length > 0 ? Math.round((docCompleted / docAppts.length) * 100) : 0,
        };
      });

      // Time-series trend grouped by YYYY-MM-DD (daily) or YYYY-MM (monthly/annual)
      const bucketKey = (iso: string) => (period === 'annual' ? iso.slice(0, 7) : iso.slice(0, 10));
      const seriesMap = new Map<
        string,
        { label: string; registrations: number; appointments: number; consultations: number; revenue: number }
      >();
      const ensureBucket = (iso: string) => {
        const key = bucketKey(iso);
        if (!seriesMap.has(key)) {
          seriesMap.set(key, {
            label: key,
            registrations: 0,
            appointments: 0,
            consultations: 0,
            revenue: 0,
          });
        }
        return seriesMap.get(key)!;
      };

      for (const r of (regCurr.data || []) as Array<{ registered_at: string }>) {
        if (r.registered_at) ensureBucket(r.registered_at).registrations += 1;
      }
      for (const a of appointments) {
        if (a.created_at) ensureBucket(a.created_at).appointments += 1;
      }
      for (const v of visits) {
        if (v.created_at) ensureBucket(v.created_at).consultations += 1;
      }
      for (const p of settledPayments) {
        if (p.paid_at) ensureBucket(p.paid_at).revenue += Number(p.amount_cents || 0) / 100;
      }

      const timeline = Array.from(seriesMap.values()).sort((a, b) =>
        a.label.localeCompare(b.label)
      );

      const patientRegistrations = regCurr.count ?? (regCurr.data || []).length;
      const prevRegistrations = regPrev.count ?? 0;
      const totalAppointments = appointments.length;
      const prevAppointments = apptPrev.count ?? 0;
      const totalConsultations =
        visits.length > 0
          ? visits.length
          : queues.filter((q) => String(q.status || '').toLowerCase() === 'completed').length;

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'HOSPITAL_ANALYTICS_VIEWED',
        targetType: 'analytics',
        targetId: hospitalId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { period, startIso, endIso },
      });

      res.json({
        hospitalId,
        branchId,
        period,
        range: { startIso, endIso, prevStartIso, prevEndIso },
        generatedAt,
        source: 'postgresql',
        summary: {
          patientRegistrations,
          patientRegistrationsDeltaPct: pctChange(patientRegistrations, prevRegistrations),
          appointments: totalAppointments,
          appointmentsDeltaPct: pctChange(totalAppointments, prevAppointments),
          consultations: totalConsultations,
          avgWaitTimeMinutes,
          waitSampleSize: waitDurationsMin.length,
          pharmacyOrders: orders.length,
          pharmacyDispensed: orders.filter((o) =>
            ['COMPLETED', 'DISPENSED'].includes(String(o.status || '').toUpperCase())
          ).length,
          inventoryUnitsConsumed,
          inventoryUnitsRestocked,
          paymentRevenue: totalRevenue,
          paymentRevenueDeltaPct: pctChange(totalRevenue, prevRevenue),
          paymentTransactions: settledPayments.length,
        },
        tier: advancedUnlocked ? 'advanced' : 'basic',
        advancedLocked: !advancedUnlocked,
        departmentPerformance: advancedUnlocked
          ? Array.from(deptCounts.values()).sort((a, b) => b.appointments - a.appointments)
          : [],
        doctorUtilization: advancedUnlocked
          ? doctorUtilization.sort((a, b) => b.appointments - a.appointments)
          : [],
        timeline: advancedUnlocked ? timeline : [],
        advanced: advancedUnlocked
          ? (() => {
              const rows = (apptCurr.data ?? []) as Array<{ status?: string }>;
              const n = rows.length;
              const pct = (c: number) => (n > 0 ? Number(((c / n) * 100).toFixed(1)) : 0);
              const by = (s: string) => rows.filter((r) => String(r.status || '').toLowerCase() === s).length;
              return {
                completionRatePct: pct(by('completed')),
                noShowRatePct: pct(by('no-show')),
                cancellationRatePct: pct(by('cancelled')),
                statusBreakdown: ['confirmed', 'checked-in', 'in-consultation', 'completed', 'cancelled', 'no-show', 'rescheduled'].map(
                  (s) => ({ status: s, count: by(s) })
                ),
              };
            })()
          : null,
      });
    }
  );

  // Authenticated CSV Analytics Export (Hospital Admin or Super Admin; CSV formula-injection safe)
  router.get(
    '/api/hospitals/:hospitalId/analytics/export',
    auth.authenticateFirebaseUser,
    auth.requireHospitalRole(['hospital_admin'], { allowSuperAdmin: true }),
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.analyticsExportQuery,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const branchId = req.query.branchId ? String(req.query.branchId).trim() : null;
      if (user.platformRole !== 'platform_super_admin' && !(await getHospitalFeatures(hospitalId)).analyticsAddon) {
        res.status(402).json({
          error: 'CSV export is part of the Analytics add-on. Ask the platform owner to enable it for your hospital.',
          code: 'ANALYTICS_ADDON_REQUIRED',
        });
        return;
      }
      const decision = can(user, 'hospital:export_analytics', {
        hospitalId,
        branchId,
        ipAddress: req.ip,
      });
      if (!decision.allowed) {
        res.status(decision.status).json({ error: decision.reason, code: decision.code });
        return;
      }

      const branchScope =
        user.platformRole === 'platform_super_admin'
          ? { allBranches: true, branchIds: [] as string[] }
          : getAuthorizedBranchScopeForHospital(user, hospitalId, ['hospital_admin']);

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

      const safeCsvCell = (val: unknown): string => {
        const str = String(val ?? '');
        const neutralized = /^(?:[=+\-@\t\r]|[\s\u0000-\u001f]+[=+\-@])/.test(str) ? `'${str}` : str;
        return `"${neutralized.replace(/"/g, '""')}"`;
      };

      let apptQuery = sb
        .from('appointments')
        .select('id, booking_code, appointment_date, time_slot, status, branch_id, created_at')
        .eq('hospital_id', hospitalId)
        .order('created_at', { ascending: false })
        .limit(500);
      if (branchId) {
        apptQuery = apptQuery.eq('branch_id', branchId);
      } else if (!branchScope.allBranches && branchScope.branchIds.length > 0) {
        apptQuery = apptQuery.in('branch_id', branchScope.branchIds);
      }

      const { data: rows, error } = await apptQuery;
      if (error) {
        res.status(502).json({ error: 'Failed to export hospital analytics.' });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'HOSPITAL_ANALYTICS_EXPORTED',
        targetType: 'analytics',
        targetId: hospitalId,
        hospitalId,
        branchId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { format: 'csv', rowCount: (rows || []).length },
      });

      const header = ['AppointmentID', 'BookingCode', 'Date', 'TimeSlot', 'Status', 'BranchID', 'CreatedAt'];
      const lines = [
        header.join(','),
        ...(rows || []).map((r: any) =>
          [
            safeCsvCell(r.id),
            safeCsvCell(r.booking_code),
            safeCsvCell(r.appointment_date),
            safeCsvCell(r.time_slot),
            safeCsvCell(r.status),
            safeCsvCell(r.branch_id),
            safeCsvCell(r.created_at),
          ].join(',')
        ),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="mediflow-analytics-${hospitalId.slice(0, 8)}.csv"`);
      res.send(lines.join('\n'));
    }
  );

  // =========================================================================
  // MODULE 5 — SEPARATE PLATFORM CONTROL CENTER APIs (Owner + MFA + <=30m)
  // =========================================================================
  router.get(
    '/api/control-center/overview',
    auth.authenticateFirebaseUser,
    auth.requireControlCenterOwner,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const sb = getSupabaseServerClient();
      const generatedAt = new Date().toISOString();

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'CONTROL_CENTER_OVERVIEW_ACCESSED',
        targetType: 'control_center',
        targetId: 'platform',
        outcome: 'SUCCESS',
        requestId: req.requestId,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });

      if (!sb) {
        res.status(503).json({
          error: 'PostgreSQL database is not configured.',
          code: 'DB_UNAVAILABLE',
        });
        return;
      }

      const [
        hospitalsRes,
        appsRes,
        docsRes,
        usersRes,
        membershipsRes,
        patientsCount,
        appointmentsCount,
        paymentsRes,
        subsRes,
      ] = await Promise.all([
        sb
          .from('hospitals')
          .select('id, mediflow_reg_number, display_name, legal_name, district, state, onboarding_status, operational_active, created_at')
          .order('created_at', { ascending: false }),
        sb
          .from('hospital_applications')
          .select(
            'id, display_name, legal_name, representative_email, status, official_email, submitted_at, created_at'
          )
          .order('created_at', { ascending: false }),
        sb
          .from('hospital_documents')
          .select('id, application_id, hospital_id, document_type, file_name, verification_status, uploaded_at')
          .order('uploaded_at', { ascending: false })
          .limit(100),
        sb
          .from('user_profiles')
          .select('firebase_uid, email, full_name, platform_role, email_verified, active, created_at')
          .order('created_at', { ascending: false })
          .limit(200),
        sb
          .from('hospital_memberships')
          .select('id, user_uid, hospital_id, branch_id, role, active, created_at')
          .order('created_at', { ascending: false })
          .limit(250),
        sb.from('patients').select('id', { count: 'exact', head: true }),
        sb.from('appointments').select('id', { count: 'exact', head: true }),
        sb.from('pharmacy_payments').select('amount_cents, payment_status'),
        sb.from('hospital_subscriptions').select('*'),
      ]);

      const hospitals = (hospitalsRes.data || []).map((h: any) => ({
        ...h,
        name: h.display_name || h.legal_name,
        hospital_code: h.mediflow_reg_number,
        city: h.district,
      }));
      const applications = (appsRes.data || []).map((a: any) => ({
        ...a,
        hospital_name: a.display_name || a.legal_name,
        applicant_email: a.representative_email || a.official_email,
      }));
      const documents = docsRes.data || [];
      const users = usersRes.data || [];
      const memberships = membershipsRes.data || [];
      const payments = (paymentsRes.data || []) as Array<{ amount_cents: number; payment_status: string }>;
      const subscriptions = subsRes.error ? [] : subsRes.data || [];

      const totalPlatformRevenue = Number(
        (
          payments
            .filter(
              (p) =>
                !p.payment_status ||
                ['SUCCEEDED', 'PAID', 'SETTLED', 'COMPLETED'].includes(p.payment_status.toUpperCase())
            )
            .reduce((s, p) => s + Number(p.amount_cents || 0), 0) / 100
        ).toFixed(2)
      );

      res.json({
        generatedAt,
        owner: {
          uid: user.uid,
          email: user.email,
          mfaVerified: Boolean(user.mfaVerified),
          authTimeSec: user.authTimeSec ?? null,
        },
        kpis: {
          totalHospitals: hospitals.length,
          approvedHospitals: hospitals.filter((h: any) => h.onboarding_status === 'APPROVED').length,
          suspendedHospitals: hospitals.filter((h: any) => !h.operational_active).length,
          pendingApplications: applications.filter((a: any) =>
            ['SUBMITTED', 'PENDING_REVIEW', 'ADDITIONAL_DOCUMENTS_REQUIRED', 'RESUBMITTED'].includes(a.status)
          ).length,
          totalUsers: users.length,
          totalPatients: patientsCount.count ?? 0,
          totalAppointments: appointmentsCount.count ?? 0,
          totalPlatformRevenue,
        },
        hospitals,
        applications,
        documents,
        users,
        memberships,
        subscriptions,
      });
    }
  );

  router.get(
    '/api/control-center/audit-logs',
    auth.authenticateFirebaseUser,
    auth.requireControlCenterOwner,
    validateRequest({ query: RouteSchemas.controlCenterAuditQuery }),
    async (req: Request, res: Response) => {
      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));
      const actionFilter = req.query.action ? String(req.query.action).trim() : null;

      let query = sb
        .from('audit_logs')
        .select('id, actor_uid, actor_email, actor_role, action, target_type, target_id, hospital_id, details, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (actionFilter) {
        query = query.ilike('action', `%${escapeSqlLikePattern(actionFilter)}%`);
      }

      const { data, error } = await query;
      if (error) {
        res.status(500).json({ error: 'Failed to load audit logs.' });
        return;
      }

      res.json({
        generatedAt: new Date().toISOString(),
        logs: data || [],
      });
    }
  );

  router.get(
    '/api/control-center/health',
    auth.authenticateFirebaseUser,
    auth.requireControlCenterOwner,
    validateRequest({ query: RouteSchemas.emptyQuery }),
    async (_req: Request, res: Response) => {
      const startedAt = Date.now();
      const sb = getSupabaseServerClient();

      let dbOk = false;
      let dbLatencyMs: number | null = null;
      let dbError: string | null = null;
      let storageBuckets: Array<{ id: string; public: boolean }> = [];
      let storageError: string | null = null;

      if (sb) {
        const dbStart = Date.now();
        const { error } = await sb.from('hospitals').select('id', { count: 'exact', head: true });
        dbLatencyMs = Date.now() - dbStart;
        if (!error) {
          dbOk = true;
        } else {
          dbError = error.message;
        }

        const { data: buckets, error: bErr } = await sb.storage.listBuckets();
        if (!bErr && buckets) {
          storageBuckets = buckets.map((b) => ({ id: b.id, public: b.public }));
        } else if (bErr) {
          storageError = bErr.message;
        }
      }

      res.json({
        checkedAt: new Date().toISOString(),
        api: {
          status: 'healthy',
          uptimeSeconds: Math.round(process.uptime()),
          responseTimeMs: Date.now() - startedAt,
          environment: ENV.IS_PRODUCTION ? 'production' : 'development',
        },
        database: {
          configured: isSupabaseConfigured(),
          connected: dbOk,
          latencyMs: dbLatencyMs,
          error: dbError,
        },
        storage: {
          bucketCount: storageBuckets.length,
          allPrivate: storageBuckets.length > 0 && storageBuckets.every((b) => !b.public),
          buckets: storageBuckets,
          error: storageError,
        },
        realtime: {
          jwtBridgeConfigured: isSupabaseJwtBridgeConfigured(),
          mode: isSupabaseJwtBridgeConfigured() ? 'supabase-jwt-bridge' : 'firebase-third-party-auth',
        },
        auth: {
          firebaseConfigured: isFirebaseConfigured(),
          singleOwnerEnforced: Boolean(ENV.PLATFORM_SUPER_ADMIN_EMAIL),
        },
      });
    }
  );

  router.post(
    '/api/control-center/subscriptions/:hospitalId',
    auth.authenticateFirebaseUser,
    auth.requireControlCenterOwner,
    validateRequest({
      params: RouteSchemas.hospitalParam,
      query: RouteSchemas.emptyQuery,
      body: RouteSchemas.controlCenterSubscriptionBody,
    }),
    async (req: Request, res: Response) => {
      const user = req.authUser!;
      const hospitalId = String(req.params.hospitalId);
      const planTier = String(req.body?.planTier || 'STANDARD').toUpperCase();
      const status = String(req.body?.status || 'ACTIVE').toUpperCase();
      const seatLimit = Math.max(1, Number(req.body?.seatLimit || 50));
      const branchLimit = Math.max(1, Number(req.body?.branchLimit || 5));
      const monthlyPriceCents = Math.max(0, Number(req.body?.monthlyPriceCents || 0));

      const sb = getSupabaseServerClient();
      if (!sb) {
        res.status(503).json({ error: 'PostgreSQL database is not configured.' });
        return;
      }

      const { data: hospitalRow } = await sb
        .from('hospitals')
        .select('id')
        .eq('id', hospitalId)
        .maybeSingle();

      if (!hospitalRow) {
        res.status(404).json({ error: 'Hospital not found.' });
        return;
      }

      const { data, error } = await sb
        .from('hospital_subscriptions')
        .upsert(
          {
            hospital_id: hospitalId,
            plan_tier: planTier,
            status,
            seat_limit: seatLimit,
            branch_limit: branchLimit,
            monthly_price_cents: monthlyPriceCents,
            updated_by_uid: user.uid,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'hospital_id' }
        )
        .select('*')
        .single();

      if (error) {
        res.status(400).json({
          error: error.message || 'Unable to update subscription (ensure Migration 005 is applied).',
        });
        return;
      }

      await recordAuditLog({
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.platformRole,
        action: 'CONTROL_CENTER_SUBSCRIPTION_UPDATED',
        targetType: 'hospital_subscriptions',
        targetId: hospitalId,
        hospitalId,
        outcome: 'SUCCESS',
        requestId: req.requestId,
        details: { planTier, status, seatLimit, branchLimit },
      });

      res.json({ ok: true, subscription: data });
    }
  );

  return router;
}
