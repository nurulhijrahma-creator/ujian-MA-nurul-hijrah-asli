import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  FileText,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import * as mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import {
  downloadQuestionTemplateCsv,
  downloadQuestionTemplateDocx,
  parseCsvString,
} from '../../utils/csvAndExport';
import {
  parseDocxHtmlToQuestions,
  parseRecordsToQuestions,
  smartParseWithAutoFallback,
} from '../../utils/smartQuestionParser';
import type { OptionLetter, ParsedQuestionDraft, QuestionItem } from '../../types';
import { RichContent } from '../common/RichContent';
import { StatusBadge } from '../common/StatusBadge';

interface SmartAiImporterModalProps {
  bankTitle: string;
  onClose: () => void;
  onSaveQuestions: (questions: QuestionItem[]) => Promise<void>;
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

export const SmartAiImporterModal: React.FC<SmartAiImporterModalProps> = ({
  bankTitle,
  onClose,
  onSaveQuestions,
}) => {
  const [tab, setTab] = useState<'paste' | 'file'>('paste');
  const [rawText, setRawText] = useState('');
  const [optionalEndpoint, setOptionalEndpoint] = useState('');
  const [drafts, setDrafts] = useState<ParsedQuestionDraft[]>([]);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [parseNote, setParseNote] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleAnalyzeText = async () => {
    if (!rawText.trim()) return;
    setParsing(true);
    try {
      const { drafts: parsed, engineUsed } = await smartParseWithAutoFallback(
        rawText,
        optionalEndpoint.trim() || undefined
      );
      setDrafts(parsed);
      setParseNote(
        engineUsed === 'remote-ai-fallback-local'
          ? 'Endpoint eksternal tidak merespons — otomatis dialihkan ke Hybrid Local Smart Parser (0 error).'
          : `Berhasil mengekstrak ${parsed.length} butir soal secara instan di browser (100% gratis tanpa kuota API).`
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

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.docx')) {
        const arrayBuffer = await file.arrayBuffer();
        const result = await mammoth.convertToHtml(
          { arrayBuffer },
          {
            convertImage: mammoth.images.imgElement((image) =>
              image.read('base64').then((imageBuffer) => ({
                src: `data:${image.contentType};base64,${imageBuffer}`,
              }))
            ),
          }
        );
        const parsed = parseDocxHtmlToQuestions(result.value);
        setDrafts(parsed);
        setParseNote(
          `File Word "${file.name}" berhasil dibaca (${parsed.length} soal, termasuk tabel & gambar tertanam).`
        );
      } else if (lower.endsWith('.csv')) {
        const text = await file.text();
        const rows = parseCsvString(text);
        const parsed = parseRecordsToQuestions(rows);
        setDrafts(parsed);
        setParseNote(`File CSV "${file.name}" berhasil diproses (${parsed.length} soal).`);
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
        const parsed = parseRecordsToQuestions(rows);
        setDrafts(parsed);
        setParseNote(`File Excel "${file.name}" berhasil diproses (${parsed.length} soal).`);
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
    try {
      await onSaveQuestions(drafts.map((d) => d.question));
      onClose();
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
                Hybrid Local NLP Parser · Gratis Tanpa Batas Kuota · Word (.docx), CSV, Excel &amp; Smart Paste
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup importer"
            onClick={onClose}
            className="rounded-lg p-1.5 text-emerald-100 hover:bg-emerald-800"
          >
            <X className="h-5 w-5" />
          </button>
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
              <span>Smart Paste (Copy-Paste Bebas)</span>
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
              <span>Upload Word (.docx) / CSV / Excel</span>
            </button>
          </div>

          {tab === 'paste' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="smart-paste-area" className="text-xs font-semibold text-slate-700">
                  Tempel teks soal dari Microsoft Word, PDF, Google Docs, atau WhatsApp:
                </label>
                <button
                  type="button"
                  onClick={() => setRawText(SAMPLE_PASTE)}
                  className="text-xs font-semibold text-[#047857] hover:underline"
                >
                  Isi Contoh Teks Campuran
                </button>
              </div>
              <textarea
                id="smart-paste-area"
                rows={7}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Contoh: 1. Pertanyaan... A. Opsi 1  B. Opsi 2* ... Kunci: B (atau blok Kunci Jawaban di bagian bawah)"
                className="w-full rounded-xl border border-slate-300 bg-slate-50/50 p-3.5 text-sm font-mono text-slate-900 focus:border-[#047857] focus:bg-white focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="url"
                  value={optionalEndpoint}
                  onChange={(e) => setOptionalEndpoint(e.target.value)}
                  placeholder="Endpoint AI lokal/eksternal opsional (kosongkan untuk parser lokal instan)"
                  className="flex-1 min-w-[240px] rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={parsing || !rawText.trim()}
                  onClick={() => void handleAnalyzeText()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] disabled:bg-slate-300"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>{parsing ? 'Menganalisis...' : 'Analisis & Pratinjau Soal'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <FileText className="mx-auto h-10 w-10 text-emerald-700" aria-hidden="true" />
              <p className="mt-2 text-sm font-bold text-slate-900">
                Pilih File Word (.docx), Spreadsheet (.xlsx), atau CSV (.csv)
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                Mendukung pembacaan teks bernomor, tabel soal di Word, teks berwarna hijau/tanda
                bintang untuk kunci jawaban, serta gambar yang tertanam di dokumen Word.
              </p>
              <input
                ref={fileRef}
                type="file"
                accept=".docx,.csv,.xlsx,.xls,.txt"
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
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-900">
              {parseNote}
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

                      {(q.tipe === 'PG' || q.tipe === 'PG_KOMPLEKS') && q.opsi && (
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                          {(['A', 'B', 'C', 'D', 'E'] as OptionLetter[])
                            .filter((l) => Boolean(q.opsi?.[l] || q.opsiImages?.[l]))
                            .map((letter) => {
                              const isKey =
                                q.tipe === 'PG'
                                  ? q.kunciPG === letter
                                  : q.kunciKompleks?.includes(letter);
                              return (
                                <button
                                  key={letter}
                                  type="button"
                                  title="Klik untuk menjadikan / mengubah kunci jawaban"
                                  onClick={() => {
                                    if (q.tipe === 'PG') quickFixPGKey(d.tempId, letter);
                                    else quickFixPGKompleksToggle(d.tempId, letter);
                                  }}
                                  className={`text-left rounded-lg border px-2.5 py-1.5 transition-colors ${
                                    isKey
                                      ? 'bg-emerald-600 text-white border-emerald-700 font-semibold'
                                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400'
                                  }`}
                                >
                                  <span className="font-bold mr-1.5">{letter}.</span>
                                  {q.opsi?.[letter]}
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
