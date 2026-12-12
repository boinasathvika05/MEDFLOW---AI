import React, { useMemo, useState } from 'react';
import { Plus, Search, Eye, Pencil, Ticket, Upload } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { MedicalDocumentCategory, Patient } from '../../types/mediflow';
import {
  ALL_MEDICAL_DOCUMENT_CATEGORIES,
  buildSafeDemoPdfDataUrl,
  validateMedicalUploadFile,
} from '../../services/cryptoUtils';
import { EmptyState, Modal, StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

interface PatientFormState {
  name: string;
  email: string;
  phone: string;
  age: number;
  gender: Patient['gender'];
  bloodGroup: string;
  dateOfBirth: string;
  address: string;
  emergencyContact: string;
  notes: string;
}

const emptyPatientForm = (): PatientFormState => ({
  name: '',
  email: '',
  phone: '',
  age: 32,
  gender: 'Female',
  bloodGroup: 'O+',
  dateOfBirth: '1994-05-12',
  address: '',
  emergencyContact: '',
  notes: '',
});

export const PatientsModule: React.FC = () => {
  const { state, addPatient, updatePatient, registerWalkIn, uploadMedicalDocument } = useMediFlow();
  const [search, setSearch] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Patient | null>(null);
  const [form, setForm] = useState<PatientFormState>(emptyPatientForm);

  const [viewing, setViewing] = useState<Patient | null>(null);
  const [adminDocCategory, setAdminDocCategory] = useState<MedicalDocumentCategory>('Laboratory Reports');
  const [adminDocTitle, setAdminDocTitle] = useState('');
  const [adminDocDate, setAdminDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [adminDocRole, setAdminDocRole] = useState<'admin' | 'receptionist'>('admin');
  const [adminDocFile, setAdminDocFile] = useState<{
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    previewDataUrl: string;
  } | null>(null);
  const [docUploadError, setDocUploadError] = useState('');

  const [walkInPatient, setWalkInPatient] = useState<Patient | null>(null);
  const [walkInDoctorId, setWalkInDoctorId] = useState(
    () => state.doctors.find((d) => d.active)?.id ?? ''
  );
  const [walkInReason, setWalkInReason] = useState('Walk-in outpatient consultation');

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return state.patients;
    return state.patients.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.mrn.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q)
    );
  }, [state.patients, search]);

  const openAdd = () => {
    setEditing(null);
    setForm(emptyPatientForm());
    setFormOpen(true);
  };

  const openEdit = (p: Patient) => {
    setEditing(p);
    setForm({
      name: p.name,
      email: p.email,
      phone: p.phone,
      age: p.age,
      gender: p.gender,
      bloodGroup: p.bloodGroup,
      dateOfBirth: p.dateOfBirth,
      address: p.address,
      emergencyContact: p.emergencyContact,
      notes: p.notes ?? '',
    });
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (editing) {
      updatePatient(editing.id, { ...form, age: Number(form.age) });
    } else {
      addPatient({ ...form, age: Number(form.age) });
    }
    setFormOpen(false);
  };

  const handleQuickWalkIn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInPatient || !walkInDoctorId) return;
    const res = registerWalkIn({
      patientId: walkInPatient.id,
      doctorId: walkInDoctorId,
      reason: walkInReason,
    });
    if (res.ok) {
      setWalkInPatient(null);
      setWalkInReason('Walk-in outpatient consultation');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#546860]">
            {t("Fictional Patient Registry ·")}{' '} {state.patients.length} {t("profiles")}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
            {t("Patient Management")}
          </h1>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {t("Add Patient")}
        </button>
      </div>

      <div className="bg-white border border-[#E2EAE6] rounded-xl p-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("Search by patient name, MRN, phone, or email...")}
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title={t("No patients found")}
          description={t("No fictional patient records match your search query.")}
          actionLabel="Add Patient"
          onAction={openAdd}
        />
      ) : (
        <div className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EFEA] text-xs font-semibold text-[#546860] bg-[#FAFDFB]">
                  <th className="py-3 px-4">{t("Patient")}</th>
                  <th className="py-3 px-4">{t("MRN / Demographics")}</th>
                  <th className="py-3 px-4">{t("Contact")}</th>
                  <th className="py-3 px-4">{t("Active Queue")}</th>
                  <th className="py-3 px-4 text-right">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECF2EE] text-sm">
                {filtered.map((p) => {
                  const activeToken = state.queueEntries.find(
                    (q) =>
                      q.patientId === p.id &&
                      (q.status === 'waiting' || q.status === 'in-consultation')
                  );
                  const activeDoc = activeToken
                    ? state.doctors.find((d) => d.id === activeToken.doctorId)
                    : null;

                  return (
                    <tr key={p.id} className="hover:bg-[#FAFDFB] transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#10211B] whitespace-nowrap">
                          {p.name}
                        </div>
                        <div className="text-xs text-[#647870] truncate max-w-[220px]">
                          {p.address}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-[#10211B] tabular-nums">
                          {p.mrn}
                        </div>
                        <div className="text-xs text-[#647870] tabular-nums">
                          {p.age} {t("yrs ·")}{' '} {p.gender} · {p.bloodGroup}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs text-[#10211B]">{p.phone}</div>
                        <div className="text-xs text-[#647870]">{p.email}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {activeToken ? (
                          <div>
                            <span className="font-mono text-xs font-semibold text-[#0F7655]">
                              {t("Token #")}{activeToken.tokenNumber}
                            </span>
                            <div className="text-xs text-[#647870]">
                              {activeDoc?.name} · <StatusLabel status={activeToken.status} />
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-[#7A8E86]">{t("Not queued")}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewing(p)}
                            title={t("View profile")}
                            aria-label={`View ${p.name}`}
                            className="p-2 rounded-lg text-[#546860] hover:text-[#10211B] hover:bg-[#ECF3EF]"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            title={t("Edit patient")}
                            aria-label={`Edit ${p.name}`}
                            className="p-2 rounded-lg text-[#546860] hover:text-[#0F7655] hover:bg-[#ECF3EF]"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setWalkInPatient(p);
                              setWalkInDoctorId(state.doctors.find((d) => d.active)?.id ?? '');
                            }}
                            title={t("Register walk-in")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg ml-1"
                          >
                            <Ticket className="w-3.5 h-3.5" />
                            {t("Walk-in")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Patient Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add Fictional Patient'}
        maxWidth="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Full Name *")}</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Phone *")}</label>
              <input
                type="text"
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="(503) 555-1099"
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Email")}</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder={t("patient@demo-mail.org")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Age")}</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={form.age}
                  onChange={(e) => setForm({ ...form, age: Number(e.target.value) })}
                  className="w-full px-2.5 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Gender")}</label>
                <select
                  value={form.gender}
                  onChange={(e) =>
                    setForm({ ...form, gender: e.target.value as Patient['gender'] })
                  }
                  className="w-full px-2 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
                >
                  <option value="Female">{t("Female")}</option>
                  <option value="Male">{t("Male")}</option>
                  <option value="Non-binary">{t("Non-binary")}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Blood")}</label>
                <select
                  value={form.bloodGroup}
                  onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                  className="w-full px-2 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
                >
                  {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Date of Birth")}</label>
              <input
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Emergency Contact")}
              </label>
              <input
                type="text"
                value={form.emergencyContact}
                onChange={(e) => setForm({ ...form, emergencyContact: e.target.value })}
                placeholder={t("Name · Phone")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Address")}</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {editing ? 'Save Profile' : 'Register Patient'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Patient Modal (with Admin / Receptionist Medical Document Upload) */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => {
          setViewing(null);
          setDocUploadError('');
        }}
        title={viewing?.name ?? ''}
        subtitle={viewing ? `${viewing.mrn} · ${viewing.age} yrs · ${viewing.gender} · Blood ${viewing.bloodGroup}` : ''}
        maxWidth="lg"
      >
        {viewing && (() => {
          const appts = state.appointments.filter((a) => a.patientId === viewing.id);
          const queues = state.queueEntries.filter((q) => q.patientId === viewing.id);
          const patientDocs = state.documents.filter((d) => d.patientId === viewing.id);
          return (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4 border-b border-[#E8EFEA]">
                <div>
                  <span className="text-xs text-[#647870] block">{t("Phone")}</span>
                  <span className="font-mono text-[#10211B]">{viewing.phone}</span>
                </div>
                <div>
                  <span className="text-xs text-[#647870] block">{t("Email")}</span>
                  <span className="text-[#10211B]">{viewing.email}</span>
                </div>
                <div>
                  <span className="text-xs text-[#647870] block">{t("Address")}</span>
                  <span className="text-[#10211B]">{viewing.address || '—'}</span>
                </div>
                <div>
                  <span className="text-xs text-[#647870] block">{t("Emergency Contact")}</span>
                  <span className="text-[#10211B]">{viewing.emergencyContact || '—'}</span>
                </div>
              </div>

              {/* Admin / Receptionist Medical Document Upload */}
              <div className="p-4 bg-[#F6F9F7] border border-[#DCE5E0] rounded-xl space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F7655]">
                      {t("Upload Medical Document to Patient Record")}
                    </h3>
                    <p className="text-[11px] text-[#546860]">
                      {t("PDF, JPG, or PNG · Saved to patient’s private vault with uploader identity & timestamp.")}
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-[#546860]">
                    {patientDocs.length} {t("file(s) on record")}
                  </span>
                </div>

                {docUploadError && (
                  <div className="p-2.5 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                    {docUploadError}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setDocUploadError('');
                    if (!adminDocTitle.trim()) {
                      setDocUploadError('Document title is required.');
                      return;
                    }
                    const payload = adminDocFile ?? {
                      fileName: `${adminDocTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`,
                      mimeType: 'application/pdf',
                      fileSizeBytes: 136_000,
                      previewDataUrl: buildSafeDemoPdfDataUrl(
                        adminDocTitle.trim(),
                        `Patient: ${viewing.name} (${viewing.mrn}) | ${adminDocCategory}`
                      ),
                    };
                    const res = uploadMedicalDocument({
                      patientId: viewing.id,
                      category: adminDocCategory,
                      title: adminDocTitle.trim(),
                      documentDate: adminDocDate,
                      fileName: payload.fileName,
                      mimeType: payload.mimeType,
                      fileSizeBytes: payload.fileSizeBytes,
                      previewDataUrl: payload.previewDataUrl,
                      uploaderRoleOverride: adminDocRole === 'receptionist' ? 'receptionist' : undefined,
                    });
                    if (!res.ok) {
                      setDocUploadError(res.message);
                      return;
                    }
                    setAdminDocTitle('');
                    setAdminDocFile(null);
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs"
                >
                  <select
                    value={adminDocCategory}
                    onChange={(e) => setAdminDocCategory(e.target.value as MedicalDocumentCategory)}
                    className="px-2.5 py-2 border border-[#D4DFD9] rounded-lg bg-white"
                  >
                    {ALL_MEDICAL_DOCUMENT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    required
                    value={adminDocDate}
                    onChange={(e) => setAdminDocDate(e.target.value)}
                    className="px-2.5 py-2 font-mono border border-[#D4DFD9] rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    required
                    value={adminDocTitle}
                    onChange={(e) => setAdminDocTitle(e.target.value)}
                    placeholder={t("Document title (e.g., Pathology Report)")}
                    className="px-2.5 py-2 border border-[#D4DFD9] rounded-lg bg-white"
                  />
                  <select
                    value={adminDocRole}
                    onChange={(e) => setAdminDocRole(e.target.value as 'admin' | 'receptionist')}
                    className="px-2.5 py-2 border border-[#D4DFD9] rounded-lg bg-white"
                  >
                    <option value="admin">{t("Uploaded as Hospital Admin")}</option>
                    <option value="receptionist">{t("Uploaded as Front Desk Receptionist")}</option>
                  </select>
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      onChange={(e) => {
                        setDocUploadError('');
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const check = validateMedicalUploadFile({
                          fileName: f.name,
                          mimeType: f.type,
                          fileSizeBytes: f.size,
                        });
                        if (!check.ok) {
                          setDocUploadError(check.error);
                          setAdminDocFile(null);
                          return;
                        }
                        const reader = new FileReader();
                        reader.onload = () => {
                          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                          const valid = validateMedicalUploadFile({
                            fileName: f.name,
                            mimeType: f.type,
                            fileSizeBytes: f.size,
                            previewDataUrl: dataUrl,
                          });
                          if (!valid.ok) {
                            setDocUploadError(valid.error);
                            return;
                          }
                          setAdminDocFile({
                            fileName: f.name,
                            mimeType: check.mimeType,
                            fileSizeBytes: f.size,
                            previewDataUrl: dataUrl,
                          });
                          if (!adminDocTitle.trim()) {
                            setAdminDocTitle(f.name.replace(/\.[^.]+$/, ''));
                          }
                        };
                        reader.readAsDataURL(f);
                      }}
                      className="text-[11px] text-[#3C5048] file:mr-2 file:py-1.5 file:px-2.5 file:rounded-md file:border-0 file:text-[11px] file:font-semibold file:bg-[#ECF6F2] file:text-[#0F7655]"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {t("Save Document")}
                    </button>
                  </div>
                </form>

                {patientDocs.length > 0 && (
                  <div className="divide-y divide-[#E5ECE8] bg-white border border-[#DCE5E0] rounded-lg text-xs">
                    {patientDocs.slice(0, 4).map((d) => (
                      <div key={d.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div className="truncate">
                          <span className="font-semibold text-[#10211B]">{d.title}</span>
                          <span className="text-[#647870]">
                            {' '}
                            · {d.normalizedCategory ?? d.category} · {d.date}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#546860] whitespace-nowrap">
                          {t("By")}{' '} {d.uploadedByRole ?? 'hospital'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-[#546860] mb-2">
                  {t("Appointments (")}{appts.length})
                </h3>
                {appts.length === 0 ? (
                  <p className="text-xs text-[#7A8E86]">{t("No appointments on file.")}</p>
                ) : (
                  <div className="divide-y divide-[#ECF2EE] border border-[#E8EFEA] rounded-lg">
                    {appts.map((a) => {
                      const doc = state.doctors.find((d) => d.id === a.doctorId);
                      return (
                        <div key={a.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-[#10211B]">
                              {doc?.name} · {a.date} {t("at")}{' '} {a.timeSlot}
                            </div>
                            <div className="text-xs text-[#647870]">{a.reason}</div>
                          </div>
                          <StatusLabel status={a.status} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-[#546860] mb-2">
                  {t("Queue Token History (")}{queues.length})
                </h3>
                {queues.length === 0 ? (
                  <p className="text-xs text-[#7A8E86]">{t("No queue visits recorded today.")}</p>
                ) : (
                  <div className="divide-y divide-[#ECF2EE] border border-[#E8EFEA] rounded-lg">
                    {queues.map((q) => {
                      const doc = state.doctors.find((d) => d.id === q.doctorId);
                      return (
                        <div key={q.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-semibold text-[#0F7655]">
                              {t("Token #")}{q.tokenNumber}
                            </span>{' '}
                            · {doc?.name} ({q.type})
                          </div>
                          <StatusLabel status={q.status} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Quick Walk-in Modal */}
      <Modal
        open={Boolean(walkInPatient)}
        onClose={() => setWalkInPatient(null)}
        title={`Register Walk-in — ${walkInPatient?.name ?? ''}`}
        subtitle={t("Generates an immediate queue token for the selected doctor")}
        maxWidth="md"
      >
        <form onSubmit={handleQuickWalkIn} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">
              {t("Assign to Doctor *")}
            </label>
            <select
              value={walkInDoctorId}
              onChange={(e) => setWalkInDoctorId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white focus:outline-none focus:border-[#0F7655]"
            >
              {state.doctors
                .filter((d) => d.active)
                .map((d) => {
                  const dept = state.departments.find((dp) => dp.id === d.departmentId);
                  return (
                    <option key={d.id} value={d.id}>
                      {d.name} — {dept?.name} ({d.roomNumber})
                    </option>
                  );
                })}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Visit Reason")}</label>
            <input
              type="text"
              value={walkInReason}
              onChange={(e) => setWalkInReason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setWalkInPatient(null)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {t("Generate Queue Token")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
