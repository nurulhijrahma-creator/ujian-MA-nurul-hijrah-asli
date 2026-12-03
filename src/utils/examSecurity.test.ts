import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyExamShortcut,
  isMediaStreamActive,
  readActiveExamLock,
  saveActiveExamLock,
  type ShortcutEventLike,
} from './examSecurity.ts';

function makeKey(overrides: Partial<ShortcutEventLike>): ShortcutEventLike {
  return {
    key: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  };
}

test('classifies DevTools and PrintScreen shortcuts as blocked + violation', () => {
  const f12 = classifyExamShortcut(makeKey({ key: 'F12' }));
  assert.equal(f12.blocked, true);
  assert.equal(f12.recordViolation, true);

  const inspect = classifyExamShortcut(
    makeKey({ key: 'I', ctrlKey: true, shiftKey: true })
  );
  assert.equal(inspect.blocked, true);
  assert.equal(inspect.recordViolation, true);

  const prtsc = classifyExamShortcut(makeKey({ key: 'PrintScreen' }));
  assert.equal(prtsc.blocked, true);
  assert.equal(prtsc.recordViolation, true);
});

test('blocks copy, paste, refresh, and print shortcuts without blocking normal typing', () => {
  assert.equal(classifyExamShortcut(makeKey({ key: 'c', ctrlKey: true })).blocked, true);
  assert.equal(classifyExamShortcut(makeKey({ key: 'v', metaKey: true })).blocked, true);
  assert.equal(classifyExamShortcut(makeKey({ key: 'F5' })).blocked, true);
  assert.equal(classifyExamShortcut(makeKey({ key: 'r', ctrlKey: true })).blocked, true);

  const normalLetter = classifyExamShortcut(makeKey({ key: 'a' }));
  assert.equal(normalLetter.blocked, false);
  assert.equal(normalLetter.recordViolation, false);
});

test('validates live camera streams strictly', () => {
  assert.equal(isMediaStreamActive(null), false);
  assert.equal(
    isMediaStreamActive({ active: true, getVideoTracks: () => [] }),
    false
  );
  assert.equal(
    isMediaStreamActive({
      active: true,
      getVideoTracks: () => [{ readyState: 'ended', enabled: true }],
    }),
    false
  );
  assert.equal(
    isMediaStreamActive({
      active: true,
      getVideoTracks: () => [{ readyState: 'live', enabled: true }],
    }),
    true
  );
});

test('persists and clears active exam lock safely', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  saveActiveExamLock(
    { sessionId: 'ses_1', scheduleId: 'jdw_1', startedAt: 12345 },
    mockStorage
  );
  assert.deepEqual(readActiveExamLock(mockStorage), {
    sessionId: 'ses_1',
    scheduleId: 'jdw_1',
    startedAt: 12345,
  });

  saveActiveExamLock(null, mockStorage);
  assert.equal(readActiveExamLock(mockStorage), null);
});
