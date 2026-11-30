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
  ShieldCheck,
  Stethoscope,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { PatientTab } from '../../types/mediflow';
import {
  formatTimeShort,
  generateTimeSlotsForDoctor,
  getDoctorQueueSnapshot,
  getPatientQueuePosition,
} from '../../utils/queueCalculations';
import { getTodayISO } from '../../data/seedData';
import { DoctorAvatar, StatusLabel } from '../shared/UIPrimitives';
import { HospitalNavigationModule } from '../navigation/HospitalNavigationModule';
import { PackagesModule } from '../packages/PackagesModule';
import { LaboratoryModule, PharmacyModule } from '../admin/LabPharmacyModules';
import { NotificationsModule } from '../admin/NotificationsModule';
import { MediFlowAssistant } from '../assistant/MediFlowAssistant';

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
          (q.status === 'waiting' || q.status === 'in-consultation')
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
        No patient profile found for this session.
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
            Hospital Network Directory
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Find Hospital &amp; Campus Branches
          </h1>
        </div>
        <div className="space-y-5">
          {state.hospitals.map((h) => (
            <div key={h.id} className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-4">
                <div>
                  <h2 className="text-lg font-bold text-[#10211B]">{h.name}</h2>
                  <p className="text-xs text-[#546860] mt-0.5">
                    {h.address} · {h.phone} · {h.accreditation}
                  </p>
                  <p className="text-xs text-[#0F7655] font-medium mt-1">
                    OPD: {h.opdHours} · Emergency: {h.emergencyHours}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateWithDestination('loc-main-entry')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Campus Directions
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {h.branches.map((b) => (
                  <div key={b.id} className="p-3.5 rounded-lg bg-[#F6F9F7] border border-[#E5ECE8] text-xs space-y-1">
                    <p className="font-bold text-[#10211B]">{b.name}</p>
                    <p className="text-[#546860]">{b.address}</p>
                    <p className="text-[#546860]">Parking: {b.parkingInfo}</p>
                    <p className="text-[#0F7655]">Entrances: {b.entrances.join(', ')}</p>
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
            Outpatient Specialists
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Find Doctor &amp; Live Queue Wait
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
                      Queue: <strong className="text-[#10211B]">{snap?.waitingEntries.length ?? 0} waiting</strong> · Est. wait ~{snap?.estimatedNewWaitMinutes ?? 0} min (approximate)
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
                      Book Visit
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
            Specialty Units
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Hospital Departments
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
                    {docs.length} active specialist(s)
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
                      Directions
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
                    Book Slot →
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
            Outpatient Appointment Booking
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Book an Appointment
          </h1>
        </div>

        {newlyBookedVisit && (
          <div className="bg-[#F0F7F4] border border-[#CFE5DA] rounded-xl p-5 space-y-3">
            <div className="flex items-start gap-2.5 text-sm text-[#0B5D43]">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  Appointment Confirmed ({newlyBookedAppt?.bookingCode ?? newlyBookedVisit.visitCode})
                </p>
                <p className="text-xs text-[#3C5048] mt-1">
                  {newlyBookedDoc?.name} · {newlyBookedDept?.name} ({newlyBookedDoc?.roomNumber})
                  {newlyBookedAppt ? ` · ${newlyBookedAppt.date} at ${newlyBookedAppt.timeSlot}` : ''}
                </p>
                <p className="text-xs text-[#0B5D43] mt-1">
                  Please check in at the hospital reception desk upon arrival so your live queue token and wait estimate are activated automatically.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-7">
              <button
                type="button"
                onClick={() => onNavigateTab('appointments')}
                className="px-3 py-1.5 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
              >
                View My Appointments
              </button>
              {newlyBookedLoc && (
                <button
                  type="button"
                  onClick={() => navigateWithDestination(newlyBookedLoc.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#CFE5DA] text-[#0F7655] text-xs font-semibold"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Directions to {newlyBookedDept?.name}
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
              <label className="block text-xs font-semibold text-[#10211B] mb-1">1. Hospital</label>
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
              <label className="block text-xs font-semibold text-[#10211B] mb-1">2. Department</label>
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
              <label className="block text-xs font-semibold text-[#10211B] mb-1">3. Doctor</label>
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
              <label className="block text-xs font-semibold text-[#10211B] mb-1">4. Date</label>
              <input
                type="date"
                min={getTodayISO()}
                value={bookDate}
                onChange={(e) => {
                  setBookDate(e.target.value);
                  setBookSlot('');
                }}
                className="w-full px-3 py-2 text-sm font-mono border border-[#DCE5E0] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#10211B] mb-2">
              5. Available Time Slots (Duplicates Blocked)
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
              6. Reason for Consultation
            </label>
            <input
              type="text"
              value={bookReason}
              onChange={(e) => setBookReason(e.target.value)}
              placeholder="e.g. Routine checkup, lab follow-up..."
              className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-sm font-semibold"
          >
            <CalendarCheck className="w-4 h-4" />
            Confirm Appointment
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
              My Outpatient Bookings
            </p>
            <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
              My Appointments ({myAppointments.length})
            </h1>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('booking')}
            className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold"
          >
            Book New Appointment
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
                    {apt.bookingCode} · {apt.date} at {apt.timeSlot}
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
                      Get Directions
                    </button>
                  )}
                  {(apt.status === 'checked-in' || apt.status === 'in-consultation') && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('queue')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#ECF6F2] text-xs font-semibold text-[#0F7655]"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      View Live Queue
                    </button>
                  )}
                  {apt.status === 'confirmed' && (
                    <>
                      <span className="text-xs text-[#546860]">Check in at Reception on arrival</span>
                      <button
                        type="button"
                        onClick={() => cancelAppointment(apt.id)}
                        className="text-xs font-semibold text-[#B91C1C] hover:underline"
                      >
                        Cancel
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
    // STRICT PRIVACY: Never show other patients' names, phones, or details!
    const loc = myQueuePosition?.department
      ? state.campusLocations.find((l) => l.departmentId === myQueuePosition.department?.id)
      : null;
    const linkedAppt = myActiveQueueEntry?.appointmentId
      ? state.appointments.find((a) => a.id === myActiveQueueEntry.appointmentId)
      : null;

    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Live Queue Tracker (Privacy Protected)
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            My Live Queue Status
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            Wait estimates are approximate and dynamically update as consultations finish or delays occur. Other patients&apos; personal details are never displayed.
          </p>
        </div>

        {myActiveQueueEntry && myQueuePosition ? (
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
                  {myQueuePosition.department?.name} · {myQueuePosition.doctor.roomNumber}
                </p>
                <h2 className="text-2xl font-bold text-[#10211B] mt-1">
                  {myQueuePosition.doctor.name}
                </h2>
                <p className="text-xs text-[#546860] mt-1">
                  Appointment Time:{' '}
                  <strong className="font-mono text-[#10211B]">
                    {linkedAppt
                      ? `${linkedAppt.date} · ${linkedAppt.timeSlot}`
                      : `Walk-in · Checked in ${formatTimeShort(myActiveQueueEntry.checkedInAt)}`}
                  </strong>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusLabel status={myActiveQueueEntry.extendedStatus} className="text-sm" />
                  {myQueuePosition.meta.isPaused && (
                    <span className="text-xs font-semibold text-[#B45309]">
                      · Queue Paused ({myQueuePosition.meta.pauseReason ?? 'Temporary pause'})
                    </span>
                  )}
                  <span
                    className={`text-xs font-semibold ${
                      myQueuePosition.meta.delayMinutes > 0 ? 'text-[#B45309]' : 'text-[#0F7655]'
                    }`}
                  >
                    ·{' '}
                    {myQueuePosition.meta.delayMinutes > 0
                      ? `Delayed +${myQueuePosition.meta.delayMinutes} min (${myQueuePosition.meta.delayReason ?? 'Schedule variance'})`
                      : 'Running on schedule'}
                  </span>
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs text-[#546860]">Your Token</p>
                <p className="text-4xl font-mono font-bold text-[#0F7655] tabular-nums">
                  #{myActiveQueueEntry.tokenNumber}
                </p>
                <p className="text-[11px] font-mono text-[#647870] mt-1 tabular-nums">
                  Last updated {formatTimeShort(myQueuePosition.meta.lastUpdated)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4 text-center bg-[#F6F9F7] border border-[#E5ECE8] rounded-xl p-4">
              <div>
                <p className="text-xs text-[#546860]">Now Serving</p>
                <p className="text-2xl font-mono font-bold text-[#10211B] tabular-nums mt-1">
                  {myQueuePosition.nowServingToken ? `#${myQueuePosition.nowServingToken}` : 'Preparing'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#546860]">Patients Ahead</p>
                <p className="text-2xl font-mono font-bold text-[#0F7655] tabular-nums mt-1">
                  {myQueuePosition.patientsAhead}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#546860]">Est. Wait (Approx.)</p>
                <p className="text-2xl font-mono font-bold text-[#10211B] tabular-nums mt-1">
                  ~{myQueuePosition.estimatedWaitMinutes} min
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#546860] mb-1.5">
                <span>Queue Progress</span>
                <span className="font-mono font-semibold text-[#0F7655]">
                  {myQueuePosition.progressPercent}%
                </span>
              </div>
              <div className="h-2.5 bg-[#E5ECE8] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F7655] transition-all duration-500"
                  style={{ width: `${myQueuePosition.progressPercent}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5ECE8]">
              <span className="text-xs text-[#546860] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0F7655]" />
                Privacy Mode: Anonymized queue position only.
              </span>
              {loc && (
                <button
                  type="button"
                  onClick={() => navigateWithDestination(loc.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Get Directions to {myQueuePosition.doctor.roomNumber}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-10 text-center space-y-3">
            <Clock className="w-9 h-9 text-[#0F7655] mx-auto" />
            <h2 className="text-base font-bold text-[#10211B]">No Active Queue Token</h2>
            <p className="text-sm text-[#546860] max-w-md mx-auto">
              Once reception checks you in for your appointment or registers your walk-in visit, your live token number, patients ahead, and estimated wait time will appear here automatically.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNavigateTab('appointments')}
                className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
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
  }

  if (activeTab === 'admissions') {
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Inpatient Companion
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            My Admissions &amp; Discharge Progress
          </h1>
        </div>
        {myAdmissions.length === 0 ? (
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-8 text-center text-sm text-[#546860]">
            No inpatient admissions on file for {patient.name}.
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
                        Attending: {doc?.name} · Room: {adm.roomNumber ?? 'Pending'} ({adm.floor ?? 'TBD'})
                      </p>
                    </div>
                    <StatusLabel status={adm.status} className="text-sm" />
                  </div>
                  {adm.dischargeSummaryText && (
                    <div className="p-3 rounded-lg bg-[#F0F7F4] border border-[#CFE5DA] text-xs text-[#0B5D43]">
                      <strong>Discharge Summary:</strong> {adm.dischargeSummaryText}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => navigateWithDestination('loc-inpatient')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F7655] hover:underline"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Get Directions to Inpatient Ward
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
            Visit Archive
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Hospital Visit History ({myVisits.length})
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
    return (
      <div className="space-y-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            MediFlow Patient Companion
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            My Documents, Digital ID &amp; Caregiver Access
          </h1>
        </div>

        {/* Digital Patient ID */}
        <div className="bg-[#0F7655] text-white rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-[#CBEFE1] font-semibold">
              MediFlow Digital Patient ID
            </p>
            <h2 className="text-xl font-bold mt-1">{patient.name}</h2>
            <p className="text-xs text-[#D9F2E7] mt-0.5">
              MRN: <span className="font-mono font-bold">{patient.mrn}</span> · Blood {patient.bloodGroup} · DOB {patient.dateOfBirth}
            </p>
          </div>
          <div className="text-right text-xs text-[#D9F2E7]">
            <p>{activeHospital.name}</p>
            <p className="font-mono mt-0.5">{patient.phone}</p>
          </div>
        </div>

        {/* Authorized Documents */}
        <div className="bg-white border border-[#DCE5E0] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5ECE8]">
            <h3 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0F7655]" />
              Authorized Medical Documents ({myDocuments.length})
            </h3>
          </div>
          <div className="divide-y divide-[#EDF2EF]">
            {myDocuments.length === 0 ? (
              <div className="p-6 text-xs text-[#546860]">No authorized documents yet.</div>
            ) : (
              myDocuments.map((doc) => (
                <div key={doc.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#10211B]">{doc.title}</p>
                    <p className="text-xs text-[#0F7655] font-medium">
                      {doc.category} · {doc.date} · Issued by {doc.issuedBy}
                    </p>
                    <p className="text-xs text-[#546860] mt-1">{doc.summary}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Caregiver / Family Authorization */}
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#10211B] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0F7655]" />
            Authorized Family &amp; Caregivers ({patient.caregivers.length})
          </h3>
          <div className="divide-y divide-[#EDF2EF]">
            {patient.caregivers.map((cg) => (
              <div key={cg.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-semibold text-[#10211B]">
                    {cg.name} ({cg.relation})
                  </p>
                  <p className="text-[#546860]">
                    {cg.phone} · Queue Updates: {cg.canViewQueue ? 'Allowed' : 'Off'} · Documents:{' '}
                    {cg.canViewDocuments ? 'Allowed' : 'Off'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => removeCaregiver(patient.id, cg.id)}
                  className="p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!cgName.trim() || !cgPhone.trim()) return;
              addCaregiver(patient.id, {
                name: cgName.trim(),
                relation: cgRelation,
                phone: cgPhone.trim(),
                canViewQueue: true,
                canViewDocuments: false,
              });
              setCgName('');
              setCgPhone('');
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-3 border-t border-[#E5ECE8]"
          >
            <input
              type="text"
              placeholder="Caregiver full name"
              value={cgName}
              onChange={(e) => setCgName(e.target.value)}
              className="px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
            />
            <input
              type="text"
              placeholder="Relation (e.g. Spouse)"
              value={cgRelation}
              onChange={(e) => setCgRelation(e.target.value)}
              className="px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
            />
            <input
              type="text"
              placeholder="Mobile number"
              value={cgPhone}
              onChange={(e) => setCgPhone(e.target.value)}
              className="px-3 py-2 text-xs border border-[#DCE5E0] rounded-lg"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F7655] text-white text-xs font-semibold"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Authorize
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (activeTab === 'profile') {
    return (
      <div className="space-y-6 max-w-2xl">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            Account &amp; Consent Controls
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            My Patient Profile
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
              <p className="text-xs text-[#546860]">Full Name</p>
              <p className="font-semibold text-[#10211B]">{patient.name}</p>
            </div>
            <div>
              <p className="text-xs text-[#546860]">Medical Record Number</p>
              <p className="font-mono font-semibold text-[#0F7655]">{patient.mrn}</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">Phone</label>
              <input
                type="text"
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Preferred Language
              </label>
              <select
                value={profileLang}
                onChange={(e) =>
                  setProfileLang(e.target.value as NonNullable<typeof patient.preferredLanguage>)
                }
                className="w-full px-3 py-2 text-sm border border-[#DCE5E0] rounded-lg bg-white"
              >
                <option value="English">English</option>
                <option value="Spanish">Spanish</option>
                <option value="Hindi">Hindi</option>
                <option value="French">French</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-[#10211B] mb-1">
                Emergency Contact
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
              Allow simulated queue, lab, and pharmacy alerts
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
              Consent to care coordination across branches of {activeHospital.name}
            </label>
          </div>

          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#0F7655] text-white text-sm font-semibold"
          >
            Save Profile Preferences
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
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            MediFlow Patient Companion · {activeHospital.name}
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Welcome back, {patient.name}
          </h1>
          <p className="text-xs text-[#546860] mt-1">
            MRN <span className="font-mono font-semibold text-[#10211B]">{patient.mrn}</span> · Track your live queue, book appointments, navigate hospital floors, and view reports.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('booking')}
            className="px-4 py-2 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold"
          >
            Book Appointment
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('navigation')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5E0] text-[#10211B] text-xs font-semibold hover:bg-[#F6F9F7]"
          >
            <MapPin className="w-3.5 h-3.5 text-[#0F7655]" />
            Hospital Map
          </button>
        </div>
      </div>

      {/* Live Queue Highlight Banner */}
      {myActiveQueueEntry && myQueuePosition && (
        <div className="bg-[#0F7655] text-white rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-wider text-[#CBEFE1] font-semibold">
              Live Queue Active · {myQueuePosition.department?.name}
            </p>
            <h2 className="text-xl font-bold mt-1">
              Token #{myActiveQueueEntry.tokenNumber} · {myQueuePosition.doctor.name}
            </h2>
            <p className="text-sm text-[#D9F2E7] mt-0.5 tabular-nums">
              Now Serving: {myQueuePosition.nowServingToken ? `#${myQueuePosition.nowServingToken}` : 'Preparing'} ·{' '}
              {myQueuePosition.patientsAhead} patient(s) ahead · Est. wait ~{myQueuePosition.estimatedWaitMinutes} min (approximate)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('queue')}
              className="px-4 py-2 rounded-lg bg-white text-[#0F7655] text-xs font-bold"
            >
              Open Live Tracker
            </button>
          </div>
        </div>
      )}

      {/* Quick Patient Services Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { tab: 'appointments' as PatientTab, icon: CalendarCheck, label: 'My Appointments', value: `${myAppointments.length} booked` },
          { tab: 'queue' as PatientTab, icon: Clock, label: 'My Live Queue', value: myActiveQueueEntry ? `Token #${myActiveQueueEntry.tokenNumber}` : 'Not in queue' },
          { tab: 'lab-reports' as PatientTab, icon: Stethoscope, label: 'Lab Reports', value: `${state.labOrders.filter((l) => l.patientId === patient.id).length} orders` },
          { tab: 'packages' as PatientTab, icon: Building2, label: 'Care Packages', value: `${state.packages.filter((p) => p.active).length} available` },
          { tab: 'admissions' as PatientTab, icon: BedDouble, label: 'My Admissions', value: `${myAdmissions.length} record(s)` },
          { tab: 'visit-history' as PatientTab, icon: History, label: 'Visit History', value: `${myVisits.length} visit(s)` },
          { tab: 'documents' as PatientTab, icon: FileText, label: 'My Documents', value: `${myDocuments.length} files` },
          { tab: 'navigation' as PatientTab, icon: MapPin, label: 'Indoor Map', value: 'Floors G–4' },
        ].map((item) => (
          <button
            key={item.tab}
            type="button"
            onClick={() => onNavigateTab(item.tab)}
            className="text-left bg-white border border-[#DCE5E0] hover:border-[#0F7655] rounded-xl p-4 transition-colors"
          >
            <item.icon className="w-5 h-5 text-[#0F7655]" />
            <p className="text-sm font-bold text-[#10211B] mt-2">{item.label}</p>
            <p className="text-xs text-[#546860] mt-0.5">{item.value}</p>
          </button>
        ))}
      </div>

      {/* Upcoming Appointment Summary */}
      {upcomingAppointment && (
        <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
              Next Scheduled Visit · {upcomingAppointment.bookingCode}
            </p>
            <h3 className="text-base font-bold text-[#10211B] mt-1">
              {upcomingDoc?.name} · {upcomingDept?.name}
            </h3>
            <p className="text-xs text-[#546860] mt-0.5">
              {upcomingAppointment.date} at {upcomingAppointment.timeSlot} · {upcomingDoc?.roomNumber} ·{' '}
              <StatusLabel status={upcomingAppointment.status} />
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {upcomingLoc && (
              <button
                type="button"
                onClick={() => navigateWithDestination(upcomingLoc.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5E0] text-xs font-semibold text-[#0F7655] hover:bg-[#F6F9F7]"
              >
                <MapPin className="w-3.5 h-3.5" />
                Get Directions
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateTab('appointments')}
              className="px-3.5 py-2 rounded-lg bg-[#ECF6F2] text-xs font-semibold text-[#0F7655]"
            >
              Manage Appointments
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
