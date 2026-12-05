import React, { useId, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function startOfWeek(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay());
  return x;
}
export function toIsoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Week-strip date picker. The selected day is a capsule that springs between
 * days; today gets a ring. Works with ISO `YYYY-MM-DD` strings so it is a drop-in
 * for <input type="date">. `min` disables earlier days.
 */
export const WeekStrip: React.FC<{
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  slotsLabel?: (iso: string) => string | undefined;
  className?: string;
}> = ({ value, onChange, min, max, slotsLabel, className = '' }) => {
  const id = useId();
  const selected = useMemo(() => {
    const [y, m, d] = (value || toIsoDate(new Date())).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }, [value]);
  const [weekStart, setWeekStart] = useState(() => startOfWeek(selected));
  const todayIso = toIsoDate(new Date());

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    return d;
  });
  const shift = (n: number) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + n * 7);
    setWeekStart(d);
  };
  const monthLabel = days[3].toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const selLabel = selected.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' });

  return (
    <div className={`rounded-2xl border border-slate-200 bg-white p-3 ${className}`}>
      <div className="flex items-center justify-between mb-2 px-1">
        <p className="text-xs font-bold text-[#0F172A]">{monthLabel}</p>
        <div className="flex gap-1">
          <button type="button" onClick={() => shift(-1)} aria-label="Previous week" className="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => shift(1)} aria-label="Next week" className="p-1 rounded-lg text-slate-500 hover:bg-slate-100">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 rounded-xl bg-slate-50 p-1">
        {days.map((d) => {
          const iso = toIsoDate(d);
          const active = iso === value;
          const disabled = (min && iso < min) || (max && iso > max);
          return (
            <button
              key={iso}
              type="button"
              disabled={Boolean(disabled)}
              onClick={() => onChange(iso)}
              aria-pressed={active}
              aria-label={d.toDateString()}
              className={`relative flex flex-col items-center gap-0.5 py-1.5 rounded-full disabled:opacity-30 ${
                active ? 'text-white' : 'text-slate-600 hover:bg-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`wk-${id}`}
                  className="absolute inset-0 rounded-full bg-gradient-to-b from-[#6D7BFF] to-[#2563EB] shadow-[0_8px_18px_-6px_rgba(79,99,255,0.8)]"
                  transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                />
              )}
              <span className={`relative text-[10px] font-semibold ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                {DAY_LETTERS[d.getDay()]}
              </span>
              <span
                className={`relative text-sm font-bold tabular-nums w-7 h-7 flex items-center justify-center rounded-full ${
                  !active && iso === todayIso ? 'ring-2 ring-[#2563EB]/50' : ''
                }`}
              >
                {d.getDate()}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between mt-2 px-1 text-[11px]">
        <span className="font-semibold text-[#0F172A]">{selLabel}</span>
        {slotsLabel?.(value) && <span className="text-slate-500">{slotsLabel(value)}</span>}
      </div>
    </div>
  );
};
