import React, { useState } from 'react';
import { ArrowRight, Calendar, Megaphone, Sparkles } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { getAuthorizedPatientPromotions } from '../../services/onboardingEngine';
import { PatientTab, PromotionCategory } from '../../types/mediflow';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import { t } from '../../i18n';

interface PatientPromotionsSectionProps {
  hospitalId: string;
  branchId?: string;
  onNavigateTab: (tab: PatientTab) => void;
  compact?: boolean;
}

const CATEGORY_META: Record<PromotionCategory, { label: string; accent: string }> = {
  'preventive-campaign': { label: t("Preventive Care"), accent: 'text-[#16A34A]' },
  'health-package': { label: t("Health Package"), accent: 'text-[#2563EB]' },
  'department-awareness': { label: t("Hospital Service"), accent: 'text-[#7C3AED]' },
  'hospital-announcement': { label: t("Hospital Update"), accent: 'text-[#D97706]' },
};

const PromotionBannerImage: React.FC<{ src?: string; title: string }> = ({ src, title }) => {
  const [failed, setFailed] = useState(false);
  const safeSrc = sanitizeDisplayUrl(src);

  if (!safeSrc || failed) {
    return (
      <div className="w-full h-36 bg-gradient-to-br from-[#EFF6FF] via-[#DBEAFE] to-[#BFDBFE] flex items-center justify-center px-4 text-center">
        <div className="flex flex-col items-center gap-1.5 text-[#1D4ED8]">
          <Sparkles className="w-6 h-6" />
          <span className="text-xs font-semibold line-clamp-1">{title}</span>
        </div>
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={title}
      onError={() => setFailed(true)}
      className="w-full h-36 object-cover"
    />
  );
};

export const PatientPromotionsSection: React.FC<PatientPromotionsSectionProps> = ({
  hospitalId,
  branchId,
  onNavigateTab,
  compact = false,
}) => {
  const { state } = useMediFlow();
  const promotions = getAuthorizedPatientPromotions(state, hospitalId, branchId);

  if (promotions.length === 0) return null;

  const visibleList = compact ? promotions.slice(0, 3) : promotions;

  return (
    <section aria-label={t("Hospital Health Campaigns and Announcements")} className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
            <Megaphone className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#0F172A]">
              {t("Health Campaigns & Hospital Announcements")}
            </h2>
            <p className="text-xs text-[#64748B]">
              {t("Informational wellness offers from your registered hospital — kept separate from clinical queue alerts.")}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {visibleList.map((promo) => {
          const meta = CATEGORY_META[promo.category] ?? CATEGORY_META['hospital-announcement'];
          return (
            <article
              key={promo.id}
              className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col hover:border-[#BFDBFE] transition-colors"
            >
              <PromotionBannerImage src={promo.imageUrl} title={promo.title} />
              <div className="p-4 flex-1 flex flex-col">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className={`font-semibold ${meta.accent}`}>{meta.label}</span>
                  <span className="text-[#94A3B8] inline-flex items-center gap-1 tabular-nums">
                    <Calendar className="w-3 h-3" />
                    {t("Until")}{' '} {promo.validUntil}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-[#0F172A] mt-1.5 leading-snug">
                  {promo.title}
                </h3>
                <p className="text-xs text-[#475569] mt-1.5 leading-relaxed flex-1">
                  {promo.description}
                </p>
                <div className="mt-4 pt-3 border-t border-[#F1F5F9]">
                  <button
                    type="button"
                    onClick={() => onNavigateTab(promo.ctaTargetTab || 'packages')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
                  >
                    {promo.ctaLabel || 'Explore Details'}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
