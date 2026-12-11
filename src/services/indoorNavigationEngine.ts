/**
 * Waitless Turn Indoor Navigation Graph Engine (Module 6)
 *
 * Implements graph-based shortest-path & wheelchair-accessible routing (Dijkstra / A*)
 * across multi-floor hospital floor plans, generating human-readable turn-by-turn
 * walking instructions and accurate distance/duration estimates.
 *
 * Architecture Note:
 * - Static floor maps do NOT claim live GPS/IPS positioning.
 * - Includes an extensible PositioningBeaconAdapter interface ready for future
 *   Bluetooth BLE (iBeacon/Eddystone), Wi-Fi RTT, or UWB hardware anchors.
 * - Strictly NO QR check-in or QR checkout flows.
 */

export type IndoorLocationType =
  | 'ENTRANCE'
  | 'EXIT'
  | 'RECEPTION'
  | 'DEPARTMENT'
  | 'ROOM'
  | 'PHARMACY'
  | 'LABORATORY'
  | 'ELEVATOR'
  | 'STAIRS'
  | 'CORRIDOR'
  | 'WAITING_AREA'
  | 'RESTROOM'
  | 'EMERGENCY'
  | 'BILLING'
  | 'RADIOLOGY';

export type EdgeTransitionType = 'WALKWAY' | 'ELEVATOR' | 'STAIRS' | 'RAMP';

export interface IndoorFloor {
  id: string;
  hospitalId: string;
  branchId: string;
  floorNumber: number;
  floorName: string;
  floorPlanUrl?: string | null;
  mapWidthMeters: number;
  mapHeightMeters: number;
}

export interface IndoorNavNode {
  nodeId: string;
  hospitalId: string;
  branchId: string;
  floorId: string;
  /** Normalized horizontal coordinate [0..100] on the floor map */
  x: number;
  /** Normalized vertical coordinate [0..100] on the floor map */
  y: number;
  locationName: string;
  locationType: IndoorLocationType;
  description?: string;
  wheelchairAccessible: boolean;
  isPublic?: boolean;
  landmarkPhotoUrl?: string | null;
}

export interface IndoorNavEdge {
  id: string;
  hospitalId: string;
  branchId: string;
  fromNodeId: string;
  toNodeId: string;
  distanceMeters: number;
  wheelchairAccessible: boolean;
  isFloorTransition: boolean;
  transitionType: EdgeTransitionType;
  bidirectional: boolean;
}

export interface PositioningBeaconAnchor {
  id: string;
  floorId: string;
  nodeId?: string | null;
  protocol: 'BLE_IBEACON' | 'BLE_EDDYSTONE' | 'WIFI_RTT' | 'UWB';
  hardwareIdentifier: string;
  x: number;
  y: number;
  txPowerDbm?: number;
}

export interface IndoorNavigationGraph {
  floors: IndoorFloor[];
  nodes: IndoorNavNode[];
  edges: IndoorNavEdge[];
  beacons?: PositioningBeaconAnchor[];
}

export interface TurnInstruction {
  stepIndex: number;
  fromNodeId: string;
  toNodeId: string;
  floorId: string;
  floorName: string;
  floorNumber: number;
  maneuver: 'START' | 'STRAIGHT' | 'TURN_LEFT' | 'TURN_RIGHT' | 'ELEVATOR' | 'STAIRS' | 'ARRIVE';
  distanceMeters: number;
  instruction: string;
  landmarkName?: string;
  landmarkPhotoUrl?: string | null;
}

export interface ComputedIndoorRoute {
  reachable: boolean;
  algorithm: 'A_STAR' | 'DIJKSTRA';
  wheelchairAccessible: boolean;
  pathNodeIds: string[];
  nodes: IndoorNavNode[];
  totalDistanceMeters: number;
  estimatedDurationSeconds: number;
  floorsTraversed: string[];
  steps: TurnInstruction[];
  reasonIfUnreachable?: string;
}

/**
 * Extensible future IPS hardware positioning interface (BLE / Wi-Fi RTT / UWB).
 * Static map mode always reports `positioningMode: 'static-step-guide'`.
 */
export interface IndoorPositioningAdapter {
  readonly mode: 'static-step-guide' | 'ble-beacon' | 'wifi-rtt' | 'uwb';
  resolveClosestNode(
    graph: IndoorNavigationGraph,
    beaconReadings: Array<{ hardwareIdentifier: string; rssiDbm: number }>
  ): IndoorNavNode | null;
}

export const defaultBeaconPositioningAdapter: IndoorPositioningAdapter = {
  mode: 'static-step-guide',
  resolveClosestNode(graph, readings) {
    if (!readings.length || !graph.beacons?.length) return null;
    const strongest = [...readings].sort((a, b) => b.rssiDbm - a.rssiDbm)[0];
    const beacon = graph.beacons.find(
      (b) => b.hardwareIdentifier === strongest.hardwareIdentifier
    );
    if (!beacon) return null;
    if (beacon.nodeId) {
      return graph.nodes.find((n) => n.nodeId === beacon.nodeId) ?? null;
    }
    const floorNodes = graph.nodes.filter((n) => n.floorId === beacon.floorId);
    if (!floorNodes.length) return null;
    return floorNodes.reduce((best, n) => {
      const dBest = Math.hypot(best.x - beacon.x, best.y - beacon.y);
      const dCur = Math.hypot(n.x - beacon.x, n.y - beacon.y);
      return dCur < dBest ? n : best;
    });
  },
};

function euclideanMeters(
  a: IndoorNavNode,
  b: IndoorNavNode,
  floorById: Map<string, IndoorFloor>
): number {
  const floorA = floorById.get(a.floorId);
  const floorB = floorById.get(b.floorId);
  const w = floorA?.mapWidthMeters ?? 100;
  const h = floorA?.mapHeightMeters ?? 60;
  const dx = ((b.x - a.x) / 100) * w;
  const dy = ((b.y - a.y) / 100) * h;
  const floorPenalty =
    floorA && floorB ? Math.abs(floorA.floorNumber - floorB.floorNumber) * 6 : 0;
  return Math.hypot(dx, dy) + floorPenalty;
}

/**
 * Computes the shortest route between two indoor nodes using A* (admissible Euclidean heuristic)
 * or pure Dijkstra, strictly honoring wheelchair accessibility constraints when enabled.
 */
export function computeIndoorRoute(
  graph: IndoorNavigationGraph,
  startNodeId: string,
  endNodeId: string,
  options: { wheelchairOnly?: boolean; algorithm?: 'A_STAR' | 'DIJKSTRA' } = {}
): ComputedIndoorRoute {
  const wheelchairOnly = Boolean(options.wheelchairOnly);
  const algorithm = options.algorithm ?? 'A_STAR';

  const nodeById = new Map(graph.nodes.map((n) => [n.nodeId, n]));
  const floorById = new Map(graph.floors.map((f) => [f.id, f]));

  const startNode = nodeById.get(startNodeId);
  const endNode = nodeById.get(endNodeId);

  if (!startNode || !endNode) {
    return {
      reachable: false,
      algorithm,
      wheelchairAccessible: wheelchairOnly,
      pathNodeIds: [],
      nodes: [],
      totalDistanceMeters: 0,
      estimatedDurationSeconds: 0,
      floorsTraversed: [],
      steps: [],
      reasonIfUnreachable: 'Select both a valid starting point and destination.',
    };
  }

  if (startNodeId === endNodeId) {
    const floor = floorById.get(startNode.floorId);
    return {
      reachable: true,
      algorithm,
      wheelchairAccessible: startNode.wheelchairAccessible,
      pathNodeIds: [startNodeId],
      nodes: [startNode],
      totalDistanceMeters: 0,
      estimatedDurationSeconds: 0,
      floorsTraversed: floor ? [floor.floorName] : [],
      steps: [
        {
          stepIndex: 1,
          fromNodeId: startNodeId,
          toNodeId: endNodeId,
          floorId: startNode.floorId,
          floorName: floor?.floorName ?? 'Current Floor',
          floorNumber: floor?.floorNumber ?? 0,
          maneuver: 'ARRIVE',
          distanceMeters: 0,
          instruction: `You are already at ${startNode.locationName}.`,
          landmarkName: startNode.locationName,
          landmarkPhotoUrl: startNode.landmarkPhotoUrl,
        },
      ],
    };
  }

  // Build adjacency list honoring wheelchair constraints
  const adj = new Map<
    string,
    Array<{ to: string; weight: number; edge: IndoorNavEdge }>
  >();

  for (const edge of graph.edges) {
    const fromNode = nodeById.get(edge.fromNodeId);
    const toNode = nodeById.get(edge.toNodeId);
    if (!fromNode || !toNode) continue;

    if (wheelchairOnly) {
      if (
        !edge.wheelchairAccessible ||
        edge.transitionType === 'STAIRS' ||
        !fromNode.wheelchairAccessible ||
        !toNode.wheelchairAccessible ||
        fromNode.locationType === 'STAIRS' ||
        toNode.locationType === 'STAIRS'
      ) {
        continue;
      }
    }

    const weight = Math.max(0.5, Number(edge.distanceMeters || 1));
    if (!adj.has(edge.fromNodeId)) adj.set(edge.fromNodeId, []);
    adj.get(edge.fromNodeId)!.push({ to: edge.toNodeId, weight, edge });

    if (edge.bidirectional) {
      if (!adj.has(edge.toNodeId)) adj.set(edge.toNodeId, []);
      adj.get(edge.toNodeId)!.push({ to: edge.fromNodeId, weight, edge });
    }
  }

  // A* / Dijkstra search
  const gScore = new Map<string, number>([[startNodeId, 0]]);
  const fScore = new Map<string, number>([
    [
      startNodeId,
      algorithm === 'A_STAR' ? euclideanMeters(startNode, endNode, floorById) : 0,
    ],
  ]);
  const cameFrom = new Map<string, { prevId: string; edge: IndoorNavEdge }>();
  const openSet = new Set<string>([startNodeId]);
  const closedSet = new Set<string>();

  while (openSet.size > 0) {
    let current = '';
    let bestF = Infinity;
    for (const candidate of openSet) {
      const f = fScore.get(candidate) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = candidate;
      }
    }

    if (!current || bestF === Infinity) break;
    if (current === endNodeId) break;

    openSet.delete(current);
    closedSet.add(current);

    const neighbors = adj.get(current) || [];
    for (const { to, weight, edge } of neighbors) {
      if (closedSet.has(to)) continue;
      const tentativeG = (gScore.get(current) ?? Infinity) + weight;
      if (tentativeG < (gScore.get(to) ?? Infinity)) {
        cameFrom.set(to, { prevId: current, edge });
        gScore.set(to, tentativeG);
        const toNode = nodeById.get(to)!;
        const h =
          algorithm === 'A_STAR' ? euclideanMeters(toNode, endNode, floorById) : 0;
        fScore.set(to, tentativeG + h);
        openSet.add(to);
      }
    }
  }

  if (!cameFrom.has(endNodeId)) {
    return {
      reachable: false,
      algorithm,
      wheelchairAccessible: wheelchairOnly,
      pathNodeIds: [],
      nodes: [],
      totalDistanceMeters: 0,
      estimatedDurationSeconds: 0,
      floorsTraversed: [],
      steps: [],
      reasonIfUnreachable: wheelchairOnly
        ? 'No wheelchair-accessible path connects these locations. Verify elevator connections in Map Studio.'
        : 'No connected walking path exists between the selected points yet.',
    };
  }

  // Reconstruct path
  const pathNodeIds: string[] = [];
  const usedEdges: IndoorNavEdge[] = [];
  let cursor = endNodeId;
  while (cursor !== startNodeId) {
    pathNodeIds.unshift(cursor);
    const link = cameFrom.get(cursor);
    if (!link) break;
    usedEdges.unshift(link.edge);
    cursor = link.prevId;
  }
  pathNodeIds.unshift(startNodeId);

  const pathNodes = pathNodeIds.map((id) => nodeById.get(id)!).filter(Boolean);
  const totalDistanceMeters = Number(
    usedEdges.reduce((sum, e) => sum + Number(e.distanceMeters || 0), 0).toFixed(1)
  );
  // Walking speed: 1.2 m/s standard, 0.85 m/s wheelchair + 18s per floor transition
  const floorTransitionCount = usedEdges.filter((e) => e.isFloorTransition).length;
  const walkSpeedMps = wheelchairOnly ? 0.85 : 1.2;
  const estimatedDurationSeconds = Math.round(
    totalDistanceMeters / walkSpeedMps + floorTransitionCount * 18
  );

  // Build turn-by-turn instructions
  const steps: TurnInstruction[] = [];
  const floorsTraversed: string[] = [];

  for (let i = 0; i < pathNodes.length - 1; i++) {
    const from = pathNodes[i];
    const to = pathNodes[i + 1];
    const edge = usedEdges[i];
    const fromFloor = floorById.get(from.floorId);
    const toFloor = floorById.get(to.floorId);
    const dist = Math.round(Number(edge.distanceMeters || 0));

    if (fromFloor && !floorsTraversed.includes(fromFloor.floorName)) {
      floorsTraversed.push(fromFloor.floorName);
    }
    if (toFloor && !floorsTraversed.includes(toFloor.floorName)) {
      floorsTraversed.push(toFloor.floorName);
    }

    if (edge.isFloorTransition || from.floorId !== to.floorId) {
      const isElevator = edge.transitionType === 'ELEVATOR';
      const targetFloorLabel = toFloor?.floorName ?? `Floor ${toFloor?.floorNumber ?? ''}`;
      steps.push({
        stepIndex: steps.length + 1,
        fromNodeId: from.nodeId,
        toNodeId: to.nodeId,
        floorId: to.floorId,
        floorName: targetFloorLabel,
        floorNumber: toFloor?.floorNumber ?? 0,
        maneuver: isElevator ? 'ELEVATOR' : 'STAIRS',
        distanceMeters: dist,
        instruction: isElevator
          ? `Take the elevator (${from.locationName}) to ${targetFloorLabel}.`
          : `Take the stairs (${from.locationName}) to ${targetFloorLabel}.`,
        landmarkName: to.locationName,
        landmarkPhotoUrl: to.landmarkPhotoUrl,
      });
      continue;
    }

    // Calculate turn angle from previous segment on same floor
    let maneuver: TurnInstruction['maneuver'] = i === 0 ? 'START' : 'STRAIGHT';
    if (i > 0 && pathNodes[i - 1].floorId === from.floorId) {
      const prev = pathNodes[i - 1];
      const v1x = from.x - prev.x;
      const v1y = from.y - prev.y;
      const v2x = to.x - from.x;
      const v2y = to.y - from.y;
      const cross = v1x * v2y - v1y * v2x;
      const dot = v1x * v2x + v1y * v2y;
      const angleDeg = (Math.atan2(cross, dot) * 180) / Math.PI;
      if (angleDeg > 28) maneuver = 'TURN_RIGHT';
      else if (angleDeg < -28) maneuver = 'TURN_LEFT';
      else maneuver = 'STRAIGHT';
    }

    const prefix =
      maneuver === 'TURN_RIGHT'
        ? 'Turn right and walk'
        : maneuver === 'TURN_LEFT'
          ? 'Turn left and walk'
          : 'Walk straight';

    const suffix =
      i === pathNodes.length - 2
        ? ` Destination: ${to.locationName}.`
        : ` toward ${to.locationName}.`;

    steps.push({
      stepIndex: steps.length + 1,
      fromNodeId: from.nodeId,
      toNodeId: to.nodeId,
      floorId: to.floorId,
      floorName: toFloor?.floorName ?? fromFloor?.floorName ?? 'Ground Floor',
      floorNumber: toFloor?.floorNumber ?? 0,
      maneuver,
      distanceMeters: dist,
      instruction: `${prefix} ${dist} metres.${suffix}`,
      landmarkName: to.locationName,
      landmarkPhotoUrl: to.landmarkPhotoUrl,
    });
  }

  return {
    reachable: true,
    algorithm,
    wheelchairAccessible: usedEdges.every((e) => e.wheelchairAccessible),
    pathNodeIds,
    nodes: pathNodes,
    totalDistanceMeters,
    estimatedDurationSeconds,
    floorsTraversed,
    steps,
  };
}

/**
 * Generates a realistic 3-floor hospital graph strictly for Demo Mode preview or initial template seeding.
 * Live Mode loads/saves exclusively from PostgreSQL via `/api/hospitals/:hospitalId/branches/:branchId/navigation/graph`.
 */
export function createDemoIndoorGraph(
  hospitalId: string,
  branchId: string
): IndoorNavigationGraph {
  const f0 = `${branchId}-fl-0`;
  const f1 = `${branchId}-fl-1`;
  const f2 = `${branchId}-fl-2`;

  const floors: IndoorFloor[] = [
    {
      id: f0,
      hospitalId,
      branchId,
      floorNumber: 0,
      floorPlanUrl: '/demo-floorplans/ground.svg',
      floorName: 'Ground Floor',
      mapWidthMeters: 100,
      mapHeightMeters: 60,
    },
    {
      id: f1,
      hospitalId,
      branchId,
      floorNumber: 1,
      floorPlanUrl: '/demo-floorplans/floor-1.svg',
      floorName: 'Floor 1 — Diagnostics & OPD',
      mapWidthMeters: 100,
      mapHeightMeters: 60,
    },
    {
      id: f2,
      hospitalId,
      branchId,
      floorNumber: 2,
      floorPlanUrl: '/demo-floorplans/floor-2.svg',
      floorName: 'Floor 2 — Specialty Care',
      mapWidthMeters: 100,
      mapHeightMeters: 60,
    },
  ];

  const n = (
    id: string,
    floorId: string,
    x: number,
    y: number,
    locationName: string,
    locationType: IndoorLocationType,
    wheelchairAccessible = true,
    description = ''
  ): IndoorNavNode => ({
    nodeId: `${branchId}-${id}`,
    hospitalId,
    branchId,
    floorId,
    x,
    y,
    locationName,
    locationType,
    wheelchairAccessible,
    isPublic: true,
    description,
  });

  const nodes: IndoorNavNode[] = [
    // Ground Floor
    n('entrance', f0, 12, 82, 'Main Entrance Lobby', 'ENTRANCE', true, 'Automated glass doors with wheelchair ramp'),
    n('reception', f0, 32, 74, 'Central Reception & Registration', 'RECEPTION', true, 'OPD registration desks 1–6'),
    n('corridor-g', f0, 50, 56, 'Central Atrium Junction', 'CORRIDOR', true, 'Main cross-corridor near information kiosk'),
    n('pharmacy', f0, 78, 72, '24x7 Hospital Pharmacy', 'PHARMACY', true, 'Prescription dispensing and billing counter'),
    n('emergency', f0, 16, 26, 'Emergency & Trauma Triage', 'EMERGENCY', true, 'Direct ambulance bay access'),
    n('elev-0', f0, 50, 26, 'Main Elevator Bank (Ground)', 'ELEVATOR', true, 'Wide bed & wheelchair accessible lifts A–C'),
    n('stairs-0', f0, 68, 28, 'East Staircase (Ground)', 'STAIRS', false, 'Steps only — not wheelchair accessible'),
    // Floor 1
    n('elev-1', f1, 50, 26, 'Main Elevator Bank (Floor 1)', 'ELEVATOR', true, 'Exit lift toward central signage board'),
    n('stairs-1', f1, 68, 28, 'East Staircase (Floor 1)', 'STAIRS', false, 'Stair landing beside waiting hall'),
    n('lab', f1, 22, 42, 'Pathology & Blood Collection Lab', 'LABORATORY', true, 'Sample drop-off and phlebotomy bays'),
    n('radiology', f1, 24, 76, 'Radiology, X-Ray & MRI Wing', 'RADIOLOGY', true, 'Imaging reception and prep rooms'),
    n('general-opd', f1, 78, 60, 'General Medicine OPD', 'DEPARTMENT', true, 'Consultation rooms 101–108'),
    // Floor 2
    n('elev-2', f2, 50, 26, 'Main Elevator Bank (Floor 2)', 'ELEVATOR', true, 'Turn left for Cardiology, right for Orthopedics'),
    n('stairs-2', f2, 68, 28, 'East Staircase (Floor 2)', 'STAIRS', false, 'Stair landing on Floor 2'),
    n('corridor-2', f2, 50, 56, 'Floor 2 Specialty Hub', 'CORRIDOR', true, 'Waiting lounge and nurse station'),
    n('cardiology', f2, 22, 58, 'Cardiology Wing & ECG Suite', 'DEPARTMENT', true, 'Consultation rooms 201–205 & Echo lab'),
    n('orthopedics', f2, 80, 58, 'Orthopedics & Physiotherapy', 'DEPARTMENT', true, 'Consultation rooms 210–214 & Cast room'),
  ];

  const e = (
    idx: number,
    from: string,
    to: string,
    distanceMeters: number,
    transitionType: EdgeTransitionType = 'WALKWAY',
    wheelchairAccessible = transitionType !== 'STAIRS'
  ): IndoorNavEdge => ({
    id: `${branchId}-edge-${idx}`,
    hospitalId,
    branchId,
    fromNodeId: `${branchId}-${from}`,
    toNodeId: `${branchId}-${to}`,
    distanceMeters,
    wheelchairAccessible,
    isFloorTransition: transitionType === 'ELEVATOR' || transitionType === 'STAIRS',
    transitionType,
    bidirectional: true,
  });

  const edges: IndoorNavEdge[] = [
    // Ground floor walkways
    e(1, 'entrance', 'reception', 18),
    e(2, 'reception', 'corridor-g', 16),
    e(3, 'corridor-g', 'pharmacy', 24),
    e(4, 'reception', 'emergency', 28),
    e(5, 'corridor-g', 'elev-0', 18),
    e(6, 'corridor-g', 'stairs-0', 15, 'WALKWAY', true),
    // Vertical transitions (Elevator = wheelchair accessible; Stairs = NOT wheelchair accessible)
    e(7, 'elev-0', 'elev-1', 6, 'ELEVATOR', true),
    e(8, 'elev-1', 'elev-2', 6, 'ELEVATOR', true),
    e(9, 'stairs-0', 'stairs-1', 5, 'STAIRS', false),
    e(10, 'stairs-1', 'stairs-2', 5, 'STAIRS', false),
    // Floor 1 walkways
    e(11, 'elev-1', 'lab', 22),
    e(12, 'lab', 'radiology', 20),
    e(13, 'elev-1', 'general-opd', 26),
    e(14, 'stairs-1', 'general-opd', 14),
    // Floor 2 walkways
    e(15, 'elev-2', 'corridor-2', 15),
    e(16, 'corridor-2', 'cardiology', 22),
    e(17, 'corridor-2', 'orthopedics', 24),
    e(18, 'stairs-2', 'orthopedics', 16),
  ];

  return { floors, nodes, edges, beacons: [] };
}
