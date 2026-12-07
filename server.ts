import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const MAX_BATCH_COUNT = 10;
const PER_ATTEMPT_TIMEOUT_MS = 24_000;
const MODEL_COOLDOWN_MS = 35_000;
const MAX_CONCURRENT_AI_CALLS = 2;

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
}

interface AttemptSpec {
  model: string;
  thinkingLevel: ThinkingLevel;
  delayBeforeMs: number;
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedKeySignature = '';

// Cooldown tracker so congested models don't waste retry budget on consecutive batches
const modelCooldownUntil = new Map<string, number>();

// Lightweight FIFO concurrency queue to prevent burst 429 across simultaneous users
let activeAiCalls = 0;
const pendingAiQueue: Array<() => void> = [];

async function runWithConcurrencyLimit<T>(task: () => Promise<T>): Promise<T> {
  if (activeAiCalls >= MAX_CONCURRENT_AI_CALLS) {
    await new Promise<void>((resolve) => {
      pendingAiQueue.push(resolve);
    });
  }
  activeAiCalls += 1;
  try {
    return await task();
  } finally {
    activeAiCalls = Math.max(0, activeAiCalls - 1);
    const next = pendingAiQueue.shift();
    if (next) next();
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

const QUESTION_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  required: ['questions'],
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['tipe', 'pertanyaan', 'kunciJawaban', 'pembahasan'],
        properties: {
          tipe: {
            type: Type.STRING,
            description:
              'Harus salah satu dari: PG, PG_KOMPLEKS, BENAR_SALAH, ISIAN, URAIAN, MENJODOHKAN',
          },
          pertanyaan: {
            type: Type.STRING,
            description: 'Teks pertanyaan utama yang jelas, lengkap, dan siap diujikan.',
          },
          pertanyaanHtml: {
            type: Type.STRING,
            description:
              'Opsional HTML aman (<p>, <table><thead><tr><th>...</th></tr></thead><tbody>...</tbody></table>, <strong>, <sup>, <sub>, <br>) jika soal memakai tabel data, rumus berformat, atau kutipan paragraf.',
          },
          opsiA: { type: Type.STRING },
          opsiB: { type: Type.STRING },
          opsiC: { type: Type.STRING },
          opsiD: { type: Type.STRING },
          opsiE: { type: Type.STRING },
          kunciJawaban: {
            type: Type.STRING,
            description:
              'WAJIB DIISI untuk semua tipe! PG: huruf saja ("A"/"B"/"C"/"D"/"E"); PG_KOMPLEKS: misal "A, C, D"; BENAR_SALAH: "BENAR" atau "SALAH"; ISIAN: "jawaban1 | jawaban2"; URAIAN: pedoman penilaian; MENJODOHKAN: ringkasan pasangan.',
          },
          kunciPG: {
            type: Type.STRING,
            description:
              'Untuk tipe PG: WAJIB tepat 1 huruf kapital (A, B, C, D, atau E). JANGAN menulis teks jawaban di sini.',
          },
          kunciKompleks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Untuk tipe PG_KOMPLEKS: daftar huruf benar saja, misal ["A","C","D"].',
          },
          kunciBenarSalah: {
            type: Type.STRING,
            description: 'Untuk tipe BENAR_SALAH: BENAR atau SALAH.',
          },
          kunciIsian: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Untuk tipe ISIAN: variasi jawaban benar singkat.',
          },
          rubrikUraian: {
            type: Type.STRING,
            description: 'Untuk tipe URAIAN: pedoman penskoran / kunci jawaban esai lengkap.',
          },
          pasangan: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['kiri', 'kanan'],
              properties: {
                kiri: { type: Type.STRING },
                kanan: { type: Type.STRING },
              },
            },
            description: 'Untuk tipe MENJODOHKAN: minimal 3 pasangan kiri dan kanan.',
          },
          pembahasan: {
            type: Type.STRING,
            description: 'Pembahasan ringkas dan akurat mengenai jawaban benar.',
          },
        },
      },
    },
  },
};

function buildServerSystemInstruction(body: GenerateBatchBody): string {
  const includeTable = Boolean(body.includeTable);
  const includeExplanation = body.includeExplanation !== false;
  return [
    'Anda adalah pakar pembuat soal asesmen / CBT profesional untuk jenjang Madrasah Aliyah / SMA dan umum.',
    'Tugas Anda adalah menghasilkan butir soal bermutu tinggi dalam format JSON sesuai schema.',
    'Aturan ketat:',
    '- Pastikan seluruh isi akurat secara keilmuan, tidak ambigu, dan bebas teks placeholder.',
    '- Untuk tipe PG: wajib isi opsiA, opsiB, opsiC, opsiD, dan opsiE (atau minimal A-D) serta kunciPG tepat satu huruf (A/B/C/D/E).',
    '- Untuk tipe PG_KOMPLEKS: wajib isi opsiA-opsiE dan kunciKompleks minimal 2 huruf jawaban benar.',
    '- Untuk tipe BENAR_SALAH: buat pernyataan tegas yang bernilai benar/salah dan isi kunciBenarSalah dengan "BENAR" atau "SALAH".',
    '- Untuk tipe ISIAN: isi kunciIsian berupa array berisi 1-3 variasi penulisan jawaban singkat yang benar.',
    '- Untuk tipe URAIAN: isi rubrikUraian secara rinci beserta poin penilaian.',
    '- Untuk tipe MENJODOHKAN: isi pasangan minimal 3 butir {kiri, kanan} yang sepadan dan logis.',
    includeTable
      ? '- Sertakan tabel HTML bersih (<table><thead>...</thead><tbody>...</tbody></table>) di field pertanyaanHtml bila relevan untuk data, jadwal, perbandingan, atau hitungan.'
      : '- Isi pertanyaanHtml hanya jika soal membutuhkan tabel HTML, rumus pangkat/indeks (<sup>/<sub>), atau format paragraf rapi.',
    includeExplanation
      ? '- Isi field pembahasan secara singkat, jelas, dan edukatif.'
      : '- Field pembahasan boleh dikosongkan.',
    '- Setiap soal harus unik dan tidak mengulang stem/pertanyaan yang sudah ada pada daftar pengecualian.',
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
    ? body.avoidStems.map((s) => String(s).trim()).filter(Boolean).slice(-45)
    : [];

  const typeInstruction =
    mode === 'CAMPURAN'
      ? 'Buat variasi tipe soal secara proporsional (campuran PG, PG_KOMPLEKS, BENAR_SALAH, ISIAN, URAIAN, dan/atau MENJODOHKAN sesuai kecocokan materi dan instruksi pengguna).'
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
      `Konteks Batch: Ini adalah batch ${body.batchIndex ?? 1} dari ${body.totalBatches}. Buat variasi sudut pandang, konsep, dan konteks soal yang berbeda dari batch lain.`
    );
  }

  if (referenceMaterial) {
    sections.push(
      `Materi / Kisi-kisi Referensi Tambahan:\n"""\n${referenceMaterial.slice(0, 14000)}\n"""`
    );
  }

  if (avoidStems.length > 0) {
    sections.push(
      `Daftar topik/pertanyaan yang SUDAH dibuat (JANGAN diulang atau mirip persis):\n- ${avoidStems.join('\n- ')}`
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

function isRateLimitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  return status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit|429/i.test(message);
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

function classifyGeminiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const rawStatus = (err as { status?: number })?.status;

  if (isAuthError(err)) {
    return {
      status: 403,
      message:
        'Akses Gemini AI ditolak atau API key server tidak valid. Periksa kunci GEMINI_API_KEY di panel Settings > Secrets.',
    };
  }
  if (isRateLimitError(err)) {
    return {
      status: 429,
      message:
        'Antrean AI sedang padat (429). Sistem akan otomatis mencoba ulang, atau klik Coba Lagi beberapa detik lagi.',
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
      message: `Permintaan tidak dapat diproses oleh AI: ${rawMessage}`,
    };
  }
  return {
    status: 502,
    message: rawMessage || 'Gagal menghubungi layanan Gemini AI pada server.',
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

  // Try extracting outermost JSON object or array if commentary leaked around JSON
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = tryParse(cleaned.slice(firstBrace, lastBrace + 1));
    if (sliced && sliced.length > 0) return sliced;
  }
  throw new Error('Format JSON soal dari AI belum lengkap.');
}

async function callWithTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`TIMEOUT: Model ${label} melebihi batas waktu ${Math.round(timeoutMs / 1000)} detik.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function buildAttemptSchedule(difficulty?: string): AttemptSpec[] {
  const now = Date.now();
  const primaryCooling = (modelCooldownUntil.get(PRIMARY_MODEL) ?? 0) > now;
  const fallbackCooling = (modelCooldownUntil.get(FALLBACK_MODEL) ?? 0) > now;
  const primaryLevel =
    difficulty === 'HOTS / Penalaran' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;

  if (primaryCooling && !fallbackCooling) {
    return [
      { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 0 },
      { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 1400 },
      { model: PRIMARY_MODEL, thinkingLevel: ThinkingLevel.LOW, delayBeforeMs: 2200 },
      { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 3200 },
    ];
  }

  return [
    { model: PRIMARY_MODEL, thinkingLevel: primaryLevel, delayBeforeMs: 0 },
    { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 400 },
    { model: FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayBeforeMs: 1800 },
    { model: PRIMARY_MODEL, thinkingLevel: ThinkingLevel.LOW, delayBeforeMs: 2800 },
  ];
}

async function generateWithCascade(
  ai: GoogleGenAI,
  body: GenerateBatchBody,
  batchCount: number
): Promise<{ questions: unknown[]; modelUsed: string }> {
  const systemInstruction = buildServerSystemInstruction(body);
  const contents = buildServerUserPrompt(body, batchCount);
  const schedule = buildAttemptSchedule(body.difficulty);

  let lastError: unknown;
  for (let i = 0; i < schedule.length; i++) {
    const spec = schedule[i];
    if (spec.delayBeforeMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, spec.delayBeforeMs));
    }

    try {
      const response = await callWithTimeout(
        ai.models.generateContent({
          model: spec.model,
          contents,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: QUESTION_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: spec.thinkingLevel },
          },
        }),
        PER_ATTEMPT_TIMEOUT_MS,
        spec.model
      );

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new Error('AI mengembalikan respons kosong.');
      }

      const items = parseQuestionsJson(text);
      if (items.length === 0) {
        throw new Error('AI belum menghasilkan daftar soal pada respons JSON.');
      }

      modelCooldownUntil.delete(spec.model);
      return { questions: items, modelUsed: spec.model };
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[AI Generator] Attempt ${i + 1}/${schedule.length} (${spec.model}) failed: ${errMsg}`
      );

      if (isRateLimitError(err)) {
        modelCooldownUntil.set(spec.model, Date.now() + MODEL_COOLDOWN_MS);
      }

      if (!isRetryableError(err)) {
        break;
      }
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // Permissive CORS for /api/* across preview, shared, and installed PWA origins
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
    res.json({
      ok: true,
      model: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      maxPerBatch: MAX_BATCH_COUNT,
      activeCalls: activeAiCalls,
      primaryCoolingDown: (modelCooldownUntil.get(PRIMARY_MODEL) ?? 0) > now,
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

    const requestedCount = Math.max(1, Math.min(MAX_BATCH_COUNT, Math.round(Number(body.count) || 5)));

    try {
      const { questions, modelUsed } = await runWithConcurrencyLimit(() =>
        generateWithCascade(ai, body, requestedCount)
      );
      res.json({
        model: modelUsed,
        count: questions.length,
        questions,
      });
    } catch (err) {
      const { status, message } = classifyGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Never let unknown /api/* fall through to HTML SPA fallback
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
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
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

