import { MediFlowState, UserRole } from '../types/mediflow';
import {
  computeDashboardMetrics,
  generateTimeSlotsForDoctor,
  getDoctorQueueSnapshot,
} from '../utils/queueCalculations';
import { getTodayISO } from '../data/seedData';

export interface McpToolDefinition {
  name: string;
  description: string;
  allowedRoles: UserRole[];
  requiresConfirmation?: boolean;
}

/**
 * MCP-Compatible Controlled Tool Architecture (Prototype Blueprint).
 * NOTE: No external MCP server is connected in this local prototype; tools operate
 * against the local browser MediFlow demo store with strict role authorization.
 */
export const MCP_TOOL_CATALOG: McpToolDefinition[] = [
  { name: 'get_doctor_availability', description: 'Fetch active doctors, working hours, and open appointment slots.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'get_today_appointments', description: 'Retrieve today’s scheduled appointments scoped by role.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'get_queue_status', description: 'Inspect independent doctor queue serving token, waiting count, and delays.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'register_walkin_patient', description: 'Register an authorized walk-in queue token (confirmation required).', allowedRoles: ['admin'], requiresConfirmation: true },
  { name: 'book_appointment', description: 'Schedule an outpatient appointment after verifying slot availability.', allowedRoles: ['admin', 'patient'], requiresConfirmation: true },
  { name: 'reschedule_appointment', description: 'Move an existing confirmed appointment to a new open slot.', allowedRoles: ['admin', 'patient'], requiresConfirmation: true },
  { name: 'get_waiting_patients', description: 'List waiting patients for an authorized doctor queue (anonymized for patients).', allowedRoles: ['admin', 'doctor'] },
  { name: 'get_hospital_analytics', description: 'Compute live hospital occupancy, throughput, wait times, and queue congestion.', allowedRoles: ['admin'] },
  { name: 'find_hospital', description: 'Search hospitals, branches, operating hours, and emergency entrances.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'find_department', description: 'Locate hospital departments, floors, wings, and assigned specialists.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'get_room_directions', description: 'Provide public step-by-step indoor/outdoor walking directions (restricted zones excluded).', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'search_hospital_packages', description: 'Search Waitless Turn Discover packages across maternity, surgery, cardiac, and checkup tiers.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'get_package_details', description: 'Retrieve full package inclusions, exclusions, and demo pricing.', allowedRoles: ['admin', 'doctor', 'patient'] },
  { name: 'get_bed_availability', description: 'Summarize available, occupied, reserved, and cleaning beds by category.', allowedRoles: ['admin', 'doctor'] },
];

export function buildMcpToolSnapshot(state: MediFlowState, role: UserRole) {
  const today = getTodayISO();
  const metrics = computeDashboardMetrics(state);

  const authorizedTools = MCP_TOOL_CATALOG.filter((t) => t.allowedRoles.includes(role)).map(
    (t) => t.name
  );

  const base = {
    mcpStatus: 'ARCHITECTURE_READY_PROTOTYPE_LOCAL_ONLY',
    authorizedTools,
    hospitals: state.hospitals.map((h) => ({
      name: h.name,
      address: h.address,
      phone: h.phone,
      opdHours: h.opdHours,
      emergencyHours: h.emergencyHours,
      branches: h.branches.map((b) => ({ name: b.name, code: b.code, address: b.address, opdHours: b.opdHours })),
    })),
    departments: state.departments.map((d) => ({
      name: d.name,
      floor: d.floor,
      wing: d.wing,
      description: d.description,
    })),
    packages: state.packages
      .filter((p) => p.active)
      .map((p) => ({
        name: p.name,
        category: p.category,
        priceDisplayDemo: p.priceDisplayDemo,
        includedServices: p.includedServices,
        excludedServices: p.excludedServices,
      })),
    publicLocations: state.campusLocations
      .filter((l) => !l.restrictedToStaff)
      .map((l) => ({
        name: l.name,
        floor: l.floor,
        wing: l.wing,
        roomCode: l.roomCode,
        walkMinutes: l.walkMinutesFromMain,
      })),
    doctors: state.doctors.map((d) => {
      const snap = getDoctorQueueSnapshot(state, d.id);
      const dept = state.departments.find((dp) => dp.id === d.departmentId);
      const openSlots = generateTimeSlotsForDoctor(d, today, state.appointments)
        .filter((s) => !s.booked)
        .map((s) => s.time);
      return {
        id: d.id,
        name: d.name,
        departmentName: dept?.name ?? 'OPD',
        specialization: d.specialization,
        roomNumber: d.roomNumber,
        fee: d.consultationFee,
        availability: d.availability,
        active: d.active,
        startTime: d.startTime,
        endTime: d.endTime,
        workingDays: d.workingDays,
        waitingCount: snap?.waitingEntries.length ?? 0,
        nowServingToken: snap?.currentEntry?.tokenNumber ?? null,
        estimatedWaitMinutes: snap?.estimatedNewWaitMinutes ?? 0,
        delayMinutes: snap?.meta.delayMinutes ?? 0,
        paused: snap?.meta.isPaused ?? false,
        availableSlotsToday: openSlots.slice(0, 8),
      };
    }),
  };

  if (role === 'admin') {
    return {
      ...base,
      analytics: metrics,
      bedSummary: {
        total: state.beds.length,
        available: state.beds.filter((b) => b.status === 'AVAILABLE').length,
        occupied: state.beds.filter((b) => b.status === 'OCCUPIED').length,
        reserved: state.beds.filter((b) => b.status === 'RESERVED').length,
        cleaning: state.beds.filter((b) => b.status === 'CLEANING').length,
      },
      congestedQueues: state.doctors
        .map((d) => getDoctorQueueSnapshot(state, d.id))
        .filter((s) => s?.isCongested)
        .map((s) => ({
          doctor: s!.doctor.name,
          waiting: s!.waitingEntries.length,
          delayMinutes: s!.meta.delayMinutes,
        })),
      surgeriesToday: state.surgeries.filter((s) => s.scheduledDate === today).length,
      pendingLabOrders: metrics.pendingLabOrders,
      pendingPharmacyOrders: metrics.pendingPharmacyOrders,
    };
  }

  return base;
}
