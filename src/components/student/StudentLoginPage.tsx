import React, { useMemo, useState } from 'react';
import { ArrowLeft, RefreshCw, KeyRound, UserCheck, Radio } from 'lucide-react';
import { SchoolLogo } from '../common/SchoolLogo';
import { PwaInstallPanel } from '../common/PwaInstallPanel';
import { StatusBadge } from '../common/StatusBadge';
import { useCbtStore } from '../../services/cbtStore';
import { unlockExamAlarmAudio } from '../../services/alarmAudioService';
import { generateQuestionAndOptionOrders } from '../../utils/scoring';
import type { ExamSchedule, ExamSession } from '../../types';

interface StudentLoginPageProps {
  onBack: () => void;
  onStartExam: (session: ExamSession, schedule: ExamSchedule) => void;
}

export const StudentLoginPage: React.FC<StudentLoginPageProps> = ({
  onBack,
  onStartExam,
}) => {
  const { classes, schedules, banks, sessions, dbStatus, globalBroadcast, refreshFromServer, upsertSession } =
    useCbtStore();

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

  const selectedScheduleId = activeSchedules.some((s) => s.id === scheduleId)
    ? scheduleId
    : activeSchedules[0]?.id ?? '';

  const selectedKelasId = uniqueClasses.some((c) => c.id === kelasId)
    ? kelasId
    : uniqueClasses[0]?.id ?? '';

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

    const bank = banks.find((b) => b.id === schedule.bankId);
    if (!bank || bank.questions.length === 0) {
      setError('Bank soal untuk jadwal ini belum tersedia atau masih kosong.');
      return;
    }

    // Resume existing active session if student disconnected and re-entered
    const existing = sessions.find(
      (s) =>
        s.scheduleId === schedule.id &&
        s.noPeserta.toLowerCase() === noPeserta.trim().toLowerCase()
    );

    if (existing && existing.status === 'Selesai') {
      setError('No. Peserta ini sudah menyelesaikan ujian pada jadwal yang dipilih. Hubungi pengawas untuk reset login jika diperlukan.');
      return;
    }

    if (existing && existing.status === 'Dikeluarkan') {
      setError('Sesi Anda dikunci karena melewati batas pelanggaran. Hubungi pengawas untuk reset login.');
      return;
    }

    if (existing && existing.status === 'Mengerjakan') {
      const resumed: ExamSession = {
        ...existing,
        namaSiswa: namaSiswa.trim(),
        kelasId: matchedScheduledClass.id,
        kelasNama: matchedScheduledClass.nama,
        lastHeartbeat: Date.now(),
        connectionState: dbStatus.mode === 'firebase' ? 'online' : 'offline',
      };
      await upsertSession(resumed);
      onStartExam(resumed, schedule);
      return;
    }

    const { questionOrder, optionOrders } = generateQuestionAndOptionOrders(
      bank.questions,
      schedule.jumlahSoal,
      schedule.acakSoal,
      schedule.acakOpsi,
      `${schedule.id}:${noPeserta.trim().toUpperCase()}`
    );

    const newSession: ExamSession = {
      id: `ses_${schedule.id}_${noPeserta.trim().replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now().toString(36)}`,
      scheduleId: schedule.id,
      scheduleJudul: schedule.judul,
      mapelNama: schedule.mapelNama,
      namaSiswa: namaSiswa.trim(),
      noPeserta: noPeserta.trim(),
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
      skorOtomatis: 0,
      skorManual: {},
      nilaiAkhir: 0,
      perluKoreksiEsai: false,
      lastHeartbeat: Date.now(),
      cameraActive: schedule.modeKamera !== 'off',
      connectionState: dbStatus.mode === 'firebase' ? 'online' : 'offline',
    };

    await upsertSession(newSession);
    onStartExam(newSession, schedule);
  };

  return (
    <div className="min-h-screen bg-[#f3f4f6] flex flex-col">
      <header className="bg-[#064e3b] text-white shadow-sm">
        <div className="mx-auto max-w-4xl px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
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
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                Masuk Ujian
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Lengkapi data peserta dan masukkan token sesi ujian aktif.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors min-h-[40px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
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
                className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
              >
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="student-name" className="block text-sm font-semibold text-slate-700 mb-1.5">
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
                <label htmlFor="student-no" className="block text-sm font-semibold text-slate-700 mb-1.5">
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
                <label htmlFor="student-class" className="block text-sm font-semibold text-slate-700 mb-1.5">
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
                <label htmlFor="student-schedule" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Mata Pelajaran / Sesi Aktif
                </label>
                <select
                  id="student-schedule"
                  value={selectedScheduleId}
                  onChange={(e) => setScheduleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#047857] focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {activeSchedules.length === 0 ? (
                    <option value="">Tidak ada jadwal ujian aktif</option>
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
              <label htmlFor="student-token" className="block text-sm font-semibold text-slate-700 mb-1.5">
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

            <button
              type="submit"
              disabled={activeSchedules.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#065f46] disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors min-h-[48px]"
            >
              <UserCheck className="h-4 w-4" aria-hidden="true" />
              <span>Lanjutkan</span>
            </button>
          </form>
        </section>

        <PwaInstallPanel />
      </main>
    </div>
  );
};
