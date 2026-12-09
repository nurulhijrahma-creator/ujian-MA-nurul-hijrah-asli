import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  KeyRound,
  Maximize2,
  Radio,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { SchoolLogo } from '../common/SchoolLogo';
import { PwaInstallPanel } from '../common/PwaInstallPanel';
import { StatusBadge } from '../common/StatusBadge';
import { useCbtStore } from '../../services/cbtStore';
import {
  enforceMaxExamVolume,
  getAudioGuardSnapshot,
  playMaxVolumeVerificationChime,
  startVolumeTamperMonitor,
  unlockExamAlarmAudio,
} from '../../services/alarmAudioService';
import { isMediaStreamActive } from '../../utils/examSecurity';
import { generateQuestionAndOptionOrders } from '../../utils/scoring';
import { buildReentryAttemptPatch } from '../../utils/reentryTracking';
import {
  buildCanonicalSessionId,
  findMatchingStudentSessions,
  normalizeParticipantNumber,
  pickPrimarySession,
} from '../../utils/sessionLifecycle';
import {
  evaluatePreExamVolumeGate,
  type VolumeControlConsent,
} from '../../utils/volumeGuard';
import type { ExamSchedule, ExamSession } from '../../types';

interface StudentLoginPageProps {
  onBack: () => void;
  onStartExam: (session: ExamSession, schedule: ExamSchedule) => void;
  onScheduleBankChange?: (bankId?: string) => void;
}

export const StudentLoginPage: React.FC<StudentLoginPageProps> = ({
  onBack,
  onStartExam,
  onScheduleBankChange,
}) => {
  const {
    loading,
    classes,
    schedules,
    banks,
    sessions,
    dbStatus,
    globalBroadcast,
    refreshFromServer,
    upsertSession,
    patchSession,
    lookupStudentSessions,
    ensureBankLoaded,
  } = useCbtStore();

  const activeSchedules = useMemo(
    () => schedules.filter((s) => s.status === 'Aktif'),
    [schedules]
  );

  const uniqueClasses = useMemo(() => {
    const scheduledIds = new Set(activeSchedules.flatMap((s) => s.kelasIds));
    const byName = new Map<string, (typeof classes)[number]>();
    for (const c of classes) {
      const key = c.nama.trim().toLowerCase();
      const existing = byName.get(key);
      if (!existing || (!scheduledIds.has(existing.id) && scheduledIds.has(c.id))) {
        byName.set(key, c);
      }
    }
    return Array.from(byName.values());
  }, [activeSchedules, classes]);

  const [namaSiswa, setNamaSiswa] = useState('');
  const [noPeserta, setNoPeserta] = useState('');
  const [kelasId, setKelasId] = useState(uniqueClasses[0]?.id ?? '');
  const [scheduleId, setScheduleId] = useState(activeSchedules[0]?.id ?? '');
  const [tokenInput, setTokenInput] = useState('');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [cameraState, setCameraState] = useState<'idle' | 'requesting' | 'active' | 'error'>('idle');
  const [cameraErrorMsg, setCameraErrorMsg] = useState('');
  const [volumeConsentStatus, setVolumeConsentStatus] = useState<VolumeControlConsent>('pending');
  const [volumeCalibrated, setVolumeCalibrated] = useState(false);
  const [volumeConfirmedMax, setVolumeConfirmedMax] = useState(false);
  const [volumeChecking, setVolumeChecking] = useState(false);
  const [volumeGateErrorMsg, setVolumeGateErrorMsg] = useState('');
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const selectedScheduleId = activeSchedules.some((s) => s.id === scheduleId)
    ? scheduleId
    : activeSchedules[0]?.id ?? '';

  const selectedScheduleBankId = activeSchedules.find((s) => s.id === selectedScheduleId)?.bankId;

  useEffect(() => {
    onScheduleBankChange?.(selectedScheduleBankId);
  }, [onScheduleBankChange, selectedScheduleBankId]);

  const selectedKelasId = uniqueClasses.some((c) => c.id === kelasId)
    ? kelasId
    : uniqueClasses[0]?.id ?? '';

  const stopPreviewStream = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((track) => track.stop());
      previewStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopPreviewStream();
    };
  }, [stopPreviewStream]);

  useEffect(() => {
    if (cameraState === 'active' && previewVideoRef.current && previewStreamRef.current) {
      previewVideoRef.current.srcObject = previewStreamRef.current;
    }
  }, [cameraState]);

  // Monitor if student lowers/mutes volume on login screen after calibrating
  useEffect(() => {
    if (!volumeCalibrated) return;
    const stopMonitor = startVolumeTamperMonitor(
      () => {
        setVolumeConsentStatus('pending');
        setVolumeCalibrated(false);
        setVolumeConfirmedMax(false);
        setVolumeGateErrorMsg(
          'Volume terdeteksi dikecilkan atau disenyapkan! Setujui kembali pengambilalihan audio ke MAKSIMAL (100%) untuk dapat mengikuti ujian.'
        );
      },
      { autoRestoreMedia: false, monitorContextSuspension: false }
    );
    return () => {
      stopMonitor();
    };
  }, [volumeCalibrated]);

  const handleVerifyMaxVolume = useCallback(async () => {
    setVolumeChecking(true);
    setVolumeGateErrorMsg('');
    try {
      enforceMaxExamVolume();
      const snapshot = await playMaxVolumeVerificationChime();
      if (snapshot.muted || snapshot.volume < 0.99) {
        setVolumeConsentStatus('pending');
        setVolumeCalibrated(false);
        setVolumeConfirmedMax(false);
        setVolumeGateErrorMsg(
          'Audio terdeteksi masih disenyapkan atau di bawah 100%. Naikkan volume perangkat ke maksimal lalu tekan tombol Setujui & Ambil Alih Volume lagi.'
        );
        return false;
      }
      setVolumeConsentStatus('approved');
      setVolumeCalibrated(true);
      setVolumeConfirmedMax(true);
      setVolumeGateErrorMsg('');
      setError('');
      return true;
    } finally {
      setVolumeChecking(false);
    }
  }, []);

  const handleRejectVolumeControl = useCallback(() => {
    setVolumeConsentStatus('rejected');
    setVolumeCalibrated(false);
    setVolumeConfirmedMax(false);
    const msg =
      'Izin pengambilalihan kontrol volume ditolak. Anda tidak dapat mengikuti ujian kecuali menyetujui sistem mengatur & memaksimalkan volume ke 100%.';
    setVolumeGateErrorMsg(msg);
    setError(msg);
  }, []);

  const requestCameraAccess = useCallback(async (): Promise<boolean> => {
    if (isMediaStreamActive(previewStreamRef.current)) {
      setCameraState('active');
      setCameraErrorMsg('');
      return true;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('error');
      setCameraErrorMsg(
        'Perangkat atau browser tidak mendukung kamera. Gunakan perangkat berkamera untuk mengikuti ujian.'
      );
      return false;
    }

    const acquireWithTimeout = async (
      constraints: MediaStreamConstraints,
      timeoutMs: number
    ): Promise<MediaStream> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          navigator.mediaDevices.getUserMedia(constraints),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('CameraTimeout')), timeoutMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const constraintLevels: Array<{ constraints: MediaStreamConstraints; timeoutMs: number }> = [
      {
        constraints: {
          video: {
            facingMode: 'user',
            width: { ideal: 480, max: 640 },
            height: { ideal: 360, max: 360 },
            frameRate: { ideal: 12, max: 15 },
          },
          audio: false,
        },
        timeoutMs: 6000,
      },
      { constraints: { video: { facingMode: 'user' }, audio: false }, timeoutMs: 4000 },
      { constraints: { video: true, audio: false }, timeoutMs: 4000 },
    ];

    setCameraState('requesting');
    setCameraErrorMsg('');
    try {
      let stream: MediaStream | null = null;
      let lastErr: unknown = null;

      for (const level of constraintLevels) {
        try {
          stream = await acquireWithTimeout(level.constraints, level.timeoutMs);
          break;
        } catch (err) {
          lastErr = err;
          const name = err instanceof Error ? err.name : '';
          const msg = err instanceof Error ? err.message : '';
          if (
            name === 'NotAllowedError' ||
            name === 'PermissionDeniedError' ||
            msg === 'CameraTimeout'
          ) {
            throw err;
          }
        }
      }

      if (!stream) {
        throw lastErr ?? new Error('CameraUnavailable');
      }

      if (!isMediaStreamActive(stream)) {
        stream.getTracks().forEach((t) => t.stop());
        setCameraState('error');
        setCameraErrorMsg(
          'Kamera tidak mengirimkan video aktif. Pastikan kamera tidak sedang dipakai aplikasi lain.'
        );
        return false;
      }

      stopPreviewStream();
      previewStreamRef.current = stream;
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = stream;
      }
      stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          setCameraState('error');
          setCameraErrorMsg(
            'Koneksi kamera terputus. Aktifkan kembali kamera sebelum memulai ujian.'
          );
        };
      });

      setCameraState('active');
      setCameraErrorMsg('');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const name = err instanceof Error ? err.name : '';
      setCameraState('error');
      setCameraErrorMsg(
        msg === 'CameraTimeout'
          ? 'Permintaan kamera melebihi batas waktu. Periksa izin kamera di browser, lalu coba lagi.'
          : name === 'NotAllowedError' || name === 'PermissionDeniedError'
            ? 'Izin kamera ditolak oleh browser. Izinkan akses kamera pada pengaturan situs lalu tekan Aktifkan Kamera.'
            : 'Izin kamera ditolak atau kamera tidak ditemukan. Anda wajib menyalakan kamera untuk memulai ujian.'
      );
      return false;
    }
  }, [stopPreviewStream]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshFromServer();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    unlockExamAlarmAudio();
    setError('');

    if (!namaSiswa.trim()) {
      setError('Nama Lengkap wajib diisi.');
      return;
    }
    if (!noPeserta.trim()) {
      setError('No. Peserta Ujian wajib diisi.');
      return;
    }
    const cls = uniqueClasses.find((c) => c.id === selectedKelasId);
    if (!cls) {
      setError('Pilih Kelas terlebih dahulu.');
      return;
    }
    const schedule = activeSchedules.find((s) => s.id === selectedScheduleId);
    if (!schedule) {
      setError('Belum ada jadwal ujian aktif yang tersedia.');
      return;
    }
    const matchedScheduledClass =
      schedule.kelasIds.length === 0 || schedule.kelasIds.includes(cls.id)
        ? cls
        : classes.find(
            (c) =>
              schedule.kelasIds.includes(c.id) &&
              c.nama.trim().toLowerCase() === cls.nama.trim().toLowerCase()
          );
    if (!matchedScheduledClass) {
      setError(`Jadwal "${schedule.judul}" tidak dijadwalkan untuk kelas ${cls.nama}.`);
      return;
    }
    if (tokenInput.trim().toUpperCase() !== schedule.token.trim().toUpperCase()) {
      setError('Token Ujian tidak valid. Periksa kembali token dari pengawas.');
      return;
    }

    setSubmitting(true);
    try {
      const [loadedBank, fetchedSessions] = await Promise.all([
        ensureBankLoaded(schedule.bankId),
        lookupStudentSessions(schedule.id, noPeserta),
      ]);
      const bank = loadedBank ?? banks.find((b) => b.id === schedule.bankId);
      if (!bank || bank.questions.length === 0) {
        setError('Bank soal untuk jadwal ini belum tersedia atau masih kosong.');
        return;
      }

      // Resume / check existing sessions for this participant & schedule (canonical precedence)
      const matchingSessions =
        fetchedSessions.length > 0
          ? fetchedSessions
          : findMatchingStudentSessions(sessions, schedule.id, noPeserta);
      const existing =
        matchingSessions.length > 0
          ? matchingSessions.reduce((best, cur) => pickPrimarySession(best, cur))
          : undefined;

      if (existing && (existing.status === 'Selesai' || existing.status === 'Dikeluarkan')) {
        const reentryPatch = buildReentryAttemptPatch(existing, Date.now(), namaSiswa.trim());
        await Promise.race([
          patchSession(existing.id, reentryPatch, {
            broadcastSummary: `Percobaan masuk ulang ke-${reentryPatch.reentryAttempts ?? 1} oleh "${existing.namaSiswa}" (${existing.status})`,
          }).then(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 1200)),
        ]);

        setError(
          existing.status === 'Selesai'
            ? `No. Peserta ini sudah menyelesaikan ujian pada jadwal yang dipilih. Hubungi pengawas untuk reset login jika diperlukan. (Percobaan masuk ulang ke-${reentryPatch.reentryAttempts ?? 1} tercatat otomatis oleh pengawas.)`
            : `Sesi Anda sudah dikunci dan dikirim otomatis karena melewati batas pelanggaran. Hubungi pengawas untuk reset login. (Percobaan masuk ulang ke-${reentryPatch.reentryAttempts ?? 1} tercatat otomatis oleh pengawas.)`
        );
        return;
      }

      // Mandatory volume-takeover consent & max-volume gate BEFORE entering exam
      const audioSnapshot = getAudioGuardSnapshot();
      const volumeGateCheck = evaluatePreExamVolumeGate({
        consentStatus: volumeConsentStatus,
        calibrated: volumeCalibrated,
        userConfirmedMax: volumeConfirmedMax,
        volume: audioSnapshot.volume,
        muted: audioSnapshot.muted,
        audioContextState: audioSnapshot.audioContextState,
      });
      if (!volumeGateCheck.allowed) {
        const msg =
          volumeGateCheck.reason ??
          'Wajib menyetujui pengambilalihan volume ke MAKSIMAL (100%) sebelum memulai ujian.';
        setVolumeGateErrorMsg(msg);
        setError(msg);
        return;
      }

      // Trigger fullscreen synchronously/immediately before camera verification
      if (document.fullscreenEnabled && !document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {});
      }

      // Mandatory camera gate: students CANNOT start exam unless camera is verified active
      const camOk = await requestCameraAccess();
      if (!camOk) {
        if (document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => {});
        }
        setError(
          'Kamera wajib dinyalakan sebelum memulai ujian. Aktifkan kamera terlebih dahulu, lalu tekan Lanjutkan.'
        );
        return;
      }

      // Retry native fullscreen once more if camera prompt exited or delayed it (bounded to 800ms)
      try {
        if (document.fullscreenEnabled && !document.fullscreenElement) {
          await Promise.race([
            document.documentElement.requestFullscreen(),
            new Promise<void>((resolve) => setTimeout(resolve, 800)),
          ]);
        }
      } catch {
        // ExamRoomPage handles restricted iframe/browser fallback cleanly
      }

      // Release login preview camera tracks cleanly so ExamRoomPage acquires camera without conflict
      stopPreviewStream();

      const syncSessionQuickly = (sess: ExamSession) =>
        Promise.race([
          upsertSession(sess).then(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 1200)),
        ]);

      const canonicalNo = normalizeParticipantNumber(noPeserta);

      if (existing && existing.status === 'Mengerjakan') {
        const resumed: ExamSession = {
          ...existing,
          namaSiswa: namaSiswa.trim(),
          noPeserta: canonicalNo,
          kelasId: matchedScheduledClass.id,
          kelasNama: matchedScheduledClass.nama,
          cameraActive: true,
          volumeTakeoverActive: true,
          lastHeartbeat: Date.now(),
          connectionState: dbStatus.mode === 'firebase' ? 'online' : 'offline',
        };
        await syncSessionQuickly(resumed);
        onStartExam(resumed, schedule);
        return;
      }

      const { questionOrder, optionOrders } = generateQuestionAndOptionOrders(
        bank.questions,
        schedule.jumlahSoal,
        schedule.acakSoal,
        schedule.acakOpsi,
        `${schedule.id}:${canonicalNo}`
      );

      const newSession: ExamSession = {
        id: buildCanonicalSessionId(schedule.id, canonicalNo),
        scheduleId: schedule.id,
        scheduleJudul: schedule.judul,
        mapelNama: schedule.mapelNama,
        namaSiswa: namaSiswa.trim(),
        noPeserta: canonicalNo,
        kelasId: matchedScheduledClass.id,
        kelasNama: matchedScheduledClass.nama,
        status: 'Mengerjakan',
        startedAt: Date.now(),
        extraMinutes: 0,
        currentQuestionIndex: 0,
        totalQuestions: questionOrder.length,
        answeredCount: 0,
        questionOrder,
        optionOrders,
        answers: {},
        tabViolations: 0,
        violationLogs: [],
        volumeTakeoverActive: true,
        skorOtomatis: 0,
        skorManual: {},
        nilaiAkhir: 0,
        perluKoreksiEsai: false,
        lastHeartbeat: Date.now(),
        cameraActive: true,
        connectionState: dbStatus.mode === 'firebase' ? 'online' : 'offline',
      };

      await syncSessionQuickly(newSession);
      onStartExam(newSession, schedule);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f3f4f6] flex flex-col">
      <header className="bg-[#064e3b] text-white shadow-sm">
        <div className="mx-auto max-w-4xl px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                stopPreviewStream();
                onBack();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-3 py-2 text-xs sm:text-sm font-medium text-white transition-colors min-h-[40px]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Kembali</span>
            </button>
            <div className="flex items-center gap-2.5">
              <SchoolLogo size="sm" />
              <span className="font-bold text-sm sm:text-base">CBT MA Nurul Hijrah</span>
            </div>
          </div>

          <StatusBadge
            tone={dbStatus.mode === 'firebase' ? 'green' : 'yellow'}
            label={dbStatus.mode === 'firebase' ? 'Online' : 'Mode Lokal'}
          />
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-6 sm:py-10 space-y-6">
        <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Masuk Ujian</h1>
              <p className="mt-1 text-sm text-slate-600">
                Lengkapi data peserta, nyalakan kamera pengawas, dan masukkan token ujian aktif.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[40px]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Segarkan Jadwal</span>
            </button>
          </div>

          {globalBroadcast && (
            <div
              data-testid="student-global-broadcast"
              aria-live="polite"
              className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/90 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Radio className="h-3.5 w-3.5 text-emerald-700 shrink-0 animate-pulse" aria-hidden="true" />
                <span className="font-semibold">Sinkron Otomatis:</span>
                <span className="truncate">{globalBroadcast.summary}</span>
              </div>
              <span className="font-mono text-[11px] text-emerald-800 shrink-0 tabular-nums">
                {new Date(globalBroadcast.updatedAt).toLocaleTimeString('id-ID', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {error && (
              <div
                role="alert"
                data-testid="student-login-error"
                className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
              >
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="student-name"
                  className="block text-sm font-semibold text-slate-700 mb-1.5"
                >
                  Nama Lengkap
                </label>
                <input
                  id="student-name"
                  type="text"
                  value={namaSiswa}
                  onChange={(e) => setNamaSiswa(e.target.value)}
                  placeholder="Contoh: Muhammad Farhan"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              <div>
                <label
                  htmlFor="student-no"
                  className="block text-sm font-semibold text-slate-700 mb-1.5"
                >
                  No. Peserta Ujian
                </label>
                <input
                  id="student-no"
                  type="text"
                  value={noPeserta}
                  onChange={(e) => setNoPeserta(e.target.value)}
                  placeholder="Contoh: NH-2026-001"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="student-class"
                  className="block text-sm font-semibold text-slate-700 mb-1.5"
                >
                  Kelas
                </label>
                <select
                  id="student-class"
                  value={selectedKelasId}
                  onChange={(e) => setKelasId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {uniqueClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nama}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="student-schedule"
                  className="block text-sm font-semibold text-slate-700 mb-1.5"
                >
                  Mata Pelajaran / Sesi Aktif
                </label>
                <select
                  id="student-schedule"
                  value={selectedScheduleId}
                  onChange={(e) => setScheduleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {activeSchedules.length === 0 ? (
                    <option value="">
                      {loading ? 'Memuat jadwal ujian dari server...' : 'Tidak ada jadwal ujian aktif'}
                    </option>
                  ) : (
                    activeSchedules.map((sch) => (
                      <option key={sch.id} value={sch.id}>
                        {sch.mapelNama} — {sch.judul} ({sch.sesi})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="student-token"
                className="block text-sm font-semibold text-slate-700 mb-1.5"
              >
                Token Ujian
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  id="student-token"
                  type="text"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value.toUpperCase())}
                  placeholder="Masukkan token sesi (contoh: NH2026)"
                  className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-slate-900 placeholder:text-slate-400 placeholder:normal-case placeholder:tracking-normal focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>
            </div>

            {/* Mandatory Camera Verification Card */}
            <div
              data-testid="mandatory-camera-gate"
              className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Camera className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span className="text-sm font-bold text-slate-900">
                    Verifikasi Kamera Wajib
                  </span>
                </div>
                <StatusBadge
                  tone={
                    cameraState === 'active'
                      ? 'green'
                      : cameraState === 'error'
                        ? 'red'
                        : cameraState === 'requesting'
                          ? 'blue'
                          : 'yellow'
                  }
                  label={
                    cameraState === 'active'
                      ? 'Kamera Aktif'
                      : cameraState === 'error'
                        ? 'Kamera Wajib Aktif'
                        : cameraState === 'requesting'
                          ? 'Memeriksa...'
                          : 'Belum Diaktifkan'
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-center">
                <div className="sm:col-span-5 overflow-hidden rounded-lg bg-slate-900 aspect-video flex items-center justify-center border border-slate-300">
                  {cameraState === 'active' ? (
                    <video
                      ref={previewVideoRef}
                      data-testid="login-camera-preview"
                      autoPlay
                      muted
                      playsInline
                      className="h-full w-full object-cover scale-x-[-1]"
                    />
                  ) : (
                    <div className="px-3 text-center text-xs text-slate-300 space-y-1">
                      <VideoOff className="h-6 w-6 mx-auto text-slate-400" aria-hidden="true" />
                      <p>Kamera belum aktif</p>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-7 space-y-2.5 text-xs text-slate-600">
                  <p className="leading-relaxed">
                    Ujian menerapkan pengamanan ketat: <strong>kamera wajib menyala</strong>,
                    layar otomatis menjadi <strong>layar penuh</strong>, keluar aplikasi atau
                    membuka aplikasi lain memicu <strong>alarm sangat keras</strong>, dengan{' '}
                    <strong>dispensasi maksimal 3x keluar</strong> (terkirim otomatis jika &gt; 3x).
                  </p>
                  {cameraErrorMsg && (
                    <p
                      data-testid="camera-gate-error"
                      className="font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
                    >
                      {cameraErrorMsg}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="activate-camera-btn"
                      onClick={() => void requestCameraAccess()}
                      disabled={cameraState === 'requesting'}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[38px] ${
                        cameraState === 'active'
                          ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                          : 'bg-[#047857] text-white hover:bg-[#065f46]'
                      }`}
                    >
                      {cameraState === 'active' ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Kamera Siap Digunakan</span>
                        </>
                      ) : (
                        <>
                          <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {cameraState === 'requesting'
                              ? 'Meminta Izin Kamera...'
                              : 'Aktifkan Kamera'}
                          </span>
                        </>
                      )}
                    </button>
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <Maximize2 className="h-3 w-3" aria-hidden="true" />
                      Mode Layar Penuh Otomatis
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Anti-Pindah Aplikasi
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Mandatory Volume-Takeover Consent Gate Card */}
            <div
              data-testid="mandatory-volume-gate"
              data-consent-status={volumeConsentStatus}
              data-volume-ready={
                volumeConsentStatus === 'approved' && volumeCalibrated && volumeConfirmedMax
                  ? 'true'
                  : 'false'
              }
              className={`rounded-xl border p-4 space-y-3 ${
                volumeGateErrorMsg || volumeConsentStatus === 'rejected'
                  ? 'border-rose-300 bg-rose-50/70'
                  : volumeConsentStatus === 'approved' && volumeCalibrated && volumeConfirmedMax
                    ? 'border-emerald-300 bg-emerald-50/60'
                    : 'border-amber-200 bg-amber-50/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {volumeConsentStatus === 'approved' && volumeCalibrated && volumeConfirmedMax ? (
                    <Volume2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <VolumeX
                      className={`h-4 w-4 ${
                        volumeConsentStatus === 'rejected' ? 'text-rose-700' : 'text-amber-700'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-sm font-bold text-slate-900">
                    Persetujuan Kontrol &amp; Ambil Alih Volume Maksimal (100%)
                  </span>
                </div>
                <StatusBadge
                  tone={
                    volumeConsentStatus === 'rejected' || volumeGateErrorMsg
                      ? 'red'
                      : volumeConsentStatus === 'approved' && volumeCalibrated && volumeConfirmedMax
                        ? 'green'
                        : 'yellow'
                  }
                  label={
                    volumeConsentStatus === 'rejected'
                      ? 'Ditolak (Tidak Bisa Ujian)'
                      : volumeConsentStatus === 'approved' && volumeCalibrated && volumeConfirmedMax
                        ? 'Kontrol Volume 100% Disetujui'
                        : 'Wajib Setujui Kontrol Volume'
                  }
                />
              </div>

              <p className="text-xs text-slate-700 leading-relaxed">
                Untuk keamanan pengawasan, siswa <strong>wajib menyetujui sistem mengambil alih
                kontrol audio browser dan memaksanya ke volume MAKSIMAL (100%)</strong>. Jika Anda{' '}
                <strong>tidak menyetujui</strong>, sistem akan <strong>menolak akses masuk ujian</strong>.
                Selama ujian berlangsung, mencoba mensenyapkan atau mengecilkan volume akan
                mengunci layar dan membunyikan <strong>alarm sirine paksa maksimal</strong>.
              </p>

              {volumeGateErrorMsg && (
                <p
                  data-testid="volume-gate-error"
                  className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
                >
                  {volumeGateErrorMsg}
                </p>
              )}

              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    data-testid="verify-volume-btn"
                    onClick={() => void handleVerifyMaxVolume()}
                    disabled={volumeChecking}
                    className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors min-h-[40px] ${
                      volumeConsentStatus === 'approved' && volumeCalibrated && volumeConfirmedMax
                        ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                        : 'bg-[#047857] text-white hover:bg-[#065f46]'
                    }`}
                  >
                    <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {volumeChecking
                        ? 'Mengambil Alih & Menguji Audio...'
                        : volumeConsentStatus === 'approved' && volumeCalibrated
                          ? 'Kontrol Volume 100% Aktif — Uji Ulang'
                          : 'Setujui & Ambil Alih Volume (100%)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="reject-volume-control-btn"
                    onClick={handleRejectVolumeControl}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors min-h-[40px] ${
                      volumeConsentStatus === 'rejected'
                        ? 'border-rose-700 bg-rose-700 text-white'
                        : 'border-rose-300 bg-white text-rose-800 hover:bg-rose-50'
                    }`}
                  >
                    <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Tolak Kontrol Volume</span>
                  </button>
                </div>

                <label className="inline-flex items-start gap-2 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="confirm-max-volume-checkbox"
                    checked={volumeConfirmedMax}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setVolumeConfirmedMax(checked);
                      if (checked) {
                        setVolumeGateErrorMsg('');
                        if (volumeConsentStatus === 'approved' && volumeCalibrated) {
                          setError('');
                        }
                      }
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  <span>
                    Saya <strong>menyetujui sistem mengambil alih kontrol audio</strong> dan memaksa
                    volume tetap <strong>MAKSIMAL (100%)</strong> selama ujian berlangsung.
                  </span>
                </label>
              </div>
            </div>

            <button
              type="submit"
              data-testid="student-start-exam-btn"
              disabled={(loading && activeSchedules.length === 0) || activeSchedules.length === 0 || submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#065f46] disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors min-h-[48px]"
            >
              <UserCheck className="h-4 w-4" aria-hidden="true" />
              <span>
                {loading && activeSchedules.length === 0
                  ? 'Memuat Jadwal Ujian...'
                  : submitting
                    ? 'Memverifikasi Kamera & Membuka Ujian...'
                    : 'Lanjutkan'}
              </span>
            </button>
          </form>
        </section>

        <PwaInstallPanel />
      </main>
    </div>
  );
};
