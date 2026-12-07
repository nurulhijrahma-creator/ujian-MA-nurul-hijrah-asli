import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRawTextToQuestions,
  parseDocxHtmlToQuestions,
  parseRecordsToQuestions,
  parseSpreadsheetGridToQuestions,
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

test('extracts images for both question stem and options (inline and next-line)', () => {
  const html = `
    <p>1. Perhatikan bangun ruang berikut:</p>
    <p><img src="data:image/png;base64,STEM1" /></p>
    <p>Manakah jaring-jaring yang tepat?</p>
    <p>A. <img src="data:image/jpeg;base64,OPTA" /> Jaring Kubus</p>
    <p>B. <img src="data:image/webp;base64,OPTB" /></p>
    <p>C.</p>
    <p><img src="data:image/x-png;base64,OPTC" /></p>
    <p>D. Tidak ada yang benar</p>
    <p>Kunci: B</p>
  `;
  const drafts = parseDocxHtmlToQuestions(html);
  assert.equal(drafts.length, 1);
  const q = drafts[0].question;
  assert.equal(q.tipe, 'PG');
  assert.equal(q.kunciPG, 'B');
  assert.equal(q.gambarUrl, 'data:image/png;base64,STEM1');
  assert.equal(q.opsi?.A, 'Jaring Kubus');
  assert.equal(q.opsiImages?.A, 'data:image/jpeg;base64,OPTA');
  assert.equal(q.opsiImages?.B, 'data:image/webp;base64,OPTB');
  assert.equal(q.opsiImages?.C, 'data:image/png;base64,OPTC');
  assert.equal(q.opsi?.D, 'Tidak ada yang benar');
  assert.equal(drafts[0].status, 'valid');
});

test('keeps multiple images in question stem without discarding secondary images', () => {
  const html = `
    <p>1. Bandingkan gambar 1 <img src="data:image/png;base64,ONE" /> dan gambar 2 <img src="data:image/png;base64,TWO" />!</p>
    <p>A. Sama</p>
    <p>B. Berbeda *</p>
  `;
  const drafts = parseDocxHtmlToQuestions(html);
  assert.equal(drafts.length, 1);
  const q = drafts[0].question;
  assert.equal(q.gambarUrl, 'data:image/png;base64,ONE');
  assert.ok(q.pertanyaanHtml?.includes('data:image/png;base64,TWO'));
  assert.ok(!q.pertanyaanHtml?.includes('data:image/png;base64,ONE'));
  assert.equal(q.kunciPG, 'B');
});

test('extracts images from Word layout tables and spreadsheet tables with opsi/gambar columns', () => {
  const layoutTableHtml = `
    <table>
      <tr>
        <td>1</td>
        <td>
          <p>Perhatikan gambar di bawah ini!</p>
          <p><img src="data:image/bmp;base64,Qk1TEST" /></p>
          <p>A. <img src="data:image/png;base64,AIMG" /></p>
          <p><span style="color:#00b050">B. <img src="data:image/png;base64,BIMG" /></span></p>
        </td>
      </tr>
    </table>
  `;
  const layoutDrafts = parseDocxHtmlToQuestions(layoutTableHtml);
  assert.equal(layoutDrafts.length, 1);
  assert.equal(layoutDrafts[0].question.gambarUrl, 'data:image/bmp;base64,Qk1TEST');
  assert.equal(layoutDrafts[0].question.opsiImages?.A, 'data:image/png;base64,AIMG');
  assert.equal(layoutDrafts[0].question.opsiImages?.B, 'data:image/png;base64,BIMG');
  assert.equal(layoutDrafts[0].question.kunciPG, 'B');

  const spreadsheetDrafts = parseRecordsToQuestions([
    {
      Tipe: 'PG',
      Pertanyaan: 'Pilih lambang yang benar',
      Gambar: 'https://example.com/stem.png',
      Opsi_A: 'https://example.com/opt-a.png',
      Opsi_B: 'Pilihan B',
      Gambar_B: 'https://example.com/opt-b.jpg',
      Kunci: 'A',
    },
  ]);
  assert.equal(spreadsheetDrafts.length, 1);
  assert.equal(spreadsheetDrafts[0].question.gambarUrl, 'https://example.com/stem.png');
  assert.equal(spreadsheetDrafts[0].question.opsiImages?.A, 'https://example.com/opt-a.png');
  assert.equal(spreadsheetDrafts[0].question.opsiImages?.B, 'https://example.com/opt-b.jpg');
  assert.equal(spreadsheetDrafts[0].question.opsi?.B, 'Pilihan B');
});

test('handles image-only question stems cleanly without spilling options into pertanyaan', () => {
  const html = `
    <p>1. <img src="data:image/png;base64,ONLYIMG" /></p>
    <p>A. Pilihan satu *</p>
    <p>B. Pilihan dua</p>
  `;
  const drafts = parseDocxHtmlToQuestions(html);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].question.gambarUrl, 'data:image/png;base64,ONLYIMG');
  assert.equal(drafts[0].question.pertanyaan, '[Soal Bergambar]');
  assert.equal(drafts[0].question.kunciPG, 'A');
});

test('parses No | Jenis | Isi | Jawaban Word table & Excel grid format with stem and option images', () => {
  const wordTableHtml = `
    <table>
      <tr><td colspan="4">Form Import Soal Pilihan Ganda berdasarkan Topik yang dipilih</td></tr>
      <tr><td colspan="4">Jawaban diisi dengan angka 1 untuk jawaban benar, 0 untuk jawaban salah</td></tr>
      <tr><th>No</th><th>Jenis</th><th>Isi</th><th>Jawaban</th></tr>
      <tr><td></td><td>SOAL</td><td>Perintah berlomba dalam kebaikan terdapat pada ayat... <img src="data:image/png;base64,STEMWORD" /></td><td></td></tr>
      <tr><td></td><td>JAWABAN</td><td>Wa anzalna ilaikal kitaba</td><td>0</td></tr>
      <tr><td>1</td><td>JAWABAN</td><td>Fastabiqul khairat <img src="data:image/jpeg;base64,OPTBWORD" /></td><td>1</td></tr>
      <tr><td></td><td>JAWABAN</td><td><img src="data:image/png;base64,OPTCWORD" /></td><td>0</td></tr>
      <tr><td></td><td>SOAL</td><td>Pilih dua jawaban yang benar!</td><td></td></tr>
      <tr><td></td><td>JAWABAN</td><td>Opsi satu</td><td>1</td></tr>
      <tr><td>2</td><td>JAWABAN</td><td>Opsi dua</td><td>0</td></tr>
      <tr><td></td><td>JAWABAN</td><td>Opsi tiga</td><td>1</td></tr>
    </table>
  `;
  const wordDrafts = parseDocxHtmlToQuestions(wordTableHtml);
  assert.equal(wordDrafts.length, 2);
  assert.equal(wordDrafts[0].question.tipe, 'PG');
  assert.equal(wordDrafts[0].question.kunciPG, 'B');
  assert.equal(wordDrafts[0].question.gambarUrl, 'data:image/png;base64,STEMWORD');
  assert.equal(wordDrafts[0].question.opsi?.B, 'Fastabiqul khairat');
  assert.equal(wordDrafts[0].question.opsiImages?.B, 'data:image/jpeg;base64,OPTBWORD');
  assert.equal(wordDrafts[0].question.opsiImages?.C, 'data:image/png;base64,OPTCWORD');
  assert.equal(wordDrafts[1].question.tipe, 'PG_KOMPLEKS');
  assert.deepEqual(wordDrafts[1].question.kunciKompleks, ['A', 'C']);

  const excelGrid = [
    ['Form Import Soal Pilihan Ganda berdasarkan Topik yang dipilih', '', '', ''],
    ['Cell yang berwarna kuning tidak perlu diisi', '', '', ''],
    ['No', 'Jenis', 'Isi', 'Jawaban'],
    ['', 'SOAL', 'Perhatikan gambar berikut [[IMG_0]]', ''],
    ['', 'JAWABAN', 'Pilihan salah', '0'],
    ['1', 'JAWABAN', '[[IMG_1]]', '1'],
  ];
  const gridDrafts = parseSpreadsheetGridToQuestions(excelGrid, [
    'data:image/png;base64,XLSSTEM',
    'data:image/png;base64,XLSOPTB',
  ]);
  assert.equal(gridDrafts.length, 1);
  assert.equal(gridDrafts[0].question.pertanyaan, 'Perhatikan gambar berikut');
  assert.equal(gridDrafts[0].question.gambarUrl, 'data:image/png;base64,XLSSTEM');
  assert.equal(gridDrafts[0].question.opsiImages?.B, 'data:image/png;base64,XLSOPTB');
  assert.equal(gridDrafts[0].question.kunciPG, 'B');
});
