import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const MAX_BATCH_COUNT = 10;
const STREAM_IDLE_TIMEOUT_MS = 28_000;
const STREAM_TOTAL_TIMEOUT_MS = 52_000;
const SHORT_COOLDOWN_MS = 25_000;
const MAX_DAILY_COOLDOWN_MS = 12 * 3600_000;
const MAX_CONCURRENT_AI_CALLS = 4;
const MAX_PENDING_AI_QUEUE = 24;

type RequestedQuestionMode =
  | 'PG'
  | 'PG_KOMPLEKS'
  | 'BENAR_SALAH'
  | 'ISIAN'
  | 'URAIAN'
  | 'MENJODOHKAN'
  | 'CAMPURAN';

interface GenerateBatchBody {
  prompt?: string;
  subjectName?: string;
  gradeLevel?: string;
  count?: number;
  questionTypeMode?: RequestedQuestionMode;
  difficulty?: string;
  language?: string;
  includeTable?: boolean;
  includeExplanation?: boolean;
  referenceMaterial?: string;
  avoidStems?: string[];
  batchIndex?: number;
  totalBatches?: number;
  streamKeepalive?: boolean;
}

interface ModelCooldownEntry {
  until: number;
  isDaily: boolean;
}

interface AttemptSpec {
  model: string;
  thinkingLevel: ThinkingLevel;
  delayBeforeMs: number;
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedKeySignature = '';

const modelCooldowns = new Map<string, ModelCooldownEntry>();

let activeAiCalls = 0;
const pendingAiQueue: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

async function runWithConcurrencyLimit<T>(
  task: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new Error('Permintaan dibatalkan oleh klien.');
  }
  if (activeAiCalls >= MAX_CONCURRENT_AI_CALLS) {
    if (pendingAiQueue.length >= MAX_PENDING_AI_QUEUE) {
      throw new Error('Antrean server AI penuh sementara. Silakan coba lagi dalam beberapa detik.');
    }
    await new Promise<void>((resolve, reject) => {
      const entry = {
        resolve: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
        reject: (err: Error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      };
      const onAbort = () => {
        const idx = pendingAiQueue.indexOf(entry);
        if (idx >= 0) pendingAiQueue.splice(idx, 1);
        reject(new Error('Permintaan dibatalkan oleh klien.'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      pendingAiQueue.push(entry);
    });
  }
  activeAiCalls += 1;
  try {
    return await task();
  } finally {
    activeAiCalls = Math.max(0, activeAiCalls - 1);
    const next = pendingAiQueue.shift();
    if (next) next.resolve();
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedAiClient || cachedKeySignature !== apiKey) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKeySignature = apiKey;
  }
  return cachedAiClient;
}

function buildQuestionResponseSchema(
  mode: RequestedQuestionMode = 'CAMPURAN',
  includeTable = false,
  includeExplanation = true
): Schema {
  const properties: Record<string, Schema> = {
    tipe: {
      type: Type.STRING,
      description: 'Salah satu dari: PG, PG_KOMPLEKS, BENAR_SALAH, ISIAN, URAIAN, MENJODOHKAN',
    },
    pertanyaan: {
      type: Type.STRING,
      description: 'Teks pertanyaan utama yang jelas, lengkap, dan siap diujikan.',
    },
    kunciJawaban: {
      type: Type.STRING,
      description:
        'Ringkasan kunci wajib diisi! PG: 1 huruf ("A"-"E"); PG_KOMPLEKS: misal "A, C"; BENAR_SALAH: "BENAR"/"SALAH"; ISIAN: "jawaban1 | jawaban2"; URAIAN: pedoman penilaian; MENJODOHKAN: ringkasan pasangan.',
    },
  };

  const required = ['tipe', 'pertanyaan', 'kunciJawaban'];

  if (includeTable || mode === 'CAMPURAN') {
    properties.pertanyaanHtml = {
      type: Type.STRING,
      description:
        'Opsional HTML aman (<p>, <table><thead><tr><th>...</th></tr></thead><tbody>...</tbody></table>, <strong>, <sup>, <sub>, <br>) jika soal memakai tabel data atau rumus berformat.',
    };
  }

  if (mode === 'PG' || mode === 'PG_KOMPLEKS' || mode === 'CAMPURAN') {
    properties.opsiA = { type: Type.STRING };
    properties.opsiB = { type: Type.STRING };
    properties.opsiC = { type: Type.STRING };
    properties.opsiD = { type: Type.STRING };
    properties.opsiE = { type: Type.STRING };
  }
  if (mode === 'PG' || mode === 'CAMPURAN') {
    properties.kunciPG = {
      type: Type.STRING,
      description: 'Tipe PG: WAJIB tepat 1 huruf kapital (A, B, C, D, atau E).',
    };
  }
  if (mode === 'PG_KOMPLEKS' || mode === 'CAMPURAN') {
    properties.kunciKompleks = {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Tipe PG_KOMPLEKS: daftar huruf benar saja, misal ["A","C","D"].',
    };
  }
  if (mode === 'BENAR_SALAH' || mode === 'CAMPURAN') {
    properties.kunciBenarSalah = {
      type: Type.STRING,
      description: 'Tipe BENAR_SALAH: BENAR atau SALAH.',
    };
  }
  if (mode === 'ISIAN' || mode === 'CAMPURAN') {
    properties.kunciIsian = {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Tipe ISIAN: variasi jawaban benar singkat.',
    };
  }
  if (mode === 'URAIAN' || mode === 'CAMPURAN') {
    properties.rubrikUraian = {
      type: Type.STRING,
      description: 'Tipe URAIAN: pedoman penskoran / kunci jawaban esai lengkap.',
    };
  }
  if (mode === 'MENJODOHKAN' || mode === 'CAMPURAN') {
    properties.pasangan = {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['kiri', 'kanan'],
        properties: {
          kiri: { type: Type.STRING },
          kanan: { type: Type.STRING },
        },
      },
      description: 'Tipe MENJODOHKAN: minimal 3 pasangan kiri dan kanan.',
    };
  }
  if (includeExplanation) {
    properties.pembahasan = {
      type: Type.STRING,
      description: 'Pembahasan ringkas dan akurat mengenai jawaban benar.',
    };
    required.push('pembahasan');
  }

  return {
    type: Type.OBJECT,
    required: ['questions'],
    properties: {
      questions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          required,
          properties,
        },
      },
    },
  };
}

function buildServerSystemInstruction(body: GenerateBatchBody): string {
  const includeTable = Boolean(body.includeTable);
  const includeExplanation = body.includeExplanation !== false;
  return [
    'Anda adalah pakar pembuat soal asesmen / CBT profesional untuk jenjang Madrasah Aliyah / SMA dan umum.',
    'Hasilkan butir soal bermutu tinggi dalam JSON sesuai schema secara ringkas, padat, dan akurat.',
    'Aturan ketat:',
    '- Pastikan isi akurat secara keilmuan, tidak ambigu, dan bebas teks placeholder.',
    '- Tipe PG: isi opsiA-opsiE dan kunciPG tepat satu huruf kapital (A/B/C/D/E).',
    '- Tipe PG_KOMPLEKS: isi opsiA-opsiE dan kunciKompleks minimal 2 huruf jawaban benar.',
    '- Tipe BENAR_SALAH: pernyataan tegas bernilai benar/salah dan kunciBenarSalah "BENAR" atau "SALAH".',
    '- Tipe ISIAN: kunciIsian array berisi 1-3 variasi jawaban benar singkat.',
    '- Tipe URAIAN: rubrikUraian beserta poin penilaian.',
    '- Tipe MENJODOHKAN: pasangan minimal 3 butir {kiri, kanan}.',
    includeTable
      ? '- Sertakan tabel HTML ringkas (<table><thead>...</thead><tbody>...</tbody></table>) di pertanyaanHtml bila relevan.'
      : '- Isi pertanyaanHtml hanya jika soal membutuhkan tabel HTML atau format khusus.',
    includeExplanation
      ? '- Isi pembahasan secara singkat (1-2 kalimat) dan jelas.'
      : '- Jangan buat field pembahasan.',
    '- Jangan mengulang soal yang ada pada daftar pengecualian.',
  ].join('\n');
}

function buildServerUserPrompt(body: GenerateBatchBody, batchCount: number): string {
  const prompt = (body.prompt ?? '').trim();
  const subject = (body.subjectName ?? 'Umum').trim();
  const grade = (body.gradeLevel ?? 'Semua').trim();
  const mode = body.questionTypeMode ?? 'PG';
  const difficulty = (body.difficulty ?? 'Campuran').trim();
  const language = (body.language ?? 'Sesuai Prompt').trim();
  const referenceMaterial = (body.referenceMaterial ?? '').trim();
  const avoidStems = Array.isArray(body.avoidStems)
    ? body.avoidStems.map((s) => String(s).trim()).filter(Boolean).slice(-35)
    : [];

  const typeInstruction =
    mode === 'CAMPURAN'
      ? 'Buat variasi tipe soal secara proporsional (campuran PG, PG_KOMPLEKS, BENAR_SALAH, ISIAN, URAIAN, dan/atau MENJODOHKAN sesuai kecocokan materi).'
      : `Semua ${batchCount} soal pada batch ini WAJIB bertipe "${mode}".`;

  const sections = [
    `Buat tepat ${batchCount} butir soal baru yang berkualitas.`,
    `Mata Pelajaran / Bidang: ${subject}`,
    `Tingkat / Sasaran: ${grade === 'Semua' ? 'Umum / Lintas Tingkat' : `Kelas ${grade}`}`,
    `Tingkat Kesulitan: ${difficulty}`,
    `Bahasa Soal: ${language}`,
    `Aturan Tipe Soal: ${typeInstruction}`,
    `Instruksi Utama Pengguna:\n${prompt}`,
  ];

  if (body.totalBatches && body.totalBatches > 1) {
    sections.push(
      `Konteks Batch: Batch ${body.batchIndex ?? 1} dari ${body.totalBatches}. Gunakan variasi subtopik berbeda.`
    );
  }

  if (referenceMaterial) {
    sections.push(
      `Materi / Kisi-kisi Referensi Tambahan:\n"""\n${referenceMaterial.slice(0, 12000)}\n"""`
    );
  }

  if (avoidStems.length > 0) {
    sections.push(
      `Topik/soal yang SUDAH dibuat (JANGAN diulang):\n- ${avoidStems.join('\n- ')}`
    );
  }

  return sections.join('\n\n');
}

function isAuthError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  return (
    status === 401 ||
    status === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(message)
  );
}

function extractRateLimitInfo(err: unknown): {
  isRateLimit: boolean;
  isDailyQuota: boolean;
  cooldownMs: number;
} {
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  const isRateLimit =
    status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit|429/i.test(message);

  if (!isRateLimit) {
    return { isRateLimit: false, isDailyQuota: false, cooldownMs: 0 };
  }

  let retrySeconds = 0;
  const retryMatch = message.match(/\\?"retryDelay\\?"\s*:\s*\\?"(\d+(?:\.\d+)?)s\\?"/i);
  if (retryMatch) {
    retrySeconds = Number(retryMatch[1]) || 0;
  }

  const isDailyQuota =
    /PerDay|requests per day|GenerateRequestsPerDay/i.test(message) || retrySeconds > 120;

  if (isDailyQuota) {
    const cooldownMs =
      retrySeconds > 0
        ? Math.max(15 * 60_000, Math.min(retrySeconds * 1000, MAX_DAILY_COOLDOWN_MS))
        : 30 * 60_000;
    return { isRateLimit: true, isDailyQuota: true, cooldownMs };
  }

  const cooldownMs =
    retrySeconds > 0
      ? Math.max(10_000, Math.min(retrySeconds * 1000, 60_000))
      : SHORT_COOLDOWN_MS;
  return { isRateLimit: true, isDailyQuota: false, cooldownMs };
}

function isRetryableError(err: unknown): boolean {
  if (isAuthError(err)) return false;
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  if (
    status === 429 ||
    status === 404 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return true;
  }
  return /429|503|502|500|504|UNAVAILABLE|RESOURCE_EXHAUSTED|ECONNRESET|ETIMEDOUT|TIMEOUT|JSON|kosong|fetch failed/i.test(
    message
  );
}

function classifyGeminiError(
  err: unknown,
  allDailyExhausted = false
): { status: number; message: string; quotaExhausted?: boolean } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const rawStatus = (err as { status?: number })?.status;

  if (isAuthError(err)) {
    return {
      status: 403,
      message:
        'Akses Gemini AI ditolak atau API key server tidak valid. Periksa kunci GEMINI_API_KEY di panel Settings > Secrets.',
    };
  }

  const rateInfo = extractRateLimitInfo(err);
  if (allDailyExhausted || rateInfo.isDailyQuota) {
    return {
      status: 429,
      quotaExhausted: true,
      message:
        'Kuota harian Gemini API Free Tier telah tercapai. Anda dapat mengaktifkan API key berbayar di panel Settings > Secrets untuk kuota tanpa batas harian, atau gunakan menu Smart AI Upload Soal (parser lokal gratis tanpa batas & tanpa kuota API).',
    };
  }

  if (rateInfo.isRateLimit) {
    return {
      status: 429,
      message:
        'Antrean AI sedang padat (429). Silakan tunggu beberapa detik lalu klik Coba Lagi.',
    };
  }

  if (rawStatus === 503 || /503|UNAVAILABLE|Service Unavailable|high demand/i.test(rawMessage)) {
    return {
      status: 503,
      message:
        'Server AI Gemini sedang mengalami lonjakan trafik sementara (503). Sistem sudah mencoba ulang otomatis — silakan tunggu beberapa detik lalu klik Coba Lagi, atau gunakan Smart AI Upload Soal.',
    };
  }

  if (rawStatus === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      status: 502,
      message: `Model AI (${PRIMARY_MODEL} / ${FALLBACK_MODEL}) tidak merespons pada endpoint saat ini.`,
    };
  }
  if (rawStatus === 400) {
    return {
      status: 400,
      message: `Permintaan tidak dapat diproses oleh AI.`,
    };
  }
  if (/TIMEOUT/i.test(rawMessage)) {
    return {
      status: 504,
      message:
        'Server AI membutuhkan waktu terlalu lama untuk merespons. Kurangi jumlah soal per permintaan atau coba lagi.',
    };
  }
  return {
    status: 502,
    message: 'Layanan Gemini AI sedang sibuk sementara. Silakan klik Coba Lagi beberapa saat lagi.',
  };
}

function parseQuestionsJson(rawText: string): unknown[] {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const tryParse = (candidate: string): unknown[] | null => {
    try {
      const parsed = JSON.parse(candidate) as { questions?: unknown[] } | unknown[];
      if (Array.isArray(parsed)) return parsed;
      if (Array.isArray(parsed?.questions)) return parsed.questions;
      return null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(cleaned);
  if (direct && direct.length > 0) return direct;

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParse(cleaned.slice(firstBrace, lastBrace + 1));
    if (sliced && sliced.length > 0) return sliced;
  }
  throw new Error('Format JSON soal dari AI belum lengkap.');
}

function isModelCoolingDown(model: string, now = Date.now()): ModelCooldownEntry | null {
  const entry = modelCooldowns.get(model);
  if (!entry) return null;
  if (entry.until <= now) {
    modelCooldowns.delete(model);
    return null;
  }
  return entry;
}

function buildAttemptSchedule(difficulty?: string): {
  schedule: AttemptSpec[];
  allDailyExhausted: boolean;
} {
  const now = Date.now();
  const primaryCooldown = isModelCoolingDown(PRIMARY_MODEL, now);
  const fallbackCooldown = isModelCoolingDown(FALLBACK_MODEL, now);
  const primaryLevel =
    difficulty === 'HOTS / Penalaran' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;

  // If BOTH models hit daily quota, don't waste retries
  if (primaryCooldown?.isDaily && fallbackCooldown?.isDaily) {
    return { schedule: [], allDailyExhausted: true };
  }

  // If primary model already hit daily quota, NEVER waste calls on it — go straight to fallback
  if (primaryCooldown?.isDaily) {
    return {
      schedule: [
        { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 0 },
        { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 1800 },
      ],
      allDailyExhausted: false,
    };
  }

  // If primary has short burst cooldown while fallback is ready
  if (primaryCooldown && !fallbackCooldown) {
    return {
      schedule: [
        { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 0 },
        { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 1800 },
      ],
      allDailyExhausted: false,
    };
  }

  return {
    schedule: [
      { model: PRIMARY_MODEL, thinkingLevel: primaryLevel, delayBeforeMs: 0 },
      { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 300 },
      { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 1800 },
    ],
    allDailyExhausted: false,
  };
}

async function generateStreamingWithIdleTimeout(
  ai: GoogleGenAI,
  spec: AttemptSpec,
  contents: string,
  systemInstruction: string,
  schema: Schema,
  externalSignal?: AbortSignal
): Promise<string> {
  const abortController = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let totalTimer: ReturnType<typeof setTimeout> | undefined;
  let timedOutReason: string | null = null;

  const onExternalAbort = () => {
    timedOutReason = 'Permintaan dibatalkan oleh klien.';
    abortController.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOutReason = `TIMEOUT: Model ${spec.model} tidak merespons dalam ${Math.round(STREAM_IDLE_TIMEOUT_MS / 1000)} detik.`;
      abortController.abort();
    }, STREAM_IDLE_TIMEOUT_MS);
  };

  totalTimer = setTimeout(() => {
    timedOutReason = `TIMEOUT: Model ${spec.model} melebihi batas total ${Math.round(STREAM_TOTAL_TIMEOUT_MS / 1000)} detik.`;
    abortController.abort();
  }, STREAM_TOTAL_TIMEOUT_MS);

  resetIdleTimer();

  try {
    const stream = await ai.models.generateContentStream({
      model: spec.model,
      contents,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: schema,
        thinkingConfig: { thinkingLevel: spec.thinkingLevel },
        abortSignal: abortController.signal,
      },
    });

    let fullText = '';
    for await (const chunk of stream) {
      resetIdleTimer();
      if (chunk.text) {
        fullText += chunk.text;
      }
    }
    return fullText.trim();
  } catch (err) {
    if (timedOutReason) {
      throw new Error(timedOutReason);
    }
    throw err;
  } finally {
    externalSignal?.removeEventListener('abort', onExternalAbort);
    if (idleTimer) clearTimeout(idleTimer);
    if (totalTimer) clearTimeout(totalTimer);
  }
}

async function generateWithCascade(
  ai: GoogleGenAI,
  body: GenerateBatchBody,
  batchCount: number,
  onAttempt?: (model: string) => void,
  externalSignal?: AbortSignal
): Promise<{ questions: unknown[]; modelUsed: string }> {
  const systemInstruction = buildServerSystemInstruction(body);
  const contents = buildServerUserPrompt(body, batchCount);
  const schema = buildQuestionResponseSchema(
    body.questionTypeMode ?? 'CAMPURAN',
    Boolean(body.includeTable),
    body.includeExplanation !== false
  );
  const { schedule, allDailyExhausted } = buildAttemptSchedule(body.difficulty);

  if (allDailyExhausted || schedule.length === 0) {
    const err = new Error('PerDay quota exhausted on all configured models.');
    (err as { allDailyExhausted?: boolean }).allDailyExhausted = true;
    throw err;
  }

  let lastError: unknown;
  const dailyExhaustedInRun = new Set<string>();

  for (let i = 0; i < schedule.length; i++) {
    if (externalSignal?.aborted) {
      throw new Error('Permintaan dibatalkan oleh klien.');
    }
    const spec = schedule[i];
    if (dailyExhaustedInRun.has(spec.model)) {
      continue;
    }

    if (spec.delayBeforeMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, spec.delayBeforeMs));
    }

    if (externalSignal?.aborted) {
      throw new Error('Permintaan dibatalkan oleh klien.');
    }

    onAttempt?.(spec.model);

    try {
      const text = await generateStreamingWithIdleTimeout(
        ai,
        spec,
        contents,
        systemInstruction,
        schema,
        externalSignal
      );

      if (!text) {
        throw new Error('AI mengembalikan respons kosong.');
      }

      const items = parseQuestionsJson(text);
      if (items.length === 0) {
        throw new Error('AI belum menghasilkan daftar soal pada respons JSON.');
      }

      modelCooldowns.delete(spec.model);
      return { questions: items, modelUsed: spec.model };
    } catch (err) {
      lastError = err;
      if (externalSignal?.aborted) break;
      const rateInfo = extractRateLimitInfo(err);
      if (rateInfo.isRateLimit) {
        modelCooldowns.set(spec.model, {
          until: Date.now() + rateInfo.cooldownMs,
          isDaily: rateInfo.isDailyQuota,
        });
        if (rateInfo.isDailyQuota) {
          dailyExhaustedInRun.add(spec.model);
        }
        console.log(
          `[AI Failover] ${spec.model} ${rateInfo.isDailyQuota ? 'daily quota reached' : 'rate limited'} -> trying next model.`
        );
      } else {
        const shortMsg = (err instanceof Error ? err.message : String(err)).slice(0, 140);
        console.log(`[AI Retry] ${spec.model} attempt ${i + 1} failed: ${shortMsg}`);
      }

      if (!isRetryableError(err)) {
        break;
      }
    }
  }

  const now = Date.now();
  const bothDailyNow =
    Boolean(isModelCoolingDown(PRIMARY_MODEL, now)?.isDaily) &&
    Boolean(isModelCoolingDown(FALLBACK_MODEL, now)?.isDaily);
  if (bothDailyNow && lastError instanceof Error) {
    (lastError as { allDailyExhausted?: boolean }).allDailyExhausted = true;
  }
  throw lastError;
}

const COMPRESSIBLE_EXT_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/ai/health', (_req: Request, res: Response) => {
    const now = Date.now();
    const pCool = isModelCoolingDown(PRIMARY_MODEL, now);
    const fCool = isModelCoolingDown(FALLBACK_MODEL, now);
    res.json({
      ok: true,
      model: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      maxPerBatch: MAX_BATCH_COUNT,
      activeCalls: activeAiCalls,
      queuedCalls: pendingAiQueue.length,
      primaryCoolingDown: Boolean(pCool),
      models: {
        [PRIMARY_MODEL]: {
          coolingDown: Boolean(pCool),
          isDaily: Boolean(pCool?.isDaily),
          retryInSeconds: pCool ? Math.ceil((pCool.until - now) / 1000) : 0,
        },
        [FALLBACK_MODEL]: {
          coolingDown: Boolean(fCool),
          isDaily: Boolean(fCool?.isDaily),
          retryInSeconds: fCool ? Math.ceil((fCool.until - now) / 1000) : 0,
        },
      },
    });
  });

  app.post('/api/ai/generate-questions', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as GenerateBatchBody;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Perintah / topik pembuatan soal tidak boleh kosong.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY belum tersedia di server. Pastikan GEMINI_API_KEY aktif pada Settings > Secrets.',
      });
      return;
    }

    const requestedCount = Math.max(
      1,
      Math.min(MAX_BATCH_COUNT, Math.round(Number(body.count) || 5))
    );
    const useNdjsonKeepalive = Boolean(body.streamKeepalive);
    const clientAbort = new AbortController();
    const onClientClose = () => {
      if (!res.writableEnded) {
        clientAbort.abort();
      }
    };
    req.on('aborted', onClientClose);
    res.on('close', onClientClose);

    if (useNdjsonKeepalive) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      let currentModel = isModelCoolingDown(PRIMARY_MODEL) ? FALLBACK_MODEL : PRIMARY_MODEL;
      const writeLine = (obj: unknown) => {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify(obj)}\n`);
        }
      };

      writeLine({ type: 'progress', model: currentModel });
      const keepaliveTimer = setInterval(() => {
        writeLine({ type: 'progress', model: currentModel });
      }, 3000);

      try {
        const { questions, modelUsed } = await runWithConcurrencyLimit(
          () =>
            generateWithCascade(
              ai,
              body,
              requestedCount,
              (m) => {
                currentModel = m;
                writeLine({ type: 'progress', model: m });
              },
              clientAbort.signal
            ),
          clientAbort.signal
        );
        clearInterval(keepaliveTimer);
        writeLine({
          type: 'result',
          model: modelUsed,
          count: questions.length,
          questions,
        });
        if (!res.writableEnded) res.end();
      } catch (err) {
        clearInterval(keepaliveTimer);
        const allDaily = Boolean((err as { allDailyExhausted?: boolean })?.allDailyExhausted);
        const { status, message, quotaExhausted } = classifyGeminiError(err, allDaily);
        writeLine({
          type: 'error',
          status,
          quotaExhausted: Boolean(quotaExhausted),
          error: message,
        });
        if (!res.writableEnded) res.end();
      }
      return;
    }

    try {
      const { questions, modelUsed } = await runWithConcurrencyLimit(
        () => generateWithCascade(ai, body, requestedCount, undefined, clientAbort.signal),
        clientAbort.signal
      );
      if (!res.writableEnded) {
        res.json({
          model: modelUsed,
          count: questions.length,
          questions,
        });
      }
    } catch (err) {
      if (res.writableEnded) return;
      const allDaily = Boolean((err as { allDailyExhausted?: boolean })?.allDailyExhausted);
      const { status, message, quotaExhausted } = classifyGeminiError(err, allDaily);
      res.status(status).json({ error: message, quotaExhausted: Boolean(quotaExhausted) });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const useViteDev =
    process.env.NODE_ENV === 'development' ||
    (!fs.existsSync(distIndex) && process.env.NODE_ENV !== 'production');

  if (useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distIndex)) {
    const gzipCache = new Map<string, Buffer>();

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const reqPath = req.path === '/' ? '/index.html' : req.path;
      const ext = path.extname(reqPath).toLowerCase();
      const mime = COMPRESSIBLE_EXT_MIME[ext];
      const acceptEncoding = req.headers['accept-encoding'] || '';
      if (!mime || !/\bgzip\b/i.test(String(acceptEncoding))) {
        next();
        return;
      }

      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = path.join(distDir, safeRel);
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        next();
        return;
      }

      const isIndexOrSw =
        reqPath === '/index.html' || reqPath.endsWith('/sw.js') || reqPath === '/registerSW.js';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader(
        'Cache-Control',
        isIndexOrSw
          ? 'no-cache, no-store, must-revalidate'
          : reqPath.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=3600'
      );

      let gz = gzipCache.get(fullPath);
      if (!gz) {
        const raw = fs.readFileSync(fullPath);
        gz = zlib.gzipSync(raw, { level: 6 });
        if (gzipCache.size < 120) {
          gzipCache.set(fullPath, gz);
        }
      }
      if (req.method === 'HEAD') {
        res.status(200).end();
      } else {
        res.send(gz);
      }
    });

    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const isHtmlOrSw =
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js');
          res.setHeader(
            'Cache-Control',
            isHtmlOrSw
              ? 'no-cache, no-store, must-revalidate'
              : filePath.includes(`${path.sep}assets${path.sep}`)
                ? 'public, max-age=31536000, immutable'
                : 'public, max-age=3600'
          );
        },
      })
    );
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(
      `CBT server listening on http://${HOST}:${PORT} (mode: ${useViteDev ? 'vite-dev' : 'prod-dist'}, models: ${PRIMARY_MODEL} -> ${FALLBACK_MODEL})`
    );
  });
}

void startServer();


