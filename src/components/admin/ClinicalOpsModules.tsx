import React, { useMemo, useState } from 'react';
import {
  Activity,
  BedDouble,
  CheckSquare,
  ClipboardCheck,
  FileCheck2,
  Plus,
  Send,
  ShieldAlert,
  Stethoscope,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  AdmissionRecord,
  BedStatus,
  BedType,
  SurgeryPrepStatus,
} from '../../types/mediflow';
import { Modal, StatusLabel } from '../shared/UIPrimitives';

const BED_TYPES: BedType[] = ['General', 'Semi-Private', 'Private', 'ICU', 'Maternity', 'Recovery'];
const BED_STATUSES: BedStatus[] = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING', 'MAINTENANCE'];

export const BedManagementModule: React.FC = () => {
  const { state, activeHospital, activeBranch, addBed, updateBedStatus } = useMediFlow();
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [addOpen, setAddOpen] = useState(false);

  const [form, setForm] = useState({
    code: '',
    roomNumber: '',
    floor: 'Floor 3',
    wing: 'Inpatient Wing A',
    departmentId: state.departments[0]?.id ?? '',
    type: 'General' as BedType,
    dailyRateDemo: 280,
  });

  const filteredBeds = useMemo(
    () =>
      state.beds.filter((b) => {
        if (typeFilter !== 'ALL' && b.type !== typeFilter) return false;
        if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
        return true;
      }),
    [state.beds, typeFilter, statusFilter]
  );

  const counts = useMemo(
    () => ({
      total: state.beds.length,
      available: state.beds.filter((b) => b.status === 'AVAILABLE').length,
      occupied: state.beds.filter((b) => b.status === 'OCCUPIED').length,
      reserved: state.beds.filter((b) => b.status === 'RESERVED').length,
      cleaningOrMaint: state.beds.filter(
        (b) => b.status === 'CLEANING' || b.status === 'MAINTENANCE'
      ).length,
    }),
    [state.beds]
  );

  const handleAddBed = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.code.trim() || !form.roomNumber.trim()) return;
    addBed({
      code: form.code.trim().toUpperCase(),
      roomNumber: form.roomNumber.trim(),
      floor: form.floor,
      wing: form.wing,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      departmentId: form.departmentId,
      type: form.type,
      status: 'AVAILABLE',
      dailyRateDemo: Number(form.dailyRateDemo) || 280,
    });
    setAddOpen(false);
    setForm((p) => ({ ...p, code: '', roomNumber: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Inpatient Capacity Control
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Bed &amp; Room Management
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            Real-time room inventory across General, Semi-Private, Private, ICU, Maternity, and Post-Op Recovery beds.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
        >
          <Plus className="w-4 h-4" />
          Add Bed / Room
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <p className="text-xs text-[#546860]">Total Managed Beds</p>
          <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1">{counts.total}</p>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <p className="text-xs text-[#546860]">Available Now</p>
          <p className="text-2xl font-bold text-[#0F7655] tabular-nums mt-1">{counts.available}</p>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <p className="text-xs text-[#546860]">Occupied</p>
          <p className="text-2xl font-bold text-[#B91C1C] tabular-nums mt-1">{counts.occupied}</p>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <p className="text-xs text-[#546860]">Reserved</p>
          <p className="text-2xl font-bold text-[#B45309] tabular-nums mt-1">{counts.reserved}</p>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <p className="text-xs text-[#546860]">Cleaning / Maint.</p>
          <p className="text-2xl font-bold text-[#4C6058] tabular-nums mt-1">
            {counts.cleaningOrMaint}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setTypeFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              typeFilter === 'ALL' ? 'bg-[#0F7655] text-white' : 'bg-[#F6F9F7] text-[#546860]'
            }`}
          >
            All Categories
          </button>
          {BED_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                typeFilter === t ? 'bg-[#0F7655] text-white' : 'bg-[#F6F9F7] text-[#546860]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-xs font-semibold border border-[#DCE5E0] rounded-lg bg-white text-[#10211B]"
        >
          <option value="ALL">All Statuses</option>
          {BED_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* Bed Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredBeds.map((bed) => {
          const dept = state.departments.find((d) => d.id === bed.departmentId);
          const patient = bed.patientId
            ? state.patients.find((p) => p.id === bed.patientId)
            : null;
          return (
            <div key={bed.id} className="bg-white border border-[#DCE5E0] rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#ECF5F1] text-[#0F7655] flex items-center justify-center shrink-0">
                    <BedDouble className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-[#10211B] font-mono">
                      {bed.code} · {bed.roomNumber}
                    </p>
                    <p className="text-xs text-[#546860]">
                      {bed.type} · {bed.floor} ({bed.wing})
                    </p>
                  </div>
                </div>
                <StatusLabel status={bed.status} />
              </div>

              <div className="text-xs text-[#546860] flex items-center justify-between pt-2 border-t border-[#EDF2EF]">
                <span>{dept?.name ?? 'Inpatient Unit'}</span>
                <span className="font-mono tabular-nums">${bed.dailyRateDemo}/day (demo)</span>
              </div>

              {patient && (
                <div className="p-2.5 rounded-lg bg-[#F6F9F7] border border-[#E5ECE8] text-xs">
                  <span className="text-[#546860]">Assigned Patient: </span>
                  <strong className="text-[#10211B]">{patient.name}</strong> ({patient.mrn})
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#546860]">Update Status:</span>
                <select
                  value={bed.status}
                  onChange={(e) => updateBedStatus(bed.id, e.target.value as BedStatus)}
                  className="px-2.5 py-1 text-xs font-semibold border border-[#DCE5E0] rounded-lg bg-white text-[#10211B]"
                >
                  {BED_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add Bed / Room Unit" maxWidth="md">
        <form onSubmit={handleAddBed} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Bed Code</label>
              <input
                type="text"
                required
                placeholder="e.g. PRV-312"
                value={form.code}
                onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-mono border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Room Number</label>
              <input
                type="text"
                required
                placeholder="e.g. Room 312"
                value={form.roomNumber}
                onChange={(e) => setForm((p) => ({ ...p, roomNumber: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Category</label>
              <select
                value={form.type}
                onChange={(e) => setForm((p) => ({ ...p, type: e.target.value as BedType }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {BED_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Floor</label>
              <select
                value={form.floor}
                onChange={(e) => setForm((p) => ({ ...p, floor: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {['Floor 2', 'Floor 3', 'Floor 4'].map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Department</label>
              <select
                value={form.departmentId}
                onChange={(e) => setForm((p) => ({ ...p, departmentId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Demo Daily Rate ($)
              </label>
              <input
                type="number"
                value={form.dailyRateDemo}
                onChange={(e) =>
                  setForm((p) => ({ ...p, dailyRateDemo: Number(e.target.value) }))
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAddOpen(false)} className="px-4 py-2 text-sm text-[#546860]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              Add Bed
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const AdmissionDischargeModule: React.FC = () => {
  const {
    state,
    createAdmissionRequest,
    assignBedAndAdmit,
    updateAdmissionChecklist,
    updateAdmissionDeposit,
    advanceAdmissionStatus,
  } = useMediFlow();

  const [createOpen, setCreateOpen] = useState(false);
  const [dischargeModal, setDischargeModal] = useState<AdmissionRecord | null>(null);
  const [dischargeSummary, setDischargeSummary] = useState(
    'Patient clinically stable for discharge. Prescribed home medications reviewed; follow-up scheduled in OPD.'
  );
  const [followUpDate, setFollowUpDate] = useState(
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
  );
  const [selectedBeds, setSelectedBeds] = useState<Record<string, string>>({});

  const [form, setForm] = useState({
    patientId: state.patients[0]?.id ?? '',
    departmentId: state.departments[0]?.id ?? '',
    attendingDoctorId: state.doctors[0]?.id ?? '',
    reason: '',
    expectedDischargeDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
    estimatedDepositDemo: 1200,
  });

  const availableBeds = state.beds.filter((b) => b.status === 'AVAILABLE');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.patientId || !form.reason.trim()) return;
    createAdmissionRequest({
      ...form,
      reason: form.reason.trim(),
      estimatedDepositDemo: Number(form.estimatedDepositDemo) || 1000,
    });
    setCreateOpen(false);
    setForm((p) => ({ ...p, reason: '' }));
  };

  const handleFinalizeDischarge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dischargeModal) return;
    advanceAdmissionStatus(
      dischargeModal.id,
      'DISCHARGED',
      dischargeSummary.trim(),
      followUpDate
    );
    setDischargeModal(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Inpatient Lifecycle
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Admission &amp; Discharge Management
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            Coordinate admission requests, bed allocation, document &amp; deposit checklists, discharge initiation, and discharge summary publishing.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
        >
          <Plus className="w-4 h-4" />
          New Admission Request
        </button>
      </div>

      <div className="space-y-4">
        {state.admissions.map((adm) => {
          const patient = state.patients.find((p) => p.id === adm.patientId);
          const doctor = state.doctors.find((d) => d.id === adm.attendingDoctorId);
          const dept = state.departments.find((d) => d.id === adm.departmentId);
          const chosenBed = selectedBeds[adm.id] ?? availableBeds[0]?.id ?? '';

          return (
            <div key={adm.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs font-bold text-[#0F7655]">
                      {adm.admissionCode}
                    </span>
                    <span className="text-[#CBD7D1]">·</span>
                    <h3 className="text-base font-bold text-[#10211B]">{patient?.name}</h3>
                    <span className="text-xs font-mono text-[#546860]">({patient?.mrn})</span>
                  </div>
                  <p className="text-xs text-[#546860] mt-1">
                    {dept?.name} · Attending: {doctor?.name} · Reason: {adm.reason}
                  </p>
                </div>

                <div className="text-right">
                  <StatusLabel status={adm.status} className="text-sm" />
                  <p className="text-xs text-[#546860] mt-0.5">
                    {adm.roomNumber
                      ? `${adm.roomNumber} (${adm.floor})`
                      : 'Bed not assigned yet'}{' '}
                    · Expected Discharge: {adm.expectedDischargeDate}
                  </p>
                </div>
              </div>

              {/* Verification Checklist & Deposit */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-8 flex flex-wrap gap-3">
                  {(
                    [
                      ['idVerified', 'ID Verified'],
                      ['consentSigned', 'Consent Signed'],
                      ['insuranceChecked', 'Insurance Verified'],
                      ['billingCleared', 'Billing Cleared'],
                      ['dischargeSummaryReady', 'Discharge Summary Ready'],
                    ] as Array<[keyof AdmissionRecord['checklist'], string]>
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="inline-flex items-center gap-1.5 text-xs text-[#10211B] bg-[#F6F9F7] border border-[#E5ECE8] px-2.5 py-1.5 rounded-lg cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={adm.checklist[key]}
                        onChange={(e) =>
                          updateAdmissionChecklist(adm.id, key, e.target.checked)
                        }
                        className="accent-[#0F7655]"
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div className="lg:col-span-4 flex items-center justify-end gap-2 text-xs">
                  <span className="text-[#546860]">Deposit (${adm.estimatedDepositDemo} demo):</span>
                  <select
                    value={adm.depositStatus}
                    onChange={(e) =>
                      updateAdmissionDeposit(
                        adm.id,
                        e.target.value as AdmissionRecord['depositStatus']
                      )
                    }
                    className="px-2.5 py-1.5 border border-[#DCE5E0] rounded-lg bg-white font-semibold text-[#10211B]"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="PAID">PAID</option>
                    <option value="INSURANCE_APPROVED">INSURANCE APPROVED</option>
                  </select>
                </div>
              </div>

              {/* Action Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E5ECE8]">
                {adm.status === 'REQUESTED' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={chosenBed}
                      onChange={(e) =>
                        setSelectedBeds((prev) => ({ ...prev, [adm.id]: e.target.value }))
                      }
                      className="px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg bg-white"
                    >
                      {availableBeds.length === 0 ? (
                        <option value="">No available beds</option>
                      ) : (
                        availableBeds.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code} — {b.roomNumber} ({b.type}, {b.floor})
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      disabled={!chosenBed}
                      onClick={() => assignBedAndAdmit(adm.id, chosenBed)}
                      className="px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-50 text-white text-xs font-semibold"
                    >
                      Assign Bed &amp; Admit Patient
                    </button>
                  </div>
                ) : adm.status === 'ADMITTED' ? (
                  <button
                    type="button"
                    onClick={() => advanceAdmissionStatus(adm.id, 'DISCHARGE_IN_PROGRESS')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[#0F7655] text-[#0F7655] hover:bg-[#F0F7F4] text-xs font-semibold"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    Initiate Discharge Workflow
                  </button>
                ) : adm.status === 'DISCHARGE_IN_PROGRESS' ? (
                  <button
                    type="button"
                    onClick={() => setDischargeModal(adm)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Finalize Discharge &amp; Publish Summary
                  </button>
                ) : (
                  <p className="text-xs text-[#0F7655] font-medium">
                    Discharged · Follow-up: {adm.followUpDate ?? 'Scheduled'} · Summary published to Patient Documents.
                  </p>
                )}

                {adm.dischargeSummaryText && (
                  <p className="text-xs text-[#546860] max-w-xl truncate">
                    Summary: {adm.dischargeSummaryText}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create Admission Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Admission Request">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Patient</label>
              <select
                value={form.patientId}
                onChange={(e) => setForm((p) => ({ ...p, patientId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.patients.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name} ({pt.mrn})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Department</label>
              <select
                value={form.departmentId}
                onChange={(e) => setForm((p) => ({ ...p, departmentId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Attending Doctor
              </label>
              <select
                value={form.attendingDoctorId}
                onChange={(e) => setForm((p) => ({ ...p, attendingDoctorId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Expected Discharge Date
              </label>
              <input
                type="date"
                value={form.expectedDischargeDate}
                onChange={(e) =>
                  setForm((p) => ({ ...p, expectedDischargeDate: e.target.value }))
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Admission Reason / Care Plan
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Post-operative observation & telemetry monitoring"
                value={form.reason}
                onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 text-sm text-[#546860]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              Submit Admission Request
            </button>
          </div>
        </form>
      </Modal>

      {/* Finalize Discharge Modal */}
      <Modal
        open={Boolean(dischargeModal)}
        onClose={() => setDischargeModal(null)}
        title="Finalize Discharge & Publish Summary"
        subtitle={`Releases bed to CLEANING status and adds Discharge Summary to patient records.`}
        maxWidth="md"
      >
        <form onSubmit={handleFinalizeDischarge} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              Discharge Summary Notes
            </label>
            <textarea
              rows={4}
              required
              value={dischargeSummary}
              onChange={(e) => setDischargeSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              Recommended Follow-Up Date
            </label>
            <input
              type="date"
              required
              value={followUpDate}
              onChange={(e) => setFollowUpDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDischargeModal(null)} className="px-4 py-2 text-sm text-[#546860]">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              Confirm Discharge
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

const SURGERY_STATUSES: SurgeryPrepStatus[] = [
  'SCHEDULED',
  'PRE_OP_PREP',
  'IN_THEATRE',
  'RECOVERY',
  'COMPLETED',
  'POSTPONED',
];

export const SurgeryManagementModule: React.FC = () => {
  const {
    state,
    activeHospital,
    activeBranch,
    scheduleSurgery,
    updateSurgeryStatus,
    toggleSurgeryChecklist,
    sendSurgeryFamilyUpdate,
  } = useMediFlow();

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [familyMsgDraft, setFamilyMsgDraft] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    procedureName: '',
    theatreRoom: 'OT-3 (Surgical Pavilion)',
    departmentId: state.departments[0]?.id ?? '',
    leadSurgeonId: state.doctors[0]?.id ?? '',
    patientId: state.patients[0]?.id ?? '',
    scheduledDate: new Date().toISOString().slice(0, 10),
    startTime: '14:00',
    durationMinutes: 90,
    recoveryRoom: 'PACU Bay 2',
  });

  const handleSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.procedureName.trim()) return;
    scheduleSurgery({
      procedureName: form.procedureName.trim(),
      theatreRoom: form.theatreRoom,
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      departmentId: form.departmentId,
      leadSurgeonId: form.leadSurgeonId,
      patientId: form.patientId,
      scheduledDate: form.scheduledDate,
      startTime: form.startTime,
      durationMinutes: Number(form.durationMinutes) || 60,
      prepStatus: 'SCHEDULED',
      assignedStaff: ['Dr. Anesthesiologist (On Call)', 'Lead OT Scrub Nurse'],
      preOpChecklist: {
        consentVerified: true,
        fastingConfirmed: false,
        labsCleared: false,
        anesthesiaConsult: false,
      },
      recoveryRoom: form.recoveryRoom,
      familyStatusMessage: 'Surgery scheduled. Pre-operative check-in pending.',
    });
    setScheduleOpen(false);
    setForm((p) => ({ ...p, procedureName: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Staff-Only Surgical Operations
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Surgery Coordination &amp; Operating Theatres
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            Restricted operational schedule for theatres, pre-op verification checklists, post-op recovery coordination, and approved family status broadcasts.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setScheduleOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
        >
          <Plus className="w-4 h-4" />
          Schedule Surgery
        </button>
      </div>

      <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-center gap-2.5">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        <span>
          <strong>Role Isolation Active:</strong> Operating theatre schedules, internal staff assignments, and restricted surgical bay maps are accessible only to authorized hospital staff and never exposed in the Patient Portal.
        </span>
      </div>

      <div className="space-y-4">
        {state.surgeries.map((surg) => {
          const patient = state.patients.find((p) => p.id === surg.patientId);
          const surgeon = state.doctors.find((d) => d.id === surg.leadSurgeonId);
          const dept = state.departments.find((d) => d.id === surg.departmentId);

          return (
            <div key={surg.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#0F7655]">
                      {surg.caseCode}
                    </span>
                    <span className="text-[#CBD7D1]">·</span>
                    <h3 className="text-base font-bold text-[#10211B]">{surg.procedureName}</h3>
                  </div>
                  <p className="text-xs text-[#546860] mt-1">
                    {surg.theatreRoom} · {surg.scheduledDate} at {surg.startTime} (~{surg.durationMinutes} min) · Lead: {surgeon?.name} ({dept?.name})
                  </p>
                  <p className="text-xs text-[#10211B] mt-1">
                    Patient: <strong>{patient?.name}</strong> ({patient?.mrn}) · Recovery:{' '}
                    {surg.recoveryRoom ?? 'TBD'}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <StatusLabel status={surg.prepStatus} className="text-sm" />
                  <select
                    value={surg.prepStatus}
                    onChange={(e) =>
                      updateSurgeryStatus(surg.id, e.target.value as SurgeryPrepStatus)
                    }
                    className="px-2.5 py-1.5 text-xs font-semibold border border-[#DCE5E0] rounded-lg bg-white text-[#10211B]"
                  >
                    {SURGERY_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Pre-op Checklist */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#546860] flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5 text-[#0F7655]" />
                  Pre-Operative Readiness Checklist
                </p>
                <div className="flex flex-wrap gap-2.5">
                  {(
                    [
                      ['consentVerified', 'Surgical Consent Verified'],
                      ['fastingConfirmed', 'NPO Fasting Confirmed'],
                      ['labsCleared', 'Pre-Op Labs Cleared'],
                      ['anesthesiaConsult', 'Anesthesia Evaluation Complete'],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="inline-flex items-center gap-1.5 text-xs bg-[#F6F9F7] border border-[#E5ECE8] px-3 py-1.5 rounded-lg cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={surg.preOpChecklist[key]}
                        onChange={() => toggleSurgeryChecklist(surg.id, key)}
                        className="accent-[#0F7655]"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>

              {/* Approved Family Status Update */}
              <div className="pt-3 border-t border-[#E5ECE8] flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="flex-1">
                  <p className="text-[11px] font-semibold text-[#546860] mb-1">
                    Approved Family Lounge Update (Current: &ldquo;{surg.familyStatusMessage}&rdquo;)
                  </p>
                  <input
                    type="text"
                    value={familyMsgDraft[surg.id] ?? ''}
                    onChange={(e) =>
                      setFamilyMsgDraft((prev) => ({ ...prev, [surg.id]: e.target.value }))
                    }
                    placeholder="e.g. Procedure progressing smoothly; moved to post-op recovery."
                    className="w-full px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const msg = familyMsgDraft[surg.id]?.trim();
                    if (!msg) return;
                    sendSurgeryFamilyUpdate(surg.id, msg);
                    setFamilyMsgDraft((prev) => ({ ...prev, [surg.id]: '' }));
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold sm:mt-4 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send Family Update
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={scheduleOpen} onClose={() => setScheduleOpen(false)} title="Schedule Operating Theatre Case">
        <form onSubmit={handleSchedule} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Procedure Name
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Laparoscopic Cholecystectomy"
                value={form.procedureName}
                onChange={(e) => setForm((p) => ({ ...p, procedureName: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Patient</label>
              <select
                value={form.patientId}
                onChange={(e) => setForm((p) => ({ ...p, patientId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.patients.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name} ({pt.mrn})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Lead Surgeon</label>
              <select
                value={form.leadSurgeonId}
                onChange={(e) => setForm((p) => ({ ...p, leadSurgeonId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Operating Theatre
              </label>
              <select
                value={form.theatreRoom}
                onChange={(e) => setForm((p) => ({ ...p, theatreRoom: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="OT-1 (Surgical Pavilion)">OT-1 (Surgical Pavilion)</option>
                <option value="OT-2 (Orthopedic Suite)">OT-2 (Orthopedic Suite)</option>
                <option value="OT-3 (Surgical Pavilion)">OT-3 (Surgical Pavilion)</option>
                <option value="OT-4 (Cardiac & Vascular)">OT-4 (Cardiac &amp; Vascular)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Date &amp; Start Time
              </label>
              <div className="flex gap-2">
                <input
                  type="date"
                  value={form.scheduledDate}
                  onChange={(e) => setForm((p) => ({ ...p, scheduledDate: e.target.value }))}
                  className="flex-1 px-2.5 py-2 text-xs border border-[#DCE5E0] rounded-lg"
                />
                <input
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                  className="w-24 px-2 py-2 text-xs border border-[#DCE5E0] rounded-lg"
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setScheduleOpen(false)} className="px-4 py-2 text-sm text-[#546860]">
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold"
            >
              <Stethoscope className="w-4 h-4" />
              Schedule Case
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

// Re-export Activity icon reference check
export const _ClinicalOpsMarker = Activity;
