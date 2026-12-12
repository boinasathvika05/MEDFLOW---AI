import React, { useMemo, useState } from 'react';
import { Bell, CheckCheck, Megaphone, Send } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { NotificationCategory, NotificationType } from '../../types/mediflow';
import { formatRelativeTime, formatTimeShort } from '../../utils/queueCalculations';
import { StatusLabel } from '../shared/UIPrimitives';
import { t } from '../../i18n';

const TYPE_LABELS: Record<NotificationType, string> = {
  'appointment-confirmation': 'Appointment Confirmation',
  'patient-checkin': 'Reception Check-in Activated',
  'queue-position-updated': 'Queue Position Updated',
  'five-ahead': 'Five Patients Ahead',
  'three-ahead': 'Three Patients Ahead',
  'two-ahead': 'Two Patients Ahead',
  'one-ahead': 'One Patient Ahead',
  'your-turn': 'Patient Called / Your Turn',
  'consultation-started': 'Consultation Started',
  'doctor-delay': 'Doctor Delay',
  'wait-estimate-updated': 'Wait Estimate Updated',
  'appointment-cancellation': 'Appointment Cancellation',
  'queue-paused': 'Queue Paused',
  'queue-resumed': 'Queue Resumed',
  'consultation-completed': 'Consultation Completed',
  'admission-update': 'Admission Update',
  'discharge-update': 'Discharge Update',
  'lab-report-ready': 'Lab Report Ready',
  'pharmacy-order-update': 'Pharmacy Order Update',
  'package-enquiry': 'Package Enquiry / Booking',
  'hospital-announcement': 'Hospital Announcement / Promotion',
  'document-access-requested': 'Document Access Requested',
  'document-access-approved': 'Document Access Approved',
  'document-access-rejected': 'Document Access Rejected',
  'document-access-revoked': 'Document Access Revoked',
  'document-uploaded': 'Medical Document Uploaded',
};

const CATEGORIES: Array<{ id: 'all' | NotificationCategory; label: string }> = [
  { id: 'all', label: t("All Categories") },
  { id: 'appointment', label: t("Appointments") },
  { id: 'checkin', label: t("Check-in") },
  { id: 'queue', label: t("Queue") },
  { id: 'delay', label: t("Delays") },
  { id: 'consultation', label: t("Consultation") },
  { id: 'admission', label: t("Admissions") },
  { id: 'discharge', label: t("Discharge") },
  { id: 'laboratory', label: t("Laboratory") },
  { id: 'pharmacy', label: t("Pharmacy") },
  { id: 'package', label: t("Packages") },
  { id: 'medical-records', label: t("Medical Records") },
  { id: 'promotion', label: t("Promotions") },
  { id: 'announcement', label: t("Announcements") },
];

type PatientFilterGroup = 'all' | 'queue-updates' | 'appointments' | 'promotions' | 'records-orders';

const PATIENT_GROUP_TABS: Array<{
  id: PatientFilterGroup;
  label: string;
  categories?: NotificationCategory[];
}> = [
  { id: 'all', label: t("All") },
  {
    id: 'queue-updates',
    label: t("Queue Updates"),
    categories: ['queue', 'checkin', 'delay', 'consultation'],
  },
  { id: 'appointments', label: t("Appointments"), categories: ['appointment'] },
  {
    id: 'promotions',
    label: t("Promotions & Announcements"),
    categories: ['promotion', 'announcement', 'package'],
  },
  {
    id: 'records-orders',
    label: t("Records & Orders"),
    categories: ['laboratory', 'pharmacy', 'medical-records', 'admission', 'discharge'],
  },
];

export const NotificationsModule: React.FC<{
  filterPatientId?: string;
  filterDoctorId?: string;
  filterBranchId?: string;
  filterCategory?: NotificationCategory;
  allowedCategories?: NotificationCategory[];
  filterRecipientRole?: 'pharmacist' | 'receptionist';
  hideSimulator?: boolean;
  titleOverride?: string;
  compactHeader?: boolean;
}> = ({
  filterPatientId,
  filterDoctorId,
  filterBranchId,
  filterCategory,
  allowedCategories,
  filterRecipientRole,
  hideSimulator = false,
  titleOverride,
  compactHeader = false,
}) => {
  const {
    state,
    markNotificationRead,
    markAllNotificationsRead,
    triggerDemoNotification,
  } = useMediFlow();

  const [category, setCategory] = useState<'all' | NotificationCategory>(filterCategory ?? 'all');
  const [patientGroup, setPatientGroup] = useState<PatientFilterGroup>('all');
  const [simType, setSimType] = useState<NotificationType>('three-ahead');

  const isPatientView = Boolean(filterPatientId) && !filterCategory;

  const visibleCategoryTabs = useMemo(() => {
    if (filterCategory) {
      return CATEGORIES.filter((c) => c.id === filterCategory);
    }
    if (allowedCategories && allowedCategories.length > 0) {
      return [
        { id: 'all' as const, label: `All (${allowedCategories.length} Categories)` },
        ...CATEGORIES.filter((c) => c.id !== 'all' && allowedCategories.includes(c.id)),
      ];
    }
    return CATEGORIES;
  }, [filterCategory, allowedCategories]);

  const items = useMemo(() => {
    const activePatientGroupDef = PATIENT_GROUP_TABS.find((g) => g.id === patientGroup);

    return state.notifications.filter((n) => {
      if (filterPatientId) {
        // Strict patient isolation: a patient ONLY sees their own patient-targeted notifications
        const isOwnPatientAlert =
          n.patientId === filterPatientId &&
          (n.recipientRole === 'patient' || n.recipientRole === 'all');
        if (!isOwnPatientAlert) return false;
      }
      if (filterDoctorId) {
        if (n.doctorId !== filterDoctorId) return false;
      }
      if (filterBranchId) {
        if (n.branchId && n.branchId !== filterBranchId) return false;
      }
      if (filterRecipientRole) {
        if (n.recipientRole !== filterRecipientRole && n.recipientRole !== 'all') return false;
      }
      if (filterCategory && n.category !== filterCategory) return false;
      if (allowedCategories && allowedCategories.length > 0 && !allowedCategories.includes(n.category)) {
        return false;
      }
      if (isPatientView) {
        if (
          activePatientGroupDef?.categories &&
          !activePatientGroupDef.categories.includes(n.category)
        ) {
          return false;
        }
      } else if (!filterCategory && category !== 'all' && n.category !== category) {
        return false;
      }
      return true;
    });
  }, [
    state.notifications,
    filterPatientId,
    filterDoctorId,
    filterBranchId,
    filterRecipientRole,
    filterCategory,
    allowedCategories,
    isPatientView,
    patientGroup,
    category,
  ]);

  const unreadCount = items.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
            {t("Real-Time In-App Notification Stream · Automatically Deduplicated")}
          </p>
          <h1 className="text-2xl font-display font-bold tracking-tight text-[#0F172A] mt-0.5">
            {titleOverride ?? (compactHeader ? 'Notifications' : 'Notification Centre')}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {t("Clinical queue alerts and appointment updates stay strictly separated from promotional hospital announcements.")}
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            markAllNotificationsRead({
              patientId: filterPatientId,
              doctorId: filterDoctorId,
              branchId: filterBranchId,
              category: filterCategory,
              allowedCategories,
              recipientRole: filterRecipientRole,
            })
          }
          disabled={unreadCount === 0}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#2563EB] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-45 rounded-xl whitespace-nowrap shrink-0 transition-colors"
        >
          <CheckCheck className="w-4 h-4" />
          {t("Mark All Read (")}{unreadCount})
        </button>
      </div>

      {/* Category Filter + Staff Simulator */}
      {(isPatientView || visibleCategoryTabs.length > 1 || (!filterPatientId && !hideSimulator)) && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
          {isPatientView ? (
            <div className="flex flex-wrap gap-1.5">
              {PATIENT_GROUP_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPatientGroup(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-xl transition-colors whitespace-nowrap ${
                    patientGroup === tab.id
                      ? 'bg-[#2563EB] text-white font-semibold shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:text-[#0F172A] hover:bg-slate-200/70'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            visibleCategoryTabs.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {visibleCategoryTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategory(tab.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-xl transition-colors whitespace-nowrap ${
                      category === tab.id
                        ? 'bg-[#2563EB] text-white font-semibold'
                        : 'bg-slate-100 text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )
          )}

          {!filterPatientId && !hideSimulator && (
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
              <span className="text-xs font-semibold text-slate-600">{t("Test Alert Trigger:")}</span>
              <select
                value={simType}
                onChange={(e) => setSimType(e.target.value as NotificationType)}
                aria-label={t("Notification type to simulate")}
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A]"
              >
                {Object.entries(TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => triggerDemoNotification(simType, filterDoctorId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white mf-btn-primary rounded-xl whitespace-nowrap transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                {t("Simulate Alert")}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Notifications Feed */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-xs">
        {items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {t("No notifications in this category yet.")}
          </div>
        ) : (
          items.map((n) => {
            const isPromo = n.category === 'promotion' || n.category === 'announcement';
            const Icon = isPromo ? Megaphone : Bell;
            return (
              <div
                key={n.id}
                onClick={() => !n.read && markNotificationRead(n.id)}
                className={`px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors cursor-pointer ${
                  n.read
                    ? 'bg-white hover:bg-slate-50/80'
                    : isPromo
                      ? 'bg-[#F5F3FF]/60 hover:bg-[#F5F3FF]'
                      : 'bg-[#EFF6FF]/65 hover:bg-[#EFF6FF]'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      n.category === 'delay'
                        ? 'bg-amber-50 text-[#D97706]'
                        : n.type === 'appointment-cancellation'
                          ? 'bg-red-50 text-[#DC2626]'
                          : isPromo
                            ? 'bg-purple-50 text-[#7C3AED]'
                            : n.type === 'your-turn'
                              ? 'bg-emerald-50 text-[#16A34A]'
                              : 'bg-[#EFF6FF] text-[#2563EB]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span className="font-semibold text-[#0F172A] text-sm">{n.title}</span>
                      <span aria-hidden="true">·</span>
                      <StatusLabel status={n.category} />
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[#2563EB]">{n.channel}</span>
                    </div>
                    <p className="text-sm text-slate-600 mt-1 leading-relaxed">{n.message}</p>
                    {(n.doctorName || n.hospitalName || n.tokenNumber || n.appointmentId || n.visitId) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                        {n.doctorName && (
                          <span className="font-medium text-slate-700">{n.doctorName}</span>
                        )}
                        {n.hospitalName && (
                          <>
                            {n.doctorName && <span aria-hidden="true">·</span>}
                            <span>
                              {n.hospitalName}
                              {n.branchName ? ` — ${n.branchName}` : ''}
                            </span>
                          </>
                        )}
                        {n.tokenNumber && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-semibold text-[#2563EB]">
                              {t("Token")}{' '} {n.tokenNumber}
                            </span>
                          </>
                        )}
                        {(n.appointmentId || n.visitId) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {t("Ref")}{' '} {n.appointmentId ?? n.visitId}
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-left sm:text-right shrink-0 pl-11 sm:pl-0">
                  <div className="text-xs font-mono text-slate-500 tabular-nums">
                    {formatTimeShort(n.createdAt)} · {formatRelativeTime(n.createdAt)}
                  </div>
                  <div
                    className={`text-xs font-medium mt-0.5 ${
                      n.read ? 'text-slate-400' : 'text-[#2563EB] font-semibold'
                    }`}
                  >
                    {n.read ? 'Read' : 'Unread'}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
