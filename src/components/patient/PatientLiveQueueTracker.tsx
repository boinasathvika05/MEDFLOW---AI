import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  ListOrdered,
  MapPin,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useMediFlow } from '../../context/MediFlowContext';
import { AnonymizedQueueTokenItem, PatientTab } from '../../types/mediflow';
import {
  getAuthorizedPatientQueueView,
  QUEUE_APPROACHING_MESSAGE,
  QUEUE_CALLED_MESSAGE,
} from '../../services/queueEngine';
import { formatRelativeTime, formatTimeShort } from '../../utils/queueCalculations';
import { DoctorAvatar, StatusLabel } from '../shared/UIPrimitives';
import { Confetti } from '../ui/Confetti';
import { t } from '../../i18n';

interface PatientLiveQueueTrackerProps {
  onNavigateTab: (tab: PatientTab) => void;
  onNavigateToLocation: (locationId: string) => void;
}

function getTokenStateBadge(item: AnonymizedQueueTokenItem): {
  label: string;
  textClass: string;
  rowClass: string;
} {
  if (item.isCurrentPatient) {
    if (item.status === 'in-consultation') {
      return {
        label: t("In Consultation (You)"),
        textClass: 'text-[#15803D] font-bold',
        rowClass: 'bg-[#F0FDF4] border-[#86EFAC]',
      };
    }
    if (item.status === 'called') {
      return {
        label: t("Called Now (You)"),
        textClass: 'text-[#1D4ED8] font-bold',
        rowClass: 'bg-[#EFF6FF] border-[#60A5FA]',
      };
    }
    return {
      label: item.status === 'next' ? 'Next · In Queue (You)' : 'In Queue (You)',
      textClass: 'text-[#2563EB] font-bold',
      rowClass: 'bg-[#EFF6FF] border-[#93C5FD]',
    };
  }

  switch (item.status) {
    case 'in-consultation':
      return {
        label: t("In Consultation"),
        textClass: 'text-[#16A34A] font-semibold',
        rowClass: 'bg-white border-slate-200',
      };
    case 'called':
      return {
        label: t("Called"),
        textClass: 'text-[#2563EB] font-semibold',
        rowClass: 'bg-white border-slate-200',
      };
    case 'next':
      return {
        label: t("Next"),
        textClass: 'text-[#D97706] font-semibold',
        rowClass: 'bg-white border-slate-200',
      };
    default:
      return {
        label: t("Waiting"),
        textClass: 'text-slate-500 font-medium',
        rowClass: 'bg-white border-slate-200',
      };
  }
}

export const PatientLiveQueueTracker: React.FC<PatientLiveQueueTrackerProps> = ({
  onNavigateTab,
  onNavigateToLocation,
}) => {
  const { state, session, markNotificationRead, syncLiveQueue } = useMediFlow();
  const prefersReducedMotion = useReducedMotion();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [tickNow, setTickNow] = useState(() => Date.now());

  // Keep relative timestamps and dynamic elapsed consultation estimates fresh
  useEffect(() => {
    const id = window.setInterval(() => { setTickNow(Date.now()); syncLiveQueue(); }, 30_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const authResult = useMemo(
    () => getAuthorizedPatientQueueView(state, session, undefined, tickNow),
    [state, session, tickNow]
  );

  const view = authResult.view;

  // Celebrate once per queue entry when it is this patient's turn
  const celebratedEntryRef = useRef<string | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (view?.calloutType === 'called' && celebratedEntryRef.current !== view.entryId) {
      celebratedEntryRef.current = view.entryId;
      setCelebrate(true);
      const t = window.setTimeout(() => setCelebrate(false), 4000);
      return () => window.clearTimeout(t);
    }
  }, [view?.calloutType, view?.entryId]);

  // Strictly scoped queue notifications for this patient only (never admin-only, promo, or other patients' alerts)
  const patientQueueNotifications = useMemo(() => {
    if (!view) return [];
    return state.notifications
      .filter(
        (n) =>
          n.patientId === view.patientId &&
          (n.recipientRole === 'patient' || n.recipientRole === 'all') &&
          (n.category === 'queue' ||
            n.category === 'checkin' ||
            n.category === 'delay' ||
            n.category === 'consultation')
      )
      .slice(0, 8);
  }, [state.notifications, view]);

  const deptLocation = useMemo(() => {
    if (!view) return null;
    return state.campusLocations.find((l) => l.departmentId === view.departmentId) ?? null;
  }, [state.campusLocations, view]);

  const handleManualSync = () => {
    syncLiveQueue();
    setIsRefreshing(true);
    setTickNow(Date.now());
    window.setTimeout(() => setIsRefreshing(false), 320);
  };

  if (!authResult.authorized) {
    return (
      <div className="bg-white border border-red-200 rounded-2xl p-8 text-center space-y-3 shadow-xs">
        <AlertCircle className="w-8 h-8 text-[#DC2626] mx-auto" />
        <h2 className="text-base font-bold text-[#0F172A]">{t("Queue Access Restricted")}</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          {authResult.error ?? 'Sign in with your Patient account to track your live queue status.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
            {t("My Live Department Queue · Privacy Protected")}
          </p>
          <h1 className="text-2xl font-display font-bold text-[#0F172A] tracking-tight mt-0.5">
            {t("Live Queue Tracker")}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {t("Syncs automatically whenever reception checks patients in or your doctor advances the consultation queue.")}
          </p>
        </div>
        <button
          type="button"
          onClick={handleManualSync}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-[#2563EB] text-xs font-semibold text-[#0F172A] transition-colors self-start sm:self-auto shadow-xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#2563EB] ${isRefreshing ? 'animate-spin' : ''}`} />
          {isRefreshing ? 'Syncing…' : 'Sync Live Status'}
        </button>
      </div>

      {/* Loading skeleton while manual refresh triggers */}
      {isRefreshing && !view && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 animate-pulse">
          <div className="h-5 w-48 bg-slate-200 rounded" />
          <div className="h-14 w-36 bg-slate-200 rounded" />
          <div className="grid grid-cols-3 gap-4">
            <div className="h-16 bg-slate-100 rounded-xl" />
            <div className="h-16 bg-slate-100 rounded-xl" />
            <div className="h-16 bg-slate-100 rounded-xl" />
          </div>
        </div>
      )}

      <Confetti fire={celebrate} />

      {/* Active or Recently Completed Queue View */}
      {view ? (
        <div className="space-y-5">
          {/* Prominent Callout Banner — "It's Your Turn!" ONLY when explicitly called */}
          {view.calloutType === 'called' && (
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              role="alert"
              className="bg-gradient-to-r from-[#16A34A] to-[#15803D] text-white rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-md"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6 text-white" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-100">
                    {t("It's Your Turn! · Proceed to")}{' '} {view.roomNumber}
                  </p>
                  <p className="text-lg font-display font-bold mt-0.5">
                    {view.calloutMessage ?? QUEUE_CALLED_MESSAGE}
                  </p>
                  <p className="text-xs text-emerald-50 mt-1">
                    {t("Token")}{' '} {view.queueNumber} · {view.doctorName} · {view.departmentName} ({view.branchName})
                  </p>
                </div>
              </div>
              {deptLocation && (
                <button
                  type="button"
                  onClick={() => onNavigateToLocation(deptLocation.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-[#15803D] text-xs font-bold shrink-0 self-start sm:self-center shadow-xs hover:bg-emerald-50 transition-colors"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {t("Directions to")}{' '} {view.roomNumber}
                </button>
              )}
            </motion.div>
          )}

          {view.calloutType === 'approaching' && (
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              role="status"
              className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-2xl p-4 flex items-start gap-3"
            >
              <Bell className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#B45309]">
                  {t("Approaching Your Turn")}
                </p>
                <p className="text-sm font-semibold text-[#78350F] mt-0.5">
                  {view.calloutMessage ?? QUEUE_APPROACHING_MESSAGE}
                </p>
              </div>
            </motion.div>
          )}

          {view.calloutType === 'paused' && (
            <div
              role="status"
              className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-2xl p-4 flex items-start gap-3"
            >
              <PauseCircle className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#B45309]">
                  {t("Queue Temporarily Paused")}
                </p>
                <p className="text-sm font-medium text-[#78350F] mt-0.5">{view.calloutMessage}</p>
              </div>
            </div>
          )}

          {view.calloutType === 'in-consultation' && (
            <div
              role="status"
              className="bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E3A8A] rounded-2xl p-4 flex items-start gap-3"
            >
              <Stethoscope className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#2563EB]">
                  {t("In Consultation")}
                </p>
                <p className="text-sm font-semibold mt-0.5">{view.calloutMessage}</p>
              </div>
            </div>
          )}

          {view.calloutType === 'completed' && (
            <div
              role="status"
              className="bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534] rounded-2xl p-4 flex items-start gap-3"
            >
              <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#16A34A]">
                  {t("Consultation Completed")}
                </p>
                <p className="text-sm font-semibold mt-0.5">{view.calloutMessage}</p>
              </div>
            </div>
          )}

          {/* Main Hero Queue Card */}
          <motion.section
            key={`${view.entryId}-${view.extendedStatus}-${view.queuePosition}`}
            initial={prefersReducedMotion ? false : { opacity: 0.9, y: 2 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
          >
            {/* Top Context Strip: Hospital, Branch, Department Session & Timestamp */}
            <div className="px-5 sm:px-6 py-3.5 bg-[#F8FAFC] border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
                <Building2 className="w-3.5 h-3.5 text-[#2563EB]" />
                <span className="font-semibold text-[#0F172A]">{view.hospitalName}</span>
                <span className="text-slate-300">·</span>
                <span>{view.branchName}</span>
                <span className="text-slate-300">·</span>
                <span className="font-mono text-[#2563EB] font-medium">{view.sessionLabel}</span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                {t("Updated")}{' '} {formatTimeShort(view.lastUpdated)} ({formatRelativeTime(view.lastUpdated)})
              </div>
            </div>

            <div className="p-5 sm:p-6 space-y-6">
              {/* Doctor & Token Hero Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center border-b border-slate-100 pb-6">
                {/* Doctor Details + Appointment Info */}
                <div className="lg:col-span-6 space-y-4">
                  <div className="flex items-center gap-3.5">
                    <DoctorAvatar
                      name={view.doctorName}
                      avatarUrl={view.doctorAvatarUrl}
                      monogramBg={view.doctorMonogramBg}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
                        {view.departmentName}
                      </p>
                      <h2 className="text-lg font-display font-bold text-[#0F172A] truncate">
                        {view.doctorName}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {view.doctorSpecialization} · {view.roomNumber}
                        {view.departmentFloor ? ` (${view.departmentFloor})` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
                      <CalendarClock className="w-3.5 h-3.5 text-[#2563EB]" />
                      {view.appointmentTimeLabel
                        ? `${view.appointmentDate ? `${view.appointmentDate} · ` : ''}${view.appointmentTimeLabel}`
                        : `Walk-in · Checked in ${formatTimeShort(view.checkedInAt)}`}
                    </span>
                    {view.delayMinutes > 0 && (
                      <span className="font-semibold text-[#D97706]">
                        {t("· Doctor delay +")}{view.delayMinutes} {t("min (")}{view.delayReason ?? 'Schedule variance'})
                      </span>
                    )}
                    {view.delayMinutes === 0 && !view.isPaused && view.status !== 'completed' && (
                      <span className="font-semibold text-[#16A34A]">{t("· Running on schedule")}</span>
                    )}
                  </div>

                  {/* Queue Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-500">{t("Queue Progress")}</span>
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {view.progressPercent}%
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          view.calloutType === 'called' || view.status === 'completed'
                            ? 'bg-[#16A34A]'
                            : 'bg-[#2563EB]'
                        }`}
                        style={{ width: `${Math.max(8, Math.min(100, view.progressPercent))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Patient Token + 4 Key Queue Metrics */}
                <div className="lg:col-span-6 space-y-3">
                  <div className="p-4 rounded-2xl bg-[#EFF6FF] border border-[#BFDBFE] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1D4ED8]">
                        {t("Your Queue Token")}
                      </p>
                      <p className="text-4xl sm:text-5xl font-mono font-bold text-[#0F172A] tracking-tight tabular-nums mt-0.5">
                        {view.queueNumber}
                      </p>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-[11px] font-medium text-slate-500">{t("Live Status")}</p>
                      <StatusLabel
                        status={view.extendedStatus}
                        className="text-sm uppercase tracking-wide mt-0.5 block"
                      />
                      <p className="text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
                        {t("Now Serving:")}{' '} <strong className="text-[#0F172A]">{view.nowServingQueueNumber ?? 'Open'}</strong>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <p className="text-[11px] font-medium text-slate-500">{t("Position")}</p>
                      <p className="text-xl font-mono font-bold text-[#0F172A] tabular-nums mt-0.5">
                        {view.queuePosition > 0 ? `#${view.queuePosition}` : 'Active'}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <p className="text-[11px] font-medium text-slate-500">{t("Ahead of You")}</p>
                      <p className="text-xl font-mono font-bold text-[#2563EB] tabular-nums mt-0.5">
                        {view.patientsAhead}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
                      <p className="text-[11px] font-medium text-slate-500">{t("Est. Wait")}</p>
                      <p className="text-xl font-mono font-bold text-[#0F172A] tabular-nums mt-0.5">
                        {view.status === 'completed'
                          ? 'Done'
                          : view.status === 'in-consultation'
                            ? 'Now'
                            : view.status === 'called' && view.estimatedWaitMinutes === 0
                              ? 'Ready'
                              : `~${view.estimatedWaitMinutes}m`}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Continuous Anonymized Live Waiting List Sequence */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-display font-bold text-[#0F172A] flex items-center gap-2">
                    <ListOrdered className="w-4 h-4 text-[#2563EB]" />
                    {t("Live Department Queue Sequence (")}{view.activeQueueTokens.length} {t("active)")}
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    {t("Token numbers only · Completed & cancelled patients removed automatically")}
                  </span>
                </div>

                {view.activeQueueTokens.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 text-xs text-slate-500">
                    {t("No active tokens remain in this session.")}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {view.activeQueueTokens.map((item) => {
                      const style = getTokenStateBadge(item);
                      return (
                        <div
                          key={`${item.tokenNumber}-${item.position}`}
                          className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-3 transition-colors ${style.rowClass}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-7 h-7 rounded-lg bg-slate-100 text-xs font-mono font-bold text-slate-600 flex items-center justify-center tabular-nums shrink-0">
                              {item.position}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-mono font-bold text-[#0F172A] tabular-nums">
                                {t("Token")}{' '} {item.tokenNumber}
                                {item.isCurrentPatient && (
                                  <span className="ml-2 font-sans text-xs font-bold text-[#2563EB]">
                                    {t("(Your Token)")}
                                  </span>
                                )}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {item.status === 'in-consultation'
                                  ? 'Currently with doctor'
                                  : item.status === 'called'
                                    ? `Called to ${view.roomNumber}`
                                    : item.estimatedMinutesFromNow === 0
                                      ? 'Up next'
                                      : `Est. ~${item.estimatedMinutesFromNow} min`}
                              </p>
                            </div>
                          </div>
                          <span className={`text-xs shrink-0 ${style.textClass}`}>
                            {style.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Dynamic Estimate Explanation + Privacy Footer + Room Directions */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
                <div className="space-y-1">
                  <div className="text-xs text-slate-600 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
                    <span>
                      {t("Privacy Protected: Only anonymized queue tokens are shown — no other patient names or medical details are exposed.")}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 pl-5.5">
                    {t("Dynamic consultation pace (~")}{view.effectiveConsultationMinutes} {t("min/patient) recalculates automatically as consultations finish or delays occur.")}
                  </p>
                </div>

                {deptLocation && (
                  <button
                    type="button"
                    onClick={() => onNavigateToLocation(deptLocation.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl mf-btn-primary text-white text-xs font-semibold shrink-0 self-start sm:self-auto shadow-xs transition-colors"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {t("Directions to")}{' '} {view.roomNumber}
                  </button>
                )}
              </div>
            </div>
          </motion.section>

          {/* Patient's Recent Queue Notifications */}
          {patientQueueNotifications.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
                <h3 className="text-sm font-display font-bold text-[#0F172A] flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#2563EB]" />
                  {t("Live Queue Alerts")}
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigateTab('notifications')}
                  className="text-xs font-semibold text-[#2563EB] hover:underline"
                >
                  {t("All Notifications →")}
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {patientQueueNotifications.map((notif) => (
                  <div
                    key={notif.id}
                    onClick={() => !notif.read && markNotificationRead(notif.id)}
                    className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-colors ${
                      notif.read ? 'bg-white hover:bg-slate-50' : 'bg-[#EFF6FF]/60 hover:bg-[#EFF6FF]'
                    }`}
                  >
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-[#0F172A] flex flex-wrap items-center gap-x-2">
                        <span>{notif.title}</span>
                        {!notif.read && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#2563EB]">
                            {t("· New")}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-600">{notif.message}</p>
                      <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5">
                        {notif.doctorName && <span>{notif.doctorName}</span>}
                        {notif.hospitalName && (
                          <>
                            <span>·</span>
                            <span>
                              {notif.hospitalName}
                              {notif.branchName ? ` (${notif.branchName})` : ''}
                            </span>
                          </>
                        )}
                        {notif.tokenNumber && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-[#2563EB] font-semibold">
                              {t("Token")}{' '} {notif.tokenNumber}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                      {formatTimeShort(notif.createdAt)} · {formatRelativeTime(notif.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* Empty State: Not Checked In Yet */
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3 shadow-xs">
          <div className="w-12 h-12 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mx-auto">
            <Clock className="w-6 h-6" />
          </div>
          <h2 className="text-base font-display font-bold text-[#0F172A]">
            {t("No Active Queue Entry Yet")}
          </h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {authResult.pendingBookedCount > 0
              ? `You have ${authResult.pendingBookedCount} confirmed appointment(s) awaiting arrival. Your live doctor queue will activate automatically once reception checks you in.`
              : 'You enter your doctor’s live department queue as soon as the reception desk checks in your appointment or registers your walk-in visit.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onNavigateTab('appointments')}
              className="px-4 py-2.5 rounded-xl mf-btn-primary text-white text-xs font-semibold transition-colors"
            >
              {t("View My Appointments")}
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('booking')}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-[#0F172A] text-xs font-semibold hover:bg-slate-50 transition-colors"
            >
              {t("Book Appointment")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
