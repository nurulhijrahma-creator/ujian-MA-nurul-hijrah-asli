export type Role = 'super_admin' | 'operator' | 'guru';

export interface UserAccount {
  id: string;
  nama: string;
  username: string;
  password: string;
  role: Role;
  mapelAmpuan?: string;
  mapelIds?: string[];
  aktif: boolean;
  createdAt: number;
}

export interface Subject {
  id: string;
  kode: string;
  nama: string;
  kkm: number;
  deskripsi?: string;
}

export interface ClassRoom {
  id: string;
  nama: string;
  tingkat: 'X' | 'XI' | 'XII';
  jurusan?: string;
}

export interface StudentParticipant {
  id: string;
  nama: string;
  noPeserta: string;
  kelasId: string;
  kelasNama: string;
  jenisKelamin?: 'L' | 'P';
  aktif: boolean;
}

export type QuestionType =
  | 'PG'
  | 'PG_KOMPLEKS'
  | 'BENAR_SALAH'
  | 'MENJODOHKAN'
  | 'ISIAN'
  | 'URAIAN';

export type OptionLetter = 'A' | 'B' | 'C' | 'D' | 'E';

export interface MatchingPair {
  id: string;
  kiri: string;
  kanan: string;
}

export interface QuestionItem {
  id: string;
  tipe: QuestionType;
  pertanyaan: string;
  pertanyaanHtml?: string;
  gambarUrl?: string;
  opsi?: Partial<Record<OptionLetter, string>>;
  opsiHtml?: Partial<Record<OptionLetter, string>>;
  opsiImages?: Partial<Record<OptionLetter, string>>;
  kunciPG?: OptionLetter;
  kunciKompleks?: OptionLetter[];
  kunciBenarSalah?: 'BENAR' | 'SALAH';
  pasangan?: MatchingPair[];
  kunciIsian?: string[];
  rubrikUraian?: string;
  bobot: number;
  pembahasan?: string;
}

export interface QuestionBank {
  id: string;
  judul: string;
  mapelId: string;
  mapelNama: string;
  tingkat: 'X' | 'XI' | 'XII' | 'Semua';
  guruId: string;
  guruNama: string;
  questions: QuestionItem[];
  updatedAt: number;
}

export type CameraMode = 'off' | 'snapshot' | 'webrtc_live' | 'record_360p';

export type ExamStatus = 'Draft' | 'Aktif' | 'Dihentikan' | 'Selesai';

export interface ExamSchedule {
  id: string;
  judul: string;
  mapelId: string;
  mapelNama: string;
  kelasIds: string[];
  bankId: string;
  bankJudul: string;
  jumlahSoal: number;
  durasiMenit: number;
  acakSoal: boolean;
  acakOpsi: boolean;
  batasPelanggaranTab: number;
  modeKamera: CameraMode;
  sesi: string;
  token: string;
  status: ExamStatus;
  kkm: number;
  createdAt: number;
  updatedAt: number;
}

export interface StudentAnswerValue {
  pg?: OptionLetter;
  kompleks?: OptionLetter[];
  benarSalah?: 'BENAR' | 'SALAH';
  menjodohkan?: Record<string, string>;
  isian?: string;
  uraian?: string;
  ragu?: boolean;
}

export interface ViolationLog {
  timestamp: number;
  reason: string;
  snapshotUrl?: string;
}

export interface ProctorWarning {
  id: string;
  message: string;
  senderName: string;
  senderRole: Role;
  scope: 'individual' | 'broadcast';
  createdAt: number;
  acknowledgedAt?: number;
}

export interface ReentryAttemptLog {
  timestamp: number;
  previousStatus: 'Mengerjakan' | 'Selesai' | 'Dikeluarkan';
  reason: string;
}

export interface ExamSession {
  id: string;
  scheduleId: string;
  scheduleJudul: string;
  mapelNama: string;
  namaSiswa: string;
  noPeserta: string;
  kelasId: string;
  kelasNama: string;
  status: 'Mengerjakan' | 'Selesai' | 'Dikeluarkan';
  startedAt: number;
  extraMinutes: number;
  finishedAt?: number;
  currentQuestionIndex: number;
  totalQuestions: number;
  answeredCount: number;
  questionOrder: string[];
  optionOrders: Record<string, OptionLetter[]>;
  answers: Record<string, StudentAnswerValue>;
  tabViolations: number;
  violationLogs: ViolationLog[];
  faceViolations?: number;
  faceVisible?: boolean;
  lastFaceWarningAt?: number;
  reentryAttempts?: number;
  lastReentryAttemptAt?: number;
  reentryLogs?: ReentryAttemptLog[];
  volumeViolations?: number;
  volumeMuted?: boolean;
  volumeTakeoverActive?: boolean;
  remoteVolumeBoost?: number;
  remoteVolumeUpdatedAt?: number;
  remoteVolumeBy?: string;
  proctorWarnings?: ProctorWarning[];
  skorOtomatis: number;
  skorManual: Record<string, number>;
  nilaiAkhir: number;
  perluKoreksiEsai: boolean;
  lastHeartbeat: number;
  cameraActive: boolean;
  lastSnapshotUrl?: string;
  connectionState: 'online' | 'offline';
}

export interface SurveillanceMedia {
  id: string;
  sessionId: string;
  scheduleId: string;
  namaSiswa: string;
  noPeserta: string;
  kelasNama: string;
  mediaType: 'snapshot' | 'video';
  reason: string;
  url: string;
  storagePath?: string;
  sizeBytes: number;
  createdAt: number;
}

export interface WebRtcSignal {
  id: string;
  sessionId: string;
  scheduleId: string;
  offer?: { type: string; sdp: string };
  answer?: { type: string; sdp: string };
  studentCandidates: Array<{ candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }>;
  proctorCandidates: Array<{ candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }>;
  updatedAt: number;
}

export type FeedbackRecipient = 'guru_dan_admin' | 'guru' | 'admin';

export type FeedbackCategory =
  | 'Soal & Materi'
  | 'Aplikasi & Teknis'
  | 'Waktu & Pengawasan'
  | 'Saran Umum';

export interface StudentFeedback {
  id: string;
  sessionId: string;
  scheduleId: string;
  scheduleJudul: string;
  mapelId?: string;
  mapelNama: string;
  namaSiswa: string;
  noPeserta: string;
  kelasId: string;
  kelasNama: string;
  rating: 1 | 2 | 3 | 4 | 5;
  kategori: FeedbackCategory;
  tujuan: FeedbackRecipient;
  pesan: string;
  createdAt: number;
  updatedAt: number;
  dibacaOlehGuru?: boolean;
  dibacaOlehAdmin?: boolean;
  balasan?: string;
  dibalasOleh?: string;
  dibalasRole?: Role;
  dibalasAt?: number;
}

export interface GoogleSheetsConfig {
  webhookUrl: string;
  autoSyncOnSubmit: boolean;
  lastSyncAt?: number;
  lastSyncStatus?: string;
}

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export type ConnectionMode = 'firebase' | 'local_forced' | 'local_fallback';

export type GlobalSyncEventType =
  | 'schedule_update'
  | 'settings_update'
  | 'bank_update'
  | 'user_update'
  | 'session_control'
  | 'feedback_update'
  | 'manual_sync';

export interface GlobalSyncBroadcast {
  id: string;
  revision: number;
  eventType: GlobalSyncEventType;
  summary: string;
  updatedAt: number;
  actorName?: string;
}

export interface DatabaseStatusInfo {
  mode: ConnectionMode;
  label: string;
  projectId: string;
  lastCheckedAt: number;
  syncVersion: number;
  errorMessage?: string;
  lastBroadcast?: GlobalSyncBroadcast | null;
}

export interface ParsedQuestionDraft {
  tempId: string;
  question: QuestionItem;
  status: 'valid' | 'needs_key' | 'warning';
  notes: string[];
}
