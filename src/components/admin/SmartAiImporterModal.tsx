import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  downloadQuestionTemplateCsv,
  downloadQuestionTemplateDocx,
  parseCsvString,
} from '../../utils/csvAndExport';
import {
  extractContentFromLegacyDoc,
  extractGridFromXlsxWithImages,
  extractHtmlFromDocxWithAllImages,
  extractHtmlWithCompressedImages,
  extractTaggedTextFromPdf,
} from '../../utils/documentImageExtractor';
import {
  parseDocxHtmlToQuestions,
  parseRawTextToQuestions,
  parseRecordsToQuestions,
  parseSpreadsheetGridToQuestions,
  smartParseWithAutoFallback,
} from '../../utils/smartQuestionParser';
import type { OptionLetter, ParsedQuestionDraft, QuestionItem } from '../../types';
import { RichContent } from '../common/RichContent';
import { StatusBadge } from '../common/StatusBadge';

interface SmartAiImporterModalProps {
  bankTitle: string;
  onClose: () => void;
  onSaveQuestions: (questions: QuestionItem[]) => Promise<void>;
  onOpenAiGenerator?: (prefill?: { prompt?: string; referenceMaterial?: string }) => void;
}

const SAMPLE_PASTE = `1. Rukun Islam yang kedua adalah...
A. Syahadat
B. Shalat *
C. Zakat
D. Puasa
E. Haji

2) [PG Kompleks] Manakah yang termasuk huruf Idzhar Halqi?
(A) Alif
(B) Ba
(C) Ha
(D) Kha
Jawaban: A, C, D

3. [Benar/Salah] Al-Fatihah terdiri atas 7 ayat.
Kunci: Benar

4. [Menjodohkan] Pasangkan istilah tajwid berikut:
Idgham Bighunnah -> Melebur dengan dengung
Iqlab -> Mengganti bunyi nun menjadi mim

5. [Uraian] Jelaskan perbedaan zakat fitrah dan zakat mal!
Kunci: Zakat fitrah ditunaikan di bulan Ramadhan berupa makanan pokok, sedangkan zakat mal atas harta yang memenuhi nisab dan haul.`;

function countDetectedImages(drafts: ParsedQuestionDraft[]): {
  stemImages: number;
  optionImages: number;
} {
  let stemImages = 0;
  let optionImages = 0;
  for (const d of drafts) {
    if (d.question.gambarUrl) stemImages++;
    if (d.question.pertanyaanHtml) {
      const inlineMatches = d.question.pertanyaanHtml.match(/<img\b/gi);
      if (inlineMatches) stemImages += inlineMatches.length;
    }
    if (d.question.opsiImages) {
      optionImages += Object.values(d.question.opsiImages).filter(Boolean).length;
    }
  }
  return { stemImages, optionImages };
}

export const SmartAiImporterModal: React.FC<SmartAiImporterModalProps> = ({
  bankTitle,
  onClose,
  onSaveQuestions,
  onOpenAiGenerator,
}) => {
  const [tab, setTab] = useState<'paste' | 'file'>('paste');
  const [rawText, setRawText] = useState('');
  const [pastedRichHtml, setPastedRichHtml] = useState<string | null>(null);
  const [pastedClipboardImgCount, setPastedClipboardImgCount] = useState(0);
  const [optionalEndpoint, setOptionalEndpoint] = useState('');
  const [drafts, setDrafts] = useState<ParsedQuestionDraft[]>([]);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [parseNote, setParseNote] = useState('');
  const [saveError, setSaveError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const collectClipboardImageBlobs = (dataTransfer: DataTransfer | null): Blob[] => {
    if (!dataTransfer) return [];
    const blobs: Blob[] = [];
    if (dataTransfer.files && dataTransfer.files.length > 0) {
      for (const f of Array.from(dataTransfer.files)) {
        if (f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name)) {
          blobs.push(f);
        }
      }
    }
    if (blobs.length === 0 && dataTransfer.items) {
      for (const item of Array.from(dataTransfer.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) blobs.push(file);
        }
      }
    }
    return blobs;
  };

  const handlePasteAreaPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const htmlData = e.clipboardData?.getData('text/html') ?? '';
    const clipboardBlobs = collectClipboardImageBlobs(e.clipboardData);
    const hasRichTags = /<(?:img|table|v:imagedata)\b/i.test(htmlData);
    if (!hasRichTags && clipboardBlobs.length === 0) {
      return;
    }

    e.preventDefault();
    const plainFallback = e.clipboardData?.getData('text/plain') ?? '';
    const baseHtml =
      htmlData.trim() ||
      `<p>${plainFallback.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;

    setParsing(true);
    try {
      const { html: normalizedHtml, imageCount } = await extractHtmlWithCompressedImages(
        baseHtml,
        clipboardBlobs
      );
      setPastedRichHtml(normalizedHtml);
      setPastedClipboardImgCount(imageCount);
      setRawText((prev) => {
        const prefix = prev.trim() ? `${prev.trim()}\n\n` : '';
        const displayChunk =
          plainFallback.trim() ||
          (imageCount > 0 ? `[${imageCount} gambar tempelan siap dianalisis]` : '');
        return `${prefix}${displayChunk}`.trim();
      });
    } finally {
      setParsing(false);
    }
  };

  const handleAnalyzeText = async () => {
    if (!rawText.trim() && !pastedRichHtml) return;
    setParsing(true);
    setSaveError('');
    try {
      if (pastedRichHtml) {
        const parsed = parseDocxHtmlToQuestions(pastedRichHtml);
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        setParseNote(
          `Berhasil menganalisis teks & HTML clipboard: ${parsed.length} soal (${stemImages} gambar soal, ${optionImages} gambar jawaban terdeteksi).`
        );
        return;
      }

      const { drafts: parsed, engineUsed } = await smartParseWithAutoFallback(
        rawText,
        optionalEndpoint.trim() || undefined
      );
      const { stemImages, optionImages } = countDetectedImages(parsed);
      setDrafts(parsed);
      setParseNote(
        engineUsed === 'remote-ai-fallback-local'
          ? 'Endpoint eksternal tidak merespons — otomatis dialihkan ke Hybrid Local Smart Parser (0 error).'
          : `Berhasil mengekstrak ${parsed.length} butir soal secara instan di browser (${stemImages} gambar soal, ${optionImages} gambar jawaban).`
      );
    } finally {
      setParsing(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    setParseNote('');
    setSaveError('');

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.docx')) {
        const arrayBuffer = await file.arrayBuffer();
        const { html, extractedImageCount, skippedMetafileCount } =
          await extractHtmlFromDocxWithAllImages(arrayBuffer);
        const parsed = parseDocxHtmlToQuestions(html);
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        const metaNote =
          skippedMetafileCount > 0
            ? ` (${skippedMetafileCount} objek WMF/EMF lama dilewati — konversi ke PNG/JPG jika diperlukan)`
            : '';
        setParseNote(
          `File Word "${file.name}" berhasil dibaca: ${parsed.length} soal, ${stemImages} gambar soal & ${optionImages} gambar opsi jawaban terpasang (total ${extractedImageCount} media terdeteksi).${metaNote}`
        );
      } else if (lower.endsWith('.pdf')) {
        const arrayBuffer = await file.arrayBuffer();
        const { taggedText, embeddedImages } = await extractTaggedTextFromPdf(arrayBuffer);
        const parsed = parseRawTextToQuestions(taggedText, embeddedImages);
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        setParseNote(
          `File PDF "${file.name}" berhasil diproses: ${parsed.length} soal (${stemImages} gambar soal, ${optionImages} gambar jawaban terdeteksi).`
        );
      } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        const rawHtml = await file.text();
        const { html } = await extractHtmlWithCompressedImages(rawHtml);
        const parsed = parseDocxHtmlToQuestions(html);
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        setParseNote(
          `File HTML "${file.name}" berhasil diproses: ${parsed.length} soal (${stemImages} gambar soal, ${optionImages} gambar jawaban).`
        );
      } else if (lower.endsWith('.doc')) {
        const arrayBuffer = await file.arrayBuffer();
        const { html, imageCount } = await extractContentFromLegacyDoc(arrayBuffer);
        const parsed = parseDocxHtmlToQuestions(html);
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        setParseNote(
          `File Word "${file.name}" berhasil dibaca: ${parsed.length} soal, ${stemImages} gambar soal & ${optionImages} gambar opsi jawaban (total ${imageCount} media terdeteksi).`
        );
      } else if (lower.endsWith('.csv')) {
        const text = await file.text();
        const wb = XLSX.read(text, { type: 'string' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rawGrid = ws ? XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' }) : [];
        let parsed = parseSpreadsheetGridToQuestions(rawGrid);
        if (parsed.length === 0) {
          parsed = parseRecordsToQuestions(parseCsvString(text));
        }
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        setParseNote(
          `File CSV "${file.name}" berhasil diproses (${parsed.length} soal, ${stemImages} gambar soal, ${optionImages} gambar jawaban).`
        );
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const { grid, embeddedImages } = await extractGridFromXlsxWithImages(buf);
        let parsed = parseSpreadsheetGridToQuestions(grid, embeddedImages);
        if (parsed.length === 0) {
          const wb = XLSX.read(buf, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
          parsed = parseRecordsToQuestions(rows, embeddedImages);
        }
        const { stemImages, optionImages } = countDetectedImages(parsed);
        setDrafts(parsed);
        setParseNote(
          `File Excel "${file.name}" berhasil diproses (${parsed.length} soal, ${stemImages} gambar soal, ${optionImages} gambar jawaban terdeteksi).`
        );
      } else {
        const text = await file.text();
        const { drafts: parsed } = await smartParseWithAutoFallback(text);
        setDrafts(parsed);
        setParseNote(`File teks "${file.name}" berhasil diproses (${parsed.length} soal).`);
      }
    } catch (err) {
      setParseNote(
        `Terjadi kendala membaca file: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const quickFixPGKey = (tempId: string, letter: OptionLetter) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.tempId !== tempId) return d;
        return {
          ...d,
          status: 'valid',
          notes: [],
          question: { ...d.question, kunciPG: letter },
        };
      })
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
          notes: nextKeys.length > 0 ? [] : ['Pilih minimal 1 kunci jawaban PG Kompleks.'],
          question: { ...d.question, kunciKompleks: nextKeys },
        };
      })
    );
  };

  const quickFixBSKey = (tempId: string, val: 'BENAR' | 'SALAH') => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.tempId !== tempId) return d;
        return {
          ...d,
          status: 'valid',
          notes: [],
          question: { ...d.question, kunciBenarSalah: val },
        };
      })
    );
  };

  const removeDraft = (tempId: string) => {
    setDrafts((prev) => prev.filter((d) => d.tempId !== tempId));
  };

  const handleSaveAll = async () => {
    if (drafts.length === 0) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSaveQuestions(drafts.map((d) => d.question));
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Gagal menyimpan soal ke bank.');
    } finally {
      setSaving(false);
    }
  };

  const validCount = drafts.filter((d) => d.status === 'valid').length;
  const warningCount = drafts.length - validCount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="smart-importer-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-5"
    >
      <div className="w-full max-w-5xl max-h-[92vh] rounded-xl bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-[#064e3b] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="h-5 w-5 text-emerald-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="smart-importer-title" className="text-base sm:text-lg font-bold truncate">
                Smart AI Question Importer — {bankTitle}
              </h2>
              <p className="text-xs text-emerald-100 truncate">
                Hybrid Local NLP Parser · Word (.docx), PDF (.pdf), HTML, Excel, CSV &amp; Smart Paste Gambar
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenAiGenerator && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAiGenerator();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-800/80 border border-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-emerald-50 hover:bg-emerald-700"
              >
                <Sparkles className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                <span className="hidden sm:inline">AI Buat Soal Otomatis</span>
                <span className="sm:hidden">AI Soal</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Tutup importer"
              onClick={onClose}
              className="rounded-lg p-1.5 text-emerald-100 hover:bg-emerald-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Official Template Downloads */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-emerald-950">
                Download Template Resmi (Dibuat Langsung di Browser)
              </p>
              <p className="text-xs text-emerald-800 mt-0.5">
                Berisi header lengkap &amp; contoh soal PG, PG Kompleks, Benar/Salah, Menjodohkan, Isian, dan Uraian.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadQuestionTemplateCsv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>Download Template CSV</span>
              </button>
              <button
                type="button"
                onClick={() => void downloadQuestionTemplateDocx()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white hover:bg-[#065f46]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download Template Word (.docx)</span>
              </button>
            </div>
          </div>

          {/* Source Mode Switch */}
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <button
              type="button"
              onClick={() => setTab('paste')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                tab === 'paste'
                  ? 'bg-[#047857] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
              <span>Smart Paste (Teks &amp; Gambar Clipboard)</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('file')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                tab === 'file'
                  ? 'bg-[#047857] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Upload Word (.docx) / PDF / Excel / CSV</span>
            </button>
          </div>

          {tab === 'paste' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="smart-paste-area" className="text-xs font-semibold text-slate-700">
                  Tempel teks atau salinan langsung dari Microsoft Word / Google Docs / Web (mendukung gambar &amp; tabel):
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPastedRichHtml(null);
                    setPastedClipboardImgCount(0);
                    setRawText(SAMPLE_PASTE);
                  }}
                  className="text-xs font-semibold text-[#047857] hover:underline"
                >
                  Isi Contoh Teks Campuran
                </button>
              </div>
              {pastedRichHtml && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <ImageIcon className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    Clipboard HTML terdeteksi ({pastedClipboardImgCount} gambar soal/opsi siap diparsing).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPastedRichHtml(null);
                      setPastedClipboardImgCount(0);
                    }}
                    className="font-semibold text-rose-700 hover:underline"
                  >
                    Mode Teks Biasa
                  </button>
                </div>
              )}
              <textarea
                id="smart-paste-area"
                rows={7}
                value={rawText}
                onChange={(e) => {
                  const val = e.target.value;
                  setRawText(val);
                  if (!val.trim()) {
                    setPastedRichHtml(null);
                    setPastedClipboardImgCount(0);
                  }
                }}
                onPaste={(e) => void handlePasteAreaPaste(e)}
                placeholder="Contoh: 1. Pertanyaan... A. Opsi 1  B. Opsi 2* ... Kunci: B (atau copy-paste langsung dari Word termasuk gambarnya)"
                className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-3.5 text-sm font-mono text-slate-900 focus:border-[#047857] focus:bg-white focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <input
                  type="url"
                  value={optionalEndpoint}
                  onChange={(e) => setOptionalEndpoint(e.target.value)}
                  placeholder="Endpoint AI lokal/eksternal opsional (kosongkan untuk parser lokal instan)"
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenAiGenerator && rawText.trim().length > 0 && (
                    <button
                      type="button"
                      data-testid="importer-handoff-ai-btn"
                      onClick={() => {
                        onClose();
                        onOpenAiGenerator({
                          prompt:
                            'Buatkan butir soal ujian yang bervariasi dan akurat berdasarkan teks materi referensi berikut.',
                          referenceMaterial: rawText.trim(),
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      <Sparkles className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      <span>Buat Soal AI dari Teks Ini</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={parsing || (!rawText.trim() && !pastedRichHtml)}
                    onClick={() => void handleAnalyzeText()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>{parsing ? 'Menganalisis...' : 'Analisis & Pratinjau Soal'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <FileText className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
              <p className="mt-2 text-sm font-bold text-slate-900">
                Pilih File Word (.docx / .doc), PDF (.pdf), HTML, Excel (.xlsx), atau CSV
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-lg mx-auto">
                Mendeteksi otomatis teks bernomor, tabel soal (termasuk format No | Jenis | Isi | Jawaban),
                kunci jawaban, serta seluruh gambar pada pertanyaan maupun pilihan jawaban A–E.
              </p>
              <input
                ref={fileRef}
                type="file"
                aria-label="Upload file dokumen soal"
                data-testid="smart-importer-file-input"
                accept=".docx,.doc,.pdf,.html,.htm,.csv,.xlsx,.xls,.txt"
                className="hidden"
                onChange={handleFileUpload}
              />
              <button
                type="button"
                disabled={parsing}
                onClick={() => fileRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{parsing ? 'Membaca File...' : 'Pilih File dari Perangkat'}</span>
              </button>
            </div>
          )}

          {parseNote && (
            <div
              data-testid="smart-importer-parse-note"
              className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-900"
            >
              {parseNote}
            </div>
          )}

          {saveError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800"
            >
              {saveError}
            </div>
          )}

          {/* Interactive Validation & Preview */}
          {drafts.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Pratinjau &amp; Validasi Cerdas ({drafts.length} Soal)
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
                  return (
                    <div
                      key={d.tempId}
                      data-testid={`importer-draft-card-${idx + 1}`}
                      className={`rounded-xl border p-4 ${
                        isValid
                          ? 'border-emerald-200 bg-emerald-50/30'
                          : 'border-amber-300 bg-amber-50/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-6 px-2 items-center rounded bg-slate-900 text-white text-xs font-bold tabular-nums">
                            #{idx + 1}
                          </span>
                          <StatusBadge tone="blue" showIcon={false} label={q.tipe} />
                          {isValid ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Siap Simpan
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                              <AlertTriangle className="h-3.5 w-3.5" /> {d.notes[0] ?? 'Perlu perbaikan'}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeDraft(d.tempId)}
                          className="text-xs font-semibold text-rose-700 hover:underline"
                        >
                          Hapus
                        </button>
                      </div>

                      <div className="mt-2">
                        <RichContent
                          html={q.pertanyaanHtml}
                          plainText={q.pertanyaan}
                          gambarUrl={q.gambarUrl}
                          imageAlt="Gambar soal hasil ekstrak"
                          className="text-sm font-medium text-slate-900 leading-relaxed"
                          imageClassName="max-h-36 rounded border border-slate-200 bg-white p-1"
                        />
                      </div>

                      {(q.tipe === 'PG' || q.tipe === 'PG_KOMPLEKS') && (q.opsi || q.opsiImages) && (
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                          {(['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                            .filter((l) => Boolean(q.opsi?.[l] || q.opsiImages?.[l]))
                            .map((letter) => {
                              const isKey =
                                q.tipe === 'PG'
                                  ? q.kunciPG === letter
                                  : q.kunciKompleks?.includes(letter);
                              const optImg = q.opsiImages?.[letter];
                              return (
                                <button
                                  key={letter}
                                  type="button"
                                  title="Klik untuk menjadikan / mengubah kunci jawaban"
                                  onClick={() => {
                                    if (q.tipe === 'PG') quickFixPGKey(d.tempId, letter);
                                    else quickFixPGKompleksToggle(d.tempId, letter);
                                  }}
                                  className={`text-left rounded-lg border px-2.5 py-1.5 transition-colors space-y-1.5 ${
                                    isKey
                                      ? 'bg-emerald-600 text-white border-emerald-700 font-semibold'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
                                  }`}
                                >
                                  <div className="flex items-start gap-1">
                                    <span className="font-bold shrink-0">{letter}.</span>
                                    <span>{q.opsi?.[letter]}</span>
                                  </div>
                                  {optImg && (
                                    <img
                                      src={optImg}
                                      alt={`Gambar opsi ${letter}`}
                                      referrerPolicy="no-referrer"
                                      className="max-h-24 rounded border border-slate-200 bg-white p-0.5 object-contain"
                                    />
                                  )}
                                </button>
                              );
                            })}
                        </div>
                      )}

                      {q.tipe === 'BENAR_SALAH' && (
                        <div className="mt-2 flex items-center gap-2 text-xs">
                          <span className="text-slate-600">Pilih Kunci Cepat:</span>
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
                          Acuan Uraian: <span className="text-slate-800">{q.rubrikUraian}</span>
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
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Tips: Pada pratinjau PG, klik salah satu opsi A–E untuk mengubah/memperbaiki kunci jawaban secara cepat.
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={drafts.length === 0 || saving}
              onClick={() => void handleSaveAll()}
              className="rounded-lg bg-[#047857] px-5 py-2 text-sm font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300"
            >
              {saving ? 'Menyimpan...' : `Simpan Semua ke Bank Soal (${drafts.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
