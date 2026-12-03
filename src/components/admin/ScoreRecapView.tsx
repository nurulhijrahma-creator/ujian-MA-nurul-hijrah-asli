import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileSpreadsheet,
  Printer,
  Send,
  X,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  downloadTextFile,
  exportToExcelFile,
  toCsvString,
} from '../../utils/csvAndExport';
import { calculateSessionScore } from '../../utils/scoring';
import {
  filterSchedulesForUser,
  filterSessionsForUser,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from '../../utils/teacherScope';
import type { ExamSession, UserAccount } from '../../types';
import { RichContent } from '../common/RichContent';
import { StatusBadge } from '../common/StatusBadge';

interface ScoreRecapViewProps {
  currentUser: UserAccount;
}

export const ScoreRecapView: React.FC<ScoreRecapViewProps> = ({ currentUser }) => {
  const {
    sessions,
    schedules,
    subjects,
    classes,
    banks,
    patchSession,
    syncResultsToGoogleSheets,
  } = useCbtStore();

  const isGuru = currentUser.role === 'guru';
  const scopedSubjects = useMemo(
    () => getTeacherSubjects(currentUser, subjects),
    [currentUser, subjects]
  );
  const scopedSchedules = useMemo(
    () => filterSchedulesForUser(schedules, currentUser, subjects),
    [currentUser, schedules, subjects]
  );
  const scopedSessions = useMemo(
    () => filterSessionsForUser(sessions, schedules, currentUser, subjects),
    [currentUser, schedules, sessions, subjects]
  );

  const [filterMapel, setFilterMapel] = useState('');
  const [filterKelas, setFilterKelas] = useState('');
  const [filterJadwal, setFilterJadwal] = useState('');
  const [gradingSession, setGradingSession] = useState<ExamSession | null>(null);
  const [manualScores, setManualScores] = useState<Record<string, number>>({});
  const [syncMessage, setSyncMessage] = useState('');

  const finishedSessions = useMemo(() => {
    return scopedSessions.filter((s) => {
      if (s.status !== 'Selesai' && s.status !== 'Dikeluarkan') return false;
      if (filterMapel && s.mapelNama !== filterMapel) return false;
      if (filterKelas && s.kelasNama !== filterKelas) return false;
      if (filterJadwal && s.scheduleId !== filterJadwal) return false;
      return true;
    });
  }, [filterJadwal, filterKelas, filterMapel, scopedSessions]);

  const getKkmForSession = (s: ExamSession) => {
    const sch = schedules.find((x) => x.id === s.scheduleId);
    return sch?.kkm ?? 75;
  };

  const openEssayModal = (s: ExamSession) => {
    setGradingSession(s);
    setManualScores({ ...(s.skorManual ?? {}) });
  };

  const handleSaveEssayGrades = async () => {
    if (!gradingSession) return;
    const sch = schedules.find((x) => x.id === gradingSession.scheduleId);
    const bank = sch ? banks.find((b) => b.id === sch.bankId) : undefined;
    if (!bank) return;

    const scores = calculateSessionScore(
      bank.questions,
      gradingSession.questionOrder,
      gradingSession.answers,
      manualScores
    );

    await patchSession(gradingSession.id, {
      skorManual: manualScores,
      skorOtomatis: scores.skorOtomatis,
      nilaiAkhir: scores.nilaiAkhir,
      perluKoreksiEsai: scores.perluKoreksiEsai,
    });
    setGradingSession(null);
  };

  const handleExportCsv = () => {
    const csv = toCsvString(
      ['No Peserta', 'Nama Siswa', 'Kelas', 'Mata Pelajaran', 'Ujian', 'Nilai Akhir', 'KKM', 'Status', 'Pelanggaran Tab'],
      finishedSessions.map((s) => {
        const kkm = getKkmForSession(s);
        return [
          s.noPeserta,
          s.namaSiswa,
          s.kelasNama,
          s.mapelNama,
          s.scheduleJudul,
          s.nilaiAkhir,
          kkm,
          s.nilaiAkhir >= kkm ? 'Tuntas' : 'Remedial',
          s.tabViolations,
        ];
      })
    );
    downloadTextFile('rekap-nilai-cbt-nurul-hijrah.csv', csv);
  };

  const handleExportExcel = () => {
    exportToExcelFile(
      'rekap-nilai-cbt-nurul-hijrah.xlsx',
      'Rekap Nilai',
      finishedSessions.map((s) => {
        const kkm = getKkmForSession(s);
        return {
          'No Peserta': s.noPeserta,
          'Nama Siswa': s.namaSiswa,
          Kelas: s.kelasNama,
          'Mata Pelajaran': s.mapelNama,
          'Judul Ujian': s.scheduleJudul,
          'Nilai Akhir': s.nilaiAkhir,
          KKM: kkm,
          Status: s.nilaiAkhir >= kkm ? 'Tuntas' : 'Remedial',
          'Pelanggaran Tab': s.tabViolations,
        };
      })
    );
  };

  const handleSyncSheets = async () => {
    const res = await syncResultsToGoogleSheets(finishedSessions);
    setSyncMessage(res.message);
  };

  const gradingBank = gradingSession
    ? banks.find((b) => b.id === schedules.find((sc) => sc.id === gradingSession.scheduleId)?.bankId)
    : null;
  const essayQuestions = gradingBank
    ? gradingBank.questions.filter(
        (q) =>
          gradingSession?.questionOrder.includes(q.id) &&
          (q.tipe === 'URAIAN' || q.tipe === 'ISIAN')
      )
    : [];

  return (
    <div className="space-y-5">
      {isGuru && (
        <div
          data-testid="guru-scope-banner-rekap"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm text-emerald-950"
        >
          Rekap nilai terfilter khusus mata pelajaran ampuan Anda:{' '}
          <strong>{getTeacherSubjectLabel(currentUser, subjects)}</strong>
        </div>
      )}

      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex flex-wrap gap-2.5">
            <select
              aria-label="Filter Mata Pelajaran"
              value={filterMapel}
              onChange={(e) => setFilterMapel(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">{isGuru ? 'Semua Mapel Ampuan' : 'Semua Mapel'}</option>
              {Array.from(new Set(scopedSubjects.map((m) => m.nama))).map((nama) => (
                <option key={nama} value={nama}>
                  {nama}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Kelas"
              value={filterKelas}
              onChange={(e) => setFilterKelas(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">Semua Kelas</option>
              {Array.from(new Set(classes.map((c) => c.nama))).map((nama) => (
                <option key={nama} value={nama}>
                  {nama}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter Jadwal"
              value={filterJadwal}
              onChange={(e) => setFilterJadwal(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs sm:text-sm"
            >
              <option value="">Semua Jadwal</option>
              {scopedSchedules.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.judul}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" /> Export Excel
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak PDF
            </button>
            <button
              type="button"
              onClick={() => void handleSyncSheets()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white hover:bg-[#065f46]"
            >
              <Send className="h-3.5 w-3.5" /> Kirim ke Google Sheets
            </button>
          </div>
        </div>

        {syncMessage && (
          <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-medium text-sky-900">
            {syncMessage}
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2.5 px-3">No. Peserta</th>
                <th className="py-2.5 px-3">Nama Siswa</th>
                <th className="py-2.5 px-3">Kelas</th>
                <th className="py-2.5 px-3">Mapel / Ujian</th>
                <th className="py-2.5 px-3">Nilai</th>
                <th className="py-2.5 px-3">Status (KKM)</th>
                <th className="py-2.5 px-3 text-right no-print">Koreksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {finishedSessions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Belum ada hasil ujian yang selesai dikumpulkan.
                  </td>
                </tr>
              ) : (
                finishedSessions.map((s) => {
                  const kkm = getKkmForSession(s);
                  const tuntas = s.nilaiAkhir >= kkm;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-3 px-3 font-mono text-xs text-slate-700">{s.noPeserta}</td>
                      <td className="py-3 px-3 font-semibold text-slate-900">{s.namaSiswa}</td>
                      <td className="py-3 px-3 text-slate-700">{s.kelasNama}</td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-900">{s.mapelNama}</div>
                        <div className="text-xs text-slate-500">{s.scheduleJudul}</div>
                      </td>
                      <td className="py-3 px-3 font-mono font-extrabold text-base tabular-nums text-slate-900">
                        {s.nilaiAkhir}
                      </td>
                      <td className="py-3 px-3 space-y-1">
                        {s.perluKoreksiEsai ? (
                          <StatusBadge tone="blue" label="Perlu Koreksi Esai" />
                        ) : (
                          <StatusBadge
                            tone={tuntas ? 'green' : 'red'}
                            label={tuntas ? `Tuntas (≥${kkm})` : `Remedial (<${kkm})`}
                          />
                        )}
                        {s.status === 'Dikeluarkan' && (
                          <div>
                            <StatusBadge
                              tone="red"
                              label={`Auto-Submit (${s.tabViolations}x Pelanggaran)`}
                            />
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right no-print">
                        <button
                          type="button"
                          onClick={() => openEssayModal(s)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <CheckSquare className="h-3.5 w-3.5 text-emerald-700" /> Koreksi Esai
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {gradingSession && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-2xl max-h-[85vh] rounded-xl bg-white shadow-xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Koreksi Manual Esai / Isian — {gradingSession.namaSiswa}
                </h3>
                <p className="text-xs text-slate-500">{gradingSession.scheduleJudul}</p>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setGradingSession(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {essayQuestions.length === 0 ? (
                <p className="text-sm text-slate-600">
                  Tidak ada soal uraian/isian pada ujian ini. Semua soal sudah dinilai otomatis.
                </p>
              ) : (
                essayQuestions.map((q, idx) => {
                  const ans = gradingSession.answers[q.id];
                  const studentText = ans?.uraian || ans?.isian || '(Tidak dijawab)';
                  return (
                    <div key={q.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
                      <p className="text-xs font-bold text-emerald-800">
                        Soal #{idx + 1} ({q.tipe}) · Bobot Maks: {q.bobot}
                      </p>
                      <RichContent
                        html={q.pertanyaanHtml}
                        plainText={q.pertanyaan}
                        gambarUrl={q.gambarUrl}
                        imageAlt={`Ilustrasi soal ${idx + 1}`}
                        className="text-sm font-medium text-slate-900"
                        imageClassName="max-h-40 rounded border border-slate-200 bg-white p-1"
                      />
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-sm text-slate-800">
                        <span className="text-xs font-semibold text-slate-500 block mb-1">
                          Jawaban Siswa:
                        </span>
                        {studentText}
                      </div>
                      {q.rubrikUraian && (
                        <p className="text-xs text-slate-500">Rubrik: {q.rubrikUraian}</p>
                      )}
                      <div className="flex items-center gap-3 pt-1">
                        <label className="text-xs font-semibold text-slate-700">
                          Berikan Skor (0 – {q.bobot}):
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={q.bobot}
                          step={0.5}
                          value={manualScores[q.id] ?? 0}
                          onChange={(e) =>
                            setManualScores((prev) => ({
                              ...prev,
                              [q.id]: Math.min(q.bobot, Math.max(0, Number(e.target.value))),
                            }))
                          }
                          className="w-24 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-slate-200 px-5 py-3.5 flex justify-end gap-2.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setGradingSession(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Tutup
              </button>
              {essayQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleSaveEssayGrades()}
                  className="rounded-lg bg-[#047857] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065f46]"
                >
                  Simpan Nilai &amp; Hitung Ulang
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
