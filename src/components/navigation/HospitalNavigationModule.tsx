import React, { useMemo, useState } from 'react';
import {
  Accessibility,
  Building2,
  Car,
  Compass,
  Footprints,
  Lock,
  MapPin,
  Navigation,
  Search,
} from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { CampusLocation } from '../../types/mediflow';

interface HospitalNavigationModuleProps {
  isPatientMode?: boolean;
  initialDestinationId?: string | null;
}

const FLOORS: Array<CampusLocation['floor']> = ['Ground', 'Floor 1', 'Floor 2', 'Floor 3', 'Floor 4'];

export const HospitalNavigationModule: React.FC<HospitalNavigationModuleProps> = ({
  isPatientMode = false,
  initialDestinationId = null,
}) => {
  const { state, activeHospital, activeBranch, notifyToast } = useMediFlow();

  const visibleLocations = useMemo(
    () =>
      state.campusLocations.filter((loc) => !(isPatientMode && loc.restrictedToStaff)),
    [state.campusLocations, isPatientMode]
  );

  const initialDest =
    visibleLocations.find((l) => l.id === initialDestinationId) ??
    visibleLocations.find((l) => l.id === 'loc-opd-card') ??
    visibleLocations[0];

  const [selectedFloor, setSelectedFloor] = useState<CampusLocation['floor']>(
    initialDest?.floor ?? 'Ground'
  );
  const [selectedLocationId, setSelectedLocationId] = useState<string>(initialDest?.id ?? '');
  const [startLocationId, setStartLocationId] = useState<string>(
    visibleLocations.find((l) => l.floor === 'Ground')?.id ?? visibleLocations[0]?.id ?? ''
  );
  const [accessibleOnly, setAccessibleOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const selectedLocation =
    visibleLocations.find((l) => l.id === selectedLocationId) ?? visibleLocations[0];
  const startLocation =
    visibleLocations.find((l) => l.id === startLocationId) ?? visibleLocations[0];

  const filteredLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleLocations.filter((loc) => {
      if (categoryFilter !== 'ALL' && loc.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        loc.name.toLowerCase().includes(q) ||
        loc.roomCode.toLowerCase().includes(q) ||
        loc.floor.toLowerCase().includes(q) ||
        loc.wing.toLowerCase().includes(q) ||
        loc.category.toLowerCase().includes(q)
      );
    });
  }, [visibleLocations, searchQuery, categoryFilter]);

  const floorLocations = useMemo(
    () => visibleLocations.filter((l) => l.floor === selectedFloor),
    [visibleLocations, selectedFloor]
  );

  const categories = Array.from(new Set(visibleLocations.map((l) => l.category)));

  const handleSelectDestination = (loc: CampusLocation) => {
    setSelectedLocationId(loc.id);
    setSelectedFloor(loc.floor);
  };

  const handleSetStartingLocation = (loc: CampusLocation) => {
    setStartLocationId(loc.id);
    notifyToast(`Starting point updated to ${loc.name} (${loc.roomCode})`, 'info');
  };

  const routeSteps = useMemo(() => {
    if (!selectedLocation || !startLocation) return [];
    if (selectedLocation.id === startLocation.id) {
      return [`You are already at ${selectedLocation.name} (${selectedLocation.roomCode}).`];
    }
    const steps: string[] = [
      `Start at ${startLocation.name} (${startLocation.floor}, ${startLocation.wing}, Room ${startLocation.roomCode}).`,
    ];
    if (startLocation.floor !== selectedLocation.floor) {
      steps.push(
        accessibleOnly
          ? `Proceed via step-free wide corridor to Central Accessible Elevator Bank A.`
          : `Follow green overhead wayfinding signs to Central Elevators / Atrium Escalator.`
      );
      steps.push(`Take Elevator Bank A from ${startLocation.floor} to ${selectedLocation.floor}.`);
    } else {
      steps.push(`Stay on ${selectedLocation.floor} and follow signage toward ${selectedLocation.wing}.`);
    }
    if (selectedLocation.landmarks.length > 0) {
      steps.push(`Pass landmark: ${selectedLocation.landmarks.join(' → ')}.`);
    }
    steps.push(
      `Arrive at ${selectedLocation.name} (${selectedLocation.roomCode}, ${selectedLocation.building}).`
    );
    return steps;
  }, [selectedLocation, startLocation, accessibleOnly]);

  const estimatedWalkMinutes = useMemo(() => {
    if (!selectedLocation || !startLocation) return 1;
    if (selectedLocation.id === startLocation.id) return 0;
    const floorDiff = Math.abs(
      FLOORS.indexOf(selectedLocation.floor) - FLOORS.indexOf(startLocation.floor)
    );
    return Math.max(1, selectedLocation.walkMinutesFromMain + (accessibleOnly ? 1 : 0) + (floorDiff > 0 ? 1 : 0));
  }, [selectedLocation, startLocation, accessibleOnly]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
            MediFlow Navigate · Indoor &amp; Outdoor Wayfinding
          </p>
          <h1 className="text-2xl font-bold text-[#10211B] tracking-tight mt-0.5">
            Hospital Campus &amp; Floor Navigation
          </h1>
          <p className="text-sm text-[#546860] mt-1">
            {activeHospital.name} ({activeBranch.name}) — Interactive floor maps, accessible routes, and step-by-step indoor directions.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-[#DCE5E0] rounded-lg text-xs font-semibold text-[#10211B] cursor-pointer">
          <input
            type="checkbox"
            checked={accessibleOnly}
            onChange={(e) => setAccessibleOnly(e.target.checked)}
            className="accent-[#0F7655]"
          />
          <Accessibility className="w-4 h-4 text-[#0F7655]" />
          Wheelchair / Elevator-Only Route
        </label>
      </div>

      {/* Outdoor Campus Guidance Strip */}
      <div className="bg-white border border-[#DCE5E0] rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="flex items-start gap-3">
          <Building2 className="w-4 h-4 text-[#0F7655] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#10211B]">Campus Address &amp; Entrances</p>
            <p className="text-[#546860] mt-0.5">{activeBranch.address}</p>
            <p className="text-[#546860] mt-0.5">
              Entrances: {activeBranch.entrances.join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Car className="w-4 h-4 text-[#0F7655] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#10211B]">Parking, Drop-off &amp; Exits</p>
            <p className="text-[#546860] mt-0.5">{activeBranch.parkingInfo}</p>
            <p className="text-[#546860] mt-0.5">Exits: {activeBranch.exits.join(' · ')}</p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Compass className="w-4 h-4 text-[#0F7655] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#10211B]">Positioning Mode (Prototype)</p>
            <p className="text-[#546860] mt-0.5">
              Uses interactive campus floor maps &amp; room-to-room routing rather than live indoor GPS/BLE hardware.
              {isPatientMode && ' Restricted clinical zones (OT/ICU) are hidden for patient safety.'}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Searchable Destinations List */}
        <div className="xl:col-span-4 bg-white border border-[#DCE5E0] rounded-xl p-4 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#546860] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search OPD, Pharmacy, MRI, Billing, Cafeteria..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-[#DCE5E0] rounded-lg focus:outline-none focus:border-[#0F7655]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                categoryFilter === 'ALL'
                  ? 'bg-[#0F7655] text-white'
                  : 'bg-[#F6F9F7] text-[#546860] hover:text-[#10211B]'
              }`}
            >
              All ({visibleLocations.length})
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                  categoryFilter === cat
                    ? 'bg-[#0F7655] text-white'
                    : 'bg-[#F6F9F7] text-[#546860] hover:text-[#10211B]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
            {filteredLocations.map((loc) => {
              const active = loc.id === selectedLocation?.id;
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => handleSelectDestination(loc)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    active
                      ? 'border-[#0F7655] bg-[#F0F7F4]'
                      : 'border-[#E5ECE8] hover:border-[#BFD1C7] hover:bg-[#F9FBFA]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[#10211B] flex items-center gap-1.5">
                      {loc.restrictedToStaff && <Lock className="w-3.5 h-3.5 text-[#B91C1C]" />}
                      {loc.name}
                    </p>
                    <span className="text-[11px] font-mono text-[#0F7655] shrink-0">
                      {loc.roomCode}
                    </span>
                  </div>
                  <p className="text-xs text-[#546860] mt-0.5">
                    {loc.floor} · {loc.wing} · ~{loc.walkMinutesFromMain} min walk
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Interactive Floor Map & Step-by-Step Route */}
        <div className="xl:col-span-8 space-y-5">
          {/* Floor Selector + Map */}
          <div className="bg-white border border-[#DCE5E0] rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {FLOORS.map((fl) => (
                  <button
                    key={fl}
                    type="button"
                    onClick={() => setSelectedFloor(fl)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      selectedFloor === fl
                        ? 'bg-[#0F7655] text-white'
                        : 'bg-[#F6F9F7] text-[#546860] hover:text-[#10211B]'
                    }`}
                  >
                    {fl}
                  </button>
                ))}
              </div>
              <div className="text-xs text-[#546860]">
                Starting Point:{' '}
                <strong className="text-[#10211B]">{startLocation?.name}</strong>
              </div>
            </div>

            {/* Interactive SVG Floor Plan */}
            <div className="relative bg-[#F6F9F7] border border-[#DCE5E0] rounded-xl overflow-hidden">
              <svg viewBox="0 0 100 66" className="w-full h-[320px] sm:h-[360px]">
                {/* Building Perimeter */}
                <rect x="4" y="4" width="92" height="58" rx="3" fill="#FFFFFF" stroke="#CBD7D1" strokeWidth="0.6" />
                {/* Main Central Corridor */}
                <rect x="4" y="29" width="92" height="8" fill="#EDF4F0" />
                <rect x="46" y="4" width="8" height="58" fill="#EDF4F0" />
                {/* Elevator Core */}
                <rect x="45.5" y="28.5" width="9" height="9" rx="1.2" fill="#0F7655" />
                <text x="50" y="33.8" textAnchor="middle" fill="#FFFFFF" fontSize="2.3" fontWeight="700">
                  LIFT A
                </text>

                {/* Wing Labels */}
                <text x="8" y="8" fill="#7A8F86" fontSize="2.2" fontWeight="600">NORTH / WEST WING</text>
                <text x="72" y="8" fill="#7A8F86" fontSize="2.2" fontWeight="600">EAST WING</text>
                <text x="8" y="60" fill="#7A8F86" fontSize="2.2" fontWeight="600">SOUTH ATRIUM</text>
                <text x="72" y="60" fill="#7A8F86" fontSize="2.2" fontWeight="600">{selectedFloor.toUpperCase()}</text>

                {/* Draw Route Path if destination is on this floor */}
                {selectedLocation && selectedLocation.floor === selectedFloor && (
                  <polyline
                    points={
                      startLocation && startLocation.floor === selectedFloor
                        ? `${startLocation.x},${Math.min(58, Math.max(8, startLocation.y * 0.62))} 50,33 ${selectedLocation.x},${Math.min(58, Math.max(8, selectedLocation.y * 0.62))}`
                        : `50,33 ${selectedLocation.x},33 ${selectedLocation.x},${Math.min(58, Math.max(8, selectedLocation.y * 0.62))}`
                    }
                    fill="none"
                    stroke="#0F7655"
                    strokeWidth="0.9"
                    strokeDasharray="2 1.2"
                  />
                )}

                {/* Location Pins */}
                {floorLocations.map((loc) => {
                  const py = Math.min(58, Math.max(10, loc.y * 0.62));
                  const isDest = loc.id === selectedLocation?.id;
                  const isStart = loc.id === startLocation?.id;
                  const pinColor = loc.restrictedToStaff
                    ? '#B91C1C'
                    : isDest
                      ? '#0F7655'
                      : isStart
                        ? '#1D4ED8'
                        : '#4C6058';

                  return (
                    <g
                      key={loc.id}
                      onClick={() => handleSelectDestination(loc)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={loc.x}
                        cy={py}
                        r={isDest ? 2.6 : 1.9}
                        fill={pinColor}
                        stroke="#FFFFFF"
                        strokeWidth="0.6"
                      />
                      <text
                        x={loc.x}
                        y={py - 3.2}
                        textAnchor="middle"
                        fill={isDest ? '#0B5D43' : '#10211B'}
                        fontSize={isDest ? '2.6' : '2.1'}
                        fontWeight={isDest ? '700' : '600'}
                      >
                        {loc.name.length > 22 ? `${loc.name.slice(0, 20)}…` : loc.name}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Selected Destination Directions Card */}
          {selectedLocation && (
            <div className="bg-white border border-[#DCE5E0] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5ECE8] pb-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#0F7655]">
                    Active Route Destination
                  </p>
                  <h2 className="text-lg font-bold text-[#10211B] mt-0.5 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-[#0F7655]" />
                    {selectedLocation.name}
                  </h2>
                  <p className="text-xs text-[#546860] mt-1">
                    {selectedLocation.building} · {selectedLocation.floor} · {selectedLocation.wing} · Room{' '}
                    <span className="font-mono font-semibold text-[#10211B]">
                      {selectedLocation.roomCode}
                    </span>
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-xs text-[#546860]">Estimated Walk Time</p>
                  <p className="text-xl font-bold text-[#0F7655] tabular-nums flex items-center justify-end gap-1.5">
                    <Footprints className="w-4 h-4" />
                    ~{estimatedWalkMinutes} min
                  </p>
                  <p className="text-[11px] text-[#546860]">
                    {accessibleOnly ? 'Step-free elevator route' : 'Standard indoor route'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                <div className="md:col-span-8 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#546860]">
                    Step-by-Step Indoor Directions
                  </p>
                  <ol className="space-y-2">
                    {routeSteps.map((step, index) => (
                      <li key={index} className="flex items-start gap-2.5 text-sm text-[#10211B]">
                        <span className="w-5 h-5 rounded-md bg-[#ECF5F1] text-[#0F7655] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                          {index + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="md:col-span-4 bg-[#F6F9F7] border border-[#E5ECE8] rounded-xl p-4 space-y-3">
                  <p className="text-xs font-semibold text-[#10211B] flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5 text-[#0F7655]" />
                    Starting Location
                  </p>
                  <p className="text-xs text-[#546860]">
                    Choose your current floor or nearest lobby landmark to recalculate walking steps:
                  </p>
                  <select
                    value={startLocationId}
                    onChange={(e) => {
                      const loc = visibleLocations.find((l) => l.id === e.target.value);
                      if (loc) handleSetStartingLocation(loc);
                    }}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-[#DCE5E0] rounded-lg"
                  >
                    {visibleLocations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.roomCode} — {l.name} ({l.floor})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleSetStartingLocation(selectedLocation)}
                    className="w-full py-2 px-3 rounded-lg bg-[#0F7655] hover:bg-[#0B5D43] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    Set as Current Location ({selectedLocation.roomCode})
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
