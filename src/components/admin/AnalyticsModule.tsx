import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
} from 'recharts';
import {
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import {
  fetchHospitalAnalyticsApi,
  type HospitalAnalyticsReport,
} from '../../services/apiClient';
import {
  escapeHtmlText,
  neutralizeSpreadsheetFormula,
  sanitizeCsvCell,
  sanitizePrintableDocumentHtml,
} from '../../utils/sanitization';
import { t } from '../../i18n';

type PeriodOption = 'daily' | 'monthly' | 'annual';

function formatDelta(val: number | null): { text: string; positive: boolean } | null {
  if (val === null || Number.isNaN(val)) return null;
  const sign = val > 0 ? '+' : '';
  return { text: `${sign}${val}% vs prior period`, positive: val >= 0 };
}

function downloadBlob(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const AnalyticsModule: React.FC = () => {
  const { state, activeHospital, activeBranch, isDemoMode, notifyToast } = useMediFlow();

  const todayStr = new Date().toISOString().slice(0, 10);
  const thirtyDaysAgoStr = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const [period, setPeriod] = useState<PeriodOption>('monthly');
  const [startDate, setStartDate] = useState<string>(thirtyDaysAgoStr);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [scopeBranchOnly, setScopeBranchOnly] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [liveReport, setLiveReport] = useState<HospitalAnalyticsReport | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);

  const loadLiveAnalytics = useCallback(async () => {
    if (isDemoMode) return;
    setLoading(true);
    setLiveError(null);
    const res = await fetchHospitalAnalyticsApi(activeHospital.id, {
      period,
      startDate,
      endDate,
      branchId: scopeBranchOnly ? activeBranch.id : undefined,
    });
    setLoading(false);
    if (res.ok && res.data) {
      setLiveReport(res.data);
    } else {
      setLiveError(res.error || 'Unable to load live PostgreSQL analytics.');
    }
  }, [activeHospital.id, activeBranch.id, isDemoMode, period, startDate, endDate, scopeBranchOnly]);

  useEffect(() => {
    loadLiveAnalytics();
  }, [loadLiveAnalytics]);

  // Compute strict real-record analytics when in Demo Mode (zero fabricated statistics)
  const demoReport = useMemo<HospitalAnalyticsReport>(() => {
    const startMs = Date.parse(`${startDate}T00:00:00.000Z`);
    const endMs = Date.parse(`${endDate}T23:59:59.999Z`);
    const inRange = (iso?: string) => {
      if (!iso) return true;
      const t = Date.parse(iso);
      if (Number.isNaN(t)) return true;
      return t >= startMs && t <= endMs;
    };

    const branchMatch = (bId?: string) => !scopeBranchOnly || !bId || bId === activeBranch.id;

    const appts = state.appointments.filter(
      (a) => branchMatch(a.branchId) && inRange(a.date)
    );
    const queues = state.queueEntries.filter((q) => branchMatch(q.branchId));
    const orders = state.smartPharmacyOrders.filter(
      (o) => branchMatch(o.branchId) && inRange(o.createdAt)
    );
    const payments = state.pharmacyPayments.filter(
      (p) => inRange(p.paidAt) && p.status === 'SUCCEEDED'
    );

    const waitSamples = queues
      .filter((q) => typeof q.actualWaitMinutes === 'number')
      .map((q) => q.actualWaitMinutes as number);
    const avgWait =
      waitSamples.length > 0
        ? Number((waitSamples.reduce((s, n) => s + n, 0) / waitSamples.length).toFixed(1))
        : 0;

    const totalRevenue = Number(
      payments.reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2)
    );

    const invConsumed = orders
      .filter((o) => o.status === 'COMPLETED' || o.status === 'READY_FOR_PICKUP')
      .reduce(
        (sum, o) =>
          sum + o.items.reduce((itemSum, item) => itemSum + Number(item.approvedQty || item.requestedQty || 0), 0),
        0
      );
    const invRestocked = state.pharmacyInventory
      .filter((inv) => branchMatch(inv.branchId))
      .reduce((sum, inv) => sum + Number(inv.availableQuantity || 0), 0);

    const deptPerf = state.departments.map((d) => {
      const deptAppts = appts.filter((a) => a.departmentId === d.id);
      return {
        name: d.name,
        appointments: deptAppts.length,
        completed: deptAppts.filter((a) => a.status === 'completed').length,
      };
    });

    const docUtil = state.doctors.map((doc) => {
      const docAppts = appts.filter((a) => a.doctorId === doc.id);
      const docCompleted = docAppts.filter((a) => a.status === 'completed').length;
      return {
        doctorId: doc.id,
        doctorName: doc.name,
        specialty: doc.specialization,
        appointments: docAppts.length,
        consultations: docCompleted,
        completionRatePct:
          docAppts.length > 0 ? Math.round((docCompleted / docAppts.length) * 100) : 0,
      };
    });

    const timeline = state.historicalMetrics.map((m) => ({
      label: m.date,
      registrations: m.walkIns,
      appointments: m.appointments,
      consultations: m.completed,
      revenue: 0,
    }));

    return {
      hospitalId: activeHospital.id,
      branchId: scopeBranchOnly ? activeBranch.id : null,
      period,
      range: {
        startIso: `${startDate}T00:00:00.000Z`,
        endIso: `${endDate}T23:59:59.999Z`,
        prevStartIso: '',
        prevEndIso: '',
      },
      generatedAt: new Date().toISOString(),
      source: 'demo-state',
      summary: {
        patientRegistrations: state.patients.length,
        patientRegistrationsDeltaPct: null,
        appointments: appts.length,
        appointmentsDeltaPct: null,
        consultations: queues.filter((q) => q.status === 'completed').length,
        avgWaitTimeMinutes: avgWait,
        waitSampleSize: waitSamples.length,
        pharmacyOrders: orders.length,
        pharmacyDispensed: orders.filter((o) => o.status === 'COMPLETED').length,
        inventoryUnitsConsumed: invConsumed,
        inventoryUnitsRestocked: invRestocked,
        paymentRevenue: totalRevenue,
        paymentRevenueDeltaPct: null,
        paymentTransactions: payments.length,
      },
      departmentPerformance: deptPerf,
      doctorUtilization: docUtil,
      timeline,
    };
  }, [state, activeHospital.id, activeBranch.id, period, startDate, endDate, scopeBranchOnly]);

  const report = isDemoMode ? demoReport : liveReport;

  // Export CSV
  const handleExportCsv = () => {
    if (!report) return;
    const rows: string[][] = [
      ['Waitless Turn — Hospital Performance Report'],
      ['Hospital', activeHospital.name],
      ['Branch Scope', scopeBranchOnly ? activeBranch.name : 'All Hospital Branches'],
      ['Period', report.period.toUpperCase()],
      ['Date Range', `${startDate} to ${endDate}`],
      ['Generated At (UTC)', report.generatedAt],
      ['Data Source', report.source],
      [],
      ['Metric', 'Value'],
      ['Patient Registrations', String(report.summary.patientRegistrations)],
      ['Appointments', String(report.summary.appointments)],
      ['Consultations Completed', String(report.summary.consultations)],
      ['Average Waiting Time (min)', String(report.summary.avgWaitTimeMinutes)],
      ['Pharmacy Orders', String(report.summary.pharmacyOrders)],
      ['Pharmacy Dispensed', String(report.summary.pharmacyDispensed)],
      ['Inventory Units Consumed', String(report.summary.inventoryUnitsConsumed)],
      ['Inventory Units Restocked', String(report.summary.inventoryUnitsRestocked)],
      ['Actual Payment Revenue', String(report.summary.paymentRevenue)],
      ['Settled Payment Transactions', String(report.summary.paymentTransactions)],
      [],
      ['Department', 'Appointments', 'Completed'],
      ...report.departmentPerformance.map((d) => [
        d.name,
        String(d.appointments),
        String(d.completed),
      ]),
      [],
      ['Doctor', 'Specialty', 'Appointments', 'Consultations', 'Completion Rate (%)'],
      ...report.doctorUtilization.map((d) => [
        d.doctorName,
        d.specialty,
        String(d.appointments),
        String(d.consultations),
        String(d.completionRatePct),
      ]),
    ];

    const csv = rows.map((r) => r.map(sanitizeCsvCell).join(',')).join('\n');
    downloadBlob(
      csv,
      `mediflow-analytics-${activeHospital.id.slice(0, 8)}-${startDate}-to-${endDate}.csv`,
      'text/csv;charset=utf-8;'
    );
    notifyToast(t("CSV analytics report downloaded."), 'success');
  };

  // Export Excel-compatible Spreadsheet (.xls HTML table; escaped + formula-safe + DOMPurify sanitized)
  const handleExportSpreadsheet = () => {
    if (!report) return;
    const cell = (v: unknown) => escapeHtmlText(neutralizeSpreadsheetFormula(v));
    const rawHtml = `<!DOCTYPE html><html><head><meta charset="utf-8" /></head><body>
      <h2>Waitless Turn — Hospital Analytics Report</h2>
      <p><b>Hospital:</b> ${escapeHtmlText(activeHospital.name)} | <b>Period:</b> ${escapeHtmlText(report.period)} | <b>Range:</b> ${escapeHtmlText(startDate)} to ${escapeHtmlText(endDate)} | <b>Generated:</b> ${escapeHtmlText(report.generatedAt)}</p>
      <table border="1" cellspacing="0" cellpadding="6">
        <tr><th>Metric</th><th>Value</th></tr>
        <tr><td>Patient Registrations</td><td>${cell(report.summary.patientRegistrations)}</td></tr>
        <tr><td>Appointments</td><td>${cell(report.summary.appointments)}</td></tr>
        <tr><td>Consultations</td><td>${cell(report.summary.consultations)}</td></tr>
        <tr><td>Avg Wait Time (min)</td><td>${cell(report.summary.avgWaitTimeMinutes)}</td></tr>
        <tr><td>Pharmacy Orders</td><td>${cell(report.summary.pharmacyOrders)}</td></tr>
        <tr><td>Inventory Consumed (units)</td><td>${cell(report.summary.inventoryUnitsConsumed)}</td></tr>
        <tr><td>Actual Payment Revenue</td><td>${cell(report.summary.paymentRevenue)}</td></tr>
      </table>
      <h3>Department Performance</h3>
      <table border="1" cellspacing="0" cellpadding="6">
        <tr><th>Department</th><th>Appointments</th><th>Completed</th></tr>
        ${report.departmentPerformance
          .map(
            (d) =>
              `<tr><td>${cell(d.name)}</td><td>${cell(d.appointments)}</td><td>${cell(d.completed)}</td></tr>`
          )
          .join('')}
      </table>
      <h3>Doctor Utilization</h3>
      <table border="1" cellspacing="0" cellpadding="6">
        <tr><th>Doctor</th><th>Specialty</th><th>Appointments</th><th>Consultations</th><th>Completion %</th></tr>
        ${report.doctorUtilization
          .map(
            (d) =>
              `<tr><td>${cell(d.doctorName)}</td><td>${cell(d.specialty)}</td><td>${cell(d.appointments)}</td><td>${cell(d.consultations)}</td><td>${cell(d.completionRatePct)}%</td></tr>`
          )
          .join('')}
      </table>
    </body></html>`;
    const safeHtml = sanitizePrintableDocumentHtml(rawHtml);
    downloadBlob(
      safeHtml,
      `mediflow-analytics-${activeHospital.id.slice(0, 8)}-${startDate}-to-${endDate}.xls`,
      'application/vnd.ms-excel;charset=utf-8;'
    );
    notifyToast(t("Spreadsheet (.xls) report downloaded."), 'success');
  };

  // Download / Print PDF via hidden sandboxed srcdoc iframe (never calls doc.write or window.open)
  const handleExportPdf = () => {
    if (!report) return;
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';

    const safeHtml = sanitizePrintableDocumentHtml(`<!DOCTYPE html><html><head><title>Waitless Turn Analytics Report</title>
      <style>
        body { font-family: system-ui, -apple-system, sans-serif; color: #0F172A; padding: 28px; font-size: 12px; }
        h1 { font-size: 20px; margin: 0 0 4px 0; }
        .meta { color: #475569; margin-bottom: 18px; }
        .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
        .kpi { border: 1px solid #CBD5E1; border-radius: 8px; padding: 10px; }
        .kpi-label { font-size: 11px; color: #64748B; }
        .kpi-val { font-size: 18px; font-weight: 700; margin-top: 4px; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 18px; }
        th, td { border: 1px solid #E2E8F0; padding: 7px 9px; text-align: left; }
        th { background: #F8FAFC; font-weight: 600; }
      </style>
    </head><body>
      <h1>${escapeHtmlText(activeHospital.name)} — Hospital Performance Report</h1>
      <div class="meta">Scope: ${escapeHtmlText(scopeBranchOnly ? activeBranch.name : 'All Branches')} · Period: ${escapeHtmlText(report.period.toUpperCase())} (${escapeHtmlText(startDate)} to ${escapeHtmlText(endDate)}) · Data Source: ${escapeHtmlText(report.source)} · Generated: ${escapeHtmlText(report.generatedAt)}</div>
      <div class="grid">
        <div class="kpi"><div class="kpi-label">Patient Registrations</div><div class="kpi-val">${escapeHtmlText(report.summary.patientRegistrations)}</div></div>
        <div class="kpi"><div class="kpi-label">Appointments</div><div class="kpi-val">${escapeHtmlText(report.summary.appointments)}</div></div>
        <div class="kpi"><div class="kpi-label">Consultations</div><div class="kpi-val">${escapeHtmlText(report.summary.consultations)}</div></div>
        <div class="kpi"><div class="kpi-label">Avg Wait Time</div><div class="kpi-val">${escapeHtmlText(report.summary.avgWaitTimeMinutes)} min</div></div>
        <div class="kpi"><div class="kpi-label">Pharmacy Orders</div><div class="kpi-val">${escapeHtmlText(report.summary.pharmacyOrders)}</div></div>
        <div class="kpi"><div class="kpi-label">Dispensed Orders</div><div class="kpi-val">${escapeHtmlText(report.summary.pharmacyDispensed)}</div></div>
        <div class="kpi"><div class="kpi-label">Inventory Consumed</div><div class="kpi-val">${escapeHtmlText(report.summary.inventoryUnitsConsumed)} units</div></div>
        <div class="kpi"><div class="kpi-label">Actual Payment Revenue</div><div class="kpi-val">₹${escapeHtmlText(report.summary.paymentRevenue.toLocaleString())}</div></div>
      </div>
      <h2>Department Performance</h2>
      <table><tr><th>Department</th><th>Appointments</th><th>Completed</th></tr>
      ${report.departmentPerformance.map((d) => `<tr><td>${escapeHtmlText(d.name)}</td><td>${escapeHtmlText(d.appointments)}</td><td>${escapeHtmlText(d.completed)}</td></tr>`).join('')}
      </table>
      <h2>Doctor Utilization</h2>
      <table><tr><th>Doctor</th><th>Specialty</th><th>Appointments</th><th>Consultations</th><th>Completion %</th></tr>
      ${report.doctorUtilization.map((d) => `<tr><td>${escapeHtmlText(d.doctorName)}</td><td>${escapeHtmlText(d.specialty)}</td><td>${escapeHtmlText(d.appointments)}</td><td>${escapeHtmlText(d.consultations)}</td><td>${escapeHtmlText(d.completionRatePct)}%</td></tr>`).join('')}
      </table>
    </body></html>`);

    iframe.onload = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => {
        if (document.body.contains(iframe)) document.body.removeChild(iframe);
      }, 1000);
    };
    iframe.srcdoc = safeHtml;
    document.body.appendChild(iframe);
    notifyToast(t("PDF print dialog prepared with accurate report timestamps."), 'info');
  };

  return (
    <div className="space-y-6">
      {/* Header & Report Export Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
            {t("Hospital Admin Analytics ·")}{' '} {report?.source === 'postgresql' ? 'Authoritative PostgreSQL Data' : 'Demo Workspace Data'}
          </p>
          <h1 className="text-2xl font-display font-bold tracking-tight text-[#0F172A] mt-0.5">
            {t("Hospital Performance & Revenue Intelligence")}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {activeHospital.name} ·{' '}
            {report?.generatedAt
              ? `Snapshot generated ${new Date(report.generatedAt).toLocaleString()}`
              : 'Loading report timestamp...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!report}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-[#2563EB] disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            {t("Export CSV")}
          </button>
          <button
            type="button"
            onClick={handleExportSpreadsheet}
            disabled={!report}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-[#2563EB] disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A]" />
            {t("Excel (.xls)")}
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!report}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-40"
          >
            <FileText className="w-3.5 h-3.5" />
            {t("Download PDF Report")}
          </button>
        </div>
      </div>

      {/* Period, Date Range & Branch Scope Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 p-0.5 bg-slate-50">
            {(['daily', 'monthly', 'annual'] as PeriodOption[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                  period === p ? 'bg-[#2563EB] text-white' : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
            />
            <span className="text-slate-400">{t("to")}</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={scopeBranchOnly}
              onChange={(e) => setScopeBranchOnly(e.target.checked)}
              className="accent-[#2563EB]"
            />
            {t("Filter to")}{' '} {activeBranch.name} {t("only")}
          </label>
          {!isDemoMode && (
            <button
              type="button"
              onClick={loadLiveAnalytics}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t("Refresh")}
            </button>
          )}
        </div>
      </div>

      {liveError && !isDemoMode && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700">
          {liveError}
        </div>
      )}

      {report && (
        <>
          {/* Primary KPI Band (Single-elevation bordered cards, tabular-nums) */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                label: t("Patient Registrations"),
                value: report.summary.patientRegistrations.toLocaleString(),
                delta: formatDelta(report.summary.patientRegistrationsDeltaPct),
                sub: 'Verified hospital registrations',
              },
              {
                label: t("Appointments & Consultations"),
                value: `${report.summary.appointments.toLocaleString()} / ${report.summary.consultations.toLocaleString()}`,
                delta: formatDelta(report.summary.appointmentsDeltaPct),
                sub: 'Booked vs completed visits',
              },
              {
                label: t("Avg. Waiting Time"),
                value: `${report.summary.avgWaitTimeMinutes} min`,
                delta: null,
                sub: `${report.summary.waitSampleSize} timestamped queue samples`,
              },
              {
                label: t("Actual Payment Revenue"),
                value: `₹${report.summary.paymentRevenue.toLocaleString()}`,
                delta: formatDelta(report.summary.paymentRevenueDeltaPct),
                sub: `${report.summary.paymentTransactions} settled transactions · ${report.summary.pharmacyDispensed}/${report.summary.pharmacyOrders} Rx dispensed`,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1.5"
              >
                <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                <p className="text-2xl font-mono font-bold tabular-nums text-[#0F172A]">
                  {kpi.value}
                </p>
                {kpi.delta ? (
                  <p
                    className={`text-[11px] font-semibold flex items-center gap-1 ${
                      kpi.delta.positive ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {kpi.delta.positive ? (
                      <TrendingUp className="w-3 h-3" />
                    ) : (
                      <TrendingDown className="w-3 h-3" />
                    )}
                    {kpi.delta.text}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500">{kpi.sub}</p>
                )}
              </div>
            ))}
          </section>

          {/* Pharmacy & Inventory Operational Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-slate-200 rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden">
            <div className="p-4">
              <p className="text-xs text-slate-500">{t("Pharmacy Sales Orders")}</p>
              <p className="text-xl font-mono font-bold tabular-nums text-[#0F172A] mt-1">
                {report.summary.pharmacyOrders}{' '}
                <span className="text-xs font-sans font-normal text-slate-500">
                  ({report.summary.pharmacyDispensed} {t("dispensed)")}
                </span>
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">{t("Inventory Consumption")}</p>
              <p className="text-xl font-mono font-bold tabular-nums text-[#0F172A] mt-1">
                {report.summary.inventoryUnitsConsumed} {t("units")}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-slate-500">{t("Inventory Restocked")}</p>
              <p className="text-xl font-mono font-bold tabular-nums text-emerald-700 mt-1">
                +{report.summary.inventoryUnitsRestocked} {t("units")}
              </p>
            </div>
          </section>

          {report.advancedLocked && (
            <section className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-2xl p-5">
              <h2 className="text-base font-bold text-[#0F172A]">{t("Advanced analytics is an add-on")}</h2>
              <p className="text-sm text-slate-700 mt-1">
                {t("Trends, department performance, doctor utilisation, no-show and cancellation rates, and CSV export unlock with the Analytics add-on (₹6,000 per month). Contact the Waitless Turn team to switch it on for your hospital.")}
              </p>
            </section>
          )}

          {report.advanced && (
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Completion rate', report.advanced.completionRatePct],
                ['No-show rate', report.advanced.noShowRatePct],
                ['Cancellation rate', report.advanced.cancellationRatePct],
              ].map(([label, v]) => (
                <div key={String(label)} className="bg-white border border-slate-200 rounded-2xl p-4">
                  <p className="text-xs text-slate-500">{label}</p>
                  <p className="text-2xl font-bold text-[#0F172A] tabular-nums">{v}%</p>
                </div>
              ))}
              <div className="bg-white border border-slate-200 rounded-2xl p-4">
                <p className="text-xs text-slate-500">{t("Appointments by status")}</p>
                <p className="text-xs text-slate-700 mt-1">
                  {report.advanced.statusBreakdown.filter((s) => s.count > 0).map((s) => `${s.status} ${s.count}`).join(' · ') || 'None in range'}
                </p>
              </div>
            </section>
          )}

          {/* Charts Row 1 */}
          {!report.advancedLocked && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <section className="xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
              <div className="mb-4">
                <h2 className="text-base font-bold text-[#0F172A]">
                  {t("Patient Flow & Consultation Trend (")}{period})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t("Computed strictly from actual database timestamps (")}{startDate} – {endDate})
                </p>
              </div>
              <div className="h-72 w-full">
                {report.timeline.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={report.timeline} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Area
                        type="monotone"
                        dataKey="appointments"
                        name="Appointments"
                        stroke="#2563EB"
                        fill="#2563EB"
                        fillOpacity={0.12}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="consultations"
                        name="Consultations"
                        stroke="#16A34A"
                        fill="#16A34A"
                        fillOpacity={0.1}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    {t("No activity recorded in PostgreSQL for the selected date range.")}
                  </div>
                )}
              </div>
            </section>

            <section className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-5">
              <div className="mb-4">
                <h2 className="text-base font-bold text-[#0F172A]">{t("Department Performance")}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t("Total vs completed appointments per department")}
                </p>
              </div>
              <div className="h-72 w-full">
                {report.departmentPerformance.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={report.departmentPerformance}
                      margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="appointments" name="Appointments" fill="#2563EB" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="completed" name="Completed" fill="#16A34A" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    {t("No department data found for this range.")}
                  </div>
                )}
              </div>
            </section>
          </div>
          )}

          {/* Doctor Utilization Table */}
          {!report.advancedLocked && (
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">{t("Doctor Utilization Breakdown")}</h2>
                <p className="text-xs text-slate-500">
                  {t("Real consultation volume and completion rates per clinician")}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">
                {report.doctorUtilization.length} {t("clinicians")}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-5 py-3 font-semibold">{t("Doctor")}</th>
                    <th className="px-5 py-3 font-semibold">{t("Specialty")}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t("Appointments")}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t("Consultations")}</th>
                    <th className="px-5 py-3 font-semibold text-right">{t("Completion Rate")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.doctorUtilization.map((doc) => (
                    <tr key={doc.doctorId} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-semibold text-[#0F172A]">{doc.doctorName}</td>
                      <td className="px-5 py-3 text-slate-600">{doc.specialty}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">
                        {doc.appointments}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">
                        {doc.consultations}
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-semibold tabular-nums text-[#2563EB]">
                        {doc.completionRatePct}%
                      </td>
                    </tr>
                  ))}
                  {report.doctorUtilization.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                        {t("No doctor consultation records for the selected period.")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}
        </>
      )}
    </div>
  );
};
