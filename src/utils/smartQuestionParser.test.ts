import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRawTextToQuestions,
  parseDocxHtmlToQuestions,
  parseRecordsToQuestions,
} from './smartQuestionParser';

test('parses messy copy-paste text with mixed numbering, inline keys, and bottom answer key block', () => {
  const messy = `
1. Rukun Islam yang pertama adalah...
A. Shalat
B. Syahadat *
C. Zakat
D. Puasa
E. Haji

2) [PG Kompleks] Manakah yang termasuk kitab suci samawi?
(A) Taurat
(B) Zabur
(C) Sutasoma
(D) Injil
Jawaban: A, B, D

Soal 3: [Benar/Salah] Al-Quran diturunkan secara berangsur-angsur selama 22 tahun 2 bulan 22 hari.

4. [Menjodohkan] Pasangkan istilah berikut:
Idzhar -> Jelas
Ikhfa -> Samar
Iqlab -> Membalik

5. [Uraian] Jelaskan pengertian zakat mal!

Kunci Jawaban:
3. Benar
5. Zakat harta yang telah mencapai nisab dan haul.
  `;

  const drafts = parseRawTextToQuestions(messy);
  assert.equal(drafts.length, 5);

  assert.equal(drafts[0].question.tipe, 'PG');
  assert.equal(drafts[0].question.kunciPG, 'B');
  assert.equal(drafts[0].status, 'valid');

  assert.equal(drafts[1].question.tipe, 'PG_KOMPLEKS');
  assert.deepEqual(drafts[1].question.kunciKompleks, ['A', 'B', 'D']);

  assert.equal(drafts[2].question.tipe, 'BENAR_SALAH');
  assert.equal(drafts[2].question.kunciBenarSalah, 'BENAR');

  assert.equal(drafts[3].question.tipe, 'MENJODOHKAN');
  assert.equal(drafts[3].question.pasangan?.length, 3);

  assert.equal(drafts[4].question.tipe, 'URAIAN');
  assert.ok(drafts[4].question.rubrikUraian?.includes('nisab'));
});

test('parses docx HTML with embedded images and green-highlighted answers', () => {
  const html = `
    <p>1. Perhatikan gambar berikut! <img src="data:image/png;base64,AAA" /> Apa nama bangun tersebut?</p>
    <p>A. Segitiga</p>
    <p><span style="color:#008000">B. Lingkaran</span></p>
    <p>C. Persegi</p>
    <p>D. Trapesium</p>
  `;
  const drafts = parseDocxHtmlToQuestions(html);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].question.gambarUrl, 'data:image/png;base64,AAA');
  assert.equal(drafts[0].question.kunciPG, 'B');
  assert.equal(drafts[0].status, 'valid');
});

test('flags missing answer key as needs_key in preview', () => {
  const drafts = parseRecordsToQuestions([
    {
      Tipe: 'PG',
      Pertanyaan: '2 + 2 = ?',
      Opsi_A: '3',
      Opsi_B: '4',
      Opsi_C: '5',
      Opsi_D: '6',
      Kunci: '',
    },
  ]);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].status, 'needs_key');
});

test('preserves inline data tables inside docx questions into sanitized pertanyaanHtml', () => {
  const html = `
    <p>1. Perhatikan tabel nilai berikut:</p>
    <table>
      <tr><th>Siswa</th><th>Skor</th></tr>
      <tr><td>Ahmad</td><td>92</td></tr>
      <tr><td>Budi</td><td>85</td></tr>
    </table>
    <p>Siapakah peraih skor tertinggi?</p>
    <p>A. Budi</p>
    <p>B. Ahmad *</p>
  `;
  const drafts = parseDocxHtmlToQuestions(html);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].question.kunciPG, 'B');
  assert.ok(drafts[0].question.pertanyaanHtml?.includes('<table>'));
  assert.ok(drafts[0].question.pertanyaanHtml?.includes('Ahmad'));
  assert.ok(drafts[0].question.pertanyaan.includes('Ahmad | 92'));
});
