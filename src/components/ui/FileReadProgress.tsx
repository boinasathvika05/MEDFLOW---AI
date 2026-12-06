import React from 'react';
import { FileText } from 'lucide-react';
import { ProgressBar } from './ProgressBar';

/** Shows real FileReader progress for the file being read (null = hidden). */
export const FileReadProgress: React.FC<{ pct: number | null; fileName?: string }> = ({ pct, fileName }) => {
  if (pct === null) return null;
  return (
    <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-live="polite">
      <div className="flex items-center gap-2 mb-2 text-xs text-slate-600 min-w-0">
        <FileText className="w-4 h-4 shrink-0 text-[#2563EB]" />
        <span className="truncate">{pct >= 100 ? 'Ready' : 'Reading'} {fileName ?? 'file'}</span>
      </div>
      <ProgressBar value={pct} label={pct >= 100 ? 'Complete' : 'Preparing upload'} />
    </div>
  );
};
