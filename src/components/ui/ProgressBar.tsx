import React from 'react';
import { motion } from 'motion/react';

/** Spring-filled progress bar with animated candy stripes while < 100%. */
export const ProgressBar: React.FC<{
  value: number; // 0..100
  label?: string;
  tone?: 'light' | 'dark';
  className?: string;
}> = ({ value, label, tone = 'light', className = '' }) => {
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={className}>
      {label !== undefined && (
        <div className="flex items-center justify-between mb-1.5 text-xs">
          <span className={tone === 'dark' ? 'text-slate-300' : 'text-slate-600'}>{label}</span>
          <span className={`font-bold tabular-nums ${tone === 'dark' ? 'text-white' : 'text-[#0F172A]'}`}>{Math.round(v)}%</span>
        </div>
      )}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v)}
        className={`h-2 rounded-full overflow-hidden ${tone === 'dark' ? 'bg-white/10' : 'bg-slate-200/80'}`}
      >
        <motion.div
          className="h-full rounded-full mf-bar-fill relative overflow-hidden"
          initial={false}
          animate={{ width: `${v}%` }}
          transition={{ type: 'spring', stiffness: 120, damping: 16 }}
        >
          {v < 100 && <div className="absolute inset-0 mf-bar-stripes" />}
        </motion.div>
      </div>
    </div>
  );
};
