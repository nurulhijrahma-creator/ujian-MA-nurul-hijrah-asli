import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Camera,
  CheckCheck,
  Clock,
  LogIn,
  Megaphone,
  Printer,
  RotateCcw,
  Search,
  Send,
  StopCircle,
  Trash2,
  UserCheck,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import { MAX_FACE_VIOLATION_TOLERANCE } from '../../utils/faceDetection';
import {
  buildMonitoringLogSummary,
  exportMonitoringLogsPdf,
} from '../../utils/monitoringLogPdf';
import { resolveSessionScore } from '../../utils/scoring';
import {
  PROCTOR_WARNING_PRESETS,
  getActiveExamSessions,
  summarizeWarningStatus,
} from '../../utils/proctorWarnings';
import {
  filterSchedulesForUser,
  filterSessionsForUser,
  filterSurveillanceForUser,
  getTeacherSubjectLabel,
} from '../../utils/teacherScope';
import { deduplicateSessions } from '../../utils/sessionLifecycle';
import { paginateItems, selectActivePeerSessionIds } from '../../utils/syncOptimization';
import type { ExamSession, UserAccount } from '../../types';
import { PaginationBar } from '../common/PaginationBar';
import { StatusBadge } from '../common/StatusBadge';

interface LiveMonitoringViewProps {
  currentUser: UserAccount;
}

export const LiveMonitoringView: React.FC<LiveMonitoringViewProps> = ({ currentUser }) => {
  const {
    banks,
    sessions,
    schedules,
    subjects,
    surveillance,
    webrtcSignals,
    patchSession,
    sendProctorWarning,
    sendBulkProctorWarnings,
    setStudentVolumeBoost,
    setBulkStudentVolumeBoost,
    deleteSession,
    upsertWebRtcSignal,
    cleanupOldSurveillance,
  } = useCbtStore();

  const isGuru = currentUser.role === 'guru';
  const scopedSchedules = useMemo(
    () => filterSchedulesForUser(schedules, currentUser, subjects),
    [currentUser, schedules, subjects]
  );
  const scopedSessions = useMemo(
    () =>
      deduplicateSessions(
        filterSessionsForUser(sessions, schedules, currentUser, subjects),
        schedules
      ),
    [currentUser, schedules, sessions, subjects]
  );
  const scopedSurveillance = useMemo(
    () => filterSurveillanceForUser(surveillance, schedules, currentUser, subjects),
    [currentUser, schedules, subjects, surveillance]
  );
  const activeScopedSessionIds = useMemo(
    () => new Set(scopedSessions.filter((s) => s.status === 'Mengerjakan').map((s) => s.id)),
    [scopedSessions]
  );

  const [filterScheduleId, setFilterScheduleId] = useState('');
  const [filterStatus, setFilterStatus] = useState<'' | ExamSession['status']>('');
  const [filterReentryOnly, setFilterReentryOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [cleanupMsg, setCleanupMsg] = useState('');
  const [warningModal, setWarningModal] = useState<
    { mode: 'single'; session: ExamSession } | { mode: 'all' } | null
  >(null);
  const [warningMessage, setWarningMessage] = useState('');
  const [warningError, setWarningError] = useState<string | null>(null);
  const [sendingWarning, setSendingWarning] = useState(false);
  const [volumeModal, setVolumeModal] = useState<
    { mode: 'single'; session: ExamSession } | { mode: 'all' } | null
  >(null);
  const [volumePercent, setVolumePercent] = useState(200);
  const [savingVolume, setSavingVolume] = useState(false);
  const [volumeError, setVolumeError] = useState<string | null>(null);
  const [liveStreams, setLiveStreams] = useState<Record<string, MediaStream>>({});
  const peersRef = useRef<Record<string, RTCPeerConnection>>({});

  const reentryStudentsCount = useMemo(
    () => scopedSessions.filter((s) => (s.reentryAttempts ?? 0) > 0).length,
    [scopedSessions]
  );

  const visibleSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedSessions.filter((s) => {
      if (filterScheduleId && s.scheduleId !== filterScheduleId) return false;
      if (filterStatus && s.status !== filterStatus) return false;
      if (filterReentryOnly && (s.reentryAttempts ?? 0) === 0) return false;
      if (q) {
        const hay = `${s.namaSiswa} ${s.noPeserta} ${s.kelasNama} ${s.mapelNama}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [filterReentryOnly, filterScheduleId, filterStatus, scopedSessions, searchQuery]);

  const paginatedSessions = useMemo(() => paginateItems(visibleSessions, page, 24), [page, visibleSessions]);

  useEffect(() => {
    setPage(1);
  }, [filterReentryOnly, filterScheduleId, filterStatus, searchQuery]);

  const activeVisibleSessions = useMemo(
    () => getActiveExamSessions(visibleSessions),
    [visibleSessions]
  );

  const activePeerTargetIds = useMemo(() => {
    const offeredIds = webrtcSignals
      .filter((sig) => sig.offer && activeScopedSessionIds.has(sig.sessionId))
      .map((sig) => sig.sessionId);
    const pageSessionIds = paginatedSessions.items.map((s) => s.id);
    return new Set(selectActivePeerSessionIds(pageSessionIds, offeredIds, 12));
  }, [activeScopedSessionIds, paginatedSessions.items, webrtcSignals]);

  const selectedScheduleLabel = useMemo(
    () =>
      scopedSchedules.find((sch) => sch.id === filterScheduleId)?.judul ??
      (isGuru
        ? `Semua Jadwal ${getTeacherSubjectLabel(currentUser, subjects)}`
        : 'Semua Jadwal Ujian'),
    [currentUser, filterScheduleId, isGuru, scopedSchedules, subjects]
  );

  const printSummary = useMemo(
    () => buildMonitoringLogSummary(visibleSessions, selectedScheduleLabel),
    [selectedScheduleLabel, visibleSessions]
  );

  // Connect WebRTC P2P viewer strictly for up to 12 active peers on the visible page
  useEffect(() => {
    const iceTimers: Array<ReturnType<typeof setTimeout>> = [];
    let streamsChanged = false;
    for (const existingSid of Object.keys(peersRef.current)) {
      if (!activePeerTargetIds.has(existingSid)) {
        try {
          peersRef.current[existingSid].close();
        } catch {
          // ignore
        }
        delete peersRef.current[existingSid];
        streamsChanged = true;
      }
    }
    if (streamsChanged) {
      setLiveStreams((prev) => {
        const next: Record<string, MediaStream> = {};
        for (const [sid, stream] of Object.entries(prev)) {
          if (activePeerTargetIds.has(sid)) next[sid] = stream;
        }
        return next;
      });
    }

    let cancelled = false;
    const connectPeers = async () => {
      for (const sig of webrtcSignals) {
        if (
          cancelled ||
          !activePeerTargetIds.has(sig.sessionId) ||
          !sig.offer ||
          peersRef.current[sig.sessionId] ||
          typeof RTCPeerConnection === 'undefined'
        ) {
          continue;
        }
        const pc = new RTCPeerConnection({
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        });
        peersRef.current[sig.sessionId] = pc;

        pc.ontrack = (ev) => {
          if (ev.streams[0]) {
            setLiveStreams((prev) => ({ ...prev, [sig.sessionId]: ev.streams[0] }));
          }
        };

        const proctorCandidates: Array<{
          candidate: string;
          sdpMid: string | null;
          sdpMLineIndex: number | null;
        }> = [];
        let iceFlushTimer: ReturnType<typeof setTimeout> | null = null;
        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            proctorCandidates.push({
              candidate: ev.candidate.candidate,
              sdpMid: ev.candidate.sdpMid,
              sdpMLineIndex: ev.candidate.sdpMLineIndex,
            });
            if (!iceFlushTimer) {
              iceFlushTimer = setTimeout(() => {
                iceFlushTimer = null;
                if (cancelled) return;
                void upsertWebRtcSignal({
                  ...sig,
                  answer: pc.localDescription
                    ? { type: pc.localDescription.type, sdp: pc.localDescription.sdp }
                    : sig.answer,
                  proctorCandidates: [...proctorCandidates],
                  updatedAt: Date.now(),
                });
              }, 350);
              iceTimers.push(iceFlushTimer);
            }
          }
        };

        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.offer as RTCSessionDescriptionInit));
          for (const c of sig.studentCandidates ?? []) {
            await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await upsertWebRtcSignal({
            ...sig,
            answer: { type: answer.type, sdp: answer.sdp ?? '' },
            proctorCandidates: [...proctorCandidates],
            updatedAt: Date.now(),
          });
        } catch {
          // ignore WebRTC handshake failure
        }
      }
    };
    void connectPeers();

    return () => {
      cancelled = true;
      iceTimers.forEach((t) => clearTimeout(t));
    };
  }, [activePeerTargetIds, upsertWebRtcSignal, webrtcSignals]);

  useEffect(() => {
    const peers = peersRef.current;
    return () => {
      Object.values(peers).forEach((pc) => pc.close());
    };
  }, []);

  const handleForceFinish = async (s: ExamSession) => {
    const sch = schedules.find((x) => x.id === s.scheduleId);
    const bank = sch ? banks.find((b) => b.id === sch.bankId) : undefined;
    const scores = resolveSessionScore(s, bank);
    await patchSession(
      s.id,
      {
        status: 'Selesai',
        finishedAt: Date.now(),
        answers: s.answers,
        questionOrder: s.questionOrder,
        optionOrders: s.optionOrders,
        totalQuestions: s.totalQuestions,
        skorManual: s.skorManual,
        answeredCount: scores.answeredCount,
        skorOtomatis: scores.skorOtomatis,
        nilaiAkhir: scores.nilaiAkhir,
        perluKoreksiEsai: scores.perluKoreksiEsai,
        cameraActive: false,
        lastHeartbeat: Date.now(),
      },
      {
        broadcastSummary: `Ujian "${s.namaSiswa}" diselesaikan oleh pengawas (Nilai: ${scores.nilaiAkhir})`,
      }
    );
  };

  const handleAddTime = async (s: ExamSession, mins = 10) => {
    const nextExtra = (s.extraMinutes || 0) + mins;
    await patchSession(
      s.id,
      {
        extraMinutes: nextExtra,
      },
      {
        broadcastSummary: `Waktu tambahan +${nextExtra} menit untuk "${s.namaSiswa}"`,
      }
    );
  };

  const handleResetLogin = async (s: ExamSession) => {
    await deleteSession(s.id);
  };

  const handleCleanup = async (all: boolean) => {
    const removed = await cleanupOldSurveillance(all ? 0 : undefined);
    setCleanupMsg(
      removed > 0
        ? `Berhasil membersihkan ${removed} file foto/video pengawasan dari Storage & Firestore.`
        : 'Tidak ada file pengawasan lama (> 7 hari) yang perlu dihapus.'
    );
  };

  const handlePrintLogs = () => {
    const { fileName, summary } = exportMonitoringLogsPdf(
      visibleSessions,
      selectedScheduleLabel
    );
    setCleanupMsg(
      `PDF ringkasan log pengawasan (${summary.totalStudents} peserta, ${summary.totalViolations} pelanggaran) berhasil diunduh: ${fileName}`
    );
  };

  const openSingleWarningModal = (session: ExamSession) => {
    setWarningModal({ mode: 'single', session });
    setWarningMessage('');
    setWarningError(null);
  };

  const openBulkWarningModal = () => {
    setWarningModal({ mode: 'all' });
    setWarningMessage('');
    setWarningError(null);
  };

  const openSingleVolumeModal = (session: ExamSession) => {
    setVolumeModal({ mode: 'single', session });
    setVolumePercent(Math.round((session.remoteVolumeBoost ?? 1) * 100));
    setVolumeError(null);
  };

  const openBulkVolumeModal = () => {
    setVolumeModal({ mode: 'all' });
    setVolumePercent(250);
    setVolumeError(null);
  };

  const handleApplyVolume = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!volumeModal || isGuru) return;
    setSavingVolume(true);
    setVolumeError(null);
    const factor = Math.max(1, Math.min(4, volumePercent / 100));
    try {
      if (volumeModal.mode === 'single') {
        const ok = await setStudentVolumeBoost(volumeModal.session.id, factor, currentUser.nama);
        if (!ok) {
          setVolumeError('Peserta sudah tidak dalam status Mengerjakan.');
          return;
        }
        setCleanupMsg(
          `Volume audio "${volumeModal.session.namaSiswa}" diatur ke ${Math.round(factor * 100)}% secara real-time.`
        );
      } else {
        const targetIds = activeVisibleSessions.map((s) => s.id);
        const { updatedCount } = await setBulkStudentVolumeBoost(
          targetIds,
          factor,
          currentUser.nama
        );
        if (updatedCount === 0) {
          setVolumeError('Tidak ada peserta aktif yang sedang mengerjakan ujian.');
          return;
        }
        setCleanupMsg(
          `Volume audio ${updatedCount} peserta aktif berhasil diatur serentak ke ${Math.round(factor * 100)}%.`
        );
      }
      setVolumeModal(null);
    } catch (err) {
      setVolumeError(err instanceof Error ? err.message : 'Gagal mengatur volume siswa.');
    } finally {
      setSavingVolume(false);
    }
  };

  const handleForceMaxVolume = async (s: ExamSession) => {
    if (isGuru || s.status !== 'Mengerjakan') return;
    const ok = await setStudentVolumeBoost(s.id, 4.0, currentUser.nama);
    if (ok) {
      setCleanupMsg(
        `Volume audio "${s.namaSiswa}" dipaksa maksimal ke 400% secara real-time.`
      );
    }
  };

  const handleSendWarning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warningModal) return;
    const trimmed = warningMessage.trim();
    if (!trimmed) {
      setWarningError('Pesan teguran wajib diisi sebelum dikirim.');
      return;
    }

    setSendingWarning(true);
    setWarningError(null);
    try {
      const payload = {
        message: trimmed,
        senderName: currentUser.nama,
        senderRole: currentUser.role,
      };
      if (warningModal.mode === 'single') {
        const sent = await sendProctorWarning(warningModal.session.id, payload);
        if (!sent) {
          setWarningError('Peserta sudah tidak dalam status Mengerjakan.');
          return;
        }
        setCleanupMsg(
          `Teguran real-time berhasil dikirim ke ${warningModal.session.namaSiswa} (${warningModal.session.kelasNama}).`
        );
      } else {
        const targetIds = activeVisibleSessions.map((s) => s.id);
        const { sentCount } = await sendBulkProctorWarnings(targetIds, payload);
        if (sentCount === 0) {
          setWarningError('Tidak ada peserta aktif yang sedang mengerjakan ujian.');
          return;
        }
        setCleanupMsg(
          `Teguran serentak berhasil disinkronkan secara real-time ke ${sentCount} peserta yang sedang mengerjakan ujian.`
        );
      }
      setWarningModal(null);
      setWarningMessage('');
    } catch (err) {
      setWarningError(err instanceof Error ? err.message : 'Gagal mengirim teguran.');
    } finally {
      setSendingWarning(false);
    }
  };

  const totalStorageKb = Math.round(
    scopedSurveillance.reduce((acc, m) => acc + (m.sizeBytes || 0), 0) / 1024
  );

  return (
    <div className="space-y-6">
      {isGuru && (
        <div
          data-testid="guru-scope-banner-monitoring"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm text-emerald-950 no-print"
        >
          Live Monitoring terfokus pada peserta ujian mata pelajaran ampuan Anda:{' '}
          <strong>{getTeacherSubjectLabel(currentUser, subjects)}</strong>
        </div>
      )}

      {/* Controls & Storage Governance Bar */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="monitoring-search-input"
              aria-label="Cari peserta monitoring"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, no. peserta, atau kelas..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs sm:text-sm focus:border-[#047857] focus:outline-none"
            />
          </div>
          <select
            aria-label="Filter jadwal ujian"
            value={filterScheduleId}
            onChange={(e) => setFilterScheduleId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
          >
            <option value="">{isGuru ? 'Semua Jadwal Mapel Saya' : 'Semua Jadwal Ujian'}</option>
            {scopedSchedules.map((sch) => (
              <option key={sch.id} value={sch.id}>
                {sch.judul} ({sch.status})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter status peserta"
            data-testid="monitoring-status-filter"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as '' | ExamSession['status'])}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
          >
            <option value="">Semua Status</option>
            <option value="Mengerjakan">Mengerjakan</option>
            <option value="Selesai">Selesai</option>
            <option value="Dikeluarkan">Dikeluarkan</option>
          </select>
          <button
            type="button"
            data-testid="filter-reentry-btn"
            onClick={() => setFilterReentryOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
              filterReentryOnly
                ? 'border-rose-600 bg-rose-600 text-white'
                : reentryStudentsCount > 0
                  ? 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Coba Masuk Lagi ({reentryStudentsCount})</span>
          </button>
          <span className="text-xs text-slate-600 tabular-nums">
            Media tersimpan: <strong>{scopedSurveillance.length} file</strong> ({totalStorageKb} KB)
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {!isGuru && (
            <button
              type="button"
              data-testid="bulk-volume-btn"
              disabled={activeVisibleSessions.length === 0}
              onClick={openBulkVolumeModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Atur Volume Semua ({activeVisibleSessions.length})</span>
            </button>
          )}
          <button
            type="button"
            data-testid="warn-all-active-btn"
            disabled={activeVisibleSessions.length === 0}
            onClick={openBulkWarningModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tegur Semua Aktif ({activeVisibleSessions.length})</span>
          </button>
          <button
            type="button"
            onClick={handlePrintLogs}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#065f46] shadow-sm"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Logs</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCleanup(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Bersihkan Foto/Video Pengawasan Lama (&gt;7 Hari)</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCleanup(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            <span>Bersihkan Semua Media</span>
          </button>
        </div>
      </section>

      {cleanupMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 no-print">
          {cleanupMsg}
        </div>
      )}

      {/* Active Student Monitoring Table & Controls */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-base font-bold text-slate-900">
            Pemantauan Peserta Real-Time ({visibleSessions.length} Peserta)
          </h2>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>Sinkronisasi otomatis aktif</span>
          </div>
        </div>

        {visibleSessions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            Belum ada siswa yang sedang atau telah masuk ruang ujian.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <th className="py-2.5 px-3">Peserta</th>
                  <th className="py-2.5 px-3">Ujian &amp; Kelas</th>
                  <th className="py-2.5 px-3">Progres</th>
                  <th className="py-2.5 px-3">Pelanggaran, Wajah &amp; Masuk Ulang</th>
                  <th className="py-2.5 px-3">Status &amp; Koneksi</th>
                  <th className="py-2.5 px-3 text-right">Kontrol Pengawas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedSessions.items.map((s) => {
                  const warningSummary = summarizeWarningStatus(s.proctorWarnings);
                  const faceViolations = s.faceViolations ?? 0;
                  const reentryAttempts = s.reentryAttempts ?? 0;
                  const volPercent = Math.round((s.remoteVolumeBoost ?? 1) * 100);
                  return (
                    <tr key={s.id} data-testid={`monitoring-row-${s.id}`} className="hover:bg-slate-50 align-top">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">{s.namaSiswa}</div>
                        <div className="font-mono text-xs text-slate-500">{s.noPeserta}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-slate-800 font-medium">{s.mapelNama}</div>
                        <div className="text-xs text-slate-500">{s.kelasNama}</div>
                      </td>
                      <td className="py-3 px-3 tabular-nums font-semibold text-slate-800">
                        {s.answeredCount} / {s.totalQuestions} soal
                        {s.extraMinutes > 0 && (
                          <span className="ml-1.5 text-xs text-emerald-700">+{s.extraMinutes}m</span>
                        )}
                      </td>
                      <td className="py-3 px-3 space-y-1.5 max-w-xs">
                        <div className="flex flex-wrap gap-1.5">
                          <StatusBadge
                            tone={s.tabViolations > 0 ? 'red' : 'green'}
                            label={`${s.tabViolations}x pindah tab`}
                          />
                          {(s.status === 'Mengerjakan' || faceViolations > 0) && (
                            <span
                              data-testid={`face-monitoring-badge-${s.id}`}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                s.faceVisible === false || faceViolations > 0
                                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              }`}
                            >
                              <UserCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>
                                {s.status === 'Mengerjakan' && s.faceVisible === false
                                  ? `Wajah Hilang (${faceViolations}/${MAX_FACE_VIOLATION_TOLERANCE})`
                                  : faceViolations > 0
                                    ? `Wajah: ${faceViolations}/${MAX_FACE_VIOLATION_TOLERANCE}`
                                    : 'Wajah Terlihat'}
                              </span>
                            </span>
                          )}
                          {reentryAttempts > 0 && (
                            <span
                              data-testid={`reentry-attempts-badge-${s.id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-900 tabular-nums"
                            >
                              <LogIn className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Coba Masuk Lagi: {reentryAttempts}x</span>
                            </span>
                          )}
                          {s.status === 'Mengerjakan' && s.volumeTakeoverActive && !s.volumeMuted && (
                            <span
                              data-testid={`volume-takeover-badge-${s.id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
                            >
                              <Volume2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Kontrol Vol 100%</span>
                            </span>
                          )}
                          {volPercent > 100 && (
                            <span
                              data-testid={`volume-badge-${s.id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-900 tabular-nums"
                            >
                              <Volume2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Vol {volPercent}%</span>
                            </span>
                          )}
                          {((s.volumeViolations ?? 0) > 0 || s.volumeMuted) && (
                            <span
                              data-testid={`volume-violation-badge-${s.id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-900 tabular-nums"
                            >
                              <VolumeX className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>
                                {s.volumeMuted
                                  ? `Volume Disenyapkan (${s.volumeViolations ?? 0}x)`
                                  : `Alarm Volume: ${s.volumeViolations ?? 0}x`}
                              </span>
                            </span>
                          )}
                          {warningSummary.total > 0 && (
                            <span
                              data-testid={`warning-status-${s.id}`}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                warningSummary.unreadCount > 0
                                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              }`}
                            >
                              {warningSummary.unreadCount > 0 ? (
                                <BellRing className="h-3 w-3 shrink-0" aria-hidden="true" />
                              ) : (
                                <CheckCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                              )}
                              <span>{warningSummary.latestStatusLabel}</span>
                            </span>
                          )}
                        </div>
                        {warningSummary.latest && (
                          <div className="bg-amber-50/70 border border-amber-200 rounded-md px-2.5 py-1.5">
                            <p className="text-[11px] leading-snug text-amber-900 line-clamp-2">
                              <strong>Teguran terakhir:</strong> {warningSummary.latest.message}
                            </p>
                          </div>
                        )}
                        {(s.reentryLogs?.length ?? 0) > 0 && (
                          <ul
                            data-testid={`reentry-logs-${s.id}`}
                            className="space-y-1 text-[11px] text-rose-900 bg-rose-50 border border-rose-200 rounded-md p-2 max-h-20 overflow-y-auto"
                          >
                            {s.reentryLogs!.slice(-3).map((entry, idx) => {
                              const ts = typeof entry === 'object' && entry !== null ? entry.timestamp : 0;
                              const reasonText =
                                typeof entry === 'object' && entry !== null
                                  ? entry.reason
                                  : String(entry ?? 'Percobaan masuk ulang');
                              const timeLabel =
                                typeof ts === 'number' && Number.isFinite(ts) && ts > 0
                                  ? new Date(ts).toLocaleTimeString('id-ID', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })
                                  : '--:--';
                              return (
                                <li key={`${ts}_${idx}`} className="flex items-start gap-1">
                                  <LogIn className="h-3 w-3 mt-0.5 shrink-0 text-rose-700" aria-hidden="true" />
                                  <span>
                                    <span className="font-mono">{timeLabel}</span> — {reasonText}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {(s.violationLogs?.length ?? 0) > 0 && (
                          <ul className="space-y-1 text-[11px] text-rose-800 bg-rose-50/70 border border-rose-100 rounded-md p-2 max-h-24 overflow-y-auto">
                            {s.violationLogs.slice(-3).map((v, idx) => {
                              const ts = typeof v === 'object' && v !== null ? v.timestamp : 0;
                              const reasonText =
                                typeof v === 'object' && v !== null
                                  ? v.reason
                                  : String(v ?? 'Pelanggaran tercatat');
                              const timeLabel =
                                typeof ts === 'number' && Number.isFinite(ts) && ts > 0
                                  ? new Date(ts).toLocaleTimeString('id-ID', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })
                                  : '--:--';
                              return (
                                <li key={`${ts}_${idx}`} className="flex items-start gap-1">
                                  <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
                                  <span>
                                    <span className="font-mono">{timeLabel}</span> — {reasonText}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </td>
                      <td className="py-3 px-3 space-y-1">
                        <StatusBadge
                          tone={
                            s.status === 'Mengerjakan'
                              ? 'blue'
                              : s.status === 'Selesai'
                                ? 'green'
                                : 'red'
                          }
                          label={s.status}
                        />
                        <div className="text-xs text-slate-500">
                          {s.connectionState === 'online' ? 'Online' : 'Lokal/Terputus'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {s.status === 'Mengerjakan' && (
                            <>
                              {!isGuru && (
                                <>
                                  <button
                                    type="button"
                                    aria-label={`Atur volume audio ${s.namaSiswa}`}
                                    data-testid={`volume-student-btn-${s.id}`}
                                    onClick={() => openSingleVolumeModal(s)}
                                    className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 whitespace-nowrap"
                                  >
                                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>{volPercent > 100 ? `Vol ${volPercent}%` : 'Volume'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Paksa volume maksimal 400% untuk ${s.namaSiswa}`}
                                    data-testid={`force-max-volume-btn-${s.id}`}
                                    onClick={() => void handleForceMaxVolume(s)}
                                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                                      volPercent >= 400
                                        ? 'border-sky-700 bg-sky-700 text-white'
                                        : 'border-sky-400 bg-white text-sky-900 hover:bg-sky-50'
                                    }`}
                                  >
                                    <span>{volPercent >= 400 ? 'Maks 400%' : 'Paksa 400%'}</span>
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                aria-label={`Tegur ${s.namaSiswa}`}
                                data-testid={`warn-student-btn-${s.id}`}
                                onClick={() => openSingleWarningModal(s)}
                                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                              >
                                <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Tegur</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleAddTime(s, 10)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                <Clock className="h-3.5 w-3.5" /> +10 Menit
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleForceFinish(s)}
                                className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
                              >
                                <StopCircle className="h-3.5 w-3.5" /> Paksa Selesai
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleResetLogin(s)}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Reset Login
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <PaginationBar
              page={paginatedSessions.page}
              totalPages={paginatedSessions.totalPages}
              totalItems={paginatedSessions.totalItems}
              startIndex={paginatedSessions.startIndex}
              endIndex={paginatedSessions.endIndex}
              itemLabel="peserta"
              onPageChange={setPage}
              testIdPrefix="monitoring-pagination"
            />
          </div>
        )}
      </section>

      {/* Camera Grid (WebRTC Live P2P + Compressed Snapshots) */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Video className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span>Grid Kamera Wajah Siswa (Halaman Aktif · Maks 12 Live WebRTC)</span>
          </h2>
          {paginatedSessions.totalPages > 1 && (
            <span className="text-xs text-slate-500 tabular-nums">
              Menampilkan peserta {paginatedSessions.startIndex + 1}–{paginatedSessions.endIndex} dari{' '}
              {paginatedSessions.totalItems}
            </span>
          )}
        </div>

        {visibleSessions.length === 0 && scopedSurveillance.length === 0 ? (
          <p className="text-sm text-slate-500">
            Kamera siswa akan muncul di sini saat jadwal dengan mode kamera aktif berlangsung.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {paginatedSessions.items.map((s) => {
                const stream = liveStreams[s.id];
                return (
                  <div key={s.id} className="rounded-xl border border-slate-200 overflow-hidden bg-slate-900">
                    <div className="aspect-video bg-slate-950 flex items-center justify-center relative">
                      {stream ? (
                        <LiveVideoStream stream={stream} />
                      ) : s.lastSnapshotUrl ? (
                        <img
                          src={s.lastSnapshotUrl}
                          alt={`Snapshot ${s.namaSiswa}`}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="text-center text-xs text-slate-400 p-3">
                          <Camera className="h-6 w-6 mx-auto mb-1 opacity-60" />
                          <span>Menunggu kamera siswa</span>
                        </div>
                      )}
                      <span className="absolute top-2 left-2 rounded bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white">
                        {stream ? 'WebRTC Live P2P' : s.lastSnapshotUrl ? 'Snapshot JPEG' : 'Kamera Off'}
                      </span>
                      {s.status === 'Mengerjakan' && (
                        <span
                          className={`absolute top-2 right-2 rounded px-2 py-0.5 text-[10px] font-bold ${
                            s.faceVisible === false
                              ? 'bg-rose-600 text-white'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {s.faceVisible === false
                            ? `Wajah Hilang (${s.faceViolations ?? 0}/50)`
                            : 'Wajah OK'}
                        </span>
                      )}
                    </div>
                    <div className="bg-white p-3 space-y-0.5">
                      <p className="text-xs font-bold text-slate-900 truncate">{s.namaSiswa}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {s.kelasNama} · Tab {s.tabViolations}x · Wajah {s.faceViolations ?? 0}/50
                      </p>
                      {(s.reentryAttempts ?? 0) > 0 && (
                        <p className="text-[11px] font-semibold text-rose-700 truncate">
                          Coba masuk lagi: {s.reentryAttempts}x
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <PaginationBar
              page={paginatedSessions.page}
              totalPages={paginatedSessions.totalPages}
              totalItems={paginatedSessions.totalItems}
              startIndex={paginatedSessions.startIndex}
              endIndex={paginatedSessions.endIndex}
              itemLabel="peserta"
              onPageChange={setPage}
              testIdPrefix="monitoring-camera-pagination"
            />
          </>
        )}
      </section>

      {/* Print-Only Administrative Report Fallback */}
      <section className="hidden print-only p-6 text-slate-900 space-y-4">
        <div className="border-b-2 border-emerald-900 pb-3">
          <h1 className="text-lg font-bold">CBT MA NURUL HIJRAH — LOG PENGAWASAN UJIAN</h1>
          <p className="text-xs text-slate-600">
            Jadwal: {printSummary.scheduleLabel} · Dicetak: {printSummary.generatedAtText}
          </p>
        </div>
        <div className="grid grid-cols-5 gap-2 text-xs">
          <div className="border border-slate-300 p-2 rounded">
            Total Peserta: <strong>{printSummary.totalStudents}</strong>
          </div>
          <div className="border border-slate-300 p-2 rounded">
            Mengerjakan: <strong>{printSummary.activeCount}</strong>
          </div>
          <div className="border border-slate-300 p-2 rounded">
            Selesai: <strong>{printSummary.finishedCount}</strong>
          </div>
          <div className="border border-slate-300 p-2 rounded">
            Dikunci: <strong>{printSummary.lockedCount}</strong>
          </div>
          <div className="border border-slate-300 p-2 rounded">
            Pelanggaran Tab: <strong>{printSummary.totalViolations}</strong>
          </div>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-400">
              <th className="py-1.5 px-2">No</th>
              <th className="py-1.5 px-2">No. Peserta</th>
              <th className="py-1.5 px-2">Nama Siswa</th>
              <th className="py-1.5 px-2">Kelas</th>
              <th className="py-1.5 px-2">Mapel</th>
              <th className="py-1.5 px-2">Progres</th>
              <th className="py-1.5 px-2">Tab</th>
              <th className="py-1.5 px-2">Wajah</th>
              <th className="py-1.5 px-2">Masuk Ulang</th>
              <th className="py-1.5 px-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {printSummary.rows.map((r) => (
              <tr key={`${r.no}_${r.noPeserta}`} className="border-b border-slate-200">
                <td className="py-1.5 px-2">{r.no}</td>
                <td className="py-1.5 px-2 font-mono">{r.noPeserta}</td>
                <td className="py-1.5 px-2">{r.namaSiswa}</td>
                <td className="py-1.5 px-2">{r.kelasNama}</td>
                <td className="py-1.5 px-2">{r.mapelNama}</td>
                <td className="py-1.5 px-2">{r.progressText}</td>
                <td className="py-1.5 px-2">{r.tabViolations}x</td>
                <td className="py-1.5 px-2">{r.faceViolations}/50</td>
                <td className="py-1.5 px-2">{r.reentryAttempts}x</td>
                <td className="py-1.5 px-2">{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {volumeModal && !isGuru && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="proctor-volume-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px] no-print"
        >
          <form
            onSubmit={(e) => void handleApplyVolume(e)}
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-sky-700 px-5 py-4 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Volume2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <div>
                  <h3 id="proctor-volume-modal-title" className="text-base font-bold">
                    {volumeModal.mode === 'all'
                      ? 'Kendalikan Volume Audio Semua Peserta Aktif'
                      : `Kendalikan Volume Audio — ${volumeModal.session.namaSiswa}`}
                  </h3>
                  <p className="text-xs text-sky-100">
                    Memperkeras alarm &amp; bunyi peringatan ujian peserta hingga 400% (4.0x) secara otomatis
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog volume"
                onClick={() => setVolumeModal(null)}
                className="rounded-lg p-1.5 text-sky-100 hover:bg-sky-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                {volumeModal.mode === 'single' ? (
                  <div>
                    <div className="font-semibold text-slate-900">
                      Target: {volumeModal.session.namaSiswa} ({volumeModal.session.noPeserta})
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      {volumeModal.session.kelasNama} · Volume saat ini:{' '}
                      <strong>{Math.round((volumeModal.session.remoteVolumeBoost ?? 1) * 100)}%</strong>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="font-semibold text-slate-900">
                      Target: {activeVisibleSessions.length} Peserta Sedang Mengerjakan Ujian
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      Semua perangkat peserta yang aktif akan langsung menerapkan tingkat pengerasan suara baru.
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="volume-boost-slider"
                    className="text-xs font-semibold text-slate-800"
                  >
                    Tingkat Penguatan Volume Audio
                  </label>
                  <span
                    data-testid="volume-boost-percent-label"
                    className="rounded-md bg-sky-100 px-2.5 py-0.5 text-sm font-mono font-extrabold text-sky-900 tabular-nums"
                  >
                    {volumePercent}%
                  </span>
                </div>
                <input
                  id="volume-boost-slider"
                  data-testid="volume-boost-slider"
                  type="range"
                  min={100}
                  max={400}
                  step={10}
                  value={volumePercent}
                  onChange={(e) => setVolumePercent(Number(e.target.value))}
                  className="w-full accent-sky-700 cursor-pointer"
                />
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {[
                    { pct: 100, label: '100% Normal' },
                    { pct: 180, label: '180% Keras' },
                    { pct: 260, label: '260% Lebih Keras' },
                    { pct: 400, label: '400% Maksimal' },
                  ].map((preset) => (
                    <button
                      key={preset.pct}
                      type="button"
                      data-testid={`volume-preset-${preset.pct}`}
                      onClick={() => setVolumePercent(preset.pct)}
                      className={`rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors ${
                        volumePercent === preset.pct
                          ? 'border-sky-700 bg-sky-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-sky-50 hover:border-sky-300'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {volumeError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  {volumeError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setVolumeModal(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  data-testid="submit-volume-boost-btn"
                  disabled={savingVolume}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50 min-h-[38px]"
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savingVolume ? 'Menyimpan...' : 'Terapkan Volume Sekarang'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {warningModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="proctor-warning-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px] no-print"
        >
          <form
            onSubmit={(e) => void handleSendWarning(e)}
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-amber-600 px-5 py-4 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {warningModal.mode === 'all' ? (
                  <Users className="h-5 w-5 shrink-0" aria-hidden="true" />
                ) : (
                  <Megaphone className="h-5 w-5 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <h3 id="proctor-warning-modal-title" className="text-base font-bold">
                    {warningModal.mode === 'all'
                      ? 'Kirim Teguran Serentak (Semua Peserta Aktif)'
                      : 'Kirim Teguran Langsung ke Peserta'}
                  </h3>
                  <p className="text-xs text-amber-100">
                    Muncul otomatis di layar ujian siswa secara real-time
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog teguran"
                onClick={() => setWarningModal(null)}
                className="rounded-lg p-1.5 text-amber-100 hover:bg-amber-700 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1.5">
                {warningModal.mode === 'single' ? (
                  <>
                    <div className="font-semibold text-slate-900">
                      Target: {warningModal.session.namaSiswa}
                    </div>
                    <div className="text-slate-600">
                      {warningModal.session.noPeserta} · {warningModal.session.kelasNama} ·{' '}
                      {warningModal.session.mapelNama}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="font-semibold text-slate-900">
                      Target: {activeVisibleSessions.length} Peserta Sedang Mengerjakan Ujian
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeVisibleSessions.slice(0, 6).map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex items-center rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                        >
                          {s.namaSiswa} ({s.kelasNama})
                        </span>
                      ))}
                      {activeVisibleSessions.length > 6 && (
                        <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          +{activeVisibleSessions.length - 6} siswa lainnya
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">
                  Pilih Pesan Cepat (Opsional):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {PROCTOR_WARNING_PRESETS.map((preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setWarningMessage(preset);
                        setWarningError(null);
                      }}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-left text-[11px] font-medium text-slate-700 hover:border-amber-300 hover:bg-amber-50"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="proctor-warning-textarea"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Pesan Teguran Pengawas <span className="text-rose-600">*</span>
                </label>
                <textarea
                  id="proctor-warning-textarea"
                  rows={3}
                  value={warningMessage}
                  onChange={(e) => {
                    setWarningMessage(e.target.value);
                    if (warningError) setWarningError(null);
                  }}
                  placeholder="Contoh: Harap tetap fokus pada layar ujian dan posisikan wajah Anda menghadap kamera."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-600/20"
                />
              </div>

              {warningError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  {warningError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setWarningModal(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  data-testid="submit-proctor-warning-btn"
                  disabled={sendingWarning}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 min-h-[38px]"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{sendingWarning ? 'Mengirim...' : 'Kirim Teguran Sekarang'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const LiveVideoStream: React.FC<{ stream: MediaStream }> = ({ stream }) => {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className="h-full w-full object-cover" />;
};
