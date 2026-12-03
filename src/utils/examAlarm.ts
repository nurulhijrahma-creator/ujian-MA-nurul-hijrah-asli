import type { ExamSession } from '../types';

export interface ExamActivitySnapshot {
  examStatus: ExamSession['status'];
  isHidden: boolean;
  hasFocus: boolean;
  wasFullscreen: boolean;
  isFullscreen: boolean;
}

export interface PresenceTransitionResult {
  shouldAlarm: boolean;
  nextWasAway: boolean;
  shouldRecordViolation: boolean;
  leaveReason: string | null;
}

export const DEFAULT_VIOLATION_TOLERANCE = 3;

/**
 * Mengembalikan batas dispensasi pelanggaran yang efektif (minimal 3x dispensasi).
 * Keluar sebanyak 1x, 2x, atau 3x masih mendapat dispensasi (alarm berbunyi saat di luar,
 * mati saat kembali), sedangkan pelanggaran ke-4 (> 3x) akan mengirim ujian secara otomatis.
 */
export function getEffectiveViolationLimit(configuredLimit?: number): number {
  if (typeof configuredLimit !== 'number' || !Number.isFinite(configuredLimit)) {
    return DEFAULT_VIOLATION_TOLERANCE;
  }
  return Math.max(DEFAULT_VIOLATION_TOLERANCE, Math.floor(configuredLimit));
}

/**
 * Ujian terkirim otomatis apabila jumlah pelanggaran sudah MELEBIHI batas toleransi
 * (contoh: dengan batas 3x, pelanggaran ke-4 memicu kirim otomatis).
 */
export function shouldAutoSubmitForViolation(
  violationCount: number,
  configuredLimit?: number
): boolean {
  return violationCount > getEffectiveViolationLimit(configuredLimit);
}

/**
 * Menentukan apakah alarm anti-kecurangan harus berbunyi saat ini.
 * Alarm aktif hanya ketika ujian sedang berlangsung ('Mengerjakan') dan
 * peserta terdeteksi meninggalkan halaman ujian, berpindah aplikasi/jendela,
 * atau keluar dari mode layar penuh setelah memasukinya.
 * Ketika peserta kembali ke halaman ujian (!isHidden && hasFocus), fungsi ini
 * otomatis mengembalikan false sehingga alarm langsung dimatikan.
 */
export function shouldSoundExamAlarm(snapshot: ExamActivitySnapshot): boolean {
  if (snapshot.examStatus !== 'Mengerjakan') {
    return false;
  }
  if (snapshot.isHidden) {
    return true;
  }
  if (!snapshot.hasFocus) {
    return true;
  }
  if (snapshot.wasFullscreen && !snapshot.isFullscreen) {
    return true;
  }
  return false;
}

/**
 * Mengembalikan alasan terdeteksi keluar/menggunakan aplikasi lain, atau null
 * jika peserta masih aktif berada di ruang ujian.
 */
export function resolveLeaveReason(snapshot: ExamActivitySnapshot): string | null {
  if (!shouldSoundExamAlarm(snapshot)) {
    return null;
  }
  if (snapshot.isHidden) {
    return 'Keluar dari halaman ujian / menggunakan aplikasi lain';
  }
  if (!snapshot.hasFocus) {
    return 'Fokus berpindah ke jendela atau aplikasi lain';
  }
  if (snapshot.wasFullscreen && !snapshot.isFullscreen) {
    return 'Keluar dari mode layar penuh (fullscreen)';
  }
  return 'Keluar dari halaman ujian';
}

/**
 * Mengevaluasi transisi status kehadiran peserta agar event ganda dari satu aksi keluar
 * (misalnya blur + visibilitychange + pagehide secara bersamaan) hanya dihitung 1x
 * pelanggaran, sementara setiap siklus kembali -> keluar berikutnya dihitung konsisten.
 */
export function evaluatePresenceTransition(params: {
  wasAway: boolean;
  snapshot: ExamActivitySnapshot;
}): PresenceTransitionResult {
  const shouldAlarm = shouldSoundExamAlarm(params.snapshot);
  if (!shouldAlarm) {
    return {
      shouldAlarm: false,
      nextWasAway: false,
      shouldRecordViolation: false,
      leaveReason: null,
    };
  }
  const leaveReason = resolveLeaveReason(params.snapshot);
  return {
    shouldAlarm: true,
    nextWasAway: true,
    shouldRecordViolation: !params.wasAway,
    leaveReason,
  };
}
