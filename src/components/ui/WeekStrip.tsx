import React, { useId, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { t } from '../../i18n';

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
 * Full month calendar date picker (drop-in for the old week strip; same props).
 * Works with ISO `YYYY-MM-DD` strings. `min`/`max` disable days outside the range.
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
  const [monthStart, setMonthStart] = useState(
    () => new Date(selected.getFullYear(), selected.getMonth(), 1)
  );
  const todayIso = toIsoDate(new Date());

  const gridStart = startOfWeek(monthStart);
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });
  const shift = (n: number) => setMonthStart(new Date(monthStart.getFullYear(), monthStart.getMonth() + n, 1));
  const monthLabel = monthStart.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const selLabel = selected.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' });
  const minMonth = min ? min.slice(0, 7) : null;
  const maxMonth = max ? max.slice(0, 7) : null;
  const curMonthKey = toIsoDate(monthStart).slice(0, 7);

  return (
    <div className={`rounded-2xl border border-slate-200 bg-white p-3 w-full ${className}`}>
      <div className="flex items-center justify-between mb-2 px-1">
        <p className="text-sm font-bold text-[#0F172A]">{monthLabel}</p>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => shift(-1)}
            disabled={Boolean(minMonth && curMonthKey <= minMonth)}
            aria-label={t("Previous month")}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => shift(1)}
            disabled={Boolean(maxMonth && curMonthKey >= maxMonth)}
            aria-label={t("Next month")}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 mb-1">
        {DAY_LETTERS.map((l, i) => (
          <span key={i} className="text-center text-[10px] font-semibold text-slate-400">
            {l}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const iso = toIsoDate(d);
          const active = iso === value;
          const inMonth = d.getMonth() === monthStart.getMonth();
          const disabled = Boolean((min && iso < min) || (max && iso > max));
          return (
            <button
              key={iso}
              type="button"
              disabled={disabled}
              onClick={() => {
                onChange(iso);
                if (!inMonth) setMonthStart(new Date(d.getFullYear(), d.getMonth(), 1));
              }}
              aria-pressed={active}
              aria-label={d.toDateString()}
              className={`relative aspect-square flex items-center justify-center rounded-full text-sm font-semibold tabular-nums disabled:opacity-30 disabled:cursor-not-allowed ${
                active
                  ? 'text-white'
                  : inMonth
                    ? 'text-slate-700 hover:bg-slate-100'
                    : 'text-slate-300 hover:bg-slate-50'
              } ${!active && iso === todayIso ? 'ring-2 ring-[#2563EB]/50' : ''}`}
            >
              {active && (
                <motion.span
                  layoutId={`wk-${id}`}
                  className="absolute inset-0 rounded-full bg-gradient-to-b from-[#6D7BFF] to-[#2563EB] shadow-[0_8px_18px_-6px_rgba(79,99,255,0.8)]"
                  transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                />
              )}
              <span className="relative">{d.getDate()}</span>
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
