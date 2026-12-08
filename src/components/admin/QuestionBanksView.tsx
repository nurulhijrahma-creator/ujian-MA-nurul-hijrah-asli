import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookPlus,
  ImagePlus,
  Library,
  Pencil,
  Plus,
  Radio,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import {
  compressImageFileToDataUrl,
  estimateJsonBytes,
  extractPlainTextFromHtml,
  sanitizeQuestionItem,
} from '../../utils/richContent';
import {
  filterBanksForUser,
  getTeacherSubjectLabel,
  getTeacherSubjects,
} from '../../utils/teacherScope';
import { paginateItems } from '../../utils/syncOptimization';
import type {
  MatchingPair,
  OptionLetter,
  QuestionBank,
  QuestionItem,
  QuestionType,
  UserAccount,
} from '../../types';
import { PaginationBar } from '../common/PaginationBar';
import { RichContent } from '../common/RichContent';
import { StatusBadge } from '../common/StatusBadge';
import { RichQuestionEditor } from './RichQuestionEditor';
import { SmartAiImporterModal } from './SmartAiImporterModal';
import { AiQuestionGeneratorModal } from './AiQuestionGeneratorModal';

interface QuestionBanksViewProps {
  currentUser: UserAccount;
}

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  PG: 'Pilihan Ganda Biasa',
  PG_KOMPLEKS: 'Pilihan Ganda Kompleks',
  URAIAN: 'Esai',
  BENAR_SALAH: 'Benar dan Salah',
  ISIAN: 'Isian Singkat',
  MENJODOHKAN: 'Menjodohkan',
};

const PRIMARY_TYPE_OPTIONS: Array<{ value: QuestionType; label: string; hint: string }> = [
  { value: 'PG', label: 'Pilihan Ganda Biasa', hint: '1 jawaban benar (A–E)' },
  { value: 'PG_KOMPLEKS', label: 'Pilihan Ganda Kompleks', hint: 'Lebih dari 1 jawaban benar' },
  { value: 'URAIAN', label: 'Esai', hint: 'Jawaban panjang + rubrik' },
  { value: 'BENAR_SALAH', label: 'Benar dan Salah', hint: 'Pernyataan Benar / Salah' },
  { value: 'ISIAN', label: 'Isian Singkat', hint: 'Jawaban kata/angka singkat' },
  { value: 'MENJODOHKAN', label: 'Menjodohkan', hint: 'Pasangan kiri & kanan' },
];

export const QuestionBanksView: React.FC<QuestionBanksViewProps> = ({ currentUser }) => {
  const { banks, subjects, globalBroadcast, upsertBank, deleteBank } = useCbtStore();
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionPage, setQuestionPage] = useState(1);
  const [importerOpen, setImporterOpen] = useState(false);
  const [aiGeneratorOpen, setAiGeneratorOpen] = useState(false);
  const [aiPrefill, setAiPrefill] = useState<{
    prompt?: string;
    referenceMaterial?: string;
  } | null>(null);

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

  // Rich Manual Create / Edit Question form
  const [showQuestionForm, setShowQuestionForm] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [qTipe, setQTipe] = useState<QuestionType>('PG');
  const [qText, setQText] = useState('');
  const [qHtml, setQHtml] = useState('');
  const [qGambarUrl, setQGambarUrl] = useState<string | undefined>(undefined);
  const [opsiMap, setOpsiMap] = useState<Record<OptionLetter, string>>({
    A: '',
    B: '',
    C: '',
    D: '',
    E: '',
  });
  const [opsiImages, setOpsiImages] = useState<Partial<Record<OptionLetter, string>>>({});
  const [kunciPG, setKunciPG] = useState<OptionLetter>('A');
  const [kunciKompleks, setKunciKompleks] = useState<OptionLetter[]>(['A', 'B']);
  const [kunciBS, setKunciBS] = useState<'BENAR' | 'SALAH'>('BENAR');
  const [kunciIsian, setKunciIsian] = useState('');
  const [rubrikUraian, setRubrikUraian] = useState('');
  const [pasangan, setPasangan] = useState<MatchingPair[]>([
    { id: 'p1', kiri: '', kanan: '' },
    { id: 'p2', kiri: '', kanan: '' },
  ]);
  const [pembahasan, setPembahasan] = useState('');
  const [bobot, setBobot] = useState(1);
  const [formError, setFormError] = useState('');
  const [savingQuestion, setSavingQuestion] = useState(false);

  const formContainerRef = useRef<HTMLFormElement | null>(null);
  const optionFileInputsRef = useRef<Partial<Record<OptionLetter, HTMLInputElement | null>>>({});

  const visibleBanks = useMemo(
    () => filterBanksForUser(banks, currentUser, subjects),
    [banks, currentUser, subjects]
  );

  const resolvedBankMapelId = teacherSubjects.some((s) => s.id === bankMapelId)
    ? bankMapelId
    : teacherSubjects[0]?.id ?? '';

  const activeBank =
    visibleBanks.find((b) => b.id === selectedBankId) ?? visibleBanks[0] ?? null;

  useEffect(() => {
    setQuestionSearch('');
    setQuestionPage(1);
  }, [activeBank?.id]);

  useEffect(() => {
    setQuestionPage(1);
  }, [questionSearch]);

  const indexedFilteredQuestions = useMemo(() => {
    if (!activeBank) return [];
    const q = questionSearch.trim().toLowerCase();
    return activeBank.questions
      .map((item, idx) => ({ item, originalIndex: idx }))
      .filter(({ item }) => {
        if (!q) return true;
        return (
          item.pertanyaan.toLowerCase().includes(q) ||
          item.tipe.toLowerCase().includes(q) ||
          (item.pembahasan ?? '').toLowerCase().includes(q)
        );
      });
  }, [activeBank, questionSearch]);

  const paginatedQuestions = useMemo(
    () => paginateItems(indexedFilteredQuestions, questionPage, 20),
    [indexedFilteredQuestions, questionPage]
  );

  const activeBankSizeKb = useMemo(() => {
    if (!activeBank) return 0;
    return Math.max(1, Math.round(estimateJsonBytes(activeBank) / 1024));
  }, [activeBank]);

  const resetQuestionForm = () => {
    setEditingQuestionId(null);
    setQTipe('PG');
    setQText('');
    setQHtml('');
    setQGambarUrl(undefined);
    setOpsiMap({ A: '', B: '', C: '', D: '', E: '' });
    setOpsiImages({});
    setKunciPG('A');
    setKunciKompleks(['A', 'B']);
    setKunciBS('BENAR');
    setKunciIsian('');
    setRubrikUraian('');
    setPasangan([
      { id: `p_${Date.now().toString(36)}_1`, kiri: '', kanan: '' },
      { id: `p_${Date.now().toString(36)}_2`, kiri: '', kanan: '' },
    ]);
    setPembahasan('');
    setBobot(1);
    setFormError('');
  };

  const openNewQuestionForm = () => {
    resetQuestionForm();
    setShowQuestionForm(true);
  };

  const openEditQuestionForm = (q: QuestionItem) => {
    setEditingQuestionId(q.id);
    setQTipe(q.tipe);
    setQText(q.pertanyaan);
    setQHtml(q.pertanyaanHtml ?? '');
    setQGambarUrl(q.gambarUrl);
    setOpsiMap({
      A: q.opsi?.A ?? '',
      B: q.opsi?.B ?? '',
      C: q.opsi?.C ?? '',
      D: q.opsi?.D ?? '',
      E: q.opsi?.E ?? '',
    });
    setOpsiImages(q.opsiImages ?? {});
    setKunciPG(q.kunciPG ?? 'A');
    setKunciKompleks(q.kunciKompleks && q.kunciKompleks.length > 0 ? q.kunciKompleks : ['A']);
    setKunciBS(q.kunciBenarSalah ?? 'BENAR');
    setKunciIsian((q.kunciIsian ?? []).join(' | '));
    setRubrikUraian(q.rubrikUraian ?? '');
    setPasangan(
      q.pasangan && q.pasangan.length > 0
        ? q.pasangan
        : [
            { id: `p_${Date.now().toString(36)}_1`, kiri: '', kanan: '' },
            { id: `p_${Date.now().toString(36)}_2`, kiri: '', kanan: '' },
          ]
    );
    setPembahasan(q.pembahasan ?? '');
    setBobot(q.bobot || 1);
    setFormError('');
    setShowQuestionForm(true);
    setTimeout(() => {
      formContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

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
    const sanitized = imported.map((q) => sanitizeQuestionItem(q));
    const updatedBank: QuestionBank = {
      ...activeBank,
      questions: [...activeBank.questions, ...sanitized],
      updatedAt: Date.now(),
    };
    if (estimateJsonBytes(updatedBank) > 950_000) {
      throw new Error(
        'Total ukuran soal beserta gambar melebihi batas 950 KB per bank soal Firestore. Kurangi jumlah soal bergambar sekaligus atau buat bank soal baru.'
      );
    }
    await upsertBank(updatedBank);
  };

  const handleOptionImageUpload = async (letter: OptionLetter, file: Blob) => {
    setFormError('');
    try {
      const { dataUrl } = await compressImageFileToDataUrl(file, 420, 0.72);
      setOpsiImages((prev) => ({ ...prev, [letter]: dataUrl }));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal mengunggah gambar opsi.');
    }
  };

  const handleOptionPaste = (
    letter: OptionLetter,
    e: React.ClipboardEvent<HTMLInputElement>
  ) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      const imgFile = Array.from(files).find(
        (f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name)
      );
      if (imgFile) {
        e.preventDefault();
        void handleOptionImageUpload(letter, imgFile);
        return;
      }
    }
    const items = e.clipboardData?.items;
    if (items) {
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void handleOptionImageUpload(letter, blob);
            return;
          }
        }
      }
    }
  };

  const toggleComplexKey = (letter: OptionLetter) => {
    setKunciKompleks((prev) =>
      prev.includes(letter) ? prev.filter((x) => x !== letter) : [...prev, letter]
    );
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || savingQuestion) return;
    setFormError('');

    const derivedPlain =
      qText.trim() || (qHtml ? extractPlainTextFromHtml(qHtml) : '');
    if (!derivedPlain && !qGambarUrl && !qHtml.includes('<img') && !qHtml.includes('<table')) {
      setFormError('Isi pertanyaan, tabel, atau gambar soal wajib diisi.');
      return;
    }

    const baseDraft: QuestionItem = {
      id: editingQuestionId ?? `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tipe: qTipe,
      pertanyaan: derivedPlain || '[Soal Tabel / Gambar]',
      ...(qHtml.trim() ? { pertanyaanHtml: qHtml } : {}),
      ...(qGambarUrl ? { gambarUrl: qGambarUrl } : {}),
      bobot: Math.max(1, Number(bobot) || 1),
      ...(pembahasan.trim() ? { pembahasan: pembahasan.trim() } : {}),
    };

    if (qTipe === 'PG' || qTipe === 'PG_KOMPLEKS') {
      const builtOpsi: Partial<Record<OptionLetter, string>> = {};
      const builtOpsiImages: Partial<Record<OptionLetter, string>> = {};
      OPTION_LETTERS.forEach((l) => {
        const text = opsiMap[l].trim();
        const img = opsiImages[l];
        if (text) builtOpsi[l] = text;
        else if (img) builtOpsi[l] = `Gambar ${l}`;
        if (img) builtOpsiImages[l] = img;
      });

      const activeLetters = OPTION_LETTERS.filter((l) => Boolean(builtOpsi[l] || builtOpsiImages[l]));
      if (activeLetters.length < 2) {
        setFormError('Isi minimal 2 opsi jawaban (teks atau gambar).');
        return;
      }

      baseDraft.opsi = builtOpsi;
      if (Object.keys(builtOpsiImages).length > 0) {
        baseDraft.opsiImages = builtOpsiImages;
      }

      if (qTipe === 'PG') {
        if (!activeLetters.includes(kunciPG)) {
          setFormError(`Kunci jawaban ${kunciPG} belum memiliki isi opsi.`);
          return;
        }
        baseDraft.kunciPG = kunciPG;
      } else {
        const validKeys = kunciKompleks.filter((l) => activeLetters.includes(l));
        if (validKeys.length === 0) {
          setFormError('Pilih minimal 1 kunci jawaban benar untuk Pilihan Ganda Kompleks.');
          return;
        }
        baseDraft.kunciKompleks = validKeys;
      }
    } else if (qTipe === 'BENAR_SALAH') {
      baseDraft.kunciBenarSalah = kunciBS;
    } else if (qTipe === 'ISIAN') {
      const keys = kunciIsian
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      if (keys.length === 0) {
        setFormError('Isi minimal 1 kunci jawaban singkat.');
        return;
      }
      baseDraft.kunciIsian = keys;
    } else if (qTipe === 'URAIAN') {
      if (rubrikUraian.trim()) {
        baseDraft.rubrikUraian = rubrikUraian.trim();
      }
    } else if (qTipe === 'MENJODOHKAN') {
      const validPairs = pasangan.filter((p) => p.kiri.trim() && p.kanan.trim());
      if (validPairs.length < 2) {
        setFormError('Tambahkan minimal 2 pasangan menjodohkan yang terisi.');
        return;
      }
      baseDraft.pasangan = validPairs.map((p) => ({
        id: p.id,
        kiri: p.kiri.trim(),
        kanan: p.kanan.trim(),
      }));
    }

    const sanitized = sanitizeQuestionItem(baseDraft);
    const nextQuestions = editingQuestionId
      ? activeBank.questions.map((item) => (item.id === editingQuestionId ? sanitized : item))
      : [...activeBank.questions, sanitized];

    const updatedBank: QuestionBank = {
      ...activeBank,
      questions: nextQuestions,
      updatedAt: Date.now(),
    };

    if (estimateJsonBytes(updatedBank) > 950_000) {
      setFormError(
        'Ukuran total bank soal mendekati batas 1 MB Firestore. Perkecil jumlah/ukuran gambar atau pisahkan ke bank soal baru.'
      );
      return;
    }

    setSavingQuestion(true);
    try {
      const wasAddingNew = !editingQuestionId;
      await upsertBank(updatedBank);
      if (wasAddingNew) {
        setQuestionSearch('');
        setQuestionPage(Math.max(1, Math.ceil(updatedBank.questions.length / 20)));
      }
      resetQuestionForm();
      setShowQuestionForm(false);
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleDeleteQuestion = async (qId: string) => {
    if (!activeBank) return;
    if (editingQuestionId === qId) {
      resetQuestionForm();
      setShowQuestionForm(false);
    }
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
        <section className="lg:col-span-4 lg:sticky lg:top-20 rounded-xl bg-white border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Library className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>Daftar Bank Soal ({visibleBanks.length})</span>
            </h2>
            <button
              type="button"
              data-testid="toggle-new-bank-btn"
              disabled={teacherSubjects.length === 0}
              onClick={() => setShowNewBank((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#047857] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300 disabled:cursor-not-allowed"
            >
              <Plus className="h-3.5 w-3.5" /> Buat Bank
            </button>
          </div>

          {showNewBank && (
            <form
              onSubmit={handleCreateBank}
              className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 space-y-2.5"
            >
              <input
                type="text"
                required
                aria-label="Judul Bank Soal"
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
                  aria-label="Tingkat Kelas Bank Soal"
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
                className="w-full rounded-lg bg-[#047857] py-1.5 text-xs font-semibold text-white hover:bg-[#065f46]"
              >
                Simpan Bank Soal
              </button>
            </form>
          )}

          <div className="space-y-2 lg:max-h-[70vh] lg:overflow-y-auto pr-1">
            {visibleBanks.map((b) => {
              const selected = activeBank?.id === b.id;
              return (
                <div
                  key={b.id}
                  data-testid={`bank-card-${b.id}`}
                  className={`rounded-xl border p-3 transition-colors ${
                    selected
                      ? 'border-[#047857] bg-emerald-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBankId(b.id);
                      setShowQuestionForm(false);
                      resetQuestionForm();
                    }}
                    className="w-full text-left"
                  >
                    <p className="text-sm font-bold text-slate-900">{b.judul}</p>
                    <p className="mt-1 text-xs text-slate-600">
                      {b.mapelNama} · Kelas {b.tingkat} ·{' '}
                      <strong className="text-emerald-800 tabular-nums">
                        {b.questions.length} Soal
                      </strong>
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

        {/* Active Bank Detail, Rich Question Builder & List */}
        <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200 shadow-sm p-5">
          {activeBank ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">{activeBank.judul}</h2>
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      <Radio className="h-3 w-3 animate-pulse" aria-hidden="true" />
                      Sinkron Real-Time
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                    {activeBank.mapelNama} · {activeBank.questions.length} Butir Soal · Ukuran{' '}
                    {activeBankSizeKb} KB / 950 KB
                    {globalBroadcast?.eventType === 'bank_update'
                      ? ` · Update terakhir: ${new Date(activeBank.updatedAt).toLocaleTimeString('id-ID')}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="open-ai-generator-btn"
                    onClick={() => {
                      setAiPrefill(null);
                      setAiGeneratorOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#064e3b] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#047857] shadow-sm"
                  >
                    <Wand2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                    <span>AI Buat Soal Otomatis</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-smart-importer-btn"
                    onClick={() => setImporterOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#065f46]"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>Smart AI Upload Soal</span>
                  </button>
                  <button
                    type="button"
                    data-testid="open-manual-question-btn"
                    onClick={() => {
                      if (showQuestionForm && !editingQuestionId) {
                        setShowQuestionForm(false);
                      } else {
                        openNewQuestionForm();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <BookPlus className="h-4 w-4" aria-hidden="true" />
                    <span>+ Buat Soal</span>
                  </button>
                </div>
              </div>

              {showQuestionForm && (
                <form
                  ref={formContainerRef}
                  data-testid="question-builder-form"
                  onSubmit={handleSaveQuestion}
                  className="mt-4 rounded-xl border border-emerald-200 bg-slate-50/90 p-4 sm:p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900">
                      {editingQuestionId ? 'Edit Butir Soal' : 'Buat Butir Soal Baru'}
                    </h3>
                    <button
                      type="button"
                      aria-label="Tutup form soal"
                      onClick={() => {
                        resetQuestionForm();
                        setShowQuestionForm(false);
                      }}
                      className="rounded-lg p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {formError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
                    >
                      {formError}
                    </div>
                  )}

                  {/* Question Type Grid + Bobot */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-700">
                        Pilih Jenis / Tipe Soal
                      </label>
                      <div className="flex items-center gap-2">
                        <label
                          htmlFor="question-weight-input"
                          className="text-xs font-semibold text-slate-700"
                        >
                          Bobot Skor:
                        </label>
                        <input
                          id="question-weight-input"
                          type="number"
                          min={1}
                          max={100}
                          value={bobot}
                          onChange={(e) => setBobot(Number(e.target.value))}
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm font-mono tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {PRIMARY_TYPE_OPTIONS.map((opt) => {
                        const active = qTipe === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`type-btn-${opt.value}`}
                            onClick={() => setQTipe(opt.value)}
                            className={`text-left rounded-lg border px-3 py-2 transition-colors ${
                              active
                                ? 'border-[#047857] bg-emerald-50 ring-1 ring-[#047857]'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <p
                              className={`text-xs font-bold ${
                                active ? 'text-emerald-950' : 'text-slate-800'
                              }`}
                            >
                              {opt.label}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">{opt.hint}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Rich Question Content Editor (Gambar, Tabel, Format, Simbol) */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Isi Pertanyaan (Dapat Menyertakan Gambar, Tabel, Pangkat/Rumus &amp; Teks Arab)
                    </label>
                    <RichQuestionEditor
                      htmlValue={qHtml}
                      plainValue={qText}
                      gambarUrl={qGambarUrl}
                      onChange={({ html, plainText }) => {
                        setQHtml(html);
                        setQText(plainText);
                      }}
                      onGambarUrlChange={setQGambarUrl}
                    />
                  </div>

                  {/* PG & PG Kompleks Options */}
                  {(qTipe === 'PG' || qTipe === 'PG_KOMPLEKS') && (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Opsi Jawaban A–E (Teks dan/atau Gambar)
                        </span>
                        {qTipe === 'PG' ? (
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor="pg-key-select"
                              className="text-xs font-semibold text-emerald-900"
                            >
                              Kunci Jawaban Benar:
                            </label>
                            <select
                              id="pg-key-select"
                              value={kunciPG}
                              onChange={(e) => setKunciPG(e.target.value as OptionLetter)}
                              className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-950"
                            >
                              {OPTION_LETTERS.map((l) => (
                                <option key={l} value={l}>
                                  Opsi {l}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-emerald-900 mr-1">
                              Kunci Benar (pilih &ge; 1):
                            </span>
                            {OPTION_LETTERS.map((l) => {
                              const checked = kunciKompleks.includes(l);
                              return (
                                <button
                                  key={l}
                                  type="button"
                                  data-testid={`pgk-key-${l}`}
                                  onClick={() => toggleComplexKey(l)}
                                  className={`h-7 min-w-[28px] rounded border px-2 text-xs font-bold transition-colors ${
                                    checked
                                      ? 'bg-[#047857] border-[#047857] text-white'
                                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  {checked ? `✓ ${l}` : l}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        {OPTION_LETTERS.map((letter) => {
                          const isKey =
                            qTipe === 'PG' ? kunciPG === letter : kunciKompleks.includes(letter);
                          const optImg = opsiImages[letter];
                          return (
                            <div
                              key={letter}
                              className={`rounded-lg border p-2.5 flex flex-col gap-2 ${
                                isKey
                                  ? 'border-emerald-300 bg-emerald-50/40'
                                  : 'border-slate-200 bg-slate-50/40'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className={`h-7 w-7 rounded-md text-xs font-bold flex items-center justify-center shrink-0 ${
                                    isKey
                                      ? 'bg-[#047857] text-white'
                                      : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {letter}
                                </span>
                                <input
                                  type="text"
                                  aria-label={`Opsi ${letter}`}
                                  value={opsiMap[letter]}
                                  onChange={(e) =>
                                    setOpsiMap((prev) => ({ ...prev, [letter]: e.target.value }))
                                  }
                                  onPaste={(e) => handleOptionPaste(letter, e)}
                                  placeholder={`Tulis pilihan ${letter} atau tempel (paste) gambar${
                                    letter === 'E' ? ' (opsional)' : ''
                                  }`}
                                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                                />
                                <input
                                  ref={(el) => {
                                    optionFileInputsRef.current[letter] = el;
                                  }}
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) void handleOptionImageUpload(letter, file);
                                    e.target.value = '';
                                  }}
                                />
                                <button
                                  type="button"
                                  title={`Tambah gambar untuk opsi ${letter}`}
                                  aria-label={`Gambar opsi ${letter}`}
                                  onClick={() => optionFileInputsRef.current[letter]?.click()}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                                >
                                  <ImagePlus className="h-3.5 w-3.5 text-emerald-700" />
                                  <span className="hidden sm:inline">Gambar</span>
                                </button>
                              </div>
                              {optImg && (
                                <div className="flex items-center gap-2 pl-9">
                                  <img
                                    src={optImg}
                                    alt={`Gambar opsi ${letter}`}
                                    className="h-14 rounded border border-slate-200 bg-white object-contain p-0.5"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpsiImages((prev) => {
                                        const copy = { ...prev };
                                        delete copy[letter];
                                        return copy;
                                      })
                                    }
                                    className="text-xs font-semibold text-rose-700 hover:underline"
                                  >
                                    Hapus gambar opsi
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Benar dan Salah */}
                  {qTipe === 'BENAR_SALAH' && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                      <span className="block text-xs font-bold text-slate-800">
                        Pilih Kunci Pernyataan (Benar dan Salah):
                      </span>
                      <div className="grid grid-cols-2 gap-3">
                        {(['BENAR', 'SALAH'] as const).map((val) => {
                          const picked = kunciBS === val;
                          return (
                            <button
                              key={val}
                              type="button"
                              data-testid={`bs-key-${val}`}
                              onClick={() => setKunciBS(val)}
                              className={`rounded-lg border py-2.5 text-xs sm:text-sm font-bold transition-colors ${
                                picked
                                  ? 'bg-[#047857] border-[#047857] text-white'
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {val === 'BENAR' ? 'BENAR' : 'SALAH'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Esai / Uraian */}
                  {qTipe === 'URAIAN' && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                      <label
                        htmlFor="essay-rubric-input"
                        className="block text-xs font-bold text-slate-800"
                      >
                        Pedoman / Rubrik Penilaian Esai (Opsional)
                      </label>
                      <textarea
                        id="essay-rubric-input"
                        rows={2}
                        value={rubrikUraian}
                        onChange={(e) => setRubrikUraian(e.target.value)}
                        placeholder="Tuliskan poin kunci atau rubrik penilaian jawaban siswa..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  )}

                  {/* Isian Singkat */}
                  {qTipe === 'ISIAN' && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                      <label
                        htmlFor="short-answer-key"
                        className="block text-xs font-bold text-slate-800"
                      >
                        Kunci Jawaban Singkat (Pisahkan dengan | jika ada lebih dari 1 variasi benar)
                      </label>
                      <input
                        id="short-answer-key"
                        value={kunciIsian}
                        onChange={(e) => setKunciIsian(e.target.value)}
                        placeholder="Contoh: Nusantara|IKN"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  )}

                  {/* Menjodohkan */}
                  {qTipe === 'MENJODOHKAN' && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">
                          Pasangan Menjodohkan (Kiri → Kanan)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPasangan((prev) => [
                              ...prev,
                              { id: `p_${Date.now().toString(36)}`, kiri: '', kanan: '' },
                            ])
                          }
                          className="text-xs font-semibold text-[#047857] hover:underline"
                        >
                          + Tambah Pasangan
                        </button>
                      </div>
                      {pasangan.map((pair, idx) => (
                        <div key={pair.id} className="grid grid-cols-11 gap-2 items-center">
                          <input
                            value={pair.kiri}
                            onChange={(e) =>
                              setPasangan((prev) =>
                                prev.map((p, i) =>
                                  i === idx ? { ...p, kiri: e.target.value } : p
                                )
                              )
                            }
                            placeholder={`Pernyataan ${idx + 1}`}
                            className="col-span-5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <span className="col-span-1 text-center text-xs text-slate-400">→</span>
                          <input
                            value={pair.kanan}
                            onChange={(e) =>
                              setPasangan((prev) =>
                                prev.map((p, i) =>
                                  i === idx ? { ...p, kanan: e.target.value } : p
                                )
                              )
                            }
                            placeholder={`Pasangan ${idx + 1}`}
                            className="col-span-4 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            aria-label={`Hapus pasangan ${idx + 1}`}
                            onClick={() =>
                              setPasangan((prev) =>
                                prev.length > 2 ? prev.filter((_, i) => i !== idx) : prev
                              )
                            }
                            className="col-span-1 text-rose-600 hover:text-rose-800 flex justify-center"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Optional Explanation */}
                  <div>
                    <label
                      htmlFor="question-explanation"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Pembahasan Soal (Opsional)
                    </label>
                    <input
                      id="question-explanation"
                      type="text"
                      value={pembahasan}
                      onChange={(e) => setPembahasan(e.target.value)}
                      placeholder="Penjelasan singkat jawaban benar..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        resetQuestionForm();
                        setShowQuestionForm(false);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      data-testid="save-question-btn"
                      disabled={savingQuestion}
                      className="rounded-lg bg-[#047857] px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300"
                    >
                      {savingQuestion
                        ? 'Menyimpan...'
                        : editingQuestionId
                          ? 'Simpan Perubahan Soal'
                          : 'Simpan Butir Soal'}
                    </button>
                  </div>
                </form>
              )}

              {/* Saved Questions List */}
              {activeBank.questions.length > 8 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      data-testid="bank-question-search-input"
                      aria-label="Cari butir soal"
                      value={questionSearch}
                      onChange={(e) => setQuestionSearch(e.target.value)}
                      placeholder="Cari isi soal atau tipe..."
                      className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-xs sm:text-sm focus:border-[#047857] focus:outline-none"
                    />
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {indexedFilteredQuestions.length} butir ditampilkan
                  </span>
                </div>
              )}

              <div className="mt-4 space-y-3" data-testid="bank-questions-list">
                {activeBank.questions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 space-y-3">
                    <p>
                      Bank soal ini masih kosong. Klik <strong>AI Buat Soal Otomatis</strong> untuk
                      menghasilkan soal apa saja secara instan, <strong>Smart AI Upload Soal</strong>{' '}
                      untuk mengimpor dokumen Word/PDF/CSV, atau <strong>+ Buat Soal</strong>.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setAiPrefill(null);
                        setAiGeneratorOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#064e3b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857]"
                    >
                      <Wand2 className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                      <span>Mulai Buat Soal dengan AI</span>
                    </button>
                  </div>
                ) : paginatedQuestions.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                    Tidak ada butir soal yang cocok dengan pencarian &ldquo;{questionSearch}&rdquo;.
                  </div>
                ) : (
                  paginatedQuestions.items.map(({ item: q, originalIndex: idx }) => (
                    <div
                      key={q.id}
                      data-testid={`bank-question-card-${idx + 1}`}
                      className="rounded-xl border border-slate-200 p-4 hover:bg-slate-50/50"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex h-6 px-2 items-center rounded bg-emerald-800 text-white text-xs font-bold tabular-nums">
                            {idx + 1}
                          </span>
                          <StatusBadge
                            tone="blue"
                            showIcon={false}
                            label={QUESTION_TYPE_LABELS[q.tipe] ?? q.tipe}
                          />
                          <span className="text-xs text-slate-500 tabular-nums">
                            Bobot: {q.bobot}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Edit soal nomor ${idx + 1}`}
                            onClick={() => openEditQuestionForm(q)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Pencil className="h-3.5 w-3.5 text-emerald-700" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Hapus soal nomor ${idx + 1}`}
                            onClick={() => void handleDeleteQuestion(q.id)}
                            className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 hover:text-rose-800"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2.5">
                        <RichContent
                          html={q.pertanyaanHtml}
                          plainText={q.pertanyaan}
                          gambarUrl={q.gambarUrl}
                          imageAlt={`Ilustrasi soal ${idx + 1}`}
                          className="text-sm font-medium text-slate-900 leading-relaxed"
                          imageClassName="max-h-48 rounded-lg border border-slate-200 bg-white p-1"
                        />
                      </div>

                      {(q.opsi || q.opsiImages) && (
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          {OPTION_LETTERS.filter((l) =>
                            Boolean(q.opsi?.[l] || q.opsiImages?.[l])
                          ).map((l) => {
                            const isKey =
                              q.kunciPG === l || q.kunciKompleks?.includes(l);
                            return (
                              <div
                                key={l}
                                className={`rounded-lg px-2.5 py-2 border space-y-1.5 ${
                                  isKey
                                    ? 'bg-emerald-50 border-emerald-300 font-semibold text-emerald-950'
                                    : 'bg-white border-slate-200 text-slate-700'
                                }`}
                              >
                                <div className="flex items-start gap-1.5">
                                  <span className="font-bold">{l}.</span>
                                  <span>{q.opsi?.[l]}</span>
                                </div>
                                {q.opsiImages?.[l] && (
                                  <img
                                    src={q.opsiImages[l]}
                                    alt={`Gambar opsi ${l}`}
                                    className="max-h-24 rounded border border-slate-200 bg-white p-0.5 object-contain"
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {q.kunciBenarSalah && (
                        <p className="mt-2.5 text-xs text-emerald-800 font-semibold">
                          Kunci Jawaban: {q.kunciBenarSalah}
                        </p>
                      )}

                      {q.kunciIsian && q.kunciIsian.length > 0 && (
                        <p className="mt-2.5 text-xs text-emerald-800 font-semibold">
                          Kunci Isian: {q.kunciIsian.join(' / ')}
                        </p>
                      )}

                      {q.rubrikUraian && (
                        <p className="mt-2.5 text-xs text-slate-600">
                          <strong>Rubrik Esai:</strong> {q.rubrikUraian}
                        </p>
                      )}

                      {q.pasangan && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                          {q.pasangan.map((p) => (
                            <span key={p.id} className="rounded bg-slate-100 px-2 py-0.5">
                              {p.kiri} → {p.kanan}
                            </span>
                          ))}
                        </div>
                      )}

                      {q.pembahasan && (
                        <p className="mt-2 text-[11px] text-slate-500">
                          <strong>Pembahasan:</strong> {q.pembahasan}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
              <PaginationBar
                page={paginatedQuestions.page}
                totalPages={paginatedQuestions.totalPages}
                totalItems={paginatedQuestions.totalItems}
                startIndex={paginatedQuestions.startIndex}
                endIndex={paginatedQuestions.endIndex}
                itemLabel="butir soal"
                onPageChange={setQuestionPage}
                testIdPrefix="bank-questions-pagination"
              />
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
          onOpenAiGenerator={(prefill) => {
            setImporterOpen(false);
            setAiPrefill(prefill ?? null);
            setAiGeneratorOpen(true);
          }}
        />
      )}

      {aiGeneratorOpen && activeBank && (
        <AiQuestionGeneratorModal
          key={`${activeBank.id}_${aiPrefill?.referenceMaterial ? 'prefill' : 'blank'}`}
          bankTitle={activeBank.judul}
          subjectName={activeBank.mapelNama}
          gradeLevel={activeBank.tingkat}
          initialPrompt={aiPrefill?.prompt}
          initialReference={aiPrefill?.referenceMaterial}
          onClose={() => {
            setAiGeneratorOpen(false);
            setAiPrefill(null);
          }}
          onSaveQuestions={handleSaveImportedQuestions}
          onSwitchToImporter={() => {
            setAiGeneratorOpen(false);
            setAiPrefill(null);
            setImporterOpen(true);
          }}
        />
      )}
    </div>
  );
};
