import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  OptionLetter,
  ParsedQuestionDraft,
  QuestionBank,
  QuestionItem,
} from '../../types';
import {
  AiGeneratorError,
  buildGenerationBatches,
  generateQuestionsInBatches,
  resolveAdaptiveBatchSize,
  validateAiGeneratorConfig,
  type AiBatchProgress,
  type AiDifficultyLevel,
  type AiLanguageChoice,
  type AiQuestionMode,
} from '../../utils/aiQuestionGenerator';
import { RichContent } from '../common/RichContent';
import { StatusBadge } from '../common/StatusBadge';

interface AiQuestionGeneratorModalProps {
  bankTitle: string;
  subjectName: string;
  gradeLevel: QuestionBank['tingkat'];
  initialPrompt?: string;
  initialReference?: string;
  onClose: () => void;
  onSaveQuestions: (questions: QuestionItem[]) => Promise<void>;
  onSwitchToImporter?: () => void;
}

const QUESTION_MODE_OPTIONS: Array<{ value: AiQuestionMode; label: string }> = [
  { value: 'CAMPURAN', label: 'Campuran Semua Tipe Soal' },
  { value: 'PG', label: 'Pilihan Ganda Biasa (A–E)' },
  { value: 'PG_KOMPLEKS', label: 'Pilihan Ganda Kompleks' },
  { value: 'BENAR_SALAH', label: 'Benar dan Salah' },
  { value: 'ISIAN', label: 'Isian Singkat' },
  { value: 'URAIAN', label: 'Esai / Uraian' },
  { value: 'MENJODOHKAN', label: 'Menjodohkan' },
];

const QUICK_COUNT_PRESETS = [5, 10, 20, 40, 50];

const PROMPT_PRESETS: Array<{ label: string; text: string }> = [
  {
    label: 'HOTS + Pembahasan',
    text: 'Buatkan soal penalaran tingkat tinggi (HOTS) berbasis studi kasus nyata lengkap dengan pembahasan yang jelas.',
  },
  {
    label: 'Soal + Tabel Data',
    text: 'Buatkan soal analisis yang menyertakan tabel data atau perbandingan dalam format tabel HTML yang rapi.',
  },
  {
    label: 'Evaluasi Lengkap',
    text: 'Buatkan paket soal evaluasi komprehensif dari pemahaman konsep dasar hingga penerapan analisis.',
  },
  {
    label: 'Istilah Arab / Syar’i',
    text: 'Sertakan istilah keislaman / kutipan yang akurat beserta terjemahan dan analisis hukumnya.',
  },
];

export const AiQuestionGeneratorModal: React.FC<AiQuestionGeneratorModalProps> = ({
  bankTitle,
  subjectName,
  gradeLevel,
  initialPrompt = '',
  initialReference = '',
  onClose,
  onSaveQuestions,
  onSwitchToImporter,
}) => {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [customSubject, setCustomSubject] = useState(subjectName);
  const [customGrade, setCustomGrade] = useState<QuestionBank['tingkat']>(gradeLevel);
  const [totalCount, setTotalCount] = useState<number>(10);
  const [questionTypeMode, setQuestionTypeMode] = useState<AiQuestionMode>('PG');
  const [difficulty, setDifficulty] = useState<AiDifficultyLevel>('Campuran');
  const [language, setLanguage] = useState<AiLanguageChoice>('Sesuai Prompt');
  const [defaultWeight, setDefaultWeight] = useState<number>(1);
  const [includeTable, setIncludeTable] = useState(false);
  const [includeExplanation, setIncludeExplanation] = useState(true);
  const [showReference, setShowReference] = useState(Boolean(initialReference.trim()));
  const [referenceMaterial, setReferenceMaterial] = useState(initialReference);

  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<AiBatchProgress | null>(null);
  const [drafts, setDrafts] = useState<ParsedQuestionDraft[]>([]);
  const [lastTargetTotal, setLastTargetTotal] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [isQuotaExhausted, setIsQuotaExhausted] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [editingTempId, setEditingTempId] = useState<string | null>(null);
  const [editingStemText, setEditingStemText] = useState('');

  const abortControllerRef = useRef<AbortController | null>(null);

  const plannedBatches = useMemo(
    () =>
      buildGenerationBatches(
        Math.max(1, totalCount || 1),
        resolveAdaptiveBatchSize({ questionTypeMode, includeTable })
      ),
    [totalCount, questionTypeMode, includeTable]
  );

  const runGeneration = async (appendMode: boolean, overrideCount?: number) => {
    const requestedCount = overrideCount ?? Math.max(1, Math.floor(Number(totalCount) || 0));
    const validationErr = validateAiGeneratorConfig({
      prompt,
      totalCount: requestedCount,
      defaultWeight,
    });
    if (validationErr) {
      setErrorMsg(validationErr);
      return;
    }

    setErrorMsg('');
    setIsQuotaExhausted(false);
    setStatusNote('');
    setGenerating(true);
    setProgress(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const baseDrafts = appendMode ? drafts : [];
    const targetOverallTotal = appendMode
      ? Math.max(lastTargetTotal, baseDrafts.length + requestedCount)
      : requestedCount;
    setLastTargetTotal(targetOverallTotal);
    if (!appendMode) {
      setDrafts([]);
    }

    try {
      const result = await generateQuestionsInBatches(
        {
          prompt,
          subjectName: customSubject.trim() || subjectName,
          gradeLevel: customGrade,
          totalCount: requestedCount,
          questionTypeMode,
          difficulty,
          language,
          includeTable,
          includeExplanation,
          referenceMaterial,
          defaultWeight,
        },
        {
          existingDrafts: baseDrafts,
          signal: controller.signal,
          onProgress: (p) => {
            setProgress(p);
            setDrafts(p.drafts);
          },
          onStatus: (msg) => {
            setStatusNote(msg);
          },
        }
      );

      setDrafts(result.drafts);
      if (result.aborted) {
        setStatusNote(
          `Proses dijeda. ${result.drafts.length} soal yang sudah jadi tetap aman untuk dilanjutkan atau disimpan.`
        );
      } else {
        setStatusNote(
          `Selesai! ${result.drafts.length} butir soal siap ditinjau dan disimpan ke bank soal.`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Terjadi kendala saat membuat soal dengan AI.';
      setErrorMsg(msg);
      setIsQuotaExhausted(
        (err instanceof AiGeneratorError && err.quotaExhausted) ||
          /kuota harian/i.test(msg)
      );
    } finally {
      abortControllerRef.current = null;
      setGenerating(false);
    }
  };

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  const quickFixPGKey = (tempId: string, letter: OptionLetter) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.tempId === tempId
          ? { ...d, status: 'valid', notes: [], question: { ...d.question, kunciPG: letter } }
          : d
      )
    );
  };

  const quickFixPGKompleksToggle = (tempId: string, letter: OptionLetter) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.tempId !== tempId) return d;
        const current = d.question.kunciKompleks ?? [];
        const nextKeys = current.includes(letter)
          ? current.filter((x) => x !== letter)
          : [...current, letter];
        return {
          ...d,
          status: nextKeys.length > 0 ? 'valid' : 'needs_key',
          notes: nextKeys.length > 0 ? [] : ['Pilih minimal 1 kunci PG Kompleks.'],
          question: { ...d.question, kunciKompleks: nextKeys },
        };
      })
    );
  };

  const quickFixBSKey = (tempId: string, val: 'BENAR' | 'SALAH') => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.tempId === tempId
          ? {
              ...d,
              status: 'valid',
              notes: [],
              question: { ...d.question, kunciBenarSalah: val },
            }
          : d
      )
    );
  };

  const startEditStem = (d: ParsedQuestionDraft) => {
    setEditingTempId(d.tempId);
    setEditingStemText(d.question.pertanyaan);
  };

  const saveEditStem = (tempId: string) => {
    const trimmed = editingStemText.trim();
    if (!trimmed) return;
    setDrafts((prev) =>
      prev.map((d) =>
        d.tempId === tempId
          ? { ...d, question: { ...d.question, pertanyaan: trimmed, pertanyaanHtml: undefined } }
          : d
      )
    );
    setEditingTempId(null);
    setEditingStemText('');
  };

  const removeDraft = (tempId: string) => {
    setDrafts((prev) => prev.filter((d) => d.tempId !== tempId));
  };

  const handleSaveAll = async () => {
    if (drafts.length === 0 || saving) return;
    setSaving(true);
    setErrorMsg('');
    try {
      await onSaveQuestions(drafts.map((d) => d.question));
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan soal AI ke bank soal.'
      );
    } finally {
      setSaving(false);
    }
  };

  const progressPercent =
    progress && progress.totalBatches > 0
      ? Math.min(100, Math.round((progress.batchIndex / progress.totalBatches) * 100))
      : 0;
  const remainingNeeded = Math.max(0, lastTargetTotal - drafts.length);
  const validCount = drafts.filter((d) => d.status === 'valid').length;
  const warningCount = drafts.length - validCount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-generator-modal-title"
      data-testid="ai-question-generator-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5"
    >
      <div className="w-full max-w-5xl max-h-[93vh] rounded-xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#064e3b] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wand2 className="h-5 w-5 text-emerald-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="ai-generator-modal-title" className="text-base sm:text-lg font-bold truncate">
                AI Buat Soal Otomatis — {bankTitle}
              </h2>
              <p className="text-xs text-emerald-100 truncate">
                Gratis &amp; Terbuka untuk Semua Admin dan Guru · Tanpa Batas Jumlah Soal · Sinkron Real-Time
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onSwitchToImporter && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToImporter();
                }}
                className="hidden sm:inline-flex items-center gap-1 rounded-lg bg-emerald-800/80 border border-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-emerald-50 hover:bg-emerald-700"
              >
                Import File Word/PDF
              </button>
            )}
            <button
              type="button"
              aria-label="Tutup pembuat soal AI"
              onClick={onClose}
              className="rounded-lg p-1.5 text-emerald-100 hover:bg-emerald-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Prompt Section */}
          <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="ai-generator-prompt" className="text-sm font-bold text-slate-900">
                Perintah / Instruksi Pembuatan Soal
              </label>
              <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                Mendukung Semua Mapel &amp; Semua Tipe Soal
              </span>
            </div>

            <textarea
              id="ai-generator-prompt"
              data-testid="ai-generator-prompt-input"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Contoh: Buatkan soal tentang Fiqih Mawaris (pembagian warisan) kelas XII beserta studi kasus hitungan ahli waris dan pembahasan lengkap."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-[#047857] focus:outline-none"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-600 mr-1">Gaya Cepat:</span>
              {PROMPT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setPrompt((prev) =>
                      prev.trim() ? `${prev.trim()} ${preset.text}` : preset.text
                    )
                  }
                  className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 transition-colors"
                >
                  + {preset.label}
                </button>
              ))}
            </div>

            {/* Settings Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              <div>
                <label
                  htmlFor="ai-generator-subject"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Mata Pelajaran / Topik Umum
                </label>
                <input
                  id="ai-generator-subject"
                  type="text"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label
                  htmlFor="ai-generator-type"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Jenis Soal
                </label>
                <select
                  id="ai-generator-type"
                  data-testid="ai-generator-type-select"
                  value={questionTypeMode}
                  onChange={(e) => setQuestionTypeMode(e.target.value as AiQuestionMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {QUESTION_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="ai-generator-count"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Jumlah Soal (Bebas Berapa Pun)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="ai-generator-count"
                    data-testid="ai-generator-count-input"
                    type="number"
                    min={1}
                    value={totalCount}
                    onChange={(e) => setTotalCount(Math.max(1, Number(e.target.value) || 1))}
                    className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono font-bold text-slate-900 tabular-nums"
                  />
                  <div className="flex flex-wrap gap-1">
                    {QUICK_COUNT_PRESETS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setTotalCount(n)}
                        className={`rounded-md px-2 py-1 text-xs font-semibold border tabular-nums ${
                          totalCount === n
                            ? 'bg-[#047857] text-white border-[#047857]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                {plannedBatches.length > 1 && (
                  <p className="mt-1 text-[11px] text-emerald-800">
                    Dijalankan otomatis dalam {plannedBatches.length} batch bertahap agar semua{' '}
                    {totalCount} soal lengkap tanpa terpotong.
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="ai-generator-difficulty"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Tingkat Kesulitan
                </label>
                <select
                  id="ai-generator-difficulty"
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as AiDifficultyLevel)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="Campuran">Campuran (Proporsional)</option>
                  <option value="Dasar (LOTS)">Dasar / Pemahaman (LOTS)</option>
                  <option value="Menengah">Menengah (Aplikasi)</option>
                  <option value="HOTS / Penalaran">HOTS / Penalaran Kritis</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="ai-generator-language"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Bahasa Soal
                </label>
                <select
                  id="ai-generator-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as AiLanguageChoice)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="Sesuai Prompt">Sesuai Perintah</option>
                  <option value="Bahasa Indonesia">Bahasa Indonesia</option>
                  <option value="Bahasa Arab">Bahasa Arab</option>
                  <option value="Bahasa Inggris">Bahasa Inggris</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="ai-generator-grade"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Tingkat Kelas
                  </label>
                  <select
                    id="ai-generator-grade"
                    value={customGrade}
                    onChange={(e) => setCustomGrade(e.target.value as QuestionBank['tingkat'])}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="X">Kelas X</option>
                    <option value="XI">Kelas XI</option>
                    <option value="XII">Kelas XII</option>
                    <option value="Semua">Umum / Semua</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="ai-generator-weight"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Bobot / Soal
                  </label>
                  <input
                    id="ai-generator-weight"
                    type="number"
                    min={1}
                    max={100}
                    value={defaultWeight}
                    onChange={(e) => setDefaultWeight(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-mono tabular-nums text-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* Checkboxes + Optional Reference */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={includeTable}
                    onChange={(e) => setIncludeTable(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#047857]"
                  />
                  <span>Sertakan tabel data jika relevan</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={includeExplanation}
                    onChange={(e) => setIncludeExplanation(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#047857]"
                  />
                  <span>Sertakan pembahasan jawaban</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => setShowReference((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857] hover:underline"
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {showReference
                    ? 'Sembunyikan Materi Referensi'
                    : '+ Tempel Materi / Kisi-Kisi Referensi (Opsional)'}
                </span>
              </button>
            </div>

            {showReference && (
              <div>
                <label
                  htmlFor="ai-generator-reference"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Tempel kutipan materi, teks bacaan, atau kisi-kisi agar soal mengacu persis pada bahan ini:
                </label>
                <textarea
                  id="ai-generator-reference"
                  rows={4}
                  value={referenceMaterial}
                  onChange={(e) => setReferenceMaterial(e.target.value)}
                  placeholder="Tempel ringkasan materi, teks artikel, atau daftar kompetensi dasar di sini..."
                  className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900"
                />
              </div>
            )}

            {/* Primary Trigger Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-emerald-200/70">
              <div className="text-xs text-slate-600">
                Terbuka gratis tanpa batas untuk seluruh Admin &amp; Guru.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {generating ? (
                  <button
                    type="button"
                    onClick={handleStopGeneration}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700"
                  >
                    <Square className="h-4 w-4" aria-hidden="true" />
                    <span>Hentikan &amp; Pakai yang Sudah Jadi</span>
                  </button>
                ) : (
                  <>
                    {drafts.length > 0 && remainingNeeded > 0 && (
                      <button
                        type="button"
                        data-testid="ai-generator-resume-btn"
                        onClick={() => void runGeneration(true, remainingNeeded)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>Lanjutkan Sisa (+{remainingNeeded} Soal)</span>
                      </button>
                    )}
                    {drafts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void runGeneration(true, 10)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400 bg-white px-4 py-2.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-50"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>Tambah +10 Soal Lagi</span>
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="ai-generator-submit-btn"
                      onClick={() => void runGeneration(false)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {drafts.length > 0
                          ? `Buat Ulang ${totalCount} Soal`
                          : `Buat ${totalCount} Soal dengan AI`}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Progress Bar */}
          {generating && (
            <div
              data-testid="ai-generator-progress"
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-emerald-950">
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-700" aria-hidden="true" />
                  <span>
                    {statusNote ||
                      (progress
                        ? `Memproses batch ${Math.min(progress.batchIndex + 1, progress.totalBatches)} dari ${progress.totalBatches} · ${drafts.length} soal siap`
                        : 'Menghubungi Gemini AI untuk membuat batch pertama...')}
                  </span>
                </span>
                <span className="tabular-nums">{progressPercent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-200">
                <div
                  className="h-full bg-[#047857] transition-all duration-300"
                  style={{ width: `${Math.max(8, progressPercent)}%` }}
                />
              </div>
            </div>
          )}

          {/* Error Banner */}
          {errorMsg && (
            <div
              role="alert"
              data-testid="ai-generator-error"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 flex flex-wrap items-center justify-between gap-2.5"
            >
              <span className="flex-1 min-w-[240px] leading-relaxed">{errorMsg}</span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onSwitchToImporter && (
                  <button
                    type="button"
                    data-testid="ai-generator-switch-importer-btn"
                    onClick={() => {
                      onClose();
                      onSwitchToImporter();
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      isQuotaExhausted
                        ? 'bg-[#047857] text-white hover:bg-[#065f46]'
                        : 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-100'
                    }`}
                  >
                    Buka Smart AI Upload Soal (Tanpa Kuota)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void runGeneration(
                      drafts.length > 0 && remainingNeeded > 0,
                      drafts.length > 0 && remainingNeeded > 0 ? remainingNeeded : undefined
                    )
                  }
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                    isQuotaExhausted
                      ? 'border border-rose-300 bg-white text-rose-800 hover:bg-rose-100'
                      : 'bg-rose-700 text-white hover:bg-rose-800'
                  }`}
                >
                  {drafts.length > 0 && remainingNeeded > 0
                    ? `Lanjutkan Sisa (+${remainingNeeded})`
                    : 'Coba Lagi'}
                </button>
              </div>
            </div>
          )}

          {/* Info Note */}
          {statusNote && !errorMsg && (
            <div
              data-testid="ai-generator-status"
              className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-900"
            >
              {statusNote}
            </div>
          )}

          {/* Drafts Preview */}
          {drafts.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Hasil Soal AI ({drafts.length} Butir Siap Disimpan)
                </h3>
                <div className="flex items-center gap-2">
                  <StatusBadge tone="green" label={`${validCount} Lengkap`} />
                  {warningCount > 0 && (
                    <StatusBadge tone="yellow" label={`${warningCount} Perlu Cek Kunci`} />
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {drafts.map((d, idx) => {
                  const q = d.question;
                  const isValid = d.status === 'valid';
                  const isEditingThis = editingTempId === d.tempId;

                  return (
                    <div
                      key={d.tempId}
                      data-testid={`ai-draft-card-${idx + 1}`}
                      className={`rounded-xl border p-4 ${
                        isValid
                          ? 'border-emerald-200 bg-emerald-50/25'
                          : 'border-amber-300 bg-amber-50/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex h-6 px-2 items-center rounded bg-slate-900 text-white text-xs font-bold tabular-nums">
                            #{idx + 1}
                          </span>
                          <StatusBadge tone="blue" showIcon={false} label={q.tipe} />
                          <span className="text-[11px] font-semibold text-slate-500">
                            Bobot {q.bobot}
                          </span>
                          {isValid ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Siap Simpan
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                              <AlertTriangle className="h-3.5 w-3.5" />{' '}
                              {d.notes[0] ?? 'Perlu cek kunci'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              isEditingThis ? setEditingTempId(null) : startEditStem(d)
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:underline"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>{isEditingThis ? 'Tutup Edit' : 'Edit Teks'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDraft(d.tempId)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 hover:underline"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Hapus</span>
                          </button>
                        </div>
                      </div>

                      {isEditingThis ? (
                        <div className="mt-2.5 space-y-2">
                          <textarea
                            rows={3}
                            value={editingStemText}
                            onChange={(e) => setEditingStemText(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => saveEditStem(d.tempId)}
                              className="rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46]"
                            >
                              Terapkan Teks
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2">
                          <RichContent
                            html={q.pertanyaanHtml}
                            plainText={q.pertanyaan}
                            gambarUrl={q.gambarUrl}
                            className="text-sm font-medium text-slate-900 leading-relaxed"
                          />
                        </div>
                      )}

                      {(q.tipe === 'PG' || q.tipe === 'PG_KOMPLEKS') && q.opsi && (
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                          {(['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                            .filter((l) => Boolean(q.opsi?.[l]))
                            .map((letter) => {
                              const isKey =
                                q.tipe === 'PG'
                                  ? q.kunciPG === letter
                                  : q.kunciKompleks?.includes(letter);
                              return (
                                <button
                                  key={letter}
                                  type="button"
                                  title="Klik untuk memilih / mengubah kunci jawaban"
                                  onClick={() => {
                                    if (q.tipe === 'PG') quickFixPGKey(d.tempId, letter);
                                    else quickFixPGKompleksToggle(d.tempId, letter);
                                  }}
                                  className={`text-left rounded-lg border px-2.5 py-1.5 transition-colors flex items-start gap-1 ${
                                    isKey
                                      ? 'bg-emerald-600 text-white border-emerald-700 font-semibold'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
                                  }`}
                                >
                                  <span className="font-bold shrink-0">{letter}.</span>
                                  <span>{q.opsi?.[letter]}</span>
                                </button>
                              );
                            })}
                        </div>
                      )}

                      {q.tipe === 'BENAR_SALAH' && (
                        <div className="mt-2 flex items-center gap-2 text-xs">
                          <span className="text-slate-600">Kunci:</span>
                          {(['BENAR', 'SALAH'] as const).map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => quickFixBSKey(d.tempId, val)}
                              className={`rounded-md px-2.5 py-1 font-semibold border ${
                                q.kunciBenarSalah === val
                                  ? 'bg-emerald-600 text-white border-emerald-700'
                                  : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              {val}
                            </button>
                          ))}
                        </div>
                      )}

                      {q.tipe === 'MENJODOHKAN' && q.pasangan && (
                        <div className="mt-2 flex flex-wrap gap-2 text-xs">
                          {q.pasangan.map((p) => (
                            <span
                              key={p.id}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-slate-700"
                            >
                              {p.kiri} → <strong>{p.kanan}</strong>
                            </span>
                          ))}
                        </div>
                      )}

                      {q.tipe === 'ISIAN' && (
                        <p className="mt-2 text-xs text-slate-600">
                          Kunci Isian:{' '}
                          <strong className="text-emerald-800">
                            {q.kunciIsian?.join(' / ') || '(Belum diisi)'}
                          </strong>
                        </p>
                      )}

                      {q.tipe === 'URAIAN' && q.rubrikUraian && (
                        <p className="mt-2 text-xs text-slate-600">
                          <strong>Rubrik Penilaian:</strong> {q.rubrikUraian}
                        </p>
                      )}

                      {q.pembahasan && (
                        <p className="mt-2 text-[11px] text-slate-500">
                          <strong>Pembahasan:</strong> {q.pembahasan}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 bg-slate-50 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <span className="hidden sm:inline text-xs text-slate-500">
            Tips: Klik opsi A–E pada pratinjau untuk mengubah kunci jawaban cepat sebelum disimpan.
          </span>
          <div className="flex w-full sm:w-auto items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="button"
              data-testid="ai-generator-save-btn"
              disabled={drafts.length === 0 || saving || generating}
              onClick={() => void handleSaveAll()}
              className="rounded-lg bg-[#047857] px-4 sm:px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300 whitespace-nowrap"
            >
              {saving ? 'Menyimpan...' : `Simpan ke Bank Soal (${drafts.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
