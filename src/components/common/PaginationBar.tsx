import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  itemLabel: string;
  onPageChange: (nextPage: number) => void;
  testIdPrefix?: string;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  page,
  totalPages,
  totalItems,
  startIndex,
  endIndex,
  itemLabel,
  onPageChange,
  testIdPrefix = 'pagination',
}) => {
  if (totalItems === 0 || totalPages <= 1) return null;

  return (
    <div
      data-testid={`${testIdPrefix}-bar`}
      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600 no-print"
    >
      <span data-testid={`${testIdPrefix}-info`} className="tabular-nums">
        Menampilkan{' '}
        <strong className="text-slate-900">
          {startIndex + 1}–{endIndex}
        </strong>{' '}
        dari <strong className="text-slate-900">{totalItems}</strong> {itemLabel}
      </span>

      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid={`${testIdPrefix}-prev`}
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed min-h-[36px]"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sebelumnya</span>
        </button>

        <span
          data-testid={`${testIdPrefix}-page`}
          className="px-2 font-mono font-bold text-slate-800 tabular-nums"
        >
          {page} / {totalPages}
        </span>

        <button
          type="button"
          data-testid={`${testIdPrefix}-next`}
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed min-h-[36px]"
        >
          <span>Selanjutnya</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
