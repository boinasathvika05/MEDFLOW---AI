import React, { useMemo, useState } from 'react';
import { Ticket, UserPlus, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { QueueEntry } from '../../types/mediflow';
import {
  formatTimeShort,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../../utils/queueCalculations';
import { StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

export const WalkInsModule: React.FC = () => {
  const { state, addPatient, registerWalkIn } = useMediFlow();

  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [selectedPatientId, setSelectedPatientId] = useState(state.patients[12]?.id ?? state.patients[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAge, setNewAge] = useState(30);
  const [newGender, setNewGender] = useState<'Female' | 'Male' | 'Non-binary'>('Female');

  const [selectedDeptId, setSelectedDeptId] = useState('all');
  const [selectedDoctorId, setSelectedDoctorId] = useState(
    () => state.doctors.find((d) => d.active)?.id ?? ''
  );
  const [reason, setReason] = useState('Same-day outpatient consultation');
  const [priority, setPriority] = useState<'normal' | 'emergency'>('normal');
  const [error, setError] = useState('');
  const [issuedEntry, setIssuedEntry] = useState<QueueEntry | null>(null);

  const eligibleDoctors = useMemo(
    () =>
      state.doctors.filter(
        (d) => d.active && (selectedDeptId === 'all' || d.departmentId === selectedDeptId)
      ),
    [state.doctors, selectedDeptId]
  );

  const activeDocId = eligibleDoctors.some((d) => d.id === selectedDoctorId)
    ? selectedDoctorId
    : eligibleDoctors[0]?.id ?? '';

  const doctorSnap = activeDocId ? getDoctorQueueSnapshot(state, activeDocId) : null;

  const walkInList = useMemo(
    () =>
      state.queueEntries
        .filter((q) => q.type === 'walk-in')
        .sort((a, b) => new Date(b.checkedInAt).getTime() - new Date(a.checkedInAt).getTime()),
    [state.queueEntries]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!activeDocId) {
      setError('Please select an active doctor.');
      return;
    }

    let patientIdToUse = selectedPatientId;
    if (mode === 'new') {
      if (!newName.trim() || !newPhone.trim()) {
        setError('Enter the walk-in patient’s name and phone number.');
        return;
      }
      const created = addPatient({
        name: newName.trim(),
        phone: newPhone.trim(),
        email: `${newName.trim().toLowerCase().replace(/\s+/g, '.')}@demo-mail.org`,
        age: Number(newAge) || 30,
        gender: newGender,
        bloodGroup: 'O+',
        dateOfBirth: '1995-01-01',
        address: 'Walk-in Reception Desk Registration',
        emergencyContact: 'Provided at reception',
      });
      if (!created.ok || !created.data) {
        setError(created.message);
        return;
      }
      patientIdToUse = created.data.id;
    }

    const res = registerWalkIn({
      patientId: patientIdToUse,
      doctorId: activeDocId,
      reason,
      priority,
    });

    if (!res.ok) {
      setError(res.message);
      return;
    }

    setIssuedEntry(res.data?.queueEntry ?? null);
    setNewName('');
    setNewPhone('');
    setPriority('normal');
    setReason('Same-day outpatient consultation');
  };

  const issuedPosition = issuedEntry ? getPatientQueuePosition(state, issuedEntry.id) : null;
  const issuedPatient = issuedEntry
    ? state.patients.find((p) => p.id === issuedEntry.patientId)
    : null;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-[#546860]">
          {t("Receptionist Front Desk · Immediate Queue Token Issuance")}
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
          {t("Walk-in Registration Desk")}
        </h1>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Walk-in Registration Form */}
        <section className="xl:col-span-6 bg-white border border-[#E2EAE6] rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#E8EFEA]">
            <div>
              <h2 className="text-base font-semibold text-[#10211B]">{t("Register Walk-in Patient")}</h2>
              <p className="text-xs text-[#546860] mt-0.5">
                {t("Assign directly to any active clinician’s live queue")}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#F1F6F3] rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setMode('existing')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'existing' ? 'bg-white text-[#10211B] shadow-xs' : 'text-[#546860]'
                }`}
              >
                {t("Existing Patient")}
              </button>
              <button
                type="button"
                onClick={() => setMode('new')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'new' ? 'bg-white text-[#10211B] shadow-xs' : 'text-[#546860]'
                }`}
              >
                {t("New Patient")}
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4 mt-5">
            {error && (
              <div className="p-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {error}
              </div>
            )}

            {mode === 'existing' ? (
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Select Patient *")}
                </label>
                <select
                  value={selectedPatientId}
                  onChange={(e) => setSelectedPatientId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-[#D4DFD9] rounded-lg bg-white focus:outline-none focus:border-[#0F7655]"
                >
                  {state.patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.mrn} · {p.phone}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg">
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                    {t("Patient Full Name *")}
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={t("Jordan Ellis")}
                    className="w-full px-3 py-2 text-sm bg-white border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Phone *")}</label>
                  <input
                    type="text"
                    required
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="(503) 555-3910"
                    className="w-full px-3 py-2 text-sm bg-white border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Age")}</label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={newAge}
                    onChange={(e) => setNewAge(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-[#D4DFD9] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Gender")}</label>
                  <select
                    value={newGender}
                    onChange={(e) =>
                      setNewGender(e.target.value as 'Female' | 'Male' | 'Non-binary')
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-[#D4DFD9] rounded-lg"
                  >
                    <option value="Female">{t("Female")}</option>
                    <option value="Male">{t("Male")}</option>
                    <option value="Non-binary">{t("Non-binary")}</option>
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Filter Department")}
                </label>
                <select
                  value={selectedDeptId}
                  onChange={(e) => setSelectedDeptId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-[#D4DFD9] rounded-lg bg-white"
                >
                  <option value="all">{t("All Departments")}</option>
                  {state.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                  {t("Assign Doctor Queue *")}
                </label>
                <select
                  value={activeDocId}
                  onChange={(e) => setSelectedDoctorId(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-[#D4DFD9] rounded-lg bg-white"
                >
                  {eligibleDoctors.map((d) => {
                    const dept = state.departments.find((dp) => dp.id === d.departmentId);
                    return (
                      <option key={d.id} value={d.id}>
                        {d.name} ({dept?.name})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {doctorSnap && (
              <div className="grid grid-cols-3 gap-3 p-3.5 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg text-xs">
                <div>
                  <div className="text-[#647870]">{t("Next Token")}</div>
                  <div className="font-mono text-base font-bold text-[#0F7655] tabular-nums mt-0.5">
                    #{String(doctorSnap.meta.nextTokenSequence).padStart(3, '0')}
                  </div>
                </div>
                <div>
                  <div className="text-[#647870]">{t("Patients Ahead")}</div>
                  <div className="font-mono text-base font-bold text-[#10211B] tabular-nums mt-0.5">
                    {doctorSnap.activeCount}
                  </div>
                </div>
                <div>
                  <div className="text-[#647870]">{t("Est. Wait")}</div>
                  <div className="font-mono text-base font-bold text-[#10211B] tabular-nums mt-0.5">
                    {doctorSnap.estimatedNewWaitMinutes} {t("min")}
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Visit Reason")}
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>

            {state.queuePolicy.allowEmergencyOverride && (
              <label className="flex items-center gap-2 p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs font-medium text-[#92400E] cursor-pointer">
                <input
                  type="checkbox"
                  checked={priority === 'emergency'}
                  onChange={(e) => setPriority(e.target.checked ? 'emergency' : 'normal')}
                  className="accent-[#B45309]"
                />
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {t("Mark as Urgent / Emergency Priority Override (places ahead of standard waiting tokens)")}
              </label>
            )}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors"
            >
              {mode === 'new' ? <UserPlus className="w-4 h-4" /> : <Ticket className="w-4 h-4" />}
              {t("Generate Queue Token & Check In")}
            </button>
          </form>
        </section>

        {/* Right: Issued Token Slip + Today's Walk-in Registry */}
        <div className="xl:col-span-6 space-y-6">
          {issuedEntry && issuedPosition && (
            <section className="bg-[#0F7655] text-white rounded-xl p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C8EFE0]">
                    <CheckCircle2 className="w-4 h-4" />
                    {t("Token Issued & Synced Live")}
                  </div>
                  <h2 className="text-xl font-bold mt-1">
                    {issuedPatient?.name ?? 'Walk-in Patient'}
                  </h2>
                  <p className="text-sm text-[#D6F5E8] mt-0.5">
                    {issuedPosition.doctor.name} · {issuedPosition.department?.name} ·{' '}
                    {issuedPosition.doctor.roomNumber}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-xs text-[#C8EFE0]">{t("Token")}</div>
                  <div className="text-4xl font-mono font-bold tabular-nums leading-none mt-1">
                    {issuedEntry.tokenNumber}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 mt-5 pt-4 border-t border-white/15 text-xs">
                <div>
                  <span className="text-[#C8EFE0] block">{t("Now Serving")}</span>
                  <span className="font-mono text-base font-semibold tabular-nums">
                    {issuedPosition.nowServingToken ?? 'Preparing'}
                  </span>
                </div>
                <div>
                  <span className="text-[#C8EFE0] block">{t("Patients Ahead")}</span>
                  <span className="font-mono text-base font-semibold tabular-nums">
                    {issuedPosition.patientsAhead}
                  </span>
                </div>
                <div>
                  <span className="text-[#C8EFE0] block">{t("Estimated Wait")}</span>
                  <span className="font-mono text-base font-semibold tabular-nums">
                    {issuedPosition.estimatedWaitMinutes} {t("min")}
                  </span>
                </div>
              </div>

            </section>
          )}

          <section className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E8EFEA] flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#10211B]">
                  {t("Today’s Walk-in Log")}
                </h2>
                <p className="text-xs text-[#546860] mt-0.5">
                  {walkInList.length} {t("walk-in token(s) issued today")}
                </p>
              </div>
            </div>
            <div className="divide-y divide-[#ECF2EE] max-h-[420px] overflow-y-auto">
              {walkInList.map((entry) => {
                const pat = state.patients.find((p) => p.id === entry.patientId);
                const doc = state.doctors.find((d) => d.id === entry.doctorId);
                const pos = getPatientQueuePosition(state, entry.id);

                return (
                  <div
                    key={entry.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span className="font-mono text-sm font-bold tabular-nums text-[#0F7655] w-10 shrink-0">
                        #{entry.tokenNumber}
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[#10211B] truncate">
                          {pat?.name ?? 'Patient'}
                        </div>
                        <div className="text-xs text-[#546860] truncate">
                          {doc?.name} {t("· Checked in")}{' '} {formatTimeShort(entry.checkedInAt)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <StatusLabel status={entry.status} />
                      {entry.status === 'waiting' && pos && (
                        <div className="text-xs font-mono text-[#647870] tabular-nums">
                          {pos.patientsAhead} {t("ahead · ~")}{pos.estimatedWaitMinutes}m
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
