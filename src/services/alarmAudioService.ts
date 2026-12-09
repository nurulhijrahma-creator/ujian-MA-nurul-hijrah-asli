/**
 * Layanan audio alarm darurat bervolume maksimal (Web Audio + HTMLAudio WAV fallback + getar).
 * Dirancang agar langsung menyala sangat keras saat siswa keluar/berpindah aplikasi,
 * dan langsung mati total otomatis saat siswa kembali ke halaman ujian.
 */

import {
  MIN_REQUIRED_MEDIA_VOLUME,
  computeEffectiveTakeoverGain,
  isHardwareVolumeLowerOrMuteKey,
  isMediaVolumeCompromised,
  type VolumeTamperSource,
} from '../utils/volumeGuard';

interface AudioEngineState {
  playing: boolean;
  triggerCount: number;
  volumeBoost: number;
  audioCtx: AudioContext | null;
  masterGain: GainNode | null;
  compressor: DynamicsCompressorNode | null;
  oscPrimary: OscillatorNode | null;
  oscSecondary: OscillatorNode | null;
  sirenTimer: ReturnType<typeof setInterval> | null;
  vibrateTimer: ReturnType<typeof setInterval> | null;
  fallbackAudio: HTMLAudioElement | null;
  fallbackMediaConnected: boolean;
  fallbackWavUrl: string | null;
  monitorAudio: HTMLAudioElement | null;
  monitorWavUrl: string | null;
  internalVolumeWrite: boolean;
}

const state: AudioEngineState = {
  playing: false,
  triggerCount: 0,
  volumeBoost: 1.0,
  audioCtx: null,
  masterGain: null,
  compressor: null,
  oscPrimary: null,
  oscSecondary: null,
  sirenTimer: null,
  vibrateTimer: null,
  fallbackAudio: null,
  fallbackMediaConnected: false,
  fallbackWavUrl: null,
  monitorAudio: null,
  monitorWavUrl: null,
  internalVolumeWrite: false,
};

export interface AudioGuardSnapshot {
  volume: number;
  muted: boolean;
  audioContextState: AudioContextState | 'unsupported';
}

export function clampAlarmVolumeBoost(value: number): number {
  if (!Number.isFinite(value)) return 1.0;
  return Math.round(Math.min(4.0, Math.max(1.0, value)) * 100) / 100;
}

export function getExamAudioVolumeBoost(): number {
  return state.volumeBoost;
}

export function setExamAudioVolumeBoost(boost: number): number {
  const next = clampAlarmVolumeBoost(boost);
  state.volumeBoost = next;
  if (state.audioCtx && state.masterGain) {
    try {
      state.masterGain.gain.setTargetAtTime(next, state.audioCtx.currentTime, 0.02);
    } catch {
      // ignore in headless/unready audio context
    }
  }
  return next;
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function ensureAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!state.audioCtx || state.audioCtx.state === 'closed') {
    state.audioCtx = new Ctor();
    state.compressor = null;
    state.masterGain = null;
    state.fallbackMediaConnected = false;
  }
  if (!state.compressor || !state.masterGain) {
    const compressor = state.audioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, state.audioCtx.currentTime);
    compressor.knee.setValueAtTime(10, state.audioCtx.currentTime);
    compressor.ratio.setValueAtTime(14, state.audioCtx.currentTime);
    compressor.attack.setValueAtTime(0.002, state.audioCtx.currentTime);
    compressor.release.setValueAtTime(0.08, state.audioCtx.currentTime);

    const masterGain = state.audioCtx.createGain();
    masterGain.gain.setValueAtTime(state.volumeBoost, state.audioCtx.currentTime);

    compressor.connect(masterGain);
    masterGain.connect(state.audioCtx.destination);

    state.compressor = compressor;
    state.masterGain = masterGain;
  }
  return state.audioCtx;
}

/**
 * Membuat WAV PCM 16-bit sirine darurat dua-nada secara offline di memori
 * untuk memastikan audio tetap berbunyi keras pada browser yang menahan oscillator.
 */
function buildLoudSirenWavDataUrl(): string {
  const sampleRate = 22050;
  const durationSec = 0.8;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let phase1 = 0;
  let phase2 = 0;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    // Alternates rapidly between 920 Hz and 1420 Hz emergency siren frequencies
    const highPhase = Math.floor(t / 0.2) % 2 === 0;
    const f1 = highPhase ? 1420 : 920;
    const f2 = highPhase ? 710 : 1240;
    phase1 += (2 * Math.PI * f1) / sampleRate;
    phase2 += (2 * Math.PI * f2) / sampleRate;

    // Clipped rich waveform for maximum perceived loudness without harsh wrap distortion
    const raw = 0.65 * Math.tanh(2.4 * Math.sin(phase1)) + 0.35 * (Math.sin(phase2) >= 0 ? 1 : -1);
    const sample = Math.max(-1, Math.min(1, raw));
    view.setInt16(44 + i * 2, Math.round(sample * 32000), true);
  }

  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

/**
 * WAV hening super pendek untuk menjaga kanal audio browser tetap aktif dan terpantau
 * apakah volume diturunkan atau disenyapkan selama ujian.
 */
function buildSilentKeepaliveWavDataUrl(): string {
  const sampleRate = 8000;
  const numSamples = 1600; // 0.2s silent loop
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function attachHiddenAudioElement(audio: HTMLAudioElement, testId: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (audio.parentNode) return;
  audio.setAttribute('data-testid', testId);
  audio.setAttribute('aria-hidden', 'true');
  audio.style.display = 'none';
  document.body.appendChild(audio);
}

function writeElementMaxVolume(el: HTMLAudioElement | null): void {
  if (!el) return;
  state.internalVolumeWrite = true;
  try {
    el.muted = false;
    el.volume = 1.0;
  } finally {
    queueMicrotask(() => {
      state.internalVolumeWrite = false;
    });
  }
}

function ensureFallbackAudioElement(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!state.fallbackAudio) {
    if (!state.fallbackWavUrl) {
      state.fallbackWavUrl = buildLoudSirenWavDataUrl();
    }
    const audio = new Audio(state.fallbackWavUrl);
    audio.loop = true;
    audio.preload = 'auto';
    writeElementMaxVolume(audio);
    attachHiddenAudioElement(audio, 'cbt-alarm-fallback-audio');
    state.fallbackAudio = audio;
  }
  if (state.audioCtx && state.masterGain && !state.fallbackMediaConnected) {
    try {
      const source = state.audioCtx.createMediaElementSource(state.fallbackAudio);
      source.connect(state.masterGain);
      state.fallbackMediaConnected = true;
    } catch {
      // ignore if browser blocks media element routing or already connected
    }
  }
  return state.fallbackAudio;
}

function ensureMonitorAudioElement(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!state.monitorAudio) {
    if (!state.monitorWavUrl) {
      state.monitorWavUrl = buildSilentKeepaliveWavDataUrl();
    }
    const audio = new Audio(state.monitorWavUrl);
    audio.loop = true;
    audio.preload = 'auto';
    writeElementMaxVolume(audio);
    attachHiddenAudioElement(audio, 'cbt-guarded-monitor-audio');
    state.monitorAudio = audio;
  }
  return state.monitorAudio;
}

export function getAudioGuardSnapshot(): AudioGuardSnapshot {
  const monitor = ensureMonitorAudioElement();
  const fallback = ensureFallbackAudioElement();
  const volumes = [monitor?.volume, fallback?.volume].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  const volume = volumes.length > 0 ? Math.min(...volumes) : 1.0;
  const muted = Boolean(monitor?.muted || fallback?.muted);
  return {
    volume,
    muted,
    audioContextState: state.audioCtx ? state.audioCtx.state : 'unsupported',
  };
}

export function enforceMaxExamVolume(): AudioGuardSnapshot {
  const ctx = ensureAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  writeElementMaxVolume(ensureMonitorAudioElement());
  writeElementMaxVolume(ensureFallbackAudioElement());
  return getAudioGuardSnapshot();
}

/**
 * Memainkan nada kalibrasi volume maksimal (100%) sebelum siswa masuk ruang ujian.
 */
export async function playMaxVolumeVerificationChime(): Promise<AudioGuardSnapshot> {
  const ctx = ensureAudioContext();
  if (ctx && ctx.state === 'suspended') {
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => setTimeout(resolve, 600)),
      ]);
    } catch {
      // ignore resume errors in restricted headless environments
    }
  }

  const monitor = ensureMonitorAudioElement();
  const fallback = ensureFallbackAudioElement();
  writeElementMaxVolume(monitor);
  writeElementMaxVolume(fallback);
  if (monitor) {
    void monitor.play().catch(() => {});
  }

  if (ctx && state.masterGain) {
    try {
      state.masterGain.gain.setValueAtTime(state.volumeBoost, ctx.currentTime);
      const now = ctx.currentTime;
      const playChimeNote = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.65, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(state.compressor ?? state.masterGain!);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };
      playChimeNote(880, 0, 0.14);
      playChimeNote(1174.66, 0.15, 0.22);
    } catch {
      // ignore WebAudio errors
    }
  }

  return getAudioGuardSnapshot();
}

export interface VolumeTamperEvent {
  source: VolumeTamperSource;
  detail?: string;
}

export function startVolumeTamperMonitor(
  onTamper: (event: VolumeTamperEvent) => void,
  options?: { autoRestoreMedia?: boolean; monitorContextSuspension?: boolean }
): () => void {
  const autoRestoreMedia = options?.autoRestoreMedia ?? true;
  const monitorContextSuspension = options?.monitorContextSuspension ?? true;

  const monitor = ensureMonitorAudioElement();
  const fallback = ensureFallbackAudioElement();
  let disposed = false;
  let observedPlayingMonitor = false;

  if (monitor) {
    void monitor
      .play()
      .then(() => {
        if (!disposed) observedPlayingMonitor = true;
      })
      .catch(() => {});
  }

  let observedRunningContext = state.audioCtx?.state === 'running';

  const checkMediaElements = () => {
    for (const el of [monitor, fallback]) {
      if (!el) continue;
      if (el.muted) {
        if (autoRestoreMedia) writeElementMaxVolume(el);
        onTamper({ source: 'media_muted' });
        return true;
      }
      if (!Number.isFinite(el.volume) || el.volume < MIN_REQUIRED_MEDIA_VOLUME) {
        const pct = `${Math.round(Math.max(0, el.volume) * 100)}%`;
        if (autoRestoreMedia) writeElementMaxVolume(el);
        onTamper({ source: 'media_volume_lowered', detail: pct });
        return true;
      }
    }
    if (
      monitor &&
      autoRestoreMedia &&
      observedPlayingMonitor &&
      monitor.paused &&
      (typeof document === 'undefined' || !document.hidden)
    ) {
      writeElementMaxVolume(monitor);
      void monitor.play().catch(() => {});
      onTamper({ source: 'media_paused' });
      return true;
    }
    return false;
  };

  const handleVolumeChange = (e: Event) => {
    if (disposed || state.internalVolumeWrite) return;
    const el = e.currentTarget as HTMLAudioElement | null;
    if (!el) return;
    if (el.muted) {
      if (autoRestoreMedia) writeElementMaxVolume(el);
      onTamper({ source: 'media_muted' });
      return;
    }
    if (!Number.isFinite(el.volume) || el.volume < MIN_REQUIRED_MEDIA_VOLUME) {
      const pct = `${Math.round(Math.max(0, el.volume) * 100)}%`;
      if (autoRestoreMedia) writeElementMaxVolume(el);
      onTamper({ source: 'media_volume_lowered', detail: pct });
    }
  };

  const handleMonitorPlaying = () => {
    if (!disposed) observedPlayingMonitor = true;
  };

  const handleMonitorPauseOrStop = () => {
    if (disposed || state.internalVolumeWrite || !observedPlayingMonitor) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (autoRestoreMedia && monitor) {
      writeElementMaxVolume(monitor);
      void monitor.play().catch(() => {});
    }
    onTamper({ source: 'media_paused' });
  };

  const handleHardwareKey = (e: KeyboardEvent) => {
    if (!isHardwareVolumeLowerOrMuteKey(e.key, e.code)) return;
    if (autoRestoreMedia) {
      e.preventDefault();
      e.stopPropagation();
      enforceMaxExamVolume();
    }
    onTamper({
      source: 'hardware_key',
      detail: e.key || e.code,
    });
  };

  const handleContextStateChange = () => {
    if (disposed) return;
    const ctx = state.audioCtx;
    if (!ctx) return;
    if (ctx.state === 'running') {
      observedRunningContext = true;
      return;
    }
    if (
      monitorContextSuspension &&
      observedRunningContext &&
      ctx.state !== 'closed' &&
      (typeof document === 'undefined' || !document.hidden)
    ) {
      void ctx.resume().catch(() => {});
      onTamper({ source: 'audio_context_suspended' });
    }
  };

  monitor?.addEventListener('volumechange', handleVolumeChange);
  fallback?.addEventListener('volumechange', handleVolumeChange);
  monitor?.addEventListener('playing', handleMonitorPlaying);
  monitor?.addEventListener('pause', handleMonitorPauseOrStop);
  monitor?.addEventListener('ended', handleMonitorPauseOrStop);
  state.audioCtx?.addEventListener('statechange', handleContextStateChange);

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleHardwareKey, true);
    window.addEventListener('keyup', handleHardwareKey, true);
  }

  const mediaSession =
    typeof navigator !== 'undefined' && 'mediaSession' in navigator
      ? navigator.mediaSession
      : null;
  if (autoRestoreMedia && mediaSession) {
    const blockMediaStop = () => {
      enforceMaxExamVolume();
      if (monitor) void monitor.play().catch(() => {});
      onTamper({ source: 'media_paused' });
    };
    try {
      mediaSession.setActionHandler('pause', blockMediaStop);
      mediaSession.setActionHandler('stop', blockMediaStop);
    } catch {
      // ignore unsupported MediaSession actions
    }
  }

  const pollTimer = setInterval(() => {
    if (disposed) return;
    if (autoRestoreMedia) {
      for (const el of [monitor, fallback]) {
        if (el && (el.muted || el.volume < MIN_REQUIRED_MEDIA_VOLUME)) {
          checkMediaElements();
          return;
        }
      }
    }
    const ctx = state.audioCtx;
    if (ctx) {
      if (ctx.state === 'running') {
        observedRunningContext = true;
      } else if (
        monitorContextSuspension &&
        observedRunningContext &&
        ctx.state !== 'closed' &&
        (typeof document === 'undefined' || !document.hidden) &&
        isMediaVolumeCompromised({
          volume: 1.0,
          muted: false,
          audioContextState: ctx.state,
          requireRunningContext: true,
        })
      ) {
        void ctx.resume().catch(() => {});
        onTamper({ source: 'audio_context_suspended' });
        return;
      }
    }
    checkMediaElements();
  }, 200);

  return () => {
    disposed = true;
    clearInterval(pollTimer);
    monitor?.removeEventListener('volumechange', handleVolumeChange);
    fallback?.removeEventListener('volumechange', handleVolumeChange);
    monitor?.removeEventListener('playing', handleMonitorPlaying);
    monitor?.removeEventListener('pause', handleMonitorPauseOrStop);
    monitor?.removeEventListener('ended', handleMonitorPauseOrStop);
    state.audioCtx?.removeEventListener('statechange', handleContextStateChange);
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', handleHardwareKey, true);
      window.removeEventListener('keyup', handleHardwareKey, true);
    }
    if (autoRestoreMedia && mediaSession) {
      try {
        mediaSession.setActionHandler('pause', null);
        mediaSession.setActionHandler('stop', null);
      } catch {
        // ignore
      }
    }
    if (monitor && !state.playing) {
      try {
        monitor.pause();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Membuka kunci (unlock) audio browser pada interaksi pengguna (klik tombol Masuk/soal)
 * agar sirine langsung bisa berbunyi keras saat aplikasi kehilangan fokus.
 */
export function unlockExamAlarmAudio(): void {
  const ctx = ensureAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  const el = ensureFallbackAudioElement();
  writeElementMaxVolume(el);
  if (el && !state.playing) {
    // Prepare element without making sound during normal usage
    el.load();
  }
  const monitor = ensureMonitorAudioElement();
  writeElementMaxVolume(monitor);
}

function stopOscillatorsOnly(): void {
  if (state.sirenTimer) {
    clearInterval(state.sirenTimer);
    state.sirenTimer = null;
  }
  if (state.oscPrimary) {
    try {
      state.oscPrimary.stop();
    } catch {
      // ignore if already stopped
    }
    try {
      state.oscPrimary.disconnect();
    } catch {
      // ignore
    }
    state.oscPrimary = null;
  }
  if (state.oscSecondary) {
    try {
      state.oscSecondary.stop();
    } catch {
      // ignore if already stopped
    }
    try {
      state.oscSecondary.disconnect();
    } catch {
      // ignore
    }
    state.oscSecondary = null;
  }
}

/**
 * Menyalakan alarm darurat sangat keras secara terus-menerus.
 * Aman dipanggil berkali-kali; tidak menumpuk osilator jika sudah menyala.
 */
export function startLoudExamAlarm(options?: { forceMaxBoost?: boolean }): void {
  const el = ensureFallbackAudioElement();
  writeElementMaxVolume(el);
  writeElementMaxVolume(ensureMonitorAudioElement());

  const targetGain = computeEffectiveTakeoverGain({
    requestedBoost: state.volumeBoost,
    isTakeoverAlarmActive: Boolean(options?.forceMaxBoost),
  });

  const ctx = ensureAudioContext();
  if (ctx && state.masterGain) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    try {
      state.masterGain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015);
    } catch {
      // ignore unready context errors
    }
  }

  if (state.playing) {
    if (el && el.paused) {
      void el.play().catch(() => {});
    }
    return;
  }
  state.playing = true;
  state.triggerCount += 1;

  if (ctx && state.compressor && state.masterGain) {
    stopOscillatorsOnly();

    const oscPrimary = ctx.createOscillator();
    const oscSecondary = ctx.createOscillator();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();

    oscPrimary.type = 'sawtooth';
    oscSecondary.type = 'square';
    g1.gain.setValueAtTime(0.95, ctx.currentTime);
    g2.gain.setValueAtTime(0.75, ctx.currentTime);

    oscPrimary.frequency.setValueAtTime(1420, ctx.currentTime);
    oscSecondary.frequency.setValueAtTime(710, ctx.currentTime);

    oscPrimary.connect(g1);
    oscSecondary.connect(g2);
    g1.connect(state.compressor);
    g2.connect(state.compressor);
    state.masterGain.gain.setValueAtTime(targetGain, ctx.currentTime);

    oscPrimary.start();
    oscSecondary.start();
    state.oscPrimary = oscPrimary;
    state.oscSecondary = oscSecondary;

    let highStep = false;
    state.sirenTimer = setInterval(() => {
      if (!state.playing || !state.audioCtx || !state.oscPrimary || !state.oscSecondary) return;
      highStep = !highStep;
      const now = state.audioCtx.currentTime;
      state.oscPrimary.frequency.setTargetAtTime(highStep ? 1480 : 880, now, 0.02);
      state.oscSecondary.frequency.setTargetAtTime(highStep ? 740 : 1260, now, 0.02);
    }, 220);
  }

  if (el) {
    writeElementMaxVolume(el);
    el.currentTime = 0;
    void el.play().catch(() => {});
  }

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([400, 120, 400, 120, 400]);
      state.vibrateTimer = setInterval(() => {
        if (state.playing) {
          navigator.vibrate([400, 120, 400]);
        }
      }, 1200);
    } catch {
      // ignore vibration unsupported error
    }
  }
}

/**
 * Mematikan alarm secara otomatis saat siswa kembali ke ujian atau ujian berakhir.
 */
export function stopLoudExamAlarm(): void {
  state.playing = false;
  stopOscillatorsOnly();

  if (state.audioCtx && state.masterGain) {
    try {
      state.masterGain.gain.setTargetAtTime(state.volumeBoost, state.audioCtx.currentTime, 0.02);
    } catch {
      // ignore
    }
  }

  if (state.fallbackAudio) {
    try {
      state.fallbackAudio.pause();
      state.fallbackAudio.currentTime = 0;
    } catch {
      // ignore
    }
  }

  if (state.vibrateTimer) {
    clearInterval(state.vibrateTimer);
    state.vibrateTimer = null;
  }

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

export function isExamAlarmPlaying(): boolean {
  return state.playing;
}

export function getExamAlarmTriggerCount(): number {
  return state.triggerCount;
}

export function resetExamAlarmTriggerCountForTest(): void {
  state.triggerCount = 0;
}

/**
 * Memainkan nada peringatan singkat dua-nada saat pengawas mengirim teguran langsung
 * ke siswa tanpa mengganggu status alarm darurat anti-kecurangan.
 */
export function playProctorWarningChime(): void {
  const ctx = ensureAudioContext();
  if (ctx && state.masterGain) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    try {
      const now = ctx.currentTime;
      const playNote = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.55, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(state.masterGain!);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };
      playNote(987.77, 0, 0.16);
      playNote(1318.51, 0.18, 0.24);
    } catch {
      // ignore WebAudio errors in headless environments
    }
  }

  if (!state.playing && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([180, 90, 220]);
    } catch {
      // ignore vibration unsupported error
    }
  }
}

/**
 * Nada peringatan khusus ketika wajah siswa tidak terlihat di layar/kamera.
 * Mengikuti penguatan volume yang dikendalikan oleh Admin.
 */
export function playFaceWarningBeep(): void {
  const ctx = ensureAudioContext();
  if (ctx && state.masterGain) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    try {
      state.masterGain.gain.setValueAtTime(state.volumeBoost, ctx.currentTime);
      const now = ctx.currentTime;
      const playPulse = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.75, now + startOffset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(state.compressor ?? state.masterGain!);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };
      playPulse(1180, 0, 0.14);
      playPulse(880, 0.16, 0.16);
    } catch {
      // ignore WebAudio errors
    }
  }
  if (!state.playing && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([220, 80, 220]);
    } catch {
      // ignore
    }
  }
}

/**
 * Nada konfirmasi singkat saat Admin menaikkan volume audio peserta secara jarak jauh.
 */
export function playVolumeBoostAlertBeep(): void {
  const ctx = ensureAudioContext();
  if (ctx && state.masterGain) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    try {
      state.masterGain.gain.setValueAtTime(state.volumeBoost, ctx.currentTime);
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1046.5, now);
      osc.frequency.setTargetAtTime(1396.91, now + 0.08, 0.02);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.7, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      osc.connect(gain);
      gain.connect(state.compressor ?? state.masterGain);
      osc.start(now);
      osc.stop(now + 0.3);
    } catch {
      // ignore WebAudio errors
    }
  }
}
