import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Link2, Loader2, MapPin, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useMediFlow } from '../../context/MediFlowContext';
import { supabaseClient } from '../../lib/supabase';
import { careApi, type TourAdminData, type TourAssetInput, type TourScene } from '../../services/careApi';
import { validatePanoramaSize } from '../../utils/panorama';
import { PanoramaViewer, type PanoMarker, type PanoramaHandle } from './PanoramaViewer';
import { t } from '../../i18n';

const card = 'rounded-2xl border border-slate-200 bg-white p-5';
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const btn = 'inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const btnGhost = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:opacity-50';
const Err: React.FC<{ msg: string }> = ({ msg }) =>
  msg ? <p className="text-xs text-rose-700 flex items-start gap-1.5"><AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {msg}</p> : null;

const MAX_BYTES = 25 * 1024 * 1024;

function readImageSize(file: File): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve({ w: img.naturalWidth, h: img.naturalHeight }); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read the image.')); };
    img.src = url;
  });
}

/** Admin: upload 360 photos, place them on floors / destinations, link scenes with hotspots, publish. */
export const VirtualTourBuilder: React.FC = () => {
  const { session, activeHospital, activeBranch } = useMediFlow();
  const live = session?.mode === 'firebase-auth';
  const hospitalId = session?.hospitalId ?? activeHospital.id;
  const branchId = activeBranch.id;

  const [data, setData] = useState<TourAdminData | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // upload form
  const [floorId, setFloorId] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  // hotspot form
  const [targetId, setTargetId] = useState('');
  const [label, setLabel] = useState('');
  const [placing, setPlacing] = useState(false);
  const handle = useRef<PanoramaHandle | null>(null);
  const replaceInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!live) return;
    try {
      const d = await careApi.tourAdmin(hospitalId, branchId);
      setData(d);
      setFloorId((f) => f || d.floors[0]?.id || '');
      setSelectedId((s) => (s && d.scenes.some((x) => x.id === s) ? s : null));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [live, hospitalId, branchId]);
  useEffect(() => { void load(); }, [load]);

  const selected: TourScene | null = useMemo(() => data?.scenes.find((s) => s.id === selectedId) ?? null, [data, selectedId]);

  useEffect(() => {
    setImageUrl(null);
    setPlacing(false);
    if (!selectedId) return;
    let cancelled = false;
    careApi.tourAdminSceneImage(hospitalId, branchId, selectedId)
      .then((r) => { if (!cancelled) setImageUrl(r.url); })
      .catch((e) => { if (!cancelled) setError((e as Error).message); });
    return () => { cancelled = true; };
  }, [selectedId, hospitalId, branchId]);

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); if (ok) setNotice(ok); await load(); }
    catch (e) { setError((e as Error).message || 'Something went wrong.'); }
    finally { setBusy(false); }
  };

  async function uploadPanorama(f: File): Promise<TourAssetInput> {
    if (f.type !== 'image/jpeg' && f.type !== 'image/webp') throw new Error('Use a JPEG or WebP panorama.');
    if (f.size > MAX_BYTES) throw new Error('The photo is larger than 25 MB. Export it at a lower quality.');
    const { w, h } = await readImageSize(f);
    const bad = validatePanoramaSize(w, h);
    if (bad) throw new Error(bad);
    if (!supabaseClient) throw new Error('Storage is not configured on this deployment.');
    const target = await careApi.tourUploadTarget(hospitalId, branchId, f.type);
    const { error: upErr } = await supabaseClient.storage.from(target.bucket).uploadToSignedUrl(target.path, target.token, f, { contentType: f.type });
    if (upErr) throw new Error('Upload failed. Please try again.');
    return { storagePath: target.path, contentType: f.type, widthPx: w, heightPx: h, sizeBytes: f.size };
  }

  const addScene = () =>
    run(async () => {
      if (!file || !title.trim() || !floorId) throw new Error('Choose a floor, add a title and pick a 360 photo.');
      const asset = await uploadPanorama(file);
      const r = await careApi.tourCreateScene(hospitalId, branchId, { ...asset, floorId, nodeId: nodeId || null, title: title.trim() });
      setFile(null); setTitle(''); setNodeId('');
      setSelectedId(r.id);
    }, 'Scene added as a draft. Link it to other scenes, then publish.');

  const floorsById = useMemo(() => new Map((data?.floors ?? []).map((f) => [f.id, f])), [data]);
  const nodesForFloor = (fid: string) => (data?.nodes ?? []).filter((n) => n.floor_id === fid);
  const hotspots = useMemo(() => (data?.hotspots ?? []).filter((h) => h.from_scene_id === selectedId), [data, selectedId]);
  const sceneTitle = (id: string) => data?.scenes.find((s) => s.id === id)?.title ?? '';
  const markers: PanoMarker[] = useMemo(() => hotspots.map((h) => ({ id: h.to_scene_id, yaw: h.yaw, pitch: h.pitch, label: h.label || sceneTitle(h.to_scene_id) })), [hotspots, data]);

  if (!live) {
    return <div className={card}><p className="text-sm text-slate-600">{t("The 360° tour builder is available when you are signed in to a live hospital account.")}</p></div>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">{t("360° Virtual Tour")}</h2>
        <p className="text-sm text-slate-600 mt-1">{t("Upload real 360° photos, link them with hotspots, then publish so patients can explore.")}</p>
      </div>
      {error && <Err msg={error} />}
      {notice && <p className="text-xs text-emerald-700">{notice}</p>}

      {data && data.floors.length === 0 && (
        <div className={card}><p className="text-sm text-slate-700">{t("Add at least one floor in Hospital Navigation first. Tour scenes are placed on floors.")}</p></div>
      )}

      {data && data.floors.length > 0 && (
        <div className="grid lg:grid-cols-[360px_1fr] gap-5">
          <div className="space-y-5">
            <div className={`${card} space-y-3`}>
              <h3 className="font-semibold text-[#0F172A] flex items-center gap-2"><Upload className="w-4 h-4" /> {t("Add a scene")}</h3>
              <input className={input} placeholder={t("Scene title, e.g. Main reception")} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
              <select className={input} value={floorId} onChange={(e) => { setFloorId(e.target.value); setNodeId(''); }} aria-label={t("Floor")}>
                {data.floors.map((f) => <option key={f.id} value={f.id}>{f.floor_name}</option>)}
              </select>
              <select className={input} value={nodeId} onChange={(e) => setNodeId(e.target.value)} aria-label={t("Destination")}>
                <option value="">{t("No destination (corridor or general area)")}</option>
                {nodesForFloor(floorId).map((n) => <option key={n.id} value={n.id}>{n.location_name}</option>)}
              </select>
              <input type="file" accept="image/jpeg,image/webp" className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-[11px] text-slate-500">{t("Equirectangular 2:1 JPEG or WebP, up to 25 MB. 6000 × 3000 pixels recommended. Make sure no patient faces or records are visible.")}</p>
              <button className={btn} disabled={busy || !file || !title.trim()} onClick={addScene}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {t("Upload scene")}
              </button>
            </div>

            <div className={`${card} space-y-2`}>
              <h3 className="font-semibold text-[#0F172A]">{t("Scenes")}</h3>
              {data.scenes.length === 0 && <p className="text-sm text-slate-500">{t("No scenes yet.")}</p>}
              {data.scenes.map((s) => (
                <button key={s.id} onClick={() => setSelectedId(s.id)}
                  className={`w-full text-left rounded-xl border px-3 py-2.5 ${s.id === selectedId ? 'border-[#2563EB] bg-sky-50' : 'border-slate-200 bg-white'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#0F172A] truncate">{s.title}</span>
                    <span className={`text-[10px] font-bold rounded-full px-2 py-0.5 ${s.published ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{s.published ? t("Published") : t("Draft")}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{floorsById.get(s.floor_id)?.floor_name}{s.node_id ? ` · ${data.nodes.find((n) => n.id === s.node_id)?.location_name ?? ''}` : ''}</div>
                </button>
              ))}
            </div>
          </div>

          <div className={`${card} space-y-4`}>
            {!selected && <p className="text-sm text-slate-500">{t("Select a scene to preview it, add hotspots and publish.")}</p>}
            {selected && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-[#0F172A]">{selected.title}</h3>
                  <div className="flex flex-wrap gap-2">
                    <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await careApi.tourUpdateScene(hospitalId, branchId, selected.id, { published: !selected.published }); }, selected.published ? 'Scene unpublished.' : 'Scene published.')}>
                      {selected.published ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} {selected.published ? t("Unpublish") : t("Publish")}
                    </button>
                    <button className={btnGhost} disabled={busy} onClick={() => replaceInput.current?.click()}><RefreshCw className="w-3.5 h-3.5" /> {t("Replace photo")}</button>
                    <input ref={replaceInput} type="file" accept="image/jpeg,image/webp" className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]; e.target.value = '';
                        if (f) void run(async () => { const a = await uploadPanorama(f); await careApi.tourReplaceImage(hospitalId, branchId, selected.id, a); setImageUrl(null); setSelectedId(null); setTimeout(() => setSelectedId(selected.id), 0); }, 'Photo replaced. Hotspots were kept.');
                      }} />
                    <button className={btnGhost} disabled={busy} onClick={() => { if (window.confirm(t("Delete this scene and its hotspots?"))) void run(async () => { await careApi.tourDeleteScene(hospitalId, branchId, selected.id); setSelectedId(null); }); }}>
                      <Trash2 className="w-3.5 h-3.5" /> {t("Delete")}
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-2">
                  <select className={input} value={selected.floor_id} aria-label={t("Floor")}
                    onChange={(e) => run(async () => { await careApi.tourUpdateScene(hospitalId, branchId, selected.id, { floorId: e.target.value, nodeId: null }); })}>
                    {data.floors.map((f) => <option key={f.id} value={f.id}>{f.floor_name}</option>)}
                  </select>
                  <select className={`${input} sm:col-span-2`} value={selected.node_id ?? ''} aria-label={t("Destination")}
                    onChange={(e) => run(async () => { await careApi.tourUpdateScene(hospitalId, branchId, selected.id, { nodeId: e.target.value || null }); })}>
                    <option value="">{t("No destination (corridor or general area)")}</option>
                    {nodesForFloor(selected.floor_id).map((n) => <option key={n.id} value={n.id}>{n.location_name}</option>)}
                  </select>
                </div>

                <div className="relative">
                  <PanoramaViewer
                    key={selected.id}
                    imageUrl={imageUrl}
                    initialYaw={selected.initial_yaw}
                    markers={markers}
                    onReady={(h) => { handle.current = h; }}
                    onMarkerClick={(id) => { if (!placing) setSelectedId(id); }}
                    onPanoramaClick={(pos) => {
                      if (!placing || !targetId) return;
                      void run(async () => {
                        await careApi.tourAddHotspot(hospitalId, branchId, { fromSceneId: selected.id, toSceneId: targetId, yaw: pos.yaw, pitch: pos.pitch, label: label.trim() || undefined });
                        setPlacing(false); setLabel('');
                      }, 'Hotspot added.');
                    }}
                  />
                  {placing && <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-[#2563EB] text-white text-xs font-semibold px-3 py-1.5 shadow-lg pointer-events-none">{t("Click the spot where the arrow should appear")}</div>}
                </div>

                <div className="flex flex-wrap gap-2 items-center">
                  <button className={btnGhost} disabled={busy || !handle.current}
                    onClick={() => run(async () => { const p = handle.current!.getPosition(); await careApi.tourUpdateScene(hospitalId, branchId, selected.id, { initialYaw: Math.round(p.yaw * 10) / 10 }); }, 'Start direction saved.')}>
                    <MapPin className="w-3.5 h-3.5" /> {t("Use current view as start")}
                  </button>
                </div>

                <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <h4 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2"><Link2 className="w-4 h-4" /> {t("Hotspots")}</h4>
                  {hotspots.length === 0 && <p className="text-xs text-slate-500">{t("No hotspots on this scene yet.")}</p>}
                  {hotspots.map((h) => (
                    <div key={h.id} className="flex items-center justify-between text-sm">
                      <span className="truncate">{h.label || sceneTitle(h.to_scene_id)} <span className="text-slate-400">→ {sceneTitle(h.to_scene_id)}</span></span>
                      <button className={btnGhost} disabled={busy} onClick={() => run(async () => { await careApi.tourDeleteHotspot(hospitalId, branchId, h.id); })}><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  ))}
                  <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 pt-1">
                    <select className={input} value={targetId} onChange={(e) => setTargetId(e.target.value)} aria-label={t("Link to scene")}>
                      <option value="">{t("Link to scene…")}</option>
                      {data.scenes.filter((s) => s.id !== selected.id).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                    </select>
                    <input className={input} placeholder={t("Arrow label (optional)")} maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
                    <button className={btn} disabled={busy || !targetId} onClick={() => setPlacing((p) => !p)}>{placing ? t("Cancel") : t("Place on photo")}</button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
