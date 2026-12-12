import React from 'react';
import { LANGS, getLang, setLang, Lang } from './index';

/** Compact language picker. Reuses existing select styling; no new visual design. */
export const LanguageSwitcher: React.FC<{ className?: string }> = ({ className }) => (
  <select
    aria-label="Language"
    value={getLang()}
    onChange={(e) => setLang(e.target.value as Lang)}
    className={className ?? 'mf-input'}
    style={{ width: 'auto', minWidth: 104 }}
  >
    {LANGS.map((l) => (
      <option key={l.code} value={l.code}>
        {l.label}
      </option>
    ))}
  </select>
);
