import React, { useMemo, useState } from 'react';
import { Check, Copy, Play, Plus, RefreshCw, Square, Trash2 } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  filterBanksForUser,
  filterSchedulesForUser,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from '../../utils/teacherScope';
import type { CameraMode, ExamSchedule, UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';

function randomToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

interface ExamSchedulesViewProps {
  currentUser: UserAccount;
}

export const ExamSchedulesView: React.FC<ExamSchedulesViewProps> = ({ currentUser }) => {
  const { subjects, classes, banks, schedules, upsertSchedule, deleteSchedule } = useCbtStore();

  const isGuru = currentUser.role === 'guru';
  const scopedSubjects = useMemo(
    () => getTeacherSubjects(currentUser, subjects),
    [currentUser, subjects]
  );
  const scopedBanks = useMemo(
    () => filterBanksForUser(banks, currentUser, subjects),
    [banks, currentUser, subjects]
  );
  const scopedSchedules = useMemo(
    () => filterSchedulesForUser(schedules, currentUser, subjects),
    [currentUser, schedules, subjects]
  );

  const [judul, setJudul] = useState('');
  const [mapelId, setMapelId] = useState('');
  const [bankId, setBankId] = useState('');
  const [deselectedKelasIds, setDeselectedKelasIds] = useState<string[]>([]);
  const [jumlahSoal, setJumlahSoal] = useState(20);
  const [durasiMenit, setDurasiMenit] = useState(60);
  const [acakSoal, setAcakSoal] = useState(true);
  const [acakOpsi, setAcakOpsi] = useState(true);
  const [batasTab, setBatasTab] = useState(3);
  const [modeKamera, setModeKamera] = useState<CameraMode>('snapshot');
  const [sesi, setSesi] = useState('Sesi 1 (07.30 - 09.30)');
  const [token, setToken] = useState(randomToken);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selectedKelasIds = useMemo(
    () => classes.map((c) => c.id).filter((id) => !deselectedKelasIds.includes(id)),
    [classes, deselectedKelasIds]
  );

  const activeSubject =
    scopedSubjects.find((s) => s.id === mapelId) ?? scopedSubjects[0] ?? null;

  const banksForSelectedSubject = useMemo(() => {
    if (!activeSubject) return scopedBanks;
    const matched = scopedBanks.filter((b) => b.mapelId === activeSubject.id);
    return matched.length > 0 ? matched : scopedBanks;
  }, [activeSubject, scopedBanks]);

  const activeBank =
    banksForSelectedSubject.find((b) => b.id === bankId) ??
    banksForSelectedSubject[0] ??
    null;

  const toggleClass = (id: string) => {
    setDeselectedKelasIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!judul.trim() || !activeSubject || !activeBank) return;

    const sch: ExamSchedule = {
      id: `jdw_${Date.now().toString(36)}`,
      judul: judul.trim(),
      mapelId: activeSubject.id,
      mapelNama: activeSubject.nama,
      kelasIds: selectedKelasIds.length > 0 ? selectedKelasIds : classes.map((c) => c.id),
      bankId: activeBank.id,
      bankJudul: activeBank.judul,
      jumlahSoal: Math.min(activeBank.questions.length || 1, Math.max(1, jumlahSoal)),
      durasiMenit: Math.max(5, durasiMenit),
      acakSoal,
      acakOpsi,
      batasPelanggaranTab: Math.max(3, batasTab),
      modeKamera,
      sesi: sesi.trim() || 'Sesi 1',
      token: token.trim().toUpperCase() || randomToken(),
      status: 'Draft',
      kkm: activeSubject.kkm,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await upsertSchedule(sch);
    setJudul('');
    setToken(randomToken());
  };

  const handleCopyToken = async (sch: ExamSchedule) => {
    try {
      await navigator.clipboard.writeText(sch.token);
      setCopiedId(sch.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const setStatus = (sch: ExamSchedule, status: ExamSchedule['status']) =>
    upsertSchedule({ ...sch, status, updatedAt: Date.now() });

  const resetToken = (sch: ExamSchedule) =>
    upsertSchedule({ ...sch, token: randomToken(), updatedAt: Date.now() });

  return (
    <div className="space-y-6">
      {isGuru && (
        <div
          data-testid="guru-scope-banner-jadwal"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm text-emerald-950"
        >
          Menampilkan jadwal &amp; bank soal khusus mata pelajaran ampuan Anda:{' '}
          <strong>{getTeacherSubjectLabel(currentUser, subjects)}</strong>
        </div>
      )}

      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h2 className="text-base font-bold text-slate-900">Buat Jadwal Ujian Baru</h2>
        <form onSubmit={handleCreate} className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Judul Ujian</label>
            <input
              type="text"
              required
              value={judul}
              onChange={(e) => setJudul(e.target.value)}
              placeholder="Contoh: Penilaian Akhir Tahun Fikih"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
            <select
              value={activeSubject?.id ?? ''}
              onChange={(e) => {
                const nextSubjId = e.target.value;
                setMapelId(nextSubjId);
                setBankId('');
                const nextBank =
                  scopedBanks.find((b) => b.mapelId === nextSubjId) ?? scopedBanks[0];
                if (nextBank && nextBank.questions.length > 0 && jumlahSoal > nextBank.questions.length) {
                  setJumlahSoal(nextBank.questions.length);
                }
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {scopedSubjects.length === 0 ? (
                <option value="">Belum ada mapel</option>
              ) : (
                scopedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nama} (KKM {s.kkm})
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bank Soal</label>
            <select
              value={activeBank?.id ?? ''}
              onChange={(e) => {
                const nextBankId = e.target.value;
                setBankId(nextBankId);
                const nextBank = banksForSelectedSubject.find((b) => b.id === nextBankId);
                if (nextBank && nextBank.questions.length > 0 && jumlahSoal > nextBank.questions.length) {
                  setJumlahSoal(nextBank.questions.length);
                }
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {banksForSelectedSubject.length === 0 ? (
                <option value="">Belum ada bank soal</option>
              ) : (
                banksForSelectedSubject.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.judul} ({b.questions.length} soal)
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah Soal</label>
            <input
              type="number"
              min={1}
              value={jumlahSoal}
              onChange={(e) => setJumlahSoal(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Durasi (Menit)</label>
            <input
              type="number"
              min={5}
              value={durasiMenit}
              onChange={(e) => setDurasiMenit(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Dispensasi Keluar (Auto-Submit jika &gt; batas)
            </label>
            <input
              type="number"
              min={3}
              value={batasTab}
              onChange={(e) => setBatasTab(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Mode Kamera Wajib</label>
            <select
              value={modeKamera}
              onChange={(e) => setModeKamera(e.target.value as CameraMode)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="snapshot">Snapshot Berkala Wajib (JPEG ≤30KB)</option>
              <option value="webrtc_live">Live Streaming WebRTC P2P Wajib (Tanpa Rekam)</option>
              <option value="record_360p">Rekam Klip Terkompresi 360p Wajib</option>
              <option value="off">Wajib Aktif Minimal (Snapshot Otomatis)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Sesi Ujian</label>
            <input
              type="text"
              value={sesi}
              onChange={(e) => setSesi(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Token Ujian</label>
            <input
              type="text"
              value={token}
              onChange={(e) => setToken(e.target.value.toUpperCase())}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
            />
          </div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pt-4">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={acakSoal} onChange={(e) => setAcakSoal(e.target.checked)} className="rounded" />
              Acak Nomor Soal
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={acakOpsi} onChange={(e) => setAcakOpsi(e.target.checked)} className="rounded" />
              Acak Urutan Opsi A–E
            </label>
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Target Kelas:</span>
              {classes.map((c) => {
                const picked = selectedKelasIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleClass(c.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                      picked
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                        : 'bg-white border-slate-300 text-slate-600'
                    }`}
                  >
                    {c.nama}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              disabled={!activeSubject || !activeBank}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300 disabled:cursor-not-allowed"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Simpan Jadwal</span>
            </button>
          </div>
        </form>
      </section>

      {/* Schedules List */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
        <h2 className="text-base font-bold text-slate-900 mb-4">
          Kontrol Jadwal &amp; Token Ujian ({scopedSchedules.length})
        </h2>
        {scopedSchedules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            Belum ada jadwal ujian untuk mata pelajaran ini.
          </div>
        ) : (
          <div className="space-y-3">
            {scopedSchedules.map((sch) => (
              <div
                key={sch.id}
                className="rounded-xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900">{sch.judul}</h3>
                    <StatusBadge
                      tone={
                        sch.status === 'Aktif'
                          ? 'green'
                          : sch.status === 'Dihentikan'
                            ? 'red'
                            : sch.status === 'Selesai'
                              ? 'blue'
                              : 'yellow'
                      }
                      label={sch.status}
                    />
                  </div>
                  <p className="text-xs text-slate-600">
                    {sch.mapelNama} · {sch.sesi} · {sch.jumlahSoal} Soal · {sch.durasiMenit} Menit ·
                    Dispensasi Keluar: {Math.max(3, sch.batasPelanggaranTab)}x · Kamera:{' '}
                    <strong>{sch.modeKamera}</strong>
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-xs text-slate-500">Token Ujian:</span>
                    <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 font-mono text-sm font-bold text-emerald-900 tracking-wider">
                      {sch.token}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyToken(sch)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {copiedId === sch.id ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedId === sch.id ? 'Disalin' : 'Salin Token'}</span>
                  </button>

                  {sch.status !== 'Aktif' ? (
                    <button
                      type="button"
                      onClick={() => void setStatus(sch, 'Aktif')}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white hover:bg-[#065f46]"
                    >
                      <Play className="h-3.5 w-3.5" /> Mulai / Aktifkan
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void setStatus(sch, 'Dihentikan')}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <Square className="h-3.5 w-3.5" /> Hentikan Ujian
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void resetToken(sch)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Reset Token
                  </button>

                  <button
                    type="button"
                    onClick={() => void deleteSchedule(sch.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Hapus
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
