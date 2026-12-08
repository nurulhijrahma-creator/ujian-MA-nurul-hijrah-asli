import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areSyncScopesEqual,
  compactSnapshotForLocalStorage,
  paginateItems,
  resolveSyncSubscriptions,
  runInChunks,
  selectActivePeerSessionIds,
  shouldBroadcastGlobalEvent,
  type CompactableLocalSnapshot,
} from './syncOptimization';

test('resolveSyncSubscriptions scopes landing, student, and admin views minimally', () => {
  const landing = resolveSyncSubscriptions({ route: 'landing' });
  assert.equal(landing.listenUsers, false);
  assert.equal(landing.listenAllSessions, false);
  assert.equal(landing.listenAllBanks, false);
  assert.equal(landing.listenSurveillance, false);
  assert.equal(landing.listenAllSchedules, true);
  assert.equal(landing.listenSettings, true);

  const studentLogin = resolveSyncSubscriptions({
    route: 'student_login',
    bankId: 'bank_1',
  });
  assert.equal(studentLogin.listenUsers, false);
  assert.equal(studentLogin.listenAllSessions, false);
  assert.equal(studentLogin.listenAllBanks, false);
  assert.equal(studentLogin.targetBankId, 'bank_1');
  assert.equal(studentLogin.listenClasses, true);
  assert.equal(studentLogin.listenAllSchedules, true);

  const studentExam = resolveSyncSubscriptions({
    route: 'student_exam',
    sessionId: 'ses_1',
    scheduleId: 'sch_1',
    bankId: 'bank_1',
  });
  assert.equal(studentExam.listenUsers, false);
  assert.equal(studentExam.listenAllSessions, false);
  assert.equal(studentExam.targetSessionId, 'ses_1');
  assert.equal(studentExam.targetScheduleId, 'sch_1');
  assert.equal(studentExam.targetBankId, 'bank_1');
  assert.equal(studentExam.feedbackSessionId, 'ses_1');
  assert.equal(studentExam.webrtcSessionId, 'ses_1');
  assert.equal(studentExam.listenSurveillance, false);

  const adminPortal = resolveSyncSubscriptions({ route: 'admin_portal' });
  assert.equal(adminPortal.listenUsers, true);
  assert.equal(adminPortal.listenAllSessions, true);
  assert.equal(adminPortal.listenAllBanks, true);
  assert.equal(adminPortal.listenSurveillance, true);
});

test('areSyncScopesEqual detects scope changes accurately', () => {
  assert.equal(
    areSyncScopesEqual(
      { route: 'student_exam', sessionId: 's1', scheduleId: 'sch1', bankId: 'b1' },
      { route: 'student_exam', sessionId: 's1', scheduleId: 'sch1', bankId: 'b1' }
    ),
    true
  );
  assert.equal(
    areSyncScopesEqual(
      { route: 'student_exam', sessionId: 's1', scheduleId: 'sch1', bankId: 'b1' },
      { route: 'student_exam', sessionId: 's1', scheduleId: 'sch1', bankId: 'b2' }
    ),
    false
  );
});

test('shouldBroadcastGlobalEvent blocks student write hotspot on global_broadcast', () => {
  assert.equal(shouldBroadcastGlobalEvent('session_control', 'student'), false);
  assert.equal(shouldBroadcastGlobalEvent('feedback_update', 'student'), false);
  assert.equal(shouldBroadcastGlobalEvent('session_control', 'admin'), true);
  assert.equal(shouldBroadcastGlobalEvent('schedule_update', 'admin'), true);
});

test('compactSnapshotForLocalStorage strips heavy base64 surveillance in online mode and obeys maxBytes', () => {
  const bigDataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(250_000);
  const snap: CompactableLocalSnapshot = {
    users: [],
    subjects: [],
    classes: [],
    students: [],
    banks: [],
    schedules: [],
    sessions: [
      {
        id: 's1',
        scheduleId: 'sch1',
        scheduleJudul: 'UAS',
        mapelNama: 'Fiqih',
        namaSiswa: 'Ahmad',
        noPeserta: 'NH-01',
        kelasId: 'k1',
        kelasNama: 'XII',
        status: 'Mengerjakan',
        startedAt: 1,
        extraMinutes: 0,
        currentQuestionIndex: 0,
        totalQuestions: 10,
        answeredCount: 0,
        questionOrder: [],
        optionOrders: {},
        answers: {},
        tabViolations: 0,
        violationLogs: [],
        skorOtomatis: 0,
        skorManual: {},
        nilaiAkhir: 0,
        perluKoreksiEsai: false,
        lastHeartbeat: 1,
        cameraActive: false,
        connectionState: 'online',
        lastSnapshotUrl: bigDataUrl,
      },
    ],
    feedbacks: [],
    surveillance: [
      {
        id: 'sur1',
        sessionId: 's1',
        scheduleId: 'sch1',
        namaSiswa: 'Ahmad',
        noPeserta: 'NH-01',
        kelasNama: 'XII',
        mediaType: 'snapshot',
        reason: 'Auto',
        url: bigDataUrl,
        sizeBytes: 250000,
        createdAt: 100,
      },
    ],
    webrtcSignals: [
      {
        id: 's1',
        sessionId: 's1',
        scheduleId: 'sch1',
        studentCandidates: [],
        proctorCandidates: [],
        updatedAt: 100,
      },
    ],
    sheetsConfig: { webhookUrl: '', autoSyncOnSubmit: false },
    syncVersion: 1,
  };

  const onlineCompact = compactSnapshotForLocalStorage(snap, {
    preserveMediaForLocalMode: false,
    maxBytes: 50_000,
  });
  assert.equal(onlineCompact.surveillance.length, 0);
  assert.equal(onlineCompact.webrtcSignals.length, 0);
  assert.equal(onlineCompact.sessions[0].lastSnapshotUrl, undefined);

  const localCompact = compactSnapshotForLocalStorage(snap, {
    preserveMediaForLocalMode: true,
    maxBytes: 2_000_000,
  });
  assert.equal(localCompact.surveillance.length, 1);
  assert.equal(localCompact.webrtcSignals.length, 1);
});

test('paginateItems clamps pages and slices deterministically', () => {
  const list = Array.from({ length: 53 }, (_, i) => i + 1);
  const p1 = paginateItems(list, 1, 24);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.items.length, 24);
  assert.equal(p1.startIndex, 0);
  assert.equal(p1.endIndex, 24);

  const p3 = paginateItems(list, 99, 24);
  assert.equal(p3.page, 3);
  assert.equal(p3.items.length, 5);
  assert.equal(p3.startIndex, 48);
  assert.equal(p3.endIndex, 53);

  const empty = paginateItems([], 2, 24);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.page, 1);
  assert.equal(empty.items.length, 0);
});

test('selectActivePeerSessionIds limits active WebRTC peers to visible page and maxPeers', () => {
  const visible = ['s1', 's2', 's3', 's4', 's5'];
  const offered = new Set(['s2', 's3', 's4', 's5', 's99']);
  const selected = selectActivePeerSessionIds(visible, offered, 2);
  assert.deepEqual(selected, ['s2', 's3']);
});

test('runInChunks processes all items in order with bounded concurrency', async () => {
  const order: number[] = [];
  await runInChunks([1, 2, 3, 4, 5], 2, async (n) => {
    order.push(n);
  });
  assert.deepEqual(order, [1, 2, 3, 4, 5]);
});
