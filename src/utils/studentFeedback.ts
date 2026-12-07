import type {
  ExamSchedule,
  ExamSession,
  FeedbackCategory,
  FeedbackRecipient,
  Role,
  StudentFeedback,
} from '../types';

export const FEEDBACK_CATEGORIES: readonly FeedbackCategory[] = [
  'Soal & Materi',
  'Aplikasi & Teknis',
  'Waktu & Pengawasan',
  'Saran Umum',
];

export const FEEDBACK_RECIPIENTS: readonly {
  value: FeedbackRecipient;
  label: string;
}[] = [
  { value: 'guru_dan_admin', label: 'Guru Mapel & Admin' },
  { value: 'guru', label: 'Khusus Guru Mapel' },
  { value: 'admin', label: 'Khusus Admin / Operator' },
];

export function formatRecipientLabel(tujuan: FeedbackRecipient): string {
  if (tujuan === 'guru') return 'Khusus Guru Mapel';
  if (tujuan === 'admin') return 'Khusus Admin';
  return 'Guru & Admin';
}

export function normalizeStudentFeedback(
  raw: Record<string, unknown>,
  docId: string
): StudentFeedback {
  const ratingNum =
    typeof raw.rating === 'number' ? raw.rating : Number(raw.rating ?? 5);
  const clampedRating = Math.min(
    5,
    Math.max(1, Number.isFinite(ratingNum) ? Math.round(ratingNum) : 5)
  ) as 1 | 2 | 3 | 4 | 5;

  const katRaw = typeof raw.kategori === 'string' ? raw.kategori.trim() : '';
  const kategori: FeedbackCategory = FEEDBACK_CATEGORIES.includes(
    katRaw as FeedbackCategory
  )
    ? (katRaw as FeedbackCategory)
    : 'Saran Umum';

  const tujuanRaw = typeof raw.tujuan === 'string' ? raw.tujuan.trim() : '';
  const tujuan: FeedbackRecipient =
    tujuanRaw === 'guru' || tujuanRaw === 'admin' ? tujuanRaw : 'guru_dan_admin';

  const now = Date.now();
  const createdAt =
    typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
      ? raw.createdAt
      : now;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : createdAt;

  const roleRaw = typeof raw.dibalasRole === 'string' ? raw.dibalasRole : undefined;
  const dibalasRole: Role | undefined =
    roleRaw === 'super_admin' || roleRaw === 'operator' || roleRaw === 'guru'
      ? roleRaw
      : undefined;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : docId,
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
    scheduleId: typeof raw.scheduleId === 'string' ? raw.scheduleId : '',
    scheduleJudul:
      typeof raw.scheduleJudul === 'string' && raw.scheduleJudul.trim()
        ? raw.scheduleJudul.trim()
        : 'Ujian CBT',
    ...(typeof raw.mapelId === 'string' && raw.mapelId.trim()
      ? { mapelId: raw.mapelId.trim() }
      : {}),
    mapelNama:
      typeof raw.mapelNama === 'string' && raw.mapelNama.trim()
        ? raw.mapelNama.trim()
        : 'Umum',
    namaSiswa:
      typeof raw.namaSiswa === 'string' && raw.namaSiswa.trim()
        ? raw.namaSiswa.trim()
        : 'Peserta CBT',
    noPeserta: typeof raw.noPeserta === 'string' ? raw.noPeserta.trim() : '-',
    kelasId: typeof raw.kelasId === 'string' ? raw.kelasId : '',
    kelasNama:
      typeof raw.kelasNama === 'string' && raw.kelasNama.trim()
        ? raw.kelasNama.trim()
        : '-',
    rating: clampedRating,
    kategori,
    tujuan,
    pesan: typeof raw.pesan === 'string' ? raw.pesan.trim() : '',
    createdAt,
    updatedAt,
    dibacaOlehGuru: Boolean(raw.dibacaOlehGuru),
    dibacaOlehAdmin: Boolean(raw.dibacaOlehAdmin),
    ...(typeof raw.balasan === 'string' && raw.balasan.trim()
      ? { balasan: raw.balasan.trim() }
      : {}),
    ...(typeof raw.dibalasOleh === 'string' && raw.dibalasOleh.trim()
      ? { dibalasOleh: raw.dibalasOleh.trim() }
      : {}),
    ...(dibalasRole ? { dibalasRole } : {}),
    ...(typeof raw.dibalasAt === 'number' && Number.isFinite(raw.dibalasAt)
      ? { dibalasAt: raw.dibalasAt }
      : {}),
  };
}

export function createStudentFeedback(params: {
  session: ExamSession;
  schedule?: ExamSchedule | null;
  rating: number;
  kategori: FeedbackCategory;
  tujuan: FeedbackRecipient;
  pesan: string;
  now?: number;
  existing?: StudentFeedback | null;
}): StudentFeedback {
  const trimmed = params.pesan.trim();
  if (!trimmed) {
    throw new Error('Pesan masukan atau pendapat wajib diisi sebelum dikirim.');
  }

  const ts = params.now ?? Date.now();
  const clampedRating = Math.min(
    5,
    Math.max(1, Math.round(Number.isFinite(params.rating) ? params.rating : 5))
  ) as 1 | 2 | 3 | 4 | 5;

  const mapelId = params.schedule?.mapelId || params.existing?.mapelId;

  return {
    id: params.existing?.id || `fb_${params.session.id}`,
    sessionId: params.session.id,
    scheduleId: params.session.scheduleId,
    scheduleJudul: params.session.scheduleJudul || params.schedule?.judul || 'Ujian CBT',
    ...(mapelId ? { mapelId } : {}),
    mapelNama: params.session.mapelNama || params.schedule?.mapelNama || 'Umum',
    namaSiswa: params.session.namaSiswa,
    noPeserta: params.session.noPeserta,
    kelasId: params.session.kelasId,
    kelasNama: params.session.kelasNama,
    rating: clampedRating,
    kategori: params.kategori,
    tujuan: params.tujuan,
    pesan: trimmed,
    createdAt: params.existing?.createdAt ?? ts,
    updatedAt: ts,
    dibacaOlehGuru: false,
    dibacaOlehAdmin: false,
    ...(params.existing?.balasan ? { balasan: params.existing.balasan } : {}),
    ...(params.existing?.dibalasOleh ? { dibalasOleh: params.existing.dibalasOleh } : {}),
    ...(params.existing?.dibalasRole ? { dibalasRole: params.existing.dibalasRole } : {}),
    ...(params.existing?.dibalasAt ? { dibalasAt: params.existing.dibalasAt } : {}),
  };
}

export function isFeedbackUnreadForRole(fb: StudentFeedback, role: Role): boolean {
  return role === 'guru' ? !fb.dibacaOlehGuru : !fb.dibacaOlehAdmin;
}

export function summarizeFeedbackStats(list: StudentFeedback[], viewerRole: Role): {
  total: number;
  unreadCount: number;
  avgRating: number;
  repliedCount: number;
} {
  if (list.length === 0) {
    return { total: 0, unreadCount: 0, avgRating: 0, repliedCount: 0 };
  }
  const sumRating = list.reduce((acc, f) => acc + f.rating, 0);
  const unreadCount = list.filter((f) => isFeedbackUnreadForRole(f, viewerRole)).length;
  const repliedCount = list.filter((f) => Boolean(f.balasan?.trim())).length;
  return {
    total: list.length,
    unreadCount,
    avgRating: Number((sumRating / list.length).toFixed(1)),
    repliedCount,
  };
}
