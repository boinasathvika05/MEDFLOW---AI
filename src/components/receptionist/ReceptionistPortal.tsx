import { CheckinVerifyModal } from '../careops/InviteModules';
import { PatientAccessRequestsModule } from './PatientAccessRequestsModule';
import { BillingModule, DocumentRequestsModule } from '../careops/CareOpsModules';
import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bell,
  Building2,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Stethoscope,
  Ticket,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { getTodayISO } from '../../data/seedData';
import { Appointment, Patient, ReceptionistTab } from '../../types/mediflow';
import {
  formatTimeShort,
  formatTimeSlot12h,
  generateTimeSlotsForDoctor,
  getDoctorQueueSnapshot,
} from '../../utils/queueCalculations';
import { DoctorAvatar, Modal, StatusLabel } from '../shared/UIPrimitives';
import { LiveWaitingListDashboard } from '../admin/LiveQueuesModule';
import { NotificationsModule } from '../admin/NotificationsModule';
import { WeekStrip } from '../ui/WeekStrip';
import { t } from '../../i18n';

interface ReceptionistPortalProps {
  activeTab: ReceptionistTab;
  onNavigateTab: (tab: ReceptionistTab) => void;
}

export const ReceptionistPortal: React.FC<ReceptionistPortalProps> = ({
  activeTab,
  onNavigateTab,
}) => {
  const {
    state,
    session,
    activeHospital,
    activeBranch,
    addPatient,
    bookAppointment,
    rescheduleAppointment,
    cancelAppointment,
    checkInAppointment,
    registerWalkIn,
    sendAppointmentUpdateNotification,
  } = useMediFlow();

  const today = getTodayISO();
  const branchHospitalId = session?.hospitalId ?? activeHospital.id;
  const branchId = session?.branchId ?? activeBranch.id;

  const assignedHospital = useMemo(
    () => state.hospitals.find((h) => h.id === branchHospitalId) ?? activeHospital,
    [state.hospitals, branchHospitalId, activeHospital]
  );

  const assignedBranch = useMemo(
    () =>
      assignedHospital.branches.find((b) => b.id === branchId) ??
      assignedHospital.branches[0] ??
      activeBranch,
    [assignedHospital, branchId, activeBranch]
  );

  const staffProfile = useMemo(
    () => state.staff.find((s) => s.id === session?.userId),
    [state.staff, session?.userId]
  );

  // Strictly branch-scoped doctors, appointments, and queue entries
  const branchDoctors = useMemo(
    () =>
      state.doctors.filter(
        (d) => d.hospitalId === branchHospitalId && d.branchId === branchId && d.active
      ),
    [state.doctors, branchHospitalId, branchId]
  );

  const branchAppointments = useMemo(
    () =>
      state.appointments
        .filter((a) => a.hospitalId === branchHospitalId && a.branchId === branchId)
        .sort((a, b) => `${b.date} ${b.timeSlot}`.localeCompare(`${a.date} ${a.timeSlot}`)),
    [state.appointments, branchHospitalId, branchId]
  );

  const todaysBranchAppointments = useMemo(
    () =>
      branchAppointments
        .filter((a) => a.date === today)
        .sort((a, b) => a.timeSlot.localeCompare(b.timeSlot)),
    [branchAppointments, today]
  );

  const pendingCheckInAppointments = useMemo(
    () => todaysBranchAppointments.filter((a) => a.status === 'confirmed'),
    [todaysBranchAppointments]
  );

  const branchQueueEntries = useMemo(
    () =>
      state.queueEntries.filter(
        (q) => q.hospitalId === branchHospitalId && q.branchId === branchId
      ),
    [state.queueEntries, branchHospitalId, branchId]
  );

  const branchWalkInsToday = useMemo(
    () =>
      branchQueueEntries
        .filter((q) => q.type === 'walk-in')
        .sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt)),
    [branchQueueEntries]
  );

  // --- Patient Registration State ---
  const [regForm, setRegForm] = useState({
    name: '',
    phone: '',
    email: '',
    age: 32,
    gender: 'Female' as Patient['gender'],
    bloodGroup: 'O+',
    dateOfBirth: '1994-05-12',
    address: '',
    emergencyContact: '',
    preferredLanguage: 'English' as NonNullable<Patient['preferredLanguage']>,
  });
  const [lastRegisteredPatient, setLastRegisteredPatient] = useState<Patient | null>(null);

  // --- Patient Search State ---
  const [patientSearch, setPatientSearch] = useState('');
  const [selectedSearchPatientId, setSelectedSearchPatientId] = useState<string | null>(null);

  // --- Book Appointment State ---
  const [bookingPatientId, setBookingPatientId] = useState(() => state.patients[0]?.id ?? '');
  const [bookingDeptId, setBookingDeptId] = useState<string>('all');
  const [bookingDoctorId, setBookingDoctorId] = useState(() => branchDoctors[0]?.id ?? '');
  const [bookingDate, setBookingDate] = useState(today);
  const [bookingSlot, setBookingSlot] = useState('');
  const [bookingReason, setBookingReason] = useState('');

  // --- Manage Appointments State ---
  const [apptSearch, setApptSearch] = useState('');
  const [apptStatusFilter, setApptStatusFilter] = useState('all');
  const [apptDoctorFilter, setApptDoctorFilter] = useState('all');
  const [rescheduleTarget, setRescheduleTarget] = useState<Appointment | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(today);
  const [rescheduleSlot, setRescheduleSlot] = useState('11:00');
  const [rescheduleDoctorId, setRescheduleDoctorId] = useState('');
  const [updateTarget, setUpdateTarget] = useState<Appointment | null>(null);
  const [updateMessage, setUpdateMessage] = useState('');

  // --- Walk-in Registration State ---
  const [walkInPatientId, setWalkInPatientId] = useState(() => state.patients[0]?.id ?? '');
  const [walkInDoctorId, setWalkInDoctorId] = useState(() => branchDoctors[0]?.id ?? '');
  const [walkInReason, setWalkInReason] = useState('');
  const [walkInPriority, setWalkInPriority] = useState<'normal' | 'emergency'>('normal');

  // --- Patient Check-In State ---
  const [checkInSearch, setCheckInSearch] = useState('');
  const [verifyAppt, setVerifyAppt] = useState<Appointment | null>(null);
  const [lastCheckedInInfo, setLastCheckedInInfo] = useState<{
    token: string;
    patientName: string;
    doctorName: string;
    room: string;
  } | null>(null);

  // --- Notifications quick update state ---
  const [notifApptId, setNotifApptId] = useState(() => branchAppointments[0]?.id ?? '');
  const [notifMsg, setNotifMsg] = useState('');

  // --- Desk Preferences (Local front-desk UI preferences only) ---
  const [compactRows, setCompactRows] = useState(false);
  const [autoShowTokenReceipt, setAutoShowTokenReceipt] = useState(true);

  if (session?.role !== 'receptionist') {
    return (
      <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-6 flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-bold text-[#991B1B]">{t("Unauthorized Portal Access")}</h2>
          <p className="text-xs text-[#7F1D1D] mt-1">
            {t("The Receptionist Portal is strictly restricted to authenticated hospital receptionist accounts.")}
          </p>
        </div>
      </div>
    );
  }

  // Helper lookups
  const getPatient = (id: string) => state.patients.find((p) => p.id === id);
  const getDoctor = (id: string) => state.doctors.find((d) => d.id === id);
  const getDept = (id: string) => state.departments.find((d) => d.id === id);

  const filteredBookingDoctors = branchDoctors.filter(
    (d) => bookingDeptId === 'all' || d.departmentId === bookingDeptId
  );
  const effectiveBookingDoctor =
    filteredBookingDoctors.find((d) => d.id === bookingDoctorId) ?? filteredBookingDoctors[0];
  const bookingSlots = effectiveBookingDoctor
    ? generateTimeSlotsForDoctor(effectiveBookingDoctor, bookingDate, state.appointments)
    : [];

  const waitingBranchCount = branchQueueEntries.filter(
    (q) => q.status === 'waiting' || q.status === 'called'
  ).length;
  const availableBranchDoctorsCount = branchDoctors.filter(
    (d) => d.availability === 'available'
  ).length;

  const handleCheckIn = (appt: Appointment) => {
    const res = checkInAppointment(appt.id, session.name);
    if (res.ok && res.data) {
      const pat = getPatient(appt.patientId);
      const doc = getDoctor(appt.doctorId);
      if (autoShowTokenReceipt) {
        setLastCheckedInInfo({
          token: res.data.tokenNumber,
          patientName: pat?.name ?? 'Patient',
          doctorName: doc?.name ?? 'Doctor',
          room: doc?.roomNumber ?? 'Consultation Suite',
        });
      }
    }
  };

  // =========================================================================
  // 1. FRONT DESK — DASHBOARD
  // =========================================================================
  if (activeTab === 'dashboard') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              {t("Front Desk Operations ·")}{' '} {assignedHospital.name}
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              {t("Receptionist Dashboard —")}{' '} {assignedBranch.name}
            </h1>
            <p className="text-xs text-[#546860] mt-1">
              {t("Branch-isolated front desk workspace (")}{assignedBranch.code}{t(") · Register patients, book appointments, manage walk-ins, and check in arrivals.")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('patient-registration')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {t("Register Patient")}
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('patient-checkin')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              <UserCheck className="w-3.5 h-3.5" />
              {t("Patient Check-In (")}{pendingCheckInAppointments.length})
            </button>
          </div>
        </div>

        {/* Front Desk Summary Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Today's Appointments")}</span>
              <CalendarCheck className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              {todaysBranchAppointments.filter((a) => a.status !== 'cancelled').length}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{assignedBranch.name}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Pending Check-In")}</span>
              <UserCheck className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#0F7655] tabular-nums mt-1.5">
              {pendingCheckInAppointments.length}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Confirmed arrivals awaiting desk")}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Waiting in Branch Queues")}</span>
              <Users className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              {waitingBranchCount}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Across")}{' '} {branchDoctors.length} {t("branch doctors")}</p>
          </div>

          <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
            <div className="flex items-center justify-between text-[#546860]">
              <span className="text-xs font-medium">{t("Doctors Available")}</span>
              <Stethoscope className="w-4 h-4 text-[#0F7655]" />
            </div>
            <p className="text-2xl font-bold text-[#10211B] tabular-nums mt-1.5">
              {availableBranchDoctorsCount} / {branchDoctors.length}
            </p>
            <p className="text-[11px] text-[#647870] mt-0.5">{t("Active on this campus today")}</p>
          </div>
        </div>

        {/* Quick Action Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              tab: 'patient-registration' as ReceptionistTab,
              title: t("New Patient Registration"),
              desc: t("Create patient MRN & front-desk record"),
              icon: UserPlus,
            },
            {
              tab: 'book-appointment' as ReceptionistTab,
              title: t("Book Appointment"),
              desc: t("Reserve a doctor slot for this branch"),
              icon: CalendarCheck,
            },
            {
              tab: 'walkins' as ReceptionistTab,
              title: t("Walk-in Registration"),
              desc: t("Issue immediate token into doctor queue"),
              icon: Ticket,
            },
            {
              tab: 'live-queues' as ReceptionistTab,
              title: t("Live Queue Overview"),
              desc: t("Monitor waiting durations & estimates"),
              icon: Activity,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.tab}
                type="button"
                onClick={() => onNavigateTab(item.tab)}
                className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 transition-colors space-y-1.5"
              >
                <div className="w-8 h-8 rounded-lg bg-[#ECF6F2] text-[#0F7655] flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="text-sm font-bold text-[#10211B]">{item.title}</div>
                <p className="text-xs text-[#546860]">{item.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Pending Arrivals Check-in Queue */}
        <section className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8EFEA] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#10211B]">
                {t("Today's Pending Arrivals (")}{pendingCheckInAppointments.length})
              </h2>
              <p className="text-xs text-[#546860] mt-0.5">
                {t("Check in confirmed patients upon arrival to assign their live doctor queue token.")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('manage-appointments')}
              className="text-xs font-semibold text-[#0F7655] hover:underline"
            >
              {t("Manage All Appointments")}
            </button>
          </div>

          {pendingCheckInAppointments.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#546860]">
              {t("All scheduled appointments for today at")}{' '} {assignedBranch.name} {t("have been checked in.")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] border-b border-[#E8EFEA] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                    <th className="py-3 px-4">{t("Booking Code")}</th>
                    <th className="py-3 px-4">{t("Patient")}</th>
                    <th className="py-3 px-4">{t("Slot Time")}</th>
                    <th className="py-3 px-4">{t("Doctor & Suite")}</th>
                    <th className="py-3 px-4">{t("Status")}</th>
                    <th className="py-3 px-4 text-right">{t("Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECF2EE] text-sm">
                  {pendingCheckInAppointments.map((appt) => {
                    const pat = getPatient(appt.patientId);
                    const doc = getDoctor(appt.doctorId);
                    return (
                      <tr key={appt.id} className="hover:bg-[#FAFDFB]">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0F7655]">
                          {appt.bookingCode}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#10211B]">{pat?.name ?? 'Patient'}</div>
                          <div className="text-[11px] font-mono text-[#647870]">{pat?.mrn}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#10211B]">
                          {formatTimeSlot12h(appt.timeSlot)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-xs font-semibold text-[#10211B]">{doc?.name}</div>
                          <div className="text-[11px] text-[#647870]">{doc?.roomNumber}</div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusLabel status={appt.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleCheckIn(appt)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            {t("Check In")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Live Branch Waiting List Preview */}
        <LiveWaitingListDashboard
          lockedHospitalId={branchHospitalId}
          lockedBranchId={branchId}
          readOnlyClinicalActions
          hideSummaryCards
        />
      </div>
    );
  }

  // =========================================================================
  // 2. FRONT DESK — PATIENT REGISTRATION
  // =========================================================================
  if (activeTab === 'patient-registration') {
    const handleRegisterPatient = (e: React.FormEvent) => {
      e.preventDefault();
      if (!regForm.name.trim() || !regForm.phone.trim()) return;
      const res = addPatient({
        name: regForm.name.trim(),
        phone: regForm.phone.trim(),
        email:
          regForm.email.trim() ||
          `${regForm.name.trim().toLowerCase().replace(/\s+/g, '.')}@demo-mail.org`,
        age: Number(regForm.age) || 30,
        gender: regForm.gender,
        bloodGroup: regForm.bloodGroup,
        dateOfBirth: regForm.dateOfBirth,
        address: regForm.address.trim() || assignedBranch.city,
        emergencyContact: regForm.emergencyContact.trim() || 'Not provided',
        preferredLanguage: regForm.preferredLanguage,
      });
      if (res.ok && res.data) {
        setLastRegisteredPatient(res.data);
        setBookingPatientId(res.data.id);
        setWalkInPatientId(res.data.id);
        setRegForm({
          name: '',
          phone: '',
          email: '',
          age: 32,
          gender: 'Female',
          bloodGroup: 'O+',
          dateOfBirth: '1994-05-12',
          address: '',
          emergencyContact: '',
          preferredLanguage: 'English',
        });
      }
    };

    return (
      <div className="space-y-6 max-w-3xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Front Desk Registration ·")}{' '} {assignedBranch.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Register New Patient")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Newly registered patients immediately receive a unique MRN and become available across Admin, Receptionist, Doctor, and Patient portals.")}
          </p>
        </div>

        {lastRegisteredPatient && (
          <div className="bg-[#ECF6F2] border border-[#CDE6DA] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-[#0F7655] shrink-0 mt-0.5" />
              <div className="text-xs text-[#0B4F39]">
                <p className="font-bold text-sm">
                  {t("Registered")}{' '} {lastRegisteredPatient.name} ({lastRegisteredPatient.mrn})
                </p>
                <p className="mt-0.5">
                  {t("Patient profile saved. Proceed directly to appointment booking or walk-in queue entry.")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateTab('book-appointment')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
              >
                {t("Book Appointment")}
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('walkins')}
                className="px-3 py-1.5 text-xs font-semibold text-[#0F7655] bg-white border border-[#CDE6DA] rounded-lg"
              >
                {t("Register Walk-In")}
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleRegisterPatient}
          className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Full Legal Name *")}
              </label>
              <input
                type="text"
                required
                value={regForm.name}
                onChange={(e) => setRegForm((p) => ({ ...p, name: e.target.value }))}
                placeholder={t("e.g., Jordan Morales")}
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Mobile Phone *")}
              </label>
              <input
                type="text"
                required
                value={regForm.phone}
                onChange={(e) => setRegForm((p) => ({ ...p, phone: e.target.value }))}
                placeholder="(503) 555-7712"
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Email Address (Patient Portal OTP Login)")}
              </label>
              <input
                type="email"
                value={regForm.email}
                onChange={(e) => setRegForm((p) => ({ ...p, email: e.target.value }))}
                placeholder={t("jordan.morales@demo-mail.org")}
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Age *")}</label>
              <input
                type="number"
                min={0}
                max={120}
                required
                value={regForm.age}
                onChange={(e) => setRegForm((p) => ({ ...p, age: Number(e.target.value) }))}
                className="w-full px-3.5 py-2 text-sm font-mono border border-[#DCE5E0] rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Gender")}</label>
              <select
                value={regForm.gender}
                onChange={(e) =>
                  setRegForm((p) => ({ ...p, gender: e.target.value as Patient['gender'] }))
                }
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="Female">{t("Female")}</option>
                <option value="Male">{t("Male")}</option>
                <option value="Non-binary">{t("Non-binary")}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Date of Birth")}
              </label>
              <input
                type="date"
                value={regForm.dateOfBirth}
                onChange={(e) => setRegForm((p) => ({ ...p, dateOfBirth: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Blood Group")}</label>
              <select
                value={regForm.bloodGroup}
                onChange={(e) => setRegForm((p) => ({ ...p, bloodGroup: e.target.value }))}
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Residential Address")}
              </label>
              <input
                type="text"
                value={regForm.address}
                onChange={(e) => setRegForm((p) => ({ ...p, address: e.target.value }))}
                placeholder={t("Street address, city")}
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Emergency Contact")}
              </label>
              <input
                type="text"
                value={regForm.emergencyContact}
                onChange={(e) => setRegForm((p) => ({ ...p, emergencyContact: e.target.value }))}
                placeholder={t("Name & phone number")}
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Preferred Language")}
              </label>
              <select
                value={regForm.preferredLanguage}
                onChange={(e) =>
                  setRegForm((p) => ({
                    ...p,
                    preferredLanguage: e.target.value as NonNullable<Patient['preferredLanguage']>,
                  }))
                }
                className="w-full px-3.5 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {(['English', 'Spanish', 'Hindi', 'French'] as const).map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('patient-search')}
              className="px-4 py-2 text-xs font-semibold text-[#546860] hover:text-[#10211B]"
            >
              {t("Search Existing Patients")}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              <UserPlus className="w-4 h-4" />
              {t("Register Patient")}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // =========================================================================
  // 3. FRONT DESK — PATIENT SEARCH (Demographics & Visits ONLY — No Clinical Notes/Records)
  // =========================================================================
  if (activeTab === 'document-requests') {
    return <DocumentRequestsModule />;
  }

  if (activeTab === 'billing') {
    return <BillingModule />;
  }

  if (activeTab === 'patient-requests') {
    return <PatientAccessRequestsModule hospitalId={branchHospitalId} />;
  }

  if (activeTab === 'patient-search') {
    const q = patientSearch.trim().toLowerCase();
    const matchedPatients = state.patients.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.mrn.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q)
    );
    const inspectedPatient = selectedSearchPatientId
      ? getPatient(selectedSearchPatientId)
      : null;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              {t("Front Desk Directory · Demographics Only")}
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              {t("Patient Search")}
            </h1>
            <p className="text-xs text-[#546860] mt-1">
              {t("Look up patients by name, MRN, phone, or email for scheduling and check-in. Clinical notes, prescriptions, and private medical records remain restricted.")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('patient-registration')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {t("New Patient")}
          </button>
        </div>

        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={patientSearch}
              onChange={(e) => setPatientSearch(e.target.value)}
              placeholder={t("Search by patient name, MRN, phone, or email...")}
              className="w-full pl-9 pr-3 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] border-b border-[#E8EFEA] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                    <th className="py-3 px-4">{t("Patient")}</th>
                    <th className="py-3 px-4">{t("MRN")}</th>
                    <th className="py-3 px-4">{t("Demographics")}</th>
                    <th className="py-3 px-4">{t("Contact")}</th>
                    <th className="py-3 px-4 text-right">{t("Front Desk Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECF2EE] text-sm">
                  {matchedPatients.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedSearchPatientId(p.id)}
                      className={`cursor-pointer transition-colors ${
                        selectedSearchPatientId === p.id ? 'bg-[#ECF6F2]/70' : 'hover:bg-[#FAFDFB]'
                      }`}
                    >
                      <td className={`px-4 font-semibold text-[#10211B] ${compactRows ? 'py-2' : 'py-3'}`}>
                        {p.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#0F7655] font-semibold">
                        {p.mrn}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#546860]">
                        {p.age}y · {p.gender} · {p.bloodGroup}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#546860]">
                        <div>{p.phone}</div>
                        <div className="font-mono text-[11px]">{p.email}</div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setBookingPatientId(p.id);
                              onNavigateTab('book-appointment');
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                          >
                            {t("Book")}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setWalkInPatientId(p.id);
                              onNavigateTab('walkins');
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold text-[#10211B] border border-[#DCE5E0] hover:bg-[#F6F9F7] rounded-lg"
                          >
                            {t("Walk-in")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {matchedPatients.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-xs text-[#546860]">
                        No patients matched &ldquo;{patientSearch}&rdquo;.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-4 bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4 h-fit">
            {inspectedPatient ? (
              <>
                <div className="border-b border-[#ECF2EE] pb-3">
                  <div className="text-xs font-mono font-bold text-[#0F7655]">
                    {inspectedPatient.mrn}
                  </div>
                  <h2 className="text-base font-bold text-[#10211B] mt-0.5">
                    {inspectedPatient.name}
                  </h2>
                  <p className="text-xs text-[#546860]">
                    {inspectedPatient.age} {t("yrs ·")}{' '} {inspectedPatient.gender} {t("· Blood")}{' '} {inspectedPatient.bloodGroup}
                  </p>
                </div>

                <div className="space-y-2 text-xs text-[#3C5048]">
                  <div>
                    <span className="text-[#647870]">{t("Phone:")}</span> {inspectedPatient.phone}
                  </div>
                  <div>
                    <span className="text-[#647870]">{t("Email:")}</span> {inspectedPatient.email}
                  </div>
                  <div>
                    <span className="text-[#647870]">{t("Address:")}</span> {inspectedPatient.address}
                  </div>
                  <div>
                    <span className="text-[#647870]">{t("Emergency Contact:")}</span>{' '}
                    {inspectedPatient.emergencyContact}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#ECF2EE] space-y-2">
                  <div className="text-xs font-bold text-[#10211B]">
                    {t("Branch Appointments (")}{assignedBranch.code})
                  </div>
                  {branchAppointments
                    .filter((a) => a.patientId === inspectedPatient.id)
                    .slice(0, 4)
                    .map((a) => (
                      <div
                        key={a.id}
                        className="p-2.5 bg-[#F6F9F7] border border-[#E2EAE6] rounded-lg text-xs flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-semibold text-[#10211B]">
                            {a.date} · {formatTimeSlot12h(a.timeSlot)}
                          </div>
                          <div className="text-[#546860]">{getDoctor(a.doctorId)?.name}</div>
                        </div>
                        <StatusLabel status={a.status} />
                      </div>
                    ))}
                  {branchAppointments.filter((a) => a.patientId === inspectedPatient.id).length ===
                    0 && (
                    <p className="text-xs text-[#647870]">{t("No appointments recorded at this branch.")}</p>
                  )}
                </div>

                <div className="p-3 bg-[#FAFDFB] border border-[#E2EAE6] rounded-lg text-[11px] text-[#546860] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0F7655] shrink-0 mt-0.5" />
                  <span>
                    {t("Privacy enforced: clinical consultation notes, prescriptions, and private medical documents are hidden from Front Desk accounts.")}
                  </span>
                </div>
              </>
            ) : (
              <div className="text-center py-8 text-xs text-[#546860]">
                {t("Select any patient row to view front-desk demographics and branch appointments.")}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 4. APPOINTMENT OPERATIONS — BOOK APPOINTMENT
  // =========================================================================
  if (activeTab === 'book-appointment') {
    const handleBook = (e: React.FormEvent) => {
      e.preventDefault();
      if (!bookingPatientId || !effectiveBookingDoctor || !bookingSlot) return;
      const res = bookAppointment({
        hospitalId: branchHospitalId,
        branchId,
        departmentId: effectiveBookingDoctor.departmentId,
        doctorId: effectiveBookingDoctor.id,
        patientId: bookingPatientId,
        date: bookingDate,
        timeSlot: bookingSlot,
        reason: bookingReason.trim() || 'Outpatient consultation',
      });
      if (res.ok) {
        setBookingSlot('');
        setBookingReason('');
        onNavigateTab('manage-appointments');
      }
    };

    const branchDepartmentIds = new Set(branchDoctors.map((d) => d.departmentId));
    const branchDepartments = state.departments.filter((dept) => branchDepartmentIds.has(dept.id));

    return (
      <div className="space-y-6 max-w-3xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Appointment Scheduling ·")}{' '} {assignedBranch.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Book Appointment")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Schedule an outpatient appointment with any active doctor assigned to")}{' '} {assignedBranch.name}{t(". Double-booking is blocked automatically.")}
          </p>
        </div>

        <form
          onSubmit={handleBook}
          className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Select Patient *")}
              </label>
              <select
                required
                value={bookingPatientId}
                onChange={(e) => setBookingPatientId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.mrn}) · {p.phone}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Department (")}{assignedBranch.code})
              </label>
              <select
                value={bookingDeptId}
                onChange={(e) => {
                  setBookingDeptId(e.target.value);
                  setBookingSlot('');
                }}
                className="w-full px-3.5 py-2.5 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="all">{t("All Branch Departments")}</option>
                {branchDepartments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Assigned Branch Doctor *")}
              </label>
              <select
                required
                value={effectiveBookingDoctor?.id ?? ''}
                onChange={(e) => {
                  setBookingDoctorId(e.target.value);
                  setBookingSlot('');
                }}
                className="w-full px-3.5 py-2.5 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {filteredBookingDoctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.name} — {doc.specialization} ({doc.roomNumber})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Appointment Date *")}
              </label>
              <WeekStrip min={today} value={bookingDate} onChange={(iso) => {
                  setBookingDate(iso);
                  setBookingSlot('');
                }} />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Visit Reason")}
              </label>
              <input
                type="text"
                value={bookingReason}
                onChange={(e) => setBookingReason(e.target.value)}
                placeholder={t("e.g., Cardiology follow-up")}
                className="w-full px-3.5 py-2.5 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#10211B]">
              {t("Available Time Slots * (")}{effectiveBookingDoctor?.name ?? 'Select doctor'})
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {bookingSlots.map((s) => (
                <button
                  key={s.time}
                  type="button"
                  disabled={s.booked}
                  onClick={() => setBookingSlot(s.time)}
                  className={`py-2 px-2 text-xs font-mono font-semibold rounded-lg border transition-colors ${
                    s.booked
                      ? 'bg-[#F3F6F4] text-[#9EB0A8] border-[#E5ECE8] line-through cursor-not-allowed'
                      : bookingSlot === s.time
                        ? 'bg-[#0F7655] text-white border-[#0F7655]'
                        : 'bg-white text-[#10211B] border-[#DCE5E0] hover:border-[#0F7655]'
                  }`}
                >
                  {formatTimeSlot12h(s.time)}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('manage-appointments')}
              className="px-4 py-2 text-xs font-semibold text-[#546860]"
            >
              {t("Cancel")}
            </button>
            <button
              type="submit"
              disabled={!bookingSlot || !effectiveBookingDoctor}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 rounded-lg"
            >
              <CalendarCheck className="w-4 h-4" />
              {t("Confirm Appointment")}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // =========================================================================
  // 5. APPOINTMENT OPERATIONS — MANAGE APPOINTMENTS
  // =========================================================================
  if (activeTab === 'manage-appointments') {
    const q = apptSearch.trim().toLowerCase();
    const filteredAppts = branchAppointments.filter((a) => {
      if (apptStatusFilter !== 'all' && a.status !== apptStatusFilter) return false;
      if (apptDoctorFilter !== 'all' && a.doctorId !== apptDoctorFilter) return false;
      if (!q) return true;
      const pat = getPatient(a.patientId);
      const doc = getDoctor(a.doctorId);
      return (
        a.bookingCode.toLowerCase().includes(q) ||
        (pat?.name.toLowerCase().includes(q) ?? false) ||
        (pat?.mrn.toLowerCase().includes(q) ?? false) ||
        (doc?.name.toLowerCase().includes(q) ?? false)
      );
    });

    const openReschedule = (appt: Appointment) => {
      setRescheduleTarget(appt);
      setRescheduleDate(appt.date);
      setRescheduleSlot(appt.timeSlot);
      setRescheduleDoctorId(appt.doctorId);
    };

    const handleRescheduleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!rescheduleTarget) return;
      const res = rescheduleAppointment(
        rescheduleTarget.id,
        rescheduleDate,
        rescheduleSlot,
        rescheduleDoctorId !== rescheduleTarget.doctorId ? rescheduleDoctorId : undefined
      );
      if (res.ok) setRescheduleTarget(null);
    };

    const handleSendUpdateSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!updateTarget) return;
      const res = sendAppointmentUpdateNotification(updateTarget.id, updateMessage);
      if (res.ok) {
        setUpdateTarget(null);
        setUpdateMessage('');
      }
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              {t("Appointment Operations ·")}{' '} {assignedBranch.name}
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              {t("Manage Appointments (")}{filteredAppts.length})
            </h1>
            <p className="text-xs text-[#546860] mt-1">
              {t("Check in arrivals, reschedule slots within")}{' '} {assignedBranch.name}{t(", cancel bookings, or send appointment updates to patients.")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('book-appointment')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
          >
            <CalendarCheck className="w-3.5 h-3.5" />
            {t("Book Appointment")}
          </button>
        </div>

        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={apptSearch}
              onChange={(e) => setApptSearch(e.target.value)}
              placeholder={t("Search booking code, patient, doctor...")}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#DCE5E0] rounded-lg"
            />
          </div>
          <select
            value={apptDoctorFilter}
            onChange={(e) => setApptDoctorFilter(e.target.value)}
            aria-label={t("Filter appointments by doctor")}
            className="px-2.5 py-1.5 text-xs border border-[#DCE5E0] rounded-lg bg-white"
          >
            <option value="all">{t("All Branch Doctors")}</option>
            {branchDoctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={apptStatusFilter}
            onChange={(e) => setApptStatusFilter(e.target.value)}
            aria-label={t("Filter appointments by status")}
            className="px-2.5 py-1.5 text-xs border border-[#DCE5E0] rounded-lg bg-white"
          >
            <option value="all">{t("All Statuses")}</option>
            <option value="confirmed">{t("Confirmed")}</option>
            <option value="checked-in">{t("Checked In")}</option>
            <option value="completed">{t("Completed")}</option>
            <option value="cancelled">{t("Cancelled")}</option>
          </select>
        </div>

        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#FAFDFB] border-b border-[#E8EFEA] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                  <th className="py-3 px-4">{t("Code")}</th>
                  <th className="py-3 px-4">{t("Patient")}</th>
                  <th className="py-3 px-4">{t("Date & Slot")}</th>
                  <th className="py-3 px-4">{t("Doctor")}</th>
                  <th className="py-3 px-4">{t("Status")}</th>
                  <th className="py-3 px-4 text-right">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECF2EE] text-sm">
                {filteredAppts.map((appt) => {
                  const pat = getPatient(appt.patientId);
                  const doc = getDoctor(appt.doctorId);
                  const canModify = appt.status === 'confirmed';
                  return (
                    <tr key={appt.id} className="hover:bg-[#FAFDFB]">
                      <td className="py-3 px-4 font-mono text-xs font-bold text-[#0F7655]">
                        {appt.bookingCode}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#10211B]">{pat?.name}</div>
                        <div className="text-[11px] font-mono text-[#647870]">{pat?.mrn}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#10211B] whitespace-nowrap">
                        {appt.date} · {formatTimeSlot12h(appt.timeSlot)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-semibold text-[#10211B]">{doc?.name}</div>
                        <div className="text-[#647870]">{doc?.roomNumber}</div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusLabel status={appt.status} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canModify && (
                            <button
                              type="button"
                              onClick={() => handleCheckIn(appt)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
                            >
                              {t("Check In")}
                            </button>
                          )}
                          {appt.status !== 'cancelled' && appt.status !== 'completed' && (
                            <button
                              type="button"
                              onClick={() => openReschedule(appt)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                            >
                              {t("Reschedule")}
                            </button>
                          )}
                          {appt.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => {
                                setUpdateTarget(appt);
                                setUpdateMessage('');
                              }}
                              title={t("Send appointment update to patient")}
                              className="p-1.5 text-[#546860] hover:text-[#0F7655] border border-[#DCE5E0] rounded-lg"
                            >
                              <Send className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {appt.status !== 'cancelled' && appt.status !== 'completed' && (
                            <button
                              type="button"
                              onClick={() => cancelAppointment(appt.id)}
                              title={t("Cancel appointment")}
                              className="p-1.5 text-[#546860] hover:text-[#B91C1C] border border-[#DCE5E0] rounded-lg"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Reschedule Modal */}
        <Modal
          open={Boolean(rescheduleTarget)}
          onClose={() => setRescheduleTarget(null)}
          title={`Reschedule Appointment ${rescheduleTarget?.bookingCode ?? ''}`}
          maxWidth="md"
        >
          <form onSubmit={handleRescheduleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Branch Doctor")}
              </label>
              <select
                value={rescheduleDoctorId}
                onChange={(e) => setRescheduleDoctorId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {branchDoctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.roomNumber})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("New Date")}</label>
                <WeekStrip min={today} value={rescheduleDate} onChange={(iso) => setRescheduleDate(iso)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#10211B] mb-1">
                  {t("New Time (24h HH:MM)")}
                </label>
                <input
                  type="time"
                  required
                  value={rescheduleSlot}
                  onChange={(e) => setRescheduleSlot(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#DCE5E0] rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2 text-xs text-[#546860]"
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] rounded-lg"
              >
                {t("Save Schedule Change")}
              </button>
            </div>
          </form>
        </Modal>

        {/* Send Appointment Update Modal */}
        <Modal
          open={Boolean(updateTarget)}
          onClose={() => setUpdateTarget(null)}
          title={`Send Update — ${updateTarget?.bookingCode ?? ''}`}
          maxWidth="md"
        >
          <form onSubmit={handleSendUpdateSubmit} className="space-y-4">
            <p className="text-xs text-[#546860]">
              {t("Send an appointment-related update to")}{' '}
              <strong>{updateTarget ? getPatient(updateTarget.patientId)?.name : 'patient'}</strong>.
            </p>
            <textarea
              required
              rows={3}
              value={updateMessage}
              onChange={(e) => setUpdateMessage(e.target.value)}
              placeholder={t("e.g., Please proceed to Floor 2 reception 10 minutes before your slot with your ID.")}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUpdateTarget(null)}
                className="px-4 py-2 text-xs text-[#546860]"
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
                {t("Send Update")}
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // =========================================================================
  // 6. APPOINTMENT OPERATIONS — WALK-IN REGISTRATION
  // =========================================================================
  if (activeTab === 'walkins') {
    const handleWalkIn = (e: React.FormEvent) => {
      e.preventDefault();
      const targetDocId = walkInDoctorId || branchDoctors[0]?.id;
      if (!walkInPatientId || !targetDocId) return;
      const res = registerWalkIn({
        patientId: walkInPatientId,
        doctorId: targetDocId,
        reason: walkInReason.trim() || 'Same-day walk-in consultation',
        priority: walkInPriority,
      });
      if (res.ok) {
        setWalkInReason('');
      }
    };

    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Front Desk Walk-in Desk ·")}{' '} {assignedBranch.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Walk-in Registration")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Register walk-in arrivals directly into a branch doctor's independent queue with an immediate token number.")}
          </p>
        </div>

        <form
          onSubmit={handleWalkIn}
          className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-4 max-w-3xl"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Patient *")}</label>
              <select
                required
                value={walkInPatientId}
                onChange={(e) => setWalkInPatientId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.mrn})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Branch Doctor *")}
              </label>
              <select
                required
                value={walkInDoctorId || branchDoctors[0]?.id || ''}
                onChange={(e) => setWalkInDoctorId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {branchDoctors.map((doc) => {
                  const snap = getDoctorQueueSnapshot(state, doc.id);
                  return (
                    <option key={doc.id} value={doc.id}>
                      {doc.name} ({snap?.waitingEntries.length ?? 0} {t("waiting · ~")}
                      {snap?.estimatedNewWaitMinutes ?? 0}m)
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Priority")}</label>
              <select
                value={walkInPriority}
                onChange={(e) => setWalkInPriority(e.target.value as 'normal' | 'emergency')}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="normal">{t("Standard Walk-in")}</option>
                <option value="emergency">{t("Urgent Triage Priority")}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Reason for Visit")}
              </label>
              <input
                type="text"
                value={walkInReason}
                onChange={(e) => setWalkInReason(e.target.value)}
                placeholder={t("e.g., Acute fever / BP check")}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              <Ticket className="w-4 h-4" />
              {t("Register Walk-in & Issue Token")}
            </button>
          </div>
        </form>

        <section className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8EFEA]">
            <h2 className="text-base font-bold text-[#10211B]">
              {t("Branch Walk-in Tokens (")}{branchWalkInsToday.length})
            </h2>
          </div>
          {branchWalkInsToday.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#546860]">
              {t("No walk-in tokens issued yet at")}{' '} {assignedBranch.name}.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAFDFB] border-b border-[#E8EFEA] text-[11px] font-semibold uppercase tracking-wider text-[#546860]">
                    <th className="py-3 px-4">{t("Token")}</th>
                    <th className="py-3 px-4">{t("Patient")}</th>
                    <th className="py-3 px-4">{t("Doctor")}</th>
                    <th className="py-3 px-4">{t("Checked In")}</th>
                    <th className="py-3 px-4">{t("Status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECF2EE] text-sm">
                  {branchWalkInsToday.map((q) => {
                    const pat = getPatient(q.patientId);
                    const doc = getDoctor(q.doctorId);
                    return (
                      <tr key={q.id} className="hover:bg-[#FAFDFB]">
                        <td className="py-3 px-4 font-mono font-bold text-[#0F7655]">
                          {q.tokenNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#10211B]">{pat?.name}</td>
                        <td className="py-3 px-4 text-xs text-[#3C5048]">{doc?.name}</td>
                        <td className="py-3 px-4 font-mono text-xs text-[#647870]">
                          {formatTimeShort(q.checkedInAt)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusLabel status={q.extendedStatus} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  // =========================================================================
  // 7. APPOINTMENT OPERATIONS — PATIENT CHECK-IN
  // =========================================================================
  if (activeTab === 'patient-checkin') {
    const q = checkInSearch.trim().toLowerCase();
    const eligible = pendingCheckInAppointments.filter((a) => {
      if (!q) return true;
      const pat = getPatient(a.patientId);
      const doc = getDoctor(a.doctorId);
      return (
        a.bookingCode.toLowerCase().includes(q) ||
        (pat?.name.toLowerCase().includes(q) ?? false) ||
        (pat?.mrn.toLowerCase().includes(q) ?? false) ||
        (doc?.name.toLowerCase().includes(q) ?? false)
      );
    });

    return (
      <div className="space-y-6">
        {verifyAppt && (
          <CheckinVerifyModal
            appointmentId={verifyAppt.id}
            hospitalId={branchHospitalId}
            branchId={branchId}
            live={session.mode === 'firebase-auth'}
            fallback={{
              patientName: getPatient(verifyAppt.patientId)?.name ?? 'Patient',
              doctorName: getDoctor(verifyAppt.doctorId)?.name ?? 'Doctor',
              timeLabel: formatTimeSlot12h(verifyAppt.timeSlot),
              bookingCode: verifyAppt.bookingCode,
            }}
            onClose={() => setVerifyAppt(null)}
            onApproved={() => {
              const appt = verifyAppt;
              setVerifyAppt(null);
              handleCheckIn(appt);
            }}
          />
        )}
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Arrival Verification Desk ·")}{' '} {assignedBranch.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Patient Check-In")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Confirm arriving patients to enter them into their assigned doctor's independent live queue and generate their queue token.")}
          </p>
        </div>

        {lastCheckedInInfo && (
          <div className="bg-[#ECF6F2] border border-[#CDE6DA] rounded-xl p-4 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#0F7655] shrink-0 mt-0.5" />
              <div className="text-xs text-[#0B4F39]">
                <p className="text-sm font-bold">
                  {t("Checked In:")}{' '} {lastCheckedInInfo.patientName} {t("— Token")}{' '}
                  <span className="font-mono">{lastCheckedInInfo.token}</span>
                </p>
                <p className="mt-0.5">
                  {t("Entered")}{' '} {lastCheckedInInfo.doctorName}{t("'s live queue (")}{lastCheckedInInfo.room}).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLastCheckedInInfo(null)}
              className="text-xs font-semibold text-[#0F7655] hover:underline shrink-0"
            >
              {t("Dismiss")}
            </button>
          </div>
        )}

        <div className="bg-white border border-[#DCE5E0] rounded-xl p-4">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={checkInSearch}
              onChange={(e) => setCheckInSearch(e.target.value)}
              placeholder={t("Search booking code (MF-...), patient name, MRN, or doctor...")}
              className="w-full pl-9 pr-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>
        </div>

        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          {eligible.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#546860]">
              {t("No pending confirmed arrivals for today at")}{' '} {assignedBranch.name}.
            </div>
          ) : (
            <div className="divide-y divide-[#ECF2EE]">
              {eligible.map((appt) => {
                const pat = getPatient(appt.patientId);
                const doc = getDoctor(appt.doctorId);
                const dept = getDept(appt.departmentId);
                return (
                  <div
                    key={appt.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAFDFB]"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#0F7655]">
                          {appt.bookingCode}
                        </span>
                        <span className="text-sm font-bold text-[#10211B]">{pat?.name}</span>
                        <span className="text-xs font-mono text-[#647870]">({pat?.mrn})</span>
                      </div>
                      <p className="text-xs text-[#546860]">
                        {formatTimeSlot12h(appt.timeSlot)} · {doc?.name} ({dept?.name}) · {doc?.roomNumber}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setVerifyAppt(appt)}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg shrink-0"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      {t("Verify & Issue Token")}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 8. QUEUE OPERATIONS — LIVE QUEUE OVERVIEW (Branch-Locked, Read-Only Clinical)
  // =========================================================================
  if (activeTab === 'live-queues') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Queue Operations ·")}{' '} {assignedBranch.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Live Queue Overview")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Real-time view of all authorized doctor queues at")}{' '} {assignedBranch.name}{t(". Consultation room progression (Call/Start/Complete) is controlled by each doctor.")}
          </p>
        </div>

        <LiveWaitingListDashboard
          lockedHospitalId={branchHospitalId}
          lockedBranchId={branchId}
          readOnlyClinicalActions
        />
      </div>
    );
  }

  // =========================================================================
  // 9. QUEUE OPERATIONS — DOCTOR AVAILABILITY (Read-Only)
  // =========================================================================
  if (activeTab === 'doctor-availability') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Branch Clinician Roster · Read-Only")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Doctor Availability —")}{' '} {assignedBranch.name}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("Live availability, shift hours, consultation suites, and current queue load for doctors assigned to your branch.")}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {branchDoctors.map((doc) => {
            const dept = getDept(doc.departmentId);
            const snap = getDoctorQueueSnapshot(state, doc.id);
            return (
              <div
                key={doc.id}
                className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <DoctorAvatar name={doc.name} monogramBg={doc.monogramBg} size="md" />
                    <div>
                      <h2 className="text-sm font-bold text-[#10211B]">{doc.name}</h2>
                      <p className="text-xs text-[#546860]">
                        {doc.specialization} · {dept?.name}
                      </p>
                    </div>
                  </div>
                  <StatusLabel status={doc.availability} />
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="bg-[#F6F9F7] rounded-lg px-3 py-2">
                    <span className="block text-[10px] text-[#647870]">{t("Suite")}</span>
                    <span className="font-semibold text-[#10211B]">{doc.roomNumber}</span>
                  </div>
                  <div className="bg-[#F6F9F7] rounded-lg px-3 py-2">
                    <span className="block text-[10px] text-[#647870]">{t("Waiting")}</span>
                    <span className="font-mono font-bold text-[#0F7655]">
                      {snap?.waitingEntries.length ?? 0}
                    </span>
                  </div>
                  <div className="bg-[#F6F9F7] rounded-lg px-3 py-2">
                    <span className="block text-[10px] text-[#647870]">{t("Est. New Wait")}</span>
                    <span className="font-mono font-semibold text-[#10211B]">
                      ~{snap?.estimatedNewWaitMinutes ?? 0}m
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#546860] pt-2 border-t border-[#ECF2EE]">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-[#0F7655]" />
                    {doc.startTime} – {doc.endTime} ({doc.workingDays.join(', ')})
                  </span>
                  <span className="font-mono">
                    {snap?.meta.isPaused
                      ? 'Queue Paused'
                      : (snap?.meta.delayMinutes ?? 0) > 0
                        ? `+${snap?.meta.delayMinutes}m delay`
                        : 'On Schedule'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 10. QUEUE OPERATIONS — WAITING PATIENTS
  // =========================================================================
  if (activeTab === 'waiting-patients') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Queue Operations ·")}{' '} {assignedBranch.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Waiting Patients")}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            {t("All checked-in patients currently waiting at")}{' '} {assignedBranch.name}{t(", ordered strictly by actual doctor queue position.")}
          </p>
        </div>

        <LiveWaitingListDashboard
          lockedHospitalId={branchHospitalId}
          lockedBranchId={branchId}
          readOnlyClinicalActions
          hideSummaryCards
        />
      </div>
    );
  }

  // =========================================================================
  // 11. COMMUNICATION — NOTIFICATIONS
  // =========================================================================
  if (activeTab === 'notifications') {
    const activeAppts = branchAppointments.filter((a) => a.status !== 'cancelled');
    const selectedApptId = notifApptId || activeAppts[0]?.id || '';

    const handleQuickSend = (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedApptId || !notifMsg.trim()) return;
      const res = sendAppointmentUpdateNotification(selectedApptId, notifMsg);
      if (res.ok) setNotifMsg('');
    };

    return (
      <div className="space-y-6">
        {/* Send Appointment Update Card */}
        <section className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#0F7655]" />
            <h2 className="text-sm font-bold text-[#10211B]">
              {t("Send Appointment Update to Patient (")}{assignedBranch.name})
            </h2>
          </div>
          <form onSubmit={handleQuickSend} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <select
              value={selectedApptId}
              onChange={(e) => setNotifApptId(e.target.value)}
              aria-label={t("Select appointment for update notification")}
              className="md:col-span-5 px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg bg-white"
            >
              {activeAppts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.bookingCode} · {getPatient(a.patientId)?.name} ({a.date}{' '}
                  {formatTimeSlot12h(a.timeSlot)})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={notifMsg}
              onChange={(e) => setNotifMsg(e.target.value)}
              placeholder={t("Write appointment check-in or timing update...")}
              className="md:col-span-5 px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
            />
            <button
              type="submit"
              disabled={!selectedApptId || !notifMsg.trim()}
              className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#0F7655] hover:bg-[#0B5D43] disabled:opacity-45 rounded-lg"
            >
              <Send className="w-3.5 h-3.5" />
              {t("Send Update")}
            </button>
          </form>
        </section>

        <NotificationsModule
          filterBranchId={branchId}
          allowedCategories={['appointment', 'checkin', 'queue', 'delay']}
          hideSimulator
          titleOverride="Front Desk & Appointment Alerts"
        />
      </div>
    );
  }

  // =========================================================================
  // 12. COMMUNICATION — SETTINGS (Personal Desk Settings ONLY — No Hospital Config)
  // =========================================================================
  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
          {t("Receptionist Account & Desk Preferences")}
        </p>
        <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
          {t("Front Desk Settings")}
        </h1>
        <p className="text-xs text-[#546860] mt-1">
          {t("View your assigned hospital branch and configure personal desk display preferences. Hospital-wide configuration is restricted to Hospital Administrators.")}
        </p>
      </div>

      <section className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-3 pb-4 border-b border-[#ECF2EE]">
          <div className="w-10 h-10 rounded-xl bg-[#ECF6F2] text-[#0F7655] flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#10211B]">{session.name}</h2>
            <p className="text-xs text-[#546860] font-mono">{session.email}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-3 bg-[#F6F9F7] rounded-lg">
            <span className="block text-[#647870]">{t("Assigned Hospital")}</span>
            <span className="font-semibold text-[#10211B]">{assignedHospital.name}</span>
          </div>
          <div className="p-3 bg-[#F6F9F7] rounded-lg">
            <span className="block text-[#647870]">{t("Assigned Branch")}</span>
            <span className="font-semibold text-[#10211B]">
              {assignedBranch.name} ({assignedBranch.code})
            </span>
          </div>
          <div className="p-3 bg-[#F6F9F7] rounded-lg">
            <span className="block text-[#647870]">{t("Role & Scope")}</span>
            <span className="font-semibold text-[#0F7655]">{t("Receptionist · Branch-Isolated")}</span>
          </div>
          <div className="p-3 bg-[#F6F9F7] rounded-lg">
            <span className="block text-[#647870]">{t("Scheduled Shift")}</span>
            <span className="font-semibold text-[#10211B]">
              {staffProfile?.shift ?? 'Front Desk Shift'}
            </span>
          </div>
        </div>

        <div className="pt-4 border-t border-[#ECF2EE] space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#546860]">
            {t("Personal Desk Display Preferences")}
          </h3>
          <label className="flex items-center justify-between gap-3 text-sm text-[#10211B] cursor-pointer">
            <span>{t("Show check-in token confirmation banner after each arrival")}</span>
            <input
              type="checkbox"
              checked={autoShowTokenReceipt}
              onChange={(e) => setAutoShowTokenReceipt(e.target.checked)}
              className="accent-[#0F7655] w-4 h-4"
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm text-[#10211B] cursor-pointer">
            <span>{t("Use compact spacing in Patient Search directory")}</span>
            <input
              type="checkbox"
              checked={compactRows}
              onChange={(e) => setCompactRows(e.target.checked)}
              className="accent-[#0F7655] w-4 h-4"
            />
          </label>
        </div>

        <div className="p-3.5 bg-[#FAFDFB] border border-[#E2EAE6] rounded-lg text-xs text-[#546860] flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-[#0F7655] shrink-0 mt-0.5" />
          <span>
            {t("Role boundaries enforced: Receptionist accounts cannot edit clinical notes, create prescriptions, view unrestricted medical records, change hospital configuration, manage doctors/branches, or access pharmacist inventory controls.")}
          </span>
        </div>
      </section>
    </div>
  );
};
