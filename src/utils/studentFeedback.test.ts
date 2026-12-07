import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExamSchedule, ExamSession, Subject, UserAccount } from '../types';
import {
  createStudentFeedback,
  isFeedbackUnreadForRole,
  normalizeStudentFeedback,
  summarizeFeedbackStats,
} from './studentFeedback';
import { filterFeedbacksForUser } from './teacherScope';

const SAMPLE_SESSION: ExamSession = {
  id: 'ses_1',
  scheduleId: 'sch_pai',
  scheduleJudul: 'UAS PAI Kelas XII',
  mapelNama: 'Pendidikan Agama Islam',
  namaSiswa: 'Ahmad Fauzi',
  noPeserta: 'NH-001',
  kelasId: 'k1',
  kelasNama: 'XII IPA 1',
  status: 'Selesai',
  startedAt: 1000,
  finishedAt: 2000,
  extraMinutes: 0,
  currentQuestionIndex: 0,
  totalQuestions: 10,
  answeredCount: 10,
  questionOrder: [],
  optionOrders: {},
  answers: {},
  tabViolations: 0,
  violationLogs: [],
  skorOtomatis: 90,
  skorManual: {},
  nilaiAkhir: 90,
  perluKoreksiEsai: false,
  lastHeartbeat: 2000,
  cameraActive: false,
  connectionState: 'online',
};

const SAMPLE_SCHEDULE: ExamSchedule = {
  id: 'sch_pai',
  judul: 'UAS PAI Kelas XII',
  mapelId: 'mapel_pai',
  mapelNama: 'Pendidikan Agama Islam',
  kelasIds: ['k1'],
  bankId: 'bank_1',
  bankJudul: 'Bank PAI',
  jumlahSoal: 10,
  durasiMenit: 60,
  acakSoal: true,
  acakOpsi: true,
  batasPelanggaranTab: 3,
  modeKamera: 'snapshot',
  sesi: 'Sesi 1',
  token: 'PAI123',
  status: 'Aktif',
  kkm: 75,
  createdAt: 1000,
  updatedAt: 1000,
};

test('createStudentFeedback rejects empty message and builds deterministic idempotent doc', () => {
  assert.throws(
    () =>
      createStudentFeedback({
        session: SAMPLE_SESSION,
        schedule: SAMPLE_SCHEDULE,
        rating: 5,
        kategori: 'Soal & Materi',
        tujuan: 'guru_dan_admin',
        pesan: '   ',
      }),
    /wajib diisi/i
  );

  const fb = createStudentFeedback({
    session: SAMPLE_SESSION,
    schedule: SAMPLE_SCHEDULE,
    rating: 9,
    kategori: 'Soal & Materi',
    tujuan: 'guru_dan_admin',
    pesan: '  Soal jelas dan gambar terbaca dengan baik.  ',
    now: 5000,
  });

  assert.equal(fb.id, 'fb_ses_1');
  assert.equal(fb.rating, 5);
  assert.equal(fb.mapelId, 'mapel_pai');
  assert.equal(fb.pesan, 'Soal jelas dan gambar terbaca dengan baik.');
  assert.equal(fb.dibacaOlehGuru, false);
  assert.equal(fb.dibacaOlehAdmin, false);
});

test('normalizeStudentFeedback sanitizes missing fields safely without undefined', () => {
  const fb = normalizeStudentFeedback(
    {
      pesan: 'Timer ujian sempat lambat di HP saya.',
      rating: 0,
      tujuan: 'admin',
      kategori: 'Aplikasi & Teknis',
    },
    'fb_legacy_1'
  );
  assert.equal(fb.id, 'fb_legacy_1');
  assert.equal(fb.rating, 1);
  assert.equal(fb.tujuan, 'admin');
  assert.equal(fb.kategori, 'Aplikasi & Teknis');
  assert.equal(fb.dibacaOlehGuru, false);
  assert.equal(fb.dibacaOlehAdmin, false);
});

test('filterFeedbacksForUser scopes guru to mapel and excludes admin-only feedback', () => {
  const subjects: Subject[] = [
    { id: 'mapel_pai', kode: 'PAI', nama: 'Pendidikan Agama Islam', kkm: 75 },
    { id: 'mapel_mtk', kode: 'MTK', nama: 'Matematika', kkm: 75 },
  ];
  const guruPai: UserAccount = {
    id: 'u1',
    nama: 'Ustadz Ahmad',
    username: 'ahmad',
    password: '123',
    role: 'guru',
    mapelIds: ['mapel_pai'],
    mapelAmpuan: 'Pendidikan Agama Islam',
    aktif: true,
    createdAt: 1,
  };
  const admin: UserAccount = {
    id: 'u2',
    nama: 'Admin',
    username: 'admin',
    password: '123',
    role: 'super_admin',
    aktif: true,
    createdAt: 1,
  };

  const fbPaiBoth = createStudentFeedback({
    session: SAMPLE_SESSION,
    schedule: SAMPLE_SCHEDULE,
    rating: 5,
    kategori: 'Soal & Materi',
    tujuan: 'guru_dan_admin',
    pesan: 'Bagus',
  });
  const fbPaiAdminOnly = createStudentFeedback({
    session: { ...SAMPLE_SESSION, id: 'ses_2' },
    schedule: SAMPLE_SCHEDULE,
    rating: 3,
    kategori: 'Aplikasi & Teknis',
    tujuan: 'admin',
    pesan: 'Kendala sinyal admin',
  });
  const fbMtk = createStudentFeedback({
    session: {
      ...SAMPLE_SESSION,
      id: 'ses_3',
      scheduleId: 'sch_mtk',
      mapelNama: 'Matematika',
    },
    schedule: { ...SAMPLE_SCHEDULE, id: 'sch_mtk', mapelId: 'mapel_mtk', mapelNama: 'Matematika' },
    rating: 4,
    kategori: 'Waktu & Pengawasan',
    tujuan: 'guru',
    pesan: 'Waktu kurang sedikit',
  });

  const all = [fbPaiBoth, fbPaiAdminOnly, fbMtk];
  assert.deepEqual(
    filterFeedbacksForUser(all, [SAMPLE_SCHEDULE], guruPai, subjects).map((f) => f.id),
    ['fb_ses_1']
  );
  assert.equal(filterFeedbacksForUser(all, [SAMPLE_SCHEDULE], admin, subjects).length, 3);
});

test('summarizeFeedbackStats tracks unread per role and average rating', () => {
  const fb1 = createStudentFeedback({
    session: SAMPLE_SESSION,
    schedule: SAMPLE_SCHEDULE,
    rating: 5,
    kategori: 'Soal & Materi',
    tujuan: 'guru_dan_admin',
    pesan: 'Mantap',
  });
  const fb2 = {
    ...createStudentFeedback({
      session: { ...SAMPLE_SESSION, id: 'ses_2' },
      schedule: SAMPLE_SCHEDULE,
      rating: 3,
      kategori: 'Saran Umum',
      tujuan: 'guru_dan_admin',
      pesan: 'Perjelas gambar',
    }),
    dibacaOlehGuru: true,
    balasan: 'Terima kasih masukannya',
  };

  assert.equal(isFeedbackUnreadForRole(fb1, 'guru'), true);
  assert.equal(isFeedbackUnreadForRole(fb2, 'guru'), false);
  assert.equal(isFeedbackUnreadForRole(fb2, 'super_admin'), true);

  const guruStats = summarizeFeedbackStats([fb1, fb2], 'guru');
  assert.equal(guruStats.total, 2);
  assert.equal(guruStats.unreadCount, 1);
  assert.equal(guruStats.avgRating, 4);
  assert.equal(guruStats.repliedCount, 1);
});
