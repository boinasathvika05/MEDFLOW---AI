import type { NextFunction, Request, Response } from 'express';
import { z, type ZodTypeAny } from 'zod';

/**
 * Request-body validation middleware.
 *  - Rejects wrong types, oversize strings and bad enum values with HTTP 400.
 *  - Replaces req.body with the PARSED result, so any field not declared in the schema is
 *    stripped. Handlers can therefore never see (or be tricked by) unexpected fields
 *    such as `role`, `hospitalId`, `status` or `__proto__` (mass-assignment protection).
 *  - Error output lists field paths + short messages only; submitted values are never echoed.
 * Mount AFTER the auth middleware so unauthenticated callers still get 401 first.
 */
export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const input = req.body === undefined || req.body === null ? {} : req.body;
    const result = schema.safeParse(input);
    if (!result.success) {
      res.status(400).json({
        error: 'Invalid request body.',
        code: 'VALIDATION_FAILED',
        issues: result.error.issues.slice(0, 10).map((i) => ({
          field: i.path.join('.') || '(body)',
          message: i.message,
        })),
      });
      return;
    }
    req.body = result.data;
    next();
  };
}

// ---- Reusable primitives -------------------------------------------------------------
/** Trimmed bounded string. Empty allowed (handlers already treat '' as missing). */
export const str = (max: number) => z.string().trim().max(max);
/** Identifier-like string (UUID, Firebase UID, etc.). */
export const idStr = str(128);
/** Optional id that may be null/omitted. */
export const optId = idStr.nullish();

/** Case-insensitive enum: accepts "approved" or "APPROVED" and normalises to upper case. */
export const upperEnum = <const V extends readonly [string, ...string[]]>(values: V) =>
  z
    .string()
    .trim()
    .max(40)
    .transform((s) => s.toUpperCase())
    .pipe(z.enum(values));

// ---- Schemas: auth family ------------------------------------------------------------
/** Unauthenticated login/OTP preflight and login-failure reports. */
export const authPreflightBody = z.object({
  channel: str(32).optional(),
  accountIdentifier: str(254).optional(),
  email: str(254).optional(),
  phone: str(40).optional(),
  appCheckToken: str(4096).optional(),
});

export const switchContextBody = z.object({ hospitalId: idStr.optional(), branchId: optId });

export const revokeSessionsBody = z.object({ targetUid: idStr.optional(), reason: str(500).optional() });

export const hospitalMembershipBody = z.object({
  userUid: idStr,
  role: str(32),
  branchId: optId,
  allBranchesAccess: z.boolean().optional(),
  autoApprove: z.boolean().optional(),
});

export const branchMembershipBody = z.object({
  userUid: idStr,
  branchId: idStr,
  role: str(32),
  allBranchesAccess: z.boolean().optional(),
  autoApprove: z.boolean().optional(),
});

export const membershipDecisionBody = z.object({
  status: str(20),
  reason: str(300).nullish(),
});

export const patientRegistrationBody = z.object({
  hospitalId: idStr,
  branchId: idStr.optional(),
  primaryBranchId: idStr.optional(),
});

export const registrationDecisionBody = z.object({
  status: str(20),
  reason: str(300).nullish(),
});

export const realtimeTokenBody = z.object({ hospitalId: optId, branchId: optId });

export const profileUpdateBody = z.object({
  fullName: str(200).optional(),
  phone: str(40).optional(),
});

// ---- Schemas: platform family --------------------------------------------------------
export const superAdminPromoteBody = z.object({ email: str(254).optional() });

export const hospitalStatusBody = z.object({
  action: z.enum(['ACTIVATE', 'SUSPEND', 'DEACTIVATE']),
  reason: str(500).optional(),
});

export const hospitalApplicationBody = z.object({
  legalName: str(300),
  displayName: str(300),
  hospitalType: str(100).optional(),
  governmentRegNumber: str(100),
  registrationAuthority: str(300).optional(),
  address: str(1000).optional(),
  state: str(100).optional(),
  district: str(100).optional(),
  pinCode: str(20).optional(),
  officialEmail: str(254).optional(),
  officialPhone: str(40).optional(),
  applicantName: str(200).optional(),
  applicantRole: str(100).optional(),
  applicantPhone: str(40).optional(),
  representativeName: str(200).optional(),
  representativeDesignation: str(100).optional(),
  representativeEmail: str(254).optional(),
  representativePhone: str(40).optional(),
  branchCount: z.number().int().min(0).max(10000).optional(),
  status: z.enum(['DRAFT', 'SUBMITTED', 'RESUBMITTED']).optional(),
});

export const applicationDecisionBody = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'ADDITIONAL_DOCUMENTS_REQUIRED', 'PENDING_REVIEW']),
  notes: str(2000).optional(),
});

export const adminAssignBody = z.object({
  hospitalId: idStr,
  targetUid: idStr,
  branchId: optId,
});

/** base64 data length cap (~11 MB of file bytes); the route-level 15 MB body cap still applies. */
const base64Str = z.string().max(15_000_000);

export const documentUploadBody = z.object({
  applicationId: idStr,
  fileName: str(255),
  mimeType: str(100),
  base64Data: base64Str,
  documentType: str(100).optional(),
});

export const simpleUploadBody = z.object({
  fileName: str(255),
  mimeType: str(100),
  base64Data: base64Str,
});
