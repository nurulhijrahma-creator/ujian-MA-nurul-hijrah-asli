import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateQuestionAndOptionOrders,
  calculateSessionScore,
  analyzeExamItems,
  resolveSessionScore,
} from './scoring';
import type { ExamSession, QuestionBank, QuestionItem } from '../types';

const sampleQuestions: QuestionItem[] = [
  {
    id: 'q1',
    tipe: 'PG',
    pertanyaan: '1 + 1?',
    opsi: { A: '1', B: '2', C: '3', D: '4' },
    kunciPG: 'B',
    bobot: 2,
  },
  {
    id: 'q2',
    tipe: 'PG_KOMPLEKS',
    pertanyaan: 'Bilangan genap?',
    opsi: { A: '2', B: '3', C: '4', D: '5' },
    kunciKompleks: ['A', 'C'],
    bobot: 2,
  },
  {
    id: 'q3',
    tipe: 'BENAR_SALAH',
    pertanyaan: 'Bumi itu bulat.',
    kunciBenarSalah: 'BENAR',
    bobot: 1,
  },
  {
    id: 'q4',
    tipe: 'MENJODOHKAN',
    pertanyaan: 'Pasangkan ibu kota',
    pasangan: [
      { id: 'p1', kiri: 'Jepang', kanan: 'Tokyo' },
      { id: 'p2', kiri: 'Mesir', kanan: 'Kairo' },
    ],
    bobot: 2,
  },
  {
    id: 'q5',
    tipe: 'URAIAN',
    pertanyaan: 'Jelaskan fotosintesis',
    bobot: 3,
  },
];

test('deterministic shuffle respects seed and option presence', () => {
  const r1 = generateQuestionAndOptionOrders(sampleQuestions, 5, true, true, 'siswa-1');
  const r2 = generateQuestionAndOptionOrders(sampleQuestions, 5, true, true, 'siswa-1');
  assert.deepEqual(r1, r2);
  assert.equal(r1.questionOrder.length, 5);
  assert.equal(r1.optionOrders.q1.length, 4);
});

test('calculates auto and manual essay scores accurately', () => {
  const order = sampleQuestions.map((q) => q.id);
  const answers = {
    q1: { pg: 'B' as const },
    q2: { kompleks: ['A' as const, 'C' as const] },
    q3: { benarSalah: 'BENAR' as const },
    q4: { menjodohkan: { p1: 'Tokyo', p2: 'Kairo' } },
    q5: { uraian: 'Proses tumbuhan membuat makanan dengan cahaya matahari.' },
  };

  const beforeEssay = calculateSessionScore(sampleQuestions, order, answers);
  assert.equal(beforeEssay.skorOtomatis, 70);
  assert.equal(beforeEssay.perluKoreksiEsai, true);
  assert.equal(beforeEssay.answeredCount, 5);

  const afterEssay = calculateSessionScore(sampleQuestions, order, answers, { q5: 3 });
  assert.equal(afterEssay.nilaiAkhir, 100);
  assert.equal(afterEssay.perluKoreksiEsai, false);
});

test('computes item difficulty categories correctly', () => {
  const sessions: ExamSession[] = [
    {
      id: 's1',
      scheduleId: 'sch1',
      scheduleJudul: 'UTS',
      mapelNama: 'MTK',
      namaSiswa: 'Ahmad',
      noPeserta: '001',
      kelasId: 'k1',
      kelasNama: 'X IPA 1',
      status: 'Selesai',
      startedAt: 1000,
      extraMinutes: 0,
      currentQuestionIndex: 0,
      totalQuestions: 2,
      answeredCount: 2,
      questionOrder: ['q1', 'q3'],
      optionOrders: {},
      answers: {
        q1: { pg: 'B' },
        q3: { benarSalah: 'SALAH' },
      },
      tabViolations: 0,
      violationLogs: [],
      skorOtomatis: 50,
      skorManual: {},
      nilaiAkhir: 50,
      perluKoreksiEsai: false,
      lastHeartbeat: 1000,
      cameraActive: false,
      connectionState: 'online',
    },
  ];
  const analysis = analyzeExamItems([sampleQuestions[0], sampleQuestions[2]], sessions);
  assert.equal(analysis[0].kategori, 'Mudah');
  assert.equal(analysis[1].kategori, 'Sukar');
});

test('resolveSessionScore recovers missing scores from answers when bank exists and preserves orphan scores', () => {
  const bank: QuestionBank = {
    id: 'b1',
    judul: 'Bank Test',
    mapelId: 'm1',
    mapelNama: 'MTK',
    tingkat: 'XII',
    guruId: 'g1',
    guruNama: 'Guru',
    questions: [
      { ...sampleQuestions[0], kunciPG: 'b' as unknown as 'B' },
      sampleQuestions[2],
    ],
    updatedAt: 1,
  };

  const staleZeroSession: ExamSession = {
    id: 's_stale',
    scheduleId: 'sch1',
    scheduleJudul: 'UTS',
    mapelNama: 'MTK',
    namaSiswa: 'Budi',
    noPeserta: '002',
    kelasId: 'k1',
    kelasNama: 'XII IPA 1',
    status: 'Selesai',
    startedAt: 1000,
    extraMinutes: 0,
    currentQuestionIndex: 0,
    totalQuestions: 2,
    answeredCount: 0,
    questionOrder: ['q1', 'q3'],
    optionOrders: {},
    answers: {
      q1: { pg: 'B' },
      q3: { benarSalah: 'BENAR' },
    },
    tabViolations: 0,
    violationLogs: [],
    skorOtomatis: 0,
    skorManual: {},
    nilaiAkhir: 0,
    perluKoreksiEsai: false,
    lastHeartbeat: 1000,
    cameraActive: false,
    connectionState: 'online',
  };

  const resolved = resolveSessionScore(staleZeroSession, bank);
  assert.equal(resolved.nilaiAkhir, 100);
  assert.equal(resolved.skorOtomatis, 100);
  assert.equal(resolved.answeredCount, 2);
  assert.equal(resolved.needsSyncUpdate, true);

  // Orphan session without bank keeps stored score (never zeroes out)
  const orphanResolved = resolveSessionScore({ ...staleZeroSession, nilaiAkhir: 75, skorOtomatis: 75 }, null);
  assert.equal(orphanResolved.nilaiAkhir, 75);
  assert.equal(orphanResolved.needsSyncUpdate, false);
});
