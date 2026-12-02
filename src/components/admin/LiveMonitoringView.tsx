import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Clock,
  Printer,
  RotateCcw,
  StopCircle,
  Trash2,
  Video,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  buildMonitoringLogSummary,
  exportMonitoringLogsPdf,
} from '../../utils/monitoringLogPdf';
import {
  filterSchedulesForUser,
  filterSessionsForUser,
  filterSurveillanceForUser,
  getTeacherSubjectLabel,
} from '../../utils/teacherScope';
import type { ExamSession, UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';

interface LiveMonitoringViewProps {
  currentUser: UserAccount;
}

export const LiveMonitoringView: React.FC<LiveMonitoringViewProps> = ({ currentUser }) => {
  const {
    sessions,
    schedules,
    subjects,
    surveillance,
    webrtcSignals,
    patchSession,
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
    () => filterSessionsForUser(sessions, schedules, currentUser, subjects),
    [currentUser, schedules, sessions, subjects]
  );
  const scopedSurveillance = useMemo(
    () => filterSurveillanceForUser(surveillance, schedules, currentUser, subjects),
    [currentUser, schedules, subjects, surveillance]
  );
  const scopedSessionIds = useMemo(
    () => new Set(scopedSessions.map((s) => s.id)),
    [scopedSessions]
  );

  const [filterScheduleId, setFilterScheduleId] = useState('');
  const [cleanupMsg, setCleanupMsg] = useState('');
  const [liveStreams, setLiveStreams] = useState<Record<string, MediaStream>>({});
  const peersRef = useRef<Record<string, RTCPeerConnection>>({});

  const visibleSessions = useMemo(
    () => scopedSessions.filter((s) => !filterScheduleId || s.scheduleId === filterScheduleId),
    [filterScheduleId, scopedSessions]
  );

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

  // Connect WebRTC P2P viewer for active student offers without storing video on server
  useEffect(() => {
    const connectPeers = async () => {
      for (const sig of webrtcSignals) {
        if (
          !scopedSessionIds.has(sig.sessionId) ||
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
        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            proctorCandidates.push({
              candidate: ev.candidate.candidate,
              sdpMid: ev.candidate.sdpMid,
              sdpMLineIndex: ev.candidate.sdpMLineIndex,
            });
            void upsertWebRtcSignal({
              ...sig,
              answer: pc.localDescription
                ? { type: pc.localDescription.type, sdp: pc.localDescription.sdp }
                : sig.answer,
              proctorCandidates,
              updatedAt: Date.now(),
            });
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
            proctorCandidates,
            updatedAt: Date.now(),
          });
        } catch {
          // ignore WebRTC handshake failure
        }
      }
    };
    void connectPeers();
  }, [scopedSessionIds, upsertWebRtcSignal, webrtcSignals]);

  useEffect(() => {
    const peers = peersRef.current;
    return () => {
      Object.values(peers).forEach((pc) => pc.close());
    };
  }, []);

  const handleForceFinish = async (s: ExamSession) => {
    await patchSession(s.id, {
      status: 'Selesai',
      finishedAt: Date.now(),
    });
  };

  const handleAddTime = async (s: ExamSession, mins = 10) => {
    await patchSession(s.id, {
      extraMinutes: (s.extraMinutes || 0) + mins,
    });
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
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter jadwal ujian"
            value={filterScheduleId}
            onChange={(e) => setFilterScheduleId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">{isGuru ? 'Semua Jadwal Mapel Saya' : 'Semua Jadwal Ujian'}</option>
            {scopedSchedules.map((sch) => (
              <option key={sch.id} value={sch.id}>
                {sch.judul} ({sch.status})
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-600 tabular-nums">
            Total media tersimpan: <strong>{scopedSurveillance.length} file</strong> ({totalStorageKb} KB)
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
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
                  <th className="py-2.5 px-3">Pelanggaran Tab &amp; Log</th>
                  <th className="py-2.5 px-3">Status &amp; Koneksi</th>
                  <th className="py-2.5 px-3 text-right">Kontrol Pengawas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleSessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 align-top">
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
                      <StatusBadge
                        tone={s.tabViolations > 0 ? 'red' : 'green'}
                        label={`${s.tabViolations}x pindah tab`}
                      />
                      {(s.violationLogs?.length ?? 0) > 0 && (
                        <ul className="space-y-1 text-[11px] text-rose-800 bg-rose-50/70 border border-rose-100 rounded-md p-2 max-h-24 overflow-y-auto">
                          {s.violationLogs.slice(-3).map((v, idx) => (
                            <li key={`${v.timestamp}_${idx}`} className="flex items-start gap-1">
                              <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
                              <span>
                                <span className="font-mono">
                                  {new Date(v.timestamp).toLocaleTimeString('id-ID', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit',
                                  })}
                                </span>{' '}
                                — {v.reason}
                              </span>
                            </li>
                          ))}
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
                    <td className="py-3 px-3 text-right whitespace-nowrap space-x-1.5">
                      {s.status === 'Mengerjakan' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleAddTime(s, 10)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Clock className="h-3.5 w-3.5" /> +10 Menit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleForceFinish(s)}
                            className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            <StopCircle className="h-3.5 w-3.5" /> Paksa Selesai
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleResetLogin(s)}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Reset Login
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Camera Grid (WebRTC Live P2P + Compressed Snapshots) */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 no-print">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Video className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <span>Grid Kamera Wajah Siswa (WebRTC Live &amp; Snapshot Terkompresi)</span>
          </h2>
        </div>

        {visibleSessions.length === 0 && scopedSurveillance.length === 0 ? (
          <p className="text-sm text-slate-500">
            Kamera siswa akan muncul di sini saat jadwal dengan mode kamera aktif berlangsung.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {visibleSessions.map((s) => {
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
                  </div>
                  <div className="bg-white p-3">
                    <p className="text-xs font-bold text-slate-900 truncate">{s.namaSiswa}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {s.kelasNama} · {s.tabViolations} pelanggaran
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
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
                <td className="py-1.5 px-2">{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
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
