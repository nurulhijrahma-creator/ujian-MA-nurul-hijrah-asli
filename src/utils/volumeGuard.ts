import type { ViolationLog } from '../types';

export const MIN_REQUIRED_MEDIA_VOLUME = 0.99;
export const VOLUME_TAMPER_COOLDOWN_MS = 2500;

export type VolumeTamperSource =
  | 'hardware_key'
  | 'media_muted'
  | 'media_volume_lowered'
  | 'audio_context_suspended';

const HARDWARE_LOWER_OR_MUTE_KEYS = new Set([
  'audiovolumedown',
  'volumedown',
  'audiovolumemute',
  'volumemute',
]);

export function isHardwareVolumeLowerOrMuteKey(key?: string, code?: string): boolean {
  const normalizedKey = (key ?? '').trim().toLowerCase();
  const normalizedCode = (code ?? '').trim().toLowerCase();
  return (
    HARDWARE_LOWER_OR_MUTE_KEYS.has(normalizedKey) ||
    HARDWARE_LOWER_OR_MUTE_KEYS.has(normalizedCode)
  );
}

export function isHardwareMuteKey(key?: string, code?: string): boolean {
  const normalizedKey = (key ?? '').trim().toLowerCase();
  const normalizedCode = (code ?? '').trim().toLowerCase();
  return (
    normalizedKey === 'audiovolumemute' ||
    normalizedKey === 'volumemute' ||
    normalizedCode === 'audiovolumemute' ||
    normalizedCode === 'volumemute'
  );
}

export function isMediaVolumeCompromised(input: {
  volume: number;
  muted: boolean;
  audioContextState?: AudioContextState | 'unsupported';
  requireRunningContext?: boolean;
}): boolean {
  if (input.muted) return true;
  if (!Number.isFinite(input.volume) || input.volume < MIN_REQUIRED_MEDIA_VOLUME) {
    return true;
  }
  if (
    input.requireRunningContext &&
    input.audioContextState &&
    input.audioContextState !== 'unsupported' &&
    input.audioContextState !== 'running'
  ) {
    return true;
  }
  return false;
}

export interface VolumeGateCheckInput {
  calibrated: boolean;
  userConfirmedMax: boolean;
  volume: number;
  muted: boolean;
  audioContextState?: AudioContextState | 'unsupported';
}

export interface VolumeGateCheckResult {
  allowed: boolean;
  reason?: string;
}

export function evaluatePreExamVolumeGate(input: VolumeGateCheckInput): VolumeGateCheckResult {
  if (input.muted) {
    return {
      allowed: false,
      reason:
        'Audio perangkat terdeteksi disenyapkan (mute). Matikan mode senyap dan naikkan volume ke MAKSIMAL (100%) terlebih dahulu.',
    };
  }
  if (!Number.isFinite(input.volume) || input.volume < MIN_REQUIRED_MEDIA_VOLUME) {
    return {
      allowed: false,
      reason:
        'Volume audio belum maksimal (100%). Naikkan volume ke maksimal lalu tekan "Tes & Aktifkan Audio Maksimal".',
    };
  }
  if (!input.calibrated) {
    return {
      allowed: false,
      reason:
        'Wajib menekan tombol "Tes & Aktifkan Audio Maksimal (100%)" untuk memastikan suara alarm dan pengawas terdengar jelas sebelum ujian dimulai.',
    };
  }
  if (
    input.audioContextState &&
    input.audioContextState !== 'unsupported' &&
    input.audioContextState !== 'running'
  ) {
    return {
      allowed: false,
      reason:
        'Sistem audio browser masih tertahan/senyap. Tekan tombol "Tes & Aktifkan Audio Maksimal (100%)" sekali lagi.',
    };
  }
  if (!input.userConfirmedMax) {
    return {
      allowed: false,
      reason:
        'Centang pernyataan bahwa volume perangkat sudah dinaikkan ke MAKSIMAL (100%) dan tidak disenyapkan sebelum masuk ujian.',
    };
  }
  return { allowed: true };
}

export function describeVolumeTamperReason(source: VolumeTamperSource, detail?: string): string {
  switch (source) {
    case 'hardware_key':
      return detail
        ? `Siswa menekan tombol mengecilkan/mensenyapkan volume (${detail})`
        : 'Siswa menekan tombol untuk mengecilkan atau mensenyapkan volume perangkat';
    case 'media_muted':
      return 'Audio ujian terdeteksi disenyapkan (mute) saat ujian berlangsung';
    case 'media_volume_lowered':
      return detail
        ? `Volume audio diturunkan saat ujian (${detail})`
        : 'Volume audio ujian terdeteksi dikecilkan saat ujian berlangsung';
    case 'audio_context_suspended':
      return 'Keluaran audio browser dijeda atau disenyapkan saat ujian berlangsung';
  }
}

export interface EvaluateVolumeTamperInput {
  examStatus: 'Mengerjakan' | 'Selesai' | 'Dikeluarkan';
  source: VolumeTamperSource;
  detail?: string;
  currentVolumeViolations: number;
  lastRecordedAt: number;
  now: number;
  cooldownMs?: number;
}

export interface EvaluateVolumeTamperOutput {
  shouldTriggerAlarm: boolean;
  shouldRecordViolation: boolean;
  nextVolumeViolations: number;
  nextLastRecordedAt: number;
  reason: string;
  logEntry?: ViolationLog;
}

export function evaluateVolumeTamperEvent(
  input: EvaluateVolumeTamperInput
): EvaluateVolumeTamperOutput {
  const reason = describeVolumeTamperReason(input.source, input.detail);
  if (input.examStatus !== 'Mengerjakan') {
    return {
      shouldTriggerAlarm: false,
      shouldRecordViolation: false,
      nextVolumeViolations: input.currentVolumeViolations,
      nextLastRecordedAt: input.lastRecordedAt,
      reason,
    };
  }

  const cooldown = input.cooldownMs ?? VOLUME_TAMPER_COOLDOWN_MS;
  const canRecord = input.lastRecordedAt <= 0 || input.now - input.lastRecordedAt >= cooldown;

  if (!canRecord) {
    return {
      shouldTriggerAlarm: true,
      shouldRecordViolation: false,
      nextVolumeViolations: input.currentVolumeViolations,
      nextLastRecordedAt: input.lastRecordedAt,
      reason,
    };
  }

  const nextVolumeViolations = Math.max(0, input.currentVolumeViolations) + 1;
  return {
    shouldTriggerAlarm: true,
    shouldRecordViolation: true,
    nextVolumeViolations,
    nextLastRecordedAt: input.now,
    reason,
    logEntry: {
      timestamp: input.now,
      reason: `Alarm Volume (${nextVolumeViolations}x): ${reason}`,
    },
  };
}
