import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLeaveReason, shouldSoundExamAlarm, type ExamActivitySnapshot } from './examAlarm.ts';

function makeSnapshot(overrides: Partial<ExamActivitySnapshot> = {}): ExamActivitySnapshot {
  return {
    examStatus: 'Mengerjakan',
    isHidden: false,
    hasFocus: true,
    wasFullscreen: false,
    isFullscreen: false,
    ...overrides,
  };
}

test('alarm stays OFF while student is focused inside active exam', () => {
  const snap = makeSnapshot();
  assert.equal(shouldSoundExamAlarm(snap), false);
  assert.equal(resolveLeaveReason(snap), null);
});

test('alarm turns ON when tab or app is hidden', () => {
  const snap = makeSnapshot({ isHidden: true });
  assert.equal(shouldSoundExamAlarm(snap), true);
  assert.equal(
    resolveLeaveReason(snap),
    'Keluar dari halaman ujian / menggunakan aplikasi lain'
  );
});

test('alarm turns ON when window loses focus to another app or split-screen', () => {
  const snap = makeSnapshot({ hasFocus: false });
  assert.equal(shouldSoundExamAlarm(snap), true);
  assert.equal(
    resolveLeaveReason(snap),
    'Fokus berpindah ke jendela atau aplikasi lain'
  );
});

test('alarm automatically turns OFF on return and turns ON again on every subsequent exit', () => {
  const states: ExamActivitySnapshot[] = [
    makeSnapshot({ isHidden: false, hasFocus: true }), // initial active
    makeSnapshot({ isHidden: true, hasFocus: false }), // exit #1 (switch app)
    makeSnapshot({ isHidden: false, hasFocus: true }), // return #1 -> auto off
    makeSnapshot({ isHidden: false, hasFocus: false }), // exit #2 (blur / split window)
    makeSnapshot({ isHidden: false, hasFocus: true }), // return #2 -> auto off
    makeSnapshot({ isHidden: true, hasFocus: false }), // exit #3 (minimize / another app)
    makeSnapshot({ isHidden: false, hasFocus: true }), // return #3 -> auto off
  ];

  const results = states.map((state) => shouldSoundExamAlarm(state));
  assert.deepEqual(results, [false, true, false, true, false, true, false]);
});

test('alarm triggers on fullscreen exit and stops when fullscreen is restored', () => {
  const exited = makeSnapshot({ wasFullscreen: true, isFullscreen: false });
  assert.equal(shouldSoundExamAlarm(exited), true);
  assert.equal(resolveLeaveReason(exited), 'Keluar dari mode layar penuh (fullscreen)');

  const restored = makeSnapshot({ wasFullscreen: true, isFullscreen: true });
  assert.equal(shouldSoundExamAlarm(restored), false);
  assert.equal(resolveLeaveReason(restored), null);
});

test('alarm never turns ON once exam is finished or locked', () => {
  assert.equal(
    shouldSoundExamAlarm(makeSnapshot({ examStatus: 'Selesai', isHidden: true, hasFocus: false })),
    false
  );
  assert.equal(
    shouldSoundExamAlarm(makeSnapshot({ examStatus: 'Dikeluarkan', isHidden: true, hasFocus: false })),
    false
  );
});
