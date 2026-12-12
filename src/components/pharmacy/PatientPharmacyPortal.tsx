import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  MapPin,
  Package,
  Pill,
  Search,
  ShoppingCart,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  PharmacyBillRecord,
  PharmacyFulfilmentMode,
  PharmacyPaymentRecord,
} from '../../types/mediflow';
import { buildSafeDemoPdfDataUrl, validateMedicalUploadFile } from '../../services/cryptoUtils';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { Paginated } from '../ui/Pagination';
import { FileReadProgress } from '../ui/FileReadProgress';
import { t } from '../../i18n';

interface PatientPharmacyPortalProps {
  patientId: string;
  onNavigateToPharmacy?: (locationId: string) => void;
}

export const PatientPharmacyPortal: React.FC<PatientPharmacyPortalProps> = ({
  patientId,
  onNavigateToPharmacy,
}) => {
  const {
    state,
    submitSmartPharmacyOrder,
    processPharmacyPayment,
    cancelPharmacyOrder,
  } = useMediFlow();

  const patient = state.patients.find((p) => p.id === patientId);
  const [activeTab, setActiveTab] = useState<'orders' | 'upload-rx' | 'search-meds'>('orders');

  // Shared Hospital / Branch / Pharmacy store selection
  const [selectedHospitalId, setSelectedHospitalId] = useState(state.activeHospitalId);
  const hospital = state.hospitals.find((h) => h.id === selectedHospitalId) ?? state.hospitals[0];
  const [selectedBranchId, setSelectedBranchId] = useState(
    () => hospital?.branches[0]?.id ?? state.activeBranchId
  );
  const branchStores = useMemo(
    () =>
      state.pharmacyStores.filter(
        (s) => s.hospitalId === selectedHospitalId && s.branchId === selectedBranchId
      ),
    [state.pharmacyStores, selectedHospitalId, selectedBranchId]
  );
  const selectedStore = branchStores[0] ?? state.pharmacyStores[0];

  // Fulfilment & delivery fields
  const [fulfilmentMode, setFulfilmentMode] = useState<PharmacyFulfilmentMode>('PICKUP');
  const [deliveryAddress, setDeliveryAddress] = useState(patient?.address ?? '');
  const [deliveryPhone, setDeliveryPhone] = useState(patient?.phone ?? '');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [patientInstructions, setPatientInstructions] = useState('');

  // Prescription upload state (used in Method 1 AND Method 2 when Rx-only items are in cart)
  const [rxFile, setRxFile] = useState<{
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    previewDataUrl: string;
  } | null>(null);
  const [rxError, setRxError] = useState('');
  const [readPct, setReadPct] = useState<number | null>(null);
  const [readName, setReadName] = useState('');

  // Method 2: Search Medicines & Cart
  const [medSearch, setMedSearch] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});

  // Payment & Bill modals
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PharmacyPaymentRecord['method']>('CARD_SIMULATED');
  const [viewingBill, setViewingBill] = useState<PharmacyBillRecord | null>(null);

  const branchInventory = useMemo(
    () =>
      state.pharmacyInventory.filter(
        (i) => i.pharmacyId === selectedStore?.id && i.branchId === selectedStore?.branchId
      ),
    [state.pharmacyInventory, selectedStore?.id, selectedStore?.branchId]
  );

  const filteredInventory = useMemo(() => {
    const q = medSearch.trim().toLowerCase();
    if (!q) return branchInventory;
    return branchInventory.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.genericName.toLowerCase().includes(q) ||
        i.brand.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
    );
  }, [branchInventory, medSearch]);

  const cartItems = useMemo(() => {
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([invId, qty]) => {
        const inv = branchInventory.find((i) => i.id === invId);
        return inv ? { inv, qty } : null;
      })
      .filter(Boolean) as Array<{ inv: (typeof branchInventory)[number]; qty: number }>;
  }, [cart, branchInventory]);

  const cartRequiresRx = cartItems.some((c) => c.inv.requiresPrescription);
  const cartSubtotal = cartItems.reduce((sum, c) => sum + c.inv.unitPrice * c.qty, 0);

  const myOrders = useMemo(
    () =>
      state.smartPharmacyOrders
        .filter((o) => o.patientId === patientId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [state.smartPharmacyOrders, patientId]
  );

  const handleRxFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setRxError('');
    setReadPct(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateMedicalUploadFile({
      fileName: file.name,
      mimeType: file.type,
      fileSizeBytes: file.size,
    });
    if (!check.ok) {
      setRxError(check.error);
      setRxFile(null);
      return;
    }
    const reader = new FileReader();
    setReadName(file.name);
    setReadPct(0);
    reader.onprogress = (ev) => {
      if (ev.lengthComputable) setReadPct(Math.round((ev.loaded / ev.total) * 100));
    };
    reader.onerror = () => setReadPct(null);
    reader.onload = () => {
      setReadPct(100);
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const valid = validateMedicalUploadFile({
        fileName: file.name,
        mimeType: file.type,
        fileSizeBytes: file.size,
        previewDataUrl: dataUrl,
      });
      if (!valid.ok) {
        setRxError(valid.error);
        setRxFile(null);
        return;
      }
      setRxFile({
        fileName: file.name,
        mimeType: check.mimeType,
        fileSizeBytes: file.size,
        previewDataUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitUploadRx = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStore) return;
    setRxError('');
    const attachment = rxFile ?? {
      fileName: `prescription-${patient?.mrn.toLowerCase() ?? 'patient'}.pdf`,
      mimeType: 'application/pdf',
      fileSizeBytes: 145_000,
      previewDataUrl: buildSafeDemoPdfDataUrl(
        `Prescription Upload — ${patient?.name ?? 'Patient'}`,
        `Pharmacy: ${selectedStore.name} | ${new Date().toLocaleDateString()}`
      ),
    };
    const res = submitSmartPharmacyOrder({
      patientId,
      hospitalId: selectedStore.hospitalId,
      branchId: selectedStore.branchId,
      pharmacyId: selectedStore.id,
      orderMethod: 'UPLOAD_PRESCRIPTION',
      fulfilmentMode,
      prescriptionFile: attachment,
      patientInstructions,
      deliveryAddress,
      deliveryContactPhone: deliveryPhone,
      deliveryInstructions,
    });
    if (res.ok) {
      setRxFile(null);
      setPatientInstructions('');
      setActiveTab('orders');
    } else {
      setRxError(res.message);
    }
  };

  const handleSubmitSearchOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStore) return;
    setRxError('');
    const res = submitSmartPharmacyOrder({
      patientId,
      hospitalId: selectedStore.hospitalId,
      branchId: selectedStore.branchId,
      pharmacyId: selectedStore.id,
      orderMethod: 'SEARCH_MEDICINES',
      fulfilmentMode,
      requestedItems: cartItems.map((c) => ({ inventoryItemId: c.inv.id, quantity: c.qty })),
      prescriptionFile: rxFile ?? undefined,
      patientInstructions,
      deliveryAddress,
      deliveryContactPhone: deliveryPhone,
      deliveryInstructions,
    });
    if (res.ok) {
      setCart({});
      setRxFile(null);
      setPatientInstructions('');
      setActiveTab('orders');
    } else {
      setRxError(res.message);
    }
  };

  const downloadBillReceipt = (bill: PharmacyBillRecord) => {
    const lines = [
      'WAITLESS TURN — ITEMIZED PHARMACY BILL',
      '==================================================',
      `Bill Number:    ${bill.billNumber}`,
      `Order Number:   ${bill.orderNumber}`,
      `Pharmacy:       ${bill.pharmacyName}`,
      `Patient:        ${bill.patientName} (${bill.patientMrn})`,
      `Generated At:   ${new Date(bill.generatedAt).toLocaleString()}`,
      `Payment Status: ${bill.paymentStatus}`,
      '--------------------------------------------------',
      'ITEMS:',
      ...bill.items.map(
        (it) =>
          `  - ${it.medicineName} (${it.strength}) x${it.quantity} @ $${it.unitPrice.toFixed(2)} = $${it.lineTotal.toFixed(2)}`
      ),
      '--------------------------------------------------',
      `Subtotal:       $${bill.subtotal.toFixed(2)}`,
      `Discount:      -$${bill.discountAmount.toFixed(2)}`,
      `Tax (${bill.taxRatePercent}%):      $${bill.taxAmount.toFixed(2)}`,
      `Delivery Fee:   $${bill.deliveryFee.toFixed(2)}`,
      `TOTAL AMOUNT:   $${bill.totalAmount.toFixed(2)}`,
      '==================================================',
    ].join('\n');
    const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${bill.billNumber}-${bill.orderNumber}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const payingOrder = state.smartPharmacyOrders.find((o) => o.id === payingOrderId);
  const payingBill = payingOrder
    ? state.pharmacyBills.find((b) => b.id === payingOrder.billId)
    : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Smart Hospital Pharmacy")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Pharmacy Orders & Medicine Ordering")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Upload prescriptions or search branch formulary stock. Every order is verified by a hospital pharmacist before billing and fulfilment.")}
          </p>
        </div>
        {onNavigateToPharmacy && (
          <button
            type="button"
            onClick={() => onNavigateToPharmacy('loc-pharmacy')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
          >
            <MapPin className="w-3.5 h-3.5" />
            {t("Directions to Pharmacy")}
          </button>
        )}
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#DCE5E0] pb-2">
        {(
          [
            { id: 'orders', label: `My Pharmacy Orders (${myOrders.length})`, icon: Package },
            { id: 'upload-rx', label: t("Method 1: Upload Prescription"), icon: Upload },
            { id: 'search-meds', label: t("Method 2: Search Medicines"), icon: Search },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setRxError('');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                activeTab === t.id
                  ? 'bg-[#0F7655] text-white'
                  : 'bg-white border border-[#DCE5E0] text-[#3C5048] hover:bg-[#F1F6F3]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Shared Pharmacy Branch Selector for Order Forms */}
      {activeTab !== 'orders' && (
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Hospital")}</label>
            <select
              value={selectedHospitalId}
              onChange={(e) => {
                setSelectedHospitalId(e.target.value);
                const h = state.hospitals.find((x) => x.id === e.target.value);
                if (h?.branches[0]) {
                  setSelectedBranchId(h.branches[0].id);
                  setCart({});
                }
              }}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg bg-white"
            >
              {state.hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Hospital Branch")}</label>
            <select
              value={selectedBranchId}
              onChange={(e) => {
                setSelectedBranchId(e.target.value);
                setCart({});
              }}
              className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg bg-white"
            >
              {(hospital?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-[#3C5048] mb-1">{t("Branch Pharmacy")}</label>
            <div className="px-3 py-2 bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg font-semibold text-[#0F7655] flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{selectedStore?.name ?? 'Select branch'}</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB: MY ORDERS & BILLS */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          {myOrders.length === 0 ? (
            <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-xs text-[#546860]">
              {t("You have no pharmacy orders yet. Upload a prescription or search available medicines to place a request.")}
            </div>
          ) : (
            <Paginated items={myOrders} pageSize={6}>{(pageItems) => pageItems.map((order) => {
              const bill = order.billId
                ? state.pharmacyBills.find((b) => b.id === order.billId)
                : null;
              const branch = state.hospitals
                .flatMap((h) => h.branches)
                .find((b) => b.id === order.branchId);
              return (
                <div
                  key={order.id}
                  className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#0F7655]">
                          {order.orderNumber}
                        </span>
                        <span className="text-xs font-semibold text-[#10211B]">
                          · {order.pharmacyName}
                        </span>
                        <span className="text-xs text-[#546860]">
                          ({branch?.name ?? order.branchId})
                        </span>
                      </div>
                      <p className="text-xs text-[#647870] mt-0.5">
                        {t("Method:")}{' '} {order.orderMethod === 'UPLOAD_PRESCRIPTION' ? 'Uploaded Prescription' : 'Medicine Search'} {t("· Fulfilment:")}{' '} {order.fulfilmentMode === 'HOME_DELIVERY' ? 'Home Delivery' : 'Hospital Pickup'} {t("· Updated:")}{' '} {new Date(order.updatedAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusLabel status={order.status} />
                      <StatusLabel status={order.paymentStatus} />
                    </div>
                  </div>

                  {/* Items & Prescription summary */}
                  <div className="bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg p-3 text-xs space-y-1.5">
                    {order.prescription && (
                      <div className="flex items-center gap-1.5 text-[#0B5D43]">
                        <FileText className="w-3.5 h-3.5" />
                        <span>
                          {t("Prescription:")}{' '} <strong className="font-mono">{order.prescription.fileName}</strong>
                          {order.prescription.verifiedByPharmacist
                            ? ` (Verified by ${order.prescription.verifiedByPharmacist})`
                            : ' (Pending pharmacist verification)'}
                        </span>
                      </div>
                    )}
                    {order.items.length > 0 ? (
                      <div className="space-y-1 pt-1">
                        {order.items.map((it) => (
                          <div key={it.id} className="flex items-center justify-between gap-2">
                            <span className="text-[#10211B]">
                              {it.medicineName} {it.strength} {t("· Req:")}{' '} {it.requestedQty}
                              {order.reviewedAt ? ` · Approved: ${it.approvedQty}` : ''}
                            </span>
                            <span className="font-mono text-[#3C5048]">
                              ${(it.approvedQty > 0 ? it.lineTotal : it.requestedQty * it.unitPrice).toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[#546860]">
                        {t("Awaiting pharmacist review of uploaded prescription to finalize medicine items and bill.")}
                      </p>
                    )}
                    {order.clarificationMessage && (
                      <div className="text-[#B45309] pt-1">
                        <strong>{t("Pharmacist Clarification:")}</strong> {order.clarificationMessage}
                      </div>
                    )}
                    {order.rejectionReason && (
                      <div className="text-[#B91C1C] pt-1">
                        <strong>{t("Rejection Reason:")}</strong> {order.rejectionReason}
                      </div>
                    )}
                  </div>

                  {/* Pickup Instructions Card (NO QR) */}
                  {order.fulfilmentMode === 'PICKUP' && order.pickupInstructions && (
                    <div className="p-3.5 bg-[#ECF6F2] border border-[#CDE6DA] rounded-lg text-xs text-[#0B5D43] space-y-1">
                      <div className="font-bold uppercase tracking-wider text-[11px]">
                        {t("Pickup Details — Order")}{' '} {order.orderNumber}
                      </div>
                      <p>{order.pickupInstructions}</p>
                      {bill && (
                        <p className="font-mono">
                          {t("Bill")}{' '} {bill.billNumber}: ${bill.totalAmount.toFixed(2)} ({bill.paymentStatus})
                        </p>
                      )}
                    </div>
                  )}

                  {/* Home Delivery Details Card */}
                  {order.fulfilmentMode === 'HOME_DELIVERY' && order.delivery && (
                    <div className="p-3.5 bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg text-xs space-y-1">
                      <div className="font-bold text-[#10211B] flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-[#0F7655]" />
                        {t("Home Delivery Status:")}{' '} <StatusLabel status={order.delivery.status} />
                      </div>
                      <p className="text-[#546860]">
                        {t("Address:")}{' '} {order.delivery.address} {t("· Contact:")}{' '} {order.delivery.contactPhone}
                      </p>
                      {order.delivery.assignedPersonnelName && (
                        <p className="text-[#0B5D43]">
                          {t("Delivery Personnel:")}{' '} <strong>{order.delivery.assignedPersonnelName}</strong> ({order.delivery.assignedPersonnelPhone})
                        </p>
                      )}
                    </div>
                  )}

                  {/* Actions Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EDF2EF]">
                    <div className="flex flex-wrap items-center gap-2">
                      {order.status === 'AWAITING_PAYMENT' && bill && (
                        <button
                          type="button"
                          onClick={() => setPayingOrderId(order.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          {t("Pay Bill ($")}{bill.totalAmount.toFixed(2)})
                        </button>
                      )}
                      {bill && (
                        <>
                          <button
                            type="button"
                            onClick={() => setViewingBill(bill)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            {t("View Itemized Bill")}
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadBillReceipt(bill)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#3C5048] bg-[#F1F6F3] hover:bg-[#E2ECE7] rounded-lg"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {t("Download Bill")}
                          </button>
                        </>
                      )}
                    </div>
                    {(order.status === 'REQUESTED' ||
                      order.status === 'UNDER_REVIEW' ||
                      order.status === 'AWAITING_PAYMENT') && (
                      <button
                        type="button"
                        onClick={() => cancelPharmacyOrder(order.id, 'Cancelled by patient')}
                        className="text-xs font-semibold text-[#B91C1C] hover:underline"
                      >
                        {t("Cancel Order")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}</Paginated>
          )}
        </div>
      )}

      {/* TAB: METHOD 1 — UPLOAD PRESCRIPTION */}
      {activeTab === 'upload-rx' && (
        <form
          onSubmit={handleSubmitUploadRx}
          className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-bold text-[#10211B]">
              {t("Upload Prescription for Pharmacist Verification")}
            </h2>
            <p className="text-xs text-[#546860] mt-0.5">
              {t("Supported formats: PDF, JPG, PNG (max 10 MB). Pharmacist reviews stock & generates your itemized bill.")}
            </p>
          </div>

          {rxError && (
            <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {rxError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">
              {t("Prescription File (PDF, JPG, or PNG) *")}
            </label>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={handleRxFileSelect}
              className="w-full text-xs text-[#3C5048] file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#ECF6F2] file:text-[#0F7655]"
            />
              <FileReadProgress pct={readPct} fileName={readName} />
            {rxFile ? (
              <p className="text-xs text-[#0F7655] font-mono mt-1">
                {t("Attached:")}{' '} {rxFile.fileName} ({Math.round(rxFile.fileSizeBytes / 1024)} {t("KB)")}
              </p>
            ) : (
              <p className="text-[11px] text-[#647870] mt-1">
                {t("No file chosen yet — submitting will attach a valid demo PDF prescription for testing.")}
              </p>
            )}
          </div>

          {/* Fulfilment Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                {
                  mode: 'PICKUP' as const,
                  title: t("Hospital Pharmacy Pickup"),
                  desc: `Collect at ${selectedStore?.counterLocation ?? 'Pharmacy Counter'} (No delivery fee)`,
                },
                {
                  mode: 'HOME_DELIVERY' as const,
                  title: t("Home Delivery"),
                  desc: `Delivered from ${selectedStore?.name ?? 'Pharmacy'} ($${selectedStore?.deliveryFeeDemo ?? 6} fee)`,
                },
              ]
            ).map((opt) => (
              <button
                key={opt.mode}
                type="button"
                onClick={() => setFulfilmentMode(opt.mode)}
                className={`text-left p-3.5 rounded-xl border transition-colors ${
                  fulfilmentMode === opt.mode
                    ? 'border-[#0F7655] bg-[#ECF6F2]'
                    : 'border-[#DCE5E0] bg-white hover:bg-[#FAFDFB]'
                }`}
              >
                <div className="text-xs font-bold text-[#10211B]">{opt.title}</div>
                <div className="text-[11px] text-[#546860] mt-0.5">{opt.desc}</div>
              </button>
            ))}
          </div>

          {fulfilmentMode === 'HOME_DELIVERY' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-[#F6F9F7] border border-[#E2EAE6] rounded-xl">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Delivery Address *")}
                </label>
                <input
                  type="text"
                  required
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Contact Phone *")}
                </label>
                <input
                  type="text"
                  required
                  value={deliveryPhone}
                  onChange={(e) => setDeliveryPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Delivery Instructions")}
                </label>
                <input
                  type="text"
                  value={deliveryInstructions}
                  onChange={(e) => setDeliveryInstructions(e.target.value)}
                  placeholder={t("Gate code, drop-off preference...")}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DFD9] rounded-lg"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">
              {t("Optional Notes for Pharmacist")}
            </label>
            <textarea
              rows={2}
              value={patientInstructions}
              onChange={(e) => setPatientInstructions(e.target.value)}
              placeholder={t("Any allergy reminders, generic preference, or pickup timing...")}
              className="w-full px-3 py-2 text-xs border border-[#D4DFD9] rounded-lg"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
          >
            <Upload className="w-4 h-4" />
            {t("Submit Prescription Request")}
          </button>
        </form>
      )}

      {/* TAB: METHOD 2 — SEARCH MEDICINES */}
      {activeTab === 'search-meds' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Medicine Search & Catalog */}
          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white border border-[#DCE5E0] rounded-xl p-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={medSearch}
                  onChange={(e) => setMedSearch(e.target.value)}
                  placeholder={t("Search by medicine name, generic name, brand, or category...")}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg"
                />
              </div>
            </div>

            <div className="bg-white border border-[#DCE5E0] rounded-xl divide-y divide-[#EDF2EF]">
              {filteredInventory.map((item) => {
                const qty = cart[item.id] ?? 0;
                const stockStatus =
                  item.availableQuantity === 0
                    ? 'OUT_OF_STOCK'
                    : item.availableQuantity <= item.reorderLevel
                    ? 'LOW_STOCK'
                    : 'IN_STOCK';
                return (
                  <div
                    key={item.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill className="w-3.5 h-3.5 text-[#0F7655]" />
                        <span className="text-sm font-bold text-[#10211B]">
                          {item.name} {item.strength}
                        </span>
                        <span className="text-[11px] font-semibold text-[#546860]">
                          {item.requiresPrescription ? 'Rx Required' : 'OTC'}
                        </span>
                      </div>
                      <p className="text-xs text-[#546860]">
                        {item.genericName} · {item.brand} · {item.dosageForm}
                      </p>
                      <div className="text-xs flex items-center gap-3 pt-0.5">
                        <span className="font-mono font-bold text-[#10211B]">
                          ${item.unitPrice.toFixed(2)}
                        </span>
                        <StatusLabel status={stockStatus} />
                        <span className="font-mono text-[#647870]">
                          {item.availableQuantity} {t("in stock")}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {qty > 0 ? (
                        <div className="inline-flex items-center gap-2 bg-[#ECF6F2] rounded-lg px-2 py-1">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => ({
                                ...prev,
                                [item.id]: Math.max(0, (prev[item.id] ?? 0) - 1),
                              }))
                            }
                            className="w-6 h-6 text-xs font-bold text-[#0F7655]"
                          >
                            -
                          </button>
                          <span className="font-mono text-xs font-bold text-[#10211B] w-6 text-center">
                            {qty}
                          </span>
                          <button
                            type="button"
                            disabled={qty >= item.availableQuantity}
                            onClick={() =>
                              setCart((prev) => ({
                                ...prev,
                                [item.id]: Math.min(item.availableQuantity, (prev[item.id] ?? 0) + 1),
                              }))
                            }
                            className="w-6 h-6 text-xs font-bold text-[#0F7655] disabled:opacity-40"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={item.availableQuantity === 0}
                          onClick={() => setCart((prev) => ({ ...prev, [item.id]: 1 }))}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-40 rounded-lg"
                        >
                          {t("Add to Request")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Request Cart Sidebar */}
          <form
            onSubmit={handleSubmitSearchOrder}
            className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4 h-fit"
          >
            <h3 className="text-sm font-bold text-[#10211B] flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-[#0F7655]" />
              {t("Medicine Request Cart (")}{cartItems.length})
            </h3>

            {rxError && (
              <div className="p-2.5 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {rxError}
              </div>
            )}

            {cartItems.length === 0 ? (
              <p className="text-xs text-[#647870]">
                {t("Select medicines from")}{' '} {selectedStore?.name} {t("to build your request.")}
              </p>
            ) : (
              <div className="divide-y divide-[#EDF2EF] text-xs">
                {cartItems.map(({ inv, qty }) => (
                  <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#10211B]">
                        {inv.name} {inv.strength}
                      </div>
                      <div className="text-[#647870]">
                        {t("Qty")}{' '} {qty} × ${inv.unitPrice.toFixed(2)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold">
                        ${(inv.unitPrice * qty).toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => ({ ...prev, [inv.id]: 0 }))}
                        className="text-[#B91C1C]"
                        aria-label={`Remove ${inv.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                <div className="pt-2 flex justify-between font-bold text-[#10211B]">
                  <span>{t("Estimated Subtotal")}</span>
                  <span className="font-mono">${cartSubtotal.toFixed(2)}</span>
                </div>
              </div>
            )}

            {cartRequiresRx && (
              <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg space-y-2 text-xs">
                <p className="font-semibold text-[#92400E]">
                  {t("Prescription Required (Rx-only medicine in cart)")}
                </p>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={handleRxFileSelect}
                  className="w-full text-[11px]"
                />
                  <FileReadProgress pct={readPct} fileName={readName} />
                {!rxFile && (
                  <button
                    type="button"
                    onClick={() =>
                      setRxFile({
                        fileName: `rx-cart-${Date.now().toString(36)}.pdf`,
                        mimeType: 'application/pdf',
                        fileSizeBytes: 132_000,
                        previewDataUrl: buildSafeDemoPdfDataUrl(
                          'Attached Prescription for Medicine Order',
                          `Patient: ${patient?.name ?? 'Patient'}`
                        ),
                      })
                    }
                    className="text-[11px] font-semibold text-[#0F7655] underline"
                  >
                    {t("Attach Sample Valid PDF Prescription (Demo)")}
                  </button>
                )}
                {rxFile && (
                  <p className="text-[11px] font-mono text-[#0F7655]">{t("Attached:")}{' '} {rxFile.fileName}</p>
                )}
              </div>
            )}

            <div className="space-y-2 text-xs">
              <label className="block font-semibold text-[#3C5048]">{t("Fulfilment")}</label>
              <select
                value={fulfilmentMode}
                onChange={(e) => setFulfilmentMode(e.target.value as PharmacyFulfilmentMode)}
                className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg bg-white"
              >
                <option value="PICKUP">{t("Hospital Pharmacy Pickup")}</option>
                <option value="HOME_DELIVERY">{t("Home Delivery (+$")}{selectedStore?.deliveryFeeDemo ?? 6})</option>
              </select>
              {fulfilmentMode === 'HOME_DELIVERY' && (
                <>
                  <input
                    type="text"
                    required
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder={t("Delivery address *")}
                    className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    value={deliveryPhone}
                    onChange={(e) => setDeliveryPhone(e.target.value)}
                    placeholder={t("Contact phone *")}
                    className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg"
                  />
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={cartItems.length === 0}
              className="w-full py-2.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-40 rounded-lg"
            >
              {t("Submit Request for Pharmacist Review")}
            </button>
          </form>
        </div>
      )}

      {/* Payment Modal */}
      <Modal
        open={Boolean(payingOrder && payingBill)}
        onClose={() => setPayingOrderId(null)}
        title={`Complete Payment — ${payingOrder?.orderNumber ?? ''}`}
        subtitle={`Bill ${payingBill?.billNumber ?? ''} · ${payingOrder?.pharmacyName ?? ''}`}
        maxWidth="md"
      >
        {payingOrder && payingBill && (
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg space-y-1.5">
              <div className="flex justify-between">
                <span>{t("Subtotal")}</span>
                <span className="font-mono">${payingBill.subtotal.toFixed(2)}</span>
              </div>
              {payingBill.discountAmount > 0 && (
                <div className="flex justify-between text-[#0F7655]">
                  <span>{t("Discount")}</span>
                  <span className="font-mono">-${payingBill.discountAmount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>{t("Tax (")}{payingBill.taxRatePercent}%)</span>
                <span className="font-mono">${payingBill.taxAmount.toFixed(2)}</span>
              </div>
              {payingBill.deliveryFee > 0 && (
                <div className="flex justify-between">
                  <span>{t("Delivery Fee")}</span>
                  <span className="font-mono">${payingBill.deliveryFee.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-[#DCE5E0] text-sm font-bold text-[#10211B]">
                <span>{t("Total Payable")}</span>
                <span className="font-mono text-[#0F7655]">${payingBill.totalAmount.toFixed(2)}</span>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#3C5048] mb-1">
                {t("Authorized Payment Method (Simulated)")}
              </label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PharmacyPaymentRecord['method'])}
                className="w-full px-3 py-2 border border-[#D4DFD9] rounded-lg bg-white"
              >
                <option value="CARD_SIMULATED">{t("Credit / Debit Card (Simulated)")}</option>
                <option value="UPI_SIMULATED">{t("Instant Bank / UPI (Simulated)")}</option>
                <option value="HOSPITAL_WALLET">{t("Hospital Patient Account Balance")}</option>
                <option value="PAY_AT_COUNTER">{t("Authorized Counter Pre-Settlement")}</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingOrderId(null)}
                className="px-4 py-2 font-medium text-[#546860] rounded-lg"
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = processPharmacyPayment({
                    orderId: payingOrder.id,
                    method: payMethod,
                    idempotencyKey: `idem-${payingOrder.id}`,
                  });
                  if (res.ok) setPayingOrderId(null);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                <CheckCircle2 className="w-4 h-4" />
                {t("Confirm Payment ($")}{payingBill.totalAmount.toFixed(2)})
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Itemized Bill Viewer Modal */}
      <Modal
        open={Boolean(viewingBill)}
        onClose={() => setViewingBill(null)}
        title={`Itemized Pharmacy Bill — ${viewingBill?.billNumber ?? ''}`}
        subtitle={viewingBill ? `${viewingBill.pharmacyName} · Order ${viewingBill.orderNumber}` : ''}
        maxWidth="lg"
      >
        {viewingBill && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg p-3">
              <div>
                <span className="text-[#647870] block">{t("Patient")}</span>
                <span className="font-semibold text-[#10211B]">
                  {viewingBill.patientName} ({viewingBill.patientMrn})
                </span>
              </div>
              <div>
                <span className="text-[#647870] block">{t("Payment Status")}</span>
                <StatusLabel status={viewingBill.paymentStatus} />
              </div>
            </div>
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
                    <td className="py-2 font-semibold text-[#10211B]">{it.medicineName}</td>
                    <td className="py-2 text-[#546860]">{it.strength}</td>
                    <td className="py-2 text-right font-mono">{it.quantity}</td>
                    <td className="py-2 text-right font-mono">${it.unitPrice.toFixed(2)}</td>
                    <td className="py-2 text-right font-mono font-semibold">
                      ${it.lineTotal.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="border-t border-[#DCE5E0] pt-3 space-y-1 text-right">
              <div>{t("Subtotal:")}{' '} <span className="font-mono">${viewingBill.subtotal.toFixed(2)}</span></div>
              {viewingBill.discountAmount > 0 && (
                <div className="text-[#0F7655]">
                  {t("Discount:")}{' '} <span className="font-mono">-${viewingBill.discountAmount.toFixed(2)}</span>
                </div>
              )}
              <div>
                {t("Tax (")}{viewingBill.taxRatePercent}%):{' '}
                <span className="font-mono">${viewingBill.taxAmount.toFixed(2)}</span>
              </div>
              {viewingBill.deliveryFee > 0 && (
                <div>
                  {t("Delivery Fee:")}{' '} <span className="font-mono">${viewingBill.deliveryFee.toFixed(2)}</span>
                </div>
              )}
              <div className="text-sm font-bold text-[#10211B] pt-1">
                {t("Total:")}{' '} <span className="font-mono text-[#0F7655]">${viewingBill.totalAmount.toFixed(2)}</span>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => downloadBillReceipt(viewingBill)}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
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
