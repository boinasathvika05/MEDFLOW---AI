import React from 'react';

/** Waitless Turn mark: a ring with a turn arrow and a tick (your turn arrives, no waiting). */
export function WaitlessMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20.5 3.5v4.2h-4.2" />
      <path d="M8.6 12.3l2.5 2.5 4.4-5" />
    </svg>
  );
}
