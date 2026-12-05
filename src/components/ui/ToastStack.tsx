import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMediFlow } from '../../context/MediFlowContext';

/** Matches the 4s auto-dismiss in MediFlowContext.notifyToast (visual timer only). */
const TOAST_MS = 4000;

const TONES = {
  success: { icon: CheckCircle2, ring: 'from-emerald-400 to-teal-400', chip: 'bg-emerald-500/15 text-emerald-300' },
  info: { icon: Info, ring: 'from-[#6D7BFF] to-cyan-400', chip: 'bg-indigo-500/20 text-indigo-200' },
  warning: { icon: AlertTriangle, ring: 'from-amber-400 to-orange-400', chip: 'bg-amber-500/15 text-amber-300' },
  error: { icon: XCircle, ring: 'from-rose-500 to-pink-500', chip: 'bg-rose-500/15 text-rose-300' },
} as const;

export const ToastStack: React.FC = () => {
  const { toasts, dismissToast } = useMediFlow();

  return (
    <div
      className="fixed bottom-24 lg:bottom-5 right-4 z-[60] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] sm:w-full pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const tone = TONES[t.tone] ?? TONES.info;
          const Icon = tone.icon;
          return (
            <motion.div
              key={t.id}
              layout
              role={t.tone === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 24, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-auto relative overflow-hidden rounded-2xl bg-[#11162B]/95 backdrop-blur-xl border border-white/10 shadow-[0_18px_40px_-14px_rgba(11,16,32,0.7)] text-white"
            >
              <div className="flex items-start gap-3 px-4 py-3.5">
                <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${tone.chip}`}>
                  <Icon className="w-4 h-4" />
                </span>
                <p className="flex-1 text-[13px] font-medium leading-snug pt-1.5 text-slate-100">{t.title}</p>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Dismiss notification"
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div
                aria-hidden="true"
                className={`absolute bottom-0 left-0 h-[3px] w-full origin-left bg-gradient-to-r ${tone.ring}`}
                style={{ animation: `mf-toast-timer ${TOAST_MS}ms linear forwards` }}
              />
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
