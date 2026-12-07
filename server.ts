import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const MODEL_NAME = 'gemini-4-hydrogen';
const MAX_BATCH_COUNT = 12;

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

let cachedAiClient: GoogleGenAI | null = null;
let cachedKeySignature = '';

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
            description: 'Untuk tipe PG: WAJIB tepat 1 huruf kapital (A, B, C, D, atau E). JANGAN menulis teks jawaban di sini.',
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

function isRetryableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  return /429|503|502|500|UNAVAILABLE|RESOURCE_EXHAUSTED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
    message
  );
}

function classifyGeminiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const rawStatus = (err as { status?: number })?.status;

  if (
    rawStatus === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(rawMessage)
  ) {
    return {
      status: 403,
      message:
        'Akses Gemini AI ditolak atau API key server tidak valid. Periksa kunci GEMINI_API_KEY di panel Settings > Secrets.',
    };
  }
  if (rawStatus === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return {
      status: 429,
      message:
        'Server AI sedang menerima banyak permintaan sekaligus (429). Silakan klik Coba Lagi beberapa detik lagi.',
    };
  }
  if (rawStatus === 404 || /NOT_FOUND/i.test(rawMessage)) {
    return {
      status: 502,
      message: `Model AI (${MODEL_NAME}) tidak ditemukan pada endpoint saat ini.`,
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

async function generateWithRetry(
  ai: GoogleGenAI,
  body: GenerateBatchBody,
  batchCount: number
): Promise<unknown[]> {
  const systemInstruction = buildServerSystemInstruction(body);
  const contents = buildServerUserPrompt(body, batchCount);
  const thinkingLevel =
    body.difficulty === 'HOTS / Penalaran' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: QUESTION_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel },
        },
      });
      const text = (response.text ?? '').trim();
      if (!text) {
        throw new Error('AI mengembalikan respons kosong.');
      }
      const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned) as { questions?: unknown[] } | unknown[];
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.questions)
          ? parsed.questions
          : [];
      if (items.length === 0) {
        throw new Error('AI belum menghasilkan daftar soal pada respons JSON.');
      }
      return items;
    } catch (err) {
      lastError = err;
      if (attempt < 2 && isRetryableError(err)) {
        const delayMs = 700 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      break;
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/ai/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      model: MODEL_NAME,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      maxPerBatch: MAX_BATCH_COUNT,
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
      const questions = await generateWithRetry(ai, body, requestedCount);
      res.json({
        model: MODEL_NAME,
        count: questions.length,
        questions,
      });
    } catch (err) {
      const { status, message } = classifyGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`CBT server listening on http://${HOST}:${PORT} (model: ${MODEL_NAME})`);
  });
}

void startServer();
