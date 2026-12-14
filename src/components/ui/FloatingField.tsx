import React, { useId, useState } from 'react';
import { Eye, EyeOff, AlertCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> & {
  label: string;
  error?: string | null;
  hint?: string;
  /** Show "n / maxLength" counter (needs maxLength). */
  counter?: boolean;
  tone?: 'light' | 'dark';
};

/**
 * Floating-label text field with live error state (shake + pop message),
 * password reveal toggle and optional character counter.
 * Controlled exactly like a native <input>: pass value/onChange as before.
 */
export const FloatingField: React.FC<Props> = ({
  label,
  error: errorProp,
  hint,
  counter,
  tone = 'light',
  type = 'text',
  className = '',
  id,
  value,
  maxLength,
  onFocus,
  onBlur,
  onChange,
  ...rest
}) => {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const [focused, setFocused] = useState(false);
  const [reveal, setReveal] = useState(false);
  // Native validity feedback (e.g. malformed email) surfaced after the user leaves the field.
  const [nativeError, setNativeError] = useState<string | null>(null);
  const error = errorProp || nativeError;
  const isPassword = type === 'password';
  const hasValue = value !== undefined && value !== null && String(value).length > 0;
  const lifted = focused || hasValue;
  const dark = tone === 'dark';
  const invalid = Boolean(error);

  return (
    <div className={className}>
      <div
        className={`relative rounded-xl border transition-[border-color,box-shadow,background-color] duration-200 ${
          dark ? 'bg-white/5' : 'bg-white'
        } ${
          invalid
            ? 'border-rose-500 shadow-[0_0_0_4px_rgba(244,63,94,0.14)]'
            : focused
              ? 'border-[#2563EB] shadow-[0_0_0_4px_rgba(37,99,235,0.16)]'
              : dark
                ? 'border-white/15'
                : 'border-[#CBD5E1]'
        }`}
        // re-trigger the shake each time a *new* error appears
        key={invalid ? `err-${error}` : 'ok'}
        style={invalid ? { animation: 'mf-shake 0.42s var(--ease-mf-out) 1' } : undefined}
      >
        <label
          htmlFor={fieldId}
          className={`absolute z-[2] left-3.5 pointer-events-none origin-left transition-all duration-200 ease-[var(--ease-mf-out)] ${
            lifted ? 'top-1.5 text-[10px] font-semibold tracking-wide' : 'top-1/2 -translate-y-1/2 text-sm'
          } ${
            invalid
              ? 'text-rose-500'
              : focused
                ? 'text-[#2563EB]'
                : dark
                  ? 'text-slate-400'
                  : 'wt-ff-label text-slate-500'
          }`}
        >
          {label}
        </label>
        <input
          {...rest}
          id={fieldId}
          value={value}
          maxLength={maxLength}
          type={isPassword && reveal ? 'text' : type}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${fieldId}-err` : hint ? `${fieldId}-hint` : undefined}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            const el = e.currentTarget;
            const badEmail = type === 'email' && el.value && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(el.value.trim());
            if (el.value && (badEmail || !el.checkValidity())) {
              setNativeError(type === 'email' ? 'Enter a valid email address' : el.validationMessage || 'Check this value');
            } else {
              setNativeError(null);
            }
            onBlur?.(e);
          }}
          onChange={(e) => {
            if (nativeError && e.currentTarget.checkValidity() && (type !== 'email' || /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e.currentTarget.value.trim()))) setNativeError(null);
            onChange?.(e);
          }}
          // border/ring are drawn by the wrapper, so neutralise the global focus glow here
          style={{ boxShadow: 'none', animation: 'none', borderColor: 'transparent' }}
          className={`wt-ff ${lifted ? '' : 'wt-ff-hide'} w-full bg-transparent rounded-xl px-3.5 pt-5 pb-1.5 text-sm outline-none ${
            isPassword ? 'pr-11' : ''
          } ${dark ? 'text-white placeholder:text-slate-500' : 'text-[#0F172A] placeholder:text-slate-400'} ${
            lifted ? '' : 'placeholder:text-transparent'
          }`}
        />
        {isPassword && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setReveal((r) => !r)}
            aria-label={reveal ? 'Hide password' : 'Show password'}
            className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg ${
              dark ? 'text-slate-400 hover:text-white' : 'text-slate-400 hover:text-[#0F172A]'
            }`}
          >
            {reveal ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
        {!isPassword && invalid && (
          <AlertCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-rose-500" />
        )}
      </div>
      <div className={`${invalid || hint || (counter && maxLength) ? 'mt-1' : ''} px-1 flex items-start justify-between gap-2`}>
        <AnimatePresence mode="wait" initial={false}>
          {invalid ? (
            <motion.p
              key="e"
              id={`${fieldId}-err`}
              role="alert"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ type: 'spring', stiffness: 500, damping: 28 }}
              className="text-[11px] font-medium text-rose-500"
              style={{ animation: 'none' }}
            >
              {error}
            </motion.p>
          ) : hint ? (
            <motion.p key="h" id={`${fieldId}-hint`} className={`text-[11px] ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
              {hint}
            </motion.p>
          ) : (
            <span key="n" />
          )}
        </AnimatePresence>
        {counter && maxLength ? (
          <span
            className={`text-[10px] tabular-nums ${
              String(value ?? '').length >= maxLength ? 'text-rose-500' : dark ? 'text-slate-400' : 'text-slate-400'
            }`}
          >
            {String(value ?? '').length} / {maxLength}
          </span>
        ) : null}
      </div>
    </div>
  );
};
