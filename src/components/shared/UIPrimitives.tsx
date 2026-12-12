import React, { useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MetalButton } from '../ui/MetalButton';
import { ChevronRight, Search, X } from 'lucide-react';
import { sanitizeDisplayUrl } from '../../utils/sanitization';
import { t } from '../../i18n';

export const DoctorAvatar: React.FC<{
  name: string;
  avatarUrl?: string;
  monogramBg?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}> = ({ name, avatarUrl, monogramBg = '#2563EB', size = 'md' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  const initials = name
    .replace(/^Dr\.\s*/i, '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const sizeClass = {
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-14 h-14 text-base',
    xl: 'w-20 h-20 text-xl',
  }[size];

  const safeAvatarUrl = sanitizeDisplayUrl(avatarUrl);
  if (safeAvatarUrl && !imgFailed) {
    return (
      <img
        src={safeAvatarUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-xl object-cover shrink-0 border border-[#E2E8F0] bg-[#EFF6FF] shadow-xs`}
      />
    );
  }

  return (
    <div
      style={{ backgroundColor: monogramBg }}
      className={`${sizeClass} rounded-xl shrink-0 flex items-center justify-center text-white font-semibold tracking-tight select-none shadow-xs`}
      aria-label={name}
    >
      {initials || 'MD'}
    </div>
  );
};

export const Button: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
    size?: 'sm' | 'md' | 'lg';
  }
> = ({ variant = 'primary', size = 'md', className = '', type = 'button', ...props }) => {
  const variantStyles: Record<string, string> = {
    primary: 'mf-btn-primary text-white border border-transparent',
    secondary: 'bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE]',
    outline: 'mf-btn-fill bg-white text-[#0F172A] border border-[#CBD5E1]',
    ghost: 'bg-transparent hover:bg-[#F1F5F9] text-[#475569] border border-transparent',
    danger: 'bg-gradient-to-br from-[#F43F5E] to-[#DC2626] hover:brightness-110 text-white border border-transparent shadow-[0_8px_24px_-8px_rgba(244,63,94,0.6)]',
    success: 'bg-gradient-to-br from-[#22C55E] to-[#16A34A] hover:brightness-110 text-white border border-transparent shadow-[0_8px_24px_-8px_rgba(22,163,74,0.55)]',
  };
  const sizeStyles: Record<string, string> = {
    sm: 'px-3 py-1.5 text-xs min-h-[34px]',
    md: 'px-4 py-2 text-sm min-h-[40px]',
    lg: 'px-5 py-2.5 text-sm min-h-[44px]',
  };
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 font-medium rounded-xl disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap ${variantStyles[variant]} ${sizeStyles[size]} ${className}`}
      {...props}
    />
  );
};

export const Card: React.FC<{
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}> = ({ children, className = '', padded = true }) => (
  <div
    className={`bg-white border border-[#E2E8F0] rounded-2xl shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-16px_rgba(15,23,42,0.08)] ${
      padded ? 'p-5' : ''
    } ${className}`}
  >
    {children}
  </div>
);

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  helper?: string;
  icon?: React.ReactNode;
  tone?: 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'purple';
}> = ({ label, value, helper, icon, tone = 'blue' }) => {
  const iconTone: Record<string, string> = {
    blue: 'bg-[#EFF6FF] text-[#2563EB]',
    green: 'bg-[#F0FDF4] text-[#16A34A]',
    amber: 'bg-[#FFFBEB] text-[#D97706]',
    red: 'bg-[#FEF2F2] text-[#DC2626]',
    slate: 'bg-[#F1F5F9] text-[#334155]',
    purple: 'bg-[#F5F3FF] text-[#7C3AED]',
  };
  return (
    <div className="mf-lift bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-16px_rgba(15,23,42,0.08)] flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-[#64748B] truncate">{label}</p>
        <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1 tracking-tight">{value}</p>
        {helper && <p className="text-xs text-[#64748B] mt-1 truncate">{helper}</p>}
      </div>
      {icon && (
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${iconTone[tone]}`}>
          {icon}
        </div>
      )}
    </div>
  );
};

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: 'md' | 'lg' | 'xl';
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidth = 'lg', children }) => {
  const widthClass = {
    md: 'max-w-md',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  }[maxWidth];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1020]/55 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            className={`w-full ${widthClass} mf-glass-modal rounded-3xl overflow-hidden my-auto`}
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E2E8F0] bg-sky-50/50">
              <div>
                <h2 id="modal-title" className="text-lg font-semibold text-[#0F172A]">
                  {title}
                </h2>
                {subtitle && <p className="text-sm text-[#64748B] mt-0.5">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("Close modal")}
                className="p-2 rounded-xl text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-6 py-5 max-h-[80vh] overflow-y-auto">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  onCancel,
}) => (
  <Modal open={open} onClose={onCancel} title={title} maxWidth="md">
    <p className="text-sm text-[#475569] leading-relaxed">{description}</p>
    <div className="mt-5 flex items-center justify-end gap-2">
      <Button variant="outline" onClick={onCancel}>
        {cancelLabel}
      </Button>
      {destructive ? (
        <MetalButton label={`Hold to ${confirmLabel.toLowerCase()}`} holdMs={900} onConfirm={onConfirm} icon={<X className="w-3.5 h-3.5" />} />
      ) : (
        <Button variant="primary" onClick={onConfirm}>
          {confirmLabel}
        </Button>
      )}
    </div>
    {destructive && <p className="mt-2 text-right text-[11px] text-[#64748B]">{t("Press and hold to confirm this action.")}</p>}
  </Modal>
);

export const Drawer: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, children }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-xl mf-glass-modal border-y-0 border-r-0 flex flex-col h-full">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">{title}</h2>
            {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close drawer")}
            className="p-2 rounded-xl text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </aside>
    </div>
  );
};

export const Breadcrumbs: React.FC<{
  items: Array<{ label: string; onClick?: () => void }>;
}> = ({ items }) => (
  <nav aria-label={t("Breadcrumb")} className="flex items-center gap-1.5 text-xs text-[#64748B] min-w-0">
    {items.map((item, idx) => {
      const isLast = idx === items.length - 1;
      return (
        <React.Fragment key={`${item.label}-${idx}`}>
          {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />}
          {item.onClick && !isLast ? (
            <button
              type="button"
              onClick={item.onClick}
              className="hover:text-[#2563EB] transition-colors truncate"
            >
              {item.label}
            </button>
          ) : (
            <span className={isLast ? 'font-semibold text-[#0F172A] truncate' : 'truncate'}>
              {item.label}
            </span>
          )}
        </React.Fragment>
      );
    })}
  </nav>
);

export const SearchFilterBar: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  children?: React.ReactNode;
}> = ({ value, onChange, placeholder = 'Search...', children }) => (
  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
    <div className="relative flex-1 min-w-[200px]">
      <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-xl text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
      />
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </div>
);

export const SegmentedTabs: React.FC<{
  options: Array<{ id: string; label: string; count?: number }>;
  activeId: string;
  onChange: (id: string) => void;
}> = ({ options, activeId, onChange }) => {
  const pillId = useId();
  return (
    <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-xl">
      {options.map((opt) => {
        const active = opt.id === activeId;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            aria-pressed={active}
            className={`relative px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
              active ? 'text-[#2563EB]' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {active && (
              <motion.span
                layoutId={`seg-${pillId}`}
                className="absolute inset-0 rounded-lg bg-white shadow-[0_2px_8px_-2px_rgba(37,99,235,0.35)] ring-1 ring-[#2563EB]/10"
                transition={{ type: 'spring', stiffness: 460, damping: 32 }}
              />
            )}
            <span className="relative">
              {opt.label}
              {typeof opt.count === 'number' && (
                <span className={`ml-1.5 tabular-nums ${active ? 'text-[#2563EB]' : 'text-[#94A3B8]'}`}>
                  {opt.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="space-y-3" aria-busy="true" aria-label={t("Loading")}>
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-14 rounded-xl mf-shimmer" />
    ))}
  </div>
);

/**
 * Clean unboxed semantic status text (strict zero-pill discipline — color + explicit text label)
 */
export const StatusLabel: React.FC<{
  status: string;
  className?: string;
}> = ({ status, className = '' }) => {
  const normalized = status.toLowerCase().replace(/_/g, '-');

  let colorClass = 'text-[#475569]';
  if (
    [
      'available',
      'active',
      'approved',
      'verified',
      'completed',
      'confirmed',
      'resumed',
      'report-ready',
      'ready-for-pickup',
      'collected',
      'delivered',
      'paid',
      'succeeded',
      'success',
      'insurance-approved',
      'in-stock',
      'activated',
      'discharged',
    ].includes(normalized)
  ) {
    colorClass = 'text-[#16A34A]';
  } else if (
    [
      'in-consultation',
      'busy',
      'checked-in',
      'called',
      'admitted',
      'in-theatre',
      'sample-collected',
      'processing',
      'verifying',
      'under-review',
      'pending-review',
      'resubmitted',
      'preparing',
      'out-for-delivery',
      'code-generated',
      'assigned',
      'packed',
      'recovery',
      'booked',
      'scheduled',
      'next',
    ].includes(normalized)
  ) {
    colorClass = 'text-[#2563EB]';
  } else if (
    [
      'waiting',
      'approaching',
      'on-break',
      'paused',
      'skipped',
      'delayed',
      'reserved',
      'cleaning',
      'pre-op-prep',
      'requested',
      'pending-patient-approval',
      'pending-verification',
      'additional-documents-required',
      'replacement-requested',
      'partially-approved',
      'awaiting-payment',
      'unpaid',
      'discharge-in-progress',
      'pending',
      'low-stock',
      'submitted',
      'received',
      'draft',
    ].includes(normalized)
  ) {
    colorClass = 'text-[#D97706]';
  } else if (
    [
      'cancelled',
      'rejected',
      'revoked',
      'denied',
      'rate-limited',
      'failed',
      'absent',
      'no-show',
      'inactive',
      'off-duty',
      'expired',
      'occupied',
      'maintenance',
      'postponed',
      'out-of-stock',
      'suspended',
    ].includes(normalized)
  ) {
    colorClass = 'text-[#DC2626]';
  }

  const label = normalized
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  return (
    <span className={`text-xs font-semibold whitespace-nowrap ${colorClass} ${className}`}>
      {label}
    </span>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="py-12 px-6 text-center bg-white border border-[#E2E8F0] rounded-2xl">
    <h3 className="text-base font-semibold text-[#0F172A]">{title}</h3>
    <p className="text-sm text-[#64748B] mt-1 max-w-md mx-auto">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 inline-flex items-center justify-center px-4 py-2.5 text-sm font-medium text-white mf-btn-primary rounded-xl transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);
