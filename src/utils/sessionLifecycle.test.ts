import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPendingOpsToCollection,
  buildCanonicalSessionId,
  canApplySessionPatch,
  deduplicateSessions,
  enqueueCoalescedPendingOp,
  findMatchingStudentSessions,
  normalizeParticipantNumber,
  shouldConfirmProctorReset,
  type PendingWriteOp,
} from './sessionLifecycle';
import { normalizeSession } from './firestoreNormalizers';
import { analyzeExamItems, calculateSessionScore, resolveSessionScore } from './scoring';
import type { ExamSchedule, ExamSession, QuestionBank, QuestionItem } from '../types';

function makeSession(overrides: Partial<ExamSession> = {}): ExamSession {
  return {
    id: 'ses_jdw1_NH001',
    scheduleId: 'jdw1',
    scheduleJudul: 'Ujian Fikih',
    mapelNama: 'Fikih',
    namaSiswa: 'Ahmad Fauzi',
    noPeserta: 'NH-2026-001',
    kelasId: 'kls1',
    kelasNama: 'XII IPA 1',
    status: 'Mengerjakan',
    startedAt: 1000,
    extraMinutes: 0,
    currentQuestionIndex: 0,
    totalQuestions: 10,
    answeredCount: 0,
    questionOrder: ['q1', 'q2'],
    optionOrders: {},
    answers: {},
    tabViolations: 0,
    violationLogs: [],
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

test('normalizeParticipantNumber and buildCanonicalSessionId produce deterministic uppercase IDs', () => {
  assert.equal(normalizeParticipantNumber('  nh-2026-001  '), 'NH-2026-001');
  assert.equal(
    buildCanonicalSessionId('jdw_1', ' nh-2026-001 '),
    buildCanonicalSessionId('jdw_1', 'NH-2026-001')
  );
});

test('findMatchingStudentSessions matches regardless of casing and spacing', () => {
  const s1 = makeSession({ noPeserta: 'NH-2026-001' });
  const s2 = makeSession({ id: 'ses_other', noPeserta: 'NH-2026-002' });
  const matches = findMatchingStudentSessions([s1, s2], 'jdw1', '  nh-2026-001 ');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, s1.id);
});

test('deduplicateSessions prefers finished Selesai/Dikeluarkan session over stale Mengerjakan duplicate', () => {
  const staleActive = makeSession({
    id: 'ses_jdw1_NH001_old',
    status: 'Mengerjakan',
    answeredCount: 5,
    lastHeartbeat: 5000,
  });
  const finished = makeSession({
    id: 'ses_jdw1_NH001_done',
    status: 'Selesai',
    answeredCount: 10,
    nilaiAkhir: 90,
    finishedAt: 4000,
  });
  const otherStudent = makeSession({
    id: 'ses_jdw1_NH002',
    noPeserta: 'NH-2026-002',
    status: 'Mengerjakan',
  });
  const schedules: ExamSchedule[] = [
    {
      id: 'jdw1',
      judul: 'Ujian Fikih',
      mapelId: 'm1',
      mapelNama: 'Fikih',
      kelasIds: ['kls1'],
      bankId: 'b1',
      bankJudul: 'Bank 1',
      jumlahSoal: 10,
      durasiMenit: 60,
      acakSoal: false,
      acakOpsi: false,
      batasPelanggaranTab: 3,
      modeKamera: 'snapshot',
      sesi: 'Sesi 1',
      token: 'NH2026',
      status: 'Aktif',
      kkm: 75,
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  const deduped = deduplicateSessions([staleActive, finished, otherStudent], schedules);
  assert.equal(deduped.length, 2);
  const firstStudent = deduped.find((s) => s.noPeserta === 'NH-2026-001');
  assert.equal(firstStudent?.status, 'Selesai');
  assert.equal(firstStudent?.nilaiAkhir, 90);
});

test('canApplySessionPatch blocks zombie creation and stale post-finish heartbeat overwrites', () => {
  // Deleted / non-existent session must never be recreated by a partial heartbeat
  assert.equal(canApplySessionPatch(undefined, { lastHeartbeat: 9999, cameraActive: true }), false);

  const finished = makeSession({ status: 'Selesai', nilaiAkhir: 85 });
  // Stale heartbeat or snapshot after finish must be blocked
  assert.equal(canApplySessionPatch(finished, { lastHeartbeat: 9999, cameraActive: false }), false);
  assert.equal(
    canApplySessionPatch(finished, { lastSnapshotUrl: 'data:image/jpeg;base64,abc' }),
    false
  );
  // Manual essay grading or final score reconciliation must still be allowed
  assert.equal(
    canApplySessionPatch(finished, {
      skorManual: { q2: 10 },
      nilaiAkhir: 95,
      perluKoreksiEsai: false,
    }),
    true
  );
});

test('enqueueCoalescedPendingOp prevents resurrection after delete and preserves newest state', () => {
  let queue: PendingWriteOp[] = [];
  queue = enqueueCoalescedPendingOp(queue, {
    type: 'set',
    colName: 'cbt_sessions',
    id: 's1',
    data: { id: 's1', status: 'Mengerjakan', nilaiAkhir: 0 },
  });
  queue = enqueueCoalescedPendingOp(queue, {
    type: 'merge',
    colName: 'cbt_sessions',
    id: 's1',
    data: { status: 'Selesai', nilaiAkhir: 88 },
  });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].type, 'set');
  assert.equal((queue[0].data as Record<string, unknown>).status, 'Selesai');
  assert.equal((queue[0].data as Record<string, unknown>).nilaiAkhir, 88);

  // Delete supersedes prior set/merge and blocks subsequent stale merge
  queue = enqueueCoalescedPendingOp(queue, {
    type: 'delete',
    colName: 'cbt_sessions',
    id: 's1',
  });
  queue = enqueueCoalescedPendingOp(queue, {
    type: 'merge',
    colName: 'cbt_sessions',
    id: 's1',
    data: { lastHeartbeat: 12345 },
  });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].type, 'delete');
});

test('applyPendingOpsToCollection keeps newly started local session until server catches up', () => {
  const localNew = makeSession({ id: 'ses_jdw1_NH009', noPeserta: 'NH-2026-009' });
  const queue: PendingWriteOp[] = [
    {
      type: 'set',
      colName: 'cbt_sessions',
      id: localNew.id,
      data: localNew,
    },
  ];
  const remoteSnapshotWithoutNew = [makeSession({ id: 'ses_jdw1_NH001' })];
  const merged = applyPendingOpsToCollection(
    'cbt_sessions',
    remoteSnapshotWithoutNew,
    queue,
    normalizeSession
  );
  assert.equal(merged.length, 2);
  assert.ok(merged.some((s) => s.id === 'ses_jdw1_NH009'));
});

test('shouldConfirmProctorReset never kicks student out when session was not yet confirmed on server or write is pending', () => {
  assert.equal(
    shouldConfirmProctorReset({
      sessionStatus: 'Mengerjakan',
      remoteConfirmed: false,
      hasLiveRemoteSession: false,
      hasPendingSessionWrite: false,
      finishedOnce: false,
    }),
    false
  );
  assert.equal(
    shouldConfirmProctorReset({
      sessionStatus: 'Mengerjakan',
      remoteConfirmed: true,
      hasLiveRemoteSession: false,
      hasPendingSessionWrite: true,
      finishedOnce: false,
    }),
    false
  );
  assert.equal(
    shouldConfirmProctorReset({
      sessionStatus: 'Mengerjakan',
      remoteConfirmed: true,
      hasLiveRemoteSession: false,
      hasPendingSessionWrite: false,
      finishedOnce: false,
    }),
    true
  );
});

test('scoring helpers safely handle malformed or partial sessions lacking questionOrder or answers', () => {
  const questions: QuestionItem[] = [
    {
      id: 'q1',
      tipe: 'PG',
      pertanyaan: '1 + 1 = ?',
      opsi: { A: '1', B: '2', C: '3', D: '4' },
      kunciPG: 'B',
      bobot: 1,
    },
    {
      id: 'q2',
      tipe: 'PG',
      pertanyaan: '2 + 2 = ?',
      opsi: { A: '3', B: '4', C: '5', D: '6' },
      kunciPG: 'B',
      bobot: 1,
    },
  ];
  const bank: QuestionBank = {
    id: 'b1',
    judul: 'Matematika',
    mapelId: 'm1',
    mapelNama: 'Matematika',
    tingkat: 'XII',
    guruId: 'g1',
    guruNama: 'Guru',
    questions,
    updatedAt: 1000,
  };

  const malformed = {
    ...makeSession({ status: 'Selesai', nilaiAkhir: 0, skorOtomatis: 0, answeredCount: 0 }),
    questionOrder: undefined as unknown as string[],
    answers: undefined as unknown as ExamSession['answers'],
    skorManual: undefined as unknown as Record<string, number>,
  };

  const resolvedEmpty = resolveSessionScore(malformed, bank);
  assert.equal(resolvedEmpty.nilaiAkhir, 0);
  assert.equal(resolvedEmpty.answeredCount, 0);

  const partialWithAnswers: ExamSession = {
    ...malformed,
    answers: { q1: { pg: 'B' } },
  };
  const resolvedPartial = resolveSessionScore(partialWithAnswers, bank);
  assert.equal(resolvedPartial.nilaiAkhir, 100);
  assert.equal(resolvedPartial.answeredCount, 1);

  const calc = calculateSessionScore(questions, undefined, undefined, undefined);
  assert.equal(calc.nilaiAkhir, 0);

  const analysis = analyzeExamItems(questions, [malformed, partialWithAnswers]);
  assert.equal(analysis.length, 2);
  assert.equal(analysis[0].attempts, 1);
  assert.equal(analysis[0].correctCount, 1);
});

test('in-flight op coalesced over pendingOps prevents onSnapshot from reverting status or hiding active student', () => {
  const started = makeSession({ id: 'ses_jdw1_NH077', noPeserta: 'NH-2026-077', status: 'Mengerjakan' });
  let effectiveOps: PendingWriteOp[] = [
    { type: 'set', colName: 'cbt_sessions', id: started.id, data: started },
  ];
  const inFlightFinish: PendingWriteOp = {
    type: 'set',
    colName: 'cbt_sessions',
    id: started.id,
    data: { ...started, status: 'Selesai', nilaiAkhir: 95, answeredCount: 2 },
  };
  effectiveOps = enqueueCoalescedPendingOp(effectiveOps, inFlightFinish);

  const merged = applyPendingOpsToCollection(
    'cbt_sessions',
    [started],
    effectiveOps,
    normalizeSession
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, 'Selesai');
  assert.equal(merged[0].nilaiAkhir, 95);
});
