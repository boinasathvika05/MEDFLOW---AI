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

// ---- Schemas: workspace / clinical / pharmacy / navigation / analytics / records / AI ----
/** Text that may arrive as string or number (normalised to string), bounded, nullable. */
const text = (max: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((v) => String(v).trim())
    .pipe(z.string().max(max))
    .nullish();
/** Number that may arrive as number or numeric string; handlers still range-check it. */
const loose = z.union([z.number().finite(), str(30)]).nullish();

export const branchCreateBody = z.object({
  name: text(200), code: text(50), address: text(500), city: text(100),
  phone: text(40), opdHours: text(200), emergencyHours: text(200),
});
export const departmentCreateBody = z.object({
  branchId: text(128), code: text(50), name: text(200), floor: text(50), wing: text(100), description: text(1000),
});
export const staffCreateBody = z.object({
  branchId: text(128), fullName: text(200), email: text(254), phone: text(40), staffRole: text(50), userUid: text(128),
});
export const doctorCreateBody = z.object({
  branchId: text(128), departmentId: text(128), fullName: text(200), email: text(254), phone: text(40),
  specialization: text(200), licenseNumber: text(100), consultationFee: loose, roomNumber: text(50),
});
export const appointmentCreateBody = z.object({
  departmentId: text(128), doctorId: text(128), patientId: text(128),
  appointmentDate: text(40), timeSlot: text(40), reason: text(1000),
});
export const appointmentUpdateBody = z.object({
  status: text(40), appointmentDate: text(40), timeSlot: text(40), cancellationReason: text(1000),
});
export const queueEntryActionBody = z.object({ entryId: text(128) });
export const queuePauseBody = z.object({ isPaused: z.boolean().optional(), delayMinutes: loose });
export const recordRequestBody = z.object({
  hospitalId: text(128), branchId: text(128), departmentId: text(128), patientId: text(128),
  requestedCategories: z.array(str(60)).max(8).optional(), reason: text(1000),
});
export const pharmacyOrderCreateBody = z.object({
  pharmacyStoreId: text(128), patientId: text(128), fulfilmentMode: text(40),
  deliveryAddress: text(1000), notes: text(2000),
});
export const pharmacyOrderStatusBody = z.object({ status: text(40), pharmacistNotes: text(2000) });
export const inventoryCreateBody = z.object({
  pharmacyStoreId: text(128), sku: text(100), medicineName: text(300), genericName: text(300),
  dosageForm: text(100), strength: text(100), batchNumber: text(100), expiryDate: text(40),
  quantityOnHand: loose, reorderThreshold: loose, reorderLevel: loose, unitPriceCents: loose,
  prescriptionRequired: z.boolean().optional(),
});
export const promotionCreateBody = z.object({
  branchId: text(128), title: text(200), description: text(2000), category: text(100),
  ctaLabel: text(100), validFrom: text(40), validUntil: text(40),
});
export const patientRegisterBody = z.object({
  fullName: text(200), phone: text(40), email: text(254), dateOfBirth: text(40), gender: text(40),
});
export const enqueueBody = z.object({
  patientId: text(128), entryType: text(40), priority: text(40),
  appointmentId: text(128), visitId: text(128), reason: text(1000),
});
export const inventoryAdjustBody = z.object({
  quantityDelta: loose, changeType: text(40), notes: text(1000), referenceOrderId: text(128),
});
export const prescriptionUploadBody = z.object({
  patientId: text(128), orderId: text(128), fileName: str(255), mimeType: str(100), base64Data: base64Str,
});
export const pharmacyPaymentBody = z.object({
  paymentMethod: text(40), gatewayTransactionRef: text(200), amountCents: loose, idempotencyKey: text(200),
});
export const navFloorBody = z.object({
  floorNumber: loose, floorName: text(200), mapWidthMeters: loose, mapHeightMeters: loose,
  floorPlanBase64: base64Str.optional(), floorPlanMimeType: text(100), floorPlanFileName: text(255),
});
export const navNodeBody = z.object({
  floorId: text(128), locationName: text(200), locationType: text(50), x: loose, y: loose,
  landmarkBase64: base64Str.optional(), landmarkMimeType: text(100), landmarkFileName: text(255),
  description: text(1000), wheelchairAccessible: z.boolean().optional(), isPublic: z.boolean().optional(),
});
export const navEdgeBody = z.object({
  fromNodeId: text(128), toNodeId: text(128), distanceMeters: loose, transitionType: text(50),
  wheelchairAccessible: z.boolean().optional(), bidirectional: z.boolean().optional(),
});
export const navBeaconBody = z.object({
  floorId: text(128), hardwareIdentifier: text(200), protocol: text(50), nodeId: text(128).optional(),
  x: loose, y: loose, txPowerDbm: loose,
});
export const subscriptionBody = z.object({
  planTier: text(40), status: text(40), seatLimit: loose, branchLimit: loose, monthlyPriceCents: loose,
});
export const recordUploadBody = z.object({
  hospitalId: text(128), branchId: text(128), patientId: text(128), category: text(100),
  title: text(300), summary: text(2000), fileName: str(255), mimeType: str(100), base64Data: base64Str,
});
export const recordApproveBody = z.object({ approvedCategories: z.array(str(60)).max(8) });
export const recordVerifyBody = z.object({ rawCode: str(64) });
export const recordRevokeBody = z.object({ reason: text(500) });
export const aiChatBody = z.object({
  message: z.string().max(8000),
  history: z.array(z.object({ role: str(20).optional(), content: str(8000).optional() })).max(50).optional(),
  language: str(40).optional(),
});
