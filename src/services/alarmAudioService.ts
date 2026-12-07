/**
 * Layanan audio alarm darurat bervolume maksimal (Web Audio + HTMLAudio WAV fallback + getar).
 * Dirancang agar langsung menyala sangat keras saat siswa keluar/berpindah aplikasi,
 * dan langsung mati total otomatis saat siswa kembali ke halaman ujian.
 */

interface AudioEngineState {
  playing: boolean;
  triggerCount: number;
  audioCtx: AudioContext | null;
  masterGain: GainNode | null;
  compressor: DynamicsCompressorNode | null;
  oscPrimary: OscillatorNode | null;
  oscSecondary: OscillatorNode | null;
  sirenTimer: ReturnType<typeof setInterval> | null;
  vibrateTimer: ReturnType<typeof setInterval> | null;
  fallbackAudio: HTMLAudioElement | null;
  fallbackWavUrl: string | null;
}

const state: AudioEngineState = {
  playing: false,
  triggerCount: 0,
  audioCtx: null,
  masterGain: null,
  compressor: null,
  oscPrimary: null,
  oscSecondary: null,
  sirenTimer: null,
  vibrateTimer: null,
  fallbackAudio: null,
  fallbackWavUrl: null,
};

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
  }
  if (!state.compressor || !state.masterGain) {
    const compressor = state.audioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-12, state.audioCtx.currentTime);
    compressor.knee.setValueAtTime(10, state.audioCtx.currentTime);
    compressor.ratio.setValueAtTime(12, state.audioCtx.currentTime);
    compressor.attack.setValueAtTime(0.002, state.audioCtx.currentTime);
    compressor.release.setValueAtTime(0.08, state.audioCtx.currentTime);

    const masterGain = state.audioCtx.createGain();
    masterGain.gain.setValueAtTime(1.0, state.audioCtx.currentTime);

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

function ensureFallbackAudioElement(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!state.fallbackAudio) {
    if (!state.fallbackWavUrl) {
      state.fallbackWavUrl = buildLoudSirenWavDataUrl();
    }
    const audio = new Audio(state.fallbackWavUrl);
    audio.loop = true;
    audio.volume = 1.0;
    audio.preload = 'auto';
    state.fallbackAudio = audio;
  }
  return state.fallbackAudio;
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
  if (el && !state.playing) {
    // Prepare element without making sound during normal usage
    el.load();
  }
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
export function startLoudExamAlarm(): void {
  if (state.playing) return;
  state.playing = true;
  state.triggerCount += 1;

  const ctx = ensureAudioContext();
  if (ctx && state.compressor && state.masterGain) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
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
    state.masterGain.gain.setValueAtTime(1.0, ctx.currentTime);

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

  const el = ensureFallbackAudioElement();
  if (el) {
    el.volume = 1.0;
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
