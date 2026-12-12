import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  MapPin,
  Package,
  Plus,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { HospitalPackage, PackageCategory } from '../../types/mediflow';
import { Modal, StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

const ALL_CATEGORIES: PackageCategory[] = [
  'Surgery Packages',
  'Normal Delivery Packages',
  'C-Section Packages',
  'Maternity Care Packages',
  'Diagnostic Packages',
  'MRI, CT & Ultrasound Services',
  'Full-Body Health Checkups',
  'Cardiac Health Packages',
  'Inpatient Room Categories',
  'Physiotherapy & Rehabilitation',
  'Preventive Health Checkups',
];

interface PackagesModuleProps {
  mode: 'admin' | 'patient';
  patientId?: string;
  onNavigateToLocation?: (locationId: string) => void;
}

export const PackagesModule: React.FC<PackagesModuleProps> = ({
  mode,
  patientId,
  onNavigateToLocation,
}) => {
  const {
    state,
    activeHospital,
    activeBranch,
    addPackage,
    updatePackage,
    togglePackageActive,
    submitPackageEnquiry,
  } = useMediFlow();

  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [enquiryPkg, setEnquiryPkg] = useState<HospitalPackage | null>(null);
  const [enquiryType, setEnquiryType] = useState<'enquiry' | 'booking'>('enquiry');
  const [preferredDate, setPreferredDate] = useState(
    new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  );
  const [enquiryNotes, setEnquiryNotes] = useState('');

  // Admin modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<HospitalPackage | null>(null);
  const [formState, setFormState] = useState({
    name: '',
    category: 'Preventive Health Checkups' as PackageCategory,
    description: '',
    departmentId: state.departments[0]?.id ?? '',
    priceDisplayDemo: '$390 (Fictional Demo Estimate)',
    basePriceDemo: 390,
    includedText: 'Consultation\nBaseline diagnostic panel\nPrinted summary',
    excludedText: 'Additional specialist procedures\nTake-home medications',
    eligibility: 'Adults 18+ · Appointment required',
    registrationLocationId: 'loc-registration',
  });

  const visiblePackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.packages.filter((p) => {
      if (mode === 'patient' && !p.active) return false;
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    });
  }, [state.packages, mode, selectedCategory, searchQuery]);

  const myEnquiries = useMemo(
    () =>
      mode === 'patient' && patientId
        ? state.packageEnquiries.filter((e) => e.patientId === patientId)
        : state.packageEnquiries,
    [state.packageEnquiries, mode, patientId]
  );

  const openCreateModal = () => {
    setEditingPkg(null);
    setFormState({
      name: '',
      category: 'Preventive Health Checkups',
      description: '',
      departmentId: state.departments[0]?.id ?? '',
      priceDisplayDemo: '$390 (Fictional Demo Estimate)',
      basePriceDemo: 390,
      includedText: 'Specialist consultation\nBaseline diagnostic panel\nCare coordinator review',
      excludedText: 'Additional procedures\nOutpatient pharmacy prescriptions',
      eligibility: 'Adults 18+ · Advance registration recommended',
      registrationLocationId: 'loc-registration',
    });
    setEditorOpen(true);
  };

  const openEditModal = (pkg: HospitalPackage) => {
    setEditingPkg(pkg);
    setFormState({
      name: pkg.name,
      category: pkg.category,
      description: pkg.description,
      departmentId: pkg.departmentId,
      priceDisplayDemo: pkg.priceDisplayDemo,
      basePriceDemo: pkg.basePriceDemo,
      includedText: pkg.includedServices.join('\n'),
      excludedText: pkg.excludedServices.join('\n'),
      eligibility: pkg.eligibility,
      registrationLocationId: pkg.registrationLocationId,
    });
    setEditorOpen(true);
  };

  const handleSavePackage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.name.trim()) return;
    const payload = {
      name: formState.name.trim(),
      category: formState.category,
      description: formState.description.trim(),
      hospitalId: activeHospital.id,
      branchId: activeBranch.id,
      departmentId: formState.departmentId,
      priceDisplayDemo: formState.priceDisplayDemo.trim(),
      basePriceDemo: Number(formState.basePriceDemo) || 0,
      includedServices: formState.includedText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      excludedServices: formState.excludedText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      eligibility: formState.eligibility.trim(),
      active: editingPkg ? editingPkg.active : true,
      registrationLocationId: formState.registrationLocationId,
    };

    if (editingPkg) {
      updatePackage(editingPkg.id, payload);
    } else {
      addPackage(payload);
    }
    setEditorOpen(false);
  };

  const handleSubmitEnquiry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!enquiryPkg) return;
    const targetPatientId = patientId ?? state.selectedPatientId ?? state.patients[0]?.id;
    if (!targetPatientId) return;
    submitPackageEnquiry({
      packageId: enquiryPkg.id,
      patientId: targetPatientId,
      type: enquiryType,
      preferredDate,
      notes: enquiryNotes.trim() || 'Requested schedule and package confirmation.',
    });
    setEnquiryPkg(null);
    setEnquiryNotes('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Waitless Turn Discover · Transparent Service Catalog")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Hospital Packages & Services")}
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {t("Browse surgery, maternity, diagnostics, MRI/CT, cardiac, inpatient rooms, rehab, and preventive care packages. All displayed amounts are clearly marked fictional demo estimates.")}
          </p>
        </div>

        {mode === 'admin' && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t("Add Package")}
          </button>
        )}
      </div>

      {/* Search & Category Filters */}
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-4 space-y-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#546860] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("Search maternity, MRI, cardiac, full-body checkup...")}
            className="w-full pl-9 pr-3 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              selectedCategory === 'ALL'
                ? 'bg-[#0F7655] text-white'
                : 'bg-[#F6F9F7] text-[#546860] hover:text-[#10211B]'
            }`}
          >
            {t("All Categories (")}{state.packages.filter((p) => mode === 'admin' || p.active).length})
          </button>
          {ALL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                selectedCategory === cat
                  ? 'bg-[#0F7655] text-white'
                  : 'bg-[#F6F9F7] text-[#546860] hover:text-[#10211B]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Package Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {visiblePackages.map((pkg) => {
          const dept = state.departments.find((d) => d.id === pkg.departmentId);
          return (
            <div
              key={pkg.id}
              className="bg-white border border-[#DCE5E0] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0F7655]">
                      {pkg.category} · {dept?.name ?? 'Hospital Service'}
                    </p>
                    <h3 className="text-lg font-bold text-[#10211B] mt-0.5">{pkg.name}</h3>
                  </div>
                  {mode === 'admin' && <StatusLabel status={pkg.active ? 'active' : 'inactive'} />}
                </div>

                <p className="text-sm text-[#546860]">{pkg.description}</p>

                <div className="py-2.5 px-3.5 bg-[#F6F9F7] border border-[#E5ECE8] rounded-lg flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-base font-bold text-[#0F7655] tabular-nums">
                    {pkg.priceDisplayDemo}
                  </span>
                  <span className="text-[11px] text-[#546860]">{t("Demo estimate only")}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                  <div>
                    <p className="font-semibold text-[#10211B] mb-1.5 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0F7655]" />
                      {t("Included Services")}
                    </p>
                    <ul className="space-y-1 text-[#546860]">
                      {pkg.includedServices.map((inc, idx) => (
                        <li key={idx}>• {inc}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-[#10211B] mb-1.5 flex items-center gap-1">
                      <XCircle className="w-3.5 h-3.5 text-[#B45309]" />
                      {t("Excluded / Notes")}
                    </p>
                    <ul className="space-y-1 text-[#546860]">
                      {pkg.excludedServices.map((exc, idx) => (
                        <li key={idx}>• {exc}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <p className="text-xs text-[#546860] pt-1 border-t border-[#EDF2EF]">
                  <strong className="text-[#10211B]">{t("Eligibility:")}</strong> {pkg.eligibility}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E5ECE8]">
                {onNavigateToLocation ? (
                  <button
                    type="button"
                    onClick={() => onNavigateToLocation(pkg.registrationLocationId)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F7655] hover:underline"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {t("Directions to Registration Desk")}
                  </button>
                ) : (
                  <span className="text-xs text-[#546860]">{activeBranch.name}</span>
                )}

                {mode === 'patient' ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEnquiryPkg(pkg);
                        setEnquiryType('enquiry');
                      }}
                      className="px-3.5 py-2 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#10211B] hover:bg-[#F6F9F7]"
                    >
                      {t("Enquire")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEnquiryPkg(pkg);
                        setEnquiryType('booking');
                      }}
                      className="px-3.5 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
                    >
                      {t("Request Booking")}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(pkg)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#10211B] hover:bg-[#F6F9F7]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {t("Edit")}
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePackageActive(pkg.id)}
                      className="px-3 py-1.5 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#546860] hover:text-[#10211B]"
                    >
                      {pkg.active ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Enquiries & Bookings Log */}
      {myEnquiries.length > 0 && (
        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#0F7655]" />
              {mode === 'admin' ? 'Recent Package Enquiries & Bookings' : 'My Package Requests'}
            </h2>
            <span className="text-xs text-[#546860] tabular-nums">{myEnquiries.length} {t("total")}</span>
          </div>
          <div className="divide-y divide-[#EDF2EF]">
            {myEnquiries.map((enq) => (
              <div key={enq.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-semibold text-[#10211B]">
                    {enq.packageName}{' '}
                    <span className="text-xs font-normal text-[#546860] capitalize">
                      ({enq.type})
                    </span>
                  </p>
                  <p className="text-xs text-[#546860] mt-0.5">
                    {mode === 'admin' ? `${enq.patientName} · ` : ''}{t("Preferred date:")}{' '} {enq.preferredDate} · {enq.notes}
                  </p>
                </div>
                <StatusLabel status={enq.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Patient Enquiry / Booking Modal */}
      <Modal
        open={Boolean(enquiryPkg)}
        onClose={() => setEnquiryPkg(null)}
        title={enquiryType === 'booking' ? 'Request Package Booking' : 'Send Package Enquiry'}
        subtitle={enquiryPkg?.name}
        maxWidth="md"
      >
        <form onSubmit={handleSubmitEnquiry} className="space-y-4">
          <div className="p-3 rounded-lg bg-[#F6F9F7] border border-[#E5ECE8] text-xs text-[#546860]">
            {t("Estimate:")}{' '} <strong className="text-[#0F7655]">{enquiryPkg?.priceDisplayDemo}</strong>{t(". A hospital care coordinator will confirm eligibility and scheduling.")}
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              {t("Preferred Date")}
            </label>
            <input
              type="date"
              required
              value={preferredDate}
              onChange={(e) => setPreferredDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              {t("Questions or Scheduling Notes")}
            </label>
            <textarea
              rows={3}
              value={enquiryNotes}
              onChange={(e) => setEnquiryNotes(e.target.value)}
              placeholder={t("e.g. Morning fasting slot preferred, or request room upgrade details...")}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEnquiryPkg(null)}
              className="px-4 py-2 text-sm font-medium text-[#546860] hover:text-[#10211B]"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
            >
              {enquiryType === 'booking' ? 'Submit Booking Request' : 'Submit Enquiry'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Admin Add/Edit Package Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingPkg ? 'Edit Hospital Package' : 'Add New Hospital Package'}
        subtitle={t("Changes immediately reflect across the Patient Discover portal.")}
      >
        <form onSubmit={handleSavePackage} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Package Name")}
              </label>
              <input
                type="text"
                required
                value={formState.name}
                onChange={(e) => setFormState((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Category")}</label>
              <select
                value={formState.category}
                onChange={(e) =>
                  setFormState((p) => ({ ...p, category: e.target.value as PackageCategory }))
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {ALL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Department")}
              </label>
              <select
                value={formState.departmentId}
                onChange={(e) => setFormState((p) => ({ ...p, departmentId: e.target.value }))}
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
                {t("Demo Pricing Label")}
              </label>
              <input
                type="text"
                required
                value={formState.priceDisplayDemo}
                onChange={(e) =>
                  setFormState((p) => ({ ...p, priceDisplayDemo: e.target.value }))
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Description")}</label>
            <textarea
              rows={2}
              required
              value={formState.description}
              onChange={(e) => setFormState((p) => ({ ...p, description: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Included Services (one per line)")}
              </label>
              <textarea
                rows={4}
                value={formState.includedText}
                onChange={(e) => setFormState((p) => ({ ...p, includedText: e.target.value }))}
                className="w-full px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Excluded Services (one per line)")}
              </label>
              <textarea
                rows={4}
                value={formState.excludedText}
                onChange={(e) => setFormState((p) => ({ ...p, excludedText: e.target.value }))}
                className="w-full px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              {t("Eligibility & Preparation Notes")}
            </label>
            <input
              type="text"
              value={formState.eligibility}
              onChange={(e) => setFormState((p) => ({ ...p, eligibility: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860]"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
            >
              <Package className="w-4 h-4" />
              {editingPkg ? 'Save Changes' : 'Publish Package'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
