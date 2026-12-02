import React, { useMemo, useState } from 'react';
import { BookPlus, Library, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  filterBanksForUser,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from '../../utils/teacherScope';
import type { OptionLetter, QuestionBank, QuestionItem, QuestionType, UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';
import { SmartAiImporterModal } from './SmartAiImporterModal';

interface QuestionBanksViewProps {
  currentUser: UserAccount;
}

export const QuestionBanksView: React.FC<QuestionBanksViewProps> = ({ currentUser }) => {
  const { banks, subjects, upsertBank, deleteBank } = useCbtStore();
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [importerOpen, setImporterOpen] = useState(false);

  const isGuru = currentUser.role === 'guru';
  const teacherSubjects = useMemo(
    () => getTeacherSubjects(currentUser, subjects),
    [currentUser, subjects]
  );

  // New Bank form
  const [showNewBank, setShowNewBank] = useState(false);
  const [bankJudul, setBankJudul] = useState('');
  const [bankMapelId, setBankMapelId] = useState('');
  const [bankTingkat, setBankTingkat] = useState<QuestionBank['tingkat']>('XII');

  // Quick Manual Add Question form
  const [showAddQ, setShowAddQ] = useState(false);
  const [qTipe, setQTipe] = useState<QuestionType>('PG');
  const [qText, setQText] = useState('');
  const [opsiA, setOpsiA] = useState('');
  const [opsiB, setOpsiB] = useState('');
  const [opsiC, setOpsiC] = useState('');
  const [opsiD, setOpsiD] = useState('');
  const [opsiE, setOpsiE] = useState('');
  const [kunciPG, setKunciPG] = useState<OptionLetter>('A');
  const [kunciBS, setKunciBS] = useState<'BENAR' | 'SALAH'>('BENAR');
  const [kunciIsian, setKunciIsian] = useState('');
  const [bobot, setBobot] = useState(1);

  const visibleBanks = useMemo(
    () => filterBanksForUser(banks, currentUser, subjects),
    [banks, currentUser, subjects]
  );

  const resolvedBankMapelId = teacherSubjects.some((s) => s.id === bankMapelId)
    ? bankMapelId
    : teacherSubjects[0]?.id ?? '';

  const activeBank =
    visibleBanks.find((b) => b.id === selectedBankId) ?? visibleBanks[0] ?? null;

  const handleCreateBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bankJudul.trim()) return;
    const subj =
      teacherSubjects.find((s) => s.id === resolvedBankMapelId) ?? teacherSubjects[0];
    if (!subj) return;
    const created: QuestionBank = {
      id: `bank_${Date.now().toString(36)}`,
      judul: bankJudul.trim(),
      mapelId: subj.id,
      mapelNama: subj.nama,
      tingkat: bankTingkat,
      guruId: currentUser.id,
      guruNama: currentUser.nama,
      questions: [],
      updatedAt: Date.now(),
    };
    await upsertBank(created);
    setSelectedBankId(created.id);
    setBankJudul('');
    setShowNewBank(false);
  };

  const handleSaveImportedQuestions = async (imported: QuestionItem[]) => {
    if (!activeBank) return;
    await upsertBank({
      ...activeBank,
      questions: [...activeBank.questions, ...imported],
      updatedAt: Date.now(),
    });
  };

  const handleAddManualQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || !qText.trim()) return;

    const q: QuestionItem = {
      id: `q_${Date.now().toString(36)}`,
      tipe: qTipe,
      pertanyaan: qText.trim(),
      bobot: Math.max(1, Number(bobot) || 1),
    };
    if (qTipe === 'PG') {
      q.opsi = {
        A: opsiA.trim(),
        B: opsiB.trim(),
        ...(opsiC.trim() ? { C: opsiC.trim() } : {}),
        ...(opsiD.trim() ? { D: opsiD.trim() } : {}),
        ...(opsiE.trim() ? { E: opsiE.trim() } : {}),
      };
      q.kunciPG = kunciPG;
    } else if (qTipe === 'BENAR_SALAH') {
      q.kunciBenarSalah = kunciBS;
    } else if (qTipe === 'ISIAN') {
      q.kunciIsian = kunciIsian.split('|').map((s) => s.trim()).filter(Boolean);
    } else if (qTipe === 'URAIAN') {
      q.rubrikUraian = kunciIsian.trim() || undefined;
    }

    await upsertBank({
      ...activeBank,
      questions: [...activeBank.questions, q],
      updatedAt: Date.now(),
    });
    setQText('');
    setOpsiA('');
    setOpsiB('');
    setOpsiC('');
    setOpsiD('');
    setOpsiE('');
    setKunciIsian('');
    setShowAddQ(false);
  };

  const handleDeleteQuestion = async (qId: string) => {
    if (!activeBank) return;
    await upsertBank({
      ...activeBank,
      questions: activeBank.questions.filter((q) => q.id !== qId),
      updatedAt: Date.now(),
    });
  };

  return (
    <div className="space-y-5">
      {isGuru && (
        <div
          data-testid="guru-scope-banner-bank"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm text-emerald-950 flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            Portal Bank Soal khusus mapel ampuan Anda:{' '}
            <strong>{getTeacherSubjectLabel(currentUser, subjects)}</strong>
          </span>
          {teacherSubjects.length === 0 && (
            <StatusBadge tone="yellow" label="Belum ada mapel ditugaskan oleh Admin" />
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Bank List */}
        <section className="lg:col-span-4 rounded-xl bg-white border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Library className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>Daftar Bank Soal ({visibleBanks.length})</span>
            </h2>
            <button
              type="button"
              disabled={teacherSubjects.length === 0}
              onClick={() => setShowNewBank((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#047857] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300 disabled:cursor-not-allowed"
            >
              <Plus className="h-3.5 w-3.5" /> Buat Bank
            </button>
          </div>

          {showNewBank && (
            <form onSubmit={handleCreateBank} className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 space-y-2.5">
              <input
                type="text"
                required
                value={bankJudul}
                onChange={(e) => setBankJudul(e.target.value)}
                placeholder="Judul Bank Soal (misal: PAS Fikih XII)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Mata Pelajaran Bank Soal"
                  value={resolvedBankMapelId}
                  onChange={(e) => setBankMapelId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  {teacherSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nama}
                    </option>
                  ))}
                </select>
                <select
                  value={bankTingkat}
                  onChange={(e) => setBankTingkat(e.target.value as QuestionBank['tingkat'])}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="X">Kelas X</option>
                  <option value="XI">Kelas XI</option>
                  <option value="XII">Kelas XII</option>
                  <option value="Semua">Semua</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-[#047857] py-1.5 text-xs font-semibold text-white"
              >
                Simpan Bank Soal
              </button>
            </form>
          )}

          <div className="space-y-2">
            {visibleBanks.map((b) => {
              const selected = activeBank?.id === b.id;
              return (
                <div
                  key={b.id}
                  className={`rounded-xl border p-3 transition-colors ${
                    selected
                      ? 'border-[#047857] bg-emerald-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedBankId(b.id)}
                    className="w-full text-left"
                  >
                    <p className="text-sm font-bold text-slate-900">{b.judul}</p>
                    <p className="mt-1 text-xs text-slate-600">
                      {b.mapelNama} · Kelas {b.tingkat} ·{' '}
                      <strong className="text-emerald-800 tabular-nums">{b.questions.length} Soal</strong>
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">Oleh: {b.guruNama}</p>
                  </button>
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void deleteBank(b.id)}
                      className="text-xs font-semibold text-rose-700 hover:underline"
                    >
                      Hapus Bank
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Active Bank Detail & Importer */}
        <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200 shadow-sm p-5">
          {activeBank ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">{activeBank.judul}</h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {activeBank.mapelNama} · {activeBank.questions.length} Butir Soal Tersimpan
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setImporterOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#065f46]"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>Smart AI Upload Soal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddQ((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <BookPlus className="h-4 w-4" aria-hidden="true" />
                    <span>+ Soal Manual</span>
                  </button>
                </div>
              </div>

              {showAddQ && (
                <form
                  onSubmit={handleAddManualQuestion}
                  className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Tipe Soal</label>
                      <select
                        value={qTipe}
                        onChange={(e) => setQTipe(e.target.value as QuestionType)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="PG">Pilihan Ganda (PG)</option>
                        <option value="BENAR_SALAH">Benar / Salah</option>
                        <option value="ISIAN">Isian Singkat</option>
                        <option value="URAIAN">Uraian / Esai</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Bobot Skor</label>
                      <input
                        type="number"
                        min={1}
                        value={bobot}
                        onChange={(e) => setBobot(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <textarea
                    required
                    rows={3}
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                    placeholder="Tulis teks pertanyaan..."
                    className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm"
                  />
                  {qTipe === 'PG' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input value={opsiA} onChange={(e) => setOpsiA(e.target.value)} required placeholder="Opsi A" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
                      <input value={opsiB} onChange={(e) => setOpsiB(e.target.value)} required placeholder="Opsi B" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
                      <input value={opsiC} onChange={(e) => setOpsiC(e.target.value)} placeholder="Opsi C" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
                      <input value={opsiD} onChange={(e) => setOpsiD(e.target.value)} placeholder="Opsi D" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
                      <input value={opsiE} onChange={(e) => setOpsiE(e.target.value)} placeholder="Opsi E (opsional)" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm" />
                      <select value={kunciPG} onChange={(e) => setKunciPG(e.target.value as OptionLetter)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold">
                        {(['A', 'B', 'C', 'D', 'E'] as OptionLetter[]).map((l) => (
                          <option key={l} value={l}>Kunci: {l}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  {qTipe === 'BENAR_SALAH' && (
                    <select value={kunciBS} onChange={(e) => setKunciBS(e.target.value as 'BENAR' | 'SALAH')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                      <option value="BENAR">Kunci: BENAR</option>
                      <option value="SALAH">Kunci: SALAH</option>
                    </select>
                  )}
                  {(qTipe === 'ISIAN' || qTipe === 'URAIAN') && (
                    <input
                      value={kunciIsian}
                      onChange={(e) => setKunciIsian(e.target.value)}
                      placeholder={qTipe === 'ISIAN' ? 'Kunci isian (pisahkan | jika ada sinonim)' : 'Rubrik / kunci uraian'}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  )}
                  <button
                    type="submit"
                    className="rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white"
                  >
                    Tambahkan Butir Soal
                  </button>
                </form>
              )}

              <div className="mt-4 space-y-3">
                {activeBank.questions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                    Bank soal ini masih kosong. Klik <strong>Smart AI Upload Soal</strong> untuk mengimpor soal dari Word (.docx), CSV, atau Copy-Paste.
                  </div>
                ) : (
                  activeBank.questions.map((q, idx) => (
                    <div
                      key={q.id}
                      className="rounded-xl border border-slate-200 p-4 hover:bg-slate-50/50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 px-2 items-center rounded bg-emerald-800 text-white text-xs font-bold tabular-nums">
                            {idx + 1}
                          </span>
                          <StatusBadge tone="blue" showIcon={false} label={q.tipe} />
                          <span className="text-xs text-slate-500 tabular-nums">Bobot: {q.bobot}</span>
                        </div>
                        <button
                          type="button"
                          aria-label={`Hapus soal nomor ${idx + 1}`}
                          onClick={() => void handleDeleteQuestion(q.id)}
                          className="text-rose-600 hover:text-rose-800 p-1"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {q.gambarUrl && (
                        <img
                          src={q.gambarUrl}
                          alt={`Ilustrasi soal ${idx + 1}`}
                          className="mt-2 max-h-40 rounded border border-slate-200"
                        />
                      )}
                      <p className="mt-2 text-sm font-medium text-slate-900 whitespace-pre-line">
                        {q.pertanyaan}
                      </p>

                      {q.opsi && (
                        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                          {(['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                            .filter((l) => Boolean(q.opsi?.[l]))
                            .map((l) => {
                              const isKey =
                                q.kunciPG === l || q.kunciKompleks?.includes(l);
                              return (
                                <div
                                  key={l}
                                  className={`rounded px-2.5 py-1 border ${
                                    isKey
                                      ? 'bg-emerald-50 border-emerald-300 font-semibold text-emerald-900'
                                      : 'bg-white border-slate-200 text-slate-700'
                                  }`}
                                >
                                  {l}. {q.opsi?.[l]}
                                </div>
                              );
                            })}
                        </div>
                      )}
                      {q.kunciBenarSalah && (
                        <p className="mt-2 text-xs text-emerald-800 font-semibold">
                          Kunci: {q.kunciBenarSalah}
                        </p>
                      )}
                      {q.pasangan && (
                        <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                          {q.pasangan.map((p) => (
                            <span key={p.id} className="rounded bg-slate-100 px-2 py-0.5">
                              {p.kiri} → {p.kanan}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">Pilih atau buat bank soal di sebelah kiri.</p>
          )}
        </section>
      </div>

      {importerOpen && activeBank && (
        <SmartAiImporterModal
          bankTitle={activeBank.judul}
          onClose={() => setImporterOpen(false)}
          onSaveQuestions={handleSaveImportedQuestions}
        />
      )}
    </div>
  );
};
