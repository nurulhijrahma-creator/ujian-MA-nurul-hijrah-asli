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
  Megaphone,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  Send,
  ShieldAlert,
  Star,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  enforceMaxExamVolume,
  getAudioGuardSnapshot,
  getExamAlarmTriggerCount,
  playFaceWarningBeep,
  playMaxVolumeVerificationChime,
  playProctorWarningChime,
  playVolumeBoostAlertBeep,
  setExamAudioVolumeBoost,
  startLoudExamAlarm,
  startVolumeTamperMonitor,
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
  MAX_FACE_VIOLATION_TOLERANCE,
  analyzeFaceFramePixels,
  evaluateFaceMissingStreak,
  type FaceCheckStatus,
} from '../../utils/faceDetection';
import {
  classifyExamShortcut,
  isMediaStreamActive,
  saveActiveExamLock,
} from '../../utils/examSecurity';
import { evaluateVolumeTamperEvent } from '../../utils/volumeGuard';
import {
  acknowledgeProctorWarnings,
  areProctorWarningsEqual,
  formatSenderRoleLabel,
  getUnreadProctorWarnings,
  mergeProctorWarnings,
} from '../../utils/proctorWarnings';
import {
  calculateSessionScore,
  isQuestionAnswered,
  resolveSessionScore,
} from '../../utils/scoring';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_RECIPIENTS,
  createStudentFeedback,
  formatRecipientLabel,
} from '../../utils/studentFeedback';
import { shouldConfirmProctorReset } from '../../utils/sessionLifecycle';
import type {
  ExamSchedule,
  ExamSession,
  FeedbackCategory,
  FeedbackRecipient,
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
    feedbacks,
    webrtcSignals,
    dbStatus,
    upsertSession,
    patchSession,
    flushPendingWrites,
    isSessionRemoteConfirmed,
    hasPendingSessionWrite,
    refreshFromServer,
    submitStudentFeedback,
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
  const [fullscreenBlockedByBrowser, setFullscreenBlockedByBrowser] = useState(false);
  const [fullscreenErrorMsg, setFullscreenErrorMsg] = useState<string | null>(null);
  const [refreshingBank, setRefreshingBank] = useState(false);
  const [tabAlarmActive, setTabAlarmActive] = useState(false);
  const [volumeAlarmActive, setVolumeAlarmActive] = useState(false);
  const [volumeAlarmReason, setVolumeAlarmReason] = useState<string | null>(null);
  const [alarmTriggerCount, setAlarmTriggerCount] = useState(0);
  const alarmActive = tabAlarmActive || volumeAlarmActive;
  const [resetByProctorMsg, setResetByProctorMsg] = useState<string | null>(null);
  const [submissionSyncState, setSubmissionSyncState] = useState<
    'idle' | 'saving' | 'synced' | 'queued'
  >('idle');
  const [feedbackRating, setFeedbackRating] = useState<1 | 2 | 3 | 4 | 5>(5);
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('Soal & Materi');
  const [feedbackRecipient, setFeedbackRecipient] =
    useState<FeedbackRecipient>('guru_dan_admin');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [feedbackEditMode, setFeedbackEditMode] = useState(false);
  const [feedbackSyncNotice, setFeedbackSyncNotice] = useState<string | null>(null);
  const [faceStatus, setFaceStatus] = useState<FaceCheckStatus>('idle');
  const [faceReason, setFaceReason] = useState<string>('Memeriksa posisi wajah...');
  const [faceWarning, setFaceWarning] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mobileVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const faceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceDetectorRef = useRef<
    { detect: (source: HTMLVideoElement) => Promise<unknown[]> } | null | undefined
  >(undefined);
  const faceMissingStreakRef = useRef(0);
  const faceCheckInFlightRef = useRef(false);
  const lastVolumeBoostRef = useRef(initialSession.remoteVolumeBoost ?? 1.0);
  const lastVolumeUpdatedAtRef = useRef(initialSession.remoteVolumeUpdatedAt ?? 0);
  const tabAlarmActiveRef = useRef(false);
  const volumeAlarmActiveRef = useRef(false);
  const lastVolumeViolationAtRef = useRef(0);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const finishedOnceRef = useRef(false);
  const remoteSeenRef = useRef(Boolean(liveRemoteSession));
  const wasFullscreenRef = useRef(
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const wasAwayRef = useRef(false);
  const cameraPromptPendingRef = useRef(false);
  const seenUnreadWarningIdsRef = useRef<Set<string>>(new Set());
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const lastProactiveSyncAtRef = useRef(0);
  const answerDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAnswerPatchRef = useRef<Partial<ExamSession> | null>(null);
  const snapshotInFlightRef = useRef(false);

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
      tabAlarmActiveRef.current = false;
      volumeAlarmActiveRef.current = false;
      setTabAlarmActive(false);
      setVolumeAlarmActive(false);
      setVolumeAlarmReason(null);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    }
  }, [resetByProctorMsg, session.status]);

  const persistSessionUpdate = useCallback(
    async (updated: ExamSession, partialPatch?: Partial<ExamSession>): Promise<boolean> => {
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

      const synced = partialPatch
        ? await patchSession(updated.id, { ...partialPatch, ...syncMeta })
        : await upsertSession({ ...updated, ...syncMeta });
      setSavingLabel(synced ? 'Tersimpan' : 'Tersimpan Lokal');
      return synced;
    },
    [dbStatus.mode, patchSession, upsertSession]
  );

  const flushPendingAnswerPatch = useCallback(async () => {
    if (answerDebounceTimerRef.current) {
      clearTimeout(answerDebounceTimerRef.current);
      answerDebounceTimerRef.current = null;
    }
    const patch = pendingAnswerPatchRef.current;
    if (!patch) return;
    pendingAnswerPatchRef.current = null;
    await persistSessionUpdate(sessionRef.current, patch);
  }, [persistSessionUpdate]);

  useEffect(() => {
    return () => {
      if (answerDebounceTimerRef.current) {
        clearTimeout(answerDebounceTimerRef.current);
        answerDebounceTimerRef.current = null;
      }
    };
  }, []);

  const finalizeExam = useCallback(
    async (finalStatus: 'Selesai' | 'Dikeluarkan' = 'Selesai', reason?: string) => {
      if (finishedOnceRef.current) return;
      finishedOnceRef.current = true;
      if (answerDebounceTimerRef.current) {
        clearTimeout(answerDebounceTimerRef.current);
        answerDebounceTimerRef.current = null;
      }
      pendingAnswerPatchRef.current = null;
      stopLoudExamAlarm();
      tabAlarmActiveRef.current = false;
      volumeAlarmActiveRef.current = false;
      setTabAlarmActive(false);
      setVolumeAlarmActive(false);
      setVolumeAlarmReason(null);
      saveActiveExamLock(null);
      setSubmissionSyncState('saving');

      const cur = sessionRef.current;
      const latestBank = banks.find((b) => b.id === liveSchedule.bankId);
      const questionsForScoring =
        latestBank && latestBank.questions.length > 0 ? latestBank.questions : orderedQuestions;

      const scores = calculateSessionScore(
        questionsForScoring,
        cur.questionOrder,
        cur.answers,
        cur.skorManual ?? {}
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

      const synced = await persistSessionUpdate(finalSession);
      setSubmissionSyncState(synced ? 'synced' : 'queued');

      if (sheetsConfig.autoSyncOnSubmit && sheetsConfig.webhookUrl) {
        void syncResultsToGoogleSheets([finalSession]);
      }
      setShowSubmitModal(false);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    },
    [
      banks,
      liveSchedule.bankId,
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

    const remoteConfirmed =
      dbStatus.mode !== 'firebase'
        ? remoteSeenRef.current
        : isSessionRemoteConfirmed(session.id);

    if (
      shouldConfirmProctorReset({
        sessionStatus: session.status,
        remoteConfirmed,
        hasLiveRemoteSession: Boolean(liveRemoteSession),
        hasPendingSessionWrite: hasPendingSessionWrite(session.id),
        finishedOnce: finishedOnceRef.current,
      })
    ) {
      const confirmTimer = setTimeout(() => {
        if (finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') return;
        saveActiveExamLock(null);
        try {
          localStorage.removeItem(LOCAL_DRAFT_PREFIX + session.id);
        } catch {
          // ignore
        }
        setResetByProctorMsg(
          'Sesi ujian Anda telah di-reset oleh pengawas. Anda akan diarahkan keluar ke halaman login ujian.'
        );
        setTimeout(() => {
          onExitExam();
        }, 1800);
      }, 1500);
      return () => clearTimeout(confirmTimer);
    }

    if (liveRemoteSession) {
      const mergedWarnings = mergeProctorWarnings(
        sessionRef.current.proctorWarnings,
        liveRemoteSession.proctorWarnings
      );
      const warningsChanged = !areProctorWarningsEqual(
        sessionRef.current.proctorWarnings,
        mergedWarnings
      );
      const manualJsonLocal = JSON.stringify(sessionRef.current.skorManual ?? {});
      const manualJsonRemote = JSON.stringify(liveRemoteSession.skorManual ?? {});
      const manualChanged = manualJsonLocal !== manualJsonRemote;
      const remoteVolBoost =
        typeof liveRemoteSession.remoteVolumeBoost === 'number'
          ? liveRemoteSession.remoteVolumeBoost
          : 1.0;
      const remoteVolTs = liveRemoteSession.remoteVolumeUpdatedAt ?? 0;
      const volumeChanged =
        remoteVolBoost !== (sessionRef.current.remoteVolumeBoost ?? 1.0) ||
        remoteVolTs !== (sessionRef.current.remoteVolumeUpdatedAt ?? 0);
      const isActiveWork = sessionRef.current.status === 'Mengerjakan';

      if (isActiveWork) {
        if (
          liveRemoteSession.extraMinutes !== sessionRef.current.extraMinutes ||
          manualChanged ||
          warningsChanged ||
          volumeChanged
        ) {
          setSession((prev) => {
            const nextManual = manualChanged
              ? liveRemoteSession.skorManual ?? {}
              : prev.skorManual;
            const recomputed = manualChanged
              ? calculateSessionScore(
                  bank?.questions ?? orderedQuestions,
                  prev.questionOrder,
                  prev.answers,
                  nextManual
                )
              : null;
            const synced: ExamSession = {
              ...prev,
              extraMinutes: liveRemoteSession.extraMinutes,
              skorManual: nextManual,
              ...(recomputed
                ? {
                    skorOtomatis: recomputed.skorOtomatis,
                    nilaiAkhir: recomputed.nilaiAkhir,
                    perluKoreksiEsai: recomputed.perluKoreksiEsai,
                  }
                : {}),
              proctorWarnings: mergedWarnings,
              ...(volumeChanged
                ? {
                    remoteVolumeBoost: remoteVolBoost,
                    remoteVolumeUpdatedAt: remoteVolTs,
                    remoteVolumeBy: liveRemoteSession.remoteVolumeBy,
                  }
                : {}),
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
      } else if (
        manualChanged ||
        (liveRemoteSession.nilaiAkhir !== sessionRef.current.nilaiAkhir &&
          liveRemoteSession.answeredCount >= sessionRef.current.answeredCount) ||
        warningsChanged
      ) {
        setSession((prev) => {
          const bestAnswers =
            Object.keys(prev.answers ?? {}).length >=
            Object.keys(liveRemoteSession.answers ?? {}).length
              ? prev.answers
              : liveRemoteSession.answers;
          const nextManual = liveRemoteSession.skorManual ?? prev.skorManual;
          const resolved = resolveSessionScore(
            {
              ...prev,
              ...liveRemoteSession,
              answers: bestAnswers,
              skorManual: nextManual,
            },
            bank
          );
          const synced: ExamSession = {
            ...prev,
            answers: bestAnswers,
            skorManual: nextManual,
            answeredCount: resolved.answeredCount,
            skorOtomatis: resolved.skorOtomatis,
            nilaiAkhir: resolved.nilaiAkhir,
            perluKoreksiEsai: resolved.perluKoreksiEsai,
            proctorWarnings: mergedWarnings,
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
        sessionRef.current.status === 'Mengerjakan'
      ) {
        void finalizeExam(
          liveRemoteSession.status,
          liveRemoteSession.status === 'Dikeluarkan'
            ? 'Ujian dikunci oleh pengawas'
            : 'Dihentikan oleh pengawas (Paksa Selesai)'
        );
      }
    }
    if (
      (liveSchedule.status === 'Dihentikan' || liveSchedule.status === 'Selesai') &&
      sessionRef.current.status === 'Mengerjakan'
    ) {
      void finalizeExam(
        'Selesai',
        liveSchedule.status === 'Dihentikan'
          ? 'Jadwal ujian dihentikan oleh pengawas'
          : 'Jadwal ujian telah ditutup'
      );
    }

    // Proactively heal if student entered while offline or initial upsert was delayed and never confirmed on Firestore
    if (
      dbStatus.mode === 'firebase' &&
      !liveRemoteSession &&
      !remoteSeenRef.current &&
      !isSessionRemoteConfirmed(session.id) &&
      !hasPendingSessionWrite(session.id) &&
      sessionRef.current.status === 'Mengerjakan' &&
      !finishedOnceRef.current
    ) {
      const now = Date.now();
      if (now - lastProactiveSyncAtRef.current >= 5000) {
        lastProactiveSyncAtRef.current = now;
        void upsertSession({
          ...sessionRef.current,
          lastHeartbeat: now,
          connectionState: navigator.onLine ? 'online' : 'offline',
        });
      }
    }
  }, [
    bank,
    dbStatus.mode,
    finalizeExam,
    hasPendingSessionWrite,
    isSessionRemoteConfirmed,
    liveRemoteSession,
    liveSchedule.status,
    onExitExam,
    orderedQuestions,
    session.id,
    session.status,
    upsertSession,
  ]);

  // Auto-retry final grade delivery if submission finished while queued/offline
  const retrySyncFinishedSession = useCallback(async () => {
    const cur = sessionRef.current;
    if (cur.status !== 'Selesai' && cur.status !== 'Dikeluarkan') return;
    setSubmissionSyncState('saving');
    await flushPendingWrites();
    const latestBank = banks.find((b) => b.id === liveSchedule.bankId);
    const resolved = resolveSessionScore(cur, latestBank);
    const healedSession: ExamSession = {
      ...cur,
      finishedAt: cur.finishedAt ?? Date.now(),
      answeredCount: resolved.answeredCount,
      skorOtomatis: resolved.skorOtomatis,
      nilaiAkhir: resolved.nilaiAkhir,
      perluKoreksiEsai: resolved.perluKoreksiEsai,
      cameraActive: false,
      lastHeartbeat: Date.now(),
      connectionState: 'online',
    };
    const synced = await persistSessionUpdate(healedSession);
    setSubmissionSyncState(synced ? 'synced' : 'queued');
  }, [banks, flushPendingWrites, liveSchedule.bankId, persistSessionUpdate]);

  useEffect(() => {
    if (
      (session.status !== 'Selesai' && session.status !== 'Dikeluarkan') ||
      submissionSyncState !== 'queued'
    ) {
      return;
    }
    const timer = setInterval(() => {
      void retrySyncFinishedSession();
    }, 3500);
    const handleOnline = () => void retrySyncFinishedSession();
    window.addEventListener('online', handleOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', handleOnline);
    };
  }, [retrySyncFinishedSession, session.status, submissionSyncState]);

  const unreadWarnings = useMemo(
    () => getUnreadProctorWarnings(session.proctorWarnings),
    [session.proctorWarnings]
  );

  // Play attention chime once whenever a new unacknowledged proctor warning arrives
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg || unreadWarnings.length === 0) {
      return;
    }
    const newlyArrived = unreadWarnings.filter(
      (w) => !seenUnreadWarningIdsRef.current.has(w.id)
    );
    if (newlyArrived.length > 0) {
      newlyArrived.forEach((w) => seenUnreadWarningIdsRef.current.add(w.id));
      playProctorWarningChime();
    }
  }, [resetByProctorMsg, session.status, unreadWarnings]);

  const handleAcknowledgeWarnings = useCallback(async () => {
    const cur = sessionRef.current;
    const latestMerged = mergeProctorWarnings(
      cur.proctorWarnings,
      liveRemoteSession?.proctorWarnings
    );
    const unreadIds = getUnreadProctorWarnings(latestMerged).map((w) => w.id);
    if (unreadIds.length === 0) return;

    const acknowledged = acknowledgeProctorWarnings(latestMerged, unreadIds, Date.now());
    const updated: ExamSession = {
      ...cur,
      proctorWarnings: acknowledged,
    };
    await persistSessionUpdate(updated, {
      proctorWarnings: acknowledged,
    });
  }, [liveRemoteSession?.proctorWarnings, persistSessionUpdate]);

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
      if (finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') return;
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

  const getActiveCameraVideo = useCallback((): HTMLVideoElement | null => {
    const primary = videoRef.current;
    const mobile = mobileVideoRef.current;
    const isVisiblePlaying = (v: HTMLVideoElement | null) =>
      Boolean(
        v &&
          v.getClientRects().length > 0 &&
          !v.paused &&
          v.readyState >= 2 &&
          v.videoWidth > 0 &&
          v.currentTime > 0
      );
    if (isVisiblePlaying(primary)) return primary;
    if (isVisiblePlaying(mobile)) return mobile;

    const isVisibleReady = (v: HTMLVideoElement | null) =>
      Boolean(v && v.getClientRects().length > 0 && v.readyState >= 2 && v.videoWidth > 0);
    if (isVisibleReady(primary)) return primary;
    if (isVisibleReady(mobile)) return mobile;

    if (primary && !primary.paused && primary.readyState >= 2 && primary.videoWidth > 0) return primary;
    if (mobile && !mobile.paused && mobile.readyState >= 2 && mobile.videoWidth > 0) return mobile;
    return primary ?? mobile ?? null;
  }, []);

  // Capture compressed snapshot helper
  const takeAndUploadSnapshot = useCallback(
    async (reason: string) => {
      if (snapshotInFlightRef.current) return undefined;
      const video = getActiveCameraVideo();
      if (!video) return undefined;
      snapshotInFlightRef.current = true;
      try {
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
      } finally {
        snapshotInFlightRef.current = false;
      }
    },
    [addSurveillanceMedia, liveSchedule.id]
  );

  const persistSessionUpdateRef = useRef(persistSessionUpdate);
  persistSessionUpdateRef.current = persistSessionUpdate;
  const patchSessionRef = useRef(patchSession);
  patchSessionRef.current = patchSession;
  const takeAndUploadSnapshotRef = useRef(takeAndUploadSnapshot);
  takeAndUploadSnapshotRef.current = takeAndUploadSnapshot;
  const finalizeExamRef = useRef(finalizeExam);
  finalizeExamRef.current = finalizeExam;
  const getActiveCameraVideoRef = useRef(getActiveCameraVideo);
  getActiveCameraVideoRef.current = getActiveCameraVideo;
  const addSurveillanceMediaRef = useRef(addSurveillanceMedia);
  addSurveillanceMediaRef.current = addSurveillanceMedia;
  const upsertWebRtcSignalRef = useRef(upsertWebRtcSignal);
  upsertWebRtcSignalRef.current = upsertWebRtcSignal;

  // Mandatory Camera + WebRTC P2P + Periodic Snapshot / 360p Recorder lifecycle
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) return;
    let active = true;
    let initialSnapshotTimer: ReturnType<typeof setTimeout> | null = null;
    let snapshotTimer: ReturnType<typeof setInterval> | null = null;
    let clipTimer: ReturnType<typeof setInterval> | null = null;
    let iceFlushTimer: ReturnType<typeof setTimeout> | null = null;
    const effectiveCamMode =
      liveSchedule.modeKamera === 'off' ? 'snapshot' : liveSchedule.modeKamera;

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

    const startCamera = async () => {
      setCameraInitializing(true);
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraReady(false);
        setCameraInitializing(false);
        setCameraError('Peramban tidak mendukung akses kamera.');
        return;
      }

      // Brief settle pause so hardware released on StudentLoginPage opens cleanly
      await new Promise((r) => setTimeout(r, 150));
      if (!active) return;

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

      try {
        cameraPromptPendingRef.current = true;
        let stream: MediaStream | null = null;
        let lastErr: unknown = null;

        for (let attempt = 0; attempt < 2 && !stream; attempt++) {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 400));
            if (!active) break;
          }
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
        }

        if (!stream) {
          throw lastErr ?? new Error('CameraUnavailable');
        }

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
        if (mobileVideoRef.current) {
          mobileVideoRef.current.srcObject = stream;
        }
        stream.getVideoTracks().forEach((track) => {
          track.onended = () => {
            if (!active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
              return;
            }
            setCameraReady(false);
            setCameraError(
              'Koneksi kamera terputus saat ujian berlangsung. Nyalakan kembali kamera untuk membuka soal.'
            );
            void patchSessionRef.current(sessionRef.current.id, { cameraActive: false });
          };
        });

        setCameraReady(true);
        setCameraInitializing(false);
        setCameraError(null);

        // Initial small snapshot after 2.5s so live monitoring shows preview immediately
        initialSnapshotTimer = setTimeout(() => {
          if (!active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
            return;
          }
          void takeAndUploadSnapshotRef.current('Foto Awal Ujian').then((url) => {
            if (!url || !active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
              return;
            }
            const updated: ExamSession = {
              ...sessionRef.current,
              lastSnapshotUrl: url,
              cameraActive: true,
            };
            void persistSessionUpdateRef.current(updated, {
              lastSnapshotUrl: url,
              cameraActive: true,
            });
          });
        }, 2500);

        // Periodic compressed snapshot every 3 minutes (180,000 ms)
        snapshotTimer = setInterval(() => {
          if (!active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
            return;
          }
          void takeAndUploadSnapshotRef.current('Snapshot Berkala (3 Menit)').then((url) => {
            if (!url || !active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
              return;
            }
            const updated: ExamSession = {
              ...sessionRef.current,
              lastSnapshotUrl: url,
              cameraActive: true,
            };
            void persistSessionUpdateRef.current(updated, {
              lastSnapshotUrl: url,
              cameraActive: true,
            });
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
              if (!iceFlushTimer) {
                iceFlushTimer = setTimeout(() => {
                  iceFlushTimer = null;
                  if (!active || !pc.localDescription) return;
                  void upsertWebRtcSignalRef.current({
                    id: sessionRef.current.id,
                    sessionId: sessionRef.current.id,
                    scheduleId: liveSchedule.id,
                    offer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
                    studentCandidates: [...candidates],
                    proctorCandidates: [],
                    updatedAt: Date.now(),
                  });
                }, 350);
              }
            }
          };

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await upsertWebRtcSignalRef.current({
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
            if (!active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
              return;
            }
            if (!streamRef.current) return;
            const rec = createLowBandwidthRecorder(streamRef.current, (blob) => {
              if (!active || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
                return;
              }
              void uploadSurveillanceBlob(
                blob,
                '',
                liveSchedule.id,
                sessionRef.current.id,
                'webm'
              ).then((uploaded) => {
                if (!uploaded.url || !active || finishedOnceRef.current) return;
                void addSurveillanceMediaRef.current({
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
      if (initialSnapshotTimer) clearTimeout(initialSnapshotTimer);
      if (snapshotTimer) clearInterval(snapshotTimer);
      if (clipTimer) clearInterval(clipTimer);
      if (iceFlushTimer) clearTimeout(iceFlushTimer);
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      peerRef.current?.close();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [
    cameraRetryTick,
    liveSchedule.id,
    liveSchedule.modeKamera,
    resetByProctorMsg,
    session.status,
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

  // Keep Web Audio unlocked and enforce Admin remote volume boost
  useEffect(() => {
    if (session.status !== 'Mengerjakan') {
      stopLoudExamAlarm();
      setExamAudioVolumeBoost(1.0);
      tabAlarmActiveRef.current = false;
      volumeAlarmActiveRef.current = false;
      setTabAlarmActive(false);
      setVolumeAlarmActive(false);
      setVolumeAlarmReason(null);
      return;
    }
    const warmAudio = () => unlockExamAlarmAudio();
    window.addEventListener('pointerdown', warmAudio, { capture: true, passive: true });
    window.addEventListener('keydown', warmAudio, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', warmAudio, { capture: true });
      window.removeEventListener('keydown', warmAudio, { capture: true });
      setExamAudioVolumeBoost(1.0);
    };
  }, [session.status]);

  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) {
      setExamAudioVolumeBoost(1.0);
      return;
    }
    const targetBoost = setExamAudioVolumeBoost(session.remoteVolumeBoost ?? 1.0);
    const updatedAt = session.remoteVolumeUpdatedAt ?? 0;
    const isNewIncrease =
      updatedAt > lastVolumeUpdatedAtRef.current && targetBoost > lastVolumeBoostRef.current;
    if (isNewIncrease && targetBoost > 1.0) {
      playVolumeBoostAlertBeep();
    }
    lastVolumeBoostRef.current = targetBoost;
    lastVolumeUpdatedAtRef.current = updatedAt;
  }, [
    resetByProctorMsg,
    session.remoteVolumeBoost,
    session.remoteVolumeUpdatedAt,
    session.status,
  ]);

  // Continuous monitor for volume lowering / muting during exam
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) return;
    enforceMaxExamVolume();

    const stopMonitor = startVolumeTamperMonitor(
      ({ source, detail }) => {
        if (finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') return;
        const cur = sessionRef.current;
        const evalRes = evaluateVolumeTamperEvent({
          examStatus: cur.status,
          source,
          detail,
          currentVolumeViolations: cur.volumeViolations ?? 0,
          lastRecordedAt: lastVolumeViolationAtRef.current,
          now: Date.now(),
        });
        if (!evalRes.shouldTriggerAlarm) return;

        volumeAlarmActiveRef.current = true;
        setVolumeAlarmActive(true);
        setVolumeAlarmReason(evalRes.reason);
        startLoudExamAlarm({ forceMaxBoost: true });
        setAlarmTriggerCount(getExamAlarmTriggerCount());

        if (evalRes.shouldRecordViolation && evalRes.logEntry) {
          lastVolumeViolationAtRef.current = evalRes.nextLastRecordedAt;
          const nextLogs = [...cur.violationLogs, evalRes.logEntry];
          const updated: ExamSession = {
            ...cur,
            volumeViolations: evalRes.nextVolumeViolations,
            volumeMuted: true,
            volumeTakeoverActive: true,
            violationLogs: nextLogs,
          };
          void persistSessionUpdateRef.current(updated, {
            volumeViolations: evalRes.nextVolumeViolations,
            volumeMuted: true,
            volumeTakeoverActive: true,
            violationLogs: nextLogs,
          });
        } else if (cur.volumeMuted !== true || cur.volumeTakeoverActive !== true) {
          void persistSessionUpdateRef.current(
            { ...cur, volumeMuted: true, volumeTakeoverActive: true },
            { volumeMuted: true, volumeTakeoverActive: true }
          );
        }
      },
      { autoRestoreMedia: true, monitorContextSuspension: true }
    );

    return () => {
      stopMonitor();
    };
  }, [resetByProctorMsg, session.status]);

  const handleRestoreMaxVolume = useCallback(async () => {
    enforceMaxExamVolume();
    const snapshot = await playMaxVolumeVerificationChime();
    const fresh = getAudioGuardSnapshot();
    if (fresh.muted || fresh.volume < 0.99 || snapshot.muted || snapshot.volume < 0.99) {
      setVolumeAlarmReason(
        'Audio masih terdeteksi disenyapkan atau di bawah 100%! Sistem terus memaksa volume ke MAKSIMAL terlebih dahulu.'
      );
      startLoudExamAlarm({ forceMaxBoost: true });
      setAlarmTriggerCount(getExamAlarmTriggerCount());
      return;
    }

    volumeAlarmActiveRef.current = false;
    setVolumeAlarmActive(false);
    setVolumeAlarmReason(null);
    if (!tabAlarmActiveRef.current) {
      stopLoudExamAlarm();
    }

    const cur = sessionRef.current;
    if (cur.volumeMuted || !cur.volumeTakeoverActive) {
      await persistSessionUpdateRef.current(
        { ...cur, volumeMuted: false, volumeTakeoverActive: true },
        { volumeMuted: false, volumeTakeoverActive: true }
      );
    }
  }, []);

  // Keep mobile PIP video synced once cameraReady flips true
  useEffect(() => {
    if (cameraReady && mobileVideoRef.current && streamRef.current) {
      if (mobileVideoRef.current.srcObject !== streamRef.current) {
        mobileVideoRef.current.srcObject = streamRef.current;
      }
      void mobileVideoRef.current.play().catch(() => {});
    }
  }, [cameraReady]);

  // Continuous on-screen face visibility check (~2s) with 50x tolerance
  useEffect(() => {
    if (session.status !== 'Mengerjakan' || resetByProctorMsg) {
      setFaceStatus('idle');
      setFaceWarning(null);
      faceMissingStreakRef.current = 0;
      return;
    }
    if (!cameraReady || cameraError) {
      setFaceStatus('camera_off');
      setFaceReason('Kamera tidak aktif');
      return;
    }

    let cancelled = false;

    const getDetector = () => {
      if (faceDetectorRef.current !== undefined) return faceDetectorRef.current;
      try {
        const Ctor = (
          window as unknown as {
            FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
              detect: (source: HTMLVideoElement) => Promise<unknown[]>;
            };
          }
        ).FaceDetector;
        faceDetectorRef.current = Ctor
          ? new Ctor({ fastMode: true, maxDetectedFaces: 2 })
          : null;
      } catch {
        faceDetectorRef.current = null;
      }
      return faceDetectorRef.current;
    };

    const runFaceCheck = async () => {
      if (
        cancelled ||
        faceCheckInFlightRef.current ||
        finishedOnceRef.current ||
        sessionRef.current.status !== 'Mengerjakan'
      ) {
        return;
      }
      const video = getActiveCameraVideoRef.current();
      if (
        !video ||
        video.readyState < 2 ||
        video.videoWidth <= 0 ||
        video.videoHeight <= 0 ||
        video.currentTime <= 0
      ) {
        return;
      }

      faceCheckInFlightRef.current = true;
      try {
        let faceDetected = false;
        let reasonText = 'Wajah tidak terlihat di depan kamera';

        const detector = getDetector();
        if (detector) {
          try {
            const faces = await detector.detect(video);
            if (Array.isArray(faces) && faces.length > 0) {
              faceDetected = true;
              reasonText = 'Wajah terdeteksi di layar';
            }
          } catch {
            // Fall through to pixel analyzer
          }
        }

        if (!faceDetected) {
          let canvas = faceCanvasRef.current;
          if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.width = 64;
            canvas.height = 48;
            faceCanvasRef.current = canvas;
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, 64, 48);
            const imgData = ctx.getImageData(0, 0, 64, 48);
            const pixelAnalysis = analyzeFaceFramePixels(imgData.data, 64, 48);
            faceDetected = pixelAnalysis.faceDetected;
            reasonText = pixelAnalysis.reason;
          }
        }

        if (cancelled || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
          return;
        }

        setFaceStatus(faceDetected ? 'detected' : 'missing');
        setFaceReason(reasonText);

        const cur = sessionRef.current;
        const curFaceViolations = cur.faceViolations ?? 0;
        const evalRes = evaluateFaceMissingStreak({
          faceDetected,
          consecutiveMissingChecks: faceMissingStreakRef.current,
          currentFaceViolations: curFaceViolations,
        });
        faceMissingStreakRef.current = evalRes.nextConsecutiveMissing;

        if (faceDetected) {
          setFaceWarning(null);
          if (cur.faceVisible !== true) {
            void persistSessionUpdateRef.current(
              { ...cur, faceVisible: true },
              { faceVisible: true }
            );
          }
          return;
        }

        if (!evalRes.shouldRecordViolation) {
          return;
        }

        const nextViolations = evalRes.nextFaceViolations;
        const remaining = evalRes.remainingTolerance;
        const now = Date.now();
        const logReason = `Wajah tidak terlihat di layar (${nextViolations}/${MAX_FACE_VIOLATION_TOLERANCE}): ${reasonText}`;
        const nextLogs = [...cur.violationLogs, { timestamp: now, reason: logReason }];

        const updated: ExamSession = {
          ...cur,
          faceViolations: nextViolations,
          faceVisible: false,
          lastFaceWarningAt: now,
          violationLogs: nextLogs,
        };
        void persistSessionUpdateRef.current(updated, {
          faceViolations: nextViolations,
          faceVisible: false,
          lastFaceWarningAt: now,
          violationLogs: nextLogs,
        });

        playFaceWarningBeep();

        const isMilestone =
          nextViolations === 1 ||
          nextViolations === 10 ||
          nextViolations === 25 ||
          nextViolations === MAX_FACE_VIOLATION_TOLERANCE ||
          evalRes.shouldAutoSubmit;
        if (isMilestone) {
          void takeAndUploadSnapshotRef.current(`Peringatan Wajah (${nextViolations}/50): ${reasonText}`);
        }

        if (evalRes.shouldAutoSubmit) {
          setFaceWarning(
            `Wajah tidak terlihat di layar ke-${nextViolations} melebihi toleransi (${MAX_FACE_VIOLATION_TOLERANCE}x). Ujian otomatis dikumpulkan!`
          );
          void finalizeExamRef.current(
            'Dikeluarkan',
            `Wajah tidak terlihat di layar melebihi batas toleransi (${nextViolations}x > ${MAX_FACE_VIOLATION_TOLERANCE}x) — Auto-Submit`
          );
        } else if (nextViolations === MAX_FACE_VIOLATION_TOLERANCE) {
          setFaceWarning(
            `PERINGATAN WAJAH TERAKHIR (${nextViolations}/${MAX_FACE_VIOLATION_TOLERANCE}): Wajah Anda harus terlihat di layar! Sisa toleransi 0x — 1 kali lagi tidak terlihat, ujian otomatis terkirim!`
          );
        } else {
          setFaceWarning(
            `PERINGATAN WAJAH (${nextViolations}/${MAX_FACE_VIOLATION_TOLERANCE}): ${reasonText}. Wajah harus terlihat di layar! Sisa toleransi: ${remaining}x lagi.`
          );
        }
      } finally {
        faceCheckInFlightRef.current = false;
      }
    };

    const initialTimer = setTimeout(() => void runFaceCheck(), 900);
    const interval = setInterval(() => void runFaceCheck(), 2000);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [cameraError, cameraReady, resetByProctorMsg, session.status]);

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
        if (!snapUrl || finishedOnceRef.current || sessionRef.current.status !== 'Mengerjakan') {
          return;
        }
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
        tabAlarmActiveRef.current = false;
        volumeAlarmActiveRef.current = false;
        setTabAlarmActive(false);
        setVolumeAlarmActive(false);
        setVolumeAlarmReason(null);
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
      tabAlarmActiveRef.current = false;
      setTabAlarmActive(false);
      if (!volumeAlarmActiveRef.current) {
        stopLoudExamAlarm();
      }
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
        tabAlarmActiveRef.current = true;
        setTabAlarmActive(true);
        startLoudExamAlarm();
        setAlarmTriggerCount(getExamAlarmTriggerCount());
        if (transition.shouldRecordViolation && transition.leaveReason) {
          recordViolation(transition.leaveReason);
        }
      } else {
        tabAlarmActiveRef.current = false;
        setTabAlarmActive(false);
        if (!volumeAlarmActiveRef.current) {
          stopLoudExamAlarm();
        }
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
      tabAlarmActiveRef.current = false;
      if (!volumeAlarmActiveRef.current) {
        stopLoudExamAlarm();
      }
    };
  }, [recordViolation, resetByProctorMsg, session.status]);

  const requestFullscreen = async () => {
    unlockExamAlarmAudio();
    setFullscreenErrorMsg(null);
    try {
      if (!document.fullscreenElement && document.fullscreenEnabled) {
        await document.documentElement.requestFullscreen();
        wasFullscreenRef.current = true;
        setWasFullscreenEntered(true);
        setIsFullscreen(true);
        setFullscreenBlockedByBrowser(false);
        // Clear any pending fullscreen-exit alarm state upon restore
        if (!document.hidden && document.hasFocus()) {
          wasAwayRef.current = false;
          tabAlarmActiveRef.current = false;
          setTabAlarmActive(false);
          if (!volumeAlarmActiveRef.current) {
            stopLoudExamAlarm();
          }
        }
      }
    } catch {
      if (!wasFullscreenRef.current) {
        setFullscreenBlockedByBrowser(true);
        setViolationWarning(
          'Perangkat atau jendela ini membatasi mode layar penuh otomatis. Pengawasan fokus, kamera, dan anti-pindah tab tetap aktif.'
        );
      } else {
        setFullscreenErrorMsg(
          'Browser menolak permintaan layar penuh. Klik tombol di atas kembali untuk melanjutkan ujian.'
        );
        setViolationWarning(
          'Browser menolak mode layar penuh otomatis. Tekan tombol Aktifkan Layar Penuh untuk melanjutkan.'
        );
      }
    }
  };

  const updateAnswer = (
    qId: string,
    updater: (prev: StudentAnswerValue) => StudentAnswerValue,
    options?: { debounceMs?: number }
  ) => {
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
    const patch: Partial<ExamSession> = {
      currentQuestionIndex: currentIndex,
      answers: nextAnswers,
      answeredCount: scores.answeredCount,
      skorOtomatis: scores.skorOtomatis,
      nilaiAkhir: scores.nilaiAkhir,
      perluKoreksiEsai: scores.perluKoreksiEsai,
    };

    if (options?.debounceMs && options.debounceMs > 0) {
      setSession(updated);
      sessionRef.current = updated;
      try {
        localStorage.setItem(LOCAL_DRAFT_PREFIX + updated.id, JSON.stringify(updated));
      } catch {
        // ignore
      }
      pendingAnswerPatchRef.current = patch;
      setSavingLabel(navigator.onLine && dbStatus.mode === 'firebase' ? 'Menyimpan...' : 'Tersimpan Lokal');
      if (answerDebounceTimerRef.current) {
        clearTimeout(answerDebounceTimerRef.current);
      }
      answerDebounceTimerRef.current = setTimeout(() => {
        answerDebounceTimerRef.current = null;
        void flushPendingAnswerPatch();
      }, options.debounceMs);
      return;
    }

    if (answerDebounceTimerRef.current) {
      clearTimeout(answerDebounceTimerRef.current);
      answerDebounceTimerRef.current = null;
    }
    pendingAnswerPatchRef.current = null;
    void persistSessionUpdate(updated, patch);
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
    const resolvedScore = resolveSessionScore(session, bank);
    const displayNilai = resolvedScore.nilaiAkhir;
    const displayAnswered = resolvedScore.answeredCount;
    const displayPerluEsai = resolvedScore.perluKoreksiEsai;
    const passed = displayNilai >= liveSchedule.kkm;
    const autoSubmitted = session.status === 'Dikeluarkan';
    const existingFeedback = feedbacks.find((f) => f.sessionId === session.id) ?? null;

    const handleSubmitFeedback = async (e: React.FormEvent) => {
      e.preventDefault();
      setFeedbackError(null);
      setFeedbackSyncNotice(null);
      try {
        const fb = createStudentFeedback({
          session,
          schedule: liveSchedule,
          rating: feedbackRating,
          kategori: feedbackCategory,
          tujuan: feedbackRecipient,
          pesan: feedbackMessage,
          existing: existingFeedback,
        });
        setFeedbackSubmitting(true);
        const synced = await submitStudentFeedback(fb);
        setFeedbackEditMode(false);
        setFeedbackSyncNotice(
          synced
            ? 'Masukan & pendapat Anda berhasil dikirim dan langsung tersinkron ke portal Guru & Admin.'
            : 'Masukan tersimpan lokal dan sedang diantrekan sinkron otomatis ke server.'
        );
      } catch (err) {
        setFeedbackError(
          err instanceof Error ? err.message : 'Gagal mengirim masukan. Silakan coba lagi.'
        );
      } finally {
        setFeedbackSubmitting(false);
      }
    };

    const startEditingFeedback = () => {
      if (existingFeedback) {
        setFeedbackRating(existingFeedback.rating);
        setFeedbackCategory(existingFeedback.kategori);
        setFeedbackRecipient(existingFeedback.tujuan);
        setFeedbackMessage(existingFeedback.pesan);
      }
      setFeedbackError(null);
      setFeedbackSyncNotice(null);
      setFeedbackEditMode(true);
    };

    return (
      <div
        data-testid="exam-completed-screen"
        data-exam-status={session.status}
        className="min-h-screen bg-[#f3f4f6] py-8 px-4 flex items-start justify-center"
      >
        <div className="w-full max-w-2xl space-y-5">
          <div className="rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8 text-center">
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

            {/* Score & Answer Delivery Sync Status */}
            <div
              data-testid="score-sync-status"
              data-sync-state={submissionSyncState}
              className={`mt-4 rounded-xl border px-4 py-2.5 text-xs font-medium flex flex-wrap items-center justify-between gap-2 text-left ${
                submissionSyncState === 'queued'
                  ? 'border-amber-300 bg-amber-50 text-amber-950'
                  : submissionSyncState === 'saving'
                    ? 'border-sky-200 bg-sky-50 text-sky-900'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-950'
              }`}
            >
              <div className="flex items-center gap-2">
                {submissionSyncState === 'queued' ? (
                  <WifiOff className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {submissionSyncState === 'saving'
                    ? 'Sedang mengirim jawaban & nilai ke server...'
                    : submissionSyncState === 'queued'
                      ? 'Koneksi sempat tertunda — sistem otomatis mencoba mengirim ulang nilai ke portal Guru & Admin.'
                      : 'Nilai & jawaban Anda telah tersinkron otomatis ke portal Admin & Guru.'}
                </span>
              </div>
              {submissionSyncState === 'queued' && (
                <button
                  type="button"
                  data-testid="retry-sync-score-btn"
                  onClick={() => void retrySyncFinishedSession()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-800 shrink-0"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Kirim Ulang Nilai</span>
                </button>
              )}
            </div>

            {autoSubmitted && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                {(session.faceViolations ?? 0) > MAX_FACE_VIOLATION_TOLERANCE ? (
                  <>
                    Sesi dikumpulkan otomatis karena wajah tidak terlihat di layar melebihi batas
                    toleransi ({session.faceViolations ?? 0}x &gt; {MAX_FACE_VIOLATION_TOLERANCE}x).
                    Jawaban terakhir Anda tetap tersimpan dan dinilai.
                  </>
                ) : (
                  <>
                    Sesi dikumpulkan otomatis karena pelanggaran melebihi batas toleransi (
                    {session.tabViolations}x &gt; {effectiveViolationLimit}x). Jawaban terakhir Anda
                    tetap tersimpan dan dinilai.
                  </>
                )}
              </div>
            )}

            <div className="mt-5 rounded-xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-2 gap-4 text-left">
              <div>
                <p className="text-xs text-slate-500">Mata Pelajaran</p>
                <p className="font-semibold text-slate-900 text-sm">{session.mapelNama}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Soal Terjawab</p>
                <p className="font-semibold text-slate-900 text-sm tabular-nums">
                  {displayAnswered} / {session.totalQuestions}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">
                  {displayPerluEsai ? 'Nilai Sementara' : 'Nilai Akhir'}
                </p>
                <p
                  data-testid="completed-final-score"
                  className="text-2xl font-extrabold text-emerald-800 tabular-nums"
                >
                  {displayNilai}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Status</p>
                <div className="mt-1">
                  {displayPerluEsai ? (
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
              Mode layar penuh dan kunci ujian telah dilepas. Sebelum kembali ke beranda, Anda dapat
              menyampaikan masukan atau pendapat untuk Guru &amp; Admin di bawah ini.
            </p>
          </div>

          {/* Post-Exam Student Feedback Card */}
          <section
            data-testid="student-feedback-card"
            aria-labelledby="student-feedback-heading"
            className="rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-7 text-left"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <MessageSquarePlus className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="student-feedback-heading" className="text-base font-bold text-slate-900">
                    Masukan &amp; Pendapat Siswa
                  </h2>
                  <p className="text-xs text-slate-500">
                    Sampaikan penilaian, kendala teknis, atau saran Anda setelah menyelesaikan ujian
                    ini. Terkirim otomatis ke portal Guru &amp; Admin.
                  </p>
                </div>
              </div>
              {existingFeedback && !feedbackEditMode && (
                <StatusBadge tone="green" label="Terkirim & Tersinkron" />
              )}
            </div>

            {feedbackSyncNotice && (
              <div
                data-testid="feedback-sync-notice"
                className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
              >
                {feedbackSyncNotice}
              </div>
            )}

            {existingFeedback && !feedbackEditMode ? (
              <div data-testid="submitted-feedback-summary" className="mt-4 space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1" aria-label={`Rating ${existingFeedback.rating} dari 5`}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Star
                          key={star}
                          className={`h-4 w-4 ${
                            star <= existingFeedback.rating
                              ? 'fill-amber-400 text-amber-500'
                              : 'text-slate-300'
                          }`}
                          aria-hidden="true"
                        />
                      ))}
                      <span className="ml-1.5 text-xs font-bold text-slate-700">
                        {existingFeedback.rating}/5
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                      <span className="rounded-md bg-white border border-slate-200 px-2 py-0.5 text-slate-700">
                        {existingFeedback.kategori}
                      </span>
                      <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800">
                        Tujuan: {formatRecipientLabel(existingFeedback.tujuan)}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                    {existingFeedback.pesan}
                  </p>
                  <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                    <span>
                      Dikirim{' '}
                      {new Date(existingFeedback.updatedAt).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <button
                      type="button"
                      data-testid="edit-feedback-btn"
                      onClick={startEditingFeedback}
                      className="inline-flex items-center gap-1 font-semibold text-[#047857] hover:underline"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      <span>Ubah Masukan</span>
                    </button>
                  </div>
                </div>

                {existingFeedback.balasan && (
                  <div
                    data-testid="feedback-reply-box"
                    className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-1.5"
                  >
                    <p className="text-xs font-bold text-emerald-900">
                      Tanggapan dari {existingFeedback.dibalasOleh ?? 'Guru / Admin'}
                    </p>
                    <p className="text-sm text-slate-800 whitespace-pre-wrap">
                      {existingFeedback.balasan}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={(e) => void handleSubmitFeedback(e)} className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-slate-700">
                    Penilaian Pelaksanaan Ujian
                  </span>
                  <div className="flex items-center gap-1.5">
                    {([1, 2, 3, 4, 5] as const).map((star) => (
                      <button
                        key={star}
                        type="button"
                        data-testid={`feedback-star-${star}`}
                        aria-label={`Beri rating ${star} bintang`}
                        aria-pressed={feedbackRating === star}
                        onClick={() => setFeedbackRating(star)}
                        className={`rounded-lg border p-2 transition-colors ${
                          star <= feedbackRating
                            ? 'border-amber-300 bg-amber-50 text-amber-500'
                            : 'border-slate-200 bg-white text-slate-300 hover:text-amber-400'
                        }`}
                      >
                        <Star
                          className={`h-5 w-5 ${star <= feedbackRating ? 'fill-amber-400' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                    <span className="ml-2 text-xs font-semibold text-slate-600 tabular-nums">
                      {feedbackRating} / 5 Bintang
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="student-feedback-recipient"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Kirim Kepada
                    </label>
                    <select
                      id="student-feedback-recipient"
                      data-testid="feedback-recipient-select"
                      value={feedbackRecipient}
                      onChange={(e) => setFeedbackRecipient(e.target.value as FeedbackRecipient)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#047857] focus:outline-none"
                    >
                      {FEEDBACK_RECIPIENTS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="student-feedback-category"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Topik Masukan
                    </label>
                    <select
                      id="student-feedback-category"
                      data-testid="feedback-category-select"
                      value={feedbackCategory}
                      onChange={(e) => setFeedbackCategory(e.target.value as FeedbackCategory)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#047857] focus:outline-none"
                    >
                      {FEEDBACK_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="student-feedback-message"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Pendapat, Kesan, atau Saran Anda <span className="text-rose-600">*</span>
                  </label>
                  <textarea
                    id="student-feedback-message"
                    data-testid="feedback-message-input"
                    rows={3}
                    value={feedbackMessage}
                    onChange={(e) => {
                      setFeedbackMessage(e.target.value);
                      if (feedbackError) setFeedbackError(null);
                    }}
                    placeholder="Contoh: Soal ujian jelas dan mudah dipahami, koneksi lancar tanpa kendala."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                {feedbackError && (
                  <div
                    role="alert"
                    data-testid="feedback-validation-error"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                  >
                    {feedbackError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {feedbackEditMode && (
                    <button
                      type="button"
                      onClick={() => setFeedbackEditMode(false)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Batal
                    </button>
                  )}
                  <button
                    type="submit"
                    data-testid="submit-feedback-btn"
                    disabled={feedbackSubmitting}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] disabled:opacity-50 min-h-[42px]"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {feedbackSubmitting
                        ? 'Mengirim...'
                        : existingFeedback
                          ? 'Simpan Perubahan Masukan'
                          : 'Kirim Masukan Sekarang'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </section>

          <button
            type="button"
            data-testid="exit-completed-exam-btn"
            onClick={onExitExam}
            className="w-full rounded-xl bg-slate-900 py-3.5 text-sm font-semibold text-white hover:bg-slate-800 min-h-[48px] shadow-sm"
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
  const fullscreenLockBlocking =
    fullscreenSupported && !isFullscreen && !fullscreenBlockedByBrowser;

  return (
    <div
      data-testid="exam-room-root"
      data-alarm-active={alarmActive ? 'true' : 'false'}
      data-volume-alarm={volumeAlarmActive ? 'true' : 'false'}
      data-volume-takeover={session.status === 'Mengerjakan' ? 'active' : 'off'}
      data-volume-violations={session.volumeViolations ?? 0}
      data-alarm-count={alarmTriggerCount}
      data-fullscreen-active={isFullscreen ? 'true' : 'false'}
      data-camera-ready={cameraReady ? 'true' : 'false'}
      data-face-violations={session.faceViolations ?? 0}
      data-face-visible={faceStatus === 'missing' || session.faceVisible === false ? 'false' : 'true'}
      data-volume-boost={session.remoteVolumeBoost ?? 1}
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

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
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

            {(session.remoteVolumeBoost ?? 1) > 1 && (
              <span
                data-testid="exam-volume-boost-badge"
                className="inline-flex items-center gap-1 rounded-lg bg-sky-400 text-slate-950 px-2.5 py-1.5 text-xs font-bold tabular-nums"
              >
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Vol Pengawas: {Math.round((session.remoteVolumeBoost ?? 1) * 100)}%</span>
              </span>
            )}

            {(session.proctorWarnings?.length ?? 0) > 0 && (
              <span
                data-testid="student-warning-history-badge"
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400 text-slate-950 px-2.5 py-1.5 text-xs font-bold"
              >
                <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{session.proctorWarnings?.length}x Teguran</span>
              </span>
            )}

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

        {/* Mobile Persistent Face Bar inside Sticky Header (never overlaps options or navigation buttons) */}
        {cameraReady && !cameraError && (
          <div
            data-testid="mobile-face-pip"
            className="lg:hidden bg-[#053e2f] border-t border-emerald-700/50 px-3 py-1.5 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-14 h-10 rounded-md overflow-hidden border border-white/40 bg-slate-900 shrink-0">
                <video
                  ref={mobileVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full object-cover scale-x-[-1]"
                />
              </div>
              <div className="min-w-0">
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold ${
                    faceStatus === 'missing'
                      ? 'bg-rose-600 text-white'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {faceStatus === 'missing'
                    ? `Wajah Tidak Terlihat (${session.faceViolations ?? 0}/${MAX_FACE_VIOLATION_TOLERANCE})`
                    : 'Wajah Terlihat'}
                </span>
                <p className="text-[10px] text-emerald-100/90 truncate mt-0.5">
                  Kamera pengawas aktif di layar
                </p>
              </div>
            </div>
            <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-100 tabular-nums">
              Toleransi {session.faceViolations ?? 0}/{MAX_FACE_VIOLATION_TOLERANCE}
            </span>
          </div>
        )}
      </header>

      {tabAlarmActive && (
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

      {volumeAlarmActive && (
        <div
          data-testid="volume-alarm-banner"
          role="alert"
          aria-live="assertive"
          className="bg-rose-800 text-white border-b-2 border-rose-950 px-3 sm:px-6 py-3 text-xs sm:text-sm shadow-md"
        >
          <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 font-bold flex-1 min-w-[260px]">
              <VolumeX className="h-5 w-5 shrink-0 animate-bounce" aria-hidden="true" />
              <span>
                ALARM VOLUME PAKSA MAKSIMAL AKTIF!{' '}
                {(volumeAlarmReason || 'Volume terdeteksi dikecilkan atau disenyapkan saat ujian').replace(
                  /\.$/,
                  ''
                )}
                . Sistem mengambil alih dan memaksa volume ke 100% ({session.volumeViolations ?? 0}x tercatat).
              </span>
            </div>
            {cameraLockBlocking && (
              <button
                type="button"
                data-testid="restore-max-volume-btn"
                onClick={() => void handleRestoreMaxVolume()}
                className="rounded-lg bg-white text-rose-900 px-3.5 py-2 text-xs font-bold hover:bg-rose-50 shrink-0 shadow-sm min-h-[38px]"
              >
                Paksa Pulihkan ke 100% &amp; Matikan Alarm
              </button>
            )}
          </div>
        </div>
      )}

      {faceWarning && (
        <div
          data-testid="face-warning-banner"
          role="alert"
          aria-live="assertive"
          className="bg-rose-600 text-white border-b-2 border-rose-800 px-4 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 shadow-sm"
        >
          <div className="flex items-center gap-2.5 font-bold">
            <Camera className="h-5 w-5 shrink-0 animate-pulse" aria-hidden="true" />
            <span>{faceWarning}</span>
          </div>
          <span className="rounded-md bg-white/20 px-2.5 py-1 text-xs font-mono font-bold tabular-nums shrink-0">
            Toleransi: {session.faceViolations ?? 0} / {MAX_FACE_VIOLATION_TOLERANCE}x
          </span>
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
                        updateAnswer(currentQuestion.id, (prev) => ({ ...prev, isian: val }), {
                          debounceMs: 750,
                        });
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
                        updateAnswer(currentQuestion.id, (prev) => ({ ...prev, uraian: val }), {
                          debounceMs: 750,
                        });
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
                  onClick={() => {
                    void flushPendingAnswerPatch();
                    setCurrentIndex((i) => Math.max(0, i - 1));
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[44px]"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Sebelumnya</span>
                </button>

                {currentIndex < orderedQuestions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      void flushPendingAnswerPatch();
                      setCurrentIndex((i) => Math.min(orderedQuestions.length - 1, i + 1));
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[44px]"
                  >
                    <span>Selanjutnya</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      void flushPendingAnswerPatch();
                      setShowSubmitModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] min-h-[44px]"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>Selesai &amp; Kumpulkan</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="py-6 text-center space-y-3">
              <p className="text-sm text-slate-600">
                Butir soal sedang disinkronkan atau belum ditemukan untuk jadwal ini.
              </p>
              <button
                type="button"
                disabled={refreshingBank}
                onClick={() => {
                  setRefreshingBank(true);
                  void refreshFromServer().finally(() => setRefreshingBank(false));
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingBank ? 'animate-spin' : ''}`} />
                <span>{refreshingBank ? 'Menyegarkan Soal...' : 'Segarkan Soal'}</span>
              </button>
            </div>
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
            <div className="overflow-hidden rounded-lg bg-slate-900 aspect-video flex items-center justify-center relative">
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
              {cameraReady && !cameraError && (
                <span
                  data-testid="face-status-badge"
                  className={`absolute bottom-2 left-2 rounded-md px-2 py-0.5 text-[11px] font-bold shadow-sm ${
                    faceStatus === 'missing'
                      ? 'bg-rose-600 text-white'
                      : faceStatus === 'detected'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-800/80 text-slate-100'
                  }`}
                >
                  {faceStatus === 'missing'
                    ? `Wajah Tidak Terlihat (${session.faceViolations ?? 0}/${MAX_FACE_VIOLATION_TOLERANCE})`
                    : faceStatus === 'detected'
                      ? 'Wajah Terlihat'
                      : 'Memeriksa Wajah...'}
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-600">
              {faceStatus === 'missing' ? (
                <span className="font-semibold text-rose-700">{faceReason}</span>
              ) : (
                'Pastikan wajah selalu terlihat jelas di kamera selama ujian.'
              )}
            </p>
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
                    onClick={() => {
                      void flushPendingAnswerPatch();
                      setCurrentIndex(idx);
                    }}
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

            <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600">
              <div className="flex items-center justify-between gap-2">
                <span>Dispensasi Keluar Aplikasi</span>
                <span
                  data-testid="exam-violation-counter"
                  className="font-mono font-bold text-slate-900 tabular-nums"
                >
                  {session.tabViolations} / maks {effectiveViolationLimit} (sisa{' '}
                  {Math.max(0, effectiveViolationLimit - session.tabViolations)}x)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Toleransi Wajah di Layar</span>
                <span
                  data-testid="exam-face-counter"
                  className={`font-mono font-bold tabular-nums ${
                    (session.faceViolations ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {session.faceViolations ?? 0} / maks {MAX_FACE_VIOLATION_TOLERANCE} (sisa{' '}
                  {Math.max(0, MAX_FACE_VIOLATION_TOLERANCE - (session.faceViolations ?? 0))}x)
                </span>
              </div>
            </div>

            <button
              type="button"
              data-testid="finish-exam-btn"
              onClick={() => {
                void flushPendingAnswerPatch();
                setShowSubmitModal(true);
              }}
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
            {fullscreenErrorMsg && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                {fullscreenErrorMsg}
              </p>
            )}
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

      {/* Mandatory Volume Takeover Lock Modal */}
      {!cameraLockBlocking && volumeAlarmActive && (
        <div
          data-testid="volume-takeover-modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="volume-takeover-title"
          className="fixed inset-0 z-[72] flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border-2 border-rose-600 shadow-2xl overflow-hidden text-center">
            <div className="bg-rose-700 px-5 py-4 text-white flex flex-col items-center gap-2">
              <div className="h-12 w-12 rounded-full bg-white/20 flex items-center justify-center">
                <VolumeX className="h-6 w-6 animate-bounce" aria-hidden="true" />
              </div>
              <h2 id="volume-takeover-title" className="text-lg font-bold">
                Kontrol Volume Diambil Alih Sistem!
              </h2>
            </div>
            <div className="p-5 sm:p-6 space-y-4">
              <p className="text-sm font-medium text-slate-700 leading-relaxed">
                {volumeAlarmReason ??
                  'Volume audio terdeteksi dikecilkan atau disenyapkan saat ujian berlangsung.'}
              </p>
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-900">
                Ujian dikunci sementara dan alarm sirine dibunyikan paksa ({session.volumeViolations ?? 0}x
                pelanggaran volume). Pastikan volume perangkat berada pada posisi MAKSIMAL (100%).
              </div>
              <button
                type="button"
                data-testid="restore-max-volume-btn"
                onClick={() => void handleRestoreMaxVolume()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-3 text-sm font-bold text-white hover:bg-rose-800 shadow-sm min-h-[48px]"
              >
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Paksa Pulihkan ke Volume Maksimal (100%) &amp; Lanjutkan</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Proctor Warning Alert Modal */}
      {unreadWarnings.length > 0 && (
        <div
          data-testid="proctor-warning-modal"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="student-proctor-warning-title"
          className="fixed inset-0 z-[76] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white border-2 border-amber-500 shadow-2xl overflow-hidden">
            <div className="bg-amber-600 px-5 py-4 text-white flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                <Megaphone className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 id="student-proctor-warning-title" className="text-base sm:text-lg font-bold">
                  Teguran Langsung Pengawas Ujian
                </h2>
                <p className="text-xs text-amber-100">
                  Harap perhatikan instruksi pengawas berikut sebelum melanjutkan ujian.
                </p>
              </div>
            </div>

            <div className="p-5 space-y-3 max-h-[55vh] overflow-y-auto">
              {unreadWarnings.map((w) => (
                <div
                  key={w.id}
                  data-testid={`unread-warning-item-${w.id}`}
                  className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-amber-950">
                      {w.senderName}{' '}
                      <span className="font-normal text-amber-800">
                        ({formatSenderRoleLabel(w.senderRole)})
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-md bg-amber-200/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
                        {w.scope === 'broadcast' ? 'Semua Peserta' : 'Teguran Khusus'}
                      </span>
                      <span className="font-mono text-[11px] text-amber-800">
                        {new Date(w.createdAt).toLocaleTimeString('id-ID', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm sm:text-base font-semibold text-slate-900 leading-relaxed whitespace-pre-wrap">
                    {w.message}
                  </p>
                </div>
              ))}
            </div>

            <div className="px-5 pb-5 pt-2">
              <button
                type="button"
                data-testid="acknowledge-proctor-warning-btn"
                onClick={() => void handleAcknowledgeWarnings()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-bold text-white hover:bg-[#065f46] min-h-[46px] shadow-sm"
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Saya Mengerti &amp; Lanjutkan Ujian</span>
              </button>
            </div>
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
