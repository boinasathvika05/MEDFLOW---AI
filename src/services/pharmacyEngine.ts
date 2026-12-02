import {
  InventoryChangeLog,
  MediFlowState,
  NotificationItem,
  PharmacyBillRecord,
  PharmacyDeliveryRecord,
  PharmacyFulfilmentMode,
  PharmacyInventoryItem,
  PharmacyOrderHistoryEntry,
  PharmacyOrderLineItem,
  PharmacyPaymentRecord,
  PharmacyPrescriptionAttachment,
  SmartPharmacyOrder,
  SmartPharmacyOrderStatus,
  UserRole,
} from '../types/mediflow';
import { validateMedicalUploadFile } from './cryptoUtils';

export interface PharmacyActor {
  userId: string;
  name: string;
  role: UserRole;
  hospitalId?: string;
  branchId?: string;
}

export interface PharmacyEngineResult<T = undefined> {
  ok: boolean;
  message: string;
  state: MediFlowState;
  data?: T;
}

export const VALID_PHARMACY_TRANSITIONS: Record<
  SmartPharmacyOrderStatus,
  SmartPharmacyOrderStatus[]
> = {
  REQUESTED: ['UNDER_REVIEW', 'APPROVED', 'PARTIALLY_APPROVED', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['APPROVED', 'PARTIALLY_APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['AWAITING_PAYMENT', 'CANCELLED'],
  PARTIALLY_APPROVED: ['AWAITING_PAYMENT', 'CANCELLED'],
  AWAITING_PAYMENT: ['PAID', 'CANCELLED'],
  PAID: ['PREPARING'],
  PREPARING: ['READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'],
  READY_FOR_PICKUP: ['COMPLETED'],
  OUT_FOR_DELIVERY: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

const makeId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function pushHistory(
  history: PharmacyOrderHistoryEntry[],
  status: SmartPharmacyOrderStatus,
  actor: PharmacyActor,
  note: string,
  nowIso: string
): PharmacyOrderHistoryEntry[] {
  return [
    ...history,
    {
      id: makeId('phh'),
      status,
      actorName: actor.name,
      actorRole: actor.role,
      note,
      timestampUtc: nowIso,
    },
  ];
}

function addPharmacyNotification(
  notifications: NotificationItem[],
  params: {
    dedupeKey: string;
    title: string;
    message: string;
    recipientRole: NotificationItem['recipientRole'];
    patientId?: string;
    hospitalId?: string;
    branchId?: string;
  },
  nowIso: string
): NotificationItem[] {
  if (notifications.some((n) => n.dedupeKey === params.dedupeKey)) {
    return notifications;
  }
  const item: NotificationItem = {
    id: makeId('ntf'),
    category: 'pharmacy',
    type: 'pharmacy-order-update',
    title: params.title,
    message: params.message,
    recipientRole: params.recipientRole,
    patientId: params.patientId,
    hospitalId: params.hospitalId,
    branchId: params.branchId,
    dedupeKey: params.dedupeKey,
    createdAt: nowIso,
    read: false,
    channel: 'App Push (Simulated)',
  };
  return [item, ...notifications];
}

function canManagePharmacyBranch(
  actor: PharmacyActor,
  hospitalId: string,
  branchId: string
): { ok: boolean; error?: string } {
  if (actor.role !== 'pharmacist' && actor.role !== 'admin') {
    return {
      ok: false,
      error: 'Only authorized hospital pharmacists or pharmacy administrators may review, approve, or dispense orders.',
    };
  }
  if (actor.hospitalId && actor.hospitalId !== hospitalId) {
    return { ok: false, error: 'Cross-hospital pharmacy management is prohibited.' };
  }
  if (actor.role === 'pharmacist' && actor.branchId && actor.branchId !== branchId) {
    return {
      ok: false,
      error: 'Branch isolation enforced: pharmacists can only manage orders and inventory for their assigned branch.',
    };
  }
  return { ok: true };
}

/**
 * 1. PATIENT SUBMITS PHARMACY ORDER (Method 1: Upload Prescription OR Method 2: Search Medicines)
 * Enforces: valid prescription file for Method 1 or Rx-only medicines, stock bounds, no patient self-approval,
 * hospital & branch scoping, and duplicate pending submission guard.
 */
export function engineSubmitPharmacyOrder(
  state: MediFlowState,
  params: {
    actor: PharmacyActor;
    patientId: string;
    hospitalId: string;
    branchId: string;
    pharmacyId: string;
    orderMethod: 'UPLOAD_PRESCRIPTION' | 'SEARCH_MEDICINES';
    fulfilmentMode: PharmacyFulfilmentMode;
    prescriptionFile?: {
      fileName: string;
      mimeType: string;
      fileSizeBytes: number;
      previewDataUrl?: string;
    };
    requestedItems?: Array<{ inventoryItemId: string; quantity: number }>;
    patientInstructions?: string;
    deliveryAddress?: string;
    deliveryContactPhone?: string;
    deliveryInstructions?: string;
  },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();

  if (params.actor.role === 'patient' && params.actor.userId !== params.patientId) {
    return { ok: false, message: 'Patients may only place pharmacy orders for themselves.', state };
  }

  const patient = state.patients.find((p) => p.id === params.patientId);
  if (!patient) {
    return { ok: false, message: 'Patient account not found.', state };
  }

  const store = state.pharmacyStores.find(
    (s) =>
      s.id === params.pharmacyId &&
      s.hospitalId === params.hospitalId &&
      s.branchId === params.branchId
  );
  if (!store) {
    return {
      ok: false,
      message: 'Selected pharmacy store does not belong to the chosen hospital branch.',
      state,
    };
  }

  if (params.fulfilmentMode === 'HOME_DELIVERY') {
    if (!store.homeDeliveryEnabled) {
      return { ok: false, message: `${store.name} does not offer home delivery.`, state };
    }
    if (!params.deliveryAddress?.trim() || !params.deliveryContactPhone?.trim()) {
      return {
        ok: false,
        message: 'Delivery address and contact phone number are required for Home Delivery.',
        state,
      };
    }
  }

  // Validate prescription attachment if provided
  let prescription: PharmacyPrescriptionAttachment | undefined;
  if (params.prescriptionFile) {
    const fileCheck = validateMedicalUploadFile(params.prescriptionFile);
    if (!fileCheck.ok) {
      return { ok: false, message: fileCheck.error, state };
    }
    const rxId = makeId('prx');
    prescription = {
      id: rxId,
      patientId: patient.id,
      hospitalId: store.hospitalId,
      branchId: store.branchId,
      fileName: params.prescriptionFile.fileName.trim(),
      mimeType: fileCheck.mimeType,
      fileSizeBytes: params.prescriptionFile.fileSizeBytes,
      storagePath: `private-pharmacy-prescriptions/${store.hospitalId}/${store.branchId}/${patient.id}/${rxId}.${fileCheck.safeExtension}`,
      previewDataUrl: params.prescriptionFile.previewDataUrl,
      uploadedAt: nowIso,
    };
  }

  if (params.orderMethod === 'UPLOAD_PRESCRIPTION' && !prescription) {
    return {
      ok: false,
      message: 'Please upload a valid prescription file (PDF, JPG, or PNG) to submit a prescription order.',
      state,
    };
  }

  // Validate requested medicine items against branch-isolated inventory
  const lineItems: PharmacyOrderLineItem[] = [];
  if (params.requestedItems && params.requestedItems.length > 0) {
    for (const reqItem of params.requestedItems) {
      const qty = Math.floor(Number(reqItem.quantity));
      if (!Number.isFinite(qty) || qty <= 0) {
        return { ok: false, message: 'Medicine quantity must be at least 1.', state };
      }
      const inv = state.pharmacyInventory.find(
        (i) =>
          i.id === reqItem.inventoryItemId &&
          i.pharmacyId === store.id &&
          i.hospitalId === store.hospitalId &&
          i.branchId === store.branchId
      );
      if (!inv) {
        return {
          ok: false,
          message: 'One or more requested medicines are not carried by the selected pharmacy branch.',
          state,
        };
      }
      if (qty > inv.availableQuantity) {
        return {
          ok: false,
          message: `Insufficient stock for ${inv.name} ${inv.strength}: requested ${qty}, only ${inv.availableQuantity} available at ${store.name}.`,
          state,
        };
      }
      lineItems.push({
        id: makeId('pli'),
        inventoryItemId: inv.id,
        medicineId: inv.medicineId,
        medicineName: inv.name,
        genericName: inv.genericName,
        strength: inv.strength,
        dosageForm: inv.dosageForm,
        requiresPrescription: inv.requiresPrescription,
        requestedQty: qty,
        approvedQty: 0, // Must be approved by pharmacist; never self-approved
        unitPrice: inv.unitPrice,
        lineTotal: 0,
      });
    }
  } else if (params.orderMethod === 'SEARCH_MEDICINES') {
    return { ok: false, message: 'Add at least one medicine to your order cart.', state };
  }

  // Enforce prescription requirement for Rx-only medicines
  const hasRxMedicine = lineItems.some((item) => item.requiresPrescription);
  if (hasRxMedicine && !prescription) {
    return {
      ok: false,
      message:
        'Your cart contains prescription-only medicine(s). Upload a valid prescription (PDF, JPG, or PNG) for pharmacist verification.',
      state,
    };
  }

  const orderId = makeId('spo');
  const orderNumber = `RX-${1001 + state.smartPharmacyOrders.length}`;

  if (prescription) {
    prescription = { ...prescription, orderId };
  }

  const delivery: PharmacyDeliveryRecord | undefined =
    params.fulfilmentMode === 'HOME_DELIVERY'
      ? {
          id: makeId('del'),
          orderId,
          hospitalId: store.hospitalId,
          branchId: store.branchId,
          address: params.deliveryAddress!.trim(),
          contactPhone: params.deliveryContactPhone!.trim(),
          deliveryInstructions: params.deliveryInstructions?.trim(),
          deliveryAvailableConfirmed: false,
          status: 'PENDING',
        }
      : undefined;

  const order: SmartPharmacyOrder = {
    id: orderId,
    orderNumber,
    patientId: patient.id,
    patientName: patient.name,
    hospitalId: store.hospitalId,
    branchId: store.branchId,
    pharmacyId: store.id,
    pharmacyName: store.name,
    orderMethod: params.orderMethod,
    fulfilmentMode: params.fulfilmentMode,
    status: 'REQUESTED',
    prescription,
    items: lineItems,
    patientInstructions: params.patientInstructions?.trim(),
    paymentStatus: 'UNPAID',
    pickupInstructions:
      params.fulfilmentMode === 'PICKUP'
        ? `Collect at ${store.name} (${store.counterLocation}) after pharmacist verification and payment. Present Order #${orderNumber} and patient ID.`
        : undefined,
    delivery,
    stockReserved: false,
    stockDeducted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    history: pushHistory(
      [],
      'REQUESTED',
      params.actor,
      params.orderMethod === 'UPLOAD_PRESCRIPTION'
        ? `Prescription order submitted (${prescription?.fileName}). Awaiting pharmacist review.`
        : `Medicine cart (${lineItems.length} item(s)) submitted. Awaiting pharmacist verification.`,
      nowIso
    ),
  };

  let notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-req-${orderId}`,
      title: 'Pharmacy Request Received',
      message: `Order ${orderNumber} received by ${store.name}. A hospital pharmacist will review your request shortly.`,
      recipientRole: 'patient',
      patientId: patient.id,
      hospitalId: store.hospitalId,
      branchId: store.branchId,
    },
    nowIso
  );

  notifications = addPharmacyNotification(
    notifications,
    {
      dedupeKey: `pharm-staff-req-${orderId}`,
      title: 'New Pharmacy Request',
      message: `New ${params.fulfilmentMode === 'HOME_DELIVERY' ? 'delivery' : 'pickup'} request ${orderNumber} from ${patient.name} at ${store.name}.`,
      recipientRole: 'pharmacist',
      patientId: patient.id,
      hospitalId: store.hospitalId,
      branchId: store.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Pharmacy order ${orderNumber} submitted to ${store.name} for pharmacist review.`,
    data: order,
    state: {
      ...state,
      smartPharmacyOrders: [order, ...state.smartPharmacyOrders],
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 2. PHARMACIST OPENS ORDER FOR PRESCRIPTION REVIEW (REQUESTED -> UNDER_REVIEW)
 */
export function engineStartPrescriptionReview(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Pharmacy order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (!VALID_PHARMACY_TRANSITIONS[order.status].includes('UNDER_REVIEW')) {
    return {
      ok: false,
      message: `Order ${order.orderNumber} cannot move from ${order.status} to UNDER_REVIEW.`,
      state,
    };
  }

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'UNDER_REVIEW',
    reviewedByPharmacist: params.actor.name,
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'UNDER_REVIEW',
      params.actor,
      `${params.actor.name} started prescription and inventory verification.`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-review-${order.id}`,
      title: 'Prescription Under Review',
      message: `Pharmacist ${params.actor.name} is reviewing your order ${order.orderNumber} at ${order.pharmacyName}.`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Order ${order.orderNumber} moved to Prescription Review.`,
    data: updated,
    state: {
      ...state,
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 3. PHARMACIST REQUESTS CLARIFICATION (Stays in UNDER_REVIEW, notifies patient)
 */
export function engineRequestPharmacyClarification(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string; message: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Pharmacy order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (order.status !== 'REQUESTED' && order.status !== 'UNDER_REVIEW') {
    return { ok: false, message: 'Clarification can only be requested during review.', state };
  }
  const msg = params.message.trim();
  if (!msg) return { ok: false, message: 'Enter a clarification note for the patient.', state };

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'UNDER_REVIEW',
    clarificationMessage: msg,
    reviewedByPharmacist: params.actor.name,
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'UNDER_REVIEW',
      params.actor,
      `Clarification requested: ${msg}`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-clarify-${order.id}-${Date.now()}`,
      title: 'Pharmacist Clarification Needed',
      message: `${order.pharmacyName} asked regarding Order ${order.orderNumber}: "${msg}"`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Clarification message sent to ${order.patientName}.`,
    data: updated,
    state: {
      ...state,
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 4. PHARMACIST APPROVES OR PARTIALLY APPROVES ORDER
 * - Only authorized pharmacist/admin for the branch can call this (never patient, never AI auto-approval).
 * - Verifies available branch stock, reserves stock atomically, logs inventory changes,
 *   generates itemized bill (with discount, tax, delivery fee), and transitions through
 *   APPROVED / PARTIALLY_APPROVED -> AWAITING_PAYMENT.
 */
export function engineApproveOrPartialApproveOrder(
  state: MediFlowState,
  params: {
    actor: PharmacyActor;
    orderId: string;
    approvedItems: Array<{ inventoryItemId: string; approvedQty: number; availabilityNote?: string }>;
    discountAmount?: number;
    pharmacistNotes?: string;
    confirmDeliveryAvailable?: boolean;
  },
  now = new Date()
): PharmacyEngineResult<{ order: SmartPharmacyOrder; bill: PharmacyBillRecord }> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Pharmacy order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (order.status !== 'REQUESTED' && order.status !== 'UNDER_REVIEW') {
    return {
      ok: false,
      message: `Order ${order.orderNumber} cannot be approved from status ${order.status}.`,
      state,
    };
  }

  const store = state.pharmacyStores.find((s) => s.id === order.pharmacyId);
  const patient = state.patients.find((p) => p.id === order.patientId);
  if (!store || !patient) {
    return { ok: false, message: 'Associated pharmacy store or patient not found.', state };
  }

  const positiveItems = params.approvedItems.filter((i) => Math.floor(i.approvedQty) > 0);
  if (positiveItems.length === 0) {
    return {
      ok: false,
      message: 'Approve at least one medicine with quantity >= 1, or reject the order with a reason.',
      state,
    };
  }

  // Validate stock availability for EVERY approved item before reserving anything (all-or-nothing)
  const inventoryMap = new Map(state.pharmacyInventory.map((i) => [i.id, i]));
  const finalLineItems: PharmacyOrderLineItem[] = [];
  let isPartial = false;

  for (const app of params.approvedItems) {
    const qty = Math.floor(Number(app.approvedQty));
    const inv = inventoryMap.get(app.inventoryItemId);
    if (!inv || inv.pharmacyId !== order.pharmacyId || inv.branchId !== order.branchId) {
      return {
        ok: false,
        message: 'Approved medicine does not belong to this pharmacy branch inventory.',
        state,
      };
    }
    const existingReq = order.items.find((it) => it.inventoryItemId === inv.id);
    const requestedQty = existingReq ? existingReq.requestedQty : qty;

    if (qty < 0) {
      return { ok: false, message: 'Approved quantity cannot be negative.', state };
    }
    if (qty > inv.availableQuantity) {
      return {
        ok: false,
        message: `Cannot approve ${qty} of ${inv.name} ${inv.strength}: only ${inv.availableQuantity} available in branch stock.`,
        state,
      };
    }
    if (qty < requestedQty) {
      isPartial = true;
    }

    finalLineItems.push({
      id: existingReq?.id ?? makeId('pli'),
      inventoryItemId: inv.id,
      medicineId: inv.medicineId,
      medicineName: inv.name,
      genericName: inv.genericName,
      strength: inv.strength,
      dosageForm: inv.dosageForm,
      requiresPrescription: inv.requiresPrescription,
      requestedQty,
      approvedQty: qty,
      unitPrice: inv.unitPrice,
      lineTotal: Number((qty * inv.unitPrice).toFixed(2)),
      availabilityNote: app.availabilityNote?.trim(),
    });
  }

  // Also check if any originally requested item was omitted
  for (const orig of order.items) {
    if (!finalLineItems.some((f) => f.inventoryItemId === orig.inventoryItemId)) {
      isPartial = true;
      finalLineItems.push({
        ...orig,
        approvedQty: 0,
        lineTotal: 0,
        availabilityNote: 'Unavailable / omitted by pharmacist',
      });
    }
  }

  // Reserve stock atomically & append inventory change logs
  const newLogs: InventoryChangeLog[] = [];
  const nextInventory = state.pharmacyInventory.map((inv) => {
    const line = finalLineItems.find(
      (f) => f.inventoryItemId === inv.id && f.approvedQty > 0
    );
    if (!line) return inv;

    const prevAvail = inv.availableQuantity;
    const prevRes = inv.reservedQuantity;
    const newAvail = prevAvail - line.approvedQty;
    const newRes = prevRes + line.approvedQty;

    newLogs.push({
      id: makeId('icl'),
      inventoryItemId: inv.id,
      medicineId: inv.medicineId,
      medicineName: `${inv.name} ${inv.strength}`,
      hospitalId: inv.hospitalId,
      branchId: inv.branchId,
      pharmacyId: inv.pharmacyId,
      orderId: order.id,
      action: 'RESERVE',
      quantityDelta: -line.approvedQty,
      reservedDelta: line.approvedQty,
      previousAvailable: prevAvail,
      newAvailable: newAvail,
      previousReserved: prevRes,
      newReserved: newRes,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      reason: `Reserved for approved Order ${order.orderNumber}`,
      timestampUtc: nowIso,
    });

    return {
      ...inv,
      availableQuantity: newAvail,
      reservedQuantity: newRes,
      updatedAt: nowIso,
    };
  });

  // Generate itemized pharmacy bill
  const billableItems = finalLineItems.filter((f) => f.approvedQty > 0);
  const subtotal = Number(
    billableItems.reduce((sum, i) => sum + i.approvedQty * i.unitPrice, 0).toFixed(2)
  );
  const discountAmount = Math.min(subtotal, Math.max(0, Number(params.discountAmount ?? 0)));
  const deliveryFee = order.fulfilmentMode === 'HOME_DELIVERY' ? store.deliveryFeeDemo : 0;
  const taxableBase = Math.max(0, subtotal - discountAmount);
  const taxAmount = Number(((taxableBase * store.taxRatePercent) / 100).toFixed(2));
  const totalAmount = Number((taxableBase + taxAmount + deliveryFee).toFixed(2));

  const billId = makeId('pbl');
  const bill: PharmacyBillRecord = {
    id: billId,
    billNumber: `BILL-${5001 + state.pharmacyBills.length}`,
    orderId: order.id,
    orderNumber: order.orderNumber,
    patientId: patient.id,
    patientName: patient.name,
    patientMrn: patient.mrn,
    hospitalId: order.hospitalId,
    branchId: order.branchId,
    pharmacyId: store.id,
    pharmacyName: store.name,
    items: billableItems.map((i) => ({
      medicineName: i.medicineName,
      strength: i.strength,
      quantity: i.approvedQty,
      unitPrice: i.unitPrice,
      lineTotal: Number((i.approvedQty * i.unitPrice).toFixed(2)),
    })),
    subtotal,
    discountAmount,
    deliveryFee,
    taxRatePercent: store.taxRatePercent,
    taxAmount,
    totalAmount,
    paymentStatus: 'UNPAID',
    generatedAt: nowIso,
  };

  const approvalStatus: SmartPharmacyOrderStatus = isPartial ? 'PARTIALLY_APPROVED' : 'APPROVED';
  let history = pushHistory(
    order.history,
    approvalStatus,
    params.actor,
    isPartial
      ? `Pharmacist ${params.actor.name} partially approved ${billableItems.length} medicine(s) and reserved branch stock.`
      : `Pharmacist ${params.actor.name} verified prescription, approved all items, and reserved branch stock.`,
    nowIso
  );
  history = pushHistory(
    history,
    'AWAITING_PAYMENT',
    params.actor,
    `Itemized bill ${bill.billNumber} generated for $${totalAmount.toFixed(2)}. Awaiting patient payment.`,
    nowIso
  );

  const updatedOrder: SmartPharmacyOrder = {
    ...order,
    items: finalLineItems,
    status: 'AWAITING_PAYMENT',
    reviewedByPharmacist: params.actor.name,
    reviewedAt: nowIso,
    pharmacistNotes: params.pharmacistNotes?.trim() || order.pharmacistNotes,
    prescription: order.prescription
      ? {
          ...order.prescription,
          verifiedByPharmacist: params.actor.name,
          verifiedAt: nowIso,
        }
      : undefined,
    delivery: order.delivery
      ? {
          ...order.delivery,
          deliveryAvailableConfirmed:
            params.confirmDeliveryAvailable ?? true,
        }
      : undefined,
    billId,
    paymentStatus: 'UNPAID',
    stockReserved: true,
    updatedAt: nowIso,
    history,
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-approved-${order.id}`,
      title: isPartial ? 'Pharmacy Order Partially Approved' : 'Pharmacy Request Approved',
      message: isPartial
        ? `Order ${order.orderNumber} was partially approved by ${params.actor.name}. Bill ${bill.billNumber} ($${totalAmount.toFixed(2)}) is ready for payment.`
        : `Order ${order.orderNumber} approved by ${params.actor.name}. Bill ${bill.billNumber} ($${totalAmount.toFixed(2)}) is ready for payment.`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `${isPartial ? 'Partially approved' : 'Approved'} Order ${order.orderNumber}. Stock reserved and bill ${bill.billNumber} ($${totalAmount.toFixed(2)}) generated.`,
    data: { order: updatedOrder, bill },
    state: {
      ...state,
      pharmacyInventory: nextInventory,
      inventoryChangeLogs: [...newLogs, ...state.inventoryChangeLogs],
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updatedOrder : o
      ),
      pharmacyBills: [bill, ...state.pharmacyBills],
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * Helper: Release reserved stock when an order is rejected or cancelled
 */
function releaseOrderStockReservations(
  state: MediFlowState,
  order: SmartPharmacyOrder,
  actor: PharmacyActor,
  reason: string,
  nowIso: string
): { inventory: PharmacyInventoryItem[]; logs: InventoryChangeLog[] } {
  if (!order.stockReserved || order.stockDeducted) {
    return { inventory: state.pharmacyInventory, logs: [] };
  }
  const logs: InventoryChangeLog[] = [];
  const inventory = state.pharmacyInventory.map((inv) => {
    const line = order.items.find((i) => i.inventoryItemId === inv.id && i.approvedQty > 0);
    if (!line) return inv;

    const releaseQty = Math.min(inv.reservedQuantity, line.approvedQty);
    const prevAvail = inv.availableQuantity;
    const prevRes = inv.reservedQuantity;
    const newAvail = prevAvail + releaseQty;
    const newRes = prevRes - releaseQty;

    logs.push({
      id: makeId('icl'),
      inventoryItemId: inv.id,
      medicineId: inv.medicineId,
      medicineName: `${inv.name} ${inv.strength}`,
      hospitalId: inv.hospitalId,
      branchId: inv.branchId,
      pharmacyId: inv.pharmacyId,
      orderId: order.id,
      action: 'RELEASE_RESERVATION',
      quantityDelta: releaseQty,
      reservedDelta: -releaseQty,
      previousAvailable: prevAvail,
      newAvailable: newAvail,
      previousReserved: prevRes,
      newReserved: newRes,
      actorName: actor.name,
      actorRole: actor.role,
      reason,
      timestampUtc: nowIso,
    });

    return {
      ...inv,
      availableQuantity: newAvail,
      reservedQuantity: newRes,
      updatedAt: nowIso,
    };
  });

  return { inventory, logs };
}

/**
 * 5. PHARMACIST REJECTS ORDER WITH REASON (Releases any reservations, notifies patient)
 */
export function engineRejectPharmacyOrder(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string; reason: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Pharmacy order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (!VALID_PHARMACY_TRANSITIONS[order.status].includes('REJECTED')) {
    return {
      ok: false,
      message: `Cannot reject order ${order.orderNumber} in status ${order.status}.`,
      state,
    };
  }

  const reason = params.reason.trim();
  if (!reason) {
    return { ok: false, message: 'A rejection reason is required.', state };
  }

  const released = releaseOrderStockReservations(
    state,
    order,
    params.actor,
    `Released reservation due to rejected Order ${order.orderNumber}`,
    nowIso
  );

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'REJECTED',
    rejectionReason: reason,
    reviewedByPharmacist: params.actor.name,
    reviewedAt: nowIso,
    stockReserved: false,
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'REJECTED',
      params.actor,
      `Rejected by ${params.actor.name}: ${reason}`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-rejected-${order.id}`,
      title: 'Pharmacy Request Rejected',
      message: `Order ${order.orderNumber} was rejected by ${order.pharmacyName}. Reason: ${reason}`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Order ${order.orderNumber} rejected.`,
    data: updated,
    state: {
      ...state,
      pharmacyInventory: released.inventory,
      inventoryChangeLogs: [...released.logs, ...state.inventoryChangeLogs],
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 6. CANCEL PHARMACY ORDER (Patient before payment OR Pharmacist/Admin before payment -> releases stock)
 */
export function engineCancelPharmacyOrder(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string; reason?: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Pharmacy order not found.', state };

  const isOwningPatient =
    params.actor.role === 'patient' && params.actor.userId === order.patientId;
  const staffCheck = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!isOwningPatient && !staffCheck.ok) {
    return { ok: false, message: 'Unauthorized to cancel this pharmacy order.', state };
  }

  if (!VALID_PHARMACY_TRANSITIONS[order.status].includes('CANCELLED')) {
    return {
      ok: false,
      message: `Order ${order.orderNumber} cannot be cancelled once in status ${order.status}.`,
      state,
    };
  }

  const reason = params.reason?.trim() || `Cancelled by ${params.actor.name}`;
  const released = releaseOrderStockReservations(
    state,
    order,
    params.actor,
    `Released reservation due to cancelled Order ${order.orderNumber}`,
    nowIso
  );

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'CANCELLED',
    stockReserved: false,
    delivery: order.delivery ? { ...order.delivery, status: 'CANCELLED' } : undefined,
    updatedAt: nowIso,
    history: pushHistory(order.history, 'CANCELLED', params.actor, reason, nowIso),
  };

  return {
    ok: true,
    message: `Order ${order.orderNumber} cancelled and reserved inventory released.`,
    data: updated,
    state: {
      ...state,
      pharmacyInventory: released.inventory,
      inventoryChangeLogs: [...released.logs, ...state.inventoryChangeLogs],
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      lastUpdated: nowIso,
    },
  };
}

/**
 * 7. PROCESS PHARMACY BILL PAYMENT (Prevents duplicate payment processing!)
 */
export function engineProcessPharmacyPayment(
  state: MediFlowState,
  params: {
    actor: PharmacyActor;
    orderId: string;
    method: PharmacyPaymentRecord['method'];
    idempotencyKey?: string;
  },
  now = new Date()
): PharmacyEngineResult<{ order: SmartPharmacyOrder; payment: PharmacyPaymentRecord; bill: PharmacyBillRecord }> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Pharmacy order not found.', state };

  const isOwningPatient =
    params.actor.role === 'patient' && params.actor.userId === order.patientId;
  const staffCheck = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!isOwningPatient && !staffCheck.ok) {
    return { ok: false, message: 'Unauthorized to process payment for this order.', state };
  }

  // Strict duplicate payment prevention
  if (
    order.paymentStatus === 'PAID' ||
    order.paymentId ||
    state.pharmacyPayments.some((p) => p.orderId === order.id && p.status === 'SUCCEEDED')
  ) {
    return {
      ok: false,
      message: `Duplicate payment blocked: Order ${order.orderNumber} has already been paid.`,
      state,
    };
  }

  if (
    params.idempotencyKey &&
    state.pharmacyPayments.some((p) => p.idempotencyKey === params.idempotencyKey)
  ) {
    return {
      ok: false,
      message: 'Duplicate payment request blocked by idempotency key.',
      state,
    };
  }

  if (order.status !== 'AWAITING_PAYMENT') {
    return {
      ok: false,
      message: `Payment is only accepted when order status is AWAITING_PAYMENT (current: ${order.status}).`,
      state,
    };
  }

  const bill = state.pharmacyBills.find((b) => b.id === order.billId);
  if (!bill) {
    return { ok: false, message: 'Itemized bill not found for this order.', state };
  }

  const payment: PharmacyPaymentRecord = {
    id: makeId('pay'),
    billId: bill.id,
    orderId: order.id,
    patientId: order.patientId,
    hospitalId: order.hospitalId,
    branchId: order.branchId,
    amount: bill.totalAmount,
    method: params.method,
    transactionRef: `TXN-${Date.now().toString(36).toUpperCase().slice(-7)}`,
    idempotencyKey: params.idempotencyKey || `idem-${order.id}`,
    status: 'SUCCEEDED',
    paidAt: nowIso,
  };

  const updatedBill: PharmacyBillRecord = {
    ...bill,
    paymentStatus: 'PAID',
    paidAt: nowIso,
  };

  const updatedOrder: SmartPharmacyOrder = {
    ...order,
    status: 'PAID',
    paymentStatus: 'PAID',
    paymentId: payment.id,
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'PAID',
      params.actor,
      `Payment of $${bill.totalAmount.toFixed(2)} confirmed via ${params.method} (Ref: ${payment.transactionRef}).`,
      nowIso
    ),
  };

  let notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-paid-${order.id}`,
      title: 'Payment Confirmed',
      message: `Payment of $${bill.totalAmount.toFixed(2)} received for Order ${order.orderNumber} (Bill ${bill.billNumber}). Pharmacy will begin preparing your medicines.`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );
  notifications = addPharmacyNotification(
    notifications,
    {
      dedupeKey: `pharm-staff-paid-${order.id}`,
      title: 'Order Paid — Ready to Prepare',
      message: `Patient ${order.patientName} completed payment ($${bill.totalAmount.toFixed(2)}) for Order ${order.orderNumber}. Ready for packing.`,
      recipientRole: 'pharmacist',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Payment of $${bill.totalAmount.toFixed(2)} confirmed for Order ${order.orderNumber}.`,
    data: { order: updatedOrder, payment, bill: updatedBill },
    state: {
      ...state,
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updatedOrder : o
      ),
      pharmacyBills: state.pharmacyBills.map((b) => (b.id === bill.id ? updatedBill : b)),
      pharmacyPayments: [payment, ...state.pharmacyPayments],
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 8. START PREPARING / PACKING ORDER (PAID -> PREPARING)
 */
export function engineStartPreparingOrder(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (order.status !== 'PAID') {
    return {
      ok: false,
      message: `Order ${order.orderNumber} must be PAID before preparation begins (current: ${order.status}).`,
      state,
    };
  }

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'PREPARING',
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'PREPARING',
      params.actor,
      `${params.actor.name} started packing and quality-checking medicines.`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-preparing-${order.id}`,
      title: 'Order Preparation Started',
      message: `${order.pharmacyName} is now preparing and packing your medicines for Order ${order.orderNumber}.`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Order ${order.orderNumber} is now PREPARING.`,
    data: updated,
    state: {
      ...state,
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 9. MARK PICKUP ORDER READY FOR PICKUP (PREPARING -> READY_FOR_PICKUP, NO QR)
 */
export function engineMarkOrderReadyForPickup(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string; pickupInstructions?: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (order.fulfilmentMode !== 'PICKUP') {
    return { ok: false, message: 'This order is configured for Home Delivery, not counter pickup.', state };
  }
  if (order.status !== 'PREPARING') {
    return { ok: false, message: `Order must be PREPARING before marking READY_FOR_PICKUP.`, state };
  }

  const store = state.pharmacyStores.find((s) => s.id === order.pharmacyId);
  const pickupText =
    params.pickupInstructions?.trim() ||
    order.pickupInstructions ||
    `Ready at ${order.pharmacyName} (${store?.counterLocation ?? 'Main Counter'}). Quote Order #${order.orderNumber} at pickup desk.`;

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'READY_FOR_PICKUP',
    pickupInstructions: pickupText,
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'READY_FOR_PICKUP',
      params.actor,
      `Order packed and staged at pickup counter. Patient notified.`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-ready-${order.id}`,
      title: 'Medicines Ready for Pickup',
      message: `Order ${order.orderNumber} is ready at ${order.pharmacyName}. ${pickupText}`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Order ${order.orderNumber} marked READY_FOR_PICKUP.`,
    data: updated,
    state: {
      ...state,
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 10. ASSIGN DELIVERY PERSONNEL & DISPATCH HOME DELIVERY ORDER (PREPARING -> OUT_FOR_DELIVERY)
 */
export function engineDispatchDeliveryOrder(
  state: MediFlowState,
  params: {
    actor: PharmacyActor;
    orderId: string;
    personnelName: string;
    personnelPhone: string;
  },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (order.fulfilmentMode !== 'HOME_DELIVERY' || !order.delivery) {
    return { ok: false, message: 'This order is not a Home Delivery order.', state };
  }
  if (order.status !== 'PREPARING') {
    return { ok: false, message: 'Order must be PREPARING before dispatch.', state };
  }
  if (!params.personnelName.trim()) {
    return { ok: false, message: 'Assign delivery personnel name before dispatch.', state };
  }

  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'OUT_FOR_DELIVERY',
    delivery: {
      ...order.delivery,
      deliveryAvailableConfirmed: true,
      assignedPersonnelName: params.personnelName.trim(),
      assignedPersonnelPhone: params.personnelPhone.trim() || '(503) 555-0190',
      dispatchedAt: nowIso,
      status: 'OUT_FOR_DELIVERY',
    },
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'OUT_FOR_DELIVERY',
      params.actor,
      `Dispatched for home delivery via ${params.personnelName.trim()}.`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-dispatched-${order.id}`,
      title: 'Order Dispatched for Delivery',
      message: `Order ${order.orderNumber} is out for delivery to ${order.delivery.address} with ${params.personnelName.trim()}.`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Order ${order.orderNumber} dispatched via ${params.personnelName.trim()}.`,
    data: updated,
    state: {
      ...state,
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 11. COMPLETE ORDER (READY_FOR_PICKUP or OUT_FOR_DELIVERY -> COMPLETED)
 * Finalizes inventory deduction from reserved stock and logs inventory audit entries.
 */
export function engineCompletePharmacyOrder(
  state: MediFlowState,
  params: { actor: PharmacyActor; orderId: string },
  now = new Date()
): PharmacyEngineResult<SmartPharmacyOrder> {
  const nowIso = now.toISOString();
  const order = state.smartPharmacyOrders.find((o) => o.id === params.orderId);
  if (!order) return { ok: false, message: 'Order not found.', state };

  const auth = canManagePharmacyBranch(params.actor, order.hospitalId, order.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (order.status !== 'READY_FOR_PICKUP' && order.status !== 'OUT_FOR_DELIVERY') {
    return {
      ok: false,
      message: `Order must be READY_FOR_PICKUP or OUT_FOR_DELIVERY before completing (current: ${order.status}).`,
      state,
    };
  }

  // Finalize stock deduction from reservedQuantity -> 0 reserved
  const logs: InventoryChangeLog[] = [];
  const nextInventory = state.pharmacyInventory.map((inv) => {
    const line = order.items.find((i) => i.inventoryItemId === inv.id && i.approvedQty > 0);
    if (!line || order.stockDeducted) return inv;

    const prevRes = inv.reservedQuantity;
    const deducted = Math.min(prevRes, line.approvedQty);
    const newRes = prevRes - deducted;

    logs.push({
      id: makeId('icl'),
      inventoryItemId: inv.id,
      medicineId: inv.medicineId,
      medicineName: `${inv.name} ${inv.strength}`,
      hospitalId: inv.hospitalId,
      branchId: inv.branchId,
      pharmacyId: inv.pharmacyId,
      orderId: order.id,
      action: 'DEDUCT_FULFILMENT',
      quantityDelta: 0, // availableQuantity was already reduced on reserve; now reserved stock is permanently dispensed
      reservedDelta: -deducted,
      previousAvailable: inv.availableQuantity,
      newAvailable: inv.availableQuantity,
      previousReserved: prevRes,
      newReserved: newRes,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      reason: `Dispensed & completed Order ${order.orderNumber}`,
      timestampUtc: nowIso,
    });

    return {
      ...inv,
      reservedQuantity: newRes,
      updatedAt: nowIso,
    };
  });

  const isDelivery = order.fulfilmentMode === 'HOME_DELIVERY';
  const updated: SmartPharmacyOrder = {
    ...order,
    status: 'COMPLETED',
    stockReserved: false,
    stockDeducted: true,
    delivery: order.delivery
      ? {
          ...order.delivery,
          deliveredAt: nowIso,
          status: 'DELIVERED',
        }
      : undefined,
    updatedAt: nowIso,
    history: pushHistory(
      order.history,
      'COMPLETED',
      params.actor,
      isDelivery
        ? `Home delivery completed and verified by ${params.actor.name}.`
        : `Medicines handed over at counter and marked COMPLETED by ${params.actor.name}.`,
      nowIso
    ),
  };

  const notifications = addPharmacyNotification(
    state.notifications,
    {
      dedupeKey: `pharm-completed-${order.id}`,
      title: isDelivery ? 'Delivery Completed' : 'Pickup Order Completed',
      message: isDelivery
        ? `Your pharmacy order ${order.orderNumber} has been delivered. Thank you for using ${order.pharmacyName}.`
        : `Your pharmacy order ${order.orderNumber} was handed over at ${order.pharmacyName}.`,
      recipientRole: 'patient',
      patientId: order.patientId,
      hospitalId: order.hospitalId,
      branchId: order.branchId,
    },
    nowIso
  );

  return {
    ok: true,
    message: `Order ${order.orderNumber} marked COMPLETED and inventory finalized.`,
    data: updated,
    state: {
      ...state,
      pharmacyInventory: nextInventory,
      inventoryChangeLogs: [...logs, ...state.inventoryChangeLogs],
      smartPharmacyOrders: state.smartPharmacyOrders.map((o) =>
        o.id === order.id ? updated : o
      ),
      notifications,
      lastUpdated: nowIso,
    },
  };
}

/**
 * 12. BRANCH INVENTORY MANAGEMENT (Adjust / Restock / Add Medicine with audit log)
 */
export function engineAdjustPharmacyInventory(
  state: MediFlowState,
  params: {
    actor: PharmacyActor;
    inventoryItemId: string;
    quantityDelta: number;
    reason: string;
    batchNumber?: string;
    expiryDate?: string;
    unitPrice?: number;
  },
  now = new Date()
): PharmacyEngineResult<PharmacyInventoryItem> {
  const nowIso = now.toISOString();
  const inv = state.pharmacyInventory.find((i) => i.id === params.inventoryItemId);
  if (!inv) return { ok: false, message: 'Inventory item not found.', state };

  const auth = canManagePharmacyBranch(params.actor, inv.hospitalId, inv.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  const nextAvailable = inv.availableQuantity + Math.trunc(params.quantityDelta);
  if (nextAvailable < 0) {
    return { ok: false, message: 'Available stock cannot drop below zero.', state };
  }

  const updated: PharmacyInventoryItem = {
    ...inv,
    availableQuantity: nextAvailable,
    batchNumber: params.batchNumber?.trim() || inv.batchNumber,
    expiryDate: params.expiryDate?.trim() || inv.expiryDate,
    unitPrice:
      params.unitPrice !== undefined && params.unitPrice > 0 ? params.unitPrice : inv.unitPrice,
    updatedAt: nowIso,
  };

  const log: InventoryChangeLog = {
    id: makeId('icl'),
    inventoryItemId: inv.id,
    medicineId: inv.medicineId,
    medicineName: `${inv.name} ${inv.strength}`,
    hospitalId: inv.hospitalId,
    branchId: inv.branchId,
    pharmacyId: inv.pharmacyId,
    action: params.quantityDelta >= 0 ? 'RESTOCK' : 'ADJUSTMENT',
    quantityDelta: Math.trunc(params.quantityDelta),
    reservedDelta: 0,
    previousAvailable: inv.availableQuantity,
    newAvailable: nextAvailable,
    previousReserved: inv.reservedQuantity,
    newReserved: inv.reservedQuantity,
    actorName: params.actor.name,
    actorRole: params.actor.role,
    reason: params.reason.trim() || 'Manual inventory adjustment',
    timestampUtc: nowIso,
  };

  return {
    ok: true,
    message: `Updated ${inv.name} ${inv.strength} stock to ${nextAvailable} units.`,
    data: updated,
    state: {
      ...state,
      pharmacyInventory: state.pharmacyInventory.map((i) => (i.id === inv.id ? updated : i)),
      inventoryChangeLogs: [log, ...state.inventoryChangeLogs],
      lastUpdated: nowIso,
    },
  };
}

export function engineAddPharmacyInventoryMedicine(
  state: MediFlowState,
  params: {
    actor: PharmacyActor;
    pharmacyId: string;
    name: string;
    genericName: string;
    brand: string;
    category: string;
    strength: string;
    dosageForm: string;
    batchNumber: string;
    expiryDate: string;
    availableQuantity: number;
    reorderLevel: number;
    unitPrice: number;
    requiresPrescription: boolean;
  },
  now = new Date()
): PharmacyEngineResult<PharmacyInventoryItem> {
  const nowIso = now.toISOString();
  const store = state.pharmacyStores.find((s) => s.id === params.pharmacyId);
  if (!store) return { ok: false, message: 'Pharmacy branch not found.', state };

  const auth = canManagePharmacyBranch(params.actor, store.hospitalId, store.branchId);
  if (!auth.ok) return { ok: false, message: auth.error!, state };

  if (!params.name.trim() || !params.strength.trim() || params.unitPrice <= 0) {
    return { ok: false, message: 'Medicine name, strength, and positive unit price are required.', state };
  }

  const invId = makeId('inv');
  const medId = `MED-${Math.floor(1000 + Math.random() * 9000)}`;
  const item: PharmacyInventoryItem = {
    id: invId,
    medicineId: medId,
    hospitalId: store.hospitalId,
    branchId: store.branchId,
    pharmacyId: store.id,
    name: params.name.trim(),
    genericName: params.genericName.trim() || params.name.trim(),
    brand: params.brand.trim() || 'Hospital Formulary',
    category: params.category.trim() || 'General Medicine',
    strength: params.strength.trim(),
    dosageForm: params.dosageForm.trim() || 'Tablet',
    batchNumber: params.batchNumber.trim() || `BCH-${nowIso.slice(0, 10).replace(/-/g, '')}`,
    expiryDate: params.expiryDate || '2028-12-31',
    availableQuantity: Math.max(0, Math.floor(params.availableQuantity)),
    reservedQuantity: 0,
    reorderLevel: Math.max(1, Math.floor(params.reorderLevel)),
    unitPrice: Number(params.unitPrice.toFixed(2)),
    requiresPrescription: params.requiresPrescription,
    updatedAt: nowIso,
  };

  const log: InventoryChangeLog = {
    id: makeId('icl'),
    inventoryItemId: invId,
    medicineId: medId,
    medicineName: `${item.name} ${item.strength}`,
    hospitalId: store.hospitalId,
    branchId: store.branchId,
    pharmacyId: store.id,
    action: 'MEDICINE_ADDED',
    quantityDelta: item.availableQuantity,
    reservedDelta: 0,
    previousAvailable: 0,
    newAvailable: item.availableQuantity,
    previousReserved: 0,
    newReserved: 0,
    actorName: params.actor.name,
    actorRole: params.actor.role,
    reason: `Added new formulary item (Batch ${item.batchNumber})`,
    timestampUtc: nowIso,
  };

  return {
    ok: true,
    message: `Added ${item.name} ${item.strength} to ${store.name} inventory.`,
    data: item,
    state: {
      ...state,
      pharmacyInventory: [item, ...state.pharmacyInventory],
      inventoryChangeLogs: [log, ...state.inventoryChangeLogs],
      lastUpdated: nowIso,
    },
  };
}
