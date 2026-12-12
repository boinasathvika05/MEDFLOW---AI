import React, { useState } from 'react';
import { Building2, CheckCircle2, MapPin, Plus, UserCheck, Users } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { StaffMember } from '../../types/mediflow';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

export const HospitalsBranchesModule: React.FC = () => {
  const {
    state,
    activeHospital,
    activeBranch,
    setActiveHospitalBranch,
    addHospital,
    addBranch,
  } = useMediFlow();

  const [hospitalModal, setHospitalModal] = useState(false);
  const [branchHospitalId, setBranchHospitalId] = useState<string | null>(null);

  const [hospForm, setHospForm] = useState({
    name: '',
    tagline: t("Regional Outpatient & Inpatient Specialty Campus"),
    address: '',
    city: 'Portland, OR',
    phone: '(503) 555-0800',
    email: 'care@newcampus-demo.org',
    website: 'www.mediflow-campus-demo.org',
    opdHours: 'Mon–Sat · 08:00 AM – 06:00 PM',
    emergencyHours: '24/7 Emergency & Trauma',
    bedCount: 160,
    accreditation: 'NABH & Joint Commission Demo Accredited',
  });

  const [branchForm, setBranchForm] = useState({
    name: '',
    code: 'BR-01',
    address: '',
    city: 'Portland, OR',
    phone: '(503) 555-0899',
    opdHours: 'Mon–Sat · 08:30 AM – 06:00 PM',
    emergencyHours: '24/7 Urgent Care',
    floors: 'Ground, Floor 1, Floor 2',
    entrances: 'Main Lobby Entrance, East Ramp',
    exits: 'Main Lobby Exit',
    parkingInfo: 'Multi-level campus parking adjacent to lobby',
    buildings: 'Main Clinical Wing',
  });

  const handleCreateHospital = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hospForm.name.trim()) return;
    addHospital({
      ...hospForm,
      bedCount: Number(hospForm.bedCount) || 120,
      facilities: ['24/7 Emergency', 'Digital Diagnostics', 'In-House Pharmacy', 'Live Queue Management'],
    });
    setHospitalModal(false);
    setHospForm((p) => ({ ...p, name: '', address: '' }));
  };

  const handleCreateBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchHospitalId || !branchForm.name.trim()) return;
    addBranch(branchHospitalId, {
      name: branchForm.name.trim(),
      code: branchForm.code.trim().toUpperCase(),
      address: branchForm.address.trim(),
      city: branchForm.city.trim(),
      phone: branchForm.phone.trim(),
      opdHours: branchForm.opdHours.trim(),
      emergencyHours: branchForm.emergencyHours.trim(),
      floors: branchForm.floors.split(',').map((s) => s.trim()).filter(Boolean),
      entrances: branchForm.entrances.split(',').map((s) => s.trim()).filter(Boolean),
      exits: branchForm.exits.split(',').map((s) => s.trim()).filter(Boolean),
      parkingInfo: branchForm.parkingInfo.trim(),
      buildings: branchForm.buildings.split(',').map((s) => s.trim()).filter(Boolean),
      active: true,
    });
    setBranchHospitalId(null);
    setBranchForm((p) => ({ ...p, name: '', address: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Multi-Hospital Network Configuration")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Hospitals & Branches")}
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {t("Manage hospital entities, campus branches, floors, entrances, exits, operating hours, and active operational scope.")}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setHospitalModal(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
        >
          <Plus className="w-4 h-4" />
          {t("Add Hospital")}
        </button>
      </div>

      <div className="space-y-5">
        {state.hospitals.map((hospital) => {
          const isCurrentHospital = hospital.id === activeHospital.id;
          return (
            <div key={hospital.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-lg bg-[#ECF5F1] text-[#0F7655] flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-bold text-[#10211B]">{hospital.name}</h2>
                      {isCurrentHospital && (
                        <span className="text-xs font-semibold text-[#0F7655]">{t("· Active Network")}</span>
                      )}
                    </div>
                    <p className="text-xs text-[#546860] mt-0.5">
                      {hospital.address} · {hospital.phone} · {hospital.accreditation}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setBranchHospitalId(hospital.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#10211B] hover:bg-[#F6F9F7]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t("Add Branch")}
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {hospital.branches.map((branch) => {
                  const isActiveBranch = branch.id === activeBranch.id;
                  const branchDoctors = state.doctors.filter((d) => d.branchId === branch.id).length;
                  const branchBeds = state.beds.filter((b) => b.branchId === branch.id).length;

                  return (
                    <div
                      key={branch.id}
                      className={`rounded-xl border p-4 space-y-3 ${
                        isActiveBranch
                          ? 'border-[#0F7655] bg-[#F6FBF8]'
                          : 'border-[#E5ECE8] bg-[#FAFCFB]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-mono font-semibold text-[#0F7655]">
                            {branch.code}
                          </p>
                          <h3 className="text-sm font-bold text-[#10211B]">{branch.name}</h3>
                          <p className="text-xs text-[#546860] flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3" />
                            {branch.address}
                          </p>
                        </div>
                        {isActiveBranch ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F7655]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {t("Active Branch")}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveHospitalBranch(hospital.id, branch.id)}
                            className="px-2.5 py-1 rounded-md border border-[#DCE5E0] bg-white text-xs font-semibold text-[#10211B] hover:border-[#0F7655]"
                          >
                            {t("Set Active")}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs text-[#546860] pt-2 border-t border-[#E5ECE8]">
                        <div>
                          <span className="font-semibold text-[#10211B]">{t("OPD:")}</span> {branch.opdHours}
                        </div>
                        <div>
                          <span className="font-semibold text-[#10211B]">{t("Emergency:")}</span>{' '}
                          {branch.emergencyHours}
                        </div>
                        <div>
                          <span className="font-semibold text-[#10211B]">{t("Floors:")}</span>{' '}
                          {branch.floors.join(', ')}
                        </div>
                        <div>
                          <span className="font-semibold text-[#10211B]">{t("Staffed:")}</span>{' '}
                          {branchDoctors} {t("doctors ·")}{' '} {branchBeds} {t("beds")}
                        </div>
                        <div className="col-span-2">
                          <span className="font-semibold text-[#10211B]">{t("Parking & Access:")}</span>{' '}
                          {branch.parkingInfo}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Hospital Modal */}
      <Modal open={hospitalModal} onClose={() => setHospitalModal(false)} title={t("Register Hospital")}>
        <form onSubmit={handleCreateHospital} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Hospital Name")}</label>
              <input
                type="text"
                required
                value={hospForm.name}
                onChange={(e) => setHospForm((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("City")}</label>
              <input
                type="text"
                required
                value={hospForm.city}
                onChange={(e) => setHospForm((p) => ({ ...p, city: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Street Address")}</label>
              <input
                type="text"
                required
                value={hospForm.address}
                onChange={(e) => setHospForm((p) => ({ ...p, address: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Phone")}</label>
              <input
                type="text"
                value={hospForm.phone}
                onChange={(e) => setHospForm((p) => ({ ...p, phone: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Total Beds")}</label>
              <input
                type="number"
                value={hospForm.bedCount}
                onChange={(e) => setHospForm((p) => ({ ...p, bedCount: Number(e.target.value) }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setHospitalModal(false)} className="px-4 py-2 text-sm text-[#546860]">
              {t("Cancel")}
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              {t("Create Hospital")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Branch Modal */}
      <Modal open={Boolean(branchHospitalId)} onClose={() => setBranchHospitalId(null)} title={t("Add Campus Branch")}>
        <form onSubmit={handleCreateBranch} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Branch Name")}</label>
              <input
                type="text"
                required
                value={branchForm.name}
                onChange={(e) => setBranchForm((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Branch Code")}</label>
              <input
                type="text"
                required
                value={branchForm.code}
                onChange={(e) => setBranchForm((p) => ({ ...p, code: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Address")}</label>
              <input
                type="text"
                required
                value={branchForm.address}
                onChange={(e) => setBranchForm((p) => ({ ...p, address: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Floors (comma-separated)")}</label>
              <input
                type="text"
                value={branchForm.floors}
                onChange={(e) => setBranchForm((p) => ({ ...p, floors: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Parking Guidance")}</label>
              <input
                type="text"
                value={branchForm.parkingInfo}
                onChange={(e) => setBranchForm((p) => ({ ...p, parkingInfo: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBranchHospitalId(null)} className="px-4 py-2 text-sm text-[#546860]">
              {t("Cancel")}
            </button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              {t("Add Branch")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const StaffManagementModule: React.FC = () => {
  const { state, activeHospital, activeBranch, addStaff, toggleStaffActive } = useMediFlow();
  const [modalOpen, setModalOpen] = useState(false);
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    staffRole: 'Receptionist' as StaffMember['staffRole'],
    branchId: activeBranch.id,
    shift: 'Morning (07:30 – 15:30)',
    demoPassword: 'ReceptionDemo2026',
  });

  const staffRoles: StaffMember['staffRole'][] = [
    'Receptionist',
    'Queue Coordinator',
    'Nursing Lead',
    'Lab Technologist',
    'Pharmacist',
    'Bed Coordinator',
    'Surgery Coordinator',
  ];

  const allBranches = activeHospital.branches;
  const filtered = state.staff.filter((s) => roleFilter === 'ALL' || s.staffRole === roleFilter);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim()) return;
    addStaff({
      hospitalId: activeHospital.id,
      branchId: form.branchId || activeBranch.id,
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || '(503) 555-3199',
      staffRole: form.staffRole,
      shift: form.shift,
      active: true,
      demoPassword:
        form.staffRole === 'Receptionist'
          ? form.demoPassword.trim() || 'ReceptionDemo2026'
          : undefined,
    });
    setModalOpen(false);
    setForm((p) => ({
      ...p,
      name: '',
      email: '',
      phone: '',
      demoPassword: 'ReceptionDemo2026',
    }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Hospital Operations Personnel")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Staff Management")}
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {t("Manage branch-assigned receptionists (with dedicated Receptionist Portal login), queue coordinators, nursing leads, lab technologists, pharmacists, and surgery/bed coordinators.")}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setForm((p) => ({ ...p, branchId: activeBranch.id }));
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
        >
          <Plus className="w-4 h-4" />
          {t("Add Staff Member")}
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setRoleFilter('ALL')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
            roleFilter === 'ALL' ? 'bg-[#0F7655] text-white' : 'bg-white border border-[#DCE5E0] text-[#546860]'
          }`}
        >
          {t("All Staff (")}{state.staff.length})
        </button>
        {staffRoles.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRoleFilter(r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              roleFilter === r ? 'bg-[#0F7655] text-white' : 'bg-white border border-[#DCE5E0] text-[#546860]'
            }`}
          >
            {r}
          </button>
        ))}
      </div>

      <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F6F9F7] border-b border-[#E5ECE8] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                <th className="px-4 py-3">{t("Staff Member")}</th>
                <th className="px-4 py-3">{t("Operational Role")}</th>
                <th className="px-4 py-3">{t("Assigned Branch")}</th>
                <th className="px-4 py-3">{t("Shift")}</th>
                <th className="px-4 py-3">{t("Contact & Login")}</th>
                <th className="px-4 py-3">{t("Status")}</th>
                <th className="px-4 py-3 text-right">{t("Action")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDF2EF] text-sm">
              {filtered.map((member) => {
                const branch = state.hospitals
                  .flatMap((h) => h.branches)
                  .find((b) => b.id === member.branchId);
                return (
                  <tr key={member.id} className="hover:bg-[#F9FBFA]">
                    <td className="px-4 py-3 font-semibold text-[#10211B]">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-[#ECF5F1] text-[#0F7655] flex items-center justify-center shrink-0">
                          <UserCheck className="w-4 h-4" />
                        </div>
                        <span>{member.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#10211B]">
                      <div>{member.staffRole}</div>
                      {member.staffRole === 'Receptionist' && (
                        <div className="text-[11px] font-medium text-[#0F7655]">
                          {t("Receptionist Portal Enabled")}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#3C5048]">
                      {branch?.name ?? member.branchId}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#546860]">{member.shift}</td>
                    <td className="px-4 py-3 text-xs text-[#546860]">
                      <p className="font-mono text-[#10211B]">{member.email}</p>
                      <p>{member.phone}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel status={member.active ? 'active' : 'inactive'} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleStaffActive(member.id)}
                        className="text-xs font-semibold text-[#0F7655] hover:underline"
                      >
                        {member.active ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t("Add Hospital Staff Member")} maxWidth="md">
        <form onSubmit={handleAdd} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Full Name")}</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Role")}</label>
              <select
                value={form.staffRole}
                onChange={(e) =>
                  setForm((p) => ({ ...p, staffRole: e.target.value as StaffMember['staffRole'] }))
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {staffRoles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Assigned Branch")}</label>
              <select
                value={form.branchId}
                onChange={(e) => setForm((p) => ({ ...p, branchId: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {allBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Shift")}</label>
            <input
              type="text"
              value={form.shift}
              onChange={(e) => setForm((p) => ({ ...p, shift: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Work Email (Portal Login)")}</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Phone")}</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>
          {form.staffRole === 'Receptionist' && (
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Initial Receptionist Portal Password (Demo)")}
              </label>
              <input
                type="text"
                required
                value={form.demoPassword}
                onChange={(e) => setForm((p) => ({ ...p, demoPassword: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg font-mono"
              />
              <p className="text-[11px] text-[#546860] mt-1">
                {t("This receptionist can immediately sign in at the separate Receptionist Portal login, scoped strictly to their assigned branch.")}
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm text-[#546860]">
              {t("Cancel")}
            </button>
            <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold">
              <Users className="w-4 h-4" />
              {t("Save Staff")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
