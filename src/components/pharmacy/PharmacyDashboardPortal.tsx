import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  FileText,
  PackageCheck,
  Plus,
  Receipt,
  Truck,
  XCircle,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { PharmacyBillRecord, SmartPharmacyOrder } from '../../types/mediflow';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { Paginated } from '../ui/Pagination';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import { t } from '../../i18n';

export type PharmacySectionId =
  | 'new-requests'
  | 'prescription-review'
  | 'approved-orders'
  | 'preparing-orders'
  | 'ready-pickup'
  | 'delivery-orders'
  | 'completed-orders'
  | 'rejected-orders'
  | 'inventory'
  | 'billing';

export interface PharmacyDashboardPortalProps {
  activeSection?: PharmacySectionId;
  onSectionChange?: (section: PharmacySectionId) => void;
  hideInternalNav?: boolean;
}

export const PharmacyDashboardPortal: React.FC<PharmacyDashboardPortalProps> = ({
  activeSection,
  onSectionChange,
  hideInternalNav = false,
}) => {
  const {
    state,
    session,
    activeBranch,
    startPrescriptionReview,
    requestPharmacyClarification,
    approveOrPartialApprovePharmacyOrder,
    rejectPharmacyOrder,
    startPreparingPharmacyOrder,
    markPharmacyOrderReadyForPickup,
    dispatchPharmacyDeliveryOrder,
    completePharmacyOrder,
    adjustPharmacyInventory,
    addPharmacyInventoryMedicine,
  } = useMediFlow();

  const lockedBranchId = session?.role === 'pharmacist' ? session.branchId : undefined;
  const [selectedBranchId, setSelectedBranchId] = useState(
    () => lockedBranchId ?? activeBranch.id
  );
  const effectiveBranchId = lockedBranchId ?? selectedBranchId;

  const store = useMemo(
    () =>
      state.pharmacyStores.find((s) => s.branchId === effectiveBranchId) ??
      state.pharmacyStores[0],
    [state.pharmacyStores, effectiveBranchId]
  );

  const [internalSection, setInternalSection] = useState<PharmacySectionId>(
    activeSection ?? 'new-requests'
  );
  const section = activeSection ?? internalSection;
  const setSection = (next: PharmacySectionId) => {
    setInternalSection(next);
    onSectionChange?.(next);
  };

  // Pharmacist Review Modal state
  const [reviewOrder, setReviewOrder] = useState<SmartPharmacyOrder | null>(null);
  const [reviewQtys, setReviewQtys] = useState<Record<string, number>>({});
  const [addMedId, setAddMedId] = useState('');
  const [discountInput, setDiscountInput] = useState(0);
  const [pharmacistNotes, setPharmacistNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [clarificationText, setClarificationText] = useState('');

  // Delivery Dispatch modal state
  const [dispatchOrder, setDispatchOrder] = useState<SmartPharmacyOrder | null>(null);
  const [courierName, setCourierName] = useState('Marcus Vance (Hospital Courier)');
  const [courierPhone, setCourierPhone] = useState('(503) 555-0392');

  // Add Medicine / Restock modal state
  const [addMedOpen, setAddMedOpen] = useState(false);
  const [newMed, setNewMed] = useState({
    name: '',
    genericName: '',
    brand: '',
    category: 'General Medicine',
    strength: '',
    dosageForm: 'Tablet (30ct)',
    batchNumber: 'BCH-2609X',
    expiryDate: '2028-12-31',
    availableQuantity: 50,
    reorderLevel: 15,
    unitPrice: 20,
    requiresPrescription: true,
  });

  // Bill modal
  const [viewingBill, setViewingBill] = useState<PharmacyBillRecord | null>(null);

  const branchOrders = useMemo(
    () =>
      state.smartPharmacyOrders
        .filter((o) => o.branchId === effectiveBranchId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [state.smartPharmacyOrders, effectiveBranchId]
  );

  const branchInventory = useMemo(
    () => state.pharmacyInventory.filter((i) => i.branchId === effectiveBranchId),
    [state.pharmacyInventory, effectiveBranchId]
  );

  const branchBills = useMemo(
    () =>
      state.pharmacyBills
        .filter((b) => b.branchId === effectiveBranchId)
        .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt)),
    [state.pharmacyBills, effectiveBranchId]
  );

  const branchInvLogs = useMemo(
    () =>
      state.inventoryChangeLogs
        .filter((l) => l.branchId === effectiveBranchId)
        .slice(0, 25),
    [state.inventoryChangeLogs, effectiveBranchId]
  );

  const buckets = useMemo(() => {
    return {
      newRequests: branchOrders.filter((o) => o.status === 'REQUESTED'),
      review: branchOrders.filter((o) => o.status === 'UNDER_REVIEW'),
      approved: branchOrders.filter((o) =>
        ['APPROVED', 'PARTIALLY_APPROVED', 'AWAITING_PAYMENT', 'PAID'].includes(o.status)
      ),
      preparing: branchOrders.filter((o) => o.status === 'PREPARING'),
      readyPickup: branchOrders.filter((o) => o.status === 'READY_FOR_PICKUP'),
      delivery: branchOrders.filter(
        (o) =>
          o.fulfilmentMode === 'HOME_DELIVERY' &&
          !['COMPLETED', 'REJECTED', 'CANCELLED'].includes(o.status)
      ),
      completed: branchOrders.filter((o) => o.status === 'COMPLETED'),
      rejected: branchOrders.filter((o) => o.status === 'REJECTED' || o.status === 'CANCELLED'),
    };
  }, [branchOrders]);

  const sections: Array<{ id: PharmacySectionId; label: string; count?: number }> = [
    { id: 'new-requests', label: t("1. New Requests"), count: buckets.newRequests.length },
    { id: 'prescription-review', label: t("2. Prescription Review"), count: buckets.review.length },
    { id: 'approved-orders', label: t("3. Approved Orders"), count: buckets.approved.length },
    { id: 'preparing-orders', label: t("4. Preparing Orders"), count: buckets.preparing.length },
    { id: 'ready-pickup', label: t("5. Ready for Pickup"), count: buckets.readyPickup.length },
    { id: 'delivery-orders', label: t("6. Delivery Orders"), count: buckets.delivery.length },
    { id: 'completed-orders', label: t("7. Completed Orders"), count: buckets.completed.length },
    { id: 'rejected-orders', label: t("8. Rejected Orders"), count: buckets.rejected.length },
    { id: 'inventory', label: t("9. Inventory Management"), count: branchInventory.length },
    { id: 'billing', label: t("10. Billing"), count: branchBills.length },
  ];

  const openReviewModal = (order: SmartPharmacyOrder) => {
    if (order.status === 'REQUESTED') {
      startPrescriptionReview(order.id);
    }
    const initial: Record<string, number> = {};
    order.items.forEach((it) => {
      initial[it.inventoryItemId] = it.approvedQty > 0 ? it.approvedQty : it.requestedQty;
    });
    setReviewQtys(initial);
    setDiscountInput(0);
    setPharmacistNotes(order.pharmacistNotes ?? '');
    setRejectReason('');
    setClarificationText('');
    setAddMedId(branchInventory[0]?.id ?? '');
    setReviewOrder(order);
  };

  const handleApproveReview = () => {
    if (!reviewOrder) return;
    const approvedItems = Object.entries(reviewQtys)
      .filter(([, qty]) => qty >= 0)
      .map(([inventoryItemId, approvedQty]) => ({
        inventoryItemId,
        approvedQty: Number(approvedQty),
      }));

    const res = approveOrPartialApprovePharmacyOrder({
      orderId: reviewOrder.id,
      approvedItems,
      discountAmount: Number(discountInput) || 0,
      pharmacistNotes,
      confirmDeliveryAvailable: true,
    });
    if (res.ok) {
      setReviewOrder(null);
    }
  };

  const renderOrderList = (orders: SmartPharmacyOrder[], emptyLabel: string) => {
    if (orders.length === 0) {
      return (
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-xs text-[#546860]">
          {emptyLabel}
        </div>
      );
    }
    return (
      <div className="space-y-3">
        {<Paginated items={orders} pageSize={8}>{(pageItems) => pageItems.map((order) => {
          const bill = order.billId
            ? state.pharmacyBills.find((b) => b.id === order.billId)
            : null;
          return (
            <div
              key={order.id}
              className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-[#0F7655]">
                      {order.orderNumber}
                    </span>
                    <span className="text-sm font-bold text-[#10211B]">{order.patientName}</span>
                    <span className="text-xs text-[#546860]">
                      · {order.fulfilmentMode === 'HOME_DELIVERY' ? 'Home Delivery' : 'Counter Pickup'}
                    </span>
                  </div>
                  <p className="text-xs text-[#647870] mt-0.5">
                    {t("Submitted:")}{' '} {new Date(order.createdAt).toLocaleString()} ·{' '}
                    {order.orderMethod === 'UPLOAD_PRESCRIPTION'
                      ? `Rx File: ${order.prescription?.fileName ?? 'Attached'}`
                      : `Catalog Search (${order.items.length} items)`}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusLabel status={order.status} />
                  <StatusLabel status={order.paymentStatus} />
                </div>
              </div>

              {order.items.length > 0 && (
                <div className="bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg p-3 text-xs space-y-1">
                  {order.items.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2">
                      <span>
                        <strong>{it.medicineName}</strong> {it.strength} {t("— Req:")}{' '} {it.requestedQty}
                        {order.reviewedAt ? ` · Approved: ${it.approvedQty}` : ''}
                      </span>
                      <span className="font-mono">
                        ${(it.approvedQty > 0 ? it.lineTotal : it.requestedQty * it.unitPrice).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {order.delivery && (
                <div className="text-xs text-[#3C5048]">
                  <strong>{t("Delivery:")}</strong> {order.delivery.address} ({order.delivery.contactPhone})
                  {order.delivery.assignedPersonnelName &&
                    ` · Courier: ${order.delivery.assignedPersonnelName}`}
                </div>
              )}

              {order.rejectionReason && (
                <div className="text-xs text-[#B91C1C]">
                  <strong>{t("Rejection Reason:")}</strong> {order.rejectionReason}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EDF2EF]">
                <div className="flex flex-wrap items-center gap-2">
                  {(order.status === 'REQUESTED' || order.status === 'UNDER_REVIEW') && (
                    <button
                      type="button"
                      onClick={() => openReviewModal(order)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      {t("Open Pharmacist Review")}
                    </button>
                  )}

                  {order.status === 'PAID' && (
                    <button
                      type="button"
                      onClick={() => startPreparingPharmacyOrder(order.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                    >
                      <Box className="w-3.5 h-3.5" />
                      {t("Start Preparing / Packing")}
                    </button>
                  )}

                  {order.status === 'PREPARING' && order.fulfilmentMode === 'PICKUP' && (
                    <button
                      type="button"
                      onClick={() => markPharmacyOrderReadyForPickup(order.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      {t("Mark Ready for Pickup")}
                    </button>
                  )}

                  {order.status === 'PREPARING' && order.fulfilmentMode === 'HOME_DELIVERY' && (
                    <button
                      type="button"
                      onClick={() => setDispatchOrder(order)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      {t("Assign Courier & Dispatch")}
                    </button>
                  )}

                  {(order.status === 'READY_FOR_PICKUP' || order.status === 'OUT_FOR_DELIVERY') && (
                    <button
                      type="button"
                      onClick={() => completePharmacyOrder(order.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {order.status === 'READY_FOR_PICKUP'
                        ? 'Confirm Handover & Complete'
                        : 'Mark Delivered & Complete'}
                    </button>
                  )}

                  {bill && (
                    <button
                      type="button"
                      onClick={() => setViewingBill(bill)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] rounded-lg"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      {t("Bill")}{' '} {bill.billNumber} (${bill.totalAmount.toFixed(2)})
                    </button>
                  )}
                </div>

                {order.stockReserved && !order.stockDeducted && (
                  <span className="text-[11px] font-mono text-[#0B5D43]">{t("Stock Reserved")}</span>
                )}
                {order.stockDeducted && (
                  <span className="text-[11px] font-mono text-[#546860]">{t("Stock Deducted")}</span>
                )}
              </div>
            </div>
          );
        })}</Paginated>}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Smart Pharmacy Command Portal · Branch-Isolated Operations")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {store?.name ?? 'Hospital Pharmacy Management'}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Pharmacist-verified prescription review, stock reservation & deduction, itemized billing, pickup, and home delivery.")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!lockedBranchId ? (
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              aria-label={t("Select pharmacy branch")}
              className="px-3 py-2 text-xs font-semibold bg-white border border-[#DCE5E0] rounded-lg text-[#10211B]"
            >
              {state.pharmacyStores.map((st) => (
                <option key={st.id} value={st.branchId}>
                  {st.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="px-3 py-2 text-xs font-semibold bg-[#ECF6F2] text-[#0B5D43] rounded-lg">
              {t("Assigned Branch:")}{' '} {store?.name}
            </span>
          )}
        </div>
      </div>

      {/* 10-Section Pharmacy Navigation Grid (shown in Admin embed or when sidebar nav isn't controlling it) */}
      {!hideInternalNav && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSection(s.id)}
              className={`px-3 py-2.5 text-left rounded-xl border transition-colors ${
                section === s.id
                  ? 'bg-[#0F7655] text-white border-[#0F7655]'
                  : 'bg-white text-[#10211B] border-[#DCE5E0] hover:bg-[#F6F9F7]'
              }`}
            >
              <div className="text-[11px] font-semibold truncate">{s.label}</div>
              <div
                className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                  section === s.id ? 'text-white' : 'text-[#0F7655]'
                }`}
              >
                {s.count ?? 0}
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Section Content */}
      {section === 'new-requests' &&
        renderOrderList(buckets.newRequests, 'No new pharmacy requests pending review.')}
      {section === 'prescription-review' &&
        renderOrderList(buckets.review, 'No orders currently under prescription review.')}
      {section === 'approved-orders' &&
        renderOrderList(buckets.approved, 'No approved / awaiting-payment / paid orders.')}
      {section === 'preparing-orders' &&
        renderOrderList(buckets.preparing, 'No orders currently being prepared or packed.')}
      {section === 'ready-pickup' &&
        renderOrderList(buckets.readyPickup, 'No orders waiting at pickup counter.')}
      {section === 'delivery-orders' &&
        renderOrderList(buckets.delivery, 'No active home delivery orders.')}
      {section === 'completed-orders' &&
        renderOrderList(buckets.completed, 'No completed pharmacy orders yet.')}
      {section === 'rejected-orders' &&
        renderOrderList(buckets.rejected, 'No rejected or cancelled orders.')}

      {/* SECTION 9: INVENTORY MANAGEMENT */}
      {section === 'inventory' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#10211B]">
                {t("Branch Inventory —")}{' '} {store?.name}
              </h2>
              <p className="text-xs text-[#546860]">
                {t("Stock is isolated per hospital branch, reserved on order approval, and deducted on fulfilment.")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddMedOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              <Plus className="w-4 h-4" />
              {t("Add Medicine to Branch")}
            </button>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E5ECE8] bg-[#FAFDFB] text-[#546860]">
                    <th className="py-3 px-3">{t("Medicine / Generic")}</th>
                    <th className="py-3 px-3">{t("Brand & Form")}</th>
                    <th className="py-3 px-3">{t("Batch / Expiry")}</th>
                    <th className="py-3 px-3 text-right">{t("Avail")}</th>
                    <th className="py-3 px-3 text-right">{t("Reserved")}</th>
                    <th className="py-3 px-3 text-right">{t("Reorder")}</th>
                    <th className="py-3 px-3 text-right">{t("Price")}</th>
                    <th className="py-3 px-3 text-right">{t("Restock")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2EF]">
                  {<Paginated items={branchInventory} pageSize={12} inTable>{(pageItems) => pageItems.map((inv) => {
                    const low = inv.availableQuantity <= inv.reorderLevel;
                    return (
                      <tr key={inv.id} className="hover:bg-[#FAFDFB]">
                        <td className="py-3 px-3">
                          <div className="font-bold text-[#10211B]">
                            {inv.name} {inv.strength}
                          </div>
                          <div className="text-[#546860]">
                            {inv.genericName} · <span className="font-mono">{inv.medicineId}</span>{' '}
                            · {inv.requiresPrescription ? 'Rx' : 'OTC'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-[#3C5048]">
                          <div>{inv.brand}</div>
                          <div className="text-[#647870]">{inv.dosageForm}</div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[#3C5048]">
                          <div>{inv.batchNumber}</div>
                          <div className="text-[#647870]">{t("Exp")}{' '} {inv.expiryDate}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold">
                          <span className={low ? 'text-[#B45309]' : 'text-[#0F7655]'}>
                            {inv.availableQuantity}
                          </span>
                          {low && (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] inline ml-1" />
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#0B5D43]">
                          {inv.reservedQuantity}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[#647870]">
                          {inv.reorderLevel}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold">
                          ${inv.unitPrice.toFixed(2)}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              adjustPharmacyInventory({
                                inventoryItemId: inv.id,
                                quantityDelta: 25,
                                reason: 'Routine branch restock (+25)',
                              })
                            }
                            className="px-2.5 py-1 text-[11px] font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-md"
                          >
                            {t("+25 Stock")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}</Paginated>}
                </tbody>
              </table>
            </div>
          </div>

          {/* Inventory Change Audit Log */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E5ECE8]">
              <h3 className="text-sm font-semibold text-[#10211B]">
                {t("Inventory Change Audit Log (")}{branchInvLogs.length})
              </h3>
            </div>
            <div className="divide-y divide-[#EDF2EF] max-h-72 overflow-y-auto text-xs">
              {branchInvLogs.map((log) => (
                <div key={log.id} className="px-5 py-2.5 flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-[#0F7655] mr-2">{log.action}</span>
                    <strong>{log.medicineName}</strong> {t("· Avail:")}{' '} {log.previousAvailable} →{' '}
                    {log.newAvailable} {t("· Reserved:")}{' '} {log.previousReserved} → {log.newReserved}
                    <div className="text-[11px] text-[#647870]">
                      {log.reason} {t("· By")}{' '} {log.actorName}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-[#647870]">
                    {new Date(log.timestampUtc).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 10: BILLING */}
      {section === 'billing' && (
        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5ECE8]">
            <h2 className="text-sm font-bold text-[#10211B]">
              {t("Itemized Pharmacy Bills & Payments (")}{branchBills.length})
            </h2>
          </div>
          <div className="divide-y divide-[#EDF2EF] text-xs">
            {branchBills.length === 0 ? (
              <div className="p-6 text-[#546860]">{t("No pharmacy bills generated for this branch yet.")}</div>
            ) : (
              <Paginated items={branchBills} pageSize={8}>{(pageItems) => pageItems.map((bill) => (
                <div
                  key={bill.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <span className="font-mono font-bold text-[#0F7655]">{bill.billNumber}</span> ·{' '}
                    {t("Order")}{' '} <span className="font-mono font-semibold">{bill.orderNumber}</span> ·{' '}
                    <strong>{bill.patientName}</strong> ({bill.patientMrn})
                    <div className="text-[#647870] mt-0.5">
                      {bill.items.length} {t("item(s) · Generated:")}{' '}
                      {new Date(bill.generatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-bold text-[#10211B]">
                      ${bill.totalAmount.toFixed(2)}
                    </span>
                    <StatusLabel status={bill.paymentStatus} />
                    <button
                      type="button"
                      onClick={() => setViewingBill(bill)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-[#0F7655] bg-[#ECF6F2] rounded-lg"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {t("Inspect Bill")}
                    </button>
                  </div>
                </div>
              ))}</Paginated>
            )}
          </div>
        </div>
      )}

      {/* PHARMACIST REVIEW MODAL */}
      <Modal
        open={Boolean(reviewOrder)}
        onClose={() => setReviewOrder(null)}
        title={`Pharmacist Verification — ${reviewOrder?.orderNumber ?? ''}`}
        subtitle={
          reviewOrder
            ? `Patient: ${reviewOrder.patientName} · Manual pharmacist verification required (never auto-approved)`
            : ''
        }
        maxWidth="xl"
      >
        {reviewOrder && (
          <div className="space-y-5 text-xs">
            {/* Uploaded Prescription Preview */}
            {reviewOrder.prescription && (
              <div className="border border-[#DCE5E0] rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-[#F6F9F7] border-b border-[#E5ECE8] flex items-center justify-between">
                  <span className="font-semibold text-[#10211B] flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-[#0F7655]" />
                    {t("Uploaded Prescription:")}{' '} {reviewOrder.prescription.fileName}
                  </span>
                  <span className="font-mono text-[#647870]">
                    {reviewOrder.prescription.mimeType}
                  </span>
                </div>
                {(() => {
                  const safeRxUrl = sanitizeDisplayUrl(reviewOrder.prescription.previewDataUrl, {
                    allowDataImage: true,
                    allowDataPdf: true,
                  });
                  if (safeRxUrl && reviewOrder.prescription.previewDataUrl?.startsWith('data:image/')) {
                    return (
                      <img
                        src={safeRxUrl}
                        alt={t("Uploaded prescription")}
                        className="max-h-64 mx-auto p-3"
                      />
                    );
                  }
                  if (
                    safeRxUrl &&
                    reviewOrder.prescription.previewDataUrl?.startsWith('data:application/pdf;base64,')
                  ) {
                    return (
                      <iframe
                        src={safeRxUrl}
                        title={t("Prescription PDF Preview")}
                        className="w-full h-56 bg-white"
                      />
                    );
                  }
                  return <div className="p-4 text-[#546860]">{t("Prescription attached in private storage.")}</div>;
                })()}
              </div>
            )}

            {/* Add Medicine from Branch Stock (for Prescription Uploads) */}
            <div className="p-3.5 bg-[#F6F9F7] border border-[#E2EAE6] rounded-xl space-y-2.5">
              <div className="font-semibold text-[#10211B]">
                {t("Verify Medicines & Approved Quantities (Branch Stock Checked)")}
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={addMedId}
                  onChange={(e) => setAddMedId(e.target.value)}
                  className="flex-1 min-w-[200px] px-3 py-2 border border-[#D4DFD9] rounded-lg bg-white"
                >
                  {branchInventory.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.name} {inv.strength} (${inv.unitPrice.toFixed(2)} {t("· Avail:")}{' '}
                      {inv.availableQuantity})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!addMedId) return;
                    setReviewQtys((prev) => ({
                      ...prev,
                      [addMedId]: Math.max(1, (prev[addMedId] ?? 0) + 1),
                    }));
                  }}
                  className="px-3.5 py-2 font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                >
                  {t("+ Add Prescribed Item")}
                </button>
              </div>

              <div className="divide-y divide-[#E5ECE8] bg-white border border-[#DCE5E0] rounded-lg">
                {Object.keys(reviewQtys).length === 0 ? (
                  <div className="p-3 text-[#647870]">
                    {t("Add prescribed medicine(s) above from branch inventory before approving.")}
                  </div>
                ) : (
                  Object.entries(reviewQtys).map(([invId, qty]) => {
                    const inv = branchInventory.find((i) => i.id === invId);
                    if (!inv) return null;
                    const origReq = reviewOrder.items.find((x) => x.inventoryItemId === invId);
                    return (
                      <div
                        key={invId}
                        className="p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold text-[#10211B]">
                            {inv.name} {inv.strength}
                          </span>
                          <div className="text-[#647870]">
                            {t("Avail:")}{' '} {inv.availableQuantity} {t("· Unit: $")}{inv.unitPrice.toFixed(2)}
                            {origReq ? ` · Patient Requested: ${origReq.requestedQty}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="text-[#546860]">{t("Approve Qty:")}</label>
                          <input
                            type="number"
                            min={0}
                            max={inv.availableQuantity}
                            value={qty}
                            onChange={(e) =>
                              setReviewQtys((prev) => ({
                                ...prev,
                                [invId]: Math.min(
                                  inv.availableQuantity,
                                  Math.max(0, Number(e.target.value))
                                ),
                              }))
                            }
                            className="w-20 px-2 py-1 font-mono border border-[#D4DFD9] rounded-lg"
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#3C5048] mb-1">
                  {t("Discount ($ Optional)")}
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#3C5048] mb-1">
                  {t("Pharmacist Verification Notes")}
                </label>
                <input
                  type="text"
                  value={pharmacistNotes}
                  onChange={(e) => setPharmacistNotes(e.target.value)}
                  placeholder={t("Dosage checked, batch verified...")}
                  className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
                />
              </div>
            </div>

            {/* Clarification & Rejection Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E5ECE8]">
              <div className="space-y-1.5">
                <label className="block font-semibold text-[#3C5048]">
                  {t("Request Clarification from Patient")}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={clarificationText}
                    onChange={(e) => setClarificationText(e.target.value)}
                    placeholder={t("Ask patient to upload clearer Rx page...")}
                    className="flex-1 px-2.5 py-1.5 border border-[#D4DFD9] rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const res = requestPharmacyClarification(reviewOrder.id, clarificationText);
                      if (res.ok) setReviewOrder(null);
                    }}
                    className="px-3 py-1.5 font-semibold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg"
                  >
                    {t("Ask")}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#B91C1C]">{t("Reject Order with Reason")}</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder={t("Expired prescription / out of stock...")}
                    className="flex-1 px-2.5 py-1.5 border border-[#FECACA] rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const res = rejectPharmacyOrder(reviewOrder.id, rejectReason);
                      if (res.ok) setReviewOrder(null);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    {t("Reject")}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E5ECE8]">
              <button
                type="button"
                onClick={() => setReviewOrder(null)}
                className="px-4 py-2 font-medium text-[#546860] rounded-lg"
              >
                {t("Close")}
              </button>
              <button
                type="button"
                onClick={handleApproveReview}
                className="inline-flex items-center gap-1.5 px-5 py-2 font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                <CheckCircle2 className="w-4 h-4" />
                {t("Approve / Partial Approve, Reserve Stock & Generate Bill")}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delivery Dispatch Modal */}
      <Modal
        open={Boolean(dispatchOrder)}
        onClose={() => setDispatchOrder(null)}
        title={`Dispatch Home Delivery — ${dispatchOrder?.orderNumber ?? ''}`}
        subtitle={dispatchOrder?.delivery?.address}
        maxWidth="md"
      >
        {dispatchOrder && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const res = dispatchPharmacyDeliveryOrder({
                orderId: dispatchOrder.id,
                personnelName: courierName,
                personnelPhone: courierPhone,
              });
              if (res.ok) setDispatchOrder(null);
            }}
            className="space-y-4 text-xs"
          >
            <div>
              <label className="block font-semibold text-[#3C5048] mb-1">
                {t("Assigned Delivery Personnel *")}
              </label>
              <input
                type="text"
                required
                value={courierName}
                onChange={(e) => setCourierName(e.target.value)}
                className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#3C5048] mb-1">
                {t("Courier Contact Phone")}
              </label>
              <input
                type="text"
                value={courierPhone}
                onChange={(e) => setCourierPhone(e.target.value)}
                className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDispatchOrder(null)}
                className="px-4 py-2 text-[#546860]"
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-2 font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                {t("Dispatch (OUT_FOR_DELIVERY)")}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add Inventory Medicine Modal */}
      <Modal
        open={addMedOpen}
        onClose={() => setAddMedOpen(false)}
        title={`Add Formulary Medicine — ${store?.name ?? ''}`}
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!store) return;
            const res = addPharmacyInventoryMedicine({
              pharmacyId: store.id,
              ...newMed,
              availableQuantity: Number(newMed.availableQuantity),
              reorderLevel: Number(newMed.reorderLevel),
              unitPrice: Number(newMed.unitPrice),
            });
            if (res.ok) {
              setAddMedOpen(false);
              setNewMed({
                name: '',
                genericName: '',
                brand: '',
                category: 'General Medicine',
                strength: '',
                dosageForm: 'Tablet (30ct)',
                batchNumber: 'BCH-2609X',
                expiryDate: '2028-12-31',
                availableQuantity: 50,
                reorderLevel: 15,
                unitPrice: 20,
                requiresPrescription: true,
              });
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
        >
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Medicine Name *")}</label>
            <input
              type="text"
              required
              value={newMed.name}
              onChange={(e) => setNewMed({ ...newMed, name: e.target.value })}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Generic Name")}</label>
            <input
              type="text"
              value={newMed.genericName}
              onChange={(e) => setNewMed({ ...newMed, genericName: e.target.value })}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Brand")}</label>
            <input
              type="text"
              value={newMed.brand}
              onChange={(e) => setNewMed({ ...newMed, brand: e.target.value })}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Strength *")}</label>
            <input
              type="text"
              required
              placeholder={t("e.g. 500mg")}
              value={newMed.strength}
              onChange={(e) => setNewMed({ ...newMed, strength: e.target.value })}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Dosage Form")}</label>
            <input
              type="text"
              value={newMed.dosageForm}
              onChange={(e) => setNewMed({ ...newMed, dosageForm: e.target.value })}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Batch Number")}</label>
            <input
              type="text"
              value={newMed.batchNumber}
              onChange={(e) => setNewMed({ ...newMed, batchNumber: e.target.value })}
              className="w-full px-3 py-2 font-mono border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Expiry Date")}</label>
            <input
              type="date"
              value={newMed.expiryDate}
              onChange={(e) => setNewMed({ ...newMed, expiryDate: e.target.value })}
              className="w-full px-3 py-2 font-mono border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block font-semibold text-[#3C5048] mb-1">{t("Qty")}</label>
              <input
                type="number"
                min={0}
                value={newMed.availableQuantity}
                onChange={(e) =>
                  setNewMed({ ...newMed, availableQuantity: Number(e.target.value) })
                }
                className="w-full px-2 py-2 font-mono border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#3C5048] mb-1">{t("Reorder")}</label>
              <input
                type="number"
                min={1}
                value={newMed.reorderLevel}
                onChange={(e) => setNewMed({ ...newMed, reorderLevel: Number(e.target.value) })}
                className="w-full px-2 py-2 font-mono border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#3C5048] mb-1">{t("Price $")}</label>
              <input
                type="number"
                min={0.5}
                step="0.5"
                value={newMed.unitPrice}
                onChange={(e) => setNewMed({ ...newMed, unitPrice: Number(e.target.value) })}
                className="w-full px-2 py-2 font-mono border border-[#D4DFD9] rounded-lg"
              />
            </div>
          </div>
          <label className="sm:col-span-2 flex items-center gap-2 font-semibold text-[#10211B]">
            <input
              type="checkbox"
              checked={newMed.requiresPrescription}
              onChange={(e) => setNewMed({ ...newMed, requiresPrescription: e.target.checked })}
              className="accent-[#0F7655]"
            />
            {t("Requires Valid Prescription (Rx-only)")}
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2 border-t border-[#E5ECE8]">
            <button
              type="button"
              onClick={() => setAddMedOpen(false)}
              className="px-4 py-2 text-[#546860]"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {t("Save Medicine to Branch")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Bill Inspector Modal */}
      <Modal
        open={Boolean(viewingBill)}
        onClose={() => setViewingBill(null)}
        title={`Pharmacy Bill — ${viewingBill?.billNumber ?? ''}`}
        subtitle={viewingBill ? `${viewingBill.patientName} (${viewingBill.patientMrn}) · Order ${viewingBill.orderNumber}` : ''}
        maxWidth="lg"
      >
        {viewingBill && (
          <div className="space-y-4 text-xs">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5ECE8] text-[#546860]">
                  <th className="py-2">{t("Medicine")}</th>
                  <th className="py-2">{t("Strength")}</th>
                  <th className="py-2 text-right">{t("Qty")}</th>
                  <th className="py-2 text-right">{t("Unit")}</th>
                  <th className="py-2 text-right">{t("Total")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF2EF]">
                {viewingBill.items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="py-2 font-semibold">{it.medicineName}</td>
                    <td className="py-2">{it.strength}</td>
                    <td className="py-2 text-right font-mono">{it.quantity}</td>
                    <td className="py-2 text-right font-mono">${it.unitPrice.toFixed(2)}</td>
                    <td className="py-2 text-right font-mono font-semibold">
                      ${it.lineTotal.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-right space-y-1 border-t border-[#DCE5E0] pt-3">
              <div>{t("Subtotal: $")}{viewingBill.subtotal.toFixed(2)}</div>
              {viewingBill.discountAmount > 0 && (
                <div className="text-[#0F7655]">{t("Discount: -$")}{viewingBill.discountAmount.toFixed(2)}</div>
              )}
              <div>{t("Tax (")}{viewingBill.taxRatePercent}%): ${viewingBill.taxAmount.toFixed(2)}</div>
              {viewingBill.deliveryFee > 0 && (
                <div>{t("Delivery Fee: $")}{viewingBill.deliveryFee.toFixed(2)}</div>
              )}
              <div className="text-sm font-bold text-[#10211B]">
                {t("Total: $")}{viewingBill.totalAmount.toFixed(2)} (<StatusLabel status={viewingBill.paymentStatus} />)
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const txt = `Bill ${viewingBill.billNumber} | Order ${viewingBill.orderNumber} | Patient ${viewingBill.patientName} | Total $${viewingBill.totalAmount.toFixed(2)} (${viewingBill.paymentStatus})`;
                  const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${viewingBill.billNumber}.txt`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0F7655] rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                {t("Download Bill")}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
