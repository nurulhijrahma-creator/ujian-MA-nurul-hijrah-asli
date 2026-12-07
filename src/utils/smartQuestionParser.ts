import {
  escapeHtmlText,
  extractPlainTextFromHtml,
  isSafeMediaUrl,
  normalizeImageDataUrlMime,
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

function extractImagesAndCleanText(
  input: string,
  embeddedImages: string[]
): { images: string[]; cleanedText: string } {
  const images: string[] = [];
  let working = input.replace(/\[\[IMG_(\d+)\]\]/g, (_full, idxStr: string) => {
    const idx = parseInt(idxStr, 10);
    const raw = embeddedImages[idx];
    if (raw) {
      const normalized = normalizeImageDataUrlMime(raw);
      if (isSafeMediaUrl(normalized)) {
        images.push(normalized);
      }
    }
    return ' ';
  });

  // Also detect standalone/inline data:image or direct image URL strings (e.g., from CSV/Excel cells)
  const directDataUrlRe = /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+/gi;
  working = working.replace(directDataUrlRe, (rawUrl) => {
    const normalized = normalizeImageDataUrlMime(rawUrl.replace(/\s+/g, ''));
    if (isSafeMediaUrl(normalized)) {
      images.push(normalized);
      return ' ';
    }
    return rawUrl;
  });

  const cleanedText = working.replace(/[ \t]{2,}/g, ' ').trim();
  return { images, cleanedText };
}

function resolveImageSourceCandidate(
  candidate: string,
  embeddedImages: string[]
): string | undefined {
  const trimmed = candidate.trim();
  if (!trimmed) return undefined;
  const tokenMatch = trimmed.match(/\[\[IMG_(\d+)\]\]/);
  if (tokenMatch) {
    const idx = parseInt(tokenMatch[1], 10);
    const src = embeddedImages[idx];
    if (src) {
      const normalized = normalizeImageDataUrlMime(src);
      return isSafeMediaUrl(normalized) ? normalized : undefined;
    }
  }
  const normalized = normalizeImageDataUrlMime(trimmed);
  return isSafeMediaUrl(normalized) ? normalized : undefined;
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
      const pairs = [
        ...line.matchAll(
          /(?:^|\s)(\d{1,3})\s*[.):\-]\s*([A-E](?:\s*,\s*[A-E])*|Benar|Salah)\b/gi
        ),
      ];
      if (pairs.length >= 2 || /^\d{1,3}\s*[.):\-]\s*([A-E]|Benar|Salah)\s*$/i.test(line)) {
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
  const tagMatch = text.match(
    /^\s*\[?\s*(PG\s*Kompleks|PGK|Pilihan\s*Ganda\s*Kompleks|Pilihan\s*Ganda|PG|Benar\s*\/\s*Salah|B\/S|True\s*\/\s*False|Menjodohkan|Matching|Isian\s*Singkat|Isian|Esai|Uraian)\s*\]?\s*[:\-]?\s*/i
  );
  if (tagMatch) {
    const raw = tagMatch[1].toLowerCase().replace(/\s+/g, ' ');
    stripped = text.slice(tagMatch[0].length).trim();
    if (raw.includes('kompleks') || raw === 'pgk') return { tipe: 'PG_KOMPLEKS', stripped };
    if (raw === 'pg' || raw === 'pilihan ganda') return { tipe: 'PG', stripped };
    if (raw.includes('benar') || raw === 'b/s' || raw.includes('true')) {
      return { tipe: 'BENAR_SALAH', stripped };
    }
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

  const questionStartRe =
    /^\s*(?:Soal\s*No\.?\s*|Soal\s*|No\.?\s*|#)?(\d{1,3})\s*(?:[.)\]:]|(?=\s+[A-Z\u00C0-\u024F\d"'(]))/i;
  const optionLineRe =
    /^\s*(?:[*✓✔☑√]+\s*)?(?:\[?[A-Ea-e]\]?|\([A-Ea-e]\)|[A-Ea-e][.)\]])(?:\s+|$)/;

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
    const currentJoined = currentLines.join('\n');
    const isInsideMatching =
      /\[?\s*menjodohkan\s*\]?/i.test(currentJoined) && /->|=>|=|\|/.test(trimmed);

    if (qMatch && !isInsideMatching) {
      const candidateNum = parseInt(qMatch[1], 10);
      const hasExplicitPunct =
        /^\s*(?:Soal\s*No\.?\s*|Soal\s*|No\.?\s*|#)?\d{1,3}\s*[.)\]:]/i.test(trimmed);
      if (hasExplicitPunct && candidateNum >= 1 && candidateNum <= 500) {
        flush();
        currentNum = candidateNum;
        hasNumberedStart = true;
        const remainder = trimmed
          .replace(/^\s*(?:Soal\s*No\.?\s*|Soal\s*|No\.?\s*|#)?\d{1,3}\s*[.)\]:]\s*/i, '')
          .trim();
        currentLines.push(remainder);
        continue;
      }
    }

    currentLines.push(line);
  }
  flush();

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

function restoreImageTokensInHtml(html: string, embeddedImages: string[]): string {
  return html.replace(/\[\[IMG_(\d+)\]\]/g, (_full, idxStr: string) => {
    const idx = parseInt(idxStr, 10);
    const raw = embeddedImages[idx];
    if (!raw) return '';
    const normalized = normalizeImageDataUrlMime(raw);
    if (!isSafeMediaUrl(normalized)) return '';
    return `<img src="${normalized.replace(/"/g, '&quot;')}" alt="Gambar tabel" />`;
  });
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

  // Resolve inline table placeholders [[TABLE_N]] while restoring any embedded images inside table cells
  const resolvedTableMap = new Map<number, string>();
  const resolvedTables: string[] = [];
  const tableLineSet = new Set<string>();
  working = working.replace(/\[\[TABLE_(\d+)\]\]/g, (full, idxStr: string) => {
    const idx = parseInt(idxStr, 10);
    const rawTblHtml = embeddedTables[idx];
    if (rawTblHtml) {
      const restoredTblHtml = sanitizeRichHtml(restoreImageTokensInHtml(rawTblHtml, embeddedImages));
      resolvedTableMap.set(idx, restoredTblHtml);
      resolvedTables.push(restoredTblHtml);
      const tblPlain = extractPlainTextFromHtml(restoredTblHtml);
      tblPlain
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .forEach((l) => tableLineSet.add(l));
      return `\n${full}\n`;
    }
    return '';
  });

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
  const keyLineMatch = working.match(
    /(?:^|\n)\s*(?:Kunci\s*Jawaban|Kunci|Jawaban\s*Benar|Jawaban|KJ|Key|Ans)\s*[:\-]\s*([^\n]+)(?:\n|$)/i
  );
  if (keyLineMatch) {
    rawKeyFromBlock = keyLineMatch[1].trim();
    working = (
      working.slice(0, keyLineMatch.index) +
      '\n' +
      working.slice((keyLineMatch.index ?? 0) + keyLineMatch[0].length)
    ).trim();
  }

  // Extract Bobot if specified
  let bobot = 1;
  const bobotMatch = working.match(/(?:^|\n)\s*(?:Bobot|Skor|Poin)\s*[:\-]\s*(\d+(?:\.\d+)?)/i);
  if (bobotMatch) {
    bobot = Math.max(1, parseFloat(bobotMatch[1]));
    working = (
      working.slice(0, bobotMatch.index) +
      '\n' +
      working.slice((bobotMatch.index ?? 0) + bobotMatch[0].length)
    ).trim();
  }

  const lines = working
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const opsi: Partial<Record<OptionLetter, string>> = {};
  const opsiImages: Partial<Record<OptionLetter, string>> = {};
  const questionRawLines: string[] = [];
  const starredKeys: OptionLetter[] = [];
  const matchingPairs: MatchingPair[] = [];

  // Pre-split inline options on the same line: "A. Satu   B. Dua" or "A. [[IMG_1]] B. [[IMG_2]]"
  const expandedLines: string[] = [];
  for (const line of lines) {
    const inlineOptSplit = line
      .replace(
        /\s{2,}(?=(?:[*✓✔☑√]+\s*)?(?:\([A-Ea-e]\)|\[[A-Ea-e]\]|[A-Ea-e][.)\]])(?:\s+|$))/g,
        '\n'
      )
      .replace(
        /(\[\[IMG_\d+\]\])\s+(?=(?:[*✓✔☑√]+\s*|\[?\[?CORRECT\]?\]?\s*)?(?:\([A-Ea-e]\)|\[[A-Ea-e]\]|[A-Ea-e][.)\]])(?:\s+|$))/g,
        '$1\n'
      );
    expandedLines.push(
      ...inlineOptSplit
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  const optPattern =
    /^(?:([*✓✔☑√]+)\s*|(\[x\]|\[✓\]|\[√\]|\[\[CORRECT\]\])\s*)?(?:\(([A-Ea-e])\)|\[([A-Ea-e])\]|([A-Ea-e])[.)\]])\s*(.*)$/;
  let inOptions = false;
  let lastOptionLetter: OptionLetter | null = null;

  for (const line of expandedLines) {
    const tablePlaceholderMatch = line.match(/^\[\[TABLE_(\d+)\]\]$/);
    if (tablePlaceholderMatch) {
      if (!inOptions) {
        questionRawLines.push(line);
      }
      continue;
    }

    // Check matching pair lines if explicit matching or arrow syntax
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
      let rawOptText = (optMatch[6] || '').trim();

      let markedCorrect = prefixStar;
      if (
        /\*\*\s*$/.test(rawOptText) ||
        /\*$/.test(rawOptText) ||
        /\((?:benar|kunci)\)\s*$/i.test(rawOptText) ||
        /\[(?:kunci|benar)\]\s*$/i.test(rawOptText) ||
        /\[\[CORRECT\]\]/i.test(rawOptText)
      ) {
        markedCorrect = true;
        rawOptText = rawOptText
          .replace(/\[\[CORRECT\]\]/gi, '')
          .replace(/\s*\*+$/g, '')
          .replace(/\s*\((?:benar|kunci)\)\s*$/i, '')
          .replace(/\s*\[(?:kunci|benar)\]\s*$/i, '')
          .trim();
      }
      if (/^\[\[CORRECT\]\]/i.test(rawOptText)) {
        markedCorrect = true;
        rawOptText = rawOptText.replace(/^\[\[CORRECT\]\]/i, '').trim();
      }

      if (letter) {
        lastOptionLetter = letter;
        const { images: optImgs, cleanedText: optText } = extractImagesAndCleanText(
          rawOptText,
          embeddedImages
        );
        if (optImgs.length > 0 && !opsiImages[letter]) {
          opsiImages[letter] = optImgs[0];
        }
        opsi[letter] = optText;
        if (markedCorrect && !starredKeys.includes(letter)) {
          starredKeys.push(letter);
        }
      }
    } else if (!inOptions) {
      questionRawLines.push(line);
    } else if (lastOptionLetter) {
      // Continuation line of last option (could contain option text and/or an image right below "C.")
      let contLine = line;
      if (/\[\[CORRECT\]\]/i.test(contLine) || /\*\s*$/.test(contLine)) {
        if (!starredKeys.includes(lastOptionLetter)) {
          starredKeys.push(lastOptionLetter);
        }
        contLine = contLine
          .replace(/\[\[CORRECT\]\]/gi, '')
          .replace(/\s*\*+$/g, '')
          .trim();
      }
      const { images: contImgs, cleanedText: contText } = extractImagesAndCleanText(
        contLine,
        embeddedImages
      );
      if (contImgs.length > 0 && !opsiImages[lastOptionLetter]) {
        opsiImages[lastOptionLetter] = contImgs[0];
      }
      if (contText) {
        opsi[lastOptionLetter] = `${opsi[lastOptionLetter] ?? ''} ${contText}`.trim();
      }
    }
  }

  // Process stem text, stem primary image (gambarUrl), secondary stem images, and inline tables
  const stemImages: string[] = [];
  const cleanStemLines: string[] = [];
  const richParts: string[] = [];
  let usedPrimaryInGambarUrl = false;

  for (const rawLine of questionRawLines) {
    const tblMatch = rawLine.match(/^\[\[TABLE_(\d+)\]\]$/);
    if (tblMatch) {
      const tblHtml = resolvedTableMap.get(parseInt(tblMatch[1], 10));
      if (tblHtml) {
        const tblPlain = extractPlainTextFromHtml(tblHtml);
        if (tblPlain) cleanStemLines.push(tblPlain);
        richParts.push(tblHtml);
      }
      continue;
    }

    const { images: lineImages, cleanedText: cleanLine } = extractImagesAndCleanText(
      rawLine,
      embeddedImages
    );
    for (const imgUrl of lineImages) {
      stemImages.push(imgUrl);
      if (!usedPrimaryInGambarUrl) {
        usedPrimaryInGambarUrl = true;
      } else {
        // Preserve secondary stem images inline inside pertanyaanHtml without duplicating gambarUrl
        richParts.push(`<p><img src="${imgUrl.replace(/"/g, '&quot;')}" alt="Gambar soal" /></p>`);
      }
    }
    if (cleanLine) {
      cleanStemLines.push(cleanLine);
      richParts.push(`<p>${escapeHtmlText(cleanLine)}</p>`);
    }
  }

  const gambarUrl = stemImages[0];
  const hasSecondaryImages = stemImages.length > 1;
  const pertanyaan =
    cleanStemLines.join('\n').trim() || (gambarUrl || resolvedTables.length > 0 ? '[Soal Bergambar]' : '');

  let pertanyaanHtml: string | undefined;
  if (resolvedTables.length > 0 || hasSecondaryImages) {
    const combinedHtml = richParts.join('');
    if (combinedHtml) {
      pertanyaanHtml = sanitizeRichHtml(combinedHtml);
    }
  }

  const effectiveRawKey = rawKeyFromBlock ?? bottomKeys.get(questionNumber) ?? null;

  // Determine QuestionType & count options (text OR image)
  let tipe: QuestionType = explicitType ?? 'PG';
  const allOptionKeys = new Set<OptionLetter>([
    ...(Object.keys(opsi) as OptionLetter[]),
    ...(Object.keys(opsiImages) as OptionLetter[]),
  ]);
  const optionCount = allOptionKeys.size;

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
    if (Object.keys(opsiImages).length > 0) {
      question.opsiImages = opsiImages;
    }
    const keyCandidates = effectiveRawKey
      ? [...effectiveRawKey.toUpperCase().matchAll(/\b([A-E])\b/g)].map(
          (m) => m[1] as OptionLetter
        )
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
    if (Object.keys(opsiImages).length > 0) {
      question.opsiImages = opsiImages;
    }
    const keyCandidates = effectiveRawKey
      ? [...effectiveRawKey.toUpperCase().matchAll(/\b([A-E])\b/g)].map(
          (m) => m[1] as OptionLetter
        )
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

function stripTags(html: string): string {
  return html
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n')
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

function isLayoutQuestionTable(tableHtml: string): boolean {
  const plain = stripTags(tableHtml);
  const rows = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (rows.length === 0) return false;
  const cells = rows.map((r) =>
    [...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1]))
  );
  // Not a No|Jenis|Isi|Jawaban or Pertanyaan|Kunci table, AND contains question numbering + options or images
  if (cells.length >= 2) {
    const headerLower = cells[0].map((c) => c.toLowerCase().trim());
    if (isNoJenisIsiJawabanHeader(headerLower) || isSpreadsheetQuestionHeader(headerLower)) {
      return false;
    }
  }

  const hasNumberedCell = cells.some((row) => /^\d{1,3}[.)]?$/.test((row[0] ?? '').trim()));
  const hasOptionsOrImages =
    /(?:^|\n)\s*(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s*/m.test(plain) || /\[\[IMG_\d+\]\]/.test(tableHtml);
  return hasNumberedCell && hasOptionsOrImages;
}

function unwrapLayoutTable(tableHtml: string): string {
  const rows = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const paragraphs: string[] = [];

  for (const row of rows) {
    const rawCells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
      c[1].trim()
    );
    if (rawCells.length === 0) continue;

    // Combine number-only first column with the question cell: <td>1</td><td>...</td> -> <p>1. ...</p>
    const firstPlain = stripTags(rawCells[0]);
    if (rawCells.length >= 2 && /^\d{1,3}[.)]?$/.test(firstPlain)) {
      const numDigits = firstPlain.replace(/[.)]/g, '');
      const bodyCellHtml = rawCells.slice(1).join(' ');
      // If first block inside bodyCellHtml is a <p>, prepend number cleanly, otherwise wrap
      const withNum = bodyCellHtml.match(/^\s*<p\b[^>]*>/i)
        ? bodyCellHtml.replace(/^\s*<p\b[^>]*>/i, (tag) => `${tag}${numDigits}. `)
        : `<p>${numDigits}. ${bodyCellHtml}</p>`;
      paragraphs.push(withNum);
    } else {
      for (const cellHtml of rawCells) {
        if (cellHtml) paragraphs.push(`<p>${cellHtml}</p>`);
      }
    }
  }

  return paragraphs.join('\n');
}

function isNoJenisIsiJawabanHeader(
  headerCells: string[]
): { noIdx: number; jenisIdx: number; isiIdx: number; jawabanIdx: number; gambarIdx: number } | null {
  const normalized = headerCells.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const jenisIdx = normalized.findIndex((h) => h === 'jenis' || h === 'type' || h === 'kategori');
  const isiIdx = normalized.findIndex(
    (h) => h === 'isi' || h === 'konten' || h === 'teks' || h === 'pertanyaan' || h === 'soal'
  );
  if (jenisIdx === -1 || isiIdx === -1 || jenisIdx === isiIdx) return null;
  const noIdx = normalized.findIndex((h) => h === 'no' || h === 'nomor');
  const jawabanIdx = normalized.findIndex(
    (h) => h === 'jawaban' || h === 'kunci' || h === 'benar' || h === 'skor'
  );
  const gambarIdx = normalized.findIndex((h) => h === 'gambar' || h === 'image' || h === 'foto');
  return { noIdx, jenisIdx, isiIdx, jawabanIdx, gambarIdx };
}

function isSpreadsheetQuestionHeader(headerCells: string[]): boolean {
  const normalized = headerCells.map((h) => h.toLowerCase().trim());
  const hasQCol = normalized.some(
    (h) => h.includes('pertanyaan') || h.includes('teks_soal') || h.includes('question') || h === 'soal'
  );
  if (!hasQCol) return false;
  return normalized.some(
    (h) =>
      h.includes('kunci') ||
      h.includes('jawaban') ||
      h.includes('opsi_a') ||
      h.includes('opsi a') ||
      h.includes('pilihan_a') ||
      h.includes('pilihan a')
  );
}

function isTruthyAnswerCell(val: string): boolean {
  const v = val.trim().toLowerCase();
  return /^(?:1|1\.0+|true|benar|ya|yes|v|✓|✔|x|kunci)$/.test(v);
}

/**
 * Parses the Indonesian "No | Jenis | Isi | Jawaban" format (used in both Word tables and Excel sheets),
 * where each question starts with a row of Jenis="SOAL" followed by rows of Jenis="JAWABAN" (1=correct, 0=wrong),
 * supporting embedded images in BOTH SOAL and JAWABAN cells.
 */
function parseNoJenisIsiJawabanGrid(
  rows: string[][],
  headerRowIdx: number,
  colMap: { noIdx: number; jenisIdx: number; isiIdx: number; jawabanIdx: number; gambarIdx: number },
  embeddedImages: string[] = []
): ParsedQuestionDraft[] {
  const drafts: ParsedQuestionDraft[] = [];

  interface ActiveQuestion {
    isiText: string;
    stemImages: string[];
    explicitType: QuestionType | null;
    rawJawabanOnSoalRow: string;
    opsi: Partial<Record<OptionLetter, string>>;
    opsiImages: Partial<Record<OptionLetter, string>>;
    correctLetters: OptionLetter[];
    optionCount: number;
  }

  let active: ActiveQuestion | null = null;

  const flushActive = () => {
    if (!active) return;
    const {
      isiText,
      stemImages,
      explicitType,
      rawJawabanOnSoalRow,
      opsi,
      opsiImages,
      correctLetters,
      optionCount,
    } = active;

    if (!isiText && stemImages.length === 0 && optionCount === 0) {
      active = null;
      return;
    }

    const gambarUrl = stemImages[0];
    const extraStemImages = stemImages.slice(1);
    const pertanyaan = isiText || (gambarUrl ? '[Soal Bergambar]' : '');
    let pertanyaanHtml: string | undefined;
    if (extraStemImages.length > 0) {
      const parts: string[] = [];
      if (isiText) parts.push(`<p>${escapeHtmlText(isiText)}</p>`);
      for (const extraUrl of extraStemImages) {
        parts.push(`<p><img src="${extraUrl.replace(/"/g, '&quot;')}" alt="Gambar soal" /></p>`);
      }
      pertanyaanHtml = sanitizeRichHtml(parts.join(''));
    }

    let tipe: QuestionType = explicitType ?? 'PG';
    if (!explicitType) {
      if (optionCount >= 2) {
        tipe = correctLetters.length > 1 ? 'PG_KOMPLEKS' : 'PG';
      } else if (/^(?:benar|salah|true|false)$/i.test(rawJawabanOnSoalRow)) {
        tipe = 'BENAR_SALAH';
      } else if (rawJawabanOnSoalRow && rawJawabanOnSoalRow.length <= 45) {
        tipe = 'ISIAN';
      } else {
        tipe = 'URAIAN';
      }
    }

    const notes: string[] = [];
    let status: ParsedQuestionDraft['status'] = 'valid';

    const item: QuestionItem = {
      id: uid('q'),
      tipe,
      pertanyaan,
      ...(pertanyaanHtml ? { pertanyaanHtml } : {}),
      bobot: 1,
      ...(gambarUrl ? { gambarUrl } : {}),
    };

    if (tipe === 'PG') {
      item.opsi = opsi;
      if (Object.keys(opsiImages).length > 0) item.opsiImages = opsiImages;
      if (correctLetters.length >= 1) {
        item.kunciPG = correctLetters[0];
      } else {
        status = 'needs_key';
        notes.push('Kunci jawaban belum ditandai angka 1 pada kolom Jawaban.');
      }
      if (optionCount < 2) {
        status = 'warning';
        notes.push('Jumlah baris JAWABAN kurang dari 2.');
      }
    } else if (tipe === 'PG_KOMPLEKS') {
      item.opsi = opsi;
      if (Object.keys(opsiImages).length > 0) item.opsiImages = opsiImages;
      if (correctLetters.length > 0) {
        item.kunciKompleks = correctLetters;
      } else {
        status = 'needs_key';
        notes.push('Tandai minimal satu baris JAWABAN dengan angka 1.');
      }
    } else if (tipe === 'BENAR_SALAH') {
      const upper = rawJawabanOnSoalRow.toUpperCase();
      if (upper.includes('BENAR') || upper === 'B' || upper === '1' || upper === 'TRUE') {
        item.kunciBenarSalah = 'BENAR';
      } else if (upper.includes('SALAH') || upper === 'S' || upper === '0' || upper === 'FALSE') {
        item.kunciBenarSalah = 'SALAH';
      } else {
        status = 'needs_key';
        notes.push('Kunci harus Benar atau Salah.');
      }
    } else if (tipe === 'ISIAN') {
      if (rawJawabanOnSoalRow) {
        item.kunciIsian = rawJawabanOnSoalRow
          .split(/\s*[;|/]\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        item.kunciIsian = [];
        status = 'needs_key';
        notes.push('Jawaban singkat acuan belum diisi.');
      }
    } else if (tipe === 'URAIAN') {
      if (rawJawabanOnSoalRow) item.rubrikUraian = rawJawabanOnSoalRow;
    }

    drafts.push({
      tempId: item.id,
      question: item,
      status,
      notes,
    });
    active = null;
  };

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    const rawJenis = (row[colMap.jenisIdx] ?? '').trim().toUpperCase();
    const rawIsi = (row[colMap.isiIdx] ?? '').trim();
    const rawJawaban = colMap.jawabanIdx >= 0 ? (row[colMap.jawabanIdx] ?? '').trim() : '';
    const rawGambarCol = colMap.gambarIdx >= 0 ? (row[colMap.gambarIdx] ?? '').trim() : '';

    const { images: isiImages, cleanedText: cleanIsi } = extractImagesAndCleanText(
      rawIsi,
      embeddedImages
    );
    if (rawGambarCol) {
      const extraColImg = resolveImageSourceCandidate(rawGambarCol, embeddedImages);
      if (extraColImg && !isiImages.includes(extraColImg)) {
        isiImages.push(extraColImg);
      }
    }

    if (
      rawJenis === 'SOAL' ||
      rawJenis.startsWith('SOAL ') ||
      rawJenis === 'PERTANYAAN' ||
      rawJenis === 'QUESTION'
    ) {
      flushActive();
      let explicitType: QuestionType | null = null;
      if (rawJenis.includes('KOMPLEKS')) explicitType = 'PG_KOMPLEKS';
      else if (rawJenis.includes('ESAI') || rawJenis.includes('URAIAN')) explicitType = 'URAIAN';
      else if (rawJenis.includes('ISIAN')) explicitType = 'ISIAN';
      else if (rawJenis.includes('BENAR') || rawJenis.includes('SALAH')) explicitType = 'BENAR_SALAH';

      active = {
        isiText: cleanIsi,
        stemImages: isiImages,
        explicitType,
        rawJawabanOnSoalRow: rawJawaban,
        opsi: {},
        opsiImages: {},
        correctLetters: [],
        optionCount: 0,
      };
    } else if (
      active &&
      (rawJenis === 'JAWABAN' ||
        rawJenis === 'OPSI' ||
        rawJenis === 'PILIHAN' ||
        rawJenis === 'OPTION' ||
        rawJenis === 'ANSWER' ||
        rawJenis.startsWith('JAWABAN '))
    ) {
      if (active.optionCount >= OPTION_LETTERS.length) continue;
      const letter = OPTION_LETTERS[active.optionCount];
      active.optionCount++;
      active.opsi[letter] = cleanIsi;
      if (isiImages.length > 0) {
        active.opsiImages[letter] = isiImages[0];
      }
      if (isTruthyAnswerCell(rawJawaban) && !active.correctLetters.includes(letter)) {
        active.correctLetters.push(letter);
      }
    } else if (active && !rawJenis && (cleanIsi || isiImages.length > 0)) {
      // Continuation paragraph inside previous cell if split across empty Jenis row
      if (active.optionCount === 0) {
        if (cleanIsi) active.isiText = `${active.isiText}\n${cleanIsi}`.trim();
        active.stemImages.push(...isiImages);
      }
    }
  }

  flushActive();
  return drafts;
}

/**
 * Converts HTML produced by mammoth.js (from .docx) or Word clipboard HTML into structured drafts
 * while preserving embedded images (both in question stems & A–E options), green/bold answer hints,
 * Word layout tables, "No | Jenis | Isi | Jawaban" tables, and inline data tables!
 */
export function parseDocxHtmlToQuestions(html: string): ParsedQuestionDraft[] {
  const embeddedImages: string[] = [];

  const registerImage = (rawSrc: string): string => {
    const cleaned = normalizeImageDataUrlMime(
      rawSrc
        .trim()
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
    );
    if (!cleaned || !isSafeMediaUrl(cleaned)) return ' ';
    const idx = embeddedImages.length;
    embeddedImages.push(cleaned);
    return ` [[IMG_${idx}]] `;
  };

  let processed = html.replace(
    /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi,
    (_full, d1: string, d2: string, d3: string) => registerImage(d1 ?? d2 ?? d3 ?? '')
  );

  // Also capture Word VML <v:imagedata> or SVG <image href=...>
  processed = processed.replace(
    /<(?:v:imagedata|image)\b[^>]*(?:src|xlink:href|href)\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*\/?>/gi,
    (_full, d1: string, d2: string) => registerImage(d1 ?? d2 ?? '')
  );

  // Detect highlighted/green text or bold option markers inside Word paragraphs
  processed = processed.replace(
    /<(?:span|font)[^>]*style=["'][^"']*color\s*:\s*(?:#008000|#00b050|#059669|#047857|#16a34a|#22c55e|green|rgb\(\s*0\s*,\s*128|rgb\(\s*0\s*,\s*176)[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|font)>/gi,
    (_m, inner: string) => `[[CORRECT]] ${inner}`
  );

  // Extract tabular question sheets per <table> (supporting banner rows and No|Jenis|Isi|Jawaban)
  if (/<table\b/i.test(processed)) {
    const spreadsheetDrafts: ParsedQuestionDraft[] = [];
    const remainingHtml = processed.replace(/<table\b[\s\S]*?<\/table>/gi, (tableMatch) => {
      const tableDrafts = tryParseHtmlTables(tableMatch, embeddedImages);
      if (tableDrafts.length > 0) {
        spreadsheetDrafts.push(...tableDrafts);
        return '\n';
      }
      if (isLayoutQuestionTable(tableMatch)) {
        return `\n${unwrapLayoutTable(tableMatch)}\n`;
      }
      return tableMatch;
    });

    if (spreadsheetDrafts.length > 0) {
      // Also parse any non-table numbered questions if the doc mixes both, otherwise return table drafts
      const leftoverText = stripTags(remainingHtml).trim();
      const extraDrafts = /^\d{1,3}[.)]/m.test(leftoverText)
        ? parseDocxHtmlToQuestionsRawOnly(remainingHtml, embeddedImages)
        : [];
      return [...spreadsheetDrafts, ...extraDrafts];
    }

    processed = remainingHtml;
  }

  return parseDocxHtmlToQuestionsRawOnly(processed, embeddedImages);
}

function parseDocxHtmlToQuestionsRawOnly(
  processedHtml: string,
  embeddedImages: string[]
): ParsedQuestionDraft[] {
  const embeddedTables: string[] = [];
  const withTableTokens = processedHtml.replace(/<table\b[\s\S]*?<\/table>/gi, (tableMatch) => {
    const idx = embeddedTables.length;
    embeddedTables.push(sanitizeRichHtml(restoreImageTokensInHtml(tableMatch, embeddedImages)));
    return `\n[[TABLE_${idx}]]\n`;
  });

  const plain = withTableTokens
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

function tryParseHtmlTables(tableHtml: string, embeddedImages: string[]): ParsedQuestionDraft[] {
  const rowMatches = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (rowMatches.length < 2) return [];

  const rows: string[][] = rowMatches.map((r) =>
    [...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1]))
  );

  return parseSpreadsheetGridToQuestions(rows, embeddedImages);
}

/**
 * Parses a raw 2D grid (from Excel .xlsx, CSV, or HTML tables), automatically skipping title/banner
 * rows to find EITHER the "No | Jenis | Isi | Jawaban" format OR standard "Pertanyaan | Opsi A..E | Kunci".
 */
export function parseSpreadsheetGridToQuestions(
  rawGrid: unknown[][],
  embeddedImages: string[] = []
): ParsedQuestionDraft[] {
  const rows: string[][] = rawGrid.map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
  );
  if (rows.length < 2) return [];

  const maxScan = Math.min(rows.length - 1, 15);

  // 1. Check for Indonesian "No | Jenis | Isi | Jawaban" table format (up to 15 header/banner rows)
  for (let r = 0; r < maxScan; r++) {
    const colMap = isNoJenisIsiJawabanHeader(rows[r]);
    if (colMap) {
      return parseNoJenisIsiJawabanGrid(rows, r, colMap, embeddedImages);
    }
  }

  // 2. Check for standard column header table (Pertanyaan + Kunci / Opsi A)
  for (let r = 0; r < maxScan; r++) {
    if (isSpreadsheetQuestionHeader(rows[r])) {
      const header = rows[r].map((h) => h.trim());
      const records: Record<string, unknown>[] = [];
      for (let i = r + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.every((cell) => !cell)) continue;
        const obj: Record<string, string> = {};
        header.forEach((key, idx) => {
          if (key) obj[key] = row[idx] ?? '';
        });
        records.push(obj);
      }
      return parseRecordsToQuestions(records, embeddedImages);
    }
  }

  return [];
}

/**
 * Parses tabular rows (from CSV, Excel .xlsx, or Word tables) into validated question drafts.
 */
export function parseRecordsToQuestions(
  records: Record<string, unknown>[],
  embeddedImages: string[] = []
): ParsedQuestionDraft[] {
  if (records.length === 0) return [];

  // Check if records are already keyed as { No, Jenis, Isi, Jawaban }
  const firstNormKeys = Object.keys(records[0]).map((k) =>
    k.toLowerCase().trim().replace(/\s+/g, '_')
  );
  if (
    firstNormKeys.includes('jenis') &&
    (firstNormKeys.includes('isi') ||
      firstNormKeys.includes('pertanyaan') ||
      firstNormKeys.includes('soal'))
  ) {
    const colHeaders = Object.keys(records[0]);
    const gridRows: string[][] = [
      colHeaders,
      ...records.map((r) => colHeaders.map((h) => String(r[h] ?? '').trim())),
    ];
    return parseSpreadsheetGridToQuestions(gridRows, embeddedImages);
  }

  const drafts: ParsedQuestionDraft[] = [];

  for (const rawRow of records) {
    const norm: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      norm[k.toLowerCase().trim().replace(/\s+/g, '_')] = String(v ?? '').trim();
    }

    const rawPertanyaan =
      norm.pertanyaan || norm.soal || norm.teks_soal || norm.question || '';
    const rawGambarCol =
      norm.gambar || norm.gambar_soal || norm.image || norm.ilustrasi || norm.url_gambar || '';

    const { images: stemImagesFromText, cleanedText: cleanedPertanyaan } =
      extractImagesAndCleanText(rawPertanyaan, embeddedImages);

    const stemImages: string[] = [...stemImagesFromText];
    if (rawGambarCol) {
      const colImg = resolveImageSourceCandidate(rawGambarCol, embeddedImages);
      if (colImg && !stemImages.includes(colImg)) {
        stemImages.unshift(colImg);
      }
    }

    if (!cleanedPertanyaan && stemImages.length === 0) continue;

    const gambarUrl = stemImages[0];
    const extraStemImages = stemImages.slice(1);
    const pertanyaan = cleanedPertanyaan || '[Soal Bergambar]';
    let pertanyaanHtml: string | undefined;
    if (extraStemImages.length > 0) {
      const extraImgsHtml = extraStemImages
        .map((url) => `<p><img src="${url.replace(/"/g, '&quot;')}" alt="Gambar soal" /></p>`)
        .join('');
      pertanyaanHtml = sanitizeRichHtml(
        `${cleanedPertanyaan ? `<p>${escapeHtmlText(cleanedPertanyaan)}</p>` : ''}${extraImgsHtml}`
      );
    }

    const rawTipe = (norm.tipe || norm.jenis || norm.type || 'PG').toUpperCase();
    let tipe: QuestionType = 'PG';
    if (rawTipe.includes('KOMPLEKS') || rawTipe === 'PGK') tipe = 'PG_KOMPLEKS';
    else if (rawTipe.includes('BENAR') || rawTipe === 'B/S' || rawTipe === 'BS') tipe = 'BENAR_SALAH';
    else if (rawTipe.includes('JODOH') || rawTipe === 'MATCHING') tipe = 'MENJODOHKAN';
    else if (rawTipe.includes('ISIAN')) tipe = 'ISIAN';
    else if (rawTipe.includes('URAIAN') || rawTipe.includes('ESAI')) tipe = 'URAIAN';

    const opsi: Partial<Record<OptionLetter, string>> = {};
    const opsiImages: Partial<Record<OptionLetter, string>> = {};
    const rawOptions: Record<OptionLetter, { text: string; imgCol: string }> = {
      A: {
        text: norm.opsi_a || norm.a || norm.pilihan_a || '',
        imgCol: norm.gambar_a || norm.gambar_opsi_a || norm.image_a || '',
      },
      B: {
        text: norm.opsi_b || norm.b || norm.pilihan_b || '',
        imgCol: norm.gambar_b || norm.gambar_opsi_b || norm.image_b || '',
      },
      C: {
        text: norm.opsi_c || norm.c || norm.pilihan_c || '',
        imgCol: norm.gambar_c || norm.gambar_opsi_c || norm.image_c || '',
      },
      D: {
        text: norm.opsi_d || norm.d || norm.pilihan_d || '',
        imgCol: norm.gambar_d || norm.gambar_opsi_d || norm.image_d || '',
      },
      E: {
        text: norm.opsi_e || norm.e || norm.pilihan_e || '',
        imgCol: norm.gambar_e || norm.gambar_opsi_e || norm.image_e || '',
      },
    };

    for (const letter of OPTION_LETTERS) {
      const { text: rawOptVal, imgCol } = rawOptions[letter];
      const { images: optImgs, cleanedText: optClean } = extractImagesAndCleanText(
        rawOptVal,
        embeddedImages
      );
      let finalOptText = optClean;
      let finalOptImg: string | undefined = optImgs[0];

      // Allow bare https://... or data:image/... placed directly inside Opsi_A column
      if (!finalOptImg && rawOptVal && /^(?:https?:\/\/|data:image\/)/i.test(rawOptVal)) {
        const directImg = resolveImageSourceCandidate(rawOptVal, embeddedImages);
        if (directImg) {
          finalOptImg = directImg;
          finalOptText = '';
        }
      }
      if (!finalOptImg && imgCol) {
        finalOptImg = resolveImageSourceCandidate(imgCol, embeddedImages);
      }

      if (finalOptText || finalOptImg) {
        opsi[letter] = finalOptText;
      }
      if (finalOptImg) {
        opsiImages[letter] = finalOptImg;
      }
    }

    const optionCount = new Set<OptionLetter>([
      ...(Object.keys(opsi) as OptionLetter[]),
      ...(Object.keys(opsiImages) as OptionLetter[]),
    ]).size;

    const rawKunci = (norm.kunci || norm.kunci_jawaban || norm.jawaban || norm.key || '').trim();
    const bobot = Math.max(1, parseFloat(norm.bobot || norm.skor || '1') || 1);
    const pembahasan = norm.pembahasan || norm.penjelasan || undefined;

    const item: QuestionItem = {
      id: uid('q'),
      tipe,
      pertanyaan,
      ...(pertanyaanHtml ? { pertanyaanHtml } : {}),
      bobot,
      ...(gambarUrl ? { gambarUrl } : {}),
      ...(pembahasan ? { pembahasan } : {}),
    };

    const notes: string[] = [];
    let status: ParsedQuestionDraft['status'] = 'valid';

    if (tipe === 'PG') {
      item.opsi = opsi;
      if (Object.keys(opsiImages).length > 0) item.opsiImages = opsiImages;
      const letter = normalizeLetter(rawKunci.replace(/[^A-Ea-e]/g, '').slice(0, 1));
      if (letter) item.kunciPG = letter;
      else {
        status = 'needs_key';
        notes.push('Kolom kunci jawaban PG kosong atau tidak valid.');
      }
      if (optionCount < 2) {
        status = 'warning';
        notes.push('Minimal harus ada 2 opsi jawaban.');
      }
    } else if (tipe === 'PG_KOMPLEKS') {
      item.opsi = opsi;
      if (Object.keys(opsiImages).length > 0) item.opsiImages = opsiImages;
      const letters = [...rawKunci.toUpperCase().matchAll(/[A-E]/g)].map(
        (m) => m[0] as OptionLetter
      );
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
        item.kunciIsian = rawKunci
          .split(/\s*[;|/]\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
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
