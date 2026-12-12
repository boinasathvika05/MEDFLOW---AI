import React from 'react';
import { Check } from 'lucide-react';
import { motion } from 'motion/react';
import { t } from '../../i18n';

/**
 * Numbered step indicator: the connecting line fills and each completed
 * step morphs into a check. `current` is zero-based.
 */
export const StepProgress: React.FC<{
  steps: string[];
  current: number;
  tone?: 'light' | 'dark';
  className?: string;
}> = ({ steps, current, tone = 'light', className = '' }) => {
  const pct = steps.length > 1 ? (Math.min(current, steps.length - 1) / (steps.length - 1)) * 100 : 0;
  const _tone = tone;
  void _tone;
  return (
    <div className={className} role="group" aria-label={`Step ${current + 1} of ${steps.length}: ${steps[current] ?? ''}`}>
      <div className="relative flex items-start justify-between">
        <div className="absolute left-4 right-4 top-4 h-0.5 -translate-y-1/2 rounded-full bg-sky-200/80" />
        <motion.div
          className="absolute left-4 top-4 h-0.5 -translate-y-1/2 rounded-full mf-bar-fill"
          initial={false}
          animate={{ width: `calc((100% - 2rem) * ${pct / 100})` }}
          transition={{ type: 'spring', stiffness: 160, damping: 22 }}
        />
        {steps.map((label, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <div key={label} className="relative z-10 flex flex-col items-center gap-1.5 min-w-0 flex-1">
              <motion.div
                initial={false}
                animate={{ scale: active ? 1.08 : 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 ${
                  done
                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                    : active
                      ? 'bg-white border-[#2563EB] text-[#2563EB]'
                      : 'bg-white/85 border-sky-200 text-slate-500'
                }`}
                style={active ? { animation: 'mf-pulse-ring 1.6s ease-out infinite' } : undefined}
              >
                {done ? <Check className="w-4 h-4" strokeWidth={3} /> : i + 1}
              </motion.div>
              <span
                className={`text-[10px] font-medium truncate max-w-full ${
                  active ? 'text-[#0F172A] font-semibold' : 'text-slate-600'
                }`}
              >
                {label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** Segment bar variant: "Step 2 of 4" with one segment filled per step. */
export const SegmentBar: React.FC<{ total: number; current: number; label?: string; tone?: 'light' | 'dark' }> = ({
  total,
  current,
  label,
}) => (
  <div>
    <div className="flex items-center justify-between mb-1.5">
      <span className="text-xs font-semibold text-[#0F172A]">
        {t("Step")}{' '} {Math.min(current + 1, total)} {t("of")}{' '} {total}
      </span>
      {label && <span className="text-[11px] text-slate-600">{label}</span>}
    </div>
    <div className="flex gap-1.5">
      {Array.from({ length: total }).map((_, i) => (
        <div key={i} className="h-1.5 flex-1 rounded-full overflow-hidden bg-sky-200/70">
          <motion.div
            className="h-full rounded-full mf-bar-fill"
            initial={false}
            animate={{ width: i <= current ? '100%' : '0%' }}
            transition={{ type: 'spring', stiffness: 140, damping: 20, delay: i <= current ? i * 0.05 : 0 }}
          />
        </div>
      ))}
    </div>
  </div>
);
