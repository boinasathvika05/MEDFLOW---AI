import React from 'react';

/**
 * Animated aurora / mesh-gradient backdrop. Purely decorative (aria-hidden).
 * Place inside a `relative overflow-hidden` parent; content sits above via z-10.
 * Motion is disabled by the global prefers-reduced-motion rule.
 */
export const AuroraBackground: React.FC<{ dots?: boolean; className?: string }> = ({
  dots = true,
  className = '',
}) => (
  <div aria-hidden="true" className={`absolute inset-0 overflow-hidden pointer-events-none ${className}`}>
    <div
      className="mf-aurora-blob w-[46rem] h-[46rem] -top-64 -left-40 bg-[#6D5BFF] opacity-45"
      style={{ animation: 'mf-aurora-a 16s ease-in-out infinite' }}
    />
    <div
      className="mf-aurora-blob w-[40rem] h-[40rem] -top-40 right-[-12rem] bg-[#22D3EE] opacity-30"
      style={{ animation: 'mf-aurora-b 19s ease-in-out infinite' }}
    />
    <div
      className="mf-aurora-blob w-[34rem] h-[34rem] top-1/2 left-1/3 bg-[#F472B6] opacity-15"
      style={{ animation: 'mf-aurora-c 23s ease-in-out infinite' }}
    />
    {dots && <div className="absolute inset-0 mf-dot-grid" />}
  </div>
);
