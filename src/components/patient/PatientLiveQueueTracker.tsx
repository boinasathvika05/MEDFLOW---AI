import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  MapPin,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useMediFlow } from '../../context/MediFlowContext';
import { ExtendedQueueStatus, PatientTab } from '../../types/mediflow';
import {
  getAuthorizedPatientQueueView,
  QUEUE_APPROACHING_MESSAGE,
  QUEUE_CALLED_MESSAGE,
} from '../../services/queueEngine';
import { formatRelativeTime, formatTimeShort } from '../../utils/queueCalculations';
import { StatusLabel } from '../shared/UIPrimitives';

interface PatientLiveQueueTrackerProps {
  onNavigateTab: (tab: PatientTab) => void;
  onNavigateToLocation: (locationId: string) => void;
}

const PROGRESS_STAGES: Array<{
  key: 'CHECKED_IN' | 'WAITING' | 'APPROACHING' | 'CALLED' | 'IN_CONSULTATION' | 'COMPLETED';
  label: string;
  shortLabel: string;
}> = [
  { key: 'CHECKED_IN', label: 'Checked In', shortLabel: 'Checked In' },
  { key: 'WAITING', label: 'Waiting', shortLabel: 'Waiting' },
  { key: 'APPROACHING', label: 'Approaching', shortLabel: 'Approaching' },
  { key: 'CALLED', label: 'Called', shortLabel: 'Called' },
  { key: 'IN_CONSULTATION', label: 'In Consultation', shortLabel: 'Consult' },
  { key: 'COMPLETED', label: 'Completed', shortLabel: 'Done' },
];

function getActiveStageIndex(extendedStatus: ExtendedQueueStatus): number {
  switch (extendedStatus) {
    case 'CHECKED_IN':
      return 0;
    case 'WAITING':
    case 'PAUSED':
      return 1;
    case 'APPROACHING':
      return 2;
    case 'CALLED':
      return 3;
    case 'IN_CONSULTATION':
      return 4;
    case 'COMPLETED':
      return 5;
    default:
      return 0;
  }
}

export const PatientLiveQueueTracker: React.FC<PatientLiveQueueTrackerProps> = ({
  onNavigateTab,
  onNavigateToLocation,
}) => {
  const { state, session, markNotificationRead } = useMediFlow();
  const prefersReducedMotion = useReducedMotion();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [tickNow, setTickNow] = useState(() => Date.now());

  // Keep relative timestamps and dynamic elapsed consultation estimates fresh
  useEffect(() => {
    const id = window.setInterval(() => setTickNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const authResult = useMemo(
    () => getAuthorizedPatientQueueView(state, session, undefined, tickNow),
    [state, session, tickNow]
  );

  const view = authResult.view;

  // Strictly scoped queue notifications for this patient only
  const patientQueueNotifications = useMemo(() => {
    if (!view) return [];
    return state.notifications
      .filter(
        (n) =>
          n.patientId === view.patientId &&
          (n.category === 'queue' ||
            n.category === 'checkin' ||
            n.category === 'delay' ||
            n.category === 'consultation')
      )
      .slice(0, 6);
  }, [state.notifications, view]);

  const deptLocation = useMemo(() => {
    if (!view) return null;
    return state.campusLocations.find((l) => l.departmentId === view.departmentId) ?? null;
  }, [state.campusLocations, view]);

  const handleManualSync = () => {
    setIsRefreshing(true);
    setTickNow(Date.now());
    window.setTimeout(() => setIsRefreshing(false), 320);
  };

  // Unauthorized / Error State
  if (!authResult.authorized) {
    return (
      <div className="bg-white border border-[#FECACA] rounded-xl p-8 text-center space-y-3">
        <AlertCircle className="w-8 h-8 text-[#B91C1C] mx-auto" />
        <h2 className="text-base font-bold text-[#10211B]">Queue Access Restricted</h2>
        <p className="text-sm text-[#546860] max-w-md mx-auto">
          {authResult.error ?? 'Sign in with your Patient account to track your live queue status.'}
        </p>
      </div>
    );
  }

  const stageIndex = view ? getActiveStageIndex(view.extendedStatus) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            My Live Queue · Privacy Protected
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Live Queue Tracker
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            Updates automatically whenever your doctor&apos;s queue advances, pauses, or reports a delay.
          </p>
        </div>
        <button
          type="button"
          onClick={handleManualSync}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5E0] bg-white hover:border-[#0F7655] text-xs font-semibold text-[#10211B] transition-colors self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#0F7655] ${isRefreshing ? 'animate-spin' : ''}`} />
          {isRefreshing ? 'Syncing…' : 'Sync Status'}
        </button>
      </div>

      {/* Loading skeleton while manual refresh triggers */}
      {isRefreshing && !view && (
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-4 animate-pulse">
          <div className="h-5 w-48 bg-[#E5ECE8] rounded" />
          <div className="h-14 w-36 bg-[#E5ECE8] rounded" />
          <div className="grid grid-cols-3 gap-4">
            <div className="h-16 bg-[#F0F5F2] rounded-lg" />
            <div className="h-16 bg-[#F0F5F2] rounded-lg" />
            <div className="h-16 bg-[#F0F5F2] rounded-lg" />
          </div>
        </div>
      )}

      {/* Active or Recently Completed Queue Card */}
      {view ? (
        <div className="space-y-5">
          {/* Prominent Status Callout Banners */}
          {view.calloutType === 'called' && (
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              role="alert"
              className="bg-[#0F7655] text-white rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
            >
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-[#A7F3D0] shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#CBEFE1]">
                    Called Now · {view.roomNumber}
                  </p>
                  <p className="text-base font-bold mt-0.5">{QUEUE_CALLED_MESSAGE}</p>
                  <p className="text-xs text-[#D9F2E7] mt-1">
                    {view.doctorName} · {view.departmentName} ({view.branchName})
                  </p>
                </div>
              </div>
              {deptLocation && (
                <button
                  type="button"
                  onClick={() => onNavigateToLocation(deptLocation.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#0F7655] text-xs font-bold shrink-0 self-start sm:self-center"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Directions to {view.roomNumber}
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
              className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-xl p-4 flex items-start gap-3"
            >
              <Bell className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#B45309]">
                  Approaching Your Turn
                </p>
                <p className="text-sm font-semibold text-[#78350F] mt-0.5">
                  {QUEUE_APPROACHING_MESSAGE}
                </p>
              </div>
            </motion.div>
          )}

          {view.calloutType === 'paused' && (
            <div
              role="status"
              className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-xl p-4 flex items-start gap-3"
            >
              <PauseCircle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#B45309]">
                  Queue Temporarily Paused
                </p>
                <p className="text-sm font-medium text-[#78350F] mt-0.5">
                  {view.calloutMessage}
                </p>
              </div>
            </div>
          )}

          {view.calloutType === 'in-consultation' && (
            <div
              role="status"
              className="bg-[#ECF6F2] border border-[#CFE5DA] text-[#0B5D43] rounded-xl p-4 flex items-start gap-3"
            >
              <Stethoscope className="w-5 h-5 text-[#0F7655] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
                  In Consultation
                </p>
                <p className="text-sm font-semibold mt-0.5">{view.calloutMessage}</p>
              </div>
            </div>
          )}

          {view.calloutType === 'completed' && (
            <div
              role="status"
              className="bg-[#F0F7F4] border border-[#CFE5DA] text-[#0B5D43] rounded-xl p-4 flex items-start gap-3"
            >
              <CheckCircle2 className="w-5 h-5 text-[#0F7655] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
                  Consultation Completed
                </p>
                <p className="text-sm font-semibold mt-0.5">{view.calloutMessage}</p>
              </div>
            </div>
          )}

          {/* Main Live Queue Card */}
          <motion.section
            key={`${view.entryId}-${view.extendedStatus}-${view.queuePosition}`}
            initial={prefersReducedMotion ? false : { opacity: 0.85, y: 2 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden"
          >
            {/* Top Context Strip: Hospital, Branch, Session, Last Updated */}
            <div className="px-6 py-3.5 bg-[#F6F9F7] border-b border-[#E5ECE8] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#3C5048]">
                <Building2 className="w-3.5 h-3.5 text-[#0F7655]" />
                <span className="font-semibold text-[#10211B]">{view.hospitalName}</span>
                <span className="text-[#9EB0A8]">·</span>
                <span>{view.branchName}</span>
                <span className="text-[#9EB0A8]">·</span>
                <span className="font-mono text-[#0F7655]">{view.sessionLabel}</span>
              </div>
              <div className="font-mono text-[11px] text-[#546860] tabular-nums">
                Last updated: {formatTimeShort(view.lastUpdated)} ({formatRelativeTime(view.lastUpdated)})
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* Primary Queue Identity Row */}
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-6 border-b border-[#E5ECE8] pb-6">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
                    Your Live Queue
                  </p>
                  <div className="flex flex-wrap items-baseline gap-3">
                    <span className="text-4xl sm:text-5xl font-mono font-bold text-[#0F7655] tracking-tight tabular-nums">
                      {view.queueNumber}
                    </span>
                    <StatusLabel
                      status={view.extendedStatus}
                      className="text-sm uppercase tracking-wide"
                    />
                  </div>
                  <div className="pt-1">
                    <h2 className="text-lg font-bold text-[#10211B]">{view.doctorName}</h2>
                    <p className="text-xs text-[#546860] mt-0.5">
                      {view.departmentName}
                      {view.departmentFloor ? ` · ${view.departmentFloor}` : ''} · {view.roomNumber} ·{' '}
                      {view.doctorSpecialization}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#546860] pt-1">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="w-3.5 h-3.5 text-[#0F7655]" />
                      {view.appointmentTimeLabel
                        ? `Appointment: ${view.appointmentTimeLabel}`
                        : `Walk-in Visit · Checked in ${formatTimeShort(view.checkedInAt)}`}
                    </span>
                    {view.delayMinutes > 0 && (
                      <span className="font-semibold text-[#B45309]">
                        · Delay +{view.delayMinutes} min ({view.delayReason ?? 'Schedule variance'})
                      </span>
                    )}
                    {view.delayMinutes === 0 && !view.isPaused && view.status !== 'completed' && (
                      <span className="font-medium text-[#0F7655]">· Running on schedule</span>
                    )}
                  </div>
                </div>

                {/* Live Metric Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-2 gap-3 md:min-w-[290px]">
                  <div className="p-3.5 rounded-xl bg-[#F6F9F7] border border-[#E5ECE8]">
                    <p className="text-[11px] font-medium text-[#546860]">Patients Ahead</p>
                    <p className="text-2xl font-mono font-bold text-[#0F7655] tabular-nums mt-0.5">
                      {view.patientsAhead}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F6F9F7] border border-[#E5ECE8]">
                    <p className="text-[11px] font-medium text-[#546860]">Queue Position</p>
                    <p className="text-2xl font-mono font-bold text-[#10211B] tabular-nums mt-0.5">
                      {view.queuePosition > 0 ? `#${view.queuePosition}` : 'Active'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F6F9F7] border border-[#E5ECE8]">
                    <p className="text-[11px] font-medium text-[#546860]">Estimated Wait</p>
                    <p className="text-2xl font-mono font-bold text-[#10211B] tabular-nums mt-0.5">
                      {view.status === 'completed'
                        ? 'Done'
                        : view.status === 'in-consultation'
                          ? 'Now'
                          : view.status === 'called' && view.estimatedWaitMinutes === 0
                            ? 'Ready'
                            : `~${view.estimatedWaitMinutes} min`}
                    </p>
                    {view.status === 'waiting' && (
                      <p className="text-[10px] text-[#647870] mt-0.5">Estimated · dynamic pace</p>
                    )}
                  </div>
                  <div className="p-3.5 rounded-xl bg-[#F6F9F7] border border-[#E5ECE8]">
                    <p className="text-[11px] font-medium text-[#546860]">Now Serving</p>
                    <p className="text-2xl font-mono font-bold text-[#10211B] tabular-nums mt-0.5">
                      {view.nowServingQueueNumber ?? 'Open'}
                    </p>
                  </div>
                </div>
              </div>

              {/* 6-Stage Visual Queue Progress Tracker */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#10211B]">Queue Journey Progress</span>
                  <span className="font-mono text-[#0F7655] font-semibold tabular-nums">
                    Stage {stageIndex + 1} of {PROGRESS_STAGES.length} · {view.progressPercent}%
                  </span>
                </div>

                {/* Progress Bar Track */}
                <div className="h-2 bg-[#E5ECE8] rounded-full overflow-hidden">
                  <motion.div
                    initial={false}
                    animate={{ width: `${view.progressPercent}%` }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { duration: 0.45, ease: [0.22, 1, 0.36, 1] }
                    }
                    className={`h-full rounded-full ${
                      view.isPaused ? 'bg-[#D97706]' : 'bg-[#0F7655]'
                    }`}
                  />
                </div>

                {/* 6 Explicit Visual Stages */}
                <ol
                  aria-label="Live queue progress stages"
                  className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 pt-1"
                >
                  {PROGRESS_STAGES.map((stage, idx) => {
                    const isCompleted = idx < stageIndex || view.extendedStatus === 'COMPLETED';
                    const isCurrent = idx === stageIndex && view.extendedStatus !== 'COMPLETED';
                    return (
                      <li
                        key={stage.key}
                        className={`p-2.5 rounded-lg border text-center transition-colors ${
                          isCurrent
                            ? view.isPaused
                              ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]'
                              : 'bg-[#ECF6F2] border-[#0F7655] text-[#0B5D43]'
                            : isCompleted
                              ? 'bg-[#F6F9F7] border-[#CFE5DA] text-[#0F7655]'
                              : 'bg-white border-[#E5ECE8] text-[#7D9189]'
                        }`}
                      >
                        <div className="flex items-center justify-center mb-1.5">
                          {isCompleted ? (
                            <span className="w-5 h-5 rounded-full bg-[#0F7655] text-white flex items-center justify-center">
                              <Check className="w-3 h-3" />
                            </span>
                          ) : isCurrent ? (
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center font-mono text-[10px] font-bold text-white ${
                                view.isPaused ? 'bg-[#D97706]' : 'bg-[#0F7655]'
                              }`}
                            >
                              {idx + 1}
                            </span>
                          ) : (
                            <span className="w-5 h-5 rounded-full border border-[#CBD8D1] text-[#7D9189] flex items-center justify-center font-mono text-[10px] font-semibold">
                              {idx + 1}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-semibold leading-tight">
                          <span className="hidden sm:inline">{stage.label}</span>
                          <span className="sm:hidden">{stage.shortLabel}</span>
                        </p>
                      </li>
                    );
                  })}
                </ol>
              </div>

              {/* Dynamic Estimate Explanation + Privacy Footer */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-[#E5ECE8]">
                <div className="space-y-1">
                  <div className="text-xs text-[#546860] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#0F7655] shrink-0" />
                    <span>
                      Privacy Protected: Only your queue number and anonymized status are displayed.
                    </span>
                  </div>
                  <p className="text-[11px] text-[#647870] pl-5.5">
                    Estimated wait (~{view.effectiveConsultationMinutes} min dynamic consultation pace) adjusts automatically based on completed consultations, delays, and pauses.
                  </p>
                </div>

                {deptLocation && (
                  <button
                    type="button"
                    onClick={() => onNavigateToLocation(deptLocation.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold shrink-0 self-start sm:self-auto"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Directions to {view.roomNumber}
                  </button>
                )}
              </div>
            </div>
          </motion.section>

          {/* Patient's Recent Queue Notifications */}
          {patientQueueNotifications.length > 0 && (
            <section className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#E5ECE8] flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#0F7655]" />
                  Live Queue Updates &amp; Alerts
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigateTab('notifications')}
                  className="text-xs font-semibold text-[#0F7655] hover:underline"
                >
                  View All Alerts →
                </button>
              </div>
              <div className="divide-y divide-[#EDF2EF]">
                {patientQueueNotifications.map((notif) => (
                  <div
                    key={notif.id}
                    onClick={() => !notif.read && markNotificationRead(notif.id)}
                    className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-colors ${
                      notif.read ? 'bg-white' : 'bg-[#F3FAF7]'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold text-[#10211B]">{notif.title}</p>
                      <p className="text-xs text-[#546860] mt-0.5">{notif.message}</p>
                    </div>
                    <span className="text-[11px] font-mono text-[#647870] tabular-nums shrink-0">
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
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-10 text-center space-y-3">
          <Clock className="w-9 h-9 text-[#0F7655] mx-auto" />
          <h2 className="text-base font-bold text-[#10211B]">No Active Queue Entry Yet</h2>
          <p className="text-sm text-[#546860] max-w-md mx-auto">
            {authResult.pendingBookedCount > 0
              ? `You have ${authResult.pendingBookedCount} confirmed appointment(s) awaiting arrival. You will enter the live queue as soon as the hospital reception desk marks your visit as Checked In.`
              : 'You enter a doctor’s live queue only after the hospital reception desk checks in your booked appointment or registers your walk-in visit.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigateTab('appointments')}
              className="px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
            >
              View My Appointments
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('booking')}
              className="px-4 py-2 rounded-lg border border-[#DCE5E0] text-[#10211B] text-xs font-semibold hover:bg-[#F6F9F7]"
            >
              Book Appointment
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
