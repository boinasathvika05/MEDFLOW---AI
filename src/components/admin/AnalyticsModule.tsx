import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
} from 'recharts';
import { useMediFlow } from '../../context/MediFlowContext';
import { getDoctorQueueSnapshot } from '../../utils/queueCalculations';
import { getTodayISO } from '../../data/seedData';

export const AnalyticsModule: React.FC = () => {
  const { state, metrics } = useMediFlow();
  const today = getTodayISO();

  // 1. Weekly Appointment & Walk-in Trend (6 historical days + live Today)
  const weeklyTrend = useMemo(() => {
    return [
      ...state.historicalMetrics,
      {
        dayLabel: 'Today',
        date: today,
        appointments: metrics.todaysAppointments,
        walkIns: metrics.walkInRegistrations,
        completed: metrics.completedConsultations,
        cancelled: metrics.cancelledAppointments,
        avgWaitMinutes: metrics.averageWaitTimeMinutes,
      },
    ];
  }, [state.historicalMetrics, today, metrics]);

  // 2. Daily Appointments & Walk-ins by Department
  const departmentBreakdown = useMemo(() => {
    return state.departments.map((dept) => {
      const deptAppts = state.appointments.filter(
        (a) => a.departmentId === dept.id && a.status !== 'cancelled'
      ).length;
      const deptWalkIns = state.queueEntries.filter(
        (q) => q.departmentId === dept.id && q.type === 'walk-in'
      ).length;
      const deptCompleted = state.queueEntries.filter(
        (q) => q.departmentId === dept.id && q.status === 'completed'
      ).length;
      return {
        name: dept.name.length > 12 ? dept.code : dept.name,
        fullName: dept.name,
        appointments: deptAppts,
        walkIns: deptWalkIns,
        completed: deptCompleted,
      };
    });
  }, [state.departments, state.appointments, state.queueEntries]);

  // 3. Doctor Utilization & Average Waiting Time per Doctor
  const doctorPerformance = useMemo(() => {
    return state.doctors.map((doc) => {
      const snap = getDoctorQueueSnapshot(state, doc.id);
      const totalHandled =
        (snap?.completedEntries.length ?? 0) +
        (snap?.currentEntry ? 1 : 0) +
        (snap?.waitingEntries.length ?? 0);
      const docAppts = state.appointments.filter(
        (a) => a.doctorId === doc.id && a.status !== 'cancelled'
      ).length;

      // Estimate daily capacity from clinic hours and consultation duration
      const [sH, sM] = doc.startTime.split(':').map(Number);
      const [eH, eM] = doc.endTime.split(':').map(Number);
      const clinicMins = Math.max(60, eH * 60 + eM - (sH * 60 + sM));
      const dailyCapacity = Math.max(8, Math.floor(clinicMins / Math.max(10, doc.consultationDuration)));
      const loadUnits = Math.max(totalHandled, docAppts);
      const utilizationPct = doc.active
        ? Math.min(100, Math.round((loadUnits / dailyCapacity) * 100))
        : 0;

      const waitTimes = state.queueEntries
        .filter((q) => q.doctorId === doc.id && typeof q.actualWaitMinutes === 'number')
        .map((q) => q.actualWaitMinutes as number);

      const avgWait =
        waitTimes.length > 0
          ? Math.round(waitTimes.reduce((s, n) => s + n, 0) / waitTimes.length)
          : snap?.estimatedNewWaitMinutes ?? 0;

      return {
        id: doc.id,
        shortName: doc.name.replace(/^Dr\.\s+/, '').split(' ').slice(-1)[0],
        fullName: doc.name,
        utilizationPct,
        avgWait,
        completed: snap?.completedEntries.length ?? 0,
        waiting: snap?.waitingEntries.length ?? 0,
      };
    });
  }, [state]);

  // 4. Appointment Outcome / Cancellation Breakdown
  const statusBreakdown = useMemo(() => {
    const counts = {
      confirmed: 0,
      'checked-in': 0,
      'in-consultation': 0,
      completed: 0,
      cancelled: 0,
    };
    for (const a of state.appointments) {
      counts[a.status] = (counts[a.status] ?? 0) + 1;
    }
    return [
      { label: 'Confirmed', count: counts.confirmed, color: '#0F7655' },
      { label: 'Checked In', count: counts['checked-in'], color: '#1E9E74' },
      { label: 'In Consultation', count: counts['in-consultation'], color: '#0B5D43' },
      { label: 'Completed', count: counts.completed, color: '#34B88A' },
      { label: 'Cancelled', count: counts.cancelled, color: '#DC2626' },
    ];
  }, [state.appointments]);

  const totalQueueEntries = state.queueEntries.length;
  const walkInSharePct =
    totalQueueEntries > 0
      ? Math.round((metrics.walkInRegistrations / totalQueueEntries) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-[#546860]">
          Live Operational Intelligence · Derived directly from MediFlow demo dataset
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
          Hospital Analytics
        </h1>
      </div>

      {/* Top Analytical Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-[#E2EAE6] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#E8EFEA] overflow-hidden">
        <div className="p-4">
          <div className="text-xs font-medium text-[#546860]">Today’s Appointments</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#10211B] mt-1.5">
            {metrics.todaysAppointments}
          </div>
          <div className="text-xs text-[#647870] mt-0.5">Active scheduled slots</div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-[#546860]">Walk-in Share</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#0F7655] mt-1.5">
            {walkInSharePct}%
          </div>
          <div className="text-xs text-[#647870] mt-0.5">
            {metrics.walkInRegistrations} of {totalQueueEntries} queue visits
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-[#546860]">Avg. Waiting Time</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#10211B] mt-1.5">
            {metrics.averageWaitTimeMinutes} min
          </div>
          <div className="text-xs text-[#647870] mt-0.5">Across active & done visits</div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-[#546860]">Completed Today</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#0F7655] mt-1.5">
            {metrics.completedConsultations}
          </div>
          <div className="text-xs text-[#647870] mt-0.5">
            {metrics.patientsWaiting} still waiting
          </div>
        </div>
        <div className="p-4 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-[#546860]">Cancellation Rate</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#B91C1C] mt-1.5">
            {metrics.cancellationRate}%
          </div>
          <div className="text-xs text-[#647870] mt-0.5">
            {metrics.cancelledAppointments} of {state.appointments.length} bookings
          </div>
        </div>
      </section>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Weekly Appointment & Walk-in Trends */}
        <section className="xl:col-span-7 bg-white border border-[#E2EAE6] rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-[#10211B]">
              Weekly Appointment & Walk-in Trends
            </h2>
            <p className="text-xs text-[#546860] mt-0.5">
              7-day patient flow (“Today” updates immediately when bookings or walk-ins change)
            </p>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={weeklyTrend} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E8EFEA" />
                <XAxis dataKey="dayLabel" tick={{ fontSize: 12, fill: '#546860' }} />
                <YAxis tick={{ fontSize: 12, fill: '#546860' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#DCE5E0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Area
                  type="monotone"
                  dataKey="appointments"
                  name="Appointments"
                  stroke="#0F7655"
                  fill="#0F7655"
                  fillOpacity={0.14}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="walkIns"
                  name="Walk-ins"
                  stroke="#2FA37B"
                  fill="#2FA37B"
                  fillOpacity={0.12}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="completed"
                  name="Completed"
                  stroke="#0B4F39"
                  fill="none"
                  strokeDasharray="4 4"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Daily Appointments & Walk-ins by Department */}
        <section className="xl:col-span-5 bg-white border border-[#E2EAE6] rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-[#10211B]">
              Volume by Department
            </h2>
            <p className="text-xs text-[#546860] mt-0.5">
              Scheduled appointments vs walk-in queue volume
            </p>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={departmentBreakdown}
                margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E8EFEA" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#546860' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#546860' }} />
                <Tooltip
                  formatter={(val: unknown, name: unknown) => [String(val), String(name)]}
                  labelFormatter={(_, payload) =>
                    payload?.[0]?.payload?.fullName ?? ''
                  }
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#DCE5E0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="appointments" name="Appointments" fill="#0F7655" radius={[4, 4, 0, 0]} />
                <Bar dataKey="walkIns" name="Walk-ins" fill="#52B788" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Doctor Utilization & Wait Time */}
        <section className="xl:col-span-7 bg-white border border-[#E2EAE6] rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-[#10211B]">
              Doctor Utilization (%) & Avg Wait Time (min)
            </h2>
            <p className="text-xs text-[#546860] mt-0.5">
              Real-time clinician workload against daily outpatient capacity
            </p>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={doctorPerformance}
                margin={{ top: 8, right: 16, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E8EFEA" />
                <XAxis dataKey="shortName" tick={{ fontSize: 12, fill: '#546860' }} />
                <YAxis tick={{ fontSize: 12, fill: '#546860' }} />
                <Tooltip
                  labelFormatter={(_, payload) =>
                    payload?.[0]?.payload?.fullName ?? ''
                  }
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#DCE5E0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  dataKey="utilizationPct"
                  name="Utilization %"
                  fill="#0F7655"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="avgWait"
                  name="Avg Wait (min)"
                  fill="#D97706"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Appointment Outcomes & Cancellation Breakdown */}
        <section className="xl:col-span-5 bg-white border border-[#E2EAE6] rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-[#10211B]">
              Appointment Status & Cancellation Rates
            </h2>
            <p className="text-xs text-[#546860] mt-0.5">
              Distribution across all {state.appointments.length} bookings
            </p>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={statusBreakdown}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 20, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E8EFEA" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: '#546860' }} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={95}
                  tick={{ fontSize: 12, fill: '#10211B' }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#DCE5E0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Bookings" radius={[0, 4, 4, 0]}>
                  {statusBreakdown.map((entry) => (
                    <Cell key={entry.label} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 pt-4 border-t border-[#ECF2EE] grid grid-cols-3 gap-3 text-xs">
            <div>
              <div className="text-[#647870]">Weekly Avg Wait</div>
              <div className="font-mono text-base font-bold text-[#10211B] tabular-nums mt-0.5">
                {Math.round(
                  weeklyTrend.reduce((s, d) => s + d.avgWaitMinutes, 0) / weeklyTrend.length
                )}{' '}
                min
              </div>
            </div>
            <div>
              <div className="text-[#647870]">7-Day Completed</div>
              <div className="font-mono text-base font-bold text-[#0F7655] tabular-nums mt-0.5">
                {weeklyTrend.reduce((s, d) => s + d.completed, 0)}
              </div>
            </div>
            <div>
              <div className="text-[#647870]">Cancellation Rate</div>
              <div className="font-mono text-base font-bold text-[#B91C1C] tabular-nums mt-0.5">
                {metrics.cancellationRate}%
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
