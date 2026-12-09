import type { ExamSession, ReentryAttemptLog } from '../types';

export const MAX_REENTRY_LOGS = 20;

export function normalizeReentryLogs(raw: unknown): ReentryAttemptLog[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const prevRaw = item.previousStatus;
      const previousStatus: ReentryAttemptLog['previousStatus'] =
        prevRaw === 'Selesai' || prevRaw === 'Dikeluarkan' ? prevRaw : 'Mengerjakan';
      const ts = typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
        ? item.timestamp
        : Date.now();
      const reason =
        typeof item.reason === 'string' && item.reason.trim()
          ? item.reason.trim()
          : `Mencoba masuk ulang setelah berstatus ${previousStatus}`;
      return {
        timestamp: ts,
        previousStatus,
        reason,
      };
    })
    .slice(-MAX_REENTRY_LOGS);
}

/**
 * Builds an atomic patch recording a post-exit re-entry attempt when a student
 * who already finished (`Selesai`) or was locked out (`Dikeluarkan`) tries to log in again.
 */
export function buildReentryAttemptPatch(
  existing: Pick<
    ExamSession,
    'status' | 'reentryAttempts' | 'reentryLogs' | 'lastReentryAttemptAt'
  >,
  attemptedAt = Date.now(),
  attemptedName?: string
): Pick<ExamSession, 'reentryAttempts' | 'lastReentryAttemptAt' | 'reentryLogs'> {
  const currentCount =
    typeof existing.reentryAttempts === 'number' && Number.isFinite(existing.reentryAttempts)
      ? Math.max(0, Math.floor(existing.reentryAttempts))
      : 0;
  const nextCount = currentCount + 1;
  const prevLogs = normalizeReentryLogs(existing.reentryLogs);
  const nameNote = attemptedName && attemptedName.trim() ? ` (${attemptedName.trim()})` : '';
  const statusLabel =
    existing.status === 'Dikeluarkan'
      ? 'sudah dikeluarkan / dikunci'
      : existing.status === 'Selesai'
        ? 'sudah selesai / keluar ujian'
        : 'sedang mengerjakan';

  const newEntry: ReentryAttemptLog = {
    timestamp: attemptedAt,
    previousStatus: existing.status,
    reason: `Percobaan masuk ulang ke-${nextCount}${nameNote} — sesi ${statusLabel}`,
  };

  return {
    reentryAttempts: nextCount,
    lastReentryAttemptAt: attemptedAt,
    reentryLogs: [...prevLogs, newEntry].slice(-MAX_REENTRY_LOGS),
  };
}
