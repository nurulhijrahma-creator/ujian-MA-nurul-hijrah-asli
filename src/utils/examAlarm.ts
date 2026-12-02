import type { ExamSession } from '../types';

export interface ExamActivitySnapshot {
  examStatus: ExamSession['status'];
  isHidden: boolean;
  hasFocus: boolean;
  wasFullscreen: boolean;
  isFullscreen: boolean;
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
