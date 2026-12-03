import React, { useEffect, useRef, useState } from 'react';
import {
  AlignRight,
  Bold,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Omega,
  Quote,
  RemoveFormatting,
  Subscript,
  Superscript,
  Table2,
  Trash2,
  Underline,
  Upload,
} from 'lucide-react';
import {
  buildHtmlTable,
  compressImageFileToDataUrl,
  extractPlainTextFromHtml,
  isSafeMediaUrl,
  sanitizeRichHtml,
} from '../../utils/richContent';
import { extractHtmlWithCompressedImages } from '../../utils/documentImageExtractor';

interface RichQuestionEditorProps {
  htmlValue: string;
  plainValue: string;
  gambarUrl?: string;
  onChange: (next: { html: string; plainText: string }) => void;
  onGambarUrlChange: (url: string | undefined) => void;
}

const MATH_AND_ARABIC_SYMBOLS = [
  '±',
  '×',
  '÷',
  '≤',
  '≥',
  '≠',
  '≈',
  '√',
  '∑',
  'π',
  '∞',
  '°',
  '∠',
  '△',
  'α',
  'β',
  'γ',
  'θ',
  'λ',
  'Ω',
  '→',
  '↔',
  '²',
  '³',
  '½',
  '¼',
  '¾',
  '℃',
  'ﷺ',
  'ﷻ',
  '﴾',
  '﴿',
];

export const RichQuestionEditor: React.FC<RichQuestionEditorProps> = ({
  htmlValue,
  plainValue,
  gambarUrl,
  onChange,
  onGambarUrlChange,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const inlineImgInputRef = useRef<HTMLInputElement | null>(null);
  const mainImgInputRef = useRef<HTMLInputElement | null>(null);

  const [activePopover, setActivePopover] = useState<'none' | 'table' | 'image' | 'symbols'>('none');
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableHasHeader, setTableHasHeader] = useState(true);
  const [tableCells, setTableCells] = useState<string[][]>(() => [
    ['Kolom 1', 'Kolom 2', 'Kolom 3'],
    ['Data 1', 'Data 2', 'Data 3'],
    ['Data 4', 'Data 5', 'Data 6'],
  ]);

  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageNotice, setImageNotice] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);

  // Sync external reset / edit load into contentEditable only when value actually differs
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const targetHtml = htmlValue
      ? sanitizeRichHtml(htmlValue)
      : plainValue
        ? `<p>${plainValue.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`
        : '';
    const currentSanitized = sanitizeRichHtml(el.innerHTML);
    if (currentSanitized !== targetHtml && document.activeElement !== el) {
      el.innerHTML = targetHtml;
    }
  }, [htmlValue, plainValue]);

  const emitEditorChange = () => {
    const el = editorRef.current;
    if (!el) return;
    const cleanHtml = sanitizeRichHtml(el.innerHTML);
    const plain = extractPlainTextFromHtml(cleanHtml);
    onChange({ html: cleanHtml, plainText: plain });
  };

  const runExec = (command: string, value?: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    document.execCommand(command, false, value);
    emitEditorChange();
  };

  const insertHtmlAtCursor = (snippetHtml: string) => {
    const el = editorRef.current;
    if (!el) return;
    const safeSnippet = sanitizeRichHtml(snippetHtml);
    if (!safeSnippet) return;

    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      document.execCommand('insertHTML', false, safeSnippet);
    } else {
      el.innerHTML = `${el.innerHTML}${safeSnippet}`;
    }
    emitEditorChange();
  };

  const resizeTableMatrix = (nextRows: number, nextCols: number) => {
    const r = Math.min(10, Math.max(1, nextRows));
    const c = Math.min(8, Math.max(1, nextCols));
    setTableRows(r);
    setTableCols(c);
    setTableCells((prev) =>
      Array.from({ length: r }, (_, ri) =>
        Array.from({ length: c }, (_, ci) => prev[ri]?.[ci] ?? (ri === 0 ? `Header ${ci + 1}` : ''))
      )
    );
  };

  const handleInsertTable = () => {
    const htmlTable = buildHtmlTable(tableCells, tableHasHeader);
    if (!htmlTable) return;
    insertHtmlAtCursor(`${htmlTable}<p><br /></p>`);
    setActivePopover('none');
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const htmlData = e.clipboardData?.getData('text/html') ?? '';
    const clipboardBlobs: Blob[] = [];
    if (e.clipboardData?.files?.length) {
      for (const f of Array.from(e.clipboardData.files)) {
        if (f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name)) {
          clipboardBlobs.push(f);
        }
      }
    }
    if (clipboardBlobs.length === 0 && e.clipboardData?.items) {
      for (const item of Array.from(e.clipboardData.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) clipboardBlobs.push(file);
        }
      }
    }

    if (!htmlData.trim() && clipboardBlobs.length === 0) return;

    e.preventDefault();
    void (async () => {
      setUploadingImg(true);
      try {
        if (htmlData.trim()) {
          const { html: resolvedHtml, imageCount } = await extractHtmlWithCompressedImages(
            htmlData,
            clipboardBlobs
          );
          const sanitized = sanitizeRichHtml(resolvedHtml);
          if (sanitized) insertHtmlAtCursor(sanitized);
          if (imageCount > 0) {
            setImageNotice(`${imageCount} gambar dari clipboard berhasil ditempel & dikompresi.`);
          }
        } else {
          for (const blob of clipboardBlobs) {
            const { dataUrl, sizeBytes } = await compressImageFileToDataUrl(blob, 720, 0.74);
            insertHtmlAtCursor(`<p><img src="${dataUrl}" alt="Gambar tempelan" /></p>`);
            const kb = Math.max(1, Math.round(sizeBytes / 1024));
            setImageNotice(`Gambar dari clipboard berhasil ditempel (${kb} KB terkompresi).`);
          }
        }
      } catch (err) {
        setImageNotice(err instanceof Error ? err.message : 'Gagal menempel gambar dari clipboard.');
      } finally {
        setUploadingImg(false);
      }
    })();
  };

  const handleUploadImage = async (
    file: File,
    target: 'main' | 'inline'
  ) => {
    setUploadingImg(true);
    setImageNotice('');
    try {
      const { dataUrl, sizeBytes } = await compressImageFileToDataUrl(file, 720, 0.74);
      const kb = Math.max(1, Math.round(sizeBytes / 1024));
      if (target === 'main') {
        onGambarUrlChange(dataUrl);
        setImageNotice(`Gambar utama terpasang (${kb} KB terkompresi).`);
      } else {
        insertHtmlAtCursor(`<p><img src="${dataUrl}" alt="${file.name.replace(/"/g, '')}" /></p>`);
        setImageNotice(`Gambar disisipkan ke isi soal (${kb} KB terkompresi).`);
      }
      setActivePopover('none');
    } catch (err) {
      setImageNotice(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    } finally {
      setUploadingImg(false);
    }
  };

  const handleAttachUrl = (target: 'main' | 'inline') => {
    const url = imageUrlInput.trim();
    if (!isSafeMediaUrl(url)) {
      setImageNotice('URL gambar harus diawali https://, http://, atau gambar valid.');
      return;
    }
    if (target === 'main') {
      onGambarUrlChange(url);
    } else {
      insertHtmlAtCursor(`<p><img src="${url}" alt="Gambar soal" /></p>`);
    }
    setImageUrlInput('');
    setImageNotice('');
    setActivePopover('none');
  };

  const toggleRtlParagraph = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    const anchorEl =
      sel?.anchorNode instanceof Element ? sel.anchorNode : sel?.anchorNode?.parentElement;
    const block = anchorEl?.closest('p, div, blockquote, td, th');
    if (block && el.contains(block)) {
      const nextDir = block.getAttribute('dir') === 'rtl' ? 'ltr' : 'rtl';
      block.setAttribute('dir', nextDir);
      emitEditorChange();
    } else {
      insertHtmlAtCursor('<p dir="rtl">اكتب النص العربي هنا</p>');
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="rounded-xl border border-slate-300 bg-white overflow-hidden focus-within:border-[#047857] focus-within:ring-2 focus-within:ring-emerald-600/20">
        {/* Editor Toolbar */}
        <div
          role="toolbar"
          aria-label="Toolbar format soal"
          className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-2.5 py-2"
        >
          <button
            type="button"
            title="Tebal (Bold)"
            aria-label="Tebal"
            onClick={() => runExec('bold')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <Bold className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Miring (Italic)"
            aria-label="Miring"
            onClick={() => runExec('italic')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <Italic className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Garis Bawah (Underline)"
            aria-label="Garis Bawah"
            onClick={() => runExec('underline')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <Underline className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Pangkat Atas (Superscript)"
            aria-label="Pangkat Atas"
            onClick={() => runExec('superscript')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <Superscript className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Indeks Bawah (Subscript)"
            aria-label="Indeks Bawah"
            onClick={() => runExec('subscript')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <Subscript className="h-4 w-4" />
          </button>

          <span className="mx-1 h-5 w-px bg-slate-300" aria-hidden="true" />

          <button
            type="button"
            title="Daftar Poin"
            aria-label="Daftar Poin"
            onClick={() => runExec('insertUnorderedList')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <List className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Daftar Bernomor"
            aria-label="Daftar Bernomor"
            onClick={() => runExec('insertOrderedList')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <ListOrdered className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Kutipan / Teks Bacaan"
            aria-label="Kutipan"
            onClick={() => runExec('formatBlock', 'blockquote')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <Quote className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Teks Arab / Kanan-ke-Kiri (RTL)"
            aria-label="Teks Arab RTL"
            onClick={toggleRtlParagraph}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
          >
            <AlignRight className="h-3.5 w-3.5" />
            <span>Arab RTL</span>
          </button>
          <button
            type="button"
            title="Bersihkan Format"
            aria-label="Bersihkan Format"
            onClick={() => runExec('removeFormat')}
            className="rounded p-1.5 text-slate-700 hover:bg-slate-200"
          >
            <RemoveFormatting className="h-4 w-4" />
          </button>

          <span className="mx-1 h-5 w-px bg-slate-300" aria-hidden="true" />

          <button
            type="button"
            aria-label="Sisipkan Tabel"
            onClick={() => setActivePopover((p) => (p === 'table' ? 'none' : 'table'))}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              activePopover === 'table'
                ? 'bg-[#047857] text-white'
                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Table2 className="h-3.5 w-3.5" />
            <span>+ Tabel</span>
          </button>

          <button
            type="button"
            aria-label="Sisipkan Gambar"
            onClick={() => setActivePopover((p) => (p === 'image' ? 'none' : 'image'))}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              activePopover === 'image'
                ? 'bg-[#047857] text-white'
                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>+ Gambar</span>
          </button>

          <button
            type="button"
            aria-label="Sisipkan Simbol Matematika atau Arab"
            onClick={() => setActivePopover((p) => (p === 'symbols' ? 'none' : 'symbols'))}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
              activePopover === 'symbols'
                ? 'bg-[#047857] text-white'
                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Omega className="h-3.5 w-3.5" />
            <span>Simbol</span>
          </button>
        </div>

        {/* Table Builder Popover */}
        {activePopover === 'table' && (
          <div className="border-b border-emerald-200 bg-emerald-50/60 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-950">
                Pembuat Tabel Soal Interaktif
              </span>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1 font-medium text-slate-700">
                  Baris:
                  <input
                    type="number"
                    min={1}
                    max={10}
                    aria-label="Jumlah baris tabel"
                    value={tableRows}
                    onChange={(e) => resizeTableMatrix(Number(e.target.value), tableCols)}
                    className="w-14 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                </label>
                <label className="inline-flex items-center gap-1 font-medium text-slate-700">
                  Kolom:
                  <input
                    type="number"
                    min={1}
                    max={8}
                    aria-label="Jumlah kolom tabel"
                    value={tableCols}
                    onChange={(e) => resizeTableMatrix(tableRows, Number(e.target.value))}
                    className="w-14 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                </label>
                <label className="inline-flex items-center gap-1 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={tableHasHeader}
                    onChange={(e) => setTableHasHeader(e.target.checked)}
                    className="rounded"
                  />
                  Baris 1 Header
                </label>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs bg-white rounded-lg overflow-hidden">
                <tbody>
                  {tableCells.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`border border-slate-300 p-1 ${
                            tableHasHeader && rIdx === 0 ? 'bg-slate-100' : ''
                          }`}
                        >
                          <input
                            type="text"
                            aria-label={`Sel tabel baris ${rIdx + 1} kolom ${cIdx + 1}`}
                            value={cell}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTableCells((prev) =>
                                prev.map((r, ri) =>
                                  ri === rIdx ? r.map((c, ci) => (ci === cIdx ? val : c)) : r
                                )
                              );
                            }}
                            className={`w-full min-w-[80px] bg-transparent px-1.5 py-1 text-xs focus:outline-none ${
                              tableHasHeader && rIdx === 0 ? 'font-bold text-slate-900' : ''
                            }`}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActivePopover('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Tutup
              </button>
              <button
                type="button"
                data-testid="insert-table-confirm-btn"
                onClick={handleInsertTable}
                className="rounded-lg bg-[#047857] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46]"
              >
                Sisipkan Tabel ke Soal
              </button>
            </div>
          </div>
        )}

        {/* Image Inserter Popover */}
        {activePopover === 'image' && (
          <div className="border-b border-emerald-200 bg-emerald-50/60 p-3 space-y-2.5">
            <p className="text-xs font-bold text-emerald-950">
              Tambahkan Gambar Soal (Otomatis Dicompress agar Hemat Storage &amp; Cepat Sinkron)
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                ref={mainImgInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadImage(file, 'main');
                  e.target.value = '';
                }}
              />
              <input
                ref={inlineImgInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadImage(file, 'inline');
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploadingImg}
                onClick={() => mainImgInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46]"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{uploadingImg ? 'Mengompres...' : 'Upload Gambar Utama Soal'}</span>
              </button>
              <button
                type="button"
                disabled={uploadingImg}
                onClick={() => inlineImgInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>Sisipkan Gambar Di Dalam Teks</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={imageUrlInput}
                onChange={(e) => setImageUrlInput(e.target.value)}
                placeholder="Atau tempel URL gambar (https://...)"
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => handleAttachUrl('main')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Jadikan Gambar Utama
              </button>
              <button
                type="button"
                onClick={() => handleAttachUrl('inline')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Sisipkan Inline
              </button>
            </div>
          </div>
        )}

        {/* Symbols Picker Popover */}
        {activePopover === 'symbols' && (
          <div className="border-b border-emerald-200 bg-emerald-50/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-950">
                Klik simbol matematika, sains, atau tanda Arab untuk menyisipkan:
              </span>
              <button
                type="button"
                onClick={() => setActivePopover('none')}
                className="text-xs font-semibold text-slate-600 hover:underline"
              >
                Tutup
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MATH_AND_ARABIC_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => runExec('insertText', sym)}
                  className="h-8 min-w-[32px] px-2 rounded border border-slate-300 bg-white text-sm font-semibold text-slate-900 hover:bg-emerald-100 hover:border-emerald-400"
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Editable Canvas */}
        <div
          ref={editorRef}
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label="Isi pertanyaan soal"
          data-testid="rich-question-editor"
          onInput={emitEditorChange}
          onPaste={handlePaste}
          data-placeholder="Tulis teks soal di sini... Anda juga dapat menyisipkan gambar, tabel, rumus/pangkat, atau menempel (paste) langsung dari Microsoft Word."
          className="min-h-[120px] max-h-[340px] overflow-y-auto p-3.5 text-sm text-slate-900 leading-relaxed focus:outline-none [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-100 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_td]:border [&_td]:border-slate-300 [&_td]:px-2.5 [&_td]:py-1.5 [&_img]:max-h-48 [&_img]:rounded [&_img]:border [&_img]:border-slate-200 [&_img]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-4 [&_blockquote]:border-emerald-600 [&_blockquote]:pl-3 [&_blockquote]:italic"
        />
      </div>

      {imageNotice && (
        <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
          {imageNotice}
        </p>
      )}

      {gambarUrl && isSafeMediaUrl(gambarUrl) && (
        <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={gambarUrl}
              alt="Pratinjau gambar utama soal"
              referrerPolicy="no-referrer"
              className="h-16 w-24 rounded border border-slate-200 object-contain bg-slate-50 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800">Gambar Utama Soal Terpasang</p>
              <p className="text-[11px] text-slate-500 truncate">
                Akan ditampilkan jelas di atas teks pertanyaan saat ujian berlangsung.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onGambarUrlChange(undefined)}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Hapus Gambar</span>
          </button>
        </div>
      )}
    </div>
  );
};
