import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  ExamSchedule,
  ExamSession,
  QuestionBank,
  Subject,
  UserAccount,
} from '../types';
import {
  filterBanksForUser,
  filterSchedulesForUser,
  filterSessionsForUser,
  getTeacherSubjectIds,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from './teacherScope';

const SUBJECTS: Subject[] = [
  { id: 'mapel_pai', kode: 'PAI-01', nama: 'Pendidikan Agama Islam', kkm: 75 },
  { id: 'mapel_mtk', kode: 'MTK-02', nama: 'Matematika', kkm: 72 },
  { id: 'mapel_bin', kode: 'BIN-03', nama: 'Bahasa Indonesia', kkm: 75 },
];

const GURU_PAI: UserAccount = {
  id: 'usr_guru1',
  nama: 'Ustadz Ahmad',
  username: 'ahmad',
  password: '123',
  role: 'guru',
  mapelIds: ['mapel_pai'],
  mapelAmpuan: 'Pendidikan Agama Islam',
  aktif: true,
  createdAt: 1,
};

const GURU_MULTI_LEGACY: UserAccount = {
  id: 'usr_guru3',
  nama: 'Ibu Lina',
  username: 'lina',
  password: '123',
  role: 'guru',
  mapelAmpuan: 'Matematika, Bahasa Indonesia',
  aktif: true,
  createdAt: 2,
};

const ADMIN: UserAccount = {
  id: 'usr_admin',
  nama: 'Rizki',
  username: 'admin',
  password: '123',
  role: 'super_admin',
  aktif: true,
  createdAt: 3,
};

const BANKS: QuestionBank[] = [
  {
    id: 'b_pai',
    judul: 'Bank PAI',
    mapelId: 'mapel_pai',
    mapelNama: 'Pendidikan Agama Islam',
    tingkat: 'XII',
    guruId: 'usr_guru1',
    guruNama: 'Ustadz Ahmad',
    questions: [],
    updatedAt: 1,
  },
  {
    id: 'b_mtk',
    judul: 'Bank MTK',
    mapelId: 'mapel_mtk',
    mapelNama: 'Matematika',
    tingkat: 'XII',
    guruId: 'usr_guru2',
    guruNama: 'Siti',
    questions: [],
    updatedAt: 1,
  },
  {
    id: 'b_bin',
    judul: 'Bank B. Indo',
    mapelId: 'mapel_bin',
    mapelNama: 'Bahasa Indonesia',
    tingkat: 'XI',
    guruId: 'usr_guru3',
    guruNama: 'Ibu Lina',
    questions: [],
    updatedAt: 1,
  },
];

const SCHEDULES: ExamSchedule[] = [
  {
    id: 'sch_pai',
    judul: 'UAS PAI',
    mapelId: 'mapel_pai',
    mapelNama: 'Pendidikan Agama Islam',
    kelasIds: ['k1'],
    bankId: 'b_pai',
    bankJudul: 'Bank PAI',
    jumlahSoal: 10,
    durasiMenit: 60,
    acakSoal: true,
    acakOpsi: true,
    batasPelanggaranTab: 3,
    modeKamera: 'off',
    sesi: 'Sesi 1',
    token: 'PAI123',
    status: 'Aktif',
    kkm: 75,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'sch_mtk',
    judul: 'UAS MTK',
    mapelId: 'mapel_mtk',
    mapelNama: 'Matematika',
    kelasIds: ['k1'],
    bankId: 'b_mtk',
    bankJudul: 'Bank MTK',
    jumlahSoal: 10,
    durasiMenit: 60,
    acakSoal: true,
    acakOpsi: true,
    batasPelanggaranTab: 3,
    modeKamera: 'off',
    sesi: 'Sesi 2',
    token: 'MTK123',
    status: 'Aktif',
    kkm: 72,
    createdAt: 1,
    updatedAt: 1,
  },
];

const SESSIONS: ExamSession[] = [
  {
    id: 's1',
    scheduleId: 'sch_pai',
    scheduleJudul: 'UAS PAI',
    mapelNama: 'Pendidikan Agama Islam',
    namaSiswa: 'Farhan',
    noPeserta: '001',
    kelasId: 'k1',
    kelasNama: 'XII IPA 1',
    status: 'Selesai',
    startedAt: 1,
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
    lastHeartbeat: 1,
    cameraActive: false,
    connectionState: 'online',
  },
  {
    id: 's2',
    scheduleId: 'sch_mtk',
    scheduleJudul: 'UAS MTK',
    mapelNama: 'Matematika',
    namaSiswa: 'Aisyah',
    noPeserta: '002',
    kelasId: 'k1',
    kelasNama: 'XII IPA 1',
    status: 'Mengerjakan',
    startedAt: 1,
    extraMinutes: 0,
    currentQuestionIndex: 0,
    totalQuestions: 10,
    answeredCount: 4,
    questionOrder: [],
    optionOrders: {},
    answers: {},
    tabViolations: 1,
    violationLogs: [],
    skorOtomatis: 40,
    skorManual: {},
    nilaiAkhir: 40,
    perluKoreksiEsai: false,
    lastHeartbeat: 1,
    cameraActive: false,
    connectionState: 'online',
  },
];

test('resolves subject IDs for explicit mapelIds and legacy multi-mapelampun strings', () => {
  assert.deepEqual(getTeacherSubjectIds(GURU_PAI, SUBJECTS), ['mapel_pai']);
  assert.deepEqual(getTeacherSubjectIds(GURU_MULTI_LEGACY, SUBJECTS), ['mapel_mtk', 'mapel_bin']);
  assert.equal(getTeacherSubjects(ADMIN, SUBJECTS).length, 3);
  assert.equal(getTeacherSubjectLabel(GURU_MULTI_LEGACY, SUBJECTS), 'Matematika, Bahasa Indonesia');
});

test('scopes question banks, schedules, and sessions strictly to teacher assigned mapel', () => {
  const paiBanks = filterBanksForUser(BANKS, GURU_PAI, SUBJECTS);
  assert.deepEqual(
    paiBanks.map((b) => b.id),
    ['b_pai']
  );

  const linaBanks = filterBanksForUser(BANKS, GURU_MULTI_LEGACY, SUBJECTS);
  assert.deepEqual(
    linaBanks.map((b) => b.id),
    ['b_mtk', 'b_bin']
  );

  const paiSchedules = filterSchedulesForUser(SCHEDULES, GURU_PAI, SUBJECTS);
  assert.deepEqual(
    paiSchedules.map((s) => s.id),
    ['sch_pai']
  );

  const paiSessions = filterSessionsForUser(SESSIONS, SCHEDULES, GURU_PAI, SUBJECTS);
  assert.deepEqual(
    paiSessions.map((s) => s.id),
    ['s1']
  );

  assert.equal(filterSessionsForUser(SESSIONS, SCHEDULES, ADMIN, SUBJECTS).length, 2);
});
