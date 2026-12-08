import React, { useMemo, useState } from 'react';
import { useCbtStore } from '../../services/cbtStore';
import { analyzeExamItems, resolveSessionScore } from '../../utils/scoring';
import {
  filterSchedulesForUser,
  filterSessionsForUser,
  getTeacherSubjectLabel,
} from '../../utils/teacherScope';
import { deduplicateSessions } from '../../utils/sessionLifecycle';
import type { UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';

interface ScoreAnalysisViewProps {
  currentUser: UserAccount;
}

export const ScoreAnalysisView: React.FC<ScoreAnalysisViewProps> = ({ currentUser }) => {
  const { schedules, banks, sessions, subjects } = useCbtStore();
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

  const [selectedScheduleId, setSelectedScheduleId] = useState('');

  const activeSchedule =
    scopedSchedules.find((s) => s.id === selectedScheduleId) ?? scopedSchedules[0] ?? null;
  const bank = activeSchedule ? banks.find((b) => b.id === activeSchedule.bankId) : null;

  const relatedSessions = useMemo(() => {
    if (!activeSchedule) return [];
    return scopedSessions.filter(
      (s) =>
        s.scheduleId === activeSchedule.id &&
        (s.status === 'Selesai' || s.status === 'Dikeluarkan')
    );
  }, [activeSchedule, scopedSessions]);

  const summary = useMemo(() => {
    if (relatedSessions.length === 0) {
      return { avg: 0, max: 0, min: 0, passRate: 0, count: 0 };
    }
    const scores = relatedSessions.map((s) => resolveSessionScore(s, bank).nilaiAkhir);
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    const max = Math.max(...scores);
    const min = Math.min(...scores);
    const kkm = activeSchedule?.kkm ?? 75;
    const passed = scores.filter((sc) => sc >= kkm).length;
    return {
      avg,
      max,
      min,
      passRate: Math.round((passed / scores.length) * 100),
      count: scores.length,
    };
  }, [activeSchedule?.kkm, bank, relatedSessions]);

  const itemRows = useMemo(() => {
    if (!bank) return [];
    return analyzeExamItems(bank.questions, relatedSessions);
  }, [bank, relatedSessions]);

  return (
    <div className="space-y-6">
      {isGuru && (
        <div
          data-testid="guru-scope-banner-analisis"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm text-emerald-950"
        >
          Analisis nilai &amp; butir soal khusus mata pelajaran ampuan Anda:{' '}
          <strong>{getTeacherSubjectLabel(currentUser, subjects)}</strong>
        </div>
      )}

      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Analisis Statistik &amp; Butir Soal</h2>
          <p className="text-xs text-slate-500">
            Menghitung tingkat kesukaran tiap butir soal (Mudah, Sedang, Sukar) berdasarkan jawaban peserta.
          </p>
        </div>
        <select
          aria-label="Pilih jadwal ujian untuk dianalisis"
          value={activeSchedule?.id ?? ''}
          onChange={(e) => setSelectedScheduleId(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        >
          {scopedSchedules.length === 0 ? (
            <option value="">Belum ada jadwal ujian mapel Anda</option>
          ) : (
            scopedSchedules.map((sch) => (
              <option key={sch.id} value={sch.id}>
                {sch.judul} ({sch.mapelNama})
              </option>
            ))
          )}
        </select>
      </section>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Rata-Rata Nilai</p>
          <p className="mt-2 text-2xl font-extrabold text-slate-900 tabular-nums">{summary.avg}</p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Nilai Tertinggi</p>
          <p className="mt-2 text-2xl font-extrabold text-emerald-700 tabular-nums">{summary.max}</p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Nilai Terendah</p>
          <p className="mt-2 text-2xl font-extrabold text-rose-700 tabular-nums">{summary.min}</p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500">Ketuntasan KKM ({summary.count} Siswa)</p>
          <p className="mt-2 text-2xl font-extrabold text-slate-900 tabular-nums">{summary.passRate}%</p>
        </div>
      </section>

      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h3 className="text-base font-bold text-slate-900 mb-4">Analisis Tingkat Kesukaran Butir Soal</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2.5 px-3">No</th>
                <th className="py-2.5 px-3">Pertanyaan</th>
                <th className="py-2.5 px-3">Tipe</th>
                <th className="py-2.5 px-3">Menjawab Benar</th>
                <th className="py-2.5 px-3">Indeks (P)</th>
                <th className="py-2.5 px-3">Kategori</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {itemRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Belum ada butir soal atau jadwal ujian yang dapat dianalisis.
                  </td>
                </tr>
              ) : (
                itemRows.map((row) => (
                  <tr key={row.questionId} className="hover:bg-slate-50">
                    <td className="py-3 px-3 font-mono font-bold tabular-nums">{row.nomor}</td>
                    <td className="py-3 px-3 max-w-md truncate text-slate-800">{row.pertanyaan}</td>
                    <td className="py-3 px-3 text-xs font-semibold text-slate-600">{row.tipe}</td>
                    <td className="py-3 px-3 tabular-nums text-slate-800">
                      {row.correctCount} / {row.attempts}
                    </td>
                    <td className="py-3 px-3 font-mono font-semibold tabular-nums">
                      {row.difficultyIndex.toFixed(2)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge
                        tone={
                          row.kategori === 'Mudah'
                            ? 'green'
                            : row.kategori === 'Sedang'
                              ? 'yellow'
                              : 'red'
                        }
                        label={row.kategori}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
