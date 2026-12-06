import React, { useEffect, useRef, useState } from 'react';
import { Check, Play } from 'lucide-react';

/**
 * Brushed-steel button. With `holdMs` set it becomes hold-to-confirm: a gold
 * line fills the groove while pressed, then fires onConfirm and shows a check.
 * Keyboard: hold Space/Enter. Without holdMs it behaves as a normal button.
 */
export const MetalButton: React.FC<{
  label: string;
  onConfirm: () => void;
  holdMs?: number;
  disabled?: boolean;
  icon?: React.ReactNode;
  className?: string;
}> = ({ label, onConfirm, holdMs = 0, disabled, icon, className = '' }) => {
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);
  const raf = useRef<number | null>(null);
  const start = useRef(0);

  const stop = () => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    if (!done) setProgress(0);
  };
  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);

  const begin = () => {
    if (disabled || done) return;
    if (!holdMs) {
      onConfirm();
      return;
    }
    start.current = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start.current) / holdMs);
      setProgress(p);
      if (p >= 1) {
        raf.current = null;
        setDone(true);
        onConfirm();
        window.setTimeout(() => { setDone(false); setProgress(0); }, 1200);
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={begin}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); begin(); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop(); }}
      className={`relative inline-flex items-center gap-3 pl-2 pr-6 py-2 rounded-full select-none touch-none disabled:opacity-50 text-[#1F2937] font-semibold text-xs tracking-[0.2em] uppercase shadow-[0_10px_24px_-10px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.9)] ${className}`}
      style={{
        backgroundImage:
          'repeating-linear-gradient(90deg, rgba(255,255,255,0.35) 0 1px, rgba(0,0,0,0.04) 1px 2px), linear-gradient(180deg,#F4F5F7,#C9CDD3 55%,#E6E8EC)',
      }}
    >
      <span className="w-8 h-8 rounded-full flex items-center justify-center bg-gradient-to-b from-[#6B7280] to-[#1F2937] text-white shadow-inner">
        {done ? <Check className="w-4 h-4 text-amber-300" strokeWidth={3} /> : icon ?? <Play className="w-3.5 h-3.5 fill-current" />}
      </span>
      <span className="flex-1 text-center">{done ? 'Done' : label}</span>
      {holdMs > 0 && (
        <span aria-hidden="true" className="absolute left-4 right-4 bottom-1 h-[3px] rounded-full bg-black/15 overflow-hidden">
          <span className="block h-full bg-gradient-to-r from-amber-300 to-amber-500" style={{ width: `${progress * 100}%` }} />
        </span>
      )}
    </button>
  );
};
