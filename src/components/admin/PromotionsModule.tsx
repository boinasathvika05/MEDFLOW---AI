import React, { useMemo, useState } from 'react';
import { Calendar, Megaphone, Plus, Trash2 } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import { PatientTab, PromotionCategory } from '../../types/mediflow';
import { getOffsetDateISO, getTodayISO } from '../../data/seedData';
import { Button, Card, EmptyState, Modal, StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

const PRESET_BANNERS = [
  {
    label: t("Cardiac Screening Banner"),
    url: '/src/assets/images/promo_cardiac_screening_1796199939243.jpg',
  },
  {
    label: t("Maternity & Family Care Banner"),
    url: '/src/assets/images/promo_maternity_care_1796199940477.jpg',
  },
  {
    label: t("Preventive Wellness Banner"),
    url: '/src/assets/images/promo_preventive_wellness_1796199940935.jpg',
  },
];

export const PromotionsModule: React.FC = () => {
  const {
    state,
    activeHospital,
    createHospitalPromotion,
    toggleHospitalPromotion,
    deleteHospitalPromotion,
  } = useMediFlow();

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    branchId: '',
    title: '',
    description: '',
    category: 'preventive-campaign' as PromotionCategory,
    imageUrl: PRESET_BANNERS[0].url,
    ctaLabel: 'Explore Health Packages',
    ctaTargetTab: 'packages' as PatientTab,
    validFrom: getTodayISO(),
    validUntil: getOffsetDateISO(45),
  });

  const scopedPromotions = useMemo(
    () => state.hospitalPromotions.filter((p) => p.hospitalId === activeHospital.id),
    [state.hospitalPromotions, activeHospital.id]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = createHospitalPromotion({
      hospitalId: activeHospital.id,
      branchId: form.branchId || undefined,
      title: form.title,
      description: form.description,
      category: form.category,
      imageUrl: form.imageUrl,
      ctaLabel: form.ctaLabel,
      ctaTargetTab: form.ctaTargetTab,
      validFrom: form.validFrom,
      validUntil: form.validUntil,
    });
    if (res.ok) {
      setShowCreate(false);
      setForm({
        branchId: '',
        title: '',
        description: '',
        category: 'preventive-campaign',
        imageUrl: PRESET_BANNERS[0].url,
        ctaLabel: 'Explore Health Packages',
        ctaTargetTab: 'packages',
        validFrom: getTodayISO(),
        validUntil: getOffsetDateISO(45),
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A]">{t("Hospital Promotions & Announcements")}</h1>
          <p className="text-sm text-[#64748B]">
            {t("Publish preventive health checkups, wellness campaigns, and branch notices for")}{' '}
            <span className="font-semibold text-[#0F172A]">{activeHospital.name}</span>{t(". Shown separately from urgent clinical queue alerts.")}
          </p>
        </div>
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="w-4 h-4" />
          {t("New Campaign")}
        </Button>
      </div>

      {scopedPromotions.length === 0 ? (
        <EmptyState
          title={t("No active promotions")}
          description={t("Create preventive health campaigns or hospital announcements for patients registered at this hospital.")}
          actionLabel="Create First Campaign"
          onAction={() => setShowCreate(true)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {scopedPromotions.map((promo) => {
            const branch = promo.branchId
              ? activeHospital.branches.find((b) => b.id === promo.branchId)?.name
              : 'All Hospital Branches';
            return (
              <Card key={promo.id} padded={false} className="overflow-hidden flex flex-col">
                {sanitizeDisplayUrl(promo.imageUrl) && (
                  <img
                    src={sanitizeDisplayUrl(promo.imageUrl)}
                    alt={promo.title}
                    className="w-full h-36 object-cover border-b border-[#E2E8F0]"
                  />
                )}
                <div className="p-4 flex-1 flex flex-col">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#2563EB] capitalize">
                      {promo.category.replace(/-/g, ' ')}
                    </span>
                    <StatusLabel status={promo.active ? 'active' : 'paused'} />
                  </div>
                  <h3 className="text-sm font-bold text-[#0F172A] mt-1.5">{promo.title}</h3>
                  <p className="text-xs text-[#475569] mt-1 flex-1">{promo.description}</p>
                  <div className="mt-3 pt-3 border-t border-[#F1F5F9] space-y-2 text-xs text-[#64748B]">
                    <div className="flex items-center justify-between">
                      <span>{t("Audience:")}{' '} {branch}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Calendar className="w-3 h-3" />
                        {promo.validFrom} – {promo.validUntil}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => toggleHospitalPromotion(promo.id, !promo.active)}
                      >
                        {promo.active ? 'Pause' : 'Activate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteHospitalPromotion(promo.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[#DC2626]" />
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title={t("Publish Hospital Campaign or Announcement")}
        subtitle={`Scoped strictly to ${activeHospital.name}`}
        maxWidth="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Title *")}</label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder={t("e.g. Winter Preventive Flu & Cardiac Screening")}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Category")}</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as PromotionCategory })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
              >
                <option value="preventive-campaign">{t("Preventive Care Campaign")}</option>
                <option value="health-package">{t("Health Package Promotion")}</option>
                <option value="department-awareness">{t("Department Service Awareness")}</option>
                <option value="hospital-announcement">{t("Hospital Announcement")}</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Branch Scope")}</label>
              <select
                value={form.branchId}
                onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
              >
                <option value="">{t("All Branches of")}{' '} {activeHospital.name}</option>
                {activeHospital.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Description *")}</label>
              <textarea
                required
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Valid From")}</label>
              <input
                type="date"
                value={form.validFrom}
                onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Valid Until")}</label>
              <input
                type="date"
                value={form.validUntil}
                onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("Banner Visual")}</label>
              <select
                value={form.imageUrl}
                onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
              >
                {PRESET_BANNERS.map((b) => (
                  <option key={b.url} value={b.url}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#0F172A] block mb-1">{t("CTA Destination")}</label>
              <select
                value={form.ctaTargetTab}
                onChange={(e) => setForm({ ...form, ctaTargetTab: e.target.value as PatientTab })}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[#CBD5E1] bg-white"
              >
                <option value="packages">{t("Health Packages")}</option>
                <option value="booking">{t("Book Appointment")}</option>
                <option value="doctors">{t("Doctors Directory")}</option>
                <option value="departments">{t("Departments")}</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <Button variant="outline" onClick={() => setShowCreate(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit">
              <Megaphone className="w-4 h-4" />
              {t("Publish Campaign")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
