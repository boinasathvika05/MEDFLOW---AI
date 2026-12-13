import React, { useEffect, useRef } from 'react';
import { Viewer } from '@photo-sphere-viewer/core';
import { MarkersPlugin } from '@photo-sphere-viewer/markers-plugin';
import '@photo-sphere-viewer/core/index.css';
import '@photo-sphere-viewer/markers-plugin/index.css';

export interface PanoMarker { id: string; yaw: number; pitch: number; label: string }

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export interface PanoramaHandle {
  /** Current view direction in degrees. */
  getPosition: () => { yaw: number; pitch: number };
}

interface Props {
  /** Signed image URL. When it changes the viewer cross-fades to the new panorama. */
  imageUrl: string | null;
  initialYaw?: number;
  markers: PanoMarker[];
  onMarkerClick?: (id: string) => void;
  /** Fires with the clicked direction (degrees). Used by the admin to place hotspots. */
  onPanoramaClick?: (pos: { yaw: number; pitch: number }) => void;
  onReady?: (h: PanoramaHandle) => void;
  className?: string;
  ariaLabel?: string;
}

/** Photo Sphere Viewer wrapper: drag to look, pinch/scroll to zoom, clickable hotspot arrows. */
export const PanoramaViewer: React.FC<Props> = ({ imageUrl, initialYaw = 0, markers, onMarkerClick, onPanoramaClick, onReady, className, ariaLabel }) => {
  const host = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const markersRef = useRef<MarkersPlugin | null>(null);
  const cbs = useRef({ onMarkerClick, onPanoramaClick });
  cbs.current = { onMarkerClick, onPanoramaClick };
  const latest = useRef({ markers, initialYaw });
  latest.current = { markers, initialYaw };

  const applyMarkers = (list: PanoMarker[]) => {
    const plugin = markersRef.current;
    if (!plugin) return;
    plugin.clearMarkers();
    list.forEach((m) =>
      plugin.addMarker({
        id: m.id,
        position: { yaw: rad(m.yaw), pitch: rad(m.pitch) },
        html: '<span class="wt-hotspot" aria-hidden="true"><span class="wt-hotspot-ring"></span><span class="wt-hotspot-dot">&#10140;</span></span>',
        size: { width: 44, height: 44 },
        anchor: 'center center',
        tooltip: m.label ? { content: escapeHtml(m.label), position: 'top center' } : undefined,
      })
    );
  };

  // Create the viewer once.
  useEffect(() => {
    if (!host.current) return;
    const viewer = new Viewer({
      container: host.current,
      navbar: ['zoom', 'move', 'fullscreen'],
      defaultYaw: rad(latest.current.initialYaw),
      defaultZoomLvl: 30,
      mousewheelCtrlKey: false,
      touchmoveTwoFingers: false,
      loadingTxt: '',
      plugins: [[MarkersPlugin, {}]],
    });
    viewerRef.current = viewer;
    markersRef.current = viewer.getPlugin(MarkersPlugin) as MarkersPlugin;
    markersRef.current.addEventListener('select-marker', (e) => cbs.current.onMarkerClick?.(String(e.marker.id)));
    viewer.addEventListener('click', (e) => cbs.current.onPanoramaClick?.({ yaw: deg(e.data.yaw), pitch: deg(e.data.pitch) }));
    viewer.addEventListener('ready', () => applyMarkers(latest.current.markers), { once: true });
    onReady?.({
      getPosition: () => {
        const p = viewer.getPosition();
        return { yaw: deg(p.yaw), pitch: deg(p.pitch) };
      },
    });
    return () => {
      viewer.destroy();
      viewerRef.current = null;
      markersRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap the panorama when the image changes.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !imageUrl) return;
    let cancelled = false;
    void viewer
      .setPanorama(imageUrl, { position: { yaw: rad(initialYaw), pitch: 0 }, transition: { speed: 1400, effect: 'fade', rotation: false }, showLoader: true })
      .then(() => {
        if (!cancelled) applyMarkers(latest.current.markers);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl]);

  // Markers can change without a new image (hotspot added/removed).
  useEffect(() => {
    applyMarkers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markers]);

  return <div ref={host} role="application" aria-label={ariaLabel ?? '360 degree view'} className={className ?? 'w-full h-[460px] rounded-2xl overflow-hidden bg-slate-900'} />;
};
