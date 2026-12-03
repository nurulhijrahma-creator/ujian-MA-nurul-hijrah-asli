import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Lock,
  Maximize2,
  Send,
  ShieldAlert,
  VideoOff,
  Volume2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  getExamAlarmTriggerCount,
  startLoudExamAlarm,
  stopLoudExamAlarm,
  unlockExamAlarmAudio,
} from '../../services/alarmAudioService';
import {
  captureCompressedSnapshot,
  createLowBandwidthRecorder,
  uploadSurveillanceBlob,
} from '../../services/surveillanceService';
import {
  evaluatePresenceTransition,
  getEffectiveViolationLimit,
  shouldAutoSubmitForViolation,
} from '../../utils/examAlarm';
import {
  classifyExamShortcut,
  isMediaStreamActive,
  saveActiveExamLock,
} from '../../utils/examSecurity';
import { calculateSessionScore, isQuestionAnswered } from '../../utils/scoring';
import type {
  ExamSchedule,
  ExamSession,
  OptionLetter,
  StudentAnswerValue,
} from '../../types';
import { RichContent } from '../common/RichContent';
import { StatusBadge } from '../common/StatusBadge';

interface ExamRoomPageProps {
  initialSession: ExamSession;
  initialSchedule: ExamSchedule;
  onExitExam: () => void;
}

const LOCAL_DRAFT_PREFIX = 'cbt_nh_exam_draft_';

export const ExamRoomPage: React.FC<ExamRoomPageProps> = ({
  initialSession,
  initialSchedule,
  onExitExam,
}) => {
  const {
    banks,
    schedules,
    sessions,
    webrtcSignals,
    dbStatus,
    upsertSession,
    patchSession,
    addSurveillanceMedia,
    upsertWebRtcSignal,
    syncResultsToGoogleSheets,
    sheetsConfig,
  } = useCbtStore();

  const liveSchedule =
    schedules.find((s) => s.id === initialSchedule.id) ?? initialSchedule;
  const liveRemoteSession = sessions.find((s) => s.id === initialSession.id);

  const [session, setSession] = useState<ExamSession>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_DRAFT_PREFIX + initialSession.id);
      if (saved) {
        const parsed = JSON.parse(saved) as ExamSession;
        if (parsed.id === initialSession.id) return parsed;
      }
    } catch {
      // ignore
    }
    return initialSession;
  });

  const effectiveViolationLimit = getEffectiveViolationLimit(liveSchedule.batasPelanggaranTab);
  const fullscreenSupported =
    typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  const [currentIndex, setCurrentIndex] = useState(session.currentQuestionIndex || 0);
  const [nowTs, setNowTs] = useState(Date.now());
  const [isOnlineNet, setIsOnlineNet] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [savingLabel, setSavingLabel] = useState<'Tersimpan' | 'Menyimpan...' | 'Tersimpan Lokal'>(
    'Tersimpan'
  );
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [violationWarning, setViolationWarning] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraInitializing, setCameraInitializing] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [wasFullscreenEntered, setWasFullscreenEntered] = useState(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [alarmActive, setAlarmActive] = useState(false);
  const [alarmTriggerCount, setAlarmTriggerCount] = useState(0);
  const [resetByProctorMsg, setResetByProctorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const finishedOnceRef = useRef(false);
  const remoteSeenRef = useRef(Boolean(liveRemoteSession));
  const wasFullscreenRef = useRef(
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const wasAwayRef = useRef(false);
  const cameraPromptPendingRef = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const bank = banks.find((b) => b.id === liveSchedule.bankId);
  const orderedQuestions = useMemo(() => {
    if (!bank) return [];
    const map = new Map(bank.questions.map((q) => [q.id, q]));
    return session.questionOrder
      .map((id) => map.get(id))
      .filter((q): q is NonNullable<typeof q> => Boolean(q));
  }, [bank, session.questionOrder]);

  // Real-time bank sync during active exam: include newly added questions/options or remove deleted ones immediately
  useEffect(() => {
    if (!bank || session.status !== 'Mengerjakan' || resetByProctorMsg) return;
    const bankMap = new Map(bank.questions.map((q) => [q.id, q]));
    const keptOrder = session.questionOrder.filter((id) => bankMap.has(id));
    const maxCount = Math.min(Math.max(1, liveSchedule.jumlahSoal), bank.questions.length);

    let nextOrder = keptOrder;
    if (keptOrder.length < maxCount) {
      const existingSet = new Set(keptOrder);
      const missingIds = bank.questions
        .map((q) => q.id)
        .filter((id) => !existingSet.has(id))
        .slice(0, maxCount - keptOrder.length);
      if (missingIds.length > 0) {
        nextOrder = [...keptOrder, ...missingIds];
      }
    }

    const nextOptionOrders: Record<string, OptionLetter[]> = { ...session.optionOrders };
    let optionOrdersChanged = false;
    for (const qId of nextOrder) {
      const q = bankMap.get(qId);
      if (!q || (q.tipe !== 'PG' && q.tipe !== 'PG_KOMPLEKS')) continue;
      const availableLetters = (['A', 'B', 'C', 'D', 'E'] as OptionLetter[]).filter((l) =>
        Boolean(q.opsi?.[l]?.trim() || q.opsiImages?.[l])
      );
      const curOrder = nextOptionOrders[qId];
      if (!curOrder) {
        nextOptionOrders[qId] = availableLetters;
        optionOrdersChanged = true;
      } else {
        const filtered = curOrder.filter((l) => availableLetters.includes(l));
        const added = availableLetters.filter((l) => !filtered.includes(l));
        const merged = [...filtered, ...added];
        if (
          merged.length !== curOrder.length ||
          merged.some((val, idx) => val !== curOrder[idx])
        ) {
          nextOptionOrders[qId] = merged;
          optionOrdersChanged = true;
        }
      }
    }

    const orderChanged =
      nextOrder.length !== session.questionOrder.length ||
      nextOrder.some((id, idx) => id !== session.questionOrder[idx]);

    if (orderChanged || optionOrdersChanged) {
      setSession((prev) => {
        const synced: ExamSession = {
          ...prev,
          questionOrder: nextOrder,
          optionOrders: nextOptionOrders,
          totalQuestions: nextOrder.length,
        };
        sessionRef.current = synced;
        try {
          localStorage.setItem(LOCAL_DRAFT_PREFIX + synced.id, JSON.stringify(synced));
        } catch {
          // ignore
        }
        return synced;
      });
      void patchSession(sessionRef.current.id, {
        questionOrder: nextOrder,
        optionOrders: nextOptionOrders,
        totalQuestions: nextOrder.length,
      });
      if (currentIndex >= nextOrder.length && nextOrder.length > 0) {
        setCurrentIndex(nextOrder.length - 1);
      }
    }
  }, [
    bank,
    currentIndex,
    liveSchedule.jumlahSoal,
    patchSession,
    resetByProctorMsg,
    session.optionOrders,
    session.questionOrder,
    session.status,
  ]);

  const currentQuestion = orderedQuestions[currentIndex];

  const deadlineTs =
    session.startedAt +
    (liveSchedule.durasiMenit + (liveRemoteSession?.extraMinutes ?? session.extraMinutes)) *
      60 *
      1000;
  const remainingSec = Math.max(0, Math.floor((deadlineTs - nowTs) / 1000));

  const formatClock = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  };

  // Persist active exam lock so page refresh cannot escape an ongoing exam
  useEffect(() => {
    if (session.status === 'Mengerjakan' && !resetByProctorMsg) {
      saveActiveExamLock({
        sessionId: session.id,
        scheduleId: liveSchedule.id,
        startedAt: session.startedAt,
      });
    } else {
      saveActiveExamLock(null);
    }
  }, [liveSchedule.id, resetByProctorMsg, session.id, session.startedAt, session.status]);

  // Release fullscreen automatically once exam finishes or is locked
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) {
      stopLoudExamAlarm();
      setAlarmActive(false);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    }
  }, [resetByProctorMsg, session.status]);

  const persistSessionUpdate = useCallback(
    async (updated: ExamSession, partialPatch?: Partial<ExamSession>) => {
      setSession(updated);
      sessionRef.current = updated;
      try {
        localStorage.setItem(LOCAL_DRAFT_PREFIX + updated.id, JSON.stringify(updated));
      } catch {
        // ignore
      }

      const onlineNow = navigator.onLine && dbStatus.mode === 'firebase';
      setSavingLabel(onlineNow ? 'Menyimpan...' : 'Tersimpan Lokal');

      const syncMeta = {
        lastHeartbeat: Date.now(),
        connectionState: onlineNow ? ('online' as const) : ('offline' as const),
      };

      if (partialPatch) {
        await patchSession(updated.id, { ...partialPatch, ...syncMeta });
      } else {
        await upsertSession({ ...updated, ...syncMeta });
      }
      setSavingLabel(navigator.onLine && dbStatus.mode === 'firebase' ? 'Tersimpan' : 'Tersimpan Lokal');
    },
    [dbStatus.mode, patchSession, upsertSession]
  );

  const finalizeExam = useCallback(
    async (finalStatus: 'Selesai' | 'Dikeluarkan' = 'Selesai', reason?: string) => {
      if (finishedOnceRef.current) return;
      finishedOnceRef.current = true;
      stopLoudExamAlarm();
      setAlarmActive(false);
      saveActiveExamLock(null);

      const cur = sessionRef.current;
      const scores = calculateSessionScore(
        orderedQuestions,
        cur.questionOrder,
        cur.answers,
        cur.skorManual
      );

      const nextLogs = reason
        ? [...cur.violationLogs, { timestamp: Date.now(), reason }]
        : cur.violationLogs;

      const finalSession: ExamSession = {
        ...cur,
        status: finalStatus,
        finishedAt: Date.now(),
        answeredCount: scores.answeredCount,
        skorOtomatis: scores.skorOtomatis,
        nilaiAkhir: scores.nilaiAkhir,
        perluKoreksiEsai: scores.perluKoreksiEsai,
        violationLogs: nextLogs,
        cameraActive: false,
      };

      await persistSessionUpdate(finalSession, {
        status: finalStatus,
        finishedAt: finalSession.finishedAt,
        answeredCount: finalSession.answeredCount,
        skorOtomatis: finalSession.skorOtomatis,
        nilaiAkhir: finalSession.nilaiAkhir,
        perluKoreksiEsai: finalSession.perluKoreksiEsai,
        violationLogs: nextLogs,
        cameraActive: false,
      });
      if (sheetsConfig.autoSyncOnSubmit && sheetsConfig.webhookUrl) {
        void syncResultsToGoogleSheets([finalSession]);
      }
      setShowSubmitModal(false);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    },
    [
      orderedQuestions,
      persistSessionUpdate,
      sheetsConfig.autoSyncOnSubmit,
      sheetsConfig.webhookUrl,
      syncResultsToGoogleSheets,
    ]
  );

  // Sync admin remote actions (extraMinutes, Force Finish, Reset Login, Stopped schedule)
  useEffect(() => {
    if (liveRemoteSession) {
      remoteSeenRef.current = true;
    }

    if (remoteSeenRef.current && !liveRemoteSession && session.status === 'Mengerjakan') {
      saveActiveExamLock(null);
      try {
        localStorage.removeItem(LOCAL_DRAFT_PREFIX + session.id);
      } catch {
        // ignore
      }
      setResetByProctorMsg(
        'Sesi ujian Anda telah di-reset oleh pengawas. Anda akan diarahkan keluar ke halaman login ujian.'
      );
      const timer = setTimeout(() => {
        onExitExam();
      }, 1800);
      return () => clearTimeout(timer);
    }

    if (liveRemoteSession) {
      if (
        liveRemoteSession.extraMinutes !== session.extraMinutes ||
        liveRemoteSession.nilaiAkhir !== session.nilaiAkhir
      ) {
        setSession((prev) => {
          const synced = {
            ...prev,
            extraMinutes: liveRemoteSession.extraMinutes,
            skorManual: liveRemoteSession.skorManual,
            nilaiAkhir: liveRemoteSession.nilaiAkhir,
            perluKoreksiEsai: liveRemoteSession.perluKoreksiEsai,
          };
          sessionRef.current = synced;
          try {
            localStorage.setItem(LOCAL_DRAFT_PREFIX + synced.id, JSON.stringify(synced));
          } catch {
            // ignore
          }
          return synced;
        });
      }
      if (
        (liveRemoteSession.status === 'Selesai' || liveRemoteSession.status === 'Dikeluarkan') &&
        session.status === 'Mengerjakan'
      ) {
        void finalizeExam(
          liveRemoteSession.status,
          liveRemoteSession.status === 'Dikeluarkan'
            ? 'Ujian dikunci oleh pengawas'
            : 'Dihentikan oleh pengawas (Paksa Selesai)'
        );
      }
    }
    if (liveSchedule.status === 'Dihentikan' && session.status === 'Mengerjakan') {
      void finalizeExam('Selesai', 'Jadwal ujian dihentikan oleh pengawas');
    }
  }, [
    finalizeExam,
    liveRemoteSession,
    liveSchedule.status,
    onExitExam,
    session.extraMinutes,
    session.id,
    session.nilaiAkhir,
    session.status,
  ]);

  // Countdown tick + auto-submit when timer hits 0
  useEffect(() => {
    if (session.status !== 'Mengerjakan') return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNowTs(t);
      if (t >= deadlineTs) {
        void finalizeExam('Selesai', 'Waktu ujian habis (Auto-Submit)');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [deadlineTs, finalizeExam, session.status]);

  // Periodic live heartbeat every 20s so Live Monitoring sees online student state cleanly
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) return;
    const hb = setInterval(() => {
      const onlineNow = navigator.onLine && dbStatus.mode === 'firebase';
      void patchSession(sessionRef.current.id, {
        lastHeartbeat: Date.now(),
        cameraActive: isMediaStreamActive(streamRef.current),
        connectionState: onlineNow ? 'online' : 'offline',
      });
    }, 20_000);
    return () => clearInterval(hb);
  }, [dbStatus.mode, patchSession, resetByProctorMsg, session.status]);

  // Online / Offline connectivity listener
  useEffect(() => {
    const onOnline = () => setIsOnlineNet(true);
    const onOffline = () => setIsOnlineNet(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Capture compressed snapshot helper
  const takeAndUploadSnapshot = useCallback(
    async (reason: string) => {
      const video = videoRef.current;
      if (!video) return undefined;
      const cap = await captureCompressedSnapshot(video, 320, 0.55);
      if (!cap) return undefined;

      const uploaded = await uploadSurveillanceBlob(
        cap.blob,
        cap.dataUrl,
        liveSchedule.id,
        sessionRef.current.id,
        'jpg'
      );

      await addSurveillanceMedia({
        id: `sur_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        sessionId: sessionRef.current.id,
        scheduleId: liveSchedule.id,
        namaSiswa: sessionRef.current.namaSiswa,
        noPeserta: sessionRef.current.noPeserta,
        kelasNama: sessionRef.current.kelasNama,
        mediaType: 'snapshot',
        reason,
        url: uploaded.url,
        storagePath: uploaded.storagePath,
        sizeBytes: uploaded.sizeBytes,
        createdAt: Date.now(),
      });

      return uploaded.url;
    },
    [addSurveillanceMedia, liveSchedule.id]
  );

  // Mandatory Camera + WebRTC P2P + Periodic Snapshot / 360p Recorder lifecycle
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) return;
    let active = true;
    let snapshotTimer: ReturnType<typeof setInterval> | null = null;
    let clipTimer: ReturnType<typeof setInterval> | null = null;
    const effectiveCamMode =
      liveSchedule.modeKamera === 'off' ? 'snapshot' : liveSchedule.modeKamera;

    const startCamera = async () => {
      setCameraInitializing(true);
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraReady(false);
        setCameraInitializing(false);
        setCameraError('Peramban tidak mendukung akses kamera.');
        return;
      }
      try {
        cameraPromptPendingRef.current = true;
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 480, max: 640 },
            height: { ideal: 360, max: 360 },
            frameRate: { ideal: 12, max: 15 },
          },
          audio: false,
        });
        cameraPromptPendingRef.current = false;
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (!isMediaStreamActive(stream)) {
          stream.getTracks().forEach((t) => t.stop());
          setCameraReady(false);
          setCameraInitializing(false);
          setCameraError('Kamera tidak aktif. Aktifkan kembali kamera untuk melanjutkan ujian.');
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        stream.getVideoTracks().forEach((track) => {
          track.onended = () => {
            if (!active || sessionRef.current.status !== 'Mengerjakan') return;
            setCameraReady(false);
            setCameraError(
              'Koneksi kamera terputus saat ujian berlangsung. Nyalakan kembali kamera untuk membuka soal.'
            );
            void patchSession(sessionRef.current.id, { cameraActive: false });
          };
        });

        setCameraReady(true);
        setCameraInitializing(false);
        setCameraError(null);

        // Initial small snapshot after 2.5s so live monitoring shows preview immediately
        setTimeout(() => {
          if (active) {
            void takeAndUploadSnapshot('Foto Awal Ujian').then((url) => {
              if (url) {
                const updated: ExamSession = {
                  ...sessionRef.current,
                  lastSnapshotUrl: url,
                  cameraActive: true,
                };
                void persistSessionUpdate(updated, {
                  lastSnapshotUrl: url,
                  cameraActive: true,
                });
              }
            });
          }
        }, 2500);

        // Periodic compressed snapshot every 3 minutes (180,000 ms)
        snapshotTimer = setInterval(() => {
          void takeAndUploadSnapshot('Snapshot Berkala (3 Menit)').then((url) => {
            if (url) {
              const updated: ExamSession = {
                ...sessionRef.current,
                lastSnapshotUrl: url,
                cameraActive: true,
              };
              void persistSessionUpdate(updated, {
                lastSnapshotUrl: url,
                cameraActive: true,
              });
            }
          });
        }, 180_000);

        // WebRTC Live P2P Offer setup if modeKamera === 'webrtc_live'
        if (effectiveCamMode === 'webrtc_live' && typeof RTCPeerConnection !== 'undefined') {
          const pc = new RTCPeerConnection({
            iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
          });
          peerRef.current = pc;
          stream.getTracks().forEach((track) => pc.addTrack(track, stream));

          const candidates: Array<{
            candidate: string;
            sdpMid: string | null;
            sdpMLineIndex: number | null;
          }> = [];
          pc.onicecandidate = (ev) => {
            if (ev.candidate) {
              candidates.push({
                candidate: ev.candidate.candidate,
                sdpMid: ev.candidate.sdpMid,
                sdpMLineIndex: ev.candidate.sdpMLineIndex,
              });
              void upsertWebRtcSignal({
                id: sessionRef.current.id,
                sessionId: sessionRef.current.id,
                scheduleId: liveSchedule.id,
                offer: pc.localDescription
                  ? { type: pc.localDescription.type, sdp: pc.localDescription.sdp }
                  : undefined,
                studentCandidates: candidates,
                proctorCandidates: [],
                updatedAt: Date.now(),
              });
            }
          };

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await upsertWebRtcSignal({
            id: sessionRef.current.id,
            sessionId: sessionRef.current.id,
            scheduleId: liveSchedule.id,
            offer: { type: offer.type, sdp: offer.sdp ?? '' },
            studentCandidates: candidates,
            proctorCandidates: [],
            updatedAt: Date.now(),
          });
        }

        // Strict low-bitrate 360p recorder if modeKamera === 'record_360p'
        if (effectiveCamMode === 'record_360p') {
          const triggerShortClip = () => {
            if (!streamRef.current) return;
            const rec = createLowBandwidthRecorder(streamRef.current, (blob) => {
              void uploadSurveillanceBlob(
                blob,
                '',
                liveSchedule.id,
                sessionRef.current.id,
                'webm'
              ).then((uploaded) => {
                if (!uploaded.url) return;
                void addSurveillanceMedia({
                  id: `vid_${Date.now().toString(36)}`,
                  sessionId: sessionRef.current.id,
                  scheduleId: liveSchedule.id,
                  namaSiswa: sessionRef.current.namaSiswa,
                  noPeserta: sessionRef.current.noPeserta,
                  kelasNama: sessionRef.current.kelasNama,
                  mediaType: 'video',
                  reason: 'Klip Terkompresi 360p',
                  url: uploaded.url,
                  storagePath: uploaded.storagePath,
                  sizeBytes: uploaded.sizeBytes,
                  createdAt: Date.now(),
                });
              });
            });
            if (rec) {
              recorderRef.current = rec;
              rec.start();
              setTimeout(() => {
                if (rec.state === 'recording') rec.stop();
              }, 8000);
            }
          };
          clipTimer = setInterval(triggerShortClip, 180_000);
        }
      } catch {
        cameraPromptPendingRef.current = false;
        setCameraReady(false);
        setCameraInitializing(false);
        setCameraError(
          'Kamera wajib aktif selama ujian. Izinkan akses kamera untuk membuka kembali soal.'
        );
      }
    };

    void startCamera();

    return () => {
      active = false;
      if (snapshotTimer) clearInterval(snapshotTimer);
      if (clipTimer) clearInterval(clipTimer);
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      peerRef.current?.close();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [
    addSurveillanceMedia,
    cameraRetryTick,
    liveSchedule.id,
    liveSchedule.modeKamera,
    patchSession,
    persistSessionUpdate,
    resetByProctorMsg,
    session.status,
    takeAndUploadSnapshot,
    upsertWebRtcSignal,
  ]);

  // Apply WebRTC proctor answer & ICE candidates if present
  useEffect(() => {
    const pc = peerRef.current;
    const sig = webrtcSignals.find((w) => w.sessionId === session.id);
    if (!pc || !sig) return;

    if (sig.answer && !pc.currentRemoteDescription) {
      void pc.setRemoteDescription(new RTCSessionDescription(sig.answer as RTCSessionDescriptionInit));
    }
    for (const cand of sig.proctorCandidates ?? []) {
      void pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
  }, [session.id, webrtcSignals]);

  // Keep Web Audio unlocked on any interaction inside the exam room
  useEffect(() => {
    if (session.status !== 'Mengerjakan') {
      stopLoudExamAlarm();
      setAlarmActive(false);
      return;
    }
    const warmAudio = () => unlockExamAlarmAudio();
    window.addEventListener('pointerdown', warmAudio, { capture: true, passive: true });
    window.addEventListener('keydown', warmAudio, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', warmAudio, { capture: true });
      window.removeEventListener('keydown', warmAudio, { capture: true });
    };
  }, [session.status]);

  const recordViolation = useCallback(
    (reason: string) => {
      if (finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') return;

      const now = Date.now();
      const cur = sessionRef.current;
      const nextViolations = cur.tabViolations + 1;
      const limit = getEffectiveViolationLimit(liveSchedule.batasPelanggaranTab);
      const immediateLogs = [...cur.violationLogs, { timestamp: now, reason }];

      const immediateUpdated: ExamSession = {
        ...cur,
        tabViolations: nextViolations,
        violationLogs: immediateLogs,
      };
      void persistSessionUpdate(immediateUpdated, {
        tabViolations: nextViolations,
        violationLogs: immediateLogs,
      });

      void takeAndUploadSnapshot(`Pelanggaran: ${reason}`).then((snapUrl) => {
        if (!snapUrl) return;
        const latest = sessionRef.current;
        const enrichedLogs = latest.violationLogs.map((entry) =>
          entry.timestamp === now && entry.reason === reason
            ? { ...entry, snapshotUrl: snapUrl }
            : entry
        );
        void persistSessionUpdate(
          {
            ...latest,
            lastSnapshotUrl: snapUrl,
            violationLogs: enrichedLogs,
          },
          {
            lastSnapshotUrl: snapUrl,
            violationLogs: enrichedLogs,
          }
        );
      });

      // Strict > 3x policy: e.g. with 3x dispensasi, violation 1..3 warns, violation 4 (> 3) auto-submits
      const remainingDispensasi = Math.max(0, limit - nextViolations);
      if (shouldAutoSubmitForViolation(nextViolations, liveSchedule.batasPelanggaranTab)) {
        stopLoudExamAlarm();
        setAlarmActive(false);
        setViolationWarning(
          `Pelanggaran ke-${nextViolations} melebihi batas dispensasi (${limit}x). Jawaban Anda otomatis dikumpulkan.`
        );
        void finalizeExam(
          'Dikeluarkan',
          `Melewati batas dispensasi (${nextViolations}x > ${limit}x) — Auto-Submit`
        );
      } else if (nextViolations === limit) {
        setViolationWarning(
          `DISPENSASI HABIS (${nextViolations}/${limit}): ${reason}. Dispensasi keluar ${limit}x telah habis — jika melanggar 1 kali lagi (> ${limit}x), ujian otomatis terkirim!`
        );
      } else {
        setViolationWarning(
          `Peringatan Pelanggaran (${nextViolations}/${limit}): ${reason}. Sisa dispensasi keluar: ${remainingDispensasi}x lagi.`
        );
      }
    },
    [
      finalizeExam,
      liveSchedule.batasPelanggaranTab,
      persistSessionUpdate,
      takeAndUploadSnapshot,
    ]
  );

  // Strict browser lockdown during active exam: contextmenu, copy/cut/paste, drag, shortcuts, history back, beforeunload
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) return;

    try {
      window.history.pushState({ cbtExamLock: true }, '', window.location.href);
    } catch {
      // ignore history errors
    }

    const handlePopState = () => {
      try {
        window.history.pushState({ cbtExamLock: true }, '', window.location.href);
      } catch {
        // ignore
      }
      setViolationWarning(
        'Navigasi Kembali dinonaktifkan selama ujian berlangsung. Selesaikan ujian untuk keluar.'
      );
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    const blockClipboardOrMenu = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const check = classifyExamShortcut({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
      });
      if (!check.blocked) return;
      e.preventDefault();
      e.stopPropagation();
      if (check.recordViolation && check.reason) {
        recordViolation(check.reason);
      } else if (check.reason) {
        setViolationWarning(check.reason);
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('contextmenu', blockClipboardOrMenu, true);
    document.addEventListener('copy', blockClipboardOrMenu, true);
    document.addEventListener('cut', blockClipboardOrMenu, true);
    document.addEventListener('paste', blockClipboardOrMenu, true);
    document.addEventListener('dragstart', blockClipboardOrMenu, true);
    document.addEventListener('drop', blockClipboardOrMenu, true);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('contextmenu', blockClipboardOrMenu, true);
      document.removeEventListener('copy', blockClipboardOrMenu, true);
      document.removeEventListener('cut', blockClipboardOrMenu, true);
      document.removeEventListener('paste', blockClipboardOrMenu, true);
      document.removeEventListener('dragstart', blockClipboardOrMenu, true);
      document.removeEventListener('drop', blockClipboardOrMenu, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [recordViolation, resetByProctorMsg, session.status]);

  // Anti-cheat tab switch, app-switch, blur/focus & fullscreen exit detection + auto-alarm
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) {
      wasAwayRef.current = false;
      stopLoudExamAlarm();
      setAlarmActive(false);
      return;
    }

    const syncAlarmWithActivity = (hasFocusOverride?: boolean) => {
      if (cameraPromptPendingRef.current || finishedOnceRef.current) return;
      const fs = Boolean(document.fullscreenElement);
      const snapshot = {
        examStatus: sessionRef.current.status,
        isHidden: document.hidden,
        hasFocus:
          typeof hasFocusOverride === 'boolean' ? hasFocusOverride : document.hasFocus(),
        wasFullscreen: wasFullscreenRef.current,
        isFullscreen: fs,
      };

      const transition = evaluatePresenceTransition({
        wasAway: wasAwayRef.current,
        snapshot,
      });
      wasAwayRef.current = transition.nextWasAway;

      if (transition.shouldAlarm) {
        startLoudExamAlarm();
        setAlarmActive(true);
        setAlarmTriggerCount(getExamAlarmTriggerCount());
        if (transition.shouldRecordViolation && transition.leaveReason) {
          recordViolation(transition.leaveReason);
        }
      } else {
        stopLoudExamAlarm();
        setAlarmActive(false);
      }
    };

    const handleVisibility = () => {
      syncAlarmWithActivity();
    };
    const handleWindowBlur = () => {
      syncAlarmWithActivity(false);
    };
    const handleWindowFocus = () => {
      syncAlarmWithActivity(true);
    };
    const handlePageHide = () => {
      syncAlarmWithActivity(false);
    };
    const handleFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      if (fs) {
        wasFullscreenRef.current = true;
        setWasFullscreenEntered(true);
      }
      setIsFullscreen(fs);
      syncAlarmWithActivity();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('fullscreenchange', handleFsChange);
      stopLoudExamAlarm();
    };
  }, [recordViolation, resetByProctorMsg, session.status]);

  const requestFullscreen = async () => {
    unlockExamAlarmAudio();
    try {
      if (!document.fullscreenElement && document.fullscreenEnabled) {
        await document.documentElement.requestFullscreen();
        wasFullscreenRef.current = true;
        setWasFullscreenEntered(true);
        setIsFullscreen(true);
        // Clear any pending fullscreen-exit alarm state upon restore
        if (!document.hidden && document.hasFocus()) {
          wasAwayRef.current = false;
          stopLoudExamAlarm();
          setAlarmActive(false);
        }
      }
    } catch {
      setViolationWarning(
        'Browser menolak mode layar penuh otomatis. Tekan tombol Aktifkan Layar Penuh untuk melanjutkan.'
      );
    }
  };

  const updateAnswer = (qId: string, updater: (prev: StudentAnswerValue) => StudentAnswerValue) => {
    const cur = sessionRef.current;
    const prevAns = cur.answers[qId] ?? {};
    const nextAnswers = {
      ...cur.answers,
      [qId]: updater(prevAns),
    };
    const scores = calculateSessionScore(
      orderedQuestions,
      cur.questionOrder,
      nextAnswers,
      cur.skorManual
    );

    const updated: ExamSession = {
      ...cur,
      currentQuestionIndex: currentIndex,
      answers: nextAnswers,
      answeredCount: scores.answeredCount,
      skorOtomatis: scores.skorOtomatis,
      nilaiAkhir: scores.nilaiAkhir,
      perluKoreksiEsai: scores.perluKoreksiEsai,
    };
    void persistSessionUpdate(updated, {
      currentQuestionIndex: currentIndex,
      answers: nextAnswers,
      answeredCount: scores.answeredCount,
      skorOtomatis: scores.skorOtomatis,
      nilaiAkhir: scores.nilaiAkhir,
      perluKoreksiEsai: scores.perluKoreksiEsai,
    });
  };

  const toggleRagu = (qId: string) => {
    updateAnswer(qId, (prev) => ({ ...prev, ragu: !prev.ragu }));
  };

  if (resetByProctorMsg) {
    return (
      <div className="min-h-screen bg-[#f3f4f6] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl bg-white border border-amber-200 shadow-sm p-6 text-center">
          <div className="mx-auto h-12 w-12 rounded-full bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">Sesi Ujian Di-Reset Pengawas</h1>
          <p className="mt-2 text-sm text-slate-600">{resetByProctorMsg}</p>
          <button
            type="button"
            onClick={onExitExam}
            className="mt-5 w-full rounded-lg bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
          >
            Kembali Sekarang
          </button>
        </div>
      </div>
    );
  }

  if (session.status === 'Selesai' || session.status === 'Dikeluarkan') {
    const passed = session.nilaiAkhir >= liveSchedule.kkm;
    const autoSubmitted = session.status === 'Dikeluarkan';
    return (
      <div
        data-testid="exam-completed-screen"
        data-exam-status={session.status}
        className="min-h-screen bg-[#f3f4f6] flex items-center justify-center p-4"
      >
        <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8 text-center">
          <div
            className={`mx-auto h-14 w-14 rounded-full border flex items-center justify-center ${
              autoSubmitted
                ? 'bg-rose-50 border-rose-200 text-rose-600'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            {autoSubmitted ? (
              <ShieldAlert className="h-7 w-7" />
            ) : (
              <CheckCircle2 className="h-7 w-7" />
            )}
          </div>
          <h1 className="mt-4 text-2xl font-bold text-slate-900">
            {autoSubmitted ? 'Ujian Terkirim Otomatis' : 'Ujian Telah Selesai'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {session.namaSiswa} · <span className="font-mono">{session.noPeserta}</span> ·{' '}
            {session.kelasNama}
          </p>

          {autoSubmitted && (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              Sesi dikumpulkan otomatis karena pelanggaran melebihi batas toleransi (
              {session.tabViolations}x &gt; {effectiveViolationLimit}x). Jawaban terakhir Anda
              tetap tersimpan dan dinilai.
            </div>
          )}

          <div className="mt-6 rounded-xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-2 gap-4 text-left">
            <div>
              <p className="text-xs text-slate-500">Mata Pelajaran</p>
              <p className="font-semibold text-slate-900 text-sm">{session.mapelNama}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Soal Terjawab</p>
              <p className="font-semibold text-slate-900 text-sm tabular-nums">
                {session.answeredCount} / {session.totalQuestions}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Nilai Sementara</p>
              <p className="text-2xl font-extrabold text-emerald-800 tabular-nums">
                {session.nilaiAkhir}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Status</p>
              <div className="mt-1">
                {session.perluKoreksiEsai ? (
                  <StatusBadge tone="blue" label="Menunggu Koreksi Esai" />
                ) : (
                  <StatusBadge
                    tone={passed ? 'green' : 'yellow'}
                    label={passed ? 'Tuntas KKM' : 'Di Bawah KKM'}
                  />
                )}
              </div>
            </div>
          </div>

          <p className="mt-4 text-xs text-slate-500">
            Mode layar penuh dan kunci ujian telah dilepas. Anda sekarang dapat meninggalkan
            halaman atau menggunakan aplikasi lain.
          </p>

          <button
            type="button"
            data-testid="exit-completed-exam-btn"
            onClick={onExitExam}
            className="mt-5 w-full rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[46px]"
          >
            Kembali ke Halaman Utama
          </button>
        </div>
      </div>
    );
  }

  const doubtfulCount = orderedQuestions.filter((q) => session.answers[q.id]?.ragu).length;
  const answeredTotal = orderedQuestions.filter((q) =>
    isQuestionAnswered(q, session.answers[q.id])
  ).length;
  const cameraLockBlocking = !cameraInitializing && (!cameraReady || Boolean(cameraError));
  const fullscreenLockBlocking = fullscreenSupported && !isFullscreen;

  return (
    <div
      data-testid="exam-room-root"
      data-alarm-active={alarmActive ? 'true' : 'false'}
      data-alarm-count={alarmTriggerCount}
      data-fullscreen-active={isFullscreen ? 'true' : 'false'}
      data-camera-ready={cameraReady ? 'true' : 'false'}
      className="fixed inset-0 z-50 h-screen w-screen overflow-y-auto bg-[#f3f4f6] flex flex-col select-none"
    >
      {/* Sticky Exam Header */}
      <header className="sticky top-0 z-30 bg-[#064e3b] text-white shadow-sm">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-emerald-200 truncate">
              {liveSchedule.mapelNama} · {liveSchedule.judul}
            </p>
            <p className="text-sm sm:text-base font-bold truncate">
              {session.namaSiswa}{' '}
              <span className="font-mono text-xs font-normal text-emerald-100">
                ({session.noPeserta} · {session.kelasNama})
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-mono font-bold tabular-nums ${
                remainingSec <= 60
                  ? 'bg-rose-600 text-white'
                  : remainingSec <= 300
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-[#065f46] text-white border border-emerald-400/30'
              }`}
              aria-label="Sisa waktu ujian"
            >
              <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formatClock(remainingSec)}</span>
            </div>

            <div className="hidden md:flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium">
              {isOnlineNet && dbStatus.mode === 'firebase' ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-300" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-300" />
              )}
              <span>{savingLabel}</span>
            </div>

            <span className="hidden lg:inline-flex items-center gap-1 rounded-lg bg-emerald-900/80 border border-emerald-400/30 px-2.5 py-1.5 text-xs font-medium text-emerald-100">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mode Ujian Ketat</span>
            </span>

            {fullscreenSupported && !isFullscreen && (
              <button
                type="button"
                onClick={() => void requestFullscreen()}
                title="Aktifkan Layar Penuh"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs font-medium text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Layar Penuh</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {alarmActive && (
        <div
          data-testid="exam-alarm-banner"
          role="alert"
          aria-live="assertive"
          className="bg-rose-700 text-white border-b-2 border-rose-900 px-4 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 shadow-md"
        >
          <div className="flex items-center gap-2.5 font-bold">
            <Volume2 className="h-5 w-5 shrink-0 animate-bounce" aria-hidden="true" />
            <span>
              ALARM AKTIF! Anda terdeteksi keluar, berpindah aplikasi, atau keluar layar penuh —
              segera kembali agar alarm mati otomatis. (Pelanggaran ke-{session.tabViolations} /
              dispensasi maks {effectiveViolationLimit}x · auto-submit jika &gt;{' '}
              {effectiveViolationLimit}x)
            </span>
          </div>
          {wasFullscreenRef.current && !isFullscreen && (
            <button
              type="button"
              onClick={() => void requestFullscreen()}
              className="rounded-lg bg-white text-rose-800 px-3 py-1.5 text-xs font-bold hover:bg-rose-50 shrink-0"
            >
              Aktifkan Layar Penuh Kembali
            </button>
          )}
        </div>
      )}

      {violationWarning && (
        <div
          role="alert"
          data-testid="violation-warning-banner"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs sm:text-sm text-amber-900 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>{violationWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setViolationWarning(null)}
            className="text-xs font-semibold underline shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      <main className="flex-1 mx-auto w-full max-w-7xl px-3 sm:px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Question Area */}
        <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200 shadow-sm p-5 sm:p-7">
          {currentQuestion ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-8 px-3 items-center justify-center rounded-lg bg-[#047857] text-white text-sm font-bold tabular-nums">
                    Soal No. {currentIndex + 1}
                  </span>
                  <StatusBadge
                    tone="blue"
                    showIcon={false}
                    label={
                      currentQuestion.tipe === 'PG'
                        ? 'Pilihan Ganda Biasa'
                        : currentQuestion.tipe === 'PG_KOMPLEKS'
                          ? 'Pilihan Ganda Kompleks'
                          : currentQuestion.tipe === 'BENAR_SALAH'
                            ? 'Benar dan Salah'
                            : currentQuestion.tipe === 'MENJODOHKAN'
                              ? 'Menjodohkan'
                              : currentQuestion.tipe === 'ISIAN'
                                ? 'Isian Singkat'
                                : 'Esai'
                    }
                  />
                </div>

                <button
                  type="button"
                  onClick={() => toggleRagu(currentQuestion.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors min-h-[38px] ${
                    session.answers[currentQuestion.id]?.ragu
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {session.answers[currentQuestion.id]?.ragu
                      ? 'Ditandai Ragu-Ragu'
                      : 'Tandai Ragu-Ragu'}
                  </span>
                </button>
              </div>

              <div className="mt-5 space-y-5">
                <RichContent
                  html={currentQuestion.pertanyaanHtml}
                  plainText={currentQuestion.pertanyaan}
                  gambarUrl={currentQuestion.gambarUrl}
                  imageAlt={`Ilustrasi soal nomor ${currentIndex + 1}`}
                  className="text-base sm:text-lg text-slate-900 leading-relaxed font-medium"
                  imageClassName="max-h-72 rounded-lg border border-slate-200 object-contain bg-slate-50 p-1"
                />

                {/* PG Single */}
                {currentQuestion.tipe === 'PG' && (currentQuestion.opsi || currentQuestion.opsiImages) && (
                  <div className="space-y-2.5">
                    {(session.optionOrders[currentQuestion.id] ??
                      (['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                    )
                      .filter((letter) =>
                        Boolean(currentQuestion.opsi?.[letter] || currentQuestion.opsiImages?.[letter])
                      )
                      .map((origLetter, displayIdx) => {
                        const displayLabel = ['A', 'B', 'C', 'D', 'E'][displayIdx] ?? origLetter;
                        const selected = session.answers[currentQuestion.id]?.pg === origLetter;
                        const optImg = currentQuestion.opsiImages?.[origLetter];
                        return (
                          <button
                            key={origLetter}
                            type="button"
                            onClick={() =>
                              updateAnswer(currentQuestion.id, (prev) => ({
                                ...prev,
                                pg: origLetter,
                              }))
                            }
                            className={`w-full text-left rounded-xl border p-3.5 sm:p-4 flex items-start gap-3.5 transition-colors min-h-[48px] ${
                              selected
                                ? 'border-[#047857] bg-emerald-50 text-emerald-950 ring-1 ring-[#047857]'
                                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            <span
                              className={`h-7 w-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 ${
                                selected
                                  ? 'bg-[#047857] text-white'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {displayLabel}
                            </span>
                            <div className="flex-1 space-y-2 pt-0.5">
                              {currentQuestion.opsi?.[origLetter] && (
                                <span className="block text-sm sm:text-base">
                                  {currentQuestion.opsi[origLetter]}
                                </span>
                              )}
                              {optImg && (
                                <img
                                  src={optImg}
                                  alt={`Gambar opsi ${displayLabel}`}
                                  draggable={false}
                                  className="max-h-36 rounded-lg border border-slate-200 bg-white p-1 object-contain"
                                />
                              )}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                )}

                {/* PG Kompleks */}
                {currentQuestion.tipe === 'PG_KOMPLEKS' && (currentQuestion.opsi || currentQuestion.opsiImages) && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-slate-500">
                      Pilih satu atau lebih jawaban yang benar:
                    </p>
                    {(session.optionOrders[currentQuestion.id] ??
                      (['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                    )
                      .filter((letter) =>
                        Boolean(currentQuestion.opsi?.[letter] || currentQuestion.opsiImages?.[letter])
                      )
                      .map((origLetter, displayIdx) => {
                        const displayLabel = ['A', 'B', 'C', 'D', 'E'][displayIdx] ?? origLetter;
                        const picked = session.answers[currentQuestion.id]?.kompleks ?? [];
                        const selected = picked.includes(origLetter);
                        const optImg = currentQuestion.opsiImages?.[origLetter];
                        return (
                          <button
                            key={origLetter}
                            type="button"
                            onClick={() =>
                              updateAnswer(currentQuestion.id, (prev) => {
                                const list = prev.kompleks ?? [];
                                return {
                                  ...prev,
                                  kompleks: list.includes(origLetter)
                                    ? list.filter((x) => x !== origLetter)
                                    : [...list, origLetter],
                                };
                              })
                            }
                            className={`w-full text-left rounded-xl border p-3.5 sm:p-4 flex items-start gap-3.5 transition-colors min-h-[48px] ${
                              selected
                                ? 'border-[#047857] bg-emerald-50 text-emerald-950 ring-1 ring-[#047857]'
                                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            <span
                              className={`h-6 w-6 rounded border text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                                selected
                                  ? 'bg-[#047857] border-[#047857] text-white'
                                  : 'bg-white border-slate-300 text-slate-500'
                              }`}
                            >
                              {selected ? '✓' : displayLabel}
                            </span>
                            <div className="flex-1 space-y-2">
                              {currentQuestion.opsi?.[origLetter] && (
                                <span className="block text-sm sm:text-base">
                                  {currentQuestion.opsi[origLetter]}
                                </span>
                              )}
                              {optImg && (
                                <img
                                  src={optImg}
                                  alt={`Gambar opsi ${displayLabel}`}
                                  draggable={false}
                                  className="max-h-36 rounded-lg border border-slate-200 bg-white p-1 object-contain"
                                />
                              )}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                )}

                {/* Benar / Salah */}
                {currentQuestion.tipe === 'BENAR_SALAH' && (
                  <div className="grid grid-cols-2 gap-3">
                    {(['BENAR', 'SALAH'] as const).map((choice) => {
                      const selected =
                        session.answers[currentQuestion.id]?.benarSalah === choice;
                      return (
                        <button
                          key={choice}
                          type="button"
                          onClick={() =>
                            updateAnswer(currentQuestion.id, (prev) => ({
                              ...prev,
                              benarSalah: choice,
                            }))
                          }
                          className={`rounded-xl border py-4 px-4 text-sm font-bold transition-colors min-h-[52px] ${
                            selected
                              ? 'border-[#047857] bg-emerald-50 text-emerald-900 ring-1 ring-[#047857]'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          {choice === 'BENAR' ? 'BENAR' : 'SALAH'}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Menjodohkan */}
                {currentQuestion.tipe === 'MENJODOHKAN' && currentQuestion.pasangan && (
                  <div className="space-y-3">
                    <p className="text-xs font-medium text-slate-500">
                      Pilih pasangan yang tepat untuk setiap pernyataan di sebelah kiri:
                    </p>
                    {currentQuestion.pasangan.map((pair) => {
                      const rightChoices = currentQuestion.pasangan!.map((p) => p.kanan);
                      const chosen =
                        session.answers[currentQuestion.id]?.menjodohkan?.[pair.id] ?? '';
                      return (
                        <div
                          key={pair.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center"
                        >
                          <div className="text-sm font-semibold text-slate-800">{pair.kiri}</div>
                          <select
                            aria-label={`Pasangan untuk ${pair.kiri}`}
                            value={chosen}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateAnswer(currentQuestion.id, (prev) => ({
                                ...prev,
                                menjodohkan: {
                                  ...(prev.menjodohkan ?? {}),
                                  [pair.id]: val,
                                },
                              }));
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#047857] focus:outline-none"
                          >
                            <option value="">-- Pilih Pasangan --</option>
                            {rightChoices.map((rc) => (
                              <option key={rc} value={rc}>
                                {rc}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Isian Singkat */}
                {currentQuestion.tipe === 'ISIAN' && (
                  <div>
                    <label
                      htmlFor="isian-input"
                      className="block text-xs font-medium text-slate-500 mb-1.5"
                    >
                      Ketik jawaban singkat Anda:
                    </label>
                    <input
                      id="isian-input"
                      type="text"
                      value={session.answers[currentQuestion.id]?.isian ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateAnswer(currentQuestion.id, (prev) => ({ ...prev, isian: val }));
                      }}
                      placeholder="Tulis jawaban singkat di sini..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>
                )}

                {/* Uraian / Esai */}
                {currentQuestion.tipe === 'URAIAN' && (
                  <div>
                    <label
                      htmlFor="uraian-input"
                      className="block text-xs font-medium text-slate-500 mb-1.5"
                    >
                      Tulis jawaban uraian Anda dengan jelas:
                    </label>
                    <textarea
                      id="uraian-input"
                      rows={5}
                      value={session.answers[currentQuestion.id]?.uraian ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateAnswer(currentQuestion.id, (prev) => ({ ...prev, uraian: val }));
                      }}
                      placeholder="Tulis uraian jawaban di sini..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>
                )}
              </div>

              <div className="mt-7 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[44px]"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>

                {currentIndex < orderedQuestions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIndex((i) => Math.min(orderedQuestions.length - 1, i + 1))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[44px]"
                  >
                    <span>Selanjutnya</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowSubmitModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[44px]"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>Selesai &amp; Kumpulkan</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-600">Tidak ada butir soal pada jadwal ini.</p>
          )}
        </section>

        {/* Right Sidebar: Mandatory Camera Preview + Question Navigator */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-4">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <Camera className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>Kamera Pengawas (Wajib Aktif)</span>
              </div>
              <StatusBadge
                tone={cameraReady ? 'green' : cameraError ? 'red' : 'blue'}
                label={
                  cameraReady
                    ? liveSchedule.modeKamera === 'webrtc_live'
                      ? 'Live WebRTC'
                      : liveSchedule.modeKamera === 'record_360p'
                        ? '360p Hemat'
                        : 'Kamera Aktif'
                    : cameraError
                      ? 'Terputus'
                      : 'Memulai...'
                }
              />
            </div>
            <div className="overflow-hidden rounded-lg bg-slate-900 aspect-video flex items-center justify-center">
              {cameraError ? (
                <p className="px-3 text-center text-xs text-rose-200">{cameraError}</p>
              ) : (
                <video
                  ref={videoRef}
                  data-testid="exam-camera-video"
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full object-cover scale-x-[-1]"
                />
              )}
            </div>
          </div>

          <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-slate-900">Navigasi Nomor Soal</h2>
              <span className="text-xs font-semibold text-slate-600 tabular-nums">
                {answeredTotal}/{orderedQuestions.length} Terjawab
              </span>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-5 gap-2">
              {orderedQuestions.map((q, idx) => {
                const ans = session.answers[q.id];
                const isRagu = Boolean(ans?.ragu);
                const isAnswered = isQuestionAnswered(q, ans);
                const isCurrent = idx === currentIndex;

                let cls = 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
                if (isRagu) {
                  cls = 'bg-amber-400 text-slate-950 border-amber-500';
                } else if (isAnswered) {
                  cls = 'bg-[#047857] text-white border-[#047857]';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    aria-label={`Soal nomor ${idx + 1}`}
                    className={`h-10 rounded-lg border text-xs font-bold tabular-nums transition-all ${cls} ${
                      isCurrent ? 'ring-2 ring-offset-2 ring-emerald-700' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-[#047857]" /> Dijawab ({answeredTotal})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-amber-400" /> Ragu ({doubtfulCount})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-slate-200" /> Belum (
                {orderedQuestions.length - answeredTotal})
              </span>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-600">
              <span>Dispensasi Keluar Aplikasi</span>
              <span
                data-testid="exam-violation-counter"
                className="font-mono font-bold text-slate-900 tabular-nums"
              >
                {session.tabViolations} / maks {effectiveViolationLimit} (sisa{' '}
                {Math.max(0, effectiveViolationLimit - session.tabViolations)}x)
              </span>
            </div>

            <button
              type="button"
              data-testid="finish-exam-btn"
              onClick={() => setShowSubmitModal(true)}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[44px]"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Selesaikan Ujian</span>
            </button>
          </div>
        </aside>
      </main>

      {/* Camera Loss Lock Overlay */}
      {cameraLockBlocking && (
        <div
          data-testid="camera-required-overlay"
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl border border-rose-200 text-center space-y-4">
            <div className="mx-auto h-14 w-14 rounded-full bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
              <VideoOff className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Kamera Pengawas Terputus</h2>
            <p className="text-sm text-slate-600">
              {cameraError ??
                'Kamera wajib tetap aktif selama ujian berlangsung. Aktifkan kamera untuk membuka kembali soal ujian.'}
            </p>
            <button
              type="button"
              onClick={() => setCameraRetryTick((n) => n + 1)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[46px]"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span>Aktifkan Kamera Kembali</span>
            </button>
          </div>
        </div>
      )}

      {/* Mandatory Fullscreen Lock Overlay */}
      {!cameraLockBlocking && fullscreenLockBlocking && (
        <div
          data-testid="fullscreen-lock-overlay"
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/88 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl border border-emerald-200 text-center space-y-4">
            <div className="mx-auto h-14 w-14 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
              <Maximize2 className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              {wasFullscreenEntered
                ? 'Layar Penuh Ditutup!'
                : 'Masuk Mode Layar Penuh Aplikasi Ujian'}
            </h2>
            <p className="text-sm text-slate-600">
              {wasFullscreenEntered
                ? 'Anda keluar dari mode layar penuh. Segera kembali ke mode layar penuh untuk mematikan alarm dan melanjutkan ujian.'
                : 'Selama mengerjakan ujian, tampilan wajib berada dalam mode layar penuh hingga ujian selesai dikumpulkan.'}
            </p>
            <button
              type="button"
              data-testid="enter-fullscreen-btn"
              onClick={() => void requestFullscreen()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[46px]"
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
              <span>Aktifkan Layar Penuh Ujian</span>
            </button>
          </div>
        </div>
      )}

      {showSubmitModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-modal-title"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 id="submit-modal-title" className="text-lg font-bold text-slate-900">
              Konfirmasi Pengumpulan Ujian
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Pastikan semua jawaban sudah diperiksa. Setelah dikirim, Anda tidak dapat mengubah
              jawaban kembali dan mode layar penuh akan dibuka.
            </p>
            <div className="mt-4 rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">Dijawab:</span>
                <strong className="tabular-nums">
                  {answeredTotal} dari {orderedQuestions.length} soal
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Ditandai Ragu-Ragu:</span>
                <strong className="tabular-nums text-amber-700">{doubtfulCount} soal</strong>
              </div>
            </div>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="flex-1 rounded-lg border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                data-testid="confirm-submit-exam-btn"
                onClick={() => void finalizeExam('Selesai')}
                className="flex-1 rounded-lg bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
              >
                Ya, Kumpulkan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
