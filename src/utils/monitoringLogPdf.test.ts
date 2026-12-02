import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMonitoringLogSummary } from './monitoringLogPdf';
import type { ExamSession } from '../types';

function makeSession(overrides: Partial<ExamSession>): ExamSession {
  return {
    id: 'ses_1',
    scheduleId: 'jdw_1',
    scheduleJudul: 'SAS PAI',
    mapelNama: 'Pendidikan Agama Islam',
    namaSiswa: 'Ahmad',
    noPeserta: 'NH-001',
    kelasId: 'kls_1',
    kelasNama: 'XII IPA 1',
    status: 'Mengerjakan',
    startedAt: 1730000000000,
    extraMinutes: 0,
    currentQuestionIndex: 0,
    totalQuestions: 10,
    answeredCount: 5,
    questionOrder: [],
    optionOrders: {},
    answers: {},
    tabViolations: 0,
    violationLogs: [],
    skorOtomatis: 0,
    skorManual: {},
    nilaiAkhir: 0,
    perluKoreksiEsai: false,
    lastHeartbeat: 1730000000000,
    cameraActive: false,
    connectionState: 'online',
    ...overrides,
  };
}

test('buildMonitoringLogSummary aggregates counts, violations, and sorts by class and name', () => {
  const sessions: ExamSession[] = [
    makeSession({
      id: 's1',
      namaSiswa: 'Zainal',
      noPeserta: 'NH-002',
      kelasNama: 'XI IPS 1',
      status: 'Selesai',
      answeredCount: 10,
      tabViolations: 2,
      violationLogs: [
        { timestamp: 1730000010000, reason: 'Pindah tab / meminimalkan browser' },
        { timestamp: 1730000050000, reason: 'Pindah tab / meminimalkan browser' },
      ],
    }),
    makeSession({
      id: 's2',
      namaSiswa: 'Aisyah',
      noPeserta: 'NH-001',
      kelasNama: 'X IPA 1',
      status: 'Dikeluarkan',
      answeredCount: 4,
      tabViolations: 3,
      violationLogs: [{ timestamp: 1730000090000, reason: 'Melewati batas pelanggaran tab (3x)' }],
    }),
    makeSession({
      id: 's3',
      namaSiswa: 'Budi',
      noPeserta: 'NH-003',
      kelasNama: 'X IPA 1',
      status: 'Mengerjakan',
      answeredCount: 6,
      tabViolations: 0,
    }),
  ];

  const summary = buildMonitoringLogSummary(sessions, 'SAS PAI', 1730000100000);
  assert.equal(summary.totalStudents, 3);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.finishedCount, 1);
  assert.equal(summary.lockedCount, 1);
  assert.equal(summary.totalViolations, 5);
  assert.equal(summary.studentsWithViolations, 2);
  assert.equal(summary.rows[0].namaSiswa, 'Aisyah');
  assert.equal(summary.rows[1].namaSiswa, 'Budi');
  assert.equal(summary.rows[2].namaSiswa, 'Zainal');
  assert.equal(summary.rows[0].violationEntries.length, 1);
});
