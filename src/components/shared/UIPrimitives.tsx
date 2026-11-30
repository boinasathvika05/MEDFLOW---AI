import React, { useState } from 'react';
import { X } from 'lucide-react';

export const DoctorAvatar: React.FC<{
  name: string;
  avatarUrl?: string;
  monogramBg?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}> = ({ name, avatarUrl, monogramBg = '#0F7655', size = 'md' }) => {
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

  if (avatarUrl && !imgFailed) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-lg object-cover shrink-0 border border-[#DCE5E0] bg-[#ECF3EF]`}
      />
    );
  }

  return (
    <div
      style={{ backgroundColor: monogramBg }}
      className={`${sizeClass} rounded-lg shrink-0 flex items-center justify-center text-white font-semibold tracking-tight select-none`}
      aria-label={name}
    >
      {initials || 'MD'}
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
  if (!open) return null;

  const widthClass = {
    md: 'max-w-md',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  }[maxWidth];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C1914]/45 backdrop-blur-[2px] p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${widthClass} bg-white border border-[#DCE5E0] rounded-xl shadow-xl overflow-hidden my-auto`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E5ECE8]">
          <div>
            <h2 id="modal-title" className="text-lg font-semibold text-[#10211B]">
              {title}
            </h2>
            {subtitle && <p className="text-sm text-[#546860] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-[#546860] hover:text-[#10211B] hover:bg-[#F1F6F3] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

/**
 * Clean unboxed semantic status text (strict zero-pill discipline — color + explicit text label)
 */
export const StatusLabel: React.FC<{
  status: string;
  className?: string;
}> = ({ status, className = '' }) => {
  const normalized = status.toLowerCase().replace(/_/g, '-');

  let colorClass = 'text-[#4C6058]';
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
    colorClass = 'text-[#0F7655]';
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
      'preparing',
      'out-for-delivery',
      'code-generated',
      'assigned',
      'packed',
      'recovery',
      'booked',
      'scheduled',
    ].includes(normalized)
  ) {
    colorClass = 'text-[#0B5D43]';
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
      'partially-approved',
      'awaiting-payment',
      'unpaid',
      'discharge-in-progress',
      'pending',
      'low-stock',
      'submitted',
      'received',
    ].includes(normalized)
  ) {
    colorClass = 'text-[#B45309]';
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
    ].includes(normalized)
  ) {
    colorClass = 'text-[#B91C1C]';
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
  <div className="py-12 px-6 text-center bg-white border border-[#E2EAE6] rounded-xl">
    <h3 className="text-base font-semibold text-[#10211B]">{title}</h3>
    <p className="text-sm text-[#546860] mt-1 max-w-md mx-auto">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-4 inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-[#0F7655] hover:bg-[#0B5D43] rounded-lg transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);
