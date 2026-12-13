import { PatientHospitalHero } from '../careops/EngagementModules';
import { PatientCareModule } from '../careops/CareOpsModules';
import React, { useMemo, useState } from 'react';
import {
  BedDouble,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Clock,
  FileText,
  History,
  MapPin,
  Stethoscope,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { PatientTab } from '../../types/mediflow';
import {
  generateTimeSlotsForDoctor,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../../utils/queueCalculations';
import { getTodayISO } from '../../data/seedData';
import { DoctorAvatar, StatusLabel } from '../shared/UIPrimitives';
import { HospitalNavigationModule } from '../navigation/HospitalNavigationModule';
import { PackagesModule } from '../packages/PackagesModule';
import { LaboratoryModule, PharmacyModule } from '../admin/LabPharmacyModules';
import { PatientMedicalRecordsModule } from '../records/PatientMedicalRecordsModule';
import { NotificationsModule } from '../admin/NotificationsModule';
import { MediFlowAssistant } from '../assistant/MediFlowAssistant';
import { PatientLiveQueueTracker } from './PatientLiveQueueTracker';
import { PatientPromotionsSection } from './PatientPromotionsSection';
import { WeekStrip } from '../ui/WeekStrip';
import { VirtualTourViewer } from '../tour/VirtualTourViewer';
import { t } from '../../i18n';

interface PatientPortalProps {
  activeTab: PatientTab;
  onNavigateTab: (tab: PatientTab) => void;
}

export const PatientPortal: React.FC<PatientPortalProps> = ({ activeTab, onNavigateTab }) => {
  const {
    state,
    session,
    activeHospital,
    bookAppointment,
    cancelAppointment,
    updatePatient,
    addCaregiver,
    removeCaregiver,
  } = useMediFlow();

  const patientId = session?.role === 'patient' ? session.userId : state.selectedPatientId;
  const patient = state.patients.find((p) => p.id === patientId) ?? state.patients[0];

  const [navDestinationId, setNavDestinationId] = useState<string | null>(null);

  // Booking wizard state
  const [bookHospitalId, setBookHospitalId] = useState(activeHospital.id);
  const [bookDeptId, setBookDeptId] = useState(state.departments[0]?.id ?? '');
  const [bookDoctorId, setBookDoctorId] = useState(state.doctors[0]?.id ?? '');
  const [bookDate, setBookDate] = useState(getTodayISO());
  const [bookSlot, setBookSlot] = useState('');
  const [bookReason, setBookReason] = useState('');
  const [bookError, setBookError] = useState('');
  const [bookedVisitId, setBookedVisitId] = useState<string | null>(null);

  // Caregiver form state
  const [cgName, setCgName] = useState('');
  const [cgRelation, setCgRelation] = useState('Spouse');
  const [cgPhone, setCgPhone] = useState('');

  // Profile form state
  const [profilePhone, setProfilePhone] = useState(patient?.phone ?? '');
  const [profileEmergency, setProfileEmergency] = useState(patient?.emergencyContact ?? '');
  const [profileLang, setProfileLang] = useState(patient?.preferredLanguage ?? 'English');

  const navigateWithDestination = (locationId: string) => {
    setNavDestinationId(locationId);
    onNavigateTab('navigation');
  };

  const myVisits = useMemo(
    () =>
      state.visits
        .filter((v) => v.patientId === patient?.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [state.visits, patient?.id]
  );

  const myAppointments = useMemo(
    () =>
      state.appointments
        .filter((a) => a.patientId === patient?.id)
        .sort((a, b) => `${b.date} ${b.timeSlot}`.localeCompare(`${a.date} ${a.timeSlot}`)),
    [state.appointments, patient?.id]
  );

  const myActiveQueueEntry = useMemo(
    () =>
      state.queueEntries.find(
        (q) =>
          q.patientId === patient?.id &&
          (q.status === 'waiting' || q.status === 'called' || q.status === 'in-consultation')
      ) ?? null,
    [state.queueEntries, patient?.id]
  );

  const myQueuePosition = myActiveQueueEntry
    ? getPatientQueuePosition(state, myActiveQueueEntry.id)
    : null;

  const myAdmissions = useMemo(
    () => state.admissions.filter((a) => a.patientId === patient?.id),
    [state.admissions, patient?.id]
  );

  const myDocuments = useMemo(
    () => state.documents.filter((d) => d.patientId === patient?.id && d.authorizedForPatient),
    [state.documents, patient?.id]
  );

  const activeDoctorsInBookDept = useMemo(
    () => state.doctors.filter((d) => d.active && d.departmentId === bookDeptId),
    [state.doctors, bookDeptId]
  );
  const chosenBookDoctor =
    state.doctors.find((d) => d.id === bookDoctorId && d.departmentId === bookDeptId) ??
    activeDoctorsInBookDept[0] ??
    null;

  const availableSlots = useMemo(() => {
    if (!chosenBookDoctor) return [];
    return generateTimeSlotsForDoctor(chosenBookDoctor, bookDate, state.appointments);
  }, [chosenBookDoctor, bookDate, state.appointments]);

  if (!patient) {
    return (
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-sm text-[#546860]">
        {t("No patient profile found for this session.")}
      </div>
    );
  }

  const handleConfirmBooking = (e: React.FormEvent) => {
    e.preventDefault();
    setBookError('');
    if (!chosenBookDoctor || !bookSlot) {
      setBookError('Select an available doctor and time slot.');
      return;
    }
    const res = bookAppointment({
      hospitalId: bookHospitalId,
      branchId: chosenBookDoctor.branchId,
      departmentId: chosenBookDoctor.departmentId,
      doctorId: chosenBookDoctor.id,
      patientId: patient.id,
      date: bookDate,
      timeSlot: bookSlot,
      reason: bookReason.trim() || 'Outpatient consultation',
    });
    if (!res.ok) {
      setBookError(res.message);
      return;
    }
    setBookedVisitId(res.data?.visit.id ?? null);
    setBookSlot('');
    setBookReason('');
  };

  // --- TAB ROUTING ---
  if (activeTab === 'my-care') {
    return <PatientCareModule />;
  }

  if (activeTab === 'virtual-tour') {
    return <VirtualTourViewer onNavigate={navigateWithDestination} />;
  }

  if (activeTab === 'navigation') {
    return (
      <HospitalNavigationModule
        isPatientMode
        initialDestinationId={navDestinationId}
      />
    );
  }

  if (activeTab === 'packages') {
    return (
      <PackagesModule
        mode="patient"
        patientId={patient.id}
        onNavigateToLocation={navigateWithDestination}
      />
    );
  }

  if (activeTab === 'lab-reports') {
    return (
      <LaboratoryModule
        mode="patient"
        patientId={patient.id}
        onNavigateToLab={navigateWithDestination}
      />
    );
  }

  if (activeTab === 'pharmacy') {
    return (
      <PharmacyModule
        mode="patient"
        patientId={patient.id}
        onNavigateToPharmacy={navigateWithDestination}
      />
    );
  }

  if (activeTab === 'notifications') {
    return <NotificationsModule filterPatientId={patient.id} compactHeader />;
  }

  if (activeTab === 'ai-assistant') {
    return <MediFlowAssistant role="patient" embedded />;
  }

  if (activeTab === 'hospital') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Hospital Network Directory")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Find Hospital & Campus Branches")}
          </h1>
        </div>
        <div className="space-y-5">
          {state.hospitals.map((h) => (
            <div key={h.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
              <PatientHospitalHero hospitalId={h.id} hospitalName={h.name} subtitle={h.tagline} />
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-4">
                <div>
                  <h2 className="text-lg font-bold text-[#10211B]">{h.name}</h2>
                  <p className="text-xs text-[#546860] mt-0.5">
                    {h.address} · {h.phone} · {h.accreditation}
                  </p>
                  <p className="text-xs text-[#0F7655] font-medium mt-1">
                    {t("OPD:")}{' '} {h.opdHours} {t("· Emergency:")}{' '} {h.emergencyHours}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateWithDestination('loc-main-entry')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {t("Campus Directions")}
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {h.branches.map((b) => (
                  <div key={b.id} className="p-3.5 rounded-lg bg-[#F6F9F7] border border-[#E5ECE8] text-xs space-y-1">
                    <p className="font-bold text-[#10211B]">{b.name}</p>
                    <p className="text-[#546860]">{b.address}</p>
                    <p className="text-[#546860]">{t("Parking:")}{' '} {b.parkingInfo}</p>
                    <p className="text-[#0F7655]">{t("Entrances:")}{' '} {b.entrances.join(', ')}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'doctors') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Outpatient Specialists")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Find Doctor & Live Queue Wait")}
          </h1>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {state.doctors
            .filter((d) => d.active)
            .map((doc) => {
              const dept = state.departments.find((dp) => dp.id === doc.departmentId);
              const snap = getDoctorQueueSnapshot(state, doc.id);
              return (
                <div key={doc.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <DoctorAvatar
                        name={doc.name}
                        avatarUrl={doc.avatarUrl}
                        monogramBg={doc.monogramBg}
                        size="lg"
                      />
                      <div>
                        <h3 className="text-base font-bold text-[#10211B]">{doc.name}</h3>
                        <p className="text-xs text-[#546860]">
                          {doc.specialization} · {dept?.name}
                        </p>
                        <p className="text-xs font-mono text-[#0F7655] mt-0.5">
                          {doc.roomNumber} · ${doc.consultationFee} · {doc.startTime}–{doc.endTime}
                        </p>
                      </div>
                    </div>
                    <StatusLabel status={doc.availability} />
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-[#E5ECE8] text-xs">
                    <span className="text-[#546860] tabular-nums">
                      {t("Queue:")}{' '} <strong className="text-[#10211B]">{snap?.waitingEntries.length ?? 0} {t("waiting")}</strong> {t("· Est. wait ~")}{snap?.estimatedNewWaitMinutes ?? 0} {t("min (approximate)")}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setBookDeptId(doc.departmentId);
                        setBookDoctorId(doc.id);
                        onNavigateTab('booking');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0F7655] text-white font-semibold"
                    >
                      {t("Book Visit")}
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      </div>
    );
  }

  if (activeTab === 'departments') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Specialty Units")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Hospital Departments")}
          </h1>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {state.departments.map((dept) => {
            const docs = state.doctors.filter((d) => d.departmentId === dept.id && d.active);
            const loc = state.campusLocations.find((l) => l.departmentId === dept.id);
            return (
              <div key={dept.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 flex flex-col justify-between gap-4">
                <div>
                  <p className="text-xs font-mono font-semibold text-[#0F7655]">
                    {dept.floor} · {dept.wing}
                  </p>
                  <h3 className="text-lg font-bold text-[#10211B] mt-0.5">{dept.name}</h3>
                  <p className="text-xs text-[#546860] mt-1.5">{dept.description}</p>
                  <p className="text-xs text-[#10211B] font-medium mt-3">
                    {docs.length} {t("active specialist(s)")}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-[#E5ECE8]">
                  {loc && (
                    <button
                      type="button"
                      onClick={() => navigateWithDestination(loc.id)}
                      className="text-xs font-semibold text-[#0F7655] hover:underline inline-flex items-center gap-1"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      {t("Directions")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setBookDeptId(dept.id);
                      if (docs[0]) setBookDoctorId(docs[0].id);
                      onNavigateTab('booking');
                    }}
                    className="text-xs font-semibold text-[#10211B] hover:text-[#0F7655]"
                  >
                    {t("Book Slot →")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (activeTab === 'booking') {
    const newlyBookedVisit = bookedVisitId
      ? state.visits.find((v) => v.id === bookedVisitId)
      : null;
    const newlyBookedAppt = newlyBookedVisit?.appointmentId
      ? state.appointments.find((a) => a.id === newlyBookedVisit.appointmentId)
      : null;
    const newlyBookedDoc = newlyBookedVisit
      ? state.doctors.find((d) => d.id === newlyBookedVisit.doctorId)
      : null;
    const newlyBookedDept = newlyBookedVisit
      ? state.departments.find((d) => d.id === newlyBookedVisit.departmentId)
      : null;
    const newlyBookedLoc = newlyBookedVisit
      ? state.campusLocations.find((l) => l.departmentId === newlyBookedVisit.departmentId)
      : null;

    return (
      <div className="space-y-6 max-w-4xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Outpatient Appointment Booking")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Book an Appointment")}
          </h1>
        </div>

        {newlyBookedVisit && (
          <div className="bg-[#F0F7F4] border border-[#CFE5DA] rounded-xl p-5 space-y-3">
            <div className="flex items-start gap-2.5 text-sm text-[#0B5D43]">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {t("Appointment Confirmed (")}{newlyBookedAppt?.bookingCode ?? newlyBookedVisit.visitCode})
                </p>
                <p className="text-xs text-[#3C5048] mt-1">
                  {newlyBookedDoc?.name} · {newlyBookedDept?.name} ({newlyBookedDoc?.roomNumber})
                  {newlyBookedAppt ? ` · ${newlyBookedAppt.date} at ${newlyBookedAppt.timeSlot}` : ''}
                </p>
                <p className="text-xs text-[#0B5D43] mt-1">
                  {t("Please check in at the hospital reception desk upon arrival so your live queue token and wait estimate are activated automatically.")}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-7">
              <button
                type="button"
                onClick={() => onNavigateTab('appointments')}
                className="px-3 py-1.5 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
              >
                {t("View My Appointments")}
              </button>
              {newlyBookedLoc && (
                <button
                  type="button"
                  onClick={() => navigateWithDestination(newlyBookedLoc.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#CFE5DA] text-[#0F7655] text-xs font-semibold"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {t("Directions to")}{' '} {newlyBookedDept?.name}
                </button>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleConfirmBooking} className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-5">
          {bookError && (
            <div className="p-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {bookError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("1. Hospital")}</label>
              <select
                value={bookHospitalId}
                onChange={(e) => setBookHospitalId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.hospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("2. Department")}</label>
              <select
                value={bookDeptId}
                onChange={(e) => {
                  setBookDeptId(e.target.value);
                  const firstDoc = state.doctors.find(
                    (d) => d.active && d.departmentId === e.target.value
                  );
                  setBookDoctorId(firstDoc?.id ?? '');
                  setBookSlot('');
                }}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {state.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.floor})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("3. Doctor")}</label>
              <select
                value={chosenBookDoctor?.id ?? ''}
                onChange={(e) => {
                  setBookDoctorId(e.target.value);
                  setBookSlot('');
                }}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                {activeDoctorsInBookDept.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — ${d.consultationFee} ({d.consultationDuration}m)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("4. Date")}</label>
              <WeekStrip min={getTodayISO()} value={bookDate} onChange={(iso) => {
                  setBookDate(iso);
                  setBookSlot('');
                }} />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-2">
              {t("5. Available Time Slots (Duplicates Blocked)")}
            </label>
            <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
              {availableSlots.map((slot) => (
                <button
                  key={slot.time}
                  type="button"
                  disabled={slot.booked}
                  onClick={() => setBookSlot(slot.time)}
                  className={`py-2 text-xs font-mono rounded-lg border transition-colors ${
                    slot.booked
                      ? 'bg-[#F3F6F4] text-[#9EB0A8] border-[#E5ECE8] line-through cursor-not-allowed'
                      : bookSlot === slot.time
                        ? 'bg-[#0F7655] text-white border-[#0F7655] font-semibold'
                        : 'bg-white text-[#10211B] border-[#DCE5E0] hover:border-[#0F7655]'
                  }`}
                >
                  {slot.time}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-1">
              {t("6. Reason for Consultation")}
            </label>
            <input
              type="text"
              value={bookReason}
              onChange={(e) => setBookReason(e.target.value)}
              placeholder={t("e.g. Routine checkup, lab follow-up...")}
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
          >
            <CalendarCheck className="w-4 h-4" />
            {t("Confirm Appointment")}
          </button>
        </form>
      </div>
    );
  }

  if (activeTab === 'appointments') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              {t("My Outpatient Bookings")}
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              {t("My Appointments (")}{myAppointments.length})
            </h1>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('booking')}
            className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold"
          >
            {t("Book New Appointment")}
          </button>
        </div>

        <div className="space-y-3">
          {myAppointments.map((apt) => {
            const doc = state.doctors.find((d) => d.id === apt.doctorId);
            const dept = state.departments.find((d) => d.id === apt.departmentId);
            const loc = state.campusLocations.find((l) => l.departmentId === apt.departmentId);
            return (
              <div
                key={apt.id}
                className="bg-white border border-[#DCE5E0] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div>
                  <p className="text-xs font-mono font-bold text-[#0F7655]">
                    {apt.bookingCode} · {apt.date} {t("at")}{' '} {apt.timeSlot}
                  </p>
                  <h3 className="text-base font-bold text-[#10211B] mt-0.5">
                    {doc?.name} · {dept?.name}
                  </h3>
                  <p className="text-xs text-[#546860] mt-0.5">
                    {doc?.roomNumber} · {apt.reason}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <StatusLabel status={apt.status} />
                  {loc && (
                    <button
                      type="button"
                      onClick={() => navigateWithDestination(loc.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#0F7655] hover:bg-[#F6F9F7]"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      {t("Get Directions")}
                    </button>
                  )}
                  {(apt.status === 'checked-in' || apt.status === 'in-consultation') && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('queue')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#ECF6F2] text-xs font-semibold text-[#0F7655]"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {t("View Live Queue")}
                    </button>
                  )}
                  {apt.status === 'confirmed' && (
                    <>
                      <span className="text-xs text-[#546860]">{t("Check in at Reception on arrival")}</span>
                      <button
                        type="button"
                        onClick={() => cancelAppointment(apt.id)}
                        className="text-xs font-semibold text-[#B91C1C] hover:underline"
                      >
                        {t("Cancel")}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (activeTab === 'queue') {
    return (
      <PatientLiveQueueTracker
        onNavigateTab={onNavigateTab}
        onNavigateToLocation={navigateWithDestination}
      />
    );
  }

  if (activeTab === 'admissions') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Inpatient Companion")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("My Admissions & Discharge Progress")}
          </h1>
        </div>
        {myAdmissions.length === 0 ? (
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-sm text-[#546860]">
            {t("No inpatient admissions on file for")}{' '} {patient.name}.
          </div>
        ) : (
          <div className="space-y-4">
            {myAdmissions.map((adm) => {
              const doc = state.doctors.find((d) => d.id === adm.attendingDoctorId);
              return (
                <div key={adm.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono font-bold text-[#0F7655]">{adm.admissionCode}</p>
                      <h3 className="text-base font-bold text-[#10211B]">{adm.reason}</h3>
                      <p className="text-xs text-[#546860]">
                        {t("Attending:")}{' '} {doc?.name} {t("· Room:")}{' '} {adm.roomNumber ?? 'Pending'} ({adm.floor ?? 'TBD'})
                      </p>
                    </div>
                    <StatusLabel status={adm.status} className="text-sm" />
                  </div>
                  {adm.dischargeSummaryText && (
                    <div className="p-3 rounded-lg bg-[#F0F7F4] border border-[#CFE5DA] text-xs text-[#0B5D43]">
                      <strong>{t("Discharge Summary:")}</strong> {adm.dischargeSummaryText}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => navigateWithDestination('loc-inpatient')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F7655] hover:underline"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {t("Get Directions to Inpatient Ward")}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (activeTab === 'visit-history') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Visit Archive")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("Hospital Visit History (")}{myVisits.length})
          </h1>
        </div>
        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden divide-y divide-[#EDF2EF]">
          {myVisits.map((v) => {
            const doc = state.doctors.find((d) => d.id === v.doctorId);
            const dept = state.departments.find((d) => d.id === v.departmentId);
            return (
              <div key={v.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-semibold text-[#10211B]">
                    {v.visitCode} · {doc?.name} ({dept?.name})
                  </p>
                  <p className="text-xs text-[#546860]">
                    {v.reason} · {v.totalDurationMinutes ? `Total stay: ${v.totalDurationMinutes} min` : 'Active/Scheduled'}
                  </p>
                </div>
                <StatusLabel status={v.visitStatus} />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (activeTab === 'documents') {
    return <PatientMedicalRecordsModule patient={patient} initialSubTab="records" />;
  }

  if (activeTab === 'doc-requests') {
    return <PatientMedicalRecordsModule patient={patient} initialSubTab="requests" />;
  }

  if (activeTab === 'profile') {
    return (
      <div className="space-y-6 max-w-2xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            {t("Account & Consent Controls")}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            {t("My Patient Profile")}
          </h1>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updatePatient(patient.id, {
              phone: profilePhone,
              emergencyContact: profileEmergency,
              preferredLanguage: profileLang,
            });
          }}
          className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-4"
        >
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-xs text-[#546860]">{t("Full Name")}</p>
              <p className="font-semibold text-[#10211B]">{patient.name}</p>
            </div>
            <div>
              <p className="text-xs text-[#546860]">{t("Medical Record Number")}</p>
              <p className="font-mono font-semibold text-[#0F7655]">{patient.mrn}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">{t("Phone")}</label>
              <input
                type="text"
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Preferred Language")}
              </label>
              <select
                value={profileLang}
                onChange={(e) =>
                  setProfileLang(e.target.value as NonNullable<typeof patient.preferredLanguage>)
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="English">{t("English")}</option>
                <option value="Spanish">{t("Spanish")}</option>
                <option value="Hindi">{t("Hindi")}</option>
                <option value="French">{t("French")}</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                {t("Emergency Contact")}
              </label>
              <input
                type="text"
                value={profileEmergency}
                onChange={(e) => setProfileEmergency(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#E5ECE8] space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={patient.consentNotifications}
                onChange={(e) =>
                  updatePatient(patient.id, { consentNotifications: e.target.checked })
                }
                className="accent-[#0F7655]"
              />
              {t("Allow simulated queue, lab, and pharmacy alerts")}
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={patient.consentDataSharing}
                onChange={(e) =>
                  updatePatient(patient.id, { consentDataSharing: e.target.checked })
                }
                className="accent-[#0F7655]"
              />
              {t("Consent to care coordination across branches of")}{' '} {activeHospital.name}
            </label>
          </div>

          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold"
          >
            {t("Save Profile Preferences")}
          </button>
        </form>
      </div>
    );
  }

  // Default: Patient Home Dashboard
  const upcomingAppointment =
    myAppointments.find((a) => a.status === 'checked-in' || a.status === 'confirmed') ?? null;
  const upcomingDoc = upcomingAppointment
    ? state.doctors.find((d) => d.id === upcomingAppointment.doctorId)
    : null;
  const upcomingDept = upcomingAppointment
    ? state.departments.find((d) => d.id === upcomingAppointment.departmentId)
    : null;
  const upcomingLoc = upcomingAppointment
    ? state.campusLocations.find((l) => l.departmentId === upcomingAppointment.departmentId)
    : null;

  return (
    <div className="space-y-6">
      {/* Welcome Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
            {t("Waitless Turn Patient Companion ·")}{' '} {activeHospital.name}
          </p>
          <h1 className="text-2xl font-display font-bold text-[#0F172A] tracking-tight mt-0.5">
            {t("Welcome back,")}{' '} {patient.name}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {t("MRN")}{' '} <span className="font-mono font-semibold text-[#0F172A]">{patient.mrn}</span> {t("· Track your live department queue, book visits, navigate hospital floors, and view reports.")}
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onNavigateTab('booking')}
            className="px-4 py-2.5 rounded-xl mf-btn-primary text-white text-xs font-semibold shadow-xs transition-colors"
          >
            {t("Book Appointment")}
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('navigation')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 text-[#0F172A] text-xs font-semibold hover:bg-slate-50 transition-colors"
          >
            <MapPin className="w-3.5 h-3.5 text-[#2563EB]" />
            {t("Hospital Map")}
          </button>
        </div>
      </div>

      {/* Live Queue Highlight Banner */}
      {myActiveQueueEntry && myQueuePosition && (
        <div
          className={`rounded-2xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 ${
            myActiveQueueEntry.status === 'called'
              ? 'bg-gradient-to-r from-[#16A34A] to-[#15803D] text-white shadow-sm'
              : 'mf-glass-banner text-[#0F172A]'
          }`}
        >
          <div className="space-y-1">
            <p
              className={`text-xs uppercase tracking-wider font-semibold ${
                myActiveQueueEntry.status === 'called' ? 'text-emerald-100' : 'text-[#1D6FE0]'
              }`}
            >
              {myActiveQueueEntry.status === 'called'
                ? "It's Your Turn! — Proceed to Consultation Room"
                : myActiveQueueEntry.status === 'in-consultation'
                  ? 'Consultation In Progress'
                  : 'Live Department Queue Active'}{' '}
              · {myQueuePosition.department?.name}
            </p>
            <h2 className="text-xl sm:text-2xl font-display font-bold">
              {t("Token")}{' '} {myActiveQueueEntry.tokenNumber} · {myQueuePosition.doctor.name}
            </h2>
            <p
              className={`text-sm tabular-nums ${
                myActiveQueueEntry.status === 'called' ? 'text-emerald-50' : 'text-slate-600'
              }`}
            >
              {myActiveQueueEntry.status === 'called'
                ? `Your doctor is ready. Please proceed directly to ${myQueuePosition.doctor.roomNumber}.`
                : `Now Serving: ${myQueuePosition.nowServingToken ?? 'Open'} · Position #${myQueuePosition.queuePosition} · ${myQueuePosition.patientsAhead} patient(s) ahead · Est. wait ~${myQueuePosition.estimatedWaitMinutes} min`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('queue')}
            className={
              myActiveQueueEntry.status === 'called'
                ? 'px-4 py-2.5 rounded-xl bg-white text-[#15803D] hover:bg-emerald-50 text-xs font-bold shadow-xs transition-colors'
                : 'px-4 py-2.5 rounded-xl mf-btn-primary text-white text-xs font-bold transition-colors'
            }
          >
            {t("Open Live Queue")}
          </button>
        </div>
      )}

      {/* Quick Patient Services Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {[
          { tab: 'appointments' as PatientTab, icon: CalendarCheck, label: t("My Appointments"), value: `${myAppointments.length} booked` },
          { tab: 'queue' as PatientTab, icon: Clock, label: t("My Live Queue"), value: myActiveQueueEntry ? `Token ${myActiveQueueEntry.tokenNumber}` : 'Not checked in' },
          { tab: 'pharmacy' as PatientTab, icon: Building2, label: t("Pharmacy Orders"), value: `${state.smartPharmacyOrders.filter((o) => o.patientId === patient.id).length} order(s)` },
          { tab: 'lab-reports' as PatientTab, icon: Stethoscope, label: t("Lab Reports"), value: `${state.labOrders.filter((l) => l.patientId === patient.id).length} order(s)` },
          { tab: 'packages' as PatientTab, icon: Users, label: t("Care Packages"), value: `${state.packages.filter((p) => p.active).length} available` },
          { tab: 'admissions' as PatientTab, icon: BedDouble, label: t("My Admissions"), value: `${myAdmissions.length} record(s)` },
          { tab: 'documents' as PatientTab, icon: FileText, label: t("Medical Records"), value: `${myDocuments.length} files` },
          { tab: 'navigation' as PatientTab, icon: MapPin, label: t("Indoor Map"), value: 'Floors G–4' },
        ].map((item) => (
          <button
            key={item.tab}
            type="button"
            onClick={() => onNavigateTab(item.tab)}
            className="text-left bg-white border border-slate-200 hover:border-[#2563EB] hover:shadow-sm rounded-2xl p-4 transition-all group"
          >
            <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#2563EB] group-hover:bg-[#2563EB] group-hover:text-white flex items-center justify-center transition-colors">
              <item.icon className="w-4 h-4" />
            </div>
            <p className="text-sm font-display font-bold text-[#0F172A] mt-3">{item.label}</p>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{item.value}</p>
          </button>
        ))}
      </div>

      {/* Upcoming Appointment Summary */}
      {upcomingAppointment && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
              {t("Next Scheduled Visit ·")}{' '} {upcomingAppointment.bookingCode}
            </p>
            <h3 className="text-base font-display font-bold text-[#0F172A] mt-1">
              {upcomingDoc?.name} · {upcomingDept?.name}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {upcomingAppointment.date} {t("at")}{' '} {upcomingAppointment.timeSlot} · {upcomingDoc?.roomNumber} ·{' '}
              <StatusLabel status={upcomingAppointment.status} />
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {upcomingLoc && (
              <button
                type="button"
                onClick={() => navigateWithDestination(upcomingLoc.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF] transition-colors"
              >
                <MapPin className="w-3.5 h-3.5" />
                {t("Get Directions")}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateTab('appointments')}
              className="px-3.5 py-2 rounded-xl bg-[#EFF6FF] text-xs font-semibold text-[#2563EB] hover:bg-[#DBEAFE] transition-colors"
            >
              {t("Manage Appointments")}
            </button>
          </div>
        </div>
      )}

      {/* Clearly Separated Hospital Promotions & Preventive Campaigns */}
      <PatientPromotionsSection
        hospitalId={activeHospital.id}
        branchId={myActiveQueueEntry?.branchId}
        onNavigateTab={onNavigateTab}
        compact
      />
    </div>
  );
};
