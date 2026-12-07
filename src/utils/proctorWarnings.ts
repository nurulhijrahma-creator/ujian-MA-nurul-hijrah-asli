import type { ExamSession, ProctorWarning, Role } from '../types';

export const PROCTOR_WARNING_PRESETS: readonly string[] = [
  'Harap tetap fokus pada layar ujian dan jangan membuka aplikasi lain.',
  'Pastikan wajah Anda terlihat jelas di kamera pengawas selama ujian berlangsung.',
  'Dilarang bekerja sama atau melihat perangkat lain saat mengerjakan soal.',
  'Waktu ujian hampir berakhir, segera periksa dan selesaikan jawaban Anda.',
];

export function formatSenderRoleLabel(role: Role): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'operator') return 'Operator';
  return 'Guru Mapel';
}

export function normalizeProctorWarnings(raw: unknown): ProctorWarning[] {
  if (!Array.isArray(raw)) return [];
  const list: ProctorWarning[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const message =
      typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim() : '';
    if (!id || !message) continue;

    const senderName =
      typeof obj.senderName === 'string' && obj.senderName.trim()
        ? obj.senderName.trim()
        : 'Pengawas Ujian';
    const roleRaw = typeof obj.senderRole === 'string' ? obj.senderRole : 'guru';
    const senderRole: Role =
      roleRaw === 'super_admin' || roleRaw === 'operator' ? roleRaw : 'guru';
    const scope: ProctorWarning['scope'] =
      obj.scope === 'broadcast' ? 'broadcast' : 'individual';
    const createdAt =
      typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : Date.now();
    const acknowledgedAt =
      typeof obj.acknowledgedAt === 'number' && Number.isFinite(obj.acknowledgedAt)
        ? obj.acknowledgedAt
        : undefined;

    list.push({
      id,
      message,
      senderName,
      senderRole,
      scope,
      createdAt,
      ...(acknowledgedAt !== undefined ? { acknowledgedAt } : {}),
    });
  }
  return mergeProctorWarnings([], list);
}

export function createProctorWarning(params: {
  message: string;
  senderName: string;
  senderRole: Role;
  scope: 'individual' | 'broadcast';
  now?: number;
  id?: string;
}): ProctorWarning {
  const trimmed = params.message.trim();
  if (!trimmed) {
    throw new Error('Pesan teguran wajib diisi sebelum dikirim.');
  }
  const createdAt = params.now ?? Date.now();
  const id =
    params.id?.trim() ||
    `warn_${createdAt.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  return {
    id,
    message: trimmed,
    senderName: params.senderName.trim() || 'Pengawas Ujian',
    senderRole: params.senderRole,
    scope: params.scope,
    createdAt,
  };
}

/**
 * Menggabungkan daftar teguran lokal & remote berdasarkan id tanpa kehilangan
 * teguran baru maupun status acknowledgement (`acknowledgedAt`).
 */
export function mergeProctorWarnings(
  localWarnings?: ProctorWarning[],
  remoteWarnings?: ProctorWarning[]
): ProctorWarning[] {
  const byId = new Map<string, ProctorWarning>();
  const feed = [...(localWarnings ?? []), ...(remoteWarnings ?? [])];

  for (const w of feed) {
    if (!w || !w.id || !w.message) continue;
    const existing = byId.get(w.id);
    if (!existing) {
      byId.set(w.id, { ...w });
      continue;
    }

    const ackCandidates = [existing.acknowledgedAt, w.acknowledgedAt].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );
    const acknowledgedAt =
      ackCandidates.length > 0 ? Math.min(...ackCandidates) : undefined;

    byId.set(w.id, {
      ...existing,
      ...w,
      ...(acknowledgedAt !== undefined ? { acknowledgedAt } : {}),
    });
  }

  return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
}

export function areProctorWarningsEqual(
  a?: ProctorWarning[],
  b?: ProctorWarning[]
): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i += 1) {
    if (
      listA[i].id !== listB[i].id ||
      listA[i].message !== listB[i].message ||
      listA[i].acknowledgedAt !== listB[i].acknowledgedAt ||
      listA[i].createdAt !== listB[i].createdAt
    ) {
      return false;
    }
  }
  return true;
}

export function appendProctorWarning(
  existing: ProctorWarning[] | undefined,
  warning: ProctorWarning
): ProctorWarning[] {
  return mergeProctorWarnings(existing, [warning]);
}

export function acknowledgeProctorWarnings(
  warnings: ProctorWarning[] | undefined,
  warningIds: string[],
  acknowledgedAt = Date.now()
): ProctorWarning[] {
  const idSet = new Set(warningIds);
  return (warnings ?? []).map((w) => {
    if (!idSet.has(w.id) || w.acknowledgedAt !== undefined) return w;
    return {
      ...w,
      acknowledgedAt,
    };
  });
}

export function getUnreadProctorWarnings(warnings?: ProctorWarning[]): ProctorWarning[] {
  return (warnings ?? []).filter((w) => w.acknowledgedAt === undefined);
}

export function getActiveExamSessions(sessions: ExamSession[]): ExamSession[] {
  return sessions.filter((s) => s.status === 'Mengerjakan');
}

export function summarizeWarningStatus(warnings?: ProctorWarning[]): {
  total: number;
  unreadCount: number;
  readCount: number;
  latest: ProctorWarning | null;
  latestStatusLabel: string;
} {
  const list = warnings ?? [];
  const unreadCount = list.filter((w) => w.acknowledgedAt === undefined).length;
  const readCount = list.length - unreadCount;
  const latest = list.length > 0 ? list[list.length - 1] : null;
  const latestStatusLabel =
    list.length === 0
      ? 'Belum pernah ditegur'
      : unreadCount > 0
        ? `${list.length}x ditegur · Belum dibaca (${unreadCount})`
        : `${list.length}x ditegur · Sudah dibaca`;

  return {
    total: list.length,
    unreadCount,
    readCount,
    latest,
    latestStatusLabel,
  };
}
