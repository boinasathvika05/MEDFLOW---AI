import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMediFlow } from '../../context/MediFlowContext';
import { t } from '../../i18n';

/** Matches the 4s auto-dismiss in MediFlowContext.notifyToast (visual timer only). */
const TOAST_MS = 4000;

const TONES = {
  success: { icon: CheckCircle2, ring: 'from-emerald-500 to-teal-500', chip: 'bg-emerald-100 text-emerald-700' },
  info: { icon: Info, ring: 'from-[#3B9EFF] to-[#1D6FE0]', chip: 'bg-sky-100 text-[#1D6FE0]' },
  warning: { icon: AlertTriangle, ring: 'from-amber-500 to-orange-500', chip: 'bg-amber-100 text-amber-800' },
  error: { icon: XCircle, ring: 'from-rose-500 to-red-600', chip: 'bg-rose-100 text-rose-700' },
} as const;

export const ToastStack: React.FC = () => {
  const { toasts, dismissToast } = useMediFlow();

  return (
    <div
      className="fixed bottom-24 lg:bottom-5 right-4 z-[60] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] sm:w-full pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const tone = TONES[toast.tone] ?? TONES.info;
          const Icon = tone.icon;
          return (
            <motion.div
              key={toast.id}
              layout
              role={toast.tone === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 24, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="pointer-events-auto relative overflow-hidden rounded-2xl mf-glass-toast"
            >
              <div className="flex items-start gap-3 px-4 py-3.5">
                <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${tone.chip}`}>
                  <Icon className="w-4 h-4" />
                </span>
                <p className="flex-1 text-[13px] font-medium leading-snug pt-1.5 text-[#0F172A]">{t(toast.title)}</p>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label={t("Dismiss notification")}
                  className="p-1 rounded-lg text-slate-500 hover:text-[#0F172A] hover:bg-sky-100/70 shrink-0"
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
