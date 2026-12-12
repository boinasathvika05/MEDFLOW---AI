import React, { useState } from 'react';
import { Plus, Pencil, Trash2, UserCheck } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { Department } from '../../types/mediflow';
import { getDoctorQueueSnapshot } from '../../utils/queueCalculations';
import { DoctorAvatar, Modal } from '../shared/UIPrimitives';
import { t } from '../../i18n';

export const DepartmentsModule: React.FC = () => {
  const {
    state,
    activeHospital,
    activeBranch,
    addDepartment,
    updateDepartment,
    removeDepartment,
    assignDoctorToDepartment,
  } = useMediFlow();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [floor, setFloor] = useState('Floor 1');
  const [wing, setWing] = useState('North Pavilion');
  const [description, setDescription] = useState('');

  const [assigningDept, setAssigningDept] = useState<Department | null>(null);
  const [selectedDocToAssign, setSelectedDocToAssign] = useState('');

  const openAdd = () => {
    setEditing(null);
    setName('');
    setCode('');
    setFloor('Floor 2');
    setWing('East Pavilion');
    setDescription('');
    setFormOpen(true);
  };

  const openEdit = (dept: Department) => {
    setEditing(dept);
    setName(dept.name);
    setCode(dept.code);
    setFloor(dept.floor);
    setWing(dept.wing);
    setDescription(dept.description);
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const payload = {
      name: name.trim(),
      code: (code.trim() || name.trim().slice(0, 2)).toUpperCase(),
      floor: floor.trim() || 'Floor 1',
      wing: wing.trim() || 'Main Wing',
      description: description.trim() || 'Outpatient specialty clinic.',
    };
    if (editing) {
      updateDepartment(editing.id, payload);
    } else {
      addDepartment({
        ...payload,
        hospitalId: activeHospital.id,
        branchId: activeBranch.id,
      });
    }
    setFormOpen(false);
  };

  const handleAssignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningDept || !selectedDocToAssign) return;
    assignDoctorToDepartment(selectedDocToAssign, assigningDept.id);
    setAssigningDept(null);
    setSelectedDocToAssign('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#546860]">
            {activeHospital.name} · {state.departments.length} {t("Specialty Units")}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
            {t("Department Management")}
          </h1>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {t("Add Department")}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {state.departments.map((dept) => {
          const docs = state.doctors.filter((d) => d.departmentId === dept.id);
          const waitingTotal = docs.reduce(
            (sum, d) => sum + (getDoctorQueueSnapshot(state, d.id)?.waitingEntries.length ?? 0),
            0
          );

          return (
            <div
              key={dept.id}
              className="bg-white border border-[#E2EAE6] rounded-xl p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono text-[#546860]">
                      {dept.code} · {dept.floor} · {dept.wing}
                    </div>
                    <h2 className="text-lg font-semibold text-[#10211B] mt-1">{dept.name}</h2>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(dept)}
                      aria-label={`Edit ${dept.name}`}
                      className="p-1.5 rounded-lg text-[#546860] hover:text-[#0F7655] hover:bg-[#ECF3EF]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeDepartment(dept.id)}
                      aria-label={`Remove ${dept.name}`}
                      className="p-1.5 rounded-lg text-[#546860] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <p className="text-sm text-[#546860] mt-2 leading-relaxed">{dept.description}</p>

                <div className="mt-4 pt-3 border-t border-[#ECF2EE]">
                  <div className="flex items-center justify-between text-xs text-[#546860] mb-2">
                    <span>{t("Assigned Clinicians (")}{docs.length})</span>
                    <span className="font-mono tabular-nums">{waitingTotal} {t("waiting")}</span>
                  </div>

                  {docs.length === 0 ? (
                    <p className="text-xs text-[#7A8E86] italic">{t("No doctors assigned yet.")}</p>
                  ) : (
                    <div className="space-y-2">
                      {docs.map((doc) => (
                        <div key={doc.id} className="flex items-center gap-2.5 text-sm">
                          <DoctorAvatar
                            name={doc.name}
                            avatarUrl={doc.avatarUrl}
                            monogramBg={doc.monogramBg}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-[#10211B] truncate">{doc.name}</div>
                            <div className="text-xs text-[#647870] truncate">
                              {doc.roomNumber} · {doc.startTime}–{doc.endTime}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#ECF2EE] flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setAssigningDept(dept);
                    const otherDoc = state.doctors.find((d) => d.departmentId !== dept.id);
                    setSelectedDocToAssign(otherDoc?.id ?? state.doctors[0]?.id ?? '');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F7655] hover:text-[#0B5D43]"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  {t("Assign Doctor")}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add / Edit Department Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add Department'}
        maxWidth="md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">
                {t("Department Name *")}
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("Ophthalmology")}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Code")}</label>
              <input
                type="text"
                maxLength={4}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder={t("OP")}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Floor")}</label>
              <input
                type="text"
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Wing")}</label>
              <input
                type="text"
                value={wing}
                onChange={(e) => setWing(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">{t("Description")}</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg focus:outline-none focus:border-[#0F7655]"
            />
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
              {editing ? 'Save Changes' : 'Add Department'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Assign Doctor Modal */}
      <Modal
        open={Boolean(assigningDept)}
        onClose={() => setAssigningDept(null)}
        title={`Assign Doctor to ${assigningDept?.name ?? ''}`}
        maxWidth="md"
      >
        <form onSubmit={handleAssignSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">
              {t("Select Doctor")}
            </label>
            <select
              value={selectedDocToAssign}
              onChange={(e) => setSelectedDocToAssign(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white focus:outline-none focus:border-[#0F7655]"
            >
              {state.doctors.map((doc) => {
                const currentDept = state.departments.find((d) => d.id === doc.departmentId)?.name;
                return (
                  <option key={doc.id} value={doc.id}>
                    {doc.name} {t("(Currently:")}{' '} {currentDept ?? 'None'})
                  </option>
                );
              })}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAssigningDept(null)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              {t("Assign Doctor")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
