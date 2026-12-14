import React from 'react';
import { t } from '../../i18n';

/** Inline Privacy Policy / Terms links, opened in a new tab so the user never loses their place. */
export const LegalLinks: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`flex items-center justify-center gap-3 text-[11px] text-slate-500 ${className}`}>
    <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="hover:text-[#2563EB] underline-offset-2 hover:underline">
      {t("Privacy Policy")}
    </a>
    <span aria-hidden="true">·</span>
    <a href="/terms.html" target="_blank" rel="noopener noreferrer" className="hover:text-[#2563EB] underline-offset-2 hover:underline">
      {t("Terms of Service")}
    </a>
  </div>
);

/** Small fixed strip for sign-in screens; hidden on the landing page, which has its own footer. */
export const LegalStrip: React.FC = () => (
  <div className="wt-legal-strip fixed bottom-2 left-0 right-0 z-30 flex justify-center pointer-events-none">
    <div className="pointer-events-auto rounded-full bg-white/80 backdrop-blur px-3 py-1 border border-slate-200">
      <LegalLinks />
    </div>
  </div>
);
