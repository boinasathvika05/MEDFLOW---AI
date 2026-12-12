import React, { useEffect, useRef, useState } from 'react';

export interface HeroImage {
  id: string;
  url: string;
  caption?: string | null;
}

const MOVES = ['wt-kb-a', 'wt-kb-b', 'wt-kb-c'] as const;
const SLIDE_MS = 6000;

/**
 * Cinematic hospital banner: each photo gets a slow camera move (zoom + pan), photos cross-dissolve,
 * a soft light sweep crosses the frame, the title rises in, and the scene drifts with the pointer
 * for depth. Motion is switched off for visitors who prefer reduced motion.
 * Without photos it falls back to a slow-moving light gradient so the screen still feels alive.
 */
export const CinematicHero: React.FC<{
  images: HeroImage[];
  title: string;
  subtitle?: string;
  height?: string;
  children?: React.ReactNode;
}> = ({ images, title, subtitle, height = 'h-48 sm:h-60', children }) => {
  const [index, setIndex] = useState(0);
  const [ready, setReady] = useState<Set<string>>(new Set());
  const frame = useRef<HTMLDivElement>(null);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const count = images.length;

  // Preload so a photo only dissolves in once it can be shown without a flash.
  useEffect(() => {
    let alive = true;
    images.forEach((img) => {
      const el = new Image();
      el.onload = () => alive && setReady((s) => new Set(s).add(img.id));
      el.src = img.url;
    });
    return () => { alive = false; };
  }, [images]);

  useEffect(() => {
    setIndex(0);
  }, [count]);

  useEffect(() => {
    if (count < 2 || reduced) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % count), SLIDE_MS);
    return () => window.clearInterval(t);
  }, [count, reduced]);

  const onMove = (e: React.PointerEvent) => {
    if (reduced || !frame.current) return;
    const r = frame.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    frame.current.style.setProperty('--px', `${(x * -14).toFixed(1)}px`);
    frame.current.style.setProperty('--py', `${(y * -10).toFixed(1)}px`);
  };

  return (
    <section
      aria-label={title}
      onPointerMove={onMove}
      className={`relative overflow-hidden rounded-2xl bg-[#0B1020] ${height}`}
    >
      <div ref={frame} className="absolute inset-[-3%] transition-transform duration-300 ease-out" style={{ transform: 'translate3d(var(--px,0px), var(--py,0px), 0)' }}>
        {count === 0 ? (
          <div className="absolute inset-0 bg-gradient-to-br from-[#1D4ED8] via-[#0F7655] to-[#0B1020]">
            <div className="wt-drift absolute -left-10 top-0 h-72 w-72 rounded-full bg-[#22D3EE]/30 blur-3xl" />
            <div className="wt-drift absolute right-0 bottom-0 h-72 w-72 rounded-full bg-[#6D5BFF]/30 blur-3xl" style={{ animationDelay: '-6s' }} />
          </div>
        ) : (
          images.map((img, i) => {
            const active = i === index && (ready.has(img.id) || i === 0);
            return (
              <img
                key={`${img.id}-${active ? 'on' : 'off'}`}
                src={img.url}
                alt={img.caption || title}
                loading={i === 0 ? 'eager' : 'lazy'}
                decoding="async"
                className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[1400ms] ease-in-out ${MOVES[i % MOVES.length]} ${active ? 'opacity-100' : 'opacity-0'}`}
                style={{ ['--wt-dur' as string]: `${SLIDE_MS * 1.6}ms` }}
              />
            );
          })
        )}
      </div>

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B1020]/85 via-[#0B1020]/25 to-transparent" />
      {!reduced && <div key={index} className="wt-sweep pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent" />}

      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4 sm:p-5">
        <div key={`t-${index}`} className="wt-rise min-w-0">
          <h2 className="truncate font-display text-lg font-bold text-white sm:text-2xl">{title}</h2>
          {(images[index]?.caption || subtitle) && (
            <p className="mt-0.5 truncate text-xs text-white/80 sm:text-sm">{images[index]?.caption || subtitle}</p>
          )}
        </div>
        {children}
      </div>

      {count > 1 && (
        <div className="absolute left-4 right-4 top-3 flex gap-1.5" aria-hidden="true">
          {images.map((img, i) => (
            <div key={img.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/25">
              {i < index && <div className="h-full w-full bg-white/90" />}
              {i === index && <div key={`p-${index}`} className="wt-progress h-full w-full bg-white/90" style={{ ['--wt-slide' as string]: `${SLIDE_MS}ms` }} />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

/** Wraps a screen so it eases in whenever the key changes (tab or step change). */
export const ViewTransition: React.FC<{ viewKey: string; children: React.ReactNode }> = ({ viewKey, children }) => (
  <div key={viewKey} className="wt-view-in">{children}</div>
);
