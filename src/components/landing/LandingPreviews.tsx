import React, { useState } from 'react';
import {
  Activity,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  Stethoscope,
  Users,
} from 'lucide-react';
import { t } from '../../i18n';

type PreviewDepartment = 'cardiology' | 'orthopedics' | 'pediatrics';

interface DepartmentSnapshot {
  label: string;
  doctor: string;
  room: string;
  serving: string;
  waiting: number;
  estWait: string;
  queue: Array<{
    token: string;
    label: string;
    slot: string;
    state: 'In Room' | 'Next Up' | 'Waiting' | 'Checked In';
  }>;
  hourlyFlow: number[];
}

const DEPARTMENT_PREVIEW: Record<PreviewDepartment, DepartmentSnapshot> = {
  cardiology: {
    label: t("Cardiology"),
    doctor: 'Dr. Meera Sharma',
    room: 'OPD 204',
    serving: '#024',
    waiting: 5,
    estWait: '14 min',
    queue: [
      { token: '#024', label: t("Cardiac Follow-up"), slot: '10:15', state: 'In Room' },
      { token: '#025', label: t("ECG Review"), slot: '10:30', state: 'Next Up' },
      { token: '#026', label: t("Routine Consult"), slot: '10:45', state: 'Waiting' },
      { token: '#027', label: t("Walk-in Triage"), slot: '11:00', state: 'Checked In' },
    ],
    hourlyFlow: [38, 62, 84, 72, 54, 46],
  },
  orthopedics: {
    label: t("Orthopedics"),
    doctor: 'Dr. Marcus Vance',
    room: 'OPD 310',
    serving: '#018',
    waiting: 3,
    estWait: '9 min',
    queue: [
      { token: '#018', label: t("Post-Op Check"), slot: '10:00', state: 'In Room' },
      { token: '#019', label: t("Knee Imaging"), slot: '10:20', state: 'Next Up' },
      { token: '#020', label: t("Sports Injury"), slot: '10:40', state: 'Waiting' },
      { token: '#021', label: t("Joint Assessment"), slot: '11:00', state: 'Checked In' },
    ],
    hourlyFlow: [28, 52, 66, 78, 60, 42],
  },
  pediatrics: {
    label: t("Pediatrics"),
    doctor: 'Dr. Elena Rostova',
    room: 'OPD 112',
    serving: '#031',
    waiting: 4,
    estWait: '11 min',
    queue: [
      { token: '#031', label: t("Well-Child Visit"), slot: '10:10', state: 'In Room' },
      { token: '#032', label: t("Immunization"), slot: '10:25', state: 'Next Up' },
      { token: '#033', label: t("Fever Evaluation"), slot: '10:40', state: 'Waiting' },
      { token: '#034', label: t("Growth Check"), slot: '10:55', state: 'Checked In' },
    ],
    hourlyFlow: [45, 74, 88, 68, 52, 36],
  },
};

export const HeroDashboardPreview: React.FC = () => {
  const [dept, setDept] = useState<PreviewDepartment>('cardiology');
  const current = DEPARTMENT_PREVIEW[dept];

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-[0_24px_64px_-24px_rgba(16,42,67,0.16)] overflow-hidden">
      {/* Top Application Chrome */}
      <div className="px-5 py-3.5 border-b border-slate-100 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
          <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
          <span className="w-2.5 h-2.5 rounded-full bg-slate-300" />
          <span className="ml-2 text-xs font-semibold text-[#102A43]">
            {t("Hospital Operations · Live View")}
          </span>
        </div>

        {/* Interactive Department Filter */}
        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg">
          {(Object.keys(DEPARTMENT_PREVIEW) as PreviewDepartment[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setDept(key)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                dept === key
                  ? 'bg-white text-[#102A43] shadow-xs'
                  : 'text-[#64748B] hover:text-[#102A43]'
              }`}
            >
              {DEPARTMENT_PREVIEW[key].label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Dashboard Body */}
      <div className="p-5 sm:p-6 space-y-5">
        {/* Active Clinician Row & Key Counters */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="text-xs font-medium text-[#0D9488]">
              {current.label} · {current.room}
            </div>
            <div className="text-base font-display font-bold text-[#102A43] mt-0.5">
              {current.doctor}
            </div>
          </div>

          <div className="flex items-center gap-5">
            <div>
              <div className="text-[11px] text-[#64748B]">{t("Now Serving")}</div>
              <div className="text-lg font-mono font-bold text-[#0D9488] tabular-nums">
                {current.serving}
              </div>
            </div>
            <div className="h-7 w-px bg-slate-200" />
            <div>
              <div className="text-[11px] text-[#64748B]">{t("Waiting")}</div>
              <div className="text-lg font-mono font-bold text-[#102A43] tabular-nums">
                {current.waiting}
              </div>
            </div>
            <div className="h-7 w-px bg-slate-200" />
            <div>
              <div className="text-[11px] text-[#64748B]">{t("Est. Wait")}</div>
              <div className="text-lg font-mono font-bold text-[#102A43] tabular-nums">
                {current.estWait}
              </div>
            </div>
          </div>
        </div>

        {/* Queue Feed & Throughput Split */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-stretch">
          {/* Live Queue List */}
          <div className="sm:col-span-7 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#64748B]">
              <span>{t("Live Queue Order")}</span>
              <span>{t("Slot")}</span>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden bg-[#F8FAFC]/60">
              {current.queue.map((item) => {
                const isActive = item.state === 'In Room';
                const isNext = item.state === 'Next Up';
                return (
                  <div
                    key={item.token}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs ${
                      isActive ? 'bg-[#CCFBF1]/45' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          isActive ? 'text-[#0D9488]' : 'text-[#102A43]'
                        }`}
                      >
                        {item.token}
                      </span>
                      <span className="font-medium text-[#102A43] truncate">{item.label}</span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span
                        className={`text-[11px] font-semibold ${
                          isActive
                            ? 'text-[#0D9488]'
                            : isNext
                              ? 'text-[#102A43]'
                              : 'text-[#64748B]'
                        }`}
                      >
                        {item.state}
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {item.slot}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Department Activity & Appointments Visual */}
          <div className="sm:col-span-5 flex flex-col justify-between gap-4">
            <div className="rounded-xl bg-[#F8FAFC] border border-slate-100 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#102A43]">
                  {t("Hourly Appointments")}
                </span>
                <Calendar className="w-3.5 h-3.5 text-[#0D9488]" />
              </div>
              <div className="flex items-end justify-between gap-2 h-20 pt-2">
                {current.hourlyFlow.map((val, idx) => (
                  <div key={idx} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                    <div
                      className={`w-full rounded-t-md transition-all duration-300 ${
                        idx === 2 ? 'bg-[#0D9488]' : 'bg-[#102A43]/15'
                      }`}
                      style={{ height: `${val}%` }}
                    />
                    <span className="text-[10px] font-mono text-[#64748B] tabular-nums">
                      {9 + idx}h
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-[#102A43] text-white p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#CCFBF1]">
                <span>{t("Department Sync")}</span>
                <Activity className="w-3.5 h-3.5" />
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div>
                  <div className="text-sm font-mono font-bold tabular-nums">{t("OPD")}</div>
                  <div className="text-[10px] text-slate-300">{t("Active")}</div>
                </div>
                <div>
                  <div className="text-sm font-mono font-bold tabular-nums">{t("Lab")}</div>
                  <div className="text-[10px] text-slate-300">{t("Synced")}</div>
                </div>
                <div>
                  <div className="text-sm font-mono font-bold tabular-nums">{t("Rx")}</div>
                  <div className="text-[10px] text-slate-300">{t("Ready")}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AdminPreviewCard: React.FC = () => (
  <div className="rounded-xl bg-[#102A43] text-white p-4 space-y-3.5 border border-[#1E3A5F]">
    <div className="flex items-center justify-between text-[11px] text-slate-300">
      <span className="font-semibold text-white">{t("Multi-Branch Command")}</span>
      <span className="font-mono text-[#CCFBF1]">{t("Live Queues")}</span>
    </div>

    <div className="grid grid-cols-3 gap-2">
      {[
        { label: t("Doctors"), val: '18' },
        { label: t("Waiting"), val: '24' },
        { label: t("Avg Wait"), val: '12m' },
      ].map((kpi) => (
        <div key={kpi.label} className="rounded-lg bg-white/8 px-2.5 py-2">
          <div className="text-[10px] text-slate-300">{kpi.label}</div>
          <div className="text-sm font-mono font-bold text-white tabular-nums mt-0.5">
            {kpi.val}
          </div>
        </div>
      ))}
    </div>

    <div className="space-y-2 pt-1">
      {[
        { unit: 'Cardiology OPD', pct: 76 },
        { unit: 'Orthopedics OPD', pct: 54 },
        { unit: 'Diagnostics & Lab', pct: 42 },
      ].map((row) => (
        <div key={row.unit} className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-200">{row.unit}</span>
            <span className="font-mono text-[#CCFBF1] tabular-nums">{row.pct}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#0D9488]"
              style={{ width: `${row.pct}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  </div>
);

export const DoctorPreviewCard: React.FC = () => (
  <div className="rounded-xl bg-[#F8FAFC] border border-slate-200/80 p-4 space-y-3.5">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span className="w-7 h-7 rounded-lg bg-[#CCFBF1] text-[#0D9488] flex items-center justify-center">
          <Stethoscope className="w-3.5 h-3.5" />
        </span>
        <div>
          <div className="text-xs font-bold text-[#102A43]">{t("Active Consultation")}</div>
          <div className="text-[10px] text-[#64748B]">{t("Room OPD-204")}</div>
        </div>
      </div>
      <span className="font-mono text-sm font-bold text-[#0D9488] tabular-nums">#024</span>
    </div>

    <div className="rounded-lg bg-white border border-slate-200/70 p-3 flex items-center justify-between gap-2">
      <div>
        <div className="text-xs font-semibold text-[#102A43]">{t("Next Eligible Patient")}</div>
        <div className="text-[11px] text-[#64748B] mt-0.5">{t("Token #025 · Checked In")}</div>
      </div>
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0D9488] text-white text-[11px] font-semibold">
        <CheckCircle2 className="w-3 h-3" />
        {t("Complete")}
      </span>
    </div>

    <div className="grid grid-cols-2 gap-2 text-[11px]">
      <div className="rounded-lg bg-white border border-slate-200/70 px-3 py-2 flex items-center justify-between">
        <span className="text-[#64748B] flex items-center gap-1">
          <Users className="w-3 h-3 text-[#0D9488]" /> {t("Waiting")}
        </span>
        <span className="font-mono font-bold text-[#102A43] tabular-nums">5</span>
      </div>
      <div className="rounded-lg bg-white border border-slate-200/70 px-3 py-2 flex items-center justify-between">
        <span className="text-[#64748B] flex items-center gap-1">
          <Clock className="w-3 h-3 text-[#0D9488]" /> {t("Avg Slot")}
        </span>
        <span className="font-mono font-bold text-[#102A43] tabular-nums">15m</span>
      </div>
    </div>
  </div>
);

export const PatientPreviewCard: React.FC = () => (
  <div className="rounded-xl bg-gradient-to-b from-[#CCFBF1]/45 to-white border border-teal-200/70 p-4 space-y-3.5">
    <div className="flex items-center justify-between">
      <div>
        <div className="text-[10px] font-semibold text-[#0D9488]">{t("Your Live Token")}</div>
        <div className="text-2xl font-mono font-bold text-[#102A43] tabular-nums leading-tight">
          #026
        </div>
      </div>
      <div className="text-right">
        <div className="text-[10px] text-[#64748B]">{t("Est. Wait")}</div>
        <div className="text-sm font-mono font-bold text-[#0D9488] tabular-nums">{t("~15 min")}</div>
      </div>
    </div>

    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-[#64748B]">
        <span>{t("2 patients ahead")}</span>
        <span className="font-medium text-[#102A43]">{t("Approaching")}</span>
      </div>
      <div className="h-2 rounded-full bg-slate-200/80 overflow-hidden">
        <div className="h-full w-3/4 rounded-full bg-[#0D9488]" />
      </div>
    </div>

    <div className="flex items-center justify-between pt-1 text-[11px] text-[#102A43]">
      <span className="inline-flex items-center gap-1 font-medium">
        <Bell className="w-3.5 h-3.5 text-[#0D9488]" />
        {t("Turn Alert Active")}
      </span>
      <span className="inline-flex items-center gap-1 text-[#64748B]">
        <MapPin className="w-3.5 h-3.5 text-[#0D9488]" />
        {t("Floor 2 · OPD 204")}
      </span>
    </div>
  </div>
);
