import { normalizeProctorWarnings } from './proctorWarnings';
import { normalizeReentryLogs } from './reentryTracking';
import { sanitizeQuestionItem } from './richContent';
export { normalizeStudentFeedback } from './studentFeedback';
import type {
  ClassRoom,
  ExamSchedule,
  ExamSession,
  QuestionBank,
  QuestionItem,
  StudentParticipant,
  Subject,
  UserAccount,
} from '../types';

function str(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function num(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeUser(raw: Record<string, unknown>, docId: string): UserAccount {
  const roleRaw = str(raw.role, 'guru').toLowerCase();
  const role: UserAccount['role'] =
    roleRaw === 'super_admin' || roleRaw === 'superadmin' || roleRaw === 'admin'
      ? 'super_admin'
      : roleRaw === 'operator'
        ? 'operator'
        : 'guru';

  const mapelIds = Array.isArray(raw.mapelIds)
    ? raw.mapelIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : undefined;

  return {
    id: str(raw.id, docId),
    nama: str(raw.nama ?? raw.name, 'Pengguna'),
    username: str(raw.username, docId),
    password: str(raw.password, ''),
    role,
    mapelAmpuan: str(raw.mapelAmpuan ?? raw.mapel, 'Semua Mata Pelajaran'),
    ...(mapelIds && mapelIds.length > 0 ? { mapelIds } : {}),
    aktif: typeof raw.aktif === 'boolean' ? raw.aktif : true,
    createdAt: num(raw.createdAt, Date.now()),
  };
}

export function normalizeSubject(raw: Record<string, unknown>, docId: string): Subject {
  return {
    id: str(raw.id, docId),
    kode: str(raw.kode, docId.slice(0, 6).toUpperCase()),
    nama: str(raw.nama ?? raw.name, 'Mata Pelajaran'),
    kkm: num(raw.kkm, 75),
    deskripsi: str(raw.deskripsi),
  };
}

export function normalizeClass(raw: Record<string, unknown>, docId: string): ClassRoom {
  const tRaw = str(raw.tingkat, 'X').toUpperCase();
  const tingkat: ClassRoom['tingkat'] =
    tRaw === 'XI' ? 'XI' : tRaw === 'XII' ? 'XII' : 'X';
  return {
    id: str(raw.id, docId),
    nama: str(raw.nama ?? raw.name, docId),
    tingkat,
    jurusan: str(raw.jurusan),
  };
}

export function normalizeStudent(raw: Record<string, unknown>, docId: string): StudentParticipant {
  return {
    id: str(raw.id, docId),
    nama: str(raw.nama ?? raw.namaSiswa ?? raw.name, 'Peserta'),
    noPeserta: str(raw.noPeserta ?? raw.nomorPeserta ?? raw.nisn, docId),
    kelasId: str(raw.kelasId),
    kelasNama: str(raw.kelasNama ?? raw.kelas, '-'),
    jenisKelamin: str(raw.jenisKelamin).toUpperCase() === 'P' ? 'P' : 'L',
    aktif: typeof raw.aktif === 'boolean' ? raw.aktif : true,
  };
}

export function normalizeBank(raw: Record<string, unknown>, docId: string): QuestionBank {
  const tRaw = str(raw.tingkat, 'XII').toUpperCase();
  const tingkat: QuestionBank['tingkat'] =
    tRaw === 'X' ? 'X' : tRaw === 'XI' ? 'XI' : tRaw === 'SEMUA' ? 'Semua' : 'XII';
  const rawQuestions = Array.isArray(raw.questions)
    ? raw.questions
    : Array.isArray(raw.soal)
      ? raw.soal
      : [];
  const questions: QuestionItem[] = rawQuestions
    .filter((q): q is QuestionItem => Boolean(q && typeof q === 'object'))
    .map((q) => sanitizeQuestionItem(q));

  return {
    id: str(raw.id, docId),
    judul: str(raw.judul ?? raw.nama, 'Bank Soal'),
    mapelId: str(raw.mapelId),
    mapelNama: str(raw.mapelNama ?? raw.mapel, 'Umum'),
    tingkat,
    guruId: str(raw.guruId),
    guruNama: str(raw.guruNama, 'Guru Pengampu'),
    questions,
    updatedAt: num(raw.updatedAt, Date.now()),
  };
}

export function normalizeSchedule(raw: Record<string, unknown>, docId: string): ExamSchedule {
  const st = str(raw.status, 'Draft').toLowerCase();
  const status: ExamSchedule['status'] =
    st === 'aktif' || st === 'active'
      ? 'Aktif'
      : st === 'selesai' || st === 'finished'
        ? 'Selesai'
        : st === 'dihentikan' || st === 'stopped'
          ? 'Dihentikan'
          : 'Draft';

  const modeRaw = str(raw.modeKamera, 'off');
  const modeKamera: ExamSchedule['modeKamera'] =
    modeRaw === 'webrtc_live' || modeRaw === 'snapshot' || modeRaw === 'record_360p'
      ? modeRaw
      : 'off';

  return {
    id: str(raw.id, docId),
    judul: str(raw.judul ?? raw.nama, 'Ujian CBT'),
    mapelId: str(raw.mapelId),
    mapelNama: str(raw.mapelNama ?? raw.mapel, 'Umum'),
    kelasIds: Array.isArray(raw.kelasIds) ? (raw.kelasIds as string[]) : [],
    bankId: str(raw.bankId),
    bankJudul: str(raw.bankJudul),
    jumlahSoal: num(raw.jumlahSoal, 10),
    durasiMenit: num(raw.durasiMenit, 60),
    kkm: num(raw.kkm, 75),
    token: str(raw.token, 'NH2026'),
    sesi: str(raw.sesi, 'Sesi 1'),
    acakSoal: Boolean(raw.acakSoal),
    acakOpsi: Boolean(raw.acakOpsi),
    modeKamera,
    batasPelanggaranTab: num(raw.batasPelanggaranTab, 3),
    status,
    createdAt: num(raw.createdAt, Date.now()),
    updatedAt: num(raw.updatedAt, Date.now()),
  };
}

export function normalizeSession(raw: Record<string, unknown>, docId: string): ExamSession {
  const st = str(raw.status, 'Mengerjakan').toLowerCase();
  const status: ExamSession['status'] =
    st === 'selesai' || st === 'finished'
      ? 'Selesai'
      : st === 'dikeluarkan' || st === 'locked'
        ? 'Dikeluarkan'
        : 'Mengerjakan';

  const answers =
    raw.answers && typeof raw.answers === 'object'
      ? (raw.answers as ExamSession['answers'])
      : {};
  const questionOrder = Array.isArray(raw.questionOrder) ? (raw.questionOrder as string[]) : [];
  const answeredFallback = Object.keys(answers).length;

  return {
    id: str(raw.id, docId),
    scheduleId: str(raw.scheduleId ?? raw.jadwalId),
    scheduleJudul: str(raw.scheduleJudul ?? raw.judulUjian, 'Ujian CBT'),
    mapelNama: str(raw.mapelNama ?? raw.mapel, 'Umum'),
    namaSiswa: str(raw.namaSiswa ?? raw.studentName ?? raw.nama ?? raw.namaPeserta, 'Peserta CBT'),
    noPeserta: str(raw.noPeserta ?? raw.studentNo ?? raw.nomorPeserta ?? raw.nisn, docId),
    kelasId: str(raw.kelasId),
    kelasNama: str(raw.kelasNama ?? raw.kelas, '-'),
    status,
    startedAt: num(raw.startedAt, Date.now()),
    finishedAt: raw.finishedAt !== undefined ? num(raw.finishedAt) : undefined,
    extraMinutes: num(raw.extraMinutes, 0),
    currentQuestionIndex: num(raw.currentQuestionIndex, 0),
    totalQuestions: num(raw.totalQuestions ?? raw.jumlahSoal, questionOrder.length),
    answeredCount: num(raw.answeredCount ?? raw.terjawab, answeredFallback),
    questionOrder,
    optionOrders:
      raw.optionOrders && typeof raw.optionOrders === 'object'
        ? (raw.optionOrders as ExamSession['optionOrders'])
        : {},
    answers,
    tabViolations: num(raw.tabViolations ?? raw.violations ?? raw.pelanggaranTab ?? raw.pelanggaran, 0),
    violationLogs: Array.isArray(raw.violationLogs) ? raw.violationLogs : [],
    faceViolations: num(raw.faceViolations, 0),
    faceVisible: typeof raw.faceVisible === 'boolean' ? raw.faceVisible : true,
    lastFaceWarningAt:
      raw.lastFaceWarningAt !== undefined ? num(raw.lastFaceWarningAt) : undefined,
    reentryAttempts: num(raw.reentryAttempts, 0),
    lastReentryAttemptAt:
      raw.lastReentryAttemptAt !== undefined ? num(raw.lastReentryAttemptAt) : undefined,
    reentryLogs: normalizeReentryLogs(raw.reentryLogs),
    volumeViolations: num(raw.volumeViolations, 0),
    volumeMuted: typeof raw.volumeMuted === 'boolean' ? raw.volumeMuted : false,
    volumeTakeoverActive:
      typeof raw.volumeTakeoverActive === 'boolean' ? raw.volumeTakeoverActive : false,
    remoteVolumeBoost:
      raw.remoteVolumeBoost !== undefined
        ? Math.min(4, Math.max(1, num(raw.remoteVolumeBoost, 1)))
        : 1,
    remoteVolumeUpdatedAt:
      raw.remoteVolumeUpdatedAt !== undefined ? num(raw.remoteVolumeUpdatedAt) : undefined,
    remoteVolumeBy: str(raw.remoteVolumeBy) || undefined,
    proctorWarnings: normalizeProctorWarnings(raw.proctorWarnings),
    skorOtomatis: num(raw.skorOtomatis ?? raw.skor, 0),
    skorManual:
      raw.skorManual && typeof raw.skorManual === 'object'
        ? (raw.skorManual as Record<string, number>)
        : {},
    nilaiAkhir: num(raw.nilaiAkhir ?? raw.nilai ?? raw.score, 0),
    perluKoreksiEsai: Boolean(raw.perluKoreksiEsai),
    lastHeartbeat: num(raw.lastHeartbeat ?? raw.updatedAt, Date.now()),
    cameraActive: Boolean(raw.cameraActive),
    lastSnapshotUrl: typeof raw.lastSnapshotUrl === 'string' ? raw.lastSnapshotUrl : undefined,
    connectionState: raw.connectionState === 'online' ? 'online' : 'offline',
  };
}
