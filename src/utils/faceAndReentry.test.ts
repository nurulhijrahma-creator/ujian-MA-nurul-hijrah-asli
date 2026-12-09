import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_REENTRY_LOGS,
  buildReentryAttemptPatch,
  normalizeReentryLogs,
} from './reentryTracking';
import {
  FACE_MISSING_STREAK_THRESHOLD,
  MAX_FACE_VIOLATION_TOLERANCE,
  analyzeFaceFramePixels,
  evaluateFaceMissingStreak,
} from './faceDetection';
import { canApplySessionPatch } from './sessionLifecycle';
import { clampAlarmVolumeBoost, setExamAudioVolumeBoost, getExamAudioVolumeBoost } from '../services/alarmAudioService';
import type { ExamSession } from '../types';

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
    status: 'Selesai',
    startedAt: 1000,
    extraMinutes: 0,
    currentQuestionIndex: 0,
    totalQuestions: 10,
    answeredCount: 10,
    questionOrder: ['q1', 'q2'],
    optionOrders: {},
    answers: {},
    tabViolations: 0,
    violationLogs: [],
    skorOtomatis: 80,
    skorManual: {},
    nilaiAkhir: 80,
    perluKoreksiEsai: false,
    lastHeartbeat: 2000,
    cameraActive: false,
    connectionState: 'online',
    ...overrides,
  };
}

function makeSyntheticFrame(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = fill(x, y);
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

test('buildReentryAttemptPatch increments counter, records reason, and caps history at 20 entries', () => {
  const s0 = makeSession({ status: 'Selesai' });
  const p1 = buildReentryAttemptPatch(s0, 10_000, 'Ahmad Fauzi');
  assert.equal(p1.reentryAttempts, 1);
  assert.equal(p1.lastReentryAttemptAt, 10_000);
  assert.equal(p1.reentryLogs?.length, 1);
  assert.match(p1.reentryLogs![0].reason, /ke-1/);
  assert.match(p1.reentryLogs![0].reason, /sudah selesai/);

  const p2 = buildReentryAttemptPatch(
    { ...s0, status: 'Dikeluarkan', ...p1 },
    20_000,
    'Ahmad Fauzi'
  );
  assert.equal(p2.reentryAttempts, 2);
  assert.equal(p2.reentryLogs?.length, 2);
  assert.match(p2.reentryLogs![1].reason, /ke-2/);
  assert.match(p2.reentryLogs![1].reason, /sudah dikeluarkan/);

  // Cap at MAX_REENTRY_LOGS (20)
  let rolling: ExamSession = makeSession({ status: 'Selesai' });
  for (let i = 1; i <= MAX_REENTRY_LOGS + 5; i += 1) {
    const patch = buildReentryAttemptPatch(rolling, 1000 + i);
    rolling = { ...rolling, ...patch };
  }
  assert.equal(rolling.reentryAttempts, MAX_REENTRY_LOGS + 5);
  assert.equal(rolling.reentryLogs?.length, MAX_REENTRY_LOGS);
  assert.equal(normalizeReentryLogs('invalid').length, 0);
});

test('canApplySessionPatch allows reentry tracking on finalized sessions while blocking active-only patches', () => {
  const finished = makeSession({ status: 'Selesai' });
  const locked = makeSession({ status: 'Dikeluarkan' });

  const reentryPatch = buildReentryAttemptPatch(finished, 50_000, 'Ahmad');
  assert.equal(canApplySessionPatch(finished, reentryPatch), true);
  assert.equal(canApplySessionPatch(locked, reentryPatch), true);

  // Active-only telemetry/progress must remain blocked after finish
  assert.equal(
    canApplySessionPatch(finished, { faceViolations: 3, faceVisible: false, lastHeartbeat: 99_999 }),
    false
  );
  assert.equal(canApplySessionPatch(finished, { remoteVolumeBoost: 3.0 }), false);
});

test('analyzeFaceFramePixels detects synthetic face with features and rejects dark/blank/non-skin frames', () => {
  const W = 64;
  const H = 48;

  // 1. Dark / covered camera lens
  const darkFrame = makeSyntheticFrame(W, H, () => [4, 4, 4]);
  const darkRes = analyzeFaceFramePixels(darkFrame, W, H);
  assert.equal(darkRes.faceDetected, false);

  // 2. Uniform blank wall
  const blankWall = makeSyntheticFrame(W, H, () => [210, 212, 215]);
  const blankRes = analyzeFaceFramePixels(blankWall, W, H);
  assert.equal(blankRes.faceDetected, false);

  // 3. Textured non-skin green/gray scene (e.g. ceiling fan / curtains, no human face)
  const nonSkin = makeSyntheticFrame(W, H, (x, y) =>
    (x + y) % 4 === 0 ? [50, 140, 80] : [180, 210, 195]
  );
  const nonSkinRes = analyzeFaceFramePixels(nonSkin, W, H);
  assert.equal(nonSkinRes.faceDetected, false);

  // 4. Synthetic face oval (warm skin tone + dark eyes + mouth features inside center box)
  const faceFrame = makeSyntheticFrame(W, H, (x, y) => {
    const dx = (x - 32) / 14;
    const dy = (y - 24) / 16;
    const insideFace = dx * dx + dy * dy <= 1;
    if (!insideFace) return [225, 228, 232];
    const leftEye = Math.abs(x - 26) <= 2 && Math.abs(y - 19) <= 1;
    const rightEye = Math.abs(x - 38) <= 2 && Math.abs(y - 19) <= 1;
    const mouth = Math.abs(x - 32) <= 5 && Math.abs(y - 31) <= 1;
    if (leftEye || rightEye || mouth) return [38, 28, 24];
    return [218, 168, 134];
  });
  const faceRes = analyzeFaceFramePixels(faceFrame, W, H);
  assert.equal(faceRes.faceDetected, true);
});

test('evaluateFaceMissingStreak enforces 2-check debounce, 50x tolerance, and auto-submit on 51 (> 50)', () => {
  assert.equal(MAX_FACE_VIOLATION_TOLERANCE, 50);
  assert.equal(FACE_MISSING_STREAK_THRESHOLD, 2);

  // First missing frame builds streak without recording violation yet
  const step1 = evaluateFaceMissingStreak({
    faceDetected: false,
    consecutiveMissingChecks: 0,
    currentFaceViolations: 0,
  });
  assert.equal(step1.nextConsecutiveMissing, 1);
  assert.equal(step1.shouldRecordViolation, false);
  assert.equal(step1.nextFaceViolations, 0);

  // Face comes back -> streak resets
  const recovered = evaluateFaceMissingStreak({
    faceDetected: true,
    consecutiveMissingChecks: step1.nextConsecutiveMissing,
    currentFaceViolations: 0,
  });
  assert.equal(recovered.nextConsecutiveMissing, 0);
  assert.equal(recovered.shouldRecordViolation, false);

  // Second consecutive missing frame triggers violation 1/50 (not auto-submitted)
  const warn1 = evaluateFaceMissingStreak({
    faceDetected: false,
    consecutiveMissingChecks: 1,
    currentFaceViolations: 0,
  });
  assert.equal(warn1.shouldRecordViolation, true);
  assert.equal(warn1.nextFaceViolations, 1);
  assert.equal(warn1.remainingTolerance, 49);
  assert.equal(warn1.shouldAutoSubmit, false);

  // At 49 violations -> reaching 50th warning still warns without auto-submit
  const warn50 = evaluateFaceMissingStreak({
    faceDetected: false,
    consecutiveMissingChecks: 1,
    currentFaceViolations: 49,
  });
  assert.equal(warn50.shouldRecordViolation, true);
  assert.equal(warn50.nextFaceViolations, 50);
  assert.equal(warn50.remainingTolerance, 0);
  assert.equal(warn50.shouldAutoSubmit, false);

  // Exceeding 50x (51st missing-face violation) triggers auto-submit
  const exceed51 = evaluateFaceMissingStreak({
    faceDetected: false,
    consecutiveMissingChecks: 1,
    currentFaceViolations: 50,
  });
  assert.equal(exceed51.shouldRecordViolation, true);
  assert.equal(exceed51.nextFaceViolations, 51);
  assert.equal(exceed51.shouldAutoSubmit, true);
});

test('clampAlarmVolumeBoost and setExamAudioVolumeBoost clamp gain safely between 1.0x and 4.0x', () => {
  assert.equal(clampAlarmVolumeBoost(0.2), 1.0);
  assert.equal(clampAlarmVolumeBoost(Number.NaN), 1.0);
  assert.equal(clampAlarmVolumeBoost(2.5), 2.5);
  assert.equal(clampAlarmVolumeBoost(9.0), 4.0);

  assert.equal(setExamAudioVolumeBoost(3.25), 3.25);
  assert.equal(getExamAudioVolumeBoost(), 3.25);
  assert.equal(setExamAudioVolumeBoost(1.0), 1.0);
});
