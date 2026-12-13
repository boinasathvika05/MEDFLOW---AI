import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2, MapPin, Navigation, Search } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { careApi, type TourViewerData } from '../../services/careApi';
import { PanoramaViewer, type PanoMarker } from './PanoramaViewer';
import { t } from '../../i18n';

const card = 'rounded-2xl border border-slate-200 bg-white p-5';

/** Patient: explore the hospital in 360°, jump between linked scenes, hand off to indoor navigation. */
export const VirtualTourViewer: React.FC<{ onNavigate: (nodeId: string) => void }> = ({ onNavigate }) => {
  const { session, activeHospital, activeBranch } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const hospitalId = session?.hospitalId ?? activeHospital.id;
  const branchId = activeBranch.id;

  const [data, setData] = useState<TourViewerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [floorId, setFloorId] = useState('');
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!live) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const d = await careApi.tour(hospitalId, branchId);
      setData(d);
      const first = d.scenes[0];
      if (first) { setFloorId(first.floor_id); setSceneId(first.id); }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [live, hospitalId, branchId]);
  useEffect(() => { void load(); }, [load]);

  const scene = useMemo(() => data?.scenes.find((s) => s.id === sceneId) ?? null, [data, sceneId]);

  useEffect(() => {
    if (!sceneId) { setImageUrl(null); return; }
    let cancelled = false;
    setImageLoading(true);
    careApi.tourSceneImage(hospitalId, branchId, sceneId)
      .then((r) => { if (!cancelled) setImageUrl(r.url); })
      .catch((e) => { if (!cancelled) setError((e as Error).message); })
      .finally(() => { if (!cancelled) setImageLoading(false); });
    return () => { cancelled = true; };
  }, [sceneId, hospitalId, branchId]);

  const destName = useMemo(() => new Map((data?.destinations ?? []).map((d) => [d.id, d.location_name])), [data]);
  const titleOf = useCallback((id: string) => data?.scenes.find((s) => s.id === id)?.title ?? '', [data]);

  const markers: PanoMarker[] = useMemo(
    () => (data?.hotspots ?? []).filter((h) => h.from_scene_id === sceneId)
      .map((h) => ({ id: h.to_scene_id, yaw: h.yaw, pitch: h.pitch, label: h.label || titleOf(h.to_scene_id) })),
    [data, sceneId, titleOf],
  );

  const goTo = (id: string) => {
    const s = data?.scenes.find((x) => x.id === id);
    if (!s) return;
    setFloorId(s.floor_id);
    setSceneId(id);
  };

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!q || !data) return [];
    return data.scenes.filter((s) => `${s.title} ${s.node_id ? destName.get(s.node_id) ?? '' : ''}`.toLowerCase().includes(q)).slice(0, 8);
  }, [q, data, destName]);

  if (!live) {
    return <div className={card}><p className="text-sm text-slate-600">{t("The 360° tour is available when you are signed in to a live hospital account.")}</p></div>;
  }
  if (loading) {
    return <div className={`${card} flex items-center gap-2 text-sm text-slate-600`}><Loader2 className="w-4 h-4 animate-spin" /> {t("Loading the tour…")}</div>;
  }
  if (error && !data) {
    return <div className={card}><p className="text-sm text-rose-700 flex items-start gap-1.5"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> {error}</p></div>;
  }
  if (!data || data.scenes.length === 0) {
    return (
      <div className={card}>
        <h2 className="text-xl font-bold text-[#0F172A]">{t("360° Virtual Tour")}</h2>
        <p className="text-sm text-slate-600 mt-2">{t("This hospital has not published its 360° tour yet. Please check back soon.")}</p>
      </div>
    );
  }

  const floorScenes = data.scenes.filter((s) => s.floor_id === floorId);
  const nodeLabel = scene?.node_id ? destName.get(scene.node_id) : null;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">{t("360° Virtual Tour")}</h2>
        <p className="text-sm text-slate-600 mt-1">{t("Drag to look around. Tap the arrows to walk to the next area.")}</p>
      </div>
      {error && <p className="text-xs text-rose-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {error}</p>}

      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Search a department or place")}
          aria-label={t("Search a department or place")}
          className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm"
        />
        {results.length > 0 && (
          <ul className="absolute z-20 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg overflow-hidden">
            {results.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => { goTo(s.id); setQuery(''); }} className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50 flex items-center gap-2">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" /> {s.title}
                </button>
              </li>
            ))}
          </ul>
        )}
        {q && results.length === 0 && <p className="text-xs text-slate-500 mt-1">{t("No matching place in the tour.")}</p>}
      </div>

      {data.floors.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist">
          {data.floors.filter((f) => data.scenes.some((s) => s.floor_id === f.id)).map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={f.id === floorId}
              onClick={() => { setFloorId(f.id); const first = data.scenes.find((s) => s.floor_id === f.id); if (first) setSceneId(first.id); }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold border ${f.id === floorId ? 'bg-[#2563EB] text-white border-[#2563EB]' : 'bg-white text-slate-700 border-slate-200'}`}
            >
              {f.floor_name}
            </button>
          ))}
        </div>
      )}

      <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-900">
        <PanoramaViewer
          key={sceneId ?? 'none'}
          imageUrl={imageUrl}
          initialYaw={scene?.initial_yaw ?? 0}
          markers={markers}
          onMarkerClick={goTo}
          className="w-full h-[56vh] min-h-[320px]"
          ariaLabel={scene?.title ?? t("360° Virtual Tour")}
        />
        {imageLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-900/40 text-white text-sm gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> {t("Loading the tour…")}
          </div>
        )}
      </div>

      {scene && (
        <div className={`${card} flex flex-wrap items-start justify-between gap-3`}>
          <div className="min-w-0">
            <p className="font-semibold text-[#0F172A]">{scene.title}</p>
            {scene.description && <p className="text-sm text-slate-600 mt-1">{scene.description}</p>}
            {nodeLabel && <p className="text-xs text-slate-500 mt-1">{nodeLabel}</p>}
          </div>
          {scene.node_id && (
            <button type="button" onClick={() => onNavigate(scene.node_id as string)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white">
              <Navigation className="w-4 h-4" /> {t("Navigate here")}
            </button>
          )}
        </div>
      )}

      {floorScenes.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {floorScenes.map((s) => (
            <button key={s.id} onClick={() => setSceneId(s.id)} className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold border ${s.id === sceneId ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200'}`}>
              {s.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
