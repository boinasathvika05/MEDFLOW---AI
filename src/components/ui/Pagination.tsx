import React, { useId } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { t } from '../../i18n';

function pageWindow(page: number, total: number): Array<number | '…'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: Array<number | '…'> = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(total - 1, page + 1);
  if (start > 2) out.push('…');
  for (let i = start; i <= end; i++) out.push(i);
  if (end < total - 1) out.push('…');
  out.push(total);
  return out;
}

/** Pager with a highlight that springs between page numbers (1-based). */
export const Pagination: React.FC<{
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  className?: string;
}> = ({ page, totalPages, onChange, className = '' }) => {
  const id = useId();
  if (totalPages <= 1) return null;
  const go = (p: number) => onChange(Math.min(totalPages, Math.max(1, p)));
  return (
    <nav aria-label={t("Pagination")} className={`inline-flex items-center gap-1 ${className}`}>
      <button
        type="button"
        onClick={() => go(page - 1)}
        disabled={page <= 1}
        aria-label={t("Previous page")}
        className="w-9 h-9 rounded-xl border border-slate-200 bg-white text-slate-600 flex items-center justify-center disabled:opacity-40 hover:border-[#2563EB]"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>
      {pageWindow(page, totalPages).map((p, i) =>
        p === '…' ? (
          <span key={`g${i}`} className="w-6 text-center text-slate-400 text-sm">…</span>
        ) : (
          <button
            key={p}
            type="button"
            onClick={() => go(p)}
            aria-current={p === page ? 'page' : undefined}
            className={`relative w-9 h-9 rounded-xl text-sm font-semibold tabular-nums ${
              p === page ? 'text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {p === page && (
              <motion.span
                layoutId={`pg-${id}`}
                className="absolute inset-0 rounded-xl bg-gradient-to-br from-[#5B6CFF] to-[#2563EB] shadow-[0_6px_16px_-6px_rgba(79,99,255,0.7)]"
                transition={{ type: 'spring', stiffness: 460, damping: 30 }}
              />
            )}
            <span className="relative">{p}</span>
          </button>
        )
      )}
      <button
        type="button"
        onClick={() => go(page + 1)}
        disabled={page >= totalPages}
        aria-label={t("Next page")}
        className="w-9 h-9 rounded-xl border border-slate-200 bg-white text-slate-600 flex items-center justify-center disabled:opacity-40 hover:border-[#2563EB]"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </nav>
  );
};

/**
 * Drop-in pagination for any list. Hooks live inside so it can wrap an existing
 * `items.map(...)`: <Paginated items={rows}>{(page) => page.map(...)}</Paginated>.
 * Renders nothing extra while the list fits on one page, so small lists look unchanged.
 * Clamps the page automatically when items are added/removed or filtered.
 */
export function Paginated<T>({
  items,
  pageSize = 10,
  inTable = false,
  children,
}: {
  items: readonly T[];
  pageSize?: number;
  /** Render the pager as a table row (use when wrapping <tbody> rows). */
  inTable?: boolean;
  children: (pageItems: T[]) => React.ReactNode;
}) {
  const [page, setPage] = React.useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  const pager =
    totalPages > 1 ? (
      <div className="flex items-center justify-between gap-3 px-3 py-3 flex-wrap">
        <p className="text-[11px] text-slate-500 tabular-nums">
          {t("Showing")}{' '} {start + 1}–{Math.min(start + pageSize, items.length)} {t("of")}{' '} {items.length}
        </p>
        <Pagination page={current} totalPages={totalPages} onChange={setPage} />
      </div>
    ) : null;
  return (
    <>
      {children(slice)}
      {pager && (inTable ? (
        <tr>
          <td colSpan={99}>{pager}</td>
        </tr>
      ) : pager)}
    </>
  );
}
