import React, { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  ArrowRight,
  Building2,
  Camera,
  Car,
  Compass,
  Footprints,
  Layers,
  Link2,
  MapPin,
  Navigation,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import {
  createIndoorEdgeApi,
  createIndoorNodeApi,
  deleteIndoorNodeApi,
  fetchIndoorNavigationGraphApi,
  registerIndoorBeaconApi,
  saveIndoorFloorApi,
} from '../../services/apiClient';
import {
  computeIndoorRoute,
  createDemoIndoorGraph,
  type EdgeTransitionType,
  type IndoorFloor,
  type IndoorLocationType,
  type IndoorNavEdge,
  type IndoorNavigationGraph,
  type IndoorNavNode,
  type PositioningBeaconAnchor,
} from '../../services/indoorNavigationEngine';
import { t } from '../../i18n';

interface HospitalNavigationModuleProps {
  isPatientMode?: boolean;
  initialDestinationId?: string | null;
}

const LOCATION_TYPES: IndoorLocationType[] = [
  'ENTRANCE',
  'EXIT',
  'RECEPTION',
  'DEPARTMENT',
  'ROOM',
  'PHARMACY',
  'LABORATORY',
  'RADIOLOGY',
  'EMERGENCY',
  'ELEVATOR',
  'STAIRS',
  'CORRIDOR',
  'WAITING_AREA',
  'BILLING',
  'RESTROOM',
];

function readFileAsBase64(file: File): Promise<{ base64: string; mimeType: string; fileName: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        base64: String(reader.result || ''),
        mimeType: file.type || 'image/png',
        fileName: file.name,
      });
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0 min';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins === 0) return `${secs}s`;
  return secs >= 15 ? `${mins}m ${secs}s` : `${mins} min`;
}

export const HospitalNavigationModule: React.FC<HospitalNavigationModuleProps> = ({
  isPatientMode = false,
  initialDestinationId = null,
}) => {
  const { activeHospital, activeBranch, isDemoMode, notifyToast } = useMediFlow();

  const [graph, setGraph] = useState<IndoorNavigationGraph>(() =>
    isDemoMode
      ? createDemoIndoorGraph(activeHospital.id, activeBranch.id)
      : { floors: [], nodes: [], edges: [], beacons: [] }
  );
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [studioMode, setStudioMode] = useState<'wayfinding' | 'studio'>(
    isPatientMode ? 'wayfinding' : 'studio'
  );

  // Wayfinding state
  const [activeFloorId, setActiveFloorId] = useState<string>('');
  const [startNodeId, setStartNodeId] = useState<string>('');
  const [endNodeId, setEndNodeId] = useState<string>('');
  const [wheelchairOnly, setWheelchairOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeStepIdx, setActiveStepIdx] = useState<number>(0);
  const [isPlayingWalk, setIsPlayingWalk] = useState<boolean>(false);

  // Admin Studio state
  const [newFloorName, setNewFloorName] = useState('');
  const [newFloorNumber, setNewFloorNumber] = useState<number>(0);
  const [newFloorWidth, setNewFloorWidth] = useState<number>(100);
  const [newFloorHeight, setNewFloorHeight] = useState<number>(60);
  const [pendingFloorPlanFile, setPendingFloorPlanFile] = useState<File | null>(null);

  const [clickCoords, setClickCoords] = useState<{ x: number; y: number } | null>(null);
  const [nodeName, setNodeName] = useState('');
  const [nodeType, setNodeType] = useState<IndoorLocationType>('DEPARTMENT');
  const [nodeDesc, setNodeDesc] = useState('');
  const [nodeWheelchair, setNodeWheelchair] = useState(true);
  const [nodePublic, setNodePublic] = useState(true);
  const [pendingLandmarkFile, setPendingLandmarkFile] = useState<File | null>(null);

  const [edgeFromId, setEdgeFromId] = useState('');
  const [edgeToId, setEdgeToId] = useState('');
  const [edgeDistance, setEdgeDistance] = useState<number>(15);
  const [edgeTransition, setEdgeTransition] = useState<EdgeTransitionType>('WALKWAY');
  const [edgeWheelchair, setEdgeWheelchair] = useState(true);

  const [beaconHwId, setBeaconHwId] = useState('');
  const [beaconProtocol, setBeaconProtocol] = useState<PositioningBeaconAnchor['protocol']>('BLE_IBEACON');

  const [saving, setSaving] = useState(false);

  // Load graph from PostgreSQL in live mode, or create demo graph in explicit demo mode
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (isDemoMode) {
        const demo = createDemoIndoorGraph(activeHospital.id, activeBranch.id);
        setGraph(demo);
        setActiveFloorId(demo.floors[0]?.id ?? '');
        setStartNodeId(demo.nodes[0]?.nodeId ?? '');
        const dest =
          (initialDestinationId &&
            demo.nodes.find((n) =>
              n.locationName.toLowerCase().includes(initialDestinationId.toLowerCase())
            )?.nodeId) ||
          demo.nodes.find((n) => n.locationName.toLowerCase().includes('cardiology'))?.nodeId ||
          demo.nodes[demo.nodes.length - 1]?.nodeId ||
          '';
        setEndNodeId(dest);
        return;
      }

      setLoadingGraph(true);
      const res = await fetchIndoorNavigationGraphApi(activeHospital.id, activeBranch.id);
      if (!mounted) return;
      setLoadingGraph(false);

      if (res.ok && res.data) {
        const payload = res.data as unknown as IndoorNavigationGraph;
        const floors = payload.floors || [];
        const nodes = payload.nodes || [];
        const edges = payload.edges || [];
        const beacons = payload.beacons || [];
        setGraph({ floors, nodes, edges, beacons });
        setActiveFloorId(floors[0]?.id ?? '');
        setStartNodeId(
          nodes.find((n) => n.locationType === 'ENTRANCE')?.nodeId ?? nodes[0]?.nodeId ?? ''
        );
        setEndNodeId(
          (initialDestinationId && nodes.find((n) => n.nodeId === initialDestinationId)?.nodeId) ||
            nodes[nodes.length - 1]?.nodeId ||
            ''
        );
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [activeHospital.id, activeBranch.id, isDemoMode, initialDestinationId]);

  const visibleNodes = useMemo(
    () => graph.nodes.filter((n) => !(isPatientMode && n.isPublic === false)),
    [graph.nodes, isPatientMode]
  );

  const route = useMemo(() => {
    if (!startNodeId || !endNodeId || graph.nodes.length === 0) return null;
    return computeIndoorRoute(graph, startNodeId, endNodeId, {
      wheelchairOnly,
      algorithm: 'A_STAR',
    });
  }, [graph, startNodeId, endNodeId, wheelchairOnly]);

  // Reset step playback whenever route changes
  useEffect(() => {
    setActiveStepIdx(0);
    setIsPlayingWalk(false);
  }, [startNodeId, endNodeId, wheelchairOnly]);

  // Animated step-by-step position playback along the computed route
  useEffect(() => {
    if (!isPlayingWalk || !route?.reachable || route.nodes.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveStepIdx((prev) => {
        const next = prev + 1;
        if (next >= route.nodes.length) {
          setIsPlayingWalk(false);
          return route.nodes.length - 1;
        }
        const nextNode = route.nodes[next];
        if (nextNode) setActiveFloorId(nextNode.floorId);
        return next;
      });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [isPlayingWalk, route]);

  const activeFloor =
    graph.floors.find((f) => f.id === activeFloorId) ?? graph.floors[0] ?? null;

  const currentFloorNodes = useMemo(
    () => visibleNodes.filter((n) => n.floorId === activeFloor?.id),
    [visibleNodes, activeFloor?.id]
  );

  const currentFloorEdges = useMemo(() => {
    const floorNodeIds = new Set(currentFloorNodes.map((n) => n.nodeId));
    return graph.edges.filter(
      (e) => floorNodeIds.has(e.fromNodeId) && floorNodeIds.has(e.toNodeId)
    );
  }, [graph.edges, currentFloorNodes]);

  const routeSegmentsOnFloor = useMemo(() => {
    if (!route?.reachable || !activeFloor) return [];
    const segs: Array<{ from: IndoorNavNode; to: IndoorNavNode; idx: number }> = [];
    for (let i = 0; i < route.nodes.length - 1; i++) {
      const a = route.nodes[i];
      const b = route.nodes[i + 1];
      if (a.floorId === activeFloor.id && b.floorId === activeFloor.id) {
        segs.push({ from: a, to: b, idx: i });
      }
    }
    return segs;
  }, [route, activeFloor]);

  const currentPositionNode =
    route?.reachable && route.nodes[activeStepIdx] ? route.nodes[activeStepIdx] : null;

  const remainingDistanceMeters = useMemo(() => {
    if (!route?.reachable) return 0;
    const remainingSteps = route.steps.slice(activeStepIdx);
    return Number(
      remainingSteps.reduce((sum, s) => sum + s.distanceMeters, 0).toFixed(1)
    );
  }, [route, activeStepIdx]);

  const filteredDestinations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleNodes.filter((n) => {
      if (!q) return true;
      return (
        n.locationName.toLowerCase().includes(q) ||
        n.locationType.toLowerCase().includes(q) ||
        (n.description || '').toLowerCase().includes(q)
      );
    });
  }, [visibleNodes, searchQuery]);

  // Admin Studio Handlers
  const handleAddFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFloorName.trim()) {
      notifyToast(t("Enter a floor name first."), 'warning');
      return;
    }
    setSaving(true);
    try {
      let filePayload: { base64: string; mimeType: string; fileName: string } | null = null;
      if (pendingFloorPlanFile) {
        filePayload = await readFileAsBase64(pendingFloorPlanFile);
      }

      if (isDemoMode) {
        const newFloor: IndoorFloor = {
          id: `demo-floor-${Date.now()}`,
          hospitalId: activeHospital.id,
          branchId: activeBranch.id,
          floorNumber: newFloorNumber,
          floorName: newFloorName.trim(),
          floorPlanUrl: filePayload?.base64 ?? null,
          mapWidthMeters: newFloorWidth,
          mapHeightMeters: newFloorHeight,
        };
        setGraph((g) => ({ ...g, floors: [...g.floors, newFloor].sort((a, b) => a.floorNumber - b.floorNumber) }));
        setActiveFloorId(newFloor.id);
        notifyToast(`Floor "${newFloor.floorName}" added to Map Studio.`, 'success');
      } else {
        const res = await saveIndoorFloorApi(activeHospital.id, activeBranch.id, {
          floorNumber: newFloorNumber,
          floorName: newFloorName.trim(),
          mapWidthMeters: newFloorWidth,
          mapHeightMeters: newFloorHeight,
          ...(filePayload
            ? {
                floorPlanFileName: filePayload.fileName,
                floorPlanMimeType: filePayload.mimeType,
                floorPlanBase64: filePayload.base64,
              }
            : {}),
        });
        if (!res.ok) {
          notifyToast(res.error || 'Unable to save floor to PostgreSQL.', 'error');
          return;
        }
        const refreshed = await fetchIndoorNavigationGraphApi(activeHospital.id, activeBranch.id);
        if (refreshed.ok && refreshed.data) {
          const payload = refreshed.data as unknown as IndoorNavigationGraph;
          setGraph(payload);
          const created = payload.floors.find((f) => f.floorNumber === newFloorNumber);
          if (created) setActiveFloorId(created.id);
        }
        notifyToast(t("Floor and floor plan saved to PostgreSQL & Supabase Storage."), 'success');
      }
      setNewFloorName('');
      setPendingFloorPlanFile(null);
    } finally {
      setSaving(false);
    }
  };

  const handleMapCanvasClick = (evt: React.MouseEvent<SVGSVGElement>) => {
    if (isPatientMode || studioMode !== 'studio') return;
    const rect = evt.currentTarget.getBoundingClientRect();
    const x = Number((((evt.clientX - rect.left) / rect.width) * 100).toFixed(1));
    const y = Number((((evt.clientY - rect.top) / rect.height) * 100).toFixed(1));
    setClickCoords({ x: Math.min(98, Math.max(2, x)), y: Math.min(98, Math.max(2, y)) });
  };

  const handleAddNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFloor || !clickCoords || !nodeName.trim()) {
      notifyToast(t("Click a point on the floor map and enter a location name."), 'warning');
      return;
    }
    setSaving(true);
    try {
      let photoPayload: { base64: string; mimeType: string; fileName: string } | null = null;
      if (pendingLandmarkFile) {
        photoPayload = await readFileAsBase64(pendingLandmarkFile);
      }

      if (isDemoMode) {
        const created: IndoorNavNode = {
          nodeId: `demo-node-${Date.now()}`,
          hospitalId: activeHospital.id,
          branchId: activeBranch.id,
          floorId: activeFloor.id,
          x: clickCoords.x,
          y: clickCoords.y,
          locationName: nodeName.trim(),
          locationType: nodeType,
          description: nodeDesc.trim(),
          wheelchairAccessible: nodeType === 'STAIRS' ? false : nodeWheelchair,
          isPublic: nodePublic,
          landmarkPhotoUrl: photoPayload?.base64 ?? null,
        };
        setGraph((g) => ({ ...g, nodes: [...g.nodes, created] }));
        notifyToast(`Navigation point "${created.locationName}" added.`, 'success');
      } else {
        const res = await createIndoorNodeApi(activeHospital.id, activeBranch.id, {
          floorId: activeFloor.id,
          locationName: nodeName.trim(),
          locationType: nodeType,
          x: clickCoords.x,
          y: clickCoords.y,
          description: nodeDesc.trim(),
          wheelchairAccessible: nodeType === 'STAIRS' ? false : nodeWheelchair,
          isPublic: nodePublic,
          ...(photoPayload
            ? {
                landmarkFileName: photoPayload.fileName,
                landmarkMimeType: photoPayload.mimeType,
                landmarkBase64: photoPayload.base64,
              }
            : {}),
        });
        if (!res.ok) {
          notifyToast(res.error || 'Failed to save navigation node.', 'error');
          return;
        }
        const refreshed = await fetchIndoorNavigationGraphApi(activeHospital.id, activeBranch.id);
        if (refreshed.ok && refreshed.data) {
          setGraph(refreshed.data as unknown as IndoorNavigationGraph);
        }
        notifyToast(t("Navigation node & landmark saved to PostgreSQL."), 'success');
      }
      setNodeName('');
      setNodeDesc('');
      setClickCoords(null);
      setPendingLandmarkFile(null);
    } finally {
      setSaving(false);
    }
  };

  const handleAddEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edgeFromId || !edgeToId || edgeFromId === edgeToId) {
      notifyToast(t("Select two different nodes to connect."), 'warning');
      return;
    }
    setSaving(true);
    try {
      if (isDemoMode) {
        const newEdge: IndoorNavEdge = {
          id: `demo-edge-${Date.now()}`,
          hospitalId: activeHospital.id,
          branchId: activeBranch.id,
          fromNodeId: edgeFromId,
          toNodeId: edgeToId,
          distanceMeters: edgeDistance,
          wheelchairAccessible: edgeTransition === 'STAIRS' ? false : edgeWheelchair,
          isFloorTransition: edgeTransition === 'ELEVATOR' || edgeTransition === 'STAIRS',
          transitionType: edgeTransition,
          bidirectional: true,
        };
        setGraph((g) => ({ ...g, edges: [...g.edges, newEdge] }));
        notifyToast(t("Navigation path connected."), 'success');
      } else {
        const res = await createIndoorEdgeApi(activeHospital.id, activeBranch.id, {
          fromNodeId: edgeFromId,
          toNodeId: edgeToId,
          distanceMeters: edgeDistance,
          transitionType: edgeTransition,
          wheelchairAccessible: edgeTransition === 'STAIRS' ? false : edgeWheelchair,
          bidirectional: true,
        });
        if (!res.ok) {
          notifyToast(res.error || 'Failed to save navigation connection.', 'error');
          return;
        }
        const refreshed = await fetchIndoorNavigationGraphApi(activeHospital.id, activeBranch.id);
        if (refreshed.ok && refreshed.data) {
          setGraph(refreshed.data as unknown as IndoorNavigationGraph);
        }
        notifyToast(t("Graph path edge persisted to PostgreSQL."), 'success');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNode = async (nodeId: string) => {
    if (isDemoMode) {
      setGraph((g) => ({
        ...g,
        nodes: g.nodes.filter((n) => n.nodeId !== nodeId),
        edges: g.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId),
      }));
      notifyToast(t("Node removed from map."), 'info');
      return;
    }
    const res = await deleteIndoorNodeApi(activeHospital.id, activeBranch.id, nodeId);
    if (res.ok) {
      setGraph((g) => ({
        ...g,
        nodes: g.nodes.filter((n) => n.nodeId !== nodeId),
        edges: g.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId),
      }));
      notifyToast(t("Node deleted from PostgreSQL."), 'success');
    } else {
      notifyToast(res.error || 'Unable to delete node.', 'error');
    }
  };

  const handleRegisterBeacon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFloor || !beaconHwId.trim()) {
      notifyToast(t("Enter a hardware identifier for the beacon anchor."), 'warning');
      return;
    }
    const coords = clickCoords ?? { x: 50, y: 50 };
    if (isDemoMode) {
      setGraph((g) => ({
        ...g,
        beacons: [
          ...(g.beacons || []),
          {
            id: `beacon-${Date.now()}`,
            floorId: activeFloor.id,
            protocol: beaconProtocol,
            hardwareIdentifier: beaconHwId.trim(),
            x: coords.x,
            y: coords.y,
          },
        ],
      }));
      setBeaconHwId('');
      notifyToast(t("Beacon anchor registered for future BLE/Wi-Fi/UWB IPS pairing."), 'success');
      return;
    }
    const res = await registerIndoorBeaconApi(activeHospital.id, activeBranch.id, {
      floorId: activeFloor.id,
      protocol: beaconProtocol,
      hardwareIdentifier: beaconHwId.trim(),
      x: coords.x,
      y: coords.y,
    });
    if (res.ok) {
      setBeaconHwId('');
      notifyToast(t("Positioning beacon anchor saved to PostgreSQL."), 'success');
    } else {
      notifyToast(res.error || 'Unable to register beacon anchor.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
            {t("Waitless Turn Indoor Navigation · Graph Wayfinding Engine")}
          </p>
          <h1 className="text-2xl font-display font-bold text-[#0F172A] tracking-tight mt-0.5">
            {isPatientMode ? 'Hospital Indoor Wayfinding' : 'Indoor Map Studio & Wayfinding'}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {activeHospital.name} ({activeBranch.name}{t(") — Multi-floor shortest-path & wheelchair-accessible routing.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isPatientMode && (
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setStudioMode('studio')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  studioMode === 'studio'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {t("Map Management Studio")}
              </button>
              <button
                type="button"
                onClick={() => setStudioMode('wayfinding')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  studioMode === 'wayfinding'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {t("Patient Wayfinding View")}
              </button>
            </div>
          )}

          <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-[#0F172A] cursor-pointer">
            <input
              type="checkbox"
              checked={wheelchairOnly}
              onChange={(e) => setWheelchairOnly(e.target.checked)}
              className="accent-[#2563EB]"
            />
            <Accessibility className="w-4 h-4 text-[#2563EB]" />
            {t("Wheelchair / Elevator-Only")}
          </label>
        </div>
      </div>

      {/* Honest Positioning Disclosure + Campus Entrances */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="flex items-start gap-3">
          <Building2 className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#0F172A]">{t("Branch Campus & Entrances")}</p>
            <p className="text-slate-600 mt-0.5">{activeBranch.address}</p>
            <p className="text-slate-500 mt-0.5">
              {t("Entrances:")}{' '} {(activeBranch.entrances || ['Main Entrance']).join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Car className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#0F172A]">{t("Parking & Exits")}</p>
            <p className="text-slate-600 mt-0.5">{activeBranch.parkingInfo || 'Patient drop-off at Main Entrance'}</p>
            <p className="text-slate-500 mt-0.5">
              {t("Exits:")}{' '} {(activeBranch.exits || ['Main Exit']).join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Compass className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#0F172A]">{t("Static Floor-Map Routing Notice")}</p>
            <p className="text-slate-600 mt-0.5">
              {t("Uses verified floor-plan graphs (A* / Dijkstra) and interactive step guidance rather than live indoor GPS. Ready for future BLE / Wi-Fi RTT / UWB beacon pairing (")}{graph.beacons?.length ?? 0} {t("anchors registered).")}
            </p>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Route Planner OR Admin Map Management Studio */}
        <div className="xl:col-span-4 space-y-4">
          {studioMode === 'studio' && !isPatientMode ? (
            <>
              {/* 1. Floor Manager + Floor Plan Upload */}
              <form
                onSubmit={handleAddFloor}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <Layers className="w-4 h-4 text-[#2563EB]" />
                  {t("1. Floors & Floor-Plan Upload")}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    value={newFloorNumber}
                    onChange={(e) => setNewFloorNumber(Number(e.target.value))}
                    placeholder={t("Floor #")}
                    className="px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                  <input
                    type="text"
                    value={newFloorName}
                    onChange={(e) => setNewFloorName(e.target.value)}
                    placeholder={t("e.g. Floor 2 Cardiology")}
                    className="col-span-2 px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-slate-600">
                    {t("Width (m)")}
                    <input
                      type="number"
                      min={10}
                      value={newFloorWidth}
                      onChange={(e) => setNewFloorWidth(Number(e.target.value))}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </label>
                  <label className="text-[11px] text-slate-600">
                    {t("Depth (m)")}
                    <input
                      type="number"
                      min={10}
                      value={newFloorHeight}
                      onChange={(e) => setNewFloorHeight(Number(e.target.value))}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </label>
                </div>
                <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-dashed border-slate-300 text-xs text-slate-600 cursor-pointer hover:border-[#2563EB]">
                  <Upload className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span className="truncate">
                    {pendingFloorPlanFile ? pendingFloorPlanFile.name : 'Upload Floor Plan Image (PNG/JPG)'}
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={(e) => setPendingFloorPlanFile(e.target.files?.[0] || null)}
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t("Save Floor & Plan")}
                </button>
              </form>

              {/* 2. Node Placement + Landmark Photo */}
              <form
                onSubmit={handleAddNode}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                    <MapPin className="w-4 h-4 text-[#2563EB]" />
                    {t("2. Add Navigation Node")}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {clickCoords ? `X:${clickCoords.x} Y:${clickCoords.y}` : 'Click map'}
                  </span>
                </div>
                <input
                  type="text"
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                  placeholder={t("Room, Department, Elevator, Pharmacy...")}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={nodeType}
                    onChange={(e) => setNodeType(e.target.value as IndoorLocationType)}
                    className="px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {LOCATION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-xs text-slate-700 px-2">
                    <input
                      type="checkbox"
                      checked={nodeWheelchair}
                      onChange={(e) => setNodeWheelchair(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    {t("Wheelchair OK")}
                  </label>
                </div>
                <input
                  type="text"
                  value={nodeDesc}
                  onChange={(e) => setNodeDesc(e.target.value)}
                  placeholder={t("Optional landmark cue (e.g. Next to Information Desk)")}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-dashed border-slate-300 text-xs text-slate-600 cursor-pointer hover:border-[#2563EB]">
                    <Camera className="w-3.5 h-3.5 text-[#2563EB]" />
                    <span className="truncate">
                      {pendingLandmarkFile ? pendingLandmarkFile.name : 'Landmark Photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      onChange={(e) => setPendingLandmarkFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={nodePublic}
                      onChange={(e) => setNodePublic(e.target.checked)}
                      className="accent-[#2563EB]"
                    />
                    {t("Public")}
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={saving || !clickCoords}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t("Place Node on Active Floor")}
                </button>
              </form>

              {/* 3. Edge Connector */}
              <form
                onSubmit={handleAddEdge}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <Link2 className="w-4 h-4 text-[#2563EB]" />
                  {t("3. Connect Navigation Points")}
                </div>
                <select
                  value={edgeFromId}
                  onChange={(e) => setEdgeFromId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">{t("From Node...")}</option>
                  {graph.nodes.map((n) => (
                    <option key={n.nodeId} value={n.nodeId}>
                      {n.locationName} ({graph.floors.find((f) => f.id === n.floorId)?.floorName})
                    </option>
                  ))}
                </select>
                <select
                  value={edgeToId}
                  onChange={(e) => setEdgeToId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">{t("To Node...")}</option>
                  {graph.nodes.map((n) => (
                    <option key={n.nodeId} value={n.nodeId}>
                      {n.locationName} ({graph.floors.find((f) => f.id === n.floorId)?.floorName})
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    value={edgeDistance}
                    onChange={(e) => setEdgeDistance(Number(e.target.value))}
                    placeholder={t("Distance (m)")}
                    className="px-2.5 py-2 text-xs border border-slate-200 rounded-xl"
                  />
                  <select
                    value={edgeTransition}
                    onChange={(e) => setEdgeTransition(e.target.value as EdgeTransitionType)}
                    className="px-2.5 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="WALKWAY">{t("Walkway")}</option>
                    <option value="ELEVATOR">{t("Elevator (Floor Change)")}</option>
                    <option value="STAIRS">{t("Stairs (No Wheelchair)")}</option>
                    <option value="RAMP">{t("Accessible Ramp")}</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={edgeTransition === 'STAIRS' ? false : edgeWheelchair}
                    disabled={edgeTransition === 'STAIRS'}
                    onChange={(e) => setEdgeWheelchair(e.target.checked)}
                    className="accent-[#2563EB]"
                  />
                  {t("Wheelchair-accessible segment")}
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-[#0F172A] text-xs font-semibold hover:bg-slate-100"
                >
                  {t("Connect Path Segment")}
                </button>
              </form>

              {/* 4. Future Hardware Beacon Registry */}
              <form
                onSubmit={handleRegisterBeacon}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                  <Radio className="w-4 h-4 text-[#2563EB]" />
                  {t("Future IPS Beacon Anchor (BLE / Wi-Fi / UWB)")}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={beaconProtocol}
                    onChange={(e) =>
                      setBeaconProtocol(e.target.value as PositioningBeaconAnchor['protocol'])
                    }
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="BLE_IBEACON">{t("BLE iBeacon")}</option>
                    <option value="BLE_EDDYSTONE">{t("BLE Eddystone")}</option>
                    <option value="WIFI_RTT">{t("Wi-Fi RTT")}</option>
                    <option value="UWB">{t("UWB Anchor")}</option>
                  </select>
                  <input
                    type="text"
                    value={beaconHwId}
                    onChange={(e) => setBeaconHwId(e.target.value)}
                    placeholder={t("MAC / UUID")}
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t("Register Beacon Anchor")}
                </button>
              </form>
            </>
          ) : (
            /* Wayfinding Search & Start/End Picker */
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700">
                  {t("Starting Location")}
                  <select
                    value={startNodeId}
                    onChange={(e) => setStartNodeId(e.target.value)}
                    className="mt-1 w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {visibleNodes.map((n) => (
                      <option key={n.nodeId} value={n.nodeId}>
                        {n.locationName} ({graph.floors.find((f) => f.id === n.floorId)?.floorName})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-semibold text-slate-700">
                  {t("Destination")}
                  <select
                    value={endNodeId}
                    onChange={(e) => {
                      setEndNodeId(e.target.value);
                      const target = visibleNodes.find((n) => n.nodeId === e.target.value);
                      if (target) setActiveFloorId(target.floorId);
                    }}
                    className="mt-1 w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
                  >
                    {visibleNodes.map((n) => (
                      <option key={n.nodeId} value={n.nodeId}>
                        {n.locationName} ({graph.floors.find((f) => f.id === n.floorId)?.floorName})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("Search Cardiology, Pharmacy, Lab, Elevator...")}
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-1">
                {filteredDestinations.map((loc) => {
                  const isDest = loc.nodeId === endNodeId;
                  const fl = graph.floors.find((f) => f.id === loc.floorId);
                  return (
                    <button
                      key={loc.nodeId}
                      type="button"
                      onClick={() => {
                        setEndNodeId(loc.nodeId);
                        setActiveFloorId(loc.floorId);
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-colors ${
                        isDest
                          ? 'border-[#2563EB] bg-[#EFF6FF]'
                          : 'border-slate-200/80 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#0F172A] truncate">
                          {loc.locationName}
                        </p>
                        <span className="text-[10px] font-mono text-[#2563EB] shrink-0">
                          {loc.locationType}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {fl?.floorName || 'Floor'} {loc.wheelchairAccessible ? '· Wheelchair OK' : '· Stairs Only'}
                      </p>
                    </button>
                  );
                })}
                {filteredDestinations.length === 0 && (
                  <p className="text-xs text-slate-500 text-center py-6">
                    {loadingGraph
                      ? 'Loading indoor floor map from PostgreSQL...'
                      : 'No locations configured for this branch yet.'}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Interactive SVG Floor Map + Animated Route + Turn-by-Turn Instructions */}
        <div className="xl:col-span-8 space-y-4">
          {/* Floor Selector Tabs */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {graph.floors.map((fl) => {
                  const active = fl.id === activeFloor?.id;
                  const onRoute = route?.floorsTraversed.includes(fl.floorName);
                  return (
                    <button
                      key={fl.id}
                      type="button"
                      onClick={() => setActiveFloorId(fl.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : onRoute
                            ? 'bg-[#EFF6FF] text-[#2563EB] border border-blue-200'
                            : 'bg-slate-100 text-slate-600 hover:text-[#0F172A]'
                      }`}
                    >
                      {fl.floorName}
                    </button>
                  );
                })}
              </div>

              {route?.reachable && (
                <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-700">
                  <span className="font-semibold text-[#0F172A]">
                    {remainingDistanceMeters} {t("m remaining")}
                  </span>
                  <span className="text-slate-300">|</span>
                  <span>~{formatDuration(route.estimatedDurationSeconds)}</span>
                </div>
              )}
            </div>

            {/* Interactive Map Canvas */}
            <div className="relative rounded-xl border border-slate-200 bg-[#F8FAFC] overflow-hidden">
              <svg
                viewBox="0 0 100 60"
                className="w-full aspect-[5/3] select-none cursor-crosshair"
                onClick={handleMapCanvasClick}
              >
                <defs>
                  <pattern id="mediflow-grid" width="5" height="5" patternUnits="userSpaceOnUse">
                    <path
                      d="M 5 0 L 0 0 0 5"
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="0.2"
                    />
                  </pattern>
                  <marker
                    id="route-arrow"
                    viewBox="0 0 10 10"
                    refX="6"
                    refY="5"
                    markerWidth="4"
                    markerHeight="4"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563EB" />
                  </marker>
                </defs>

                {/* Floor Plan Image OR Architectural Blueprint Grid */}
                {sanitizeDisplayUrl(activeFloor?.floorPlanUrl) ? (
                  <image
                    href={sanitizeDisplayUrl(activeFloor?.floorPlanUrl)}
                    x="0"
                    y="0"
                    width="100"
                    height="60"
                    preserveAspectRatio="xMidYMid slice"
                    opacity="0.88"
                  />
                ) : (
                  <>
                    <rect x="0" y="0" width="100" height="60" fill="url(#mediflow-grid)" />
                    <rect
                      x="4"
                      y="4"
                      width="92"
                      height="52"
                      rx="2"
                      fill="white"
                      fillOpacity="0.65"
                      stroke="#CBD5E1"
                      strokeWidth="0.4"
                    />
                  </>
                )}

                {/* Underlying Graph Edges */}
                {currentFloorEdges.map((edge) => {
                  const a = currentFloorNodes.find((n) => n.nodeId === edge.fromNodeId);
                  const b = currentFloorNodes.find((n) => n.nodeId === edge.toNodeId);
                  if (!a || !b) return null;
                  return (
                    <line
                      key={edge.id}
                      x1={a.x}
                      y1={(a.y / 100) * 60}
                      x2={b.x}
                      y2={(b.y / 100) * 60}
                      stroke={edge.wheelchairAccessible ? '#94A3B8' : '#F59E0B'}
                      strokeWidth="0.5"
                      strokeDasharray="1.2 1.2"
                      opacity="0.7"
                    />
                  );
                })}

                {/* Active Animated Route Path with Direction Arrows */}
                {routeSegmentsOnFloor.map(({ from, to, idx }) => (
                  <line
                    key={`route-seg-${idx}`}
                    x1={from.x}
                    y1={(from.y / 100) * 60}
                    x2={to.x}
                    y2={(to.y / 100) * 60}
                    stroke="#2563EB"
                    strokeWidth="1.25"
                    strokeLinecap="round"
                    strokeDasharray="2.5 1.5"
                    markerMid="url(#route-arrow)"
                    markerEnd="url(#route-arrow)"
                  >
                    <animate
                      attributeName="stroke-dashoffset"
                      from="8"
                      to="0"
                      dur="1s"
                      repeatCount="indefinite"
                    />
                  </line>
                ))}

                {/* Floor Nodes */}
                {currentFloorNodes.map((node) => {
                  const cy = (node.y / 100) * 60;
                  const isStart = node.nodeId === startNodeId;
                  const isEnd = node.nodeId === endNodeId;
                  const isOnRoute = route?.pathNodeIds.includes(node.nodeId);
                  const fill = isStart
                    ? '#16A34A'
                    : isEnd
                      ? '#DC2626'
                      : node.locationType === 'ELEVATOR'
                        ? '#2563EB'
                        : node.locationType === 'STAIRS'
                          ? '#D97706'
                          : isOnRoute
                            ? '#2563EB'
                            : '#0F172A';

                  return (
                    <g
                      key={node.nodeId}
                      className="cursor-pointer"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        if (studioMode === 'wayfinding' || isPatientMode) {
                          setEndNodeId(node.nodeId);
                        }
                      }}
                    >
                      <circle
                        cx={node.x}
                        cy={cy}
                        r={isStart || isEnd ? 2.1 : 1.5}
                        fill={fill}
                        stroke="white"
                        strokeWidth="0.5"
                      />
                      <text
                        x={node.x}
                        y={cy - 2.6}
                        textAnchor="middle"
                        fontSize="2.2"
                        fontWeight="600"
                        fill="#0F172A"
                        paintOrder="stroke"
                        stroke="white"
                        strokeWidth="0.6"
                      >
                        {node.locationName.length > 22
                          ? `${node.locationName.slice(0, 22)}…`
                          : node.locationName}
                      </text>
                    </g>
                  );
                })}

                {/* Moving Position Indicator along Active Route */}
                {currentPositionNode && currentPositionNode.floorId === activeFloor?.id && (
                  <g>
                    <circle
                      cx={currentPositionNode.x}
                      cy={(currentPositionNode.y / 100) * 60}
                      r="3.2"
                      fill="#2563EB"
                      fillOpacity="0.22"
                    >
                      <animate
                        attributeName="r"
                        values="2.4;4.2;2.4"
                        dur="1.4s"
                        repeatCount="indefinite"
                      />
                    </circle>
                    <circle
                      cx={currentPositionNode.x}
                      cy={(currentPositionNode.y / 100) * 60}
                      r="1.4"
                      fill="#2563EB"
                      stroke="white"
                      strokeWidth="0.5"
                    />
                  </g>
                )}

                {/* Pending Node Placement Marker in Admin Studio */}
                {studioMode === 'studio' && !isPatientMode && clickCoords && (
                  <circle
                    cx={clickCoords.x}
                    cy={(clickCoords.y / 100) * 60}
                    r="1.8"
                    fill="#2563EB"
                    stroke="white"
                    strokeWidth="0.5"
                  />
                )}
              </svg>
            </div>

            {/* Playback & Step Guide Controls */}
            {route?.reachable ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsPlayingWalk((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-blue-700"
                  >
                    {isPlayingWalk ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlayingWalk ? 'Pause Walkthrough' : 'Preview Animated Route'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.min(route.nodes.length - 1, activeStepIdx + 1);
                      setActiveStepIdx(next);
                      if (route.nodes[next]) setActiveFloorId(route.nodes[next].floorId);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {t("Next Step")}{' '} <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveStepIdx(0);
                      setIsPlayingWalk(false);
                      if (route.nodes[0]) setActiveFloorId(route.nodes[0].floorId);
                    }}
                    className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                    title={t("Reset route position")}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="text-xs text-slate-500">
                  {t("Total:")}{' '} <span className="font-semibold text-[#0F172A] tabular-nums">{route.totalDistanceMeters} m</span> ·{' '}
                  {route.floorsTraversed.join(' → ')} ·{' '}
                  {route.wheelchairAccessible ? 'Wheelchair Accessible' : 'Includes Stairs'}
                </div>
              </div>
            ) : (
              route && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  {route.reasonIfUnreachable}
                </div>
              )
            )}
          </div>

          {/* First-person walkthrough: real photos of each point, crossfading as the walk plays */}
          {route?.reachable && route.nodes.length > 0 && (() => {
            const cur = route.nodes[Math.min(activeStepIdx, route.nodes.length - 1)];
            const photo = sanitizeDisplayUrl(cur?.landmarkPhotoUrl);
            const pct = route.nodes.length > 1 ? Math.round((activeStepIdx / (route.nodes.length - 1)) * 100) : 100;
            return (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <style>{`@keyframes mf-walk-in{from{opacity:0;transform:scale(1.02)}to{opacity:1;transform:scale(1)}}@keyframes mf-walk-drift{from{transform:scale(1)}to{transform:scale(1.12)}}@media (prefers-reduced-motion:reduce){.mf-walk-img{animation:none!important}}`}</style>
                <div className="relative h-48 sm:h-64 bg-slate-900 overflow-hidden">
                  {photo ? (
                    <div key={`${cur.nodeId}-${activeStepIdx}`} className="absolute inset-0" style={{ animation: 'mf-walk-in 0.6s ease-out' }}>
                      <img
                        src={photo}
                        alt={cur.locationName}
                        className="mf-walk-img w-full h-full object-cover"
                        style={{ animation: 'mf-walk-drift 6s ease-out forwards' }}
                      />
                    </div>
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-slate-300 text-xs gap-2">
                      <Camera className="w-4 h-4" /> {t("No photo uploaded for this point yet")}
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/70 to-transparent text-white">
                    <p className="text-sm font-semibold">{cur.locationName}</p>
                    <p className="text-[11px] opacity-80">
                      {t("Point")}{' '} {Math.min(activeStepIdx + 1, route.nodes.length)} {t("of")}{' '} {route.nodes.length}
                      {cur.description ? ` · ${cur.description}` : ''}
                    </p>
                  </div>
                </div>
                <div className="h-1 bg-slate-100">
                  <div className="h-1 bg-[#2563EB] transition-all duration-500" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })()}

          {/* Turn-by-Turn Instructions + Landmark Photos */}
          {route?.reachable && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
                  <Navigation className="w-4 h-4 text-[#2563EB]" />
                  {t("Turn-by-Turn Indoor Directions (")}{route.steps.length} {t("steps)")}
                </h2>
                <span className="text-xs text-slate-500 flex items-center gap-1">
                  <Footprints className="w-3.5 h-3.5" />
                  {t("Step")}{' '} {Math.min(activeStepIdx + 1, Math.max(1, route.steps.length))} {t("of")}{' '} {Math.max(1, route.steps.length)}
                </span>
              </div>

              <ol className="space-y-2">
                {route.steps.map((step, idx) => {
                  const isCurrent = idx === activeStepIdx;
                  return (
                    <li
                      key={`${step.fromNodeId}-${step.toNodeId}-${idx}`}
                      onClick={() => {
                        setActiveStepIdx(idx);
                        setActiveFloorId(step.floorId);
                      }}
                      className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-start justify-between gap-3 ${
                        isCurrent
                          ? 'border-[#2563EB] bg-[#EFF6FF]'
                          : 'border-slate-200/80 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-mono font-bold shrink-0 ${
                            isCurrent
                              ? 'bg-[#2563EB] text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {step.stepIndex}
                        </span>
                        <div>
                          <p className="text-xs font-semibold text-[#0F172A]">{step.instruction}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {step.floorName} · {step.distanceMeters} m · {step.maneuver.replace('_', ' ')}
                          </p>
                        </div>
                      </div>
                      {sanitizeDisplayUrl(step.landmarkPhotoUrl) && (
                        <img
                          src={sanitizeDisplayUrl(step.landmarkPhotoUrl)}
                          alt={step.landmarkName || 'Landmark'}
                          className="w-14 h-10 object-cover rounded-lg border border-slate-200 shrink-0"
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* Admin Node Inventory List */}
          {studioMode === 'studio' && !isPatientMode && currentFloorNodes.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {t("Nodes on")}{' '} {activeFloor?.floorName} ({currentFloorNodes.length})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {currentFloorNodes.map((node) => (
                  <div
                    key={node.nodeId}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#0F172A] truncate">{node.locationName}</p>
                      <p className="text-[11px] text-slate-500">
                        {node.locationType} · ({node.x}, {node.y})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteNode(node.nodeId)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                      title={t("Delete node")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
