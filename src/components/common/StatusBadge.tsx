import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

export type BadgeTone = 'green' | 'yellow' | 'red' | 'blue' | 'gray';

const TONE_CLASSES: Record<BadgeTone, string> = {
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  yellow: 'bg-amber-50 text-amber-800 border-amber-200',
  red: 'bg-rose-50 text-rose-800 border-rose-200',
  blue: 'bg-sky-50 text-sky-800 border-sky-200',
  gray: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const StatusBadge: React.FC<{
  tone: BadgeTone;
  label: string;
  showIcon?: boolean;
  className?: string;
}> = ({ tone, label, showIcon = true, className = '' }) => {
  const Icon =
    tone === 'green'
      ? CheckCircle2
      : tone === 'yellow'
        ? AlertTriangle
        : tone === 'red'
          ? XCircle
          : Info;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]} ${className}`}
    >
      {showIcon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
};
