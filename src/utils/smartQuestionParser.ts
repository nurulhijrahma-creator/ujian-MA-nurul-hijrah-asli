import {
  escapeHtmlText,
  extractPlainTextFromHtml,
  sanitizeRichHtml,
} from './richContent';
import type {
  MatchingPair,
  OptionLetter,
  ParsedQuestionDraft,
  QuestionItem,
  QuestionType,
} from '../types';

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

function uid(prefix = 'q'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function cleanText(input: string): string {
  return input
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

function normalizeLetter(ch: string): OptionLetter | null {
  const upper = ch.trim().toUpperCase();
  if (OPTION_LETTERS.includes(upper as OptionLetter)) {
    return upper as OptionLetter;
  }
  return null;
}

function parseBottomAnswerKeyBlock(lines: string[]): {
  bodyLines: string[];
  bottomKeys: Map<number, string>;
} {
  const bottomKeys = new Map<number, string>();
  let keySectionStart = -1;

  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (/^(kunci\s*jawaban|kunci|jawaban\s*benar|answer\s*key)\s*:?\s*$/i.test(trimmed)) {
      keySectionStart = i;
      break;
    }
  }

  // Also detect trailing compact key lines like "1. A  2. B  3. C" even without header
  if (keySectionStart === -1) {
    let trailingKeyRows = 0;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 15); i--) {
      const line = lines[i].trim();
      if (!line) continue;
      const pairs = [...line.matchAll(/(?:^|\s)(\d{1,3})\s*[.):\-]\s*([A-E](?:\s*,\s*[A-E])*|Benar|Salah)\b/gi)];
      if (pairs.length >= 2 || (/^\d{1,3}\s*[.):\-]\s*([A-E]|Benar|Salah)\s*$/i.test(line))) {
        trailingKeyRows++;
        keySectionStart = i;
      } else {
        break;
      }
    }
    if (trailingKeyRows < 2) {
      keySectionStart = -1;
    }
  }

  if (keySectionStart === -1) {
    return { bodyLines: lines, bottomKeys };
  }

  const keyLines = lines.slice(keySectionStart);
  for (const line of keyLines) {
    const trimmed = line.trim();
    if (!trimmed || /^(kunci\s*jawaban|kunci|jawaban\s*benar|answer\s*key)\s*:?\s*$/i.test(trimmed)) {
      continue;
    }
    const multiPairMatches = [
      ...trimmed.matchAll(
        /(?:^|\s)(\d{1,3})\s*[.):\-]\s*([A-E](?:\s*[,&]\s*[A-E])*|Benar|Salah|True|False)(?=\s+\d{1,3}\s*[.):\-]|\s*$)/gi
      ),
    ];
    if (multiPairMatches.length >= 2) {
      for (const m of multiPairMatches) {
        const num = parseInt(m[1], 10);
        if (!Number.isNaN(num)) bottomKeys.set(num, m[2].trim());
      }
    } else {
      const singleLineMatch = trimmed.match(/^(\d{1,3})\s*[.):\-]\s*(.+)$/);
      if (singleLineMatch) {
        const num = parseInt(singleLineMatch[1], 10);
        if (!Number.isNaN(num)) {
          bottomKeys.set(num, singleLineMatch[2].trim());
        }
      }
    }
  }

  return {
    bodyLines: lines.slice(0, keySectionStart),
    bottomKeys,
  };
}

function detectExplicitType(text: string): { tipe: QuestionType | null; stripped: string } {
  let stripped = text;
  const tagMatch = text.match(/^\s*\[?\s*(PG\s*Kompleks|PGK|Pilihan\s*Ganda\s*Kompleks|Pilihan\s*Ganda|PG|Benar\s*\/\s*Salah|B\/S|True\s*\/\s*False|Menjodohkan|Matching|Isian\s*Singkat|Isian|Esai|Uraian)\s*\]?\s*[:\-]?\s*/i);
  if (tagMatch) {
    const raw = tagMatch[1].toLowerCase().replace(/\s+/g, ' ');
    stripped = text.slice(tagMatch[0].length).trim();
    if (raw.includes('kompleks') || raw === 'pgk') return { tipe: 'PG_KOMPLEKS', stripped };
    if (raw === 'pg' || raw === 'pilihan ganda') return { tipe: 'PG', stripped };
    if (raw.includes('benar') || raw === 'b/s' || raw.includes('true')) return { tipe: 'BENAR_SALAH', stripped };
    if (raw.includes('menjodohkan') || raw === 'matching') return { tipe: 'MENJODOHKAN', stripped };
    if (raw.includes('isian')) return { tipe: 'ISIAN', stripped };
    if (raw.includes('esai') || raw.includes('uraian')) return { tipe: 'URAIAN', stripped };
  }
  return { tipe: null, stripped };
}

function splitMessyTextIntoBlocks(rawText: string): {
  blocks: { num: number; text: string }[];
  bottomKeys: Map<number, string>;
} {
  const cleaned = cleanText(rawText);
  if (!cleaned) return { blocks: [], bottomKeys: new Map() };

  const allLines = cleaned.split('\n');
  const { bodyLines, bottomKeys } = parseBottomAnswerKeyBlock(allLines);

  const blocks: { num: number; text: string }[] = [];
  let currentNum = 0;
  let hasNumberedStart = false;
  let currentLines: string[] = [];

  const questionStartRe = /^\s*(?:Soal\s*No\.?\s*|Soal\s*|No\.?\s*|#)?(\d{1,3})\s*(?:[.)\]:]|(?=\s+[A-Z\u00C0-\u024F\d"'(]))/i;
  const optionLineRe = /^\s*(?:[*✓✔☑√]+\s*)?(?:\[?[A-Ea-e]\]?|\([A-Ea-e]\)|[A-Ea-e][.)\]])(?:\s+|$)/;

  const flush = () => {
    const joined = currentLines.join('\n').trim();
    if (joined) {
      blocks.push({ num: currentNum || blocks.length + 1, text: joined });
    }
    currentLines = [];
  };

  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      if (currentLines.length > 0) {
        currentLines.push('');
      }
      continue;
    }

    const qMatch = !optionLineRe.test(trimmed) ? trimmed.match(questionStartRe) : null;
    // Avoid mistaking "1. Jakarta" inside a matching block as a new question if current block has [Menjodohkan]
    const currentJoined = currentLines.join('\n');
    const isInsideMatching = /\[?\s*menjodohkan\s*\]?/i.test(currentJoined) && /->|=>|=|\|/.test(trimmed);

    if (qMatch && !isInsideMatching) {
      const candidateNum = parseInt(qMatch[1], 10);
      // Confirm it is either sequential or has explicit punctuation like "1." / "1)" / "Soal 1:"
      const hasExplicitPunct = /^\s*(?:Soal\s*No\.?\s*|Soal\s*|No\.?\s*|#)?\d{1,3}\s*[.)\]:]/i.test(trimmed);
      if (hasExplicitPunct && candidateNum >= 1 && candidateNum <= 500) {
        flush();
        currentNum = candidateNum;
        hasNumberedStart = true;
        const remainder = trimmed.replace(/^\s*(?:Soal\s*No\.?\s*|Soal\s*|No\.?\s*|#)?\d{1,3}\s*[.)\]:]\s*/i, '').trim();
        currentLines.push(remainder);
        continue;
      }
    }

    currentLines.push(line);
  }
  flush();

  // Fallback: only if NO numbered question markers were detected at all, split by double blank lines
  if (!hasNumberedStart && blocks.length <= 1 && cleaned.includes('\n\n')) {
    const paraBlocks = bodyLines
      .join('\n')
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (paraBlocks.length > 1) {
      return {
        blocks: paraBlocks.map((text, idx) => ({ num: idx + 1, text })),
        bottomKeys,
      };
    }
  }

  return { blocks, bottomKeys };
}

function parseSingleQuestionBlock(
  blockText: string,
  questionNumber: number,
  bottomKeys: Map<number, string>,
  embeddedImages: string[] = [],
  embeddedTables: string[] = []
): ParsedQuestionDraft {
  const notes: string[] = [];
  let working = cleanText(blockText);

  // Extract inline table placeholders [[TABLE_N]] if present, marking their lines so they are never treated as matching pairs
  const resolvedTables: string[] = [];
  const tableLineSet = new Set<string>();
  working = working.replace(/\[\[TABLE_(\d+)\]\]/g, (_full, idxStr: string) => {
    const idx = parseInt(idxStr, 10);
    const tblHtml = embeddedTables[idx];
    if (tblHtml) {
      resolvedTables.push(sanitizeRichHtml(tblHtml));
      const tblPlain = extractPlainTextFromHtml(tblHtml);
      tblPlain
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .forEach((l) => tableLineSet.add(l));
      return tblPlain ? `\n${tblPlain}\n` : '';
    }
    return '';
  });

  // Extract inline image placeholder [[IMG_0]] if present
  let gambarUrl: string | undefined;
  const imgTokenMatch = working.match(/\[\[IMG_(\d+)\]\]/);
  if (imgTokenMatch) {
    const idx = parseInt(imgTokenMatch[1], 10);
    if (embeddedImages[idx]) {
      gambarUrl = embeddedImages[idx];
    }
    working = working.replace(/\[\[IMG_\d+\]\]/g, '').trim();
  }

  const { tipe: explicitType, stripped } = detectExplicitType(working);
  working = stripped;

  // Extract Pembahasan if present
  let pembahasan: string | undefined;
  const pembMatch = working.match(/(?:^|\n)\s*(?:Pembahasan|Penjelasan)\s*[:\-]\s*([\s\S]+)$/i);
  if (pembMatch) {
    pembahasan = pembMatch[1].trim();
    working = working.slice(0, pembMatch.index).trim();
  }

  // Extract inline Kunci / Jawaban
  let rawKeyFromBlock: string | null = null;
  const keyLineMatch = working.match(/(?:^|\n)\s*(?:Kunci\s*Jawaban|Kunci|Jawaban\s*Benar|Jawaban|KJ|Key|Ans)\s*[:\-]\s*([^\n]+)(?:\n|$)/i);
  if (keyLineMatch) {
    rawKeyFromBlock = keyLineMatch[1].trim();
    working = (working.slice(0, keyLineMatch.index) + '\n' + working.slice((keyLineMatch.index ?? 0) + keyLineMatch[0].length)).trim();
  }

  // Extract Bobot if specified
  let bobot = 1;
  const bobotMatch = working.match(/(?:^|\n)\s*(?:Bobot|Skor|Poin)\s*[:\-]\s*(\d+(?:\.\d+)?)/i);
  if (bobotMatch) {
    bobot = Math.max(1, parseFloat(bobotMatch[1]));
    working = (working.slice(0, bobotMatch.index) + '\n' + working.slice((bobotMatch.index ?? 0) + bobotMatch[0].length)).trim();
  }

  const lines = working.split('\n').map((l) => l.trim()).filter(Boolean);
  const opsi: Partial<Record<OptionLetter, string>> = {};
  const questionLines: string[] = [];
  const starredKeys: OptionLetter[] = [];
  const matchingPairs: MatchingPair[] = [];

  // Pre-split inline options on the same line like "A. Satu   B. Dua   C. Tiga"
  const expandedLines: string[] = [];
  for (const line of lines) {
    const inlineOptSplit = line.replace(/\s{2,}(?=(?:[*✓✔☑√]+\s*)?(?:\([A-Ea-e]\)|[A-Ea-e][.)\]])\s+)/g, '\n');
    expandedLines.push(...inlineOptSplit.split('\n').map((s) => s.trim()).filter(Boolean));
  }

  const optPattern = /^(?:([*✓✔☑√]+)\s*|(\[x\]|\[✓\]|\[√\]|\[\[CORRECT\]\])\s*)?(?:\(([A-Ea-e])\)|\[([A-Ea-e])\]|([A-Ea-e])[.)\]])\s*(.*)$/;
  let inOptions = false;

  for (const line of expandedLines) {
    // Check matching pair lines if explicit matching or arrow syntax (never treat embedded HTML table rows as pairs)
    if (
      !tableLineSet.has(line) &&
      (explicitType === 'MENJODOHKAN' ||
        (!inOptions && /(.+?)\s*(?:->|=>|<->|\|)\s*(.+)/.test(line) && !optPattern.test(line)))
    ) {
      const pairMatch = line.match(/^(?:\d+[.)]\s*)?(.+?)\s*(?:->|=>|<->|=|\|)\s*(.+)$/);
      if (pairMatch && !/^https?:/i.test(line)) {
        matchingPairs.push({
          id: uid('pair'),
          kiri: pairMatch[1].trim(),
          kanan: pairMatch[2].trim(),
        });
        continue;
      }
    }

    const optMatch = line.match(optPattern);
    if (optMatch) {
      inOptions = true;
      const prefixStar = Boolean(optMatch[1] || optMatch[2]);
      const letter = normalizeLetter(optMatch[3] || optMatch[4] || optMatch[5] || '');
      let optText = (optMatch[6] || '').trim();

      // Check bold HTML marker or trailing * / (Benar) / [KUNCI]
      let markedCorrect = prefixStar;
      if (/\*\*\s*$/.test(optText) || /\*$/.test(optText) || /\((?:benar|kunci)\)\s*$/i.test(optText) || /\[(?:kunci|benar)\]\s*$/i.test(optText) || /\[\[CORRECT\]\]/i.test(optText)) {
        markedCorrect = true;
        optText = optText
          .replace(/\[\[CORRECT\]\]/gi, '')
          .replace(/\s*\*+$/g, '')
          .replace(/\s*\((?:benar|kunci)\)\s*$/i, '')
          .replace(/\s*\[(?:kunci|benar)\]\s*$/i, '')
          .trim();
      }
      if (/^\[\[CORRECT\]\]/.test(optText)) {
        markedCorrect = true;
        optText = optText.replace(/^\[\[CORRECT\]\]/i, '').trim();
      }

      if (letter) {
        opsi[letter] = optText;
        if (markedCorrect && !starredKeys.includes(letter)) {
          starredKeys.push(letter);
        }
      }
    } else if (!inOptions) {
      questionLines.push(line);
    } else {
      // Continuation of last option
      const keys = Object.keys(opsi) as OptionLetter[];
      const lastKey = keys[keys.length - 1];
      if (lastKey) {
        opsi[lastKey] = `${opsi[lastKey]} ${line}`.trim();
      }
    }
  }

  const pertanyaan = questionLines.join('\n').trim() || working;
  const effectiveRawKey = rawKeyFromBlock ?? bottomKeys.get(questionNumber) ?? null;

  let pertanyaanHtml: string | undefined;
  if (resolvedTables.length > 0) {
    const introParagraphs = questionLines
      .filter((ql) => !resolvedTables.some((t) => extractPlainTextFromHtml(t).includes(ql)))
      .map((ql) => `<p>${escapeHtmlText(ql)}</p>`)
      .join('');
    pertanyaanHtml = sanitizeRichHtml(`${introParagraphs}${resolvedTables.join('')}`);
  }

  // Determine QuestionType
  let tipe: QuestionType = explicitType ?? 'PG';
  const optionCount = Object.keys(opsi).length;

  if (!explicitType) {
    if (matchingPairs.length >= 2) {
      tipe = 'MENJODOHKAN';
    } else if (optionCount >= 2) {
      if (
        starredKeys.length > 1 ||
        (effectiveRawKey && /[A-E]\s*[,&+/]\s*[A-E]/i.test(effectiveRawKey)) ||
        /pilih\s+lebih\s+dari\s+satu|jawaban\s+lebih\s+dari\s+satu/i.test(pertanyaan)
      ) {
        tipe = 'PG_KOMPLEKS';
      } else {
        tipe = 'PG';
      }
    } else if (
      /^(?:benar|salah|true|false)$/i.test(effectiveRawKey || '') ||
      /\b(?:benar\s*\/\s*salah|true\s*\/\s*false)\b/i.test(pertanyaan)
    ) {
      tipe = 'BENAR_SALAH';
    } else if (effectiveRawKey && effectiveRawKey.length <= 45) {
      tipe = 'ISIAN';
    } else {
      tipe = 'URAIAN';
    }
  }

  const question: QuestionItem = {
    id: uid('q'),
    tipe,
    pertanyaan,
    ...(pertanyaanHtml ? { pertanyaanHtml } : {}),
    bobot,
    ...(gambarUrl ? { gambarUrl } : {}),
    ...(pembahasan ? { pembahasan } : {}),
  };

  let status: ParsedQuestionDraft['status'] = 'valid';

  if (tipe === 'PG') {
    question.opsi = opsi;
    const keyCandidates = effectiveRawKey
      ? [...effectiveRawKey.toUpperCase().matchAll(/\b([A-E])\b/g)].map((m) => m[1] as OptionLetter)
      : [];
    const chosenKey = starredKeys[0] ?? keyCandidates[0];
    if (chosenKey) {
      question.kunciPG = chosenKey;
    } else {
      status = 'needs_key';
      notes.push('Kunci jawaban PG belum terdeteksi — pilih A–E di pratinjau.');
    }
    if (optionCount < 2) {
      status = 'warning';
      notes.push('Jumlah opsi kurang dari 2.');
    }
  } else if (tipe === 'PG_KOMPLEKS') {
    question.opsi = opsi;
    const keyCandidates = effectiveRawKey
      ? [...effectiveRawKey.toUpperCase().matchAll(/\b([A-E])\b/g)].map((m) => m[1] as OptionLetter)
      : [];
    const combined = Array.from(new Set([...starredKeys, ...keyCandidates]));
    if (combined.length > 0) {
      question.kunciKompleks = combined;
    } else {
      status = 'needs_key';
      notes.push('Kunci PG Kompleks belum terdeteksi.');
    }
  } else if (tipe === 'BENAR_SALAH') {
    const raw = (effectiveRawKey || '').toUpperCase();
    if (raw.includes('BENAR') || raw === 'B' || raw.includes('TRUE')) {
      question.kunciBenarSalah = 'BENAR';
    } else if (raw.includes('SALAH') || raw === 'S' || raw.includes('FALSE')) {
      question.kunciBenarSalah = 'SALAH';
    } else {
      status = 'needs_key';
      notes.push('Pilih kunci Benar atau Salah.');
    }
  } else if (tipe === 'MENJODOHKAN') {
    question.pasangan = matchingPairs;
    if (matchingPairs.length < 2) {
      status = 'needs_key';
      notes.push('Tambahkan minimal 2 pasangan menjodohkan.');
    }
  } else if (tipe === 'ISIAN') {
    if (effectiveRawKey) {
      question.kunciIsian = effectiveRawKey
        .split(/\s*[;|/]\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      question.kunciIsian = [];
      status = 'needs_key';
      notes.push('Jawaban singkat acuan belum diisi.');
    }
  } else if (tipe === 'URAIAN') {
    if (effectiveRawKey) {
      question.rubrikUraian = effectiveRawKey;
    }
  }

  return {
    tempId: question.id,
    question,
    status,
    notes,
  };
}

/**
 * Intelligent Local NLP/Pattern Parser for free-form pasted text from Word, PDF, Google Docs, or WhatsApp.
 */
export function parseRawTextToQuestions(
  rawText: string,
  embeddedImages: string[] = [],
  embeddedTables: string[] = []
): ParsedQuestionDraft[] {
  const { blocks, bottomKeys } = splitMessyTextIntoBlocks(rawText);
  return blocks.map((block) =>
    parseSingleQuestionBlock(block.text, block.num, bottomKeys, embeddedImages, embeddedTables)
  );
}

/**
 * Converts HTML produced by mammoth.js (from .docx) into structured text while preserving
 * embedded images, green/bold answer hints, and Word tables!
 */
export function parseDocxHtmlToQuestions(html: string): ParsedQuestionDraft[] {
  const embeddedImages: string[] = [];
  let processed = html.replace(/<img\b[^>]*src=["']([^"']+)["'][^>]*>/gi, (_full, src: string) => {
    const idx = embeddedImages.length;
    embeddedImages.push(src);
    return ` [[IMG_${idx}]] `;
  });

  // Detect highlighted/green text or bold option markers inside Word paragraphs
  processed = processed.replace(
    /<(?:span|font)[^>]*style=["'][^"']*color\s*:\s*(?:#008000|#059669|#047857|#16a34a|green|rgb\(\s*0\s*,\s*128)[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|font)>/gi,
    (_m, inner: string) => `[[CORRECT]] ${inner}`
  );

  // Extract tables cleanly if Word template uses tabular question spreadsheets
  if (/<table\b/i.test(processed)) {
    const tableDrafts = tryParseHtmlTables(processed, embeddedImages);
    if (tableDrafts.length > 0) {
      return tableDrafts;
    }
  }

  // Otherwise preserve inline data tables inside individual questions
  const embeddedTables: string[] = [];
  processed = processed.replace(/<table\b[\s\S]*?<\/table>/gi, (tableMatch) => {
    const idx = embeddedTables.length;
    embeddedTables.push(sanitizeRichHtml(tableMatch));
    return `\n[[TABLE_${idx}]]\n`;
  });

  // Convert block tags to newlines and strip remaining HTML tags
  const plain = processed
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  return parseRawTextToQuestions(plain, embeddedImages, embeddedTables);
}

function stripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

function tryParseHtmlTables(html: string, embeddedImages: string[]): ParsedQuestionDraft[] {
  const rowMatches = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (rowMatches.length < 2) return [];

  const rows: string[][] = rowMatches.map((r) =>
    [...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1]))
  );

  const header = rows[0].map((h) => h.toLowerCase().trim());
  const hasQuestionCol = header.some((h) => h.includes('pertanyaan') || h.includes('soal'));
  if (!hasQuestionCol) return [];

  const records: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.every((cell) => !cell)) continue;
    const obj: Record<string, string> = {};
    header.forEach((key, idx) => {
      obj[key] = row[idx] ?? '';
    });
    records.push(obj);
  }

  return parseRecordsToQuestions(records, embeddedImages);
}

/**
 * Parses tabular rows (from CSV, Excel .xlsx, or Word tables) into validated question drafts.
 */
export function parseRecordsToQuestions(
  records: Record<string, unknown>[],
  embeddedImages: string[] = []
): ParsedQuestionDraft[] {
  const drafts: ParsedQuestionDraft[] = [];

  for (const rawRow of records) {
    const norm: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      norm[k.toLowerCase().trim().replace(/\s+/g, '_')] = String(v ?? '').trim();
    }

    let pertanyaan =
      norm.pertanyaan ||
      norm.soal ||
      norm.teks_soal ||
      norm.question ||
      '';
    if (!pertanyaan) continue;

    let gambarUrl: string | undefined;
    const imgMatch = pertanyaan.match(/\[\[IMG_(\d+)\]\]/);
    if (imgMatch) {
      const idx = parseInt(imgMatch[1], 10);
      if (embeddedImages[idx]) gambarUrl = embeddedImages[idx];
      pertanyaan = pertanyaan.replace(/\[\[IMG_\d+\]\]/g, '').trim();
    }

    const rawTipe = (norm.tipe || norm.jenis || norm.type || 'PG').toUpperCase();
    let tipe: QuestionType = 'PG';
    if (rawTipe.includes('KOMPLEKS') || rawTipe === 'PGK') tipe = 'PG_KOMPLEKS';
    else if (rawTipe.includes('BENAR') || rawTipe === 'B/S' || rawTipe === 'BS') tipe = 'BENAR_SALAH';
    else if (rawTipe.includes('JODOH') || rawTipe === 'MATCHING') tipe = 'MENJODOHKAN';
    else if (rawTipe.includes('ISIAN')) tipe = 'ISIAN';
    else if (rawTipe.includes('URAIAN') || rawTipe.includes('ESAI')) tipe = 'URAIAN';

    const opsi: Partial<Record<OptionLetter, string>> = {};
    const a = norm.opsi_a || norm.a || norm.pilihan_a || '';
    const b = norm.opsi_b || norm.b || norm.pilihan_b || '';
    const c = norm.opsi_c || norm.c || norm.pilihan_c || '';
    const d = norm.opsi_d || norm.d || norm.pilihan_d || '';
    const e = norm.opsi_e || norm.e || norm.pilihan_e || '';
    if (a) opsi.A = a;
    if (b) opsi.B = b;
    if (c) opsi.C = c;
    if (d) opsi.D = d;
    if (e) opsi.E = e;

    const rawKunci = (norm.kunci || norm.kunci_jawaban || norm.jawaban || norm.key || '').trim();
    const bobot = Math.max(1, parseFloat(norm.bobot || norm.skor || '1') || 1);
    const pembahasan = norm.pembahasan || norm.penjelasan || undefined;

    const item: QuestionItem = {
      id: uid('q'),
      tipe,
      pertanyaan,
      bobot,
      ...(gambarUrl ? { gambarUrl } : {}),
      ...(pembahasan ? { pembahasan } : {}),
    };

    const notes: string[] = [];
    let status: ParsedQuestionDraft['status'] = 'valid';

    if (tipe === 'PG') {
      item.opsi = opsi;
      const letter = normalizeLetter(rawKunci.replace(/[^A-Ea-e]/g, '').slice(0, 1));
      if (letter) item.kunciPG = letter;
      else {
        status = 'needs_key';
        notes.push('Kolom kunci jawaban PG kosong atau tidak valid.');
      }
      if (Object.keys(opsi).length < 2) {
        status = 'warning';
        notes.push('Minimal harus ada 2 opsi jawaban.');
      }
    } else if (tipe === 'PG_KOMPLEKS') {
      item.opsi = opsi;
      const letters = [...rawKunci.toUpperCase().matchAll(/[A-E]/g)].map((m) => m[0] as OptionLetter);
      if (letters.length > 0) item.kunciKompleks = Array.from(new Set(letters));
      else {
        status = 'needs_key';
        notes.push('Isi kunci PG Kompleks misal: A, C');
      }
    } else if (tipe === 'BENAR_SALAH') {
      const upper = rawKunci.toUpperCase();
      if (upper.includes('BENAR') || upper === 'B' || upper === 'TRUE') item.kunciBenarSalah = 'BENAR';
      else if (upper.includes('SALAH') || upper === 'S' || upper === 'FALSE') item.kunciBenarSalah = 'SALAH';
      else {
        status = 'needs_key';
        notes.push('Kunci harus Benar atau Salah.');
      }
    } else if (tipe === 'MENJODOHKAN') {
      const rawPairs = (norm.pasangan || rawKunci || '').split(/\s*[;\n]\s*/).filter(Boolean);
      const pairs: MatchingPair[] = [];
      for (const p of rawPairs) {
        const m = p.match(/^(.+?)\s*(?:->|=>|=|\|)\s*(.+)$/);
        if (m) pairs.push({ id: uid('pair'), kiri: m[1].trim(), kanan: m[2].trim() });
      }
      item.pasangan = pairs;
      if (pairs.length < 2) {
        status = 'needs_key';
        notes.push('Format pasangan: Kiri1->Kanan1; Kiri2->Kanan2');
      }
    } else if (tipe === 'ISIAN') {
      if (rawKunci) {
        item.kunciIsian = rawKunci.split(/\s*[;|/]\s*/).map((s) => s.trim()).filter(Boolean);
      } else {
        item.kunciIsian = [];
        status = 'needs_key';
        notes.push('Tambahkan jawaban singkat acuan.');
      }
    } else if (tipe === 'URAIAN') {
      item.rubrikUraian = rawKunci || undefined;
    }

    drafts.push({
      tempId: item.id,
      question: item,
      status,
      notes,
    });
  }

  return drafts;
}

/**
 * Optional online/local AI refinement wrapper with zero-failure auto-fallback to local Intelligent Parser.
 */
export async function smartParseWithAutoFallback(
  rawText: string,
  optionalEndpointUrl?: string
): Promise<{ drafts: ParsedQuestionDraft[]; engineUsed: 'local-nlp' | 'remote-ai-fallback-local' }> {
  const localDrafts = parseRawTextToQuestions(rawText);

  if (!optionalEndpointUrl) {
    return { drafts: localDrafts, engineUsed: 'local-nlp' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(optionalEndpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: rawText }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('Remote endpoint unavailable');
    const data = await res.json();
    if (Array.isArray(data?.questions) && data.questions.length > 0) {
      return { drafts: parseRecordsToQuestions(data.questions), engineUsed: 'local-nlp' };
    }
  } catch {
    // Guaranteed auto-fallback to local parser without ever failing
  }

  return { drafts: localDrafts, engineUsed: 'remote-ai-fallback-local' };
}
