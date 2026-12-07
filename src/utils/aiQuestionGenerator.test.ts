import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGenerationBatches,
  generateQuestionsInBatches,
  mergeBatchIntoDrafts,
  normalizeRawAiQuestion,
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

test('generateQuestionsInBatches streams batches and propagates server errors honestly', async () => {
  let callIndex = 0;
  const mockFetch = (async () => {
    callIndex += 1;
    return new Response(
      JSON.stringify({
        model: 'gemini-4-hydrogen',
        questions: Array.from({ length: callIndex === 1 ? 10 : 5 }, (_, idx) => ({
          tipe: 'PG',
          pertanyaan: `Soal batch ${callIndex} nomor ${idx + 1}`,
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
  const result = await generateQuestionsInBatches(
    {
      prompt: 'Buat 15 soal Matematika tentang Turunan Fungsi',
      subjectName: 'Matematika',
      gradeLevel: 'XI',
      totalCount: 15,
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
      onProgress: (p) => progressSnapshots.push(p.generatedCount),
    }
  );

  assert.equal(callIndex, 2);
  assert.deepEqual(progressSnapshots, [10, 15]);
  assert.equal(result.drafts.length, 15);
  assert.equal(result.aborted, false);

  const failingFetch = (async () =>
    new Response(JSON.stringify({ error: 'Upstream quota error' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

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
        { fetchImpl: failingFetch }
      ),
    /Upstream quota error/
  );
});
