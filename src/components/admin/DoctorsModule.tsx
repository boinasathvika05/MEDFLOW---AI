import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Eye,
  Pencil,
  Trash2,
  Power,
  AlertTriangle,
  MailPlus,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { Doctor, DoctorAvailability } from '../../types/mediflow';
import { getDoctorQueueSnapshot } from '../../utils/queueCalculations';
import { DoctorAvatar, EmptyState, Modal, StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface DoctorFormState {
  name: string;
  email: string;
  phone: string;
  specialization: string;
  departmentId: string;
  experience: number;
  registrationNumber: string;
  consultationDuration: number;
  consultationFee: number;
  workingDays: string[];
  startTime: string;
  endTime: string;
  availability: DoctorAvailability;
  roomNumber: string;
  bio: string;
  active: boolean;
}

const emptyForm = (defaultDeptId: string): DoctorFormState => ({
  name: '',
  email: '',
  phone: '',
  specialization: '',
  departmentId: defaultDeptId,
  experience: 5,
  registrationNumber: `MED-DEMO-${Math.floor(1000 + Math.random() * 8999)}`,
  consultationDuration: 15,
  consultationFee: 120,
  workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  startTime: '09:00',
  endTime: '17:00',
  availability: 'available',
  roomNumber: 'Suite 210',
  bio: '',
  active: true,
});

export const DoctorsModule: React.FC = () => {
  const {
    state,
    activeHospital,
    activeBranch,
    addDoctor,
    updateDoctor,
    toggleDoctorActive,
    removeDoctor,
    inviteDoctor,
  } = useMediFlow();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    name: '',
    email: '',
    phone: '(503) 555-0199',
    specialization: '',
    departmentId: state.departments[0]?.id ?? '',
  });

  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState<Doctor | null>(null);
  const [form, setForm] = useState<DoctorFormState>(() =>
    emptyForm(state.departments[0]?.id ?? '')
  );
  const [formError, setFormError] = useState('');

  const [viewingDoctor, setViewingDoctor] = useState<Doctor | null>(null);
  const [removingDoctor, setRemovingDoctor] = useState<Doctor | null>(null);
  const [removeError, setRemoveError] = useState('');

  const filteredDoctors = useMemo(() => {
    const q = search.toLowerCase().trim();
    return state.doctors.filter((doc) => {
      if (deptFilter !== 'all' && doc.departmentId !== deptFilter) return false;
      if (statusFilter === 'active' && !doc.active) return false;
      if (statusFilter === 'inactive' && doc.active) return false;
      if (!q) return true;
      const dept = state.departments.find((d) => d.id === doc.departmentId)?.name ?? '';
      return (
        doc.name.toLowerCase().includes(q) ||
        doc.specialization.toLowerCase().includes(q) ||
        doc.registrationNumber.toLowerCase().includes(q) ||
        dept.toLowerCase().includes(q)
      );
    });
  }, [state.doctors, state.departments, search, deptFilter, statusFilter]);

  const openAddModal = () => {
    setEditingDoctor(null);
    setForm(emptyForm(state.departments[0]?.id ?? ''));
    setFormError('');
    setFormOpen(true);
  };

  const openEditModal = (doc: Doctor) => {
    setEditingDoctor(doc);
    setForm({
      name: doc.name,
      email: doc.email,
      phone: doc.phone,
      specialization: doc.specialization,
      departmentId: doc.departmentId,
      experience: doc.experience,
      registrationNumber: doc.registrationNumber,
      consultationDuration: doc.consultationDuration,
      consultationFee: doc.consultationFee,
      workingDays: [...doc.workingDays],
      startTime: doc.startTime,
      endTime: doc.endTime,
      availability: doc.availability,
      roomNumber: doc.roomNumber,
      bio: doc.bio ?? '',
      active: doc.active,
    });
    setFormError('');
    setFormOpen(true);
  };

  const toggleDay = (day: string) => {
    setForm((prev) => ({
      ...prev,
      workingDays: prev.workingDays.includes(day)
        ? prev.workingDays.filter((d) => d !== day)
        : [...prev.workingDays, day],
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim() || !form.specialization.trim()) {
      setFormError('Name, email, and specialization are required.');
      return;
    }
    if (!form.departmentId) {
      setFormError('Please assign a department.');
      return;
    }
    if (form.workingDays.length === 0) {
      setFormError('Select at least one working day.');
      return;
    }
    if (form.startTime >= form.endTime) {
      setFormError('End time must be later than start time.');
      return;
    }

    const formattedName = form.name.trim().startsWith('Dr.')
      ? form.name.trim()
      : `Dr. ${form.name.trim()}`;

    if (editingDoctor) {
      updateDoctor(editingDoctor.id, {
        ...form,
        name: formattedName,
        experience: Number(form.experience),
        consultationDuration: Number(form.consultationDuration),
        consultationFee: Number(form.consultationFee),
      });
    } else {
      addDoctor({
        ...form,
        hospitalId: activeHospital.id,
        branchId: activeBranch.id,
        name: formattedName,
        experience: Number(form.experience),
        consultationDuration: Number(form.consultationDuration),
        consultationFee: Number(form.consultationFee),
      });
    }
    setFormOpen(false);
  };

  const handleInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteForm.name.trim() || !inviteForm.email.trim()) return;
    inviteDoctor({
      name: inviteForm.name.trim().startsWith('Dr.')
        ? inviteForm.name.trim()
        : `Dr. ${inviteForm.name.trim()}`,
      email: inviteForm.email.trim(),
      phone: inviteForm.phone.trim(),
      specialization: inviteForm.specialization.trim() || 'Outpatient Specialist',
      departmentId: inviteForm.departmentId || state.departments[0]?.id || '',
      branchId: activeBranch.id,
    });
    setInviteOpen(false);
    setInviteForm({
      name: '',
      email: '',
      phone: '(503) 555-0199',
      specialization: '',
      departmentId: state.departments[0]?.id ?? '',
    });
  };

  const handleConfirmRemove = () => {
    if (!removingDoctor) return;
    const res = removeDoctor(removingDoctor.id);
    if (!res.ok) {
      setRemoveError(res.message);
    } else {
      setRemovingDoctor(null);
      setRemoveError('');
    }
  };

  const activeQueueCountForRemoving = removingDoctor
    ? getDoctorQueueSnapshot(state, removingDoctor.id)?.activeCount ?? 0
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#546860]">
            {t("Clinical Directory ·")}{' '} {state.doctors.length} {t("total ·")}{' '} {state.doctors.filter((d) => d.active).length} {t("active")}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
            {t("Doctor Management")}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <MailPlus className="w-4 h-4" />
            {t("Invite Doctor")}
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t("Add Doctor")}
          </button>
        </div>
      </div>

      {/* Pending Hospital Doctor Invitations */}
      {state.doctorInvitations.filter((i) => i.status === 'pending').length > 0 && (
        <div className="bg-[#F0F7F4] border border-[#CFE5DA] rounded-xl p-4 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0B5D43]">
            {t("Pending Hospital Doctor Invitations (Activate via Doctor Login Portal)")}
          </p>
          <div className="flex flex-wrap gap-3">
            {state.doctorInvitations
              .filter((i) => i.status === 'pending')
              .map((inv) => (
                <div
                  key={inv.id}
                  className="bg-white border border-[#DCE5E0] rounded-lg px-3 py-2 text-xs"
                >
                  <span className="font-semibold text-[#10211B]">{inv.name}</span> ·{' '}
                  <span className="text-[#546860]">{inv.specialization}</span> {t("· Token:")}{' '}
                  <span className="font-mono font-bold text-[#0F7655]">{inv.token}</span>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white border border-[#E2EAE6] rounded-xl p-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("Search by doctor name, specialization, or reg. number...")}
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            aria-label={t("Filter by department")}
            className="px-3 py-2 text-sm bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg text-[#10211B] focus:outline-none focus:border-[#0F7655]"
          >
            <option value="all">{t("All Departments")}</option>
            {state.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 bg-[#F1F6F3] rounded-lg">
            {(['all', 'active', 'inactive'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab
                    ? 'bg-white text-[#10211B] shadow-xs'
                    : 'text-[#546860] hover:text-[#10211B]'
                }`}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Doctors Data Table */}
      {filteredDoctors.length === 0 ? (
        <EmptyState
          title={t("No doctors match your filters")}
          description={t("Try clearing your search filter or add a new fictional clinician to the hospital directory.")}
          actionLabel="Add Doctor"
          onAction={openAddModal}
        />
      ) : (
        <div className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EFEA] text-xs font-semibold text-[#546860] bg-[#FAFDFB]">
                  <th className="py-3 px-4">{t("Clinician")}</th>
                  <th className="py-3 px-4">{t("Department & Reg.")}</th>
                  <th className="py-3 px-4">{t("Schedule")}</th>
                  <th className="py-3 px-4 text-right">{t("Duration / Fee")}</th>
                  <th className="py-3 px-4 text-right">{t("Active Queue")}</th>
                  <th className="py-3 px-4">{t("Status")}</th>
                  <th className="py-3 px-4 text-right">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECF2EE] text-sm">
                {filteredDoctors.map((doc) => {
                  const dept = state.departments.find((d) => d.id === doc.departmentId);
                  const snap = getDoctorQueueSnapshot(state, doc.id);
                  return (
                    <tr key={doc.id} className="hover:bg-[#FAFDFB] transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <DoctorAvatar
                            name={doc.name}
                            avatarUrl={doc.avatarUrl}
                            monogramBg={doc.monogramBg}
                            size="md"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#10211B] whitespace-nowrap">
                              {doc.name}
                            </div>
                            <div className="text-xs text-[#546860] truncate max-w-[220px]">
                              {doc.specialization}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-[#10211B] whitespace-nowrap">
                          {dept?.name ?? 'Unassigned'}
                        </div>
                        <div className="text-xs font-mono text-[#647870] tabular-nums">
                          {doc.registrationNumber} · {doc.experience} {t("yrs")}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-mono text-xs text-[#10211B] tabular-nums whitespace-nowrap">
                          {doc.startTime} – {doc.endTime}
                        </div>
                        <div className="text-xs text-[#647870] whitespace-nowrap">
                          {doc.workingDays.join(', ')}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-[#10211B] font-medium">${doc.consultationFee}</div>
                        <div className="text-xs text-[#647870]">{doc.consultationDuration} {t("min")}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-[#10211B]">
                          {snap?.activeCount ?? 0}
                        </div>
                        <div className="text-xs text-[#647870]">
                          {snap?.currentEntry ? `Serving #${snap.currentEntry.tokenNumber}` : 'Idle'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex flex-col">
                          <StatusLabel status={doc.active ? 'active' : 'inactive'} />
                          <span className="text-xs text-[#647870] capitalize">
                            {doc.availability.replace('-', ' ')}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingDoctor(doc)}
                            title={t("View doctor profile")}
                            aria-label={`View ${doc.name}`}
                            className="p-2 rounded-lg text-[#546860] hover:text-[#10211B] hover:bg-[#ECF3EF] transition-colors"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(doc)}
                            title={t("Edit doctor")}
                            aria-label={`Edit ${doc.name}`}
                            className="p-2 rounded-lg text-[#546860] hover:text-[#0F7655] hover:bg-[#ECF3EF] transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleDoctorActive(doc.id)}
                            title={doc.active ? 'Deactivate doctor' : 'Activate doctor'}
                            aria-label={doc.active ? `Deactivate ${doc.name}` : `Activate ${doc.name}`}
                            className={`p-2 rounded-lg transition-colors ${
                              doc.active
                                ? 'text-[#0F7655] hover:bg-[#ECF3EF]'
                                : 'text-[#B45309] hover:bg-[#FEF3C7]/60'
                            }`}
                          >
                            <Power className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRemovingDoctor(doc);
                              setRemoveError('');
                            }}
                            title={t("Remove doctor")}
                            aria-label={`Remove ${doc.name}`}
                            className="p-2 rounded-lg text-[#546860] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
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

      {/* Add / Edit Doctor Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingDoctor ? `Edit ${editingDoctor.name}` : 'Add New Doctor'}
        subtitle={t("Fictional clinician record · immediately synced with queues, booking, and analytics")}
        maxWidth="xl"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {formError && (
            <div className="p-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Full Name *")}</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t("Dr. Arjun Mehta")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Fictional Registration Number *")}
              </label>
              <input
                type="text"
                required
                value={form.registrationNumber}
                onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Email *")}</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder={t("arjun.mehta@verdantvalley-demo.org")}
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
                placeholder="(503) 555-0188"
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Department *")}</label>
              <select
                value={form.departmentId}
                onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white focus:outline-none focus:border-[#0F7655]"
              >
                {state.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.floor})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Specialization *")}
              </label>
              <input
                type="text"
                required
                value={form.specialization}
                onChange={(e) => setForm({ ...form, specialization: e.target.value })}
                placeholder={t("Non-Invasive Cardiology")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Experience (Years)")}
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={form.experience}
                onChange={(e) => setForm({ ...form, experience: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Suite / Room")}</label>
              <input
                type="text"
                value={form.roomNumber}
                onChange={(e) => setForm({ ...form, roomNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Consultation Duration (Minutes)")}
              </label>
              <input
                type="number"
                min={5}
                max={60}
                value={form.consultationDuration}
                onChange={(e) =>
                  setForm({ ...form, consultationDuration: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Consultation Fee (USD)")}
              </label>
              <input
                type="number"
                min={20}
                max={1000}
                value={form.consultationFee}
                onChange={(e) => setForm({ ...form, consultationFee: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Start Time")}</label>
              <input
                type="time"
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("End Time")}</label>
              <input
                type="time"
                value={form.endTime}
                onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Availability")}</label>
              <select
                value={form.availability}
                onChange={(e) =>
                  setForm({ ...form, availability: e.target.value as DoctorAvailability })
                }
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white focus:outline-none focus:border-[#0F7655]"
              >
                <option value="available">{t("Available")}</option>
                <option value="busy">{t("Busy")}</option>
                <option value="on-break">{t("On Break")}</option>
                <option value="off-duty">{t("Off Duty")}</option>
              </select>
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-sm text-[#10211B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="w-4 h-4 accent-[#0F7655] rounded"
                />
                {t("Active in OPD directory & booking")}
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-2">{t("Working Days *")}</label>
            <div className="flex flex-wrap gap-2">
              {ALL_DAYS.map((day) => {
                const selected = form.workingDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(day)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      selected
                        ? 'bg-[#0F7655] text-white border-[#0F7655]'
                        : 'bg-white text-[#546860] border-[#D4DFD9] hover:border-[#0F7655]'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Clinical Summary")}</label>
            <textarea
              rows={2}
              value={form.bio}
              onChange={(e) => setForm({ ...form, bio: e.target.value })}
              placeholder={t("Brief outpatient practice summary...")}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] hover:text-[#10211B] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors"
            >
              {editingDoctor ? 'Save Changes' : 'Create Doctor'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Doctor Profile Modal */}
      <Modal
        open={Boolean(viewingDoctor)}
        onClose={() => setViewingDoctor(null)}
        title={viewingDoctor?.name ?? ''}
        subtitle={viewingDoctor?.specialization}
        maxWidth="lg"
      >
        {viewingDoctor && (() => {
          const dept = state.departments.find((d) => d.id === viewingDoctor.departmentId);
          const snap = getDoctorQueueSnapshot(state, viewingDoctor.id);
          return (
            <div className="space-y-5">
              <div className="flex items-center gap-4">
                <DoctorAvatar
                  name={viewingDoctor.name}
                  avatarUrl={viewingDoctor.avatarUrl}
                  monogramBg={viewingDoctor.monogramBg}
                  size="xl"
                />
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <StatusLabel status={viewingDoctor.active ? 'active' : 'inactive'} />
                    <span className="text-[#B8C7C0]">·</span>
                    <StatusLabel status={viewingDoctor.availability} />
                  </div>
                  <div className="text-sm text-[#3C5048]">
                    {dept?.name} · {viewingDoctor.roomNumber}
                  </div>
                  <div className="text-xs font-mono text-[#647870]">
                    {t("Reg:")}{' '} {viewingDoctor.registrationNumber} · {viewingDoctor.experience} {t("years experience")}
                  </div>
                </div>
              </div>

              {viewingDoctor.bio && (
                <p className="text-sm text-[#3C5048] leading-relaxed">{viewingDoctor.bio}</p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-[#E8EFEA]">
                <div>
                  <div className="text-xs text-[#647870]">{t("Fee")}</div>
                  <div className="text-base font-mono font-semibold text-[#10211B] mt-0.5">
                    ${viewingDoctor.consultationFee}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#647870]">{t("Duration")}</div>
                  <div className="text-base font-mono font-semibold text-[#10211B] mt-0.5">
                    {viewingDoctor.consultationDuration} {t("min")}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#647870]">{t("Waiting Now")}</div>
                  <div className="text-base font-mono font-semibold text-[#10211B] mt-0.5">
                    {snap?.waitingEntries.length ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#647870]">{t("Completed Today")}</div>
                  <div className="text-base font-mono font-semibold text-[#10211B] mt-0.5">
                    {snap?.completedEntries.length ?? 0}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <span className="text-xs text-[#647870] block">{t("Email")}</span>
                  <span className="text-[#10211B]">{viewingDoctor.email}</span>
                </div>
                <div>
                  <span className="text-xs text-[#647870] block">{t("Phone")}</span>
                  <span className="text-[#10211B] font-mono">{viewingDoctor.phone}</span>
                </div>
                <div>
                  <span className="text-xs text-[#647870] block">{t("Working Days")}</span>
                  <span className="text-[#10211B]">{viewingDoctor.workingDays.join(', ')}</span>
                </div>
                <div>
                  <span className="text-xs text-[#647870] block">{t("Clinic Hours")}</span>
                  <span className="text-[#10211B] font-mono">
                    {viewingDoctor.startTime} – {viewingDoctor.endTime}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const doc = viewingDoctor;
                    setViewingDoctor(null);
                    openEditModal(doc);
                  }}
                  className="px-4 py-2 text-sm font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                >
                  {t("Edit Record")}
                </button>
                <button
                  type="button"
                  onClick={() => setViewingDoctor(null)}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                >
                  {t("Close")}
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Remove Doctor Confirmation Modal with Active Queue Guard */}
      <Modal
        open={Boolean(removingDoctor)}
        onClose={() => setRemovingDoctor(null)}
        title={t("Confirm Doctor Removal")}
        maxWidth="md"
      >
        {removingDoctor && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div className="text-sm text-[#3C5048]">
                <p>
                  {t("You are about to remove")}{' '} <strong className="text-[#10211B]">{removingDoctor.name}</strong> {t("from the hospital directory.")}
                </p>
                {activeQueueCountForRemoving > 0 ? (
                  <p className="mt-2 text-[#B91C1C] font-medium">
                    {t("Blocked:")}{' '} {activeQueueCountForRemoving} {t("active queue")}{' '}
                    {activeQueueCountForRemoving === 1 ? 'patient is' : 'patients are'} {t("currently waiting or in consultation with this doctor. Complete or clear the queue before removing.")}
                  </p>
                ) : (
                  <p className="mt-2 text-[#546860]">
                    {t("No active queue entries exist for this clinician. This action can be undone by resetting demo data.")}
                  </p>
                )}
              </div>
            </div>

            {removeError && (
              <div className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
                {removeError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E8EFEA]">
              <button
                type="button"
                onClick={() => setRemovingDoctor(null)}
                className="px-4 py-2 text-sm font-medium text-[#546860] hover:text-[#10211B] rounded-lg"
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                disabled={activeQueueCountForRemoving > 0}
                onClick={handleConfirmRemove}
                className="px-4 py-2 text-sm font-medium text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition-colors"
              >
                {t("Remove Doctor")}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Invite Doctor Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={t("Invite Clinician via Hospital Token")}
        subtitle={t("Generates a one-time invitation token that the doctor activates in the Doctor Login Portal.")}
        maxWidth="md"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Doctor Full Name *")}</label>
            <input
              type="text"
              required
              value={inviteForm.name}
              onChange={(e) => setInviteForm((p) => ({ ...p, name: e.target.value }))}
              placeholder={t("Dr. Kavita Nair")}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Email *")}</label>
              <input
                type="email"
                required
                value={inviteForm.email}
                onChange={(e) => setInviteForm((p) => ({ ...p, email: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Phone")}</label>
              <input
                type="text"
                value={inviteForm.phone}
                onChange={(e) => setInviteForm((p) => ({ ...p, phone: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Department")}</label>
              <select
                value={inviteForm.departmentId}
                onChange={(e) => setInviteForm((p) => ({ ...p, departmentId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
              >
                {state.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Specialization")}</label>
              <input
                type="text"
                required
                value={inviteForm.specialization}
                onChange={(e) => setInviteForm((p) => ({ ...p, specialization: e.target.value }))}
                placeholder={t("Neurology")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="px-4 py-2 text-sm text-[#546860]"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {t("Generate Invitation Token")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
