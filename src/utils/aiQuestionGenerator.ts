import type {
  MatchingPair,
  OptionLetter,
  ParsedQuestionDraft,
  QuestionBank,
  QuestionItem,
  QuestionType,
} from '../types';
import {
  extractPlainTextFromHtml,
  sanitizeQuestionItem,
  sanitizeRichHtml,
} from './richContent';

export type AiQuestionMode = QuestionType | 'CAMPURAN';
export type AiDifficultyLevel =
  | 'Dasar (LOTS)'
  | 'Menengah'
  | 'HOTS / Penalaran'
  | 'Campuran';
export type AiLanguageChoice =
  | 'Sesuai Prompt'
  | 'Bahasa Indonesia'
  | 'Bahasa Arab'
  | 'Bahasa Inggris';

export interface AiGeneratorRequestConfig {
  prompt: string;
  subjectName: string;
  gradeLevel: QuestionBank['tingkat'];
  totalCount: number;
  questionTypeMode: AiQuestionMode;
  difficulty: AiDifficultyLevel;
  language: AiLanguageChoice;
  includeTable: boolean;
  includeExplanation: boolean;
  referenceMaterial: string;
  defaultWeight: number;
}

export interface AiBatchProgress {
  batchIndex: number;
  totalBatches: number;
  targetCount: number;
  generatedCount: number;
  drafts: ParsedQuestionDraft[];
}

export const DEFAULT_AI_BATCH_SIZE = 5;

export class AiGeneratorError extends Error {
  quotaExhausted: boolean;
  httpStatus?: number;

  constructor(
    message: string,
    options: { quotaExhausted?: boolean; httpStatus?: number } = {}
  ) {
    super(message);
    this.name = 'AiGeneratorError';
    this.quotaExhausted = Boolean(options.quotaExhausted);
    this.httpStatus = options.httpStatus;
  }
}

export function resolveAdaptiveBatchSize(config: Pick<AiGeneratorRequestConfig, 'questionTypeMode' | 'includeTable'>): number {
  if (config.questionTypeMode === 'CAMPURAN' || config.questionTypeMode === 'URAIAN' || config.includeTable) {
    return 4;
  }
  return DEFAULT_AI_BATCH_SIZE;
}

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];
const VALID_TYPES = new Set<QuestionType>([
  'PG',
  'PG_KOMPLEKS',
  'BENAR_SALAH',
  'ISIAN',
  'URAIAN',
  'MENJODOHKAN',
]);

export function validateAiGeneratorConfig(
  config: Pick<AiGeneratorRequestConfig, 'prompt' | 'totalCount' | 'defaultWeight'>
): string | null {
  if (!config.prompt || config.prompt.trim().length < 3) {
    return 'Tuliskan perintah atau topik soal terlebih dahulu (minimal 3 karakter).';
  }
  if (!Number.isFinite(config.totalCount) || Math.floor(config.totalCount) < 1) {
    return 'Jumlah soal minimal harus 1 butir.';
  }
  if (!Number.isFinite(config.defaultWeight) || config.defaultWeight < 1) {
    return 'Bobot skor default minimal bernilai 1.';
  }
  return null;
}

export function buildGenerationBatches(
  totalCount: number,
  maxPerBatch = DEFAULT_AI_BATCH_SIZE
): number[] {
  const safeTotal = Math.max(1, Math.floor(Number(totalCount) || 1));
  const safeBatchSize = Math.max(
    1,
    Math.min(10, Math.floor(Number(maxPerBatch) || DEFAULT_AI_BATCH_SIZE))
  );
  const batches: number[] = [];
  let remaining = safeTotal;
  while (remaining > 0) {
    const next = Math.min(safeBatchSize, remaining);
    batches.push(next);
    remaining -= next;
  }
  return batches;
}

export function normalizeStemForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\s*(?:no\.?\s*)?\d+[\.\)]\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .trim();
}

function normalizeQuestionType(
  rawType: unknown,
  fallbackMode: AiQuestionMode
): QuestionType {
  const upper = String(rawType ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

  if (VALID_TYPES.has(upper as QuestionType)) {
    return upper as QuestionType;
  }
  if (upper.includes('KOMPLEKS')) return 'PG_KOMPLEKS';
  if (upper.includes('BENAR') || upper.includes('SALAH') || upper === 'BS') {
    return 'BENAR_SALAH';
  }
  if (upper.includes('JODOH')) return 'MENJODOHKAN';
  if (upper.includes('ISIAN')) return 'ISIAN';
  if (upper.includes('ESAI') || upper.includes('ESSAY') || upper.includes('URAIAN')) {
    return 'URAIAN';
  }
  return fallbackMode === 'CAMPURAN' ? 'PG' : fallbackMode;
}

function normalizeLetter(raw: unknown): OptionLetter | undefined {
  const cleaned = String(raw ?? '').trim().toUpperCase();
  if (!cleaned) return undefined;
  const direct = cleaned.match(
    /^(?:OPSI\s+|PILIHAN\s+|KUNCI\s+|JAWABAN\s+)?[\(\[]?([A-E])(?:[\)\]\.\:\-\s].*|$)/
  );
  if (direct && (cleaned.length <= 4 || /^(?:OPSI|PILIHAN|KUNCI|JAWABAN|[\(\[]?[A-E][\.\)\:])/.test(cleaned))) {
    return direct[1] as OptionLetter;
  }
  return undefined;
}

function resolveLetterFromOptionText(
  raw: unknown,
  builtOpsi: Partial<Record<OptionLetter, string>>
): OptionLetter | undefined {
  const fromLetter = normalizeLetter(raw);
  if (fromLetter && builtOpsi[fromLetter]) return fromLetter;

  const target = String(raw ?? '').trim().toLowerCase();
  if (!target) return undefined;
  for (const letter of OPTION_LETTERS) {
    const optText = builtOpsi[letter]?.trim().toLowerCase();
    if (optText && (optText === target || optText.includes(target) || target.includes(optText))) {
      return letter;
    }
  }
  return undefined;
}

export function normalizeRawAiQuestion(
  rawInput: unknown,
  options: {
    fallbackMode: AiQuestionMode;
    defaultWeight: number;
    indexSeed: number;
  }
): ParsedQuestionDraft | null {
  if (!rawInput || typeof rawInput !== 'object') return null;
  const raw = rawInput as Record<string, unknown>;

  const tipe = normalizeQuestionType(raw.tipe, options.fallbackMode);
  const rawHtml =
    typeof raw.pertanyaanHtml === 'string' && raw.pertanyaanHtml.trim()
      ? sanitizeRichHtml(raw.pertanyaanHtml)
      : '';
  const rawPlain =
    typeof raw.pertanyaan === 'string' ? raw.pertanyaan.trim() : '';
  const plain = rawPlain || (rawHtml ? extractPlainTextFromHtml(rawHtml) : '');
  if (!plain && !rawHtml) return null;

  const id = `q_ai_${Date.now().toString(36)}_${options.indexSeed}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  const bobot = Math.max(1, Math.round(Number(options.defaultWeight) || 1));
  const pembahasan =
    typeof raw.pembahasan === 'string' && raw.pembahasan.trim()
      ? raw.pembahasan.trim()
      : undefined;

  const base: QuestionItem = {
    id,
    tipe,
    pertanyaan: plain,
    ...(rawHtml ? { pertanyaanHtml: rawHtml } : {}),
    bobot,
    ...(pembahasan ? { pembahasan } : {}),
  };

  const notes: string[] = [];
  let status: ParsedQuestionDraft['status'] = 'valid';

  if (tipe === 'PG' || tipe === 'PG_KOMPLEKS') {
    const nestedOpsi =
      raw.opsi && typeof raw.opsi === 'object'
        ? (raw.opsi as Record<string, unknown>)
        : {};
    const builtOpsi: Partial<Record<OptionLetter, string>> = {};
    for (const letter of OPTION_LETTERS) {
      const flatVal = raw[`opsi${letter}`];
      const nestedVal = nestedOpsi[letter];
      const text = String(flatVal ?? nestedVal ?? '').trim();
      if (text) {
        builtOpsi[letter] = text;
      }
    }
    const availableLetters = OPTION_LETTERS.filter((l) => Boolean(builtOpsi[l]));
    base.opsi = builtOpsi;

    if (availableLetters.length < 2) {
      status = 'warning';
      notes.push('Opsi jawaban kurang dari 2 pilihan.');
    }

    if (tipe === 'PG') {
      const key = resolveLetterFromOptionText(raw.kunciPG ?? raw.kunciJawaban, builtOpsi);
      if (key && builtOpsi[key]) {
        base.kunciPG = key;
      } else {
        status = 'needs_key';
        notes.push('Kunci PG belum valid — klik salah satu opsi untuk memilih.');
      }
    } else {
      const rawComplexSource =
        Array.isArray(raw.kunciKompleks) && raw.kunciKompleks.length > 0
          ? raw.kunciKompleks
          : raw.kunciKompleks ?? raw.kunciJawaban;
      const rawComplex = Array.isArray(rawComplexSource)
        ? rawComplexSource
        : typeof rawComplexSource === 'string'
          ? rawComplexSource.split(/[,;/\s]+/)
          : [];
      const keys = Array.from(
        new Set(
          rawComplex
            .map((k) => resolveLetterFromOptionText(k, builtOpsi))
            .filter((k): k is OptionLetter => Boolean(k && builtOpsi[k]))
        )
      );
      if (keys.length > 0) {
        base.kunciKompleks = keys;
      } else {
        status = 'needs_key';
        notes.push('Kunci PG Kompleks kosong — pilih minimal 1 opsi benar.');
      }
    }
  } else if (tipe === 'BENAR_SALAH') {
    const val = String(raw.kunciBenarSalah ?? raw.kunciJawaban ?? '')
      .trim()
      .toUpperCase();
    if (val === 'BENAR' || val === 'TRUE' || val === 'B') {
      base.kunciBenarSalah = 'BENAR';
    } else if (val === 'SALAH' || val === 'FALSE' || val === 'S') {
      base.kunciBenarSalah = 'SALAH';
    } else {
      status = 'needs_key';
      notes.push('Pilih kunci BENAR atau SALAH.');
    }
  } else if (tipe === 'ISIAN') {
    const rawKeysSource =
      Array.isArray(raw.kunciIsian) && raw.kunciIsian.length > 0
        ? raw.kunciIsian
        : raw.kunciIsian ?? raw.kunciJawaban;
    const rawKeys = Array.isArray(rawKeysSource)
      ? rawKeysSource
      : typeof rawKeysSource === 'string'
        ? rawKeysSource.split('|')
        : [];
    const keys = rawKeys.map((k) => String(k).trim()).filter(Boolean);
    if (keys.length > 0) {
      base.kunciIsian = keys;
    } else {
      status = 'needs_key';
      notes.push('Kunci jawaban isian belum terisi.');
    }
  } else if (tipe === 'URAIAN') {
    const rubric = String(raw.rubrikUraian ?? raw.kunciJawaban ?? '').trim();
    if (rubric) {
      base.rubrikUraian = rubric;
    } else {
      status = 'warning';
      notes.push('Rubrik uraian kosong (masih bisa disimpan).');
    }
  } else if (tipe === 'MENJODOHKAN') {
    const rawPairs = Array.isArray(raw.pasangan) ? raw.pasangan : [];
    const pairs: MatchingPair[] = rawPairs
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .map((p, idx) => ({
        id: `pair_${options.indexSeed}_${idx + 1}`,
        kiri: String(p.kiri ?? '').trim(),
        kanan: String(p.kanan ?? '').trim(),
      }))
      .filter((p) => Boolean(p.kiri && p.kanan));

    if (pairs.length >= 2) {
      base.pasangan = pairs;
    } else {
      status = 'warning';
      notes.push('Pasangan menjodohkan minimal 2 baris.');
    }
  }

  return {
    tempId: id,
    question: sanitizeQuestionItem(base),
    status,
    notes,
  };
}

export function mergeBatchIntoDrafts(
  existingDrafts: ParsedQuestionDraft[],
  rawItems: unknown[],
  options: {
    fallbackMode: AiQuestionMode;
    defaultWeight: number;
  }
): {
  nextDrafts: ParsedQuestionDraft[];
  addedCount: number;
  skippedDuplicateCount: number;
} {
  const seen = new Set(
    existingDrafts
      .map((d) => normalizeStemForDedup(d.question.pertanyaan))
      .filter(Boolean)
  );
  const additions: ParsedQuestionDraft[] = [];
  let skippedDuplicateCount = 0;

  rawItems.forEach((raw, idx) => {
    const normalized = normalizeRawAiQuestion(raw, {
      fallbackMode: options.fallbackMode,
      defaultWeight: options.defaultWeight,
      indexSeed: existingDrafts.length + idx + 1,
    });
    if (!normalized) return;

    const stemKey = normalizeStemForDedup(normalized.question.pertanyaan);
    if (stemKey && seen.has(stemKey)) {
      skippedDuplicateCount += 1;
      return;
    }
    if (stemKey) {
      seen.add(stemKey);
    }
    additions.push(normalized);
  });

  return {
    nextDrafts: [...existingDrafts, ...additions],
    addedCount: additions.length,
    skippedDuplicateCount,
  };
}

const DEFAULT_RETRY_DELAYS_MS = [1400, 3200];
const DEFAULT_INTER_BATCH_DELAY_MS = 350;

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

interface ParsedBatchResponse {
  ok: boolean;
  status: number;
  quotaExhausted: boolean;
  error?: string;
  model?: string;
  questions?: unknown[];
}

async function readBatchResponse(
  response: Response,
  batchIndex: number,
  totalBatches: number,
  onStatus?: (message: string) => void
): Promise<ParsedBatchResponse> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('ndjson') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let resultPayload: ParsedBatchResponse | null = null;
    let lastProgressModel = '';

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let frame: {
        type?: string;
        model?: string;
        questions?: unknown[];
        status?: number;
        quotaExhausted?: boolean;
        error?: string;
      };
      try {
        frame = JSON.parse(trimmed);
      } catch {
        return;
      }

      if (frame.type === 'progress') {
        if (frame.model && frame.model !== lastProgressModel) {
          lastProgressModel = frame.model;
          onStatus?.(
            `Menyusun batch ${batchIndex + 1}/${totalBatches} dengan ${frame.model}...`
          );
        }
      } else if (frame.type === 'result') {
        resultPayload = {
          ok: true,
          status: 200,
          quotaExhausted: false,
          model: frame.model,
          questions: Array.isArray(frame.questions) ? frame.questions : [],
        };
      } else if (frame.type === 'error') {
        resultPayload = {
          ok: false,
          status: typeof frame.status === 'number' ? frame.status : 502,
          quotaExhausted: Boolean(frame.quotaExhausted),
          error: frame.error || 'Server AI gagal memproses batch soal.',
        };
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          processLine(line);
        }
      }
      if (done) break;
    }
    if (buffer.trim()) {
      processLine(buffer);
    }

    if (resultPayload) return resultPayload;
    return {
      ok: false,
      status: response.ok ? 502 : response.status,
      quotaExhausted: false,
      error: 'Koneksi stream AI terputus sebelum hasil diterima.',
    };
  }

  const parsedBody = (await response.json().catch(() => ({}))) as {
    error?: string;
    model?: string;
    questions?: unknown[];
    quotaExhausted?: boolean;
  };
  return {
    ok: response.ok,
    status: response.status,
    quotaExhausted: Boolean(parsedBody.quotaExhausted),
    error: parsedBody.error,
    model: parsedBody.model,
    questions: parsedBody.questions,
  };
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return !signal?.aborted;
  if (signal?.aborted) return false;
  return await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function generateQuestionsInBatches(
  config: AiGeneratorRequestConfig,
  options: {
    existingDrafts?: ParsedQuestionDraft[];
    signal?: AbortSignal;
    onProgress?: (progress: AiBatchProgress) => void;
    onStatus?: (message: string) => void;
    fetchImpl?: typeof fetch;
    batchSize?: number;
    retryDelaysMs?: number[];
    interBatchDelayMs?: number;
  } = {}
): Promise<{
  drafts: ParsedQuestionDraft[];
  modelUsed: string;
  aborted: boolean;
}> {
  const validationError = validateAiGeneratorConfig(config);
  if (validationError) {
    throw new AiGeneratorError(validationError);
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const interBatchDelay = options.interBatchDelayMs ?? DEFAULT_INTER_BATCH_DELAY_MS;
  const effectiveBatchSize = options.batchSize ?? resolveAdaptiveBatchSize(config);
  const batches = buildGenerationBatches(config.totalCount, effectiveBatchSize);
  let workingDrafts = [...(options.existingDrafts ?? [])];
  let modelUsed = 'gemini-4-hydrogen';
  let aborted = false;

  for (let i = 0; i < batches.length; i++) {
    if (options.signal?.aborted) {
      aborted = true;
      break;
    }

    if (i > 0 && interBatchDelay > 0) {
      const ok = await sleepWithAbort(interBatchDelay, options.signal);
      if (!ok) {
        aborted = true;
        break;
      }
    }

    const batchCount = batches[i];
    const avoidStems = workingDrafts
      .slice(-45)
      .map((d) => d.question.pertanyaan.slice(0, 140));

    let payload: ParsedBatchResponse | null = null;
    let lastError: AiGeneratorError | null = null;

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      if (options.signal?.aborted) {
        aborted = true;
        break;
      }

      if (attempt > 0) {
        const waitMs = retryDelays[attempt - 1] ?? 2000;
        const waitSec = Math.max(1, Math.round(waitMs / 1000));
        options.onStatus?.(
          `Server AI sedang sibuk — mencoba ulang otomatis batch ${i + 1}/${batches.length} dalam ${waitSec} detik...`
        );
        const resumed = await sleepWithAbort(waitMs, options.signal);
        if (!resumed) {
          aborted = true;
          break;
        }
      }

      let response: Response;
      try {
        response = await fetchFn('/api/ai/generate-questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: options.signal,
          body: JSON.stringify({
            prompt: config.prompt.trim(),
            subjectName: config.subjectName,
            gradeLevel: config.gradeLevel,
            count: batchCount,
            questionTypeMode: config.questionTypeMode,
            difficulty: config.difficulty,
            language: config.language,
            includeTable: config.includeTable,
            includeExplanation: config.includeExplanation,
            referenceMaterial: config.referenceMaterial,
            avoidStems,
            batchIndex: i + 1,
            totalBatches: batches.length,
            streamKeepalive: true,
          }),
        });
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          aborted = true;
          break;
        }
        lastError = new AiGeneratorError(
          err instanceof Error
            ? `Koneksi ke server AI terganggu: ${err.message}`
            : 'Koneksi ke server AI terganggu.'
        );
        continue;
      }

      const parsedBatch = await readBatchResponse(
        response,
        i,
        batches.length,
        options.onStatus
      );

      if (parsedBatch.ok) {
        payload = parsedBatch;
        lastError = null;
        options.onStatus?.('');
        break;
      }

      const errMessage =
        parsedBatch.error ||
        `Server AI mengembalikan status ${parsedBatch.status} pada batch ${i + 1}.`;
      lastError = new AiGeneratorError(errMessage, {
        quotaExhausted: parsedBatch.quotaExhausted,
        httpStatus: parsedBatch.status,
      });

      if (parsedBatch.quotaExhausted || !isRetryableHttpStatus(parsedBatch.status)) {
        break;
      }
    }

    if (aborted) {
      break;
    }

    if (lastError || !payload) {
      throw lastError ?? new AiGeneratorError(`Gagal menyelesaikan batch ${i + 1}.`);
    }

    if (payload.model) {
      modelUsed = payload.model;
    }

    const { nextDrafts } = mergeBatchIntoDrafts(
      workingDrafts,
      Array.isArray(payload.questions) ? payload.questions : [],
      {
        fallbackMode: config.questionTypeMode,
        defaultWeight: config.defaultWeight,
      }
    );
    workingDrafts = nextDrafts;

    options.onProgress?.({
      batchIndex: i + 1,
      totalBatches: batches.length,
      targetCount: config.totalCount,
      generatedCount: workingDrafts.length - (options.existingDrafts?.length ?? 0),
      drafts: workingDrafts,
    });
  }

  return {
    drafts: workingDrafts,
    modelUsed,
    aborted,
  };
}
