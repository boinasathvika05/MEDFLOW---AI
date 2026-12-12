import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  MapPin,
  Pill,
  Plus,
  Search,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { LabOrderStatus } from '../../types/mediflow';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { PatientPharmacyPortal } from '../pharmacy/PatientPharmacyPortal';
import { PharmacyDashboardPortal } from '../pharmacy/PharmacyDashboardPortal';
import { t } from '../../i18n';

const LAB_STATUSES: LabOrderStatus[] = [
  'BOOKED',
  'SAMPLE_COLLECTED',
  'PROCESSING',
  'REPORT_READY',
];

export const LaboratoryModule: React.FC<{
  mode: 'admin' | 'patient';
  patientId?: string;
  onNavigateToLab?: (locationId: string) => void;
}> = ({ mode, patientId, onNavigateToLab }) => {
  const { state, bookLabTest, advanceLabOrderStatus } = useMediFlow();
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [selectedTestId, setSelectedTestId] = useState(state.labCatalog[0]?.id ?? '');
  const [selectedPatientId, setSelectedPatientId] = useState(
    patientId ?? state.patients[0]?.id ?? ''
  );
  const [reportDrafts, setReportDrafts] = useState<Record<string, string>>({});

  const visibleOrders = useMemo(
    () =>
      mode === 'patient' && patientId
        ? state.labOrders.filter((o) => o.patientId === patientId)
        : state.labOrders,
    [state.labOrders, mode, patientId]
  );

  const handleBookTest = (e: React.FormEvent) => {
    e.preventDefault();
    const targetPatient = mode === 'patient' && patientId ? patientId : selectedPatientId;
    if (!targetPatient || !selectedTestId) return;
    bookLabTest({
      patientId: targetPatient,
      testId: selectedTestId,
    });
    setBookModalOpen(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Diagnostic Tracking")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {mode === 'admin' ? 'Laboratory Management' : 'My Lab Reports & Tests'}
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {t("Track diagnostic test bookings, sample collection, processing status, and verified report releases.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onNavigateToLab && (
            <button
              type="button"
              onClick={() => onNavigateToLab('loc-lab')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#DCE5E0] bg-white text-xs font-semibold text-[#0F7655] hover:bg-[#F6F9F7]"
            >
              <MapPin className="w-3.5 h-3.5" />
              {t("Directions to Diagnostic Lab")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setBookModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            {t("Book Lab Test")}
          </button>
        </div>
      </div>

      {/* Orders List */}
      <div className="space-y-3">
        {visibleOrders.length === 0 ? (
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-sm text-[#546860]">
            {t("No laboratory orders recorded yet. Book a diagnostic test from the catalog to begin tracking.")}
          </div>
        ) : (
          visibleOrders.map((order) => {
            const pat = state.patients.find((p) => p.id === order.patientId);
            return (
              <div
                key={order.id}
                className="bg-white border border-[#DCE5E0] rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-lg bg-[#ECF5F1] text-[#0F7655] flex items-center justify-center shrink-0">
                      <FlaskConical className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-[#10211B]">
                        {order.testName}{' '}
                        <span className="font-mono text-xs font-semibold text-[#0F7655]">
                          · {order.orderCode}
                        </span>
                      </p>
                      <p className="text-xs text-[#546860] mt-0.5">
                        {mode === 'admin' ? `${pat?.name ?? 'Patient'} (${pat?.mrn}) · ` : ''}
                        {order.category} {t("· Demo fee: $")}{order.priceDemo}
                      </p>
                    </div>
                  </div>
                  <StatusLabel status={order.status} className="text-sm" />
                </div>

                {/* Progress Steps */}
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {LAB_STATUSES.map((st, idx) => {
                    const currentIdx = LAB_STATUSES.indexOf(order.status);
                    const done = idx <= currentIdx;
                    return (
                      <div key={st} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full ${
                            done ? 'bg-[#0F7655]' : 'bg-[#E5ECE8]'
                          }`}
                        />
                        <p
                          className={`text-[11px] font-medium ${
                            done ? 'text-[#0F7655]' : 'text-[#7A8F86]'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {order.reportSummary && (
                  <div className="p-3 rounded-lg bg-[#F0F7F4] border border-[#CFE5DA] text-xs text-[#0B5D43] flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">{t("Verified Lab Report Summary")}</p>
                      <p className="mt-0.5">{order.reportSummary}</p>
                    </div>
                  </div>
                )}

                {mode === 'admin' && order.status !== 'REPORT_READY' && (
                  <div className="pt-2 border-t border-[#E5ECE8] flex flex-wrap items-center gap-2">
                    {order.status === 'PROCESSING' && (
                      <input
                        type="text"
                        value={reportDrafts[order.id] ?? ''}
                        onChange={(e) =>
                          setReportDrafts((p) => ({ ...p, [order.id]: e.target.value }))
                        }
                        placeholder={t("Enter report summary before marking ready...")}
                        className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-[#DCE5E0] rounded-lg"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const nextIdx = LAB_STATUSES.indexOf(order.status) + 1;
                        const nextStatus = LAB_STATUSES[nextIdx];
                        if (!nextStatus) return;
                        advanceLabOrderStatus(
                          order.id,
                          nextStatus,
                          nextStatus === 'REPORT_READY'
                            ? reportDrafts[order.id]?.trim() ||
                                'All parameters verified by pathology desk. Reviewed copy synced to patient documents.'
                            : undefined
                        );
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
                    >
                      {t("Advance to")}{' '}
                      {LAB_STATUSES[LAB_STATUSES.indexOf(order.status) + 1]?.replace('_', ' ')}
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Diagnostic Catalog */}
      <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E5ECE8]">
          <h2 className="text-sm font-semibold text-[#10211B]">
            {t("Available Diagnostic Test Catalog (Demo Pricing)")}
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 divide-y md:divide-y-0 md:gap-px bg-[#E5ECE8]">
          {state.labCatalog.map((test) => (
            <div key={test.id} className="bg-white p-4 flex flex-col justify-between gap-2">
              <div>
                <p className="text-[11px] font-mono text-[#0F7655] font-semibold">
                  {test.code} · {test.category}
                </p>
                <p className="text-sm font-semibold text-[#10211B] mt-0.5">{test.name}</p>
                <p className="text-xs text-[#546860] mt-1">
                  {t("TAT: ~")}{test.turnaroundHours}h · {test.fastingRequired ? 'Fasting required' : 'No fasting'}
                </p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#EDF2EF]">
                <span className="text-sm font-bold text-[#10211B] tabular-nums">
                  ${test.priceDemo}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTestId(test.id);
                    setBookModalOpen(true);
                  }}
                  className="text-xs font-semibold text-[#0F7655] hover:underline"
                >
                  {t("Book Test")}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Modal open={bookModalOpen} onClose={() => setBookModalOpen(false)} title={t("Book Diagnostic Lab Test")} maxWidth="md">
        <form onSubmit={handleBookTest} className="space-y-4">
          {mode === 'admin' && (
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Patient")}</label>
              <select
                value={selectedPatientId}
                onChange={(e) => setSelectedPatientId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.patients.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name} ({pt.mrn})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              {t("Select Lab Test")}
            </label>
            <select
              value={selectedTestId}
              onChange={(e) => setSelectedTestId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
            >
              {state.labCatalog.map((ct) => (
                <option key={ct.id} value={ct.id}>
                  {ct.name} ({ct.code}) — ${ct.priceDemo} {t("demo")}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBookModalOpen(false)} className="px-4 py-2 text-sm text-[#546860]">
              {t("Cancel")}
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              {t("Confirm Lab Booking")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

// ==================================================
// SMART PHARMACY MODULE (Delegated to Smart Pharmacy Portals)
// ==================================================
export const PharmacyModule: React.FC<{
  mode: 'admin' | 'patient';
  patientId?: string;
  onNavigateToPharmacy?: (locationId: string) => void;
}> = ({ mode, patientId, onNavigateToPharmacy }) => {
  const { state } = useMediFlow();
  if (mode === 'patient') {
    const resolvedPatientId = patientId ?? state.patients[0]?.id ?? '';
    return (
      <PatientPharmacyPortal
        patientId={resolvedPatientId}
        onNavigateToPharmacy={onNavigateToPharmacy}
      />
    );
  }
  return <PharmacyDashboardPortal />;
};

