import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeProctorWarnings,
  appendProctorWarning,
  areProctorWarningsEqual,
  createProctorWarning,
  getActiveExamSessions,
  getUnreadProctorWarnings,
  mergeProctorWarnings,
  normalizeProctorWarnings,
  summarizeWarningStatus,
} from './proctorWarnings';
import { normalizeSession } from './firestoreNormalizers';
import type { ExamSession } from '../types';

function makeSession(overrides: Partial<ExamSession> = {}): ExamSession {
  return {
    id: 'ses_1',
    scheduleId: 'sch_1',
    scheduleJudul: 'Ujian Matematika',
    mapelNama: 'Matematika',
    namaSiswa: 'Ahmad',
    noPeserta: '2026-001',
    kelasId: 'kls_1',
    kelasNama: 'XII IPA 1',
    status: 'Mengerjakan',
    startedAt: 1000,
    extraMinutes: 0,
    currentQuestionIndex: 0,
    totalQuestions: 10,
    answeredCount: 2,
    questionOrder: [],
    optionOrders: {},
    answers: {},
    tabViolations: 0,
    violationLogs: [],
    proctorWarnings: [],
    skorOtomatis: 0,
    skorManual: {},
    nilaiAkhir: 0,
    perluKoreksiEsai: false,
    lastHeartbeat: 1000,
    cameraActive: true,
    connectionState: 'online',
    ...overrides,
  };
}

test('createProctorWarning trims message and rejects empty strings', () => {
  assert.throws(
    () =>
      createProctorWarning({
        message: '   ',
        senderName: 'Bu Sari',
        senderRole: 'guru',
        scope: 'individual',
      }),
    /wajib diisi/i
  );

  const w = createProctorWarning({
    id: 'w_1',
    message: '  Fokus ke layar ujian  ',
    senderName: 'Bu Sari',
    senderRole: 'guru',
    scope: 'individual',
    now: 5000,
  });

  assert.equal(w.id, 'w_1');
  assert.equal(w.message, 'Fokus ke layar ujian');
  assert.equal(w.senderRole, 'guru');
  assert.equal(w.scope, 'individual');
  assert.equal(w.createdAt, 5000);
  assert.equal(w.acknowledgedAt, undefined);
});

test('mergeProctorWarnings preserves concurrent acknowledgement and new warnings', () => {
  const w1LocalAck = {
    id: 'w1',
    message: 'Teguran 1',
    senderName: 'Admin',
    senderRole: 'super_admin' as const,
    scope: 'individual' as const,
    createdAt: 1000,
    acknowledgedAt: 1500,
  };
  const w1RemoteUnread = {
    id: 'w1',
    message: 'Teguran 1',
    senderName: 'Admin',
    senderRole: 'super_admin' as const,
    scope: 'individual' as const,
    createdAt: 1000,
  };
  const w2Remote = {
    id: 'w2',
    message: 'Teguran 2 (Semua)',
    senderName: 'Admin',
    senderRole: 'super_admin' as const,
    scope: 'broadcast' as const,
    createdAt: 2000,
  };

  const merged = mergeProctorWarnings([w1LocalAck], [w1RemoteUnread, w2Remote]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'w1');
  assert.equal(merged[0].acknowledgedAt, 1500);
  assert.equal(merged[1].id, 'w2');
  assert.equal(merged[1].acknowledgedAt, undefined);
  assert.equal(getUnreadProctorWarnings(merged).length, 1);
  assert.equal(getUnreadProctorWarnings(merged)[0].id, 'w2');
});

test('acknowledgeProctorWarnings marks only targeted unread warnings', () => {
  const w1 = createProctorWarning({
    id: 'w1',
    message: 'Pesan 1',
    senderName: 'Guru A',
    senderRole: 'guru',
    scope: 'individual',
    now: 100,
  });
  const w2 = createProctorWarning({
    id: 'w2',
    message: 'Pesan 2',
    senderName: 'Guru A',
    senderRole: 'guru',
    scope: 'broadcast',
    now: 200,
  });

  const list = appendProctorWarning([w1], w2);
  const acked = acknowledgeProctorWarnings(list, ['w1'], 999);

  assert.equal(acked[0].acknowledgedAt, 999);
  assert.equal(acked[1].acknowledgedAt, undefined);
  assert.equal(areProctorWarningsEqual(list, acked), false);

  const summary = summarizeWarningStatus(acked);
  assert.equal(summary.total, 2);
  assert.equal(summary.unreadCount, 1);
  assert.equal(summary.readCount, 1);
  assert.match(summary.latestStatusLabel, /Belum dibaca \(1\)/);
});

test('getActiveExamSessions filters only students currently taking exam', () => {
  const active = makeSession({ id: 'a1', status: 'Mengerjakan' });
  const done = makeSession({ id: 'd1', status: 'Selesai' });
  const kicked = makeSession({ id: 'k1', status: 'Dikeluarkan' });

  const targets = getActiveExamSessions([active, done, kicked]);
  assert.deepEqual(
    targets.map((s) => s.id),
    ['a1']
  );
});

test('normalizeSession preserves proctorWarnings across Firestore snapshot normalization', () => {
  const normalized = normalizeSession(
    {
      namaSiswa: 'Siti',
      status: 'Mengerjakan',
      proctorWarnings: [
        {
          id: 'w_sync_1',
          message: 'Jangan menoleh kanan kiri',
          senderName: 'Pak Budi',
          senderRole: 'guru',
          scope: 'individual',
          createdAt: 1700000000000,
        },
        {
          id: 'invalid_no_message',
          message: '',
        },
      ],
    },
    'ses_norm_1'
  );

  assert.equal(normalized.proctorWarnings?.length, 1);
  assert.equal(normalized.proctorWarnings?.[0].id, 'w_sync_1');
  assert.equal(normalized.proctorWarnings?.[0].message, 'Jangan menoleh kanan kiri');
  assert.equal(normalized.proctorWarnings?.[0].senderName, 'Pak Budi');
  assert.equal(normalizeProctorWarnings(undefined).length, 0);
});
