import React, { useMemo, useState } from 'react';
import { Bell, CheckCheck, Send } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { NotificationCategory, NotificationType } from '../../types/mediflow';
import { formatRelativeTime, formatTimeShort } from '../../utils/queueCalculations';
import { StatusLabel } from '../shared/UIPrimitives';

const TYPE_LABELS: Record<NotificationType, string> = {
  'appointment-confirmation': 'Appointment Confirmation',
  'patient-checkin': 'Reception Check-in Activated',
  'queue-position-updated': 'Queue Position Updated',
  'five-ahead': 'Five Patients Ahead',
  'three-ahead': 'Three Patients Ahead',
  'two-ahead': 'Two Patients Ahead',
  'one-ahead': 'One Patient Ahead',
  'your-turn': 'Patient Called / Your Turn',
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
  'document-access-requested': 'Document Access Requested',
  'document-access-approved': 'Document Access Approved',
  'document-access-rejected': 'Document Access Rejected',
  'document-access-revoked': 'Document Access Revoked',
  'document-uploaded': 'Medical Document Uploaded',
};

const CATEGORIES: Array<{ id: 'all' | NotificationCategory; label: string }> = [
  { id: 'all', label: 'All (11 Categories)' },
  { id: 'appointment', label: 'Appointments' },
  { id: 'checkin', label: 'Check-in' },
  { id: 'queue', label: 'Queue' },
  { id: 'delay', label: 'Delays' },
  { id: 'consultation', label: 'Consultation' },
  { id: 'admission', label: 'Admissions' },
  { id: 'discharge', label: 'Discharge' },
  { id: 'laboratory', label: 'Laboratory' },
  { id: 'pharmacy', label: 'Pharmacy' },
  { id: 'package', label: 'Packages' },
  { id: 'medical-records', label: 'Medical Records' },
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
  const [simType, setSimType] = useState<NotificationType>('three-ahead');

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
      if (!filterCategory && category !== 'all' && n.category !== category) return false;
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
    category,
  ]);

  const unreadCount = items.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#546860]">
            Simulated SMS / WhatsApp / App Push / Email Stream (DEMO) · Deduplicated automatically · No real external messages dispatched
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
            {titleOverride ?? (compactHeader ? 'Notifications (Simulated)' : 'Notification Centre')}
          </h1>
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
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] disabled:opacity-45 rounded-lg whitespace-nowrap shrink-0"
        >
          <CheckCheck className="w-4 h-4" />
          Mark All Read ({unreadCount})
        </button>
      </div>

      {/* Category Filter + Simulator */}
      {(visibleCategoryTabs.length > 1 || (!filterPatientId && !hideSimulator)) && (
        <div className="bg-white border border-[#E2EAE6] rounded-xl p-4 space-y-3">
          {visibleCategoryTabs.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {visibleCategoryTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    category === tab.id
                      ? 'bg-[#0F7655] text-white font-semibold'
                      : 'bg-[#F6F9F7] text-[#546860] hover:text-[#10211B]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {!filterPatientId && !hideSimulator && (
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#EDF2EF]">
              <span className="text-xs font-semibold text-[#546860]">Test Alert Trigger:</span>
              <select
                value={simType}
                onChange={(e) => setSimType(e.target.value as NotificationType)}
                aria-label="Notification type to simulate"
                className="px-3 py-1.5 text-xs bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg text-[#10211B]"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                Simulate Alert
              </button>
            </div>
          )}
        </div>
      )}

      {/* Notifications Feed */}
      <div className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden divide-y divide-[#ECF2EE]">
        {items.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#546860]">
            No simulated notifications in this category yet.
          </div>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              onClick={() => !n.read && markNotificationRead(n.id)}
              className={`px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors cursor-pointer ${
                n.read ? 'bg-white hover:bg-[#FAFDFB]' : 'bg-[#F3FAF7] hover:bg-[#EAF6F1]'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <Bell
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    n.category === 'delay'
                      ? 'text-[#B45309]'
                      : n.type === 'appointment-cancellation'
                        ? 'text-[#B91C1C]'
                        : 'text-[#0F7655]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#546860]">
                    <span className="font-semibold text-[#10211B] text-sm">{n.title}</span>
                    <span aria-hidden="true">·</span>
                    <StatusLabel status={n.category} />
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#0F7655]">{n.channel}</span>
                  </div>
                  <p className="text-sm text-[#3C5048] mt-1 leading-relaxed">{n.message}</p>
                  {(n.doctorName || n.hospitalName || n.tokenNumber || n.appointmentId || n.visitId) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#647870]">
                      {n.doctorName && (
                        <span className="font-medium text-[#3C5048]">{n.doctorName}</span>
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
                          <span className="font-mono font-semibold text-[#0F7655]">
                            Token {n.tokenNumber}
                          </span>
                        </>
                      )}
                      {(n.appointmentId || n.visitId) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            Ref {n.appointmentId ?? n.visitId}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="text-left sm:text-right shrink-0 pl-7 sm:pl-0">
                <div className="text-xs font-mono text-[#647870] tabular-nums">
                  {formatTimeShort(n.createdAt)} · {formatRelativeTime(n.createdAt)}
                </div>
                <div
                  className={`text-xs font-medium mt-0.5 ${
                    n.read ? 'text-[#647870]' : 'text-[#0F7655] font-semibold'
                  }`}
                >
                  {n.read ? 'Read' : 'Unread'}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
