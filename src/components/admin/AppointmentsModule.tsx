import React, { useMemo, useState } from 'react';
import { Plus, Search, CalendarClock, XCircle, Ticket } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { Appointment, AppointmentStatus } from '../../types/mediflow';
import { generateTimeSlotsForDoctor } from '../../utils/queueCalculations';
import { getTodayISO } from '../../data/seedData';
import { EmptyState, Modal, StatusLabel } from '../shared/UIPrimitives';

export const AppointmentsModule: React.FC = () => {
  const {
    state,
    bookAppointment,
    rescheduleAppointment,
    cancelAppointment,
    checkInAppointment,
  } = useMediFlow();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AppointmentStatus>('all');
  const [doctorFilter, setDoctorFilter] = useState('all');

  // New Booking Modal
  const [bookOpen, setBookOpen] = useState(false);
  const [newPatientId, setNewPatientId] = useState(state.patients[0]?.id ?? '');
  const [newDeptId, setNewDeptId] = useState(state.departments[0]?.id ?? '');
  const [newDoctorId, setNewDoctorId] = useState('');
  const [newDate, setNewDate] = useState(getTodayISO());
  const [newSlot, setNewSlot] = useState('');
  const [newReason, setNewReason] = useState('');
  const [bookError, setBookError] = useState('');

  // Reschedule Modal
  const [rescheduling, setRescheduling] = useState<Appointment | null>(null);
  const [reschedDate, setReschedDate] = useState(getTodayISO());
  const [reschedSlot, setReschedSlot] = useState('');
  const [reschedError, setReschedError] = useState('');

  const deptDoctors = useMemo(
    () => state.doctors.filter((d) => d.active && d.departmentId === newDeptId),
    [state.doctors, newDeptId]
  );

  const selectedBookDoctor = useMemo(
    () => state.doctors.find((d) => d.id === newDoctorId) ?? deptDoctors[0] ?? null,
    [state.doctors, newDoctorId, deptDoctors]
  );

  const availableSlots = useMemo(() => {
    if (!selectedBookDoctor) return [];
    return generateTimeSlotsForDoctor(selectedBookDoctor, newDate, state.appointments);
  }, [selectedBookDoctor, newDate, state.appointments]);

  const rescheduleSlots = useMemo(() => {
    if (!rescheduling) return [];
    const doc = state.doctors.find((d) => d.id === rescheduling.doctorId);
    if (!doc) return [];
    return generateTimeSlotsForDoctor(
      doc,
      reschedDate,
      state.appointments.filter((a) => a.id !== rescheduling.id)
    );
  }, [rescheduling, reschedDate, state.doctors, state.appointments]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return state.appointments
      .filter((a) => {
        if (statusFilter !== 'all' && a.status !== statusFilter) return false;
        if (doctorFilter !== 'all' && a.doctorId !== doctorFilter) return false;
        if (!q) return true;
        const pat = state.patients.find((p) => p.id === a.patientId)?.name ?? '';
        const doc = state.doctors.find((d) => d.id === a.doctorId)?.name ?? '';
        return (
          pat.toLowerCase().includes(q) ||
          doc.toLowerCase().includes(q) ||
          a.bookingCode.toLowerCase().includes(q) ||
          a.reason.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => `${b.date} ${a.timeSlot}`.localeCompare(`${a.date} ${b.timeSlot}`));
  }, [state.appointments, state.patients, state.doctors, search, statusFilter, doctorFilter]);

  const openBookModal = () => {
    const firstDept = state.departments[0]?.id ?? '';
    const firstDoc = state.doctors.find((d) => d.active && d.departmentId === firstDept);
    setNewDeptId(firstDept);
    setNewDoctorId(firstDoc?.id ?? state.doctors.find((d) => d.active)?.id ?? '');
    setNewPatientId(state.patients[0]?.id ?? '');
    setNewDate(getTodayISO());
    setNewSlot('');
    setNewReason('');
    setBookError('');
    setBookOpen(true);
  };

  const handleBookSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBookDoctor || !newPatientId || !newSlot) {
      setBookError('Select a patient, doctor, date, and an open time slot.');
      return;
    }
    const res = bookAppointment({
      departmentId: selectedBookDoctor.departmentId,
      doctorId: selectedBookDoctor.id,
      patientId: newPatientId,
      date: newDate,
      timeSlot: newSlot,
      reason: newReason,
    });
    if (!res.ok) {
      setBookError(res.message);
    } else {
      setBookOpen(false);
    }
  };

  const handleRescheduleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduling || !reschedSlot) {
      setReschedError('Choose an open time slot.');
      return;
    }
    const res = rescheduleAppointment(rescheduling.id, reschedDate, reschedSlot);
    if (!res.ok) {
      setReschedError(res.message);
    } else {
      setRescheduling(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#546860]">
            Outpatient Scheduling · {state.appointments.length} total bookings
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#10211B] mt-1">
            Appointments Management
          </h1>
        </div>
        <button
          type="button"
          onClick={openBookModal}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Book Appointment
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white border border-[#E2EAE6] rounded-xl p-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#647870] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search booking code, patient, doctor, or reason..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={doctorFilter}
            onChange={(e) => setDoctorFilter(e.target.value)}
            aria-label="Filter by doctor"
            className="px-3 py-2 text-sm bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg text-[#10211B]"
          >
            <option value="all">All Doctors</option>
            {state.doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | AppointmentStatus)}
            aria-label="Filter by status"
            className="px-3 py-2 text-sm bg-[#F6F9F7] border border-[#DCE5E0] rounded-lg text-[#10211B]"
          >
            <option value="all">All Statuses</option>
            <option value="confirmed">Confirmed</option>
            <option value="checked-in">Checked In</option>
            <option value="in-consultation">In Consultation</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No matching appointments"
          description="Try adjusting your filters or schedule a new appointment."
          actionLabel="Book Appointment"
          onAction={openBookModal}
        />
      ) : (
        <div className="bg-white border border-[#E2EAE6] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EFEA] text-xs font-semibold text-[#546860] bg-[#FAFDFB]">
                  <th className="py-3 px-4">Code & Slot</th>
                  <th className="py-3 px-4">Patient</th>
                  <th className="py-3 px-4">Doctor & Dept</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECF2EE] text-sm">
                {filtered.map((apt) => {
                  const pat = state.patients.find((p) => p.id === apt.patientId);
                  const doc = state.doctors.find((d) => d.id === apt.doctorId);
                  const dept = state.departments.find((d) => d.id === apt.departmentId);
                  const canModify = apt.status === 'confirmed';

                  return (
                    <tr key={apt.id} className="hover:bg-[#FAFDFB] transition-colors">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-[#0F7655]">
                          {apt.bookingCode}
                        </div>
                        <div className="text-xs font-mono text-[#546860] tabular-nums">
                          {apt.date} · {apt.timeSlot}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-semibold text-[#10211B]">{pat?.name ?? 'Unknown'}</div>
                        <div className="text-xs font-mono text-[#647870]">{pat?.mrn}</div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-medium text-[#10211B]">{doc?.name ?? 'Unknown'}</div>
                        <div className="text-xs text-[#647870]">{dept?.name}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-xs text-[#3C5048] max-w-[220px] truncate">
                          {apt.reason}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <StatusLabel status={apt.status} />
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {apt.queueEntryId && (() => {
                            const qe = state.queueEntries.find((q) => q.id === apt.queueEntryId);
                            return qe ? (
                              <span className="font-mono text-xs font-semibold text-[#0F7655] bg-[#ECF6F2] px-2 py-1 rounded">
                                Token #{qe.tokenNumber}
                              </span>
                            ) : null;
                          })()}
                          {canModify && (
                            <>
                              <button
                                type="button"
                                onClick={() => checkInAppointment(apt.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F7655] bg-[#ECF6F2] hover:bg-[#DDF0E8] rounded-lg"
                              >
                                <Ticket className="w-3.5 h-3.5" />
                                Check In
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRescheduling(apt);
                                  setReschedDate(apt.date);
                                  setReschedSlot('');
                                  setReschedError('');
                                }}
                                title="Reschedule"
                                className="p-1.5 rounded-lg text-[#546860] hover:text-[#10211B] hover:bg-[#ECF3EF]"
                              >
                                <CalendarClock className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => cancelAppointment(apt.id)}
                                title="Cancel appointment"
                                className="p-1.5 rounded-lg text-[#546860] hover:text-[#B91C1C] hover:bg-[#FEE2E2]/60"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </>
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
      )}

      {/* Book Appointment Modal */}
      <Modal
        open={bookOpen}
        onClose={() => setBookOpen(false)}
        title="Schedule Appointment"
        subtitle="Duplicate slot conflicts for both doctor and patient are automatically blocked"
        maxWidth="lg"
      >
        <form onSubmit={handleBookSubmit} className="space-y-4">
          {bookError && (
            <div className="p-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {bookError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">Patient *</label>
              <select
                value={newPatientId}
                onChange={(e) => setNewPatientId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
              >
                {state.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.mrn})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">Department *</label>
              <select
                value={newDeptId}
                onChange={(e) => {
                  const deptId = e.target.value;
                  setNewDeptId(deptId);
                  const first = state.doctors.find((d) => d.active && d.departmentId === deptId);
                  setNewDoctorId(first?.id ?? '');
                  setNewSlot('');
                }}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
              >
                {state.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">Doctor *</label>
              <select
                value={selectedBookDoctor?.id ?? ''}
                onChange={(e) => {
                  setNewDoctorId(e.target.value);
                  setNewSlot('');
                }}
                className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg bg-white"
              >
                {deptDoctors.length === 0 ? (
                  <option value="">No active doctors in department</option>
                ) : (
                  deptDoctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} (${d.consultationFee} · {d.consultationDuration}m)
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C5048] mb-1">Date *</label>
              <input
                type="date"
                value={newDate}
                min={getTodayISO()}
                onChange={(e) => {
                  setNewDate(e.target.value);
                  setNewSlot('');
                }}
                className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-2">
              Available Time Slots *
            </label>
            <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
              {availableSlots.map((slot) => (
                <button
                  key={slot.time}
                  type="button"
                  disabled={slot.booked}
                  onClick={() => setNewSlot(slot.time)}
                  className={`py-2 px-2 text-xs font-mono tabular-nums rounded-lg border transition-colors ${
                    slot.booked
                      ? 'bg-[#F3F6F4] text-[#9EB0A8] border-[#E5ECE8] line-through cursor-not-allowed'
                      : newSlot === slot.time
                      ? 'bg-[#0F7655] text-white border-[#0F7655] font-semibold'
                      : 'bg-white text-[#10211B] border-[#D4DFD9] hover:border-[#0F7655]'
                  }`}
                >
                  {slot.time}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">
              Reason for Visit
            </label>
            <input
              type="text"
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
              placeholder="Routine consultation, follow-up review..."
              className="w-full px-3 py-2 text-sm border border-[#D4DFD9] rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setBookOpen(false)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              Confirm Booking
            </button>
          </div>
        </form>
      </Modal>

      {/* Reschedule Modal */}
      <Modal
        open={Boolean(rescheduling)}
        onClose={() => setRescheduling(null)}
        title={`Reschedule ${rescheduling?.bookingCode ?? ''}`}
        maxWidth="md"
      >
        <form onSubmit={handleRescheduleSubmit} className="space-y-4">
          {reschedError && (
            <div className="p-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {reschedError}
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-1">New Date</label>
            <input
              type="date"
              min={getTodayISO()}
              value={reschedDate}
              onChange={(e) => {
                setReschedDate(e.target.value);
                setReschedSlot('');
              }}
              className="w-full px-3 py-2 text-sm font-mono border border-[#D4DFD9] rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#3C5048] mb-2">New Time Slot</label>
            <div className="grid grid-cols-4 gap-2">
              {rescheduleSlots.map((slot) => (
                <button
                  key={slot.time}
                  type="button"
                  disabled={slot.booked}
                  onClick={() => setReschedSlot(slot.time)}
                  className={`py-2 text-xs font-mono tabular-nums rounded-lg border ${
                    slot.booked
                      ? 'bg-[#F3F6F4] text-[#9EB0A8] border-[#E5ECE8] line-through cursor-not-allowed'
                      : reschedSlot === slot.time
                      ? 'bg-[#0F7655] text-white border-[#0F7655]'
                      : 'bg-white text-[#10211B] border-[#D4DFD9] hover:border-[#0F7655]'
                  }`}
                >
                  {slot.time}
                </button>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-[#E8EFEA]">
            <button
              type="button"
              onClick={() => setRescheduling(null)}
              className="px-4 py-2 text-sm font-medium text-[#546860] rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg"
            >
              Save New Slot
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
