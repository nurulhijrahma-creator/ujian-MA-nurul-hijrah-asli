import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Maximize2,
  Send,
  ShieldAlert,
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
import { resolveLeaveReason, shouldSoundExamAlarm } from '../../utils/examAlarm';
import { calculateSessionScore, isQuestionAnswered } from '../../utils/scoring';
import type {
  ExamSchedule,
  ExamSession,
  OptionLetter,
  StudentAnswerValue,
} from '../../types';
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
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [alarmActive, setAlarmActive] = useState(false);
  const [alarmTriggerCount, setAlarmTriggerCount] = useState(0);
  const [resetByProctorMsg, setResetByProctorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const finishedOnceRef = useRef(false);
  const remoteSeenRef = useRef(Boolean(liveRemoteSession));
  const wasFullscreenRef = useRef(false);
  const cameraPromptPendingRef = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const bank = banks.find((b) => b.id === liveSchedule.bankId);
  const orderedQuestions = useMemo(() => {
    if (!bank) return [];
    const map = new Map(bank.questions.map((q) => [q.id, q]));
    return session.questionOrder.map((id) => map.get(id)).filter((q): q is NonNullable<typeof q> => Boolean(q));
  }, [bank, session.questionOrder]);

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
      };

      await persistSessionUpdate(finalSession, {
        status: finalStatus,
        finishedAt: finalSession.finishedAt,
        answeredCount: finalSession.answeredCount,
        skorOtomatis: finalSession.skorOtomatis,
        nilaiAkhir: finalSession.nilaiAkhir,
        perluKoreksiEsai: finalSession.perluKoreksiEsai,
        violationLogs: nextLogs,
      });
      if (sheetsConfig.autoSyncOnSubmit && sheetsConfig.webhookUrl) {
        void syncResultsToGoogleSheets([finalSession]);
      }
      setShowSubmitModal(false);
    },
    [orderedQuestions, persistSessionUpdate, sheetsConfig.autoSyncOnSubmit, sheetsConfig.webhookUrl, syncResultsToGoogleSheets]
  );

  // Sync admin remote actions (extraMinutes, Force Finish, Reset Login, Stopped schedule)
  useEffect(() => {
    if (liveRemoteSession) {
      remoteSeenRef.current = true;
    }

    if (remoteSeenRef.current && !liveRemoteSession && session.status === 'Mengerjakan') {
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

  // Camera + WebRTC P2P + Periodic Snapshot / 360p Recorder lifecycle
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || liveSchedule.modeKamera === 'off') return;
    let active = true;
    let snapshotTimer: ReturnType<typeof setInterval> | null = null;
    let clipTimer: ReturnType<typeof setInterval> | null = null;

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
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
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraReady(true);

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
        if (liveSchedule.modeKamera === 'webrtc_live' && typeof RTCPeerConnection !== 'undefined') {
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
        if (liveSchedule.modeKamera === 'record_360p') {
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
        setCameraError('Kamera tidak diizinkan / tidak tersedia.');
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
    };
  }, [
    addSurveillanceMedia,
    liveSchedule.id,
    liveSchedule.modeKamera,
    persistSessionUpdate,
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

  // Anti-cheat tab switch, app-switch, blur/focus & fullscreen exit detection + auto-alarm
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) {
      stopLoudExamAlarm();
      setAlarmActive(false);
      return;
    }
    let lastRecorded = 0;

    const recordViolation = (reason: string) => {
      const now = Date.now();
      if (now - lastRecorded < 2000) return;
      lastRecorded = now;

      const cur = sessionRef.current;
      const nextViolations = cur.tabViolations + 1;
      const limit = liveSchedule.batasPelanggaranTab;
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

      if (limit > 0 && nextViolations >= limit) {
        stopLoudExamAlarm();
        setAlarmActive(false);
        setViolationWarning(
          `Batas pelanggaran (${limit}x) terlewati. Ujian Anda dikunci dan dikirim otomatis.`
        );
        void finalizeExam('Dikeluarkan', `Melewati batas pelanggaran tab (${limit}x)`);
      } else {
        setViolationWarning(
          `Peringatan Pelanggaran (${nextViolations}${limit > 0 ? `/${limit}` : ''}): ${reason}. Harap tetap berada di halaman ujian.`
        );
      }
    };

    const syncAlarmWithActivity = (hasFocusOverride?: boolean) => {
      if (cameraPromptPendingRef.current) return;
      const fs = Boolean(document.fullscreenElement);
      const snapshot = {
        examStatus: sessionRef.current.status,
        isHidden: document.hidden,
        hasFocus:
          typeof hasFocusOverride === 'boolean' ? hasFocusOverride : document.hasFocus(),
        wasFullscreen: wasFullscreenRef.current,
        isFullscreen: fs,
      };

      if (shouldSoundExamAlarm(snapshot)) {
        startLoudExamAlarm();
        setAlarmActive(true);
        setAlarmTriggerCount(getExamAlarmTriggerCount());
        const reason = resolveLeaveReason(snapshot);
        if (reason) recordViolation(reason);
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
  }, [
    finalizeExam,
    liveSchedule.batasPelanggaranTab,
    persistSessionUpdate,
    resetByProctorMsg,
    session.status,
    takeAndUploadSnapshot,
  ]);

  const requestFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // ignore if browser blocks fullscreen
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
    return (
      <div className="min-h-screen bg-[#f3f4f6] flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8 text-center">
          <div className="mx-auto h-14 w-14 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
            {session.status === 'Selesai' ? (
              <CheckCircle2 className="h-7 w-7" />
            ) : (
              <ShieldAlert className="h-7 w-7 text-rose-600" />
            )}
          </div>
          <h1 className="mt-4 text-2xl font-bold text-slate-900">
            {session.status === 'Selesai' ? 'Ujian Telah Selesai' : 'Ujian Dikunci Pengawas'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {session.namaSiswa} · <span className="font-mono">{session.noPeserta}</span> · {session.kelasNama}
          </p>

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

          <button
            type="button"
            onClick={onExitExam}
            className="mt-6 w-full rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[46px]"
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

  return (
    <div
      data-testid="exam-room-root"
      data-alarm-active={alarmActive ? 'true' : 'false'}
      data-alarm-count={alarmTriggerCount}
      className="min-h-screen bg-[#f3f4f6] flex flex-col"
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

            {!isFullscreen && (
              <button
                type="button"
                onClick={() => void requestFullscreen()}
                title="Aktifkan Layar Penuh"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1.5 text-xs font-medium text-white"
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
              ALARM AKTIF! Anda terdeteksi keluar atau menggunakan aplikasi lain — segera kembali
              ke halaman ujian agar alarm mati otomatis.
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
                        ? 'Pilihan Ganda'
                        : currentQuestion.tipe === 'PG_KOMPLEKS'
                          ? 'PG Kompleks'
                          : currentQuestion.tipe === 'BENAR_SALAH'
                            ? 'Benar / Salah'
                            : currentQuestion.tipe === 'MENJODOHKAN'
                              ? 'Menjodohkan'
                              : currentQuestion.tipe === 'ISIAN'
                                ? 'Isian Singkat'
                                : 'Uraian'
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
                  <span>{session.answers[currentQuestion.id]?.ragu ? 'Ditandai Ragu-Ragu' : 'Tandai Ragu-Ragu'}</span>
                </button>
              </div>

              <div className="mt-5 space-y-5">
                {currentQuestion.gambarUrl && (
                  <img
                    src={currentQuestion.gambarUrl}
                    alt={`Ilustrasi soal nomor ${currentIndex + 1}`}
                    className="max-h-72 rounded-lg border border-slate-200 object-contain bg-slate-50 p-1"
                  />
                )}

                <p className="text-base sm:text-lg text-slate-900 leading-relaxed whitespace-pre-line font-medium">
                  {currentQuestion.pertanyaan}
                </p>

                {/* PG Single */}
                {currentQuestion.tipe === 'PG' && currentQuestion.opsi && (
                  <div className="space-y-2.5">
                    {(session.optionOrders[currentQuestion.id] ??
                      (['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                    )
                      .filter((letter) => Boolean(currentQuestion.opsi?.[letter]))
                      .map((origLetter, displayIdx) => {
                        const displayLabel = ['A', 'B', 'C', 'D', 'E'][displayIdx] ?? origLetter;
                        const selected = session.answers[currentQuestion.id]?.pg === origLetter;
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
                            <span className="text-sm sm:text-base pt-0.5">
                              {currentQuestion.opsi?.[origLetter]}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                )}

                {/* PG Kompleks */}
                {currentQuestion.tipe === 'PG_KOMPLEKS' && currentQuestion.opsi && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-slate-500">
                      Pilih satu atau lebih jawaban yang benar:
                    </p>
                    {(session.optionOrders[currentQuestion.id] ??
                      (['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                    )
                      .filter((letter) => Boolean(currentQuestion.opsi?.[letter]))
                      .map((origLetter, displayIdx) => {
                        const displayLabel = ['A', 'B', 'C', 'D', 'E'][displayIdx] ?? origLetter;
                        const picked = session.answers[currentQuestion.id]?.kompleks ?? [];
                        const selected = picked.includes(origLetter);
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
                            <span className="text-sm sm:text-base">
                              {currentQuestion.opsi?.[origLetter]}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                )}

                {/* Benar / Salah */}
                {currentQuestion.tipe === 'BENAR_SALAH' && (
                  <div className="grid grid-cols-2 gap-3">
                    {(['BENAR', 'SALAH'] as const).map((choice) => {
                      const selected = session.answers[currentQuestion.id]?.benarSalah === choice;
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

        {/* Right Sidebar: Question Navigator + Camera Preview */}
        <aside className="lg:col-span-4 space-y-4">
          {liveSchedule.modeKamera !== 'off' && (
            <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-4">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <Camera className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>Kamera Pengawas</span>
                </div>
                <StatusBadge
                  tone={cameraReady ? 'green' : cameraError ? 'yellow' : 'gray'}
                  label={
                    cameraReady
                      ? liveSchedule.modeKamera === 'webrtc_live'
                        ? 'Live WebRTC'
                        : liveSchedule.modeKamera === 'record_360p'
                          ? '360p Hemat'
                          : 'Snapshot Berkala'
                      : cameraError
                        ? 'Nonaktif'
                        : 'Memulai...'
                  }
                />
              </div>
              <div className="overflow-hidden rounded-lg bg-slate-900 aspect-video flex items-center justify-center">
                {cameraError ? (
                  <p className="px-3 text-center text-xs text-slate-300">{cameraError}</p>
                ) : (
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="h-full w-full object-cover scale-x-[-1]"
                  />
                )}
              </div>
            </div>
          )}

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
                <span className="h-3 w-3 rounded bg-slate-200" /> Belum ({orderedQuestions.length - answeredTotal})
              </span>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
              <span>Pelanggaran Pindah Tab</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {session.tabViolations}
                {liveSchedule.batasPelanggaranTab > 0 ? ` / ${liveSchedule.batasPelanggaranTab}` : ''}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[44px]"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Selesaikan Ujian</span>
            </button>
          </div>
        </aside>
      </main>

      {showSubmitModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200">
            <h3 id="submit-modal-title" className="text-lg font-bold text-slate-900">
              Konfirmasi Pengumpulan Ujian
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Pastikan semua jawaban sudah diperiksa. Setelah dikirim, Anda tidak dapat mengubah
              jawaban kembali.
            </p>
            <div className="mt-4 rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">Dijawab:</span>
                <strong className="tabular-nums">{answeredTotal} dari {orderedQuestions.length} soal</strong>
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
