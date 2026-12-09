import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeVolumeTamperReason,
  evaluatePreExamVolumeGate,
  evaluateVolumeTamperEvent,
  isHardwareMuteKey,
  isHardwareVolumeLowerOrMuteKey,
  isMediaVolumeCompromised,
} from './volumeGuard';

describe('volumeGuard pure rules', () => {
  it('detects hardware volume down and mute keys across key and code names', () => {
    assert.equal(isHardwareVolumeLowerOrMuteKey('AudioVolumeDown'), true);
    assert.equal(isHardwareVolumeLowerOrMuteKey('AudioVolumeMute'), true);
    assert.equal(isHardwareVolumeLowerOrMuteKey(undefined, 'VolumeDown'), true);
    assert.equal(isHardwareVolumeLowerOrMuteKey(undefined, 'VolumeMute'), true);
    assert.equal(isHardwareVolumeLowerOrMuteKey('AudioVolumeUp'), false);
    assert.equal(isHardwareVolumeLowerOrMuteKey('Enter'), false);

    assert.equal(isHardwareMuteKey('AudioVolumeMute'), true);
    assert.equal(isHardwareMuteKey('AudioVolumeDown'), false);
  });

  it('detects muted or lowered media state accurately', () => {
    assert.equal(
      isMediaVolumeCompromised({ volume: 1.0, muted: false, audioContextState: 'running' }),
      false
    );
    assert.equal(
      isMediaVolumeCompromised({ volume: 0.99, muted: false, audioContextState: 'running' }),
      false
    );
    assert.equal(
      isMediaVolumeCompromised({ volume: 0.75, muted: false, audioContextState: 'running' }),
      true
    );
    assert.equal(
      isMediaVolumeCompromised({ volume: 1.0, muted: true, audioContextState: 'running' }),
      true
    );
    assert.equal(
      isMediaVolumeCompromised({
        volume: 1.0,
        muted: false,
        audioContextState: 'suspended',
        requireRunningContext: true,
      }),
      true
    );
  });

  it('blocks pre-exam entry unless audio is calibrated, unmuted at 100%, and confirmed', () => {
    assert.equal(
      evaluatePreExamVolumeGate({
        calibrated: false,
        userConfirmedMax: false,
        volume: 1.0,
        muted: false,
        audioContextState: 'running',
      }).allowed,
      false
    );

    assert.equal(
      evaluatePreExamVolumeGate({
        calibrated: true,
        userConfirmedMax: false,
        volume: 1.0,
        muted: false,
        audioContextState: 'running',
      }).allowed,
      false
    );

    assert.equal(
      evaluatePreExamVolumeGate({
        calibrated: true,
        userConfirmedMax: true,
        volume: 0.5,
        muted: false,
        audioContextState: 'running',
      }).allowed,
      false
    );

    assert.equal(
      evaluatePreExamVolumeGate({
        calibrated: true,
        userConfirmedMax: true,
        volume: 1.0,
        muted: true,
        audioContextState: 'running',
      }).allowed,
      false
    );

    assert.deepEqual(
      evaluatePreExamVolumeGate({
        calibrated: true,
        userConfirmedMax: true,
        volume: 1.0,
        muted: false,
        audioContextState: 'running',
      }),
      { allowed: true }
    );
  });

  it('evaluates live volume tamper events with cooldown and status checks', () => {
    const first = evaluateVolumeTamperEvent({
      examStatus: 'Mengerjakan',
      source: 'hardware_key',
      detail: 'AudioVolumeDown',
      currentVolumeViolations: 0,
      lastRecordedAt: 0,
      now: 10_000,
    });
    assert.equal(first.shouldTriggerAlarm, true);
    assert.equal(first.shouldRecordViolation, true);
    assert.equal(first.nextVolumeViolations, 1);
    assert.ok(first.logEntry?.reason.includes('Alarm Volume (1x)'));

    // Within cooldown: alarm remains active, no duplicate log spam
    const spam = evaluateVolumeTamperEvent({
      examStatus: 'Mengerjakan',
      source: 'media_volume_lowered',
      detail: '35%',
      currentVolumeViolations: 1,
      lastRecordedAt: 10_000,
      now: 11_000,
    });
    assert.equal(spam.shouldTriggerAlarm, true);
    assert.equal(spam.shouldRecordViolation, false);
    assert.equal(spam.nextVolumeViolations, 1);

    // After cooldown: increments and logs again
    const second = evaluateVolumeTamperEvent({
      examStatus: 'Mengerjakan',
      source: 'media_muted',
      currentVolumeViolations: 1,
      lastRecordedAt: 10_000,
      now: 13_000,
    });
    assert.equal(second.shouldTriggerAlarm, true);
    assert.equal(second.shouldRecordViolation, true);
    assert.equal(second.nextVolumeViolations, 2);
    assert.equal(
      describeVolumeTamperReason('audio_context_suspended'),
      'Keluaran audio browser dijeda atau disenyapkan saat ujian berlangsung'
    );

    // Finished exam ignores volume tamper
    const finished = evaluateVolumeTamperEvent({
      examStatus: 'Selesai',
      source: 'media_muted',
      currentVolumeViolations: 2,
      lastRecordedAt: 13_000,
      now: 20_000,
    });
    assert.equal(finished.shouldTriggerAlarm, false);
    assert.equal(finished.shouldRecordViolation, false);
  });
});
