import type { ExamSchedule, ExamSession } from '../types';

export type PendingOpType = 'set' | 'merge' | 'delete';

export interface PendingWriteOp {
  type: PendingOpType;
  colName: string;
  id: string;
  data?: unknown;
  updatedAt?: number;
}

export function normalizeParticipantNumber(noPeserta: string): string {
  return noPeserta.trim().replace(/\s+/g, ' ').toUpperCase();
}

export function buildCanonicalSessionId(scheduleId: string, noPeserta: string): string {
  const safeSchedule = scheduleId.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'sch';
  const safeNo = normalizeParticipantNumber(noPeserta).replace(/[^a-zA-Z0-9_-]/g, '') || 'peserta';
  return `ses_${safeSchedule}_${safeNo}`;
}

export function findMatchingStudentSessions(
  sessions: ExamSession[],
  scheduleId: string,
  noPeserta: string
): ExamSession[] {
  const normNo = normalizeParticipantNumber(noPeserta);
  if (!scheduleId || !normNo) return [];
  return sessions.filter(
    (s) => s.scheduleId === scheduleId && normalizeParticipantNumber(s.noPeserta) === normNo
  );
}

const STATUS_PRIORITY: Record<ExamSession['status'], number> = {
  Selesai: 3,
  Dikeluarkan: 2,
  Mengerjakan: 1,
};

function getSessionRecencyScore(s: ExamSession): number {
  return Math.max(
    s.finishedAt ?? 0,
    s.lastHeartbeat ?? 0,
    s.startedAt ?? 0
  );
}

/**
 * Picks the canonical session when multiple documents exist for the same student & schedule.
 * Finished / locked sessions always take precedence over stale 'Mengerjakan' duplicates;
 * ties are broken by answeredCount and most recent timestamp.
 */
export function pickPrimarySession(a: ExamSession, b: ExamSession): ExamSession {
  const prioA = STATUS_PRIORITY[a.status] ?? 0;
  const prioB = STATUS_PRIORITY[b.status] ?? 0;
  if (prioA !== prioB) return prioA > prioB ? a : b;

  if (a.answeredCount !== b.answeredCount) {
    return a.answeredCount > b.answeredCount ? a : b;
  }

  return getSessionRecencyScore(a) >= getSessionRecencyScore(b) ? a : b;
}

/**
 * Collapses duplicate session documents for the same (scheduleId, normalized noPeserta)
 * so Live Monitoring, Score Recap, and Dashboard never show a ghost 'Mengerjakan' row
 * alongside a finished submission.
 */
export function deduplicateSessions(
  sessions: ExamSession[],
  schedules?: ExamSchedule[]
): ExamSession[] {
  const validScheduleIds =
    schedules && schedules.length > 0 ? new Set(schedules.map((sch) => sch.id)) : null;

  const byKey = new Map<string, ExamSession>();
  for (const s of sessions) {
    // Ignore orphaned corrupted partial docs that lack any participant identity or schedule
    if (!s.scheduleId && !s.noPeserta) continue;
    if (validScheduleIds && s.scheduleId && !validScheduleIds.has(s.scheduleId)) continue;

    const normNo = normalizeParticipantNumber(s.noPeserta);
    const key = s.scheduleId && normNo ? `${s.scheduleId}::${normNo}` : s.id;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, s);
    } else {
      byKey.set(key, pickPrimarySession(existing, s));
    }
  }
  return Array.from(byKey.values());
}

const PROGRESS_ONLY_KEYS = new Set<keyof ExamSession>([
  'currentQuestionIndex',
  'answers',
  'answeredCount',
  'questionOrder',
  'optionOrders',
  'totalQuestions',
  'tabViolations',
  'violationLogs',
  'faceViolations',
  'faceVisible',
  'lastFaceWarningAt',
  'proctorWarnings',
  'lastHeartbeat',
  'cameraActive',
  'lastSnapshotUrl',
  'connectionState',
  'extraMinutes',
  'remoteVolumeBoost',
  'remoteVolumeUpdatedAt',
  'remoteVolumeBy',
]);

/**
 * Prevents zombie partial session creation after Reset Login (when existing is missing)
 * and blocks stale heartbeat/camera/snapshot/answer patches from mutating finalized sessions,
 * while permitting post-finish score reconciliation and blocked re-entry attempt logs.
 */
export function canApplySessionPatch(
  existing: ExamSession | undefined,
  partial: Partial<ExamSession>
): boolean {
  if (!existing) {
    // Never recreate a deleted session from a partial patch
    return false;
  }

  const isAlreadyFinalized = existing.status === 'Selesai' || existing.status === 'Dikeluarkan';
  if (!isAlreadyFinalized) {
    return true;
  }

  // Allow explicit post-finish grade reconciliation, essay manual scoring, re-entry logs, or final sync metadata
  const keys = Object.keys(partial).filter((k) => k !== 'id') as Array<keyof ExamSession>;
  if (keys.length === 0) return false;

  const hasGradingOrFinalMeta =
    'skorManual' in partial ||
    'nilaiAkhir' in partial ||
    'skorOtomatis' in partial ||
    'perluKoreksiEsai' in partial ||
    'reentryAttempts' in partial ||
    'lastReentryAttemptAt' in partial ||
    'reentryLogs' in partial ||
    partial.status === 'Selesai' ||
    partial.status === 'Dikeluarkan';

  if (hasGradingOrFinalMeta) {
    return true;
  }

  // Reject pure heartbeat / camera / violation / warning patches after finish
  return !keys.every((k) => PROGRESS_ONLY_KEYS.has(k));
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

/**
 * Coalesces queued Firestore write operations per (colName, id) so:
 * - Newer `set` supersedes older `set`/`merge`/`delete` for the same doc.
 * - `delete` cancels prior queued `set`/`merge` and records a tombstone delete.
 * - `merge` merges into an existing `set`/`merge` and is dropped if the doc was deleted.
 */
export function enqueueCoalescedPendingOp(
  queue: PendingWriteOp[],
  incoming: PendingWriteOp
): PendingWriteOp[] {
  const next = [...queue];
  const idx = next.findIndex(
    (item) => item.colName === incoming.colName && item.id === incoming.id
  );
  const ts = incoming.updatedAt ?? Date.now();

  if (idx === -1) {
    next.push({ ...incoming, updatedAt: ts });
    return next;
  }

  const existing = next[idx];
  if (incoming.type === 'delete') {
    next[idx] = { type: 'delete', colName: incoming.colName, id: incoming.id, updatedAt: ts };
    return next;
  }

  if (incoming.type === 'set') {
    next[idx] = { ...incoming, updatedAt: ts };
    return next;
  }

  // incoming.type === 'merge'
  if (existing.type === 'delete') {
    // Never resurrect a doc that is pending deletion
    return next;
  }

  if (isPlainRecord(existing.data) && isPlainRecord(incoming.data)) {
    next[idx] = {
      type: existing.type,
      colName: incoming.colName,
      id: incoming.id,
      data: { ...existing.data, ...incoming.data },
      updatedAt: ts,
    };
    return next;
  }

  next[idx] = { ...incoming, updatedAt: ts };
  return next;
}

/**
 * Overlays un-flushed local pending operations onto server snapshot docs so local
 * starts/submissions/deletes are never temporarily wiped out by an older onSnapshot frame.
 */
export function applyPendingOpsToCollection<T extends { id: string }>(
  colName: string,
  remoteDocs: T[],
  pendingOps: PendingWriteOp[],
  normalizeDoc: (raw: Record<string, unknown>, id: string) => T
): T[] {
  const relevant = pendingOps.filter((op) => op.colName === colName);
  if (relevant.length === 0) return remoteDocs;

  const byId = new Map<string, T>(remoteDocs.map((item) => [item.id, item]));
  for (const op of relevant) {
    if (op.type === 'delete') {
      byId.delete(op.id);
      continue;
    }
    if (!isPlainRecord(op.data)) continue;

    if (op.type === 'set') {
      byId.set(op.id, normalizeDoc(op.data, op.id));
    } else if (op.type === 'merge') {
      const existing = byId.get(op.id);
      if (existing) {
        byId.set(
          op.id,
          normalizeDoc({ ...(existing as unknown as Record<string, unknown>), ...op.data }, op.id)
        );
      }
    }
  }
  return Array.from(byId.values());
}

/**
 * Determines whether a missing remote session actually means the proctor deleted/reset it,
 * or if it is merely a transient gap while local writes are still pending or unconfirmed.
 */
export function shouldConfirmProctorReset(params: {
  sessionStatus: ExamSession['status'];
  remoteConfirmed: boolean;
  hasLiveRemoteSession: boolean;
  hasPendingSessionWrite: boolean;
  finishedOnce: boolean;
}): boolean {
  if (params.finishedOnce || params.sessionStatus !== 'Mengerjakan') {
    return false;
  }
  if (params.hasLiveRemoteSession) {
    return false;
  }
  if (!params.remoteConfirmed || params.hasPendingSessionWrite) {
    return false;
  }
  return true;
}
