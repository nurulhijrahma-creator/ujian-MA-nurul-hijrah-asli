export interface ShortcutEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export interface ShortcutClassification {
  blocked: boolean;
  recordViolation: boolean;
  reason: string | null;
}

export interface ActiveExamLockPayload {
  sessionId: string;
  scheduleId: string;
  startedAt: number;
}

export const ACTIVE_EXAM_LOCK_KEY = 'cbt_nh_active_exam_lock_v1';

const BLOCKED_MODIFIER_KEYS = new Set([
  'c',
  'v',
  'x',
  's',
  'p',
  'u',
  'f',
  'g',
  'h',
  'r',
  'n',
  't',
  'w',
]);

const DEVTOOLS_SHIFT_KEYS = new Set(['i', 'j', 'c', 'k']);

/**
 * Mengklasifikasikan tombol/pintasan berbahaya saat ujian berlangsung.
 * Upaya DevTools & PrintScreen dicatat sebagai pelanggaran + memicu blokir,
 * sedangkan refresh / salin / tempel / cetak / navigasi diblokir langsung.
 */
export function classifyExamShortcut(ev: ShortcutEventLike): ShortcutClassification {
  const key = (ev.key || '').trim();
  const lower = key.toLowerCase();
  const hasPrimaryModifier = ev.ctrlKey || ev.metaKey;

  if (key === 'F12' || (hasPrimaryModifier && ev.shiftKey && DEVTOOLS_SHIFT_KEYS.has(lower))) {
    return {
      blocked: true,
      recordViolation: true,
      reason: 'Mencoba membuka Developer Tools / Inspect Halaman',
    };
  }

  if (key === 'PrintScreen') {
    return {
      blocked: true,
      recordViolation: true,
      reason: 'Mencoba mengambil tangkapan layar (PrintScreen)',
    };
  }

  if (key === 'F5' || (hasPrimaryModifier && lower === 'r')) {
    return {
      blocked: true,
      recordViolation: false,
      reason: 'Muat ulang halaman diblokir selama ujian berlangsung',
    };
  }

  if (key === 'F11') {
    return {
      blocked: true,
      recordViolation: false,
      reason: 'Perubahan mode layar penuh via pintasan diblokir',
    };
  }

  if (hasPrimaryModifier && BLOCKED_MODIFIER_KEYS.has(lower)) {
    return {
      blocked: true,
      recordViolation: false,
      reason: 'Pintasan salin, tempel, cetak, atau navigasi jendela diblokir saat ujian',
    };
  }

  return {
    blocked: false,
    recordViolation: false,
    reason: null,
  };
}

export interface MediaStreamLike {
  active?: boolean;
  getVideoTracks?: () => Array<{
    readyState?: string;
    enabled?: boolean;
  }>;
}

/**
 * Memastikan stream kamera benar-benar aktif dan memiliki minimal satu video track hidup.
 */
export function isMediaStreamActive(stream: MediaStreamLike | null | undefined): boolean {
  if (!stream || stream.active === false) {
    return false;
  }
  const tracks = stream.getVideoTracks?.() ?? [];
  if (tracks.length === 0) {
    return false;
  }
  return tracks.some((track) => track.readyState === 'live' && track.enabled !== false);
}

export function saveActiveExamLock(
  lock: ActiveExamLockPayload | null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): void {
  if (!storage) return;
  try {
    if (!lock) {
      storage.removeItem(ACTIVE_EXAM_LOCK_KEY);
    } else {
      storage.setItem(ACTIVE_EXAM_LOCK_KEY, JSON.stringify(lock));
    }
  } catch {
    // ignore storage errors
  }
}

export function readActiveExamLock(
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): ActiveExamLockPayload | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_EXAM_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveExamLockPayload>;
    if (
      typeof parsed.sessionId === 'string' &&
      parsed.sessionId.trim() &&
      typeof parsed.scheduleId === 'string' &&
      parsed.scheduleId.trim()
    ) {
      return {
        sessionId: parsed.sessionId,
        scheduleId: parsed.scheduleId,
        startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}
