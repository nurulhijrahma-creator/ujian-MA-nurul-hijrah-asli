import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiGeneratorError,
  buildGenerationBatches,
  generateQuestionsInBatches,
  mergeBatchIntoDrafts,
  normalizeRawAiQuestion,
  resolveAdaptiveBatchSize,
  validateAiGeneratorConfig,
} from './aiQuestionGenerator';

test('validateAiGeneratorConfig rejects empty prompt and invalid counts without capping large counts', () => {
  assert.ok(
    validateAiGeneratorConfig({ prompt: '  ', totalCount: 10, defaultWeight: 1 })
  );
  assert.ok(
    validateAiGeneratorConfig({ prompt: 'Fiqih Bab Zakat', totalCount: 0, defaultWeight: 1 })
  );
  assert.equal(
    validateAiGeneratorConfig({
      prompt: 'Buat 120 soal SKI tentang Khulafaur Rasyidin HOTS',
      totalCount: 120,
      defaultWeight: 2,
    }),
    null
  );
});

test('buildGenerationBatches splits arbitrary unlimited question counts cleanly', () => {
  assert.deepEqual(buildGenerationBatches(1, 10), [1]);
  assert.deepEqual(buildGenerationBatches(10, 10), [10]);
  assert.deepEqual(buildGenerationBatches(35, 10), [10, 10, 10, 5]);
  const hundred = buildGenerationBatches(100, 10);
  assert.equal(hundred.length, 10);
  assert.equal(
    hundred.reduce((a, b) => a + b, 0),
    100
  );
});

test('normalizeRawAiQuestion supports all CBT question types and sanitizes tables', () => {
  const pg = normalizeRawAiQuestion(
    {
      tipe: 'PG',
      pertanyaan: 'Perhatikan tabel berikut. Berapakah nisab zakat emas?',
      pertanyaanHtml:
        '<p>Perhatikan tabel:</p><table><thead><tr><th>Jenis</th><th>Nisab</th></tr></thead><tbody><tr><td>Emas</td><td>85 gram</td></tr></tbody></table><script>alert(1)</script>',
      opsiA: '75 gram',
      opsiB: '85 gram',
      opsiC: '95 gram',
      opsiD: '100 gram',
      opsiE: '120 gram',
      kunciPG: 'B',
      pembahasan: 'Nisab zakat emas adalah 85 gram.',
    },
    { fallbackMode: 'PG', defaultWeight: 2, indexSeed: 1 }
  );
  assert.ok(pg);
  assert.equal(pg.status, 'valid');
  assert.equal(pg.question.tipe, 'PG');
  assert.equal(pg.question.kunciPG, 'B');
  assert.equal(pg.question.bobot, 2);
  assert.ok(pg.question.pertanyaanHtml?.includes('<table>'));
  assert.equal(pg.question.pertanyaanHtml?.includes('<script>'), false);

  const kompleks = normalizeRawAiQuestion(
    {
      tipe: 'PG_KOMPLEKS',
      pertanyaan: 'Pilih dua syarat wajib haji!',
      opsiA: 'Islam',
      opsiB: 'Kaya mendadak',
      opsiC: 'Baligh',
      opsiD: 'Berakal',
      kunciKompleks: ['A', 'C', 'D'],
    },
    { fallbackMode: 'CAMPURAN', defaultWeight: 1, indexSeed: 2 }
  );
  assert.ok(kompleks);
  assert.equal(kompleks.status, 'valid');
  assert.deepEqual(kompleks.question.kunciKompleks, ['A', 'C', 'D']);

  const bs = normalizeRawAiQuestion(
    {
      tipe: 'BENAR_SALAH',
      pertanyaan: 'Surah Al-Fatihah diturunkan di Makkah.',
      kunciBenarSalah: 'BENAR',
    },
    { fallbackMode: 'CAMPURAN', defaultWeight: 1, indexSeed: 3 }
  );
  assert.ok(bs);
  assert.equal(bs.status, 'valid');
  assert.equal(bs.question.kunciBenarSalah, 'BENAR');

  const jodoh = normalizeRawAiQuestion(
    {
      tipe: 'MENJODOHKAN',
      pertanyaan: 'Pasangkan istilah tajwid berikut:',
      pasangan: [
        { kiri: 'Iqlab', kanan: 'Menukar bunyi nun sukun menjadi mim' },
        { kiri: 'Idzhar', kanan: 'Dibaca jelas' },
      ],
    },
    { fallbackMode: 'CAMPURAN', defaultWeight: 1, indexSeed: 4 }
  );
  assert.ok(jodoh);
  assert.equal(jodoh.status, 'valid');
  assert.equal(jodoh.question.pasangan?.length, 2);

  const textKeyFallback = normalizeRawAiQuestion(
    {
      tipe: 'PG',
      pertanyaan: 'Berapakah zakat untuk 125 ekor kambing?',
      opsiA: '1 ekor kambing',
      opsiB: '2 ekor kambing',
      opsiC: '3 ekor kambing',
      opsiD: '4 ekor kambing',
      kunciPG: '2 ekor kambing',
    },
    { fallbackMode: 'PG', defaultWeight: 1, indexSeed: 5 }
  );
  assert.ok(textKeyFallback);
  assert.equal(textKeyFallback.status, 'valid');
  assert.equal(textKeyFallback.question.kunciPG, 'B');

  const kunciJawabanFallback = normalizeRawAiQuestion(
    {
      tipe: 'PG_KOMPLEKS',
      pertanyaan: 'Pilih rukun zakat fitrah:',
      opsiA: 'Niat',
      opsiB: 'Muzakki',
      opsiC: 'Olahraga',
      opsiD: 'Makanan pokok',
      kunciJawaban: 'A, B, D',
    },
    { fallbackMode: 'PG_KOMPLEKS', defaultWeight: 1, indexSeed: 6 }
  );
  assert.ok(kunciJawabanFallback);
  assert.equal(kunciJawabanFallback.status, 'valid');
  assert.deepEqual(kunciJawabanFallback.question.kunciKompleks, ['A', 'B', 'D']);
});

test('mergeBatchIntoDrafts deduplicates overlapping stems across consecutive batches', () => {
  const first = mergeBatchIntoDrafts(
    [],
    [
      {
        tipe: 'PG',
        pertanyaan: 'Siapa khalifah pertama setelah wafatnya Rasulullah SAW?',
        opsiA: 'Abu Bakar',
        opsiB: 'Umar',
        opsiC: 'Utsman',
        opsiD: 'Ali',
        kunciPG: 'A',
      },
    ],
    { fallbackMode: 'PG', defaultWeight: 1 }
  );
  assert.equal(first.addedCount, 1);

  const second = mergeBatchIntoDrafts(
    first.nextDrafts,
    [
      {
        tipe: 'PG',
        pertanyaan: '1. Siapa khalifah pertama setelah wafatnya Rasulullah SAW?',
        opsiA: 'Abu Bakar',
        opsiB: 'Umar',
        opsiC: 'Utsman',
        opsiD: 'Ali',
        kunciPG: 'A',
      },
      {
        tipe: 'ISIAN',
        pertanyaan: 'Sebutkan tahun terjadinya Perang Badar dalam penanggalan Hijriah!',
        kunciIsian: ['2 H', '2 Hijriah'],
      },
    ],
    { fallbackMode: 'CAMPURAN', defaultWeight: 1 }
  );
  assert.equal(second.addedCount, 1);
  assert.equal(second.skippedDuplicateCount, 1);
  assert.equal(second.nextDrafts.length, 2);
});

test('generateQuestionsInBatches chunks into 5-item batches, auto-recovers from transient 429/503, and stops on 403', async () => {
  let callIndex = 0;
  const mockFetch = (async () => {
    callIndex += 1;
    // Simulate a transient 429 on the 2nd batch attempt 1, then recover with fallback model
    if (callIndex === 2) {
      return new Response(JSON.stringify({ error: 'Temporary 429 spike' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const batchNum = callIndex >= 3 ? callIndex - 1 : callIndex;
    const batchLen = batchNum === 3 ? 2 : 5;
    return new Response(
      JSON.stringify({
        model: callIndex >= 3 ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen',
        questions: Array.from({ length: batchLen }, (_, idx) => ({
          tipe: 'PG',
          pertanyaan: `Soal batch ${batchNum} nomor ${idx + 1}`,
          opsiA: 'Benar',
          opsiB: 'Salah 1',
          opsiC: 'Salah 2',
          opsiD: 'Salah 3',
          kunciPG: 'A',
        })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const progressSnapshots: number[] = [];
  const statuses: string[] = [];
  const result = await generateQuestionsInBatches(
    {
      prompt: 'Buat 12 soal Matematika tentang Turunan Fungsi',
      subjectName: 'Matematika',
      gradeLevel: 'XI',
      totalCount: 12,
      questionTypeMode: 'PG',
      difficulty: 'Menengah',
      language: 'Bahasa Indonesia',
      includeTable: false,
      includeExplanation: true,
      referenceMaterial: '',
      defaultWeight: 1,
    },
    {
      fetchImpl: mockFetch,
      retryDelaysMs: [1, 1, 1],
      interBatchDelayMs: 0,
      onProgress: (p) => progressSnapshots.push(p.generatedCount),
      onStatus: (msg) => {
        if (msg) statuses.push(msg);
      },
    }
  );

  assert.equal(callIndex, 4);
  assert.deepEqual(progressSnapshots, [5, 10, 12]);
  assert.equal(result.drafts.length, 12);
  assert.equal(result.modelUsed, 'gemini-3.1-flash-lite');
  assert.equal(result.aborted, false);
  assert.ok(statuses.some((s) => s.includes('mencoba ulang otomatis')));

  // Persistent 429 exhausts client retries cleanly and reports real error
  let retryCalls = 0;
  const failing429Fetch = (async () => {
    retryCalls += 1;
    return new Response(JSON.stringify({ error: 'Upstream quota error' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      generateQuestionsInBatches(
        {
          prompt: 'Buat 5 soal Biologi',
          subjectName: 'Biologi',
          gradeLevel: 'XII',
          totalCount: 5,
          questionTypeMode: 'PG',
          difficulty: 'Dasar (LOTS)',
          language: 'Bahasa Indonesia',
          includeTable: false,
          includeExplanation: true,
          referenceMaterial: '',
          defaultWeight: 1,
        },
        { fetchImpl: failing429Fetch, retryDelaysMs: [1, 1], interBatchDelayMs: 0 }
      ),
    /Upstream quota error/
  );
  assert.equal(retryCalls, 3);

  // Non-retryable 403 fails fast without wasting retry loops
  let authCalls = 0;
  const authFailFetch = (async () => {
    authCalls += 1;
    return new Response(JSON.stringify({ error: 'Invalid API key' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      generateQuestionsInBatches(
        {
          prompt: 'Buat 5 soal Fisika',
          subjectName: 'Fisika',
          gradeLevel: 'XII',
          totalCount: 5,
          questionTypeMode: 'PG',
          difficulty: 'Dasar (LOTS)',
          language: 'Bahasa Indonesia',
          includeTable: false,
          includeExplanation: true,
          referenceMaterial: '',
          defaultWeight: 1,
        },
        { fetchImpl: authFailFetch, retryDelaysMs: [1, 1], interBatchDelayMs: 0 }
      ),
    /Invalid API key/
  );
  assert.equal(authCalls, 1);
});

test('generateQuestionsInBatches supports NDJSON keepalive streams and stops immediately on quotaExhausted', async () => {
  assert.equal(resolveAdaptiveBatchSize({ questionTypeMode: 'PG', includeTable: false }), 5);
  assert.equal(resolveAdaptiveBatchSize({ questionTypeMode: 'CAMPURAN', includeTable: false }), 4);
  assert.equal(resolveAdaptiveBatchSize({ questionTypeMode: 'PG', includeTable: true }), 4);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          JSON.stringify({ type: 'progress', model: 'gemini-3.1-flash-lite' }) + '\n'
        )
      );
      controller.enqueue(
        encoder.encode(
          JSON.stringify({
            type: 'result',
            model: 'gemini-3.1-flash-lite',
            questions: [
              {
                tipe: 'BENAR_SALAH',
                pertanyaan: 'Zakat fitrah wajib ditunaikan sebelum salat Id.',
                kunciBenarSalah: 'BENAR',
              },
            ],
          }) + '\n'
        )
      );
      controller.close();
    },
  });

  const ndjsonFetch = (async () =>
    new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
    })) as typeof fetch;

  const statuses: string[] = [];
  const res = await generateQuestionsInBatches(
    {
      prompt: 'Buat 1 soal Fiqih',
      subjectName: 'Fiqih',
      gradeLevel: 'X',
      totalCount: 1,
      questionTypeMode: 'BENAR_SALAH',
      difficulty: 'Dasar (LOTS)',
      language: 'Bahasa Indonesia',
      includeTable: false,
      includeExplanation: true,
      referenceMaterial: '',
      defaultWeight: 1,
    },
    {
      fetchImpl: ndjsonFetch,
      onStatus: (s) => {
        if (s) statuses.push(s);
      },
    }
  );
  assert.equal(res.drafts.length, 1);
  assert.equal(res.modelUsed, 'gemini-3.1-flash-lite');
  assert.ok(statuses.some((s) => s.includes('gemini-3.1-flash-lite')));

  // Daily quotaExhausted on NDJSON frame must stop immediately with 0 retries
  let dailyCalls = 0;
  const dailyExhaustedFetch = (async () => {
    dailyCalls += 1;
    const errStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              type: 'error',
              status: 429,
              quotaExhausted: true,
              error: 'Kuota harian Gemini API Free Tier telah tercapai.',
            }) + '\n'
          )
        );
        controller.close();
      },
    });
    return new Response(errStream, {
      status: 200,
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
    });
  }) as typeof fetch;

  let caughtErr: unknown;
  try {
    await generateQuestionsInBatches(
      {
        prompt: 'Buat 5 soal Akidah',
        subjectName: 'Akidah Akhlak',
        gradeLevel: 'X',
        totalCount: 5,
        questionTypeMode: 'PG',
        difficulty: 'Menengah',
        language: 'Bahasa Indonesia',
        includeTable: false,
        includeExplanation: true,
        referenceMaterial: '',
        defaultWeight: 1,
      },
      { fetchImpl: dailyExhaustedFetch, retryDelaysMs: [1, 1, 1], interBatchDelayMs: 0 }
    );
  } catch (err) {
    caughtErr = err;
  }

  assert.equal(dailyCalls, 1);
  assert.ok(caughtErr instanceof AiGeneratorError);
  assert.equal((caughtErr as AiGeneratorError).quotaExhausted, true);
  assert.match((caughtErr as Error).message, /Kuota harian Gemini API Free Tier/);
});
