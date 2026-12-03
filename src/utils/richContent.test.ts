import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHtmlTable,
  extractPlainTextFromHtml,
  isSafeMediaUrl,
  parseHtmlTableToMatrix,
  sanitizeQuestionItem,
  sanitizeRichHtml,
} from './richContent';

test('sanitizeRichHtml keeps safe formatting, tables, and images while stripping XSS', () => {
  const dirty = `
    <p>Hitung <strong>luas</strong> 2<sup>3</sup> + H<sub>2</sub>O:</p>
    <script>alert('xss')</script>
    <img src="https://example.com/chart.png" onerror="alert(1)" alt="Grafik" />
    <img src="javascript:alert(1)" />
    <iframe src="https://evil.test"></iframe>
    <table onclick="steal()"><thead><tr><th>No</th><th>Nilai</th></tr></thead><tbody><tr><td>1</td><td>90</td></tr></tbody></table>
  `;

  const clean = sanitizeRichHtml(dirty);
  assert.ok(clean.includes('<strong>luas</strong>'));
  assert.ok(clean.includes('<sup>3</sup>'));
  assert.ok(clean.includes('<sub>2</sub>'));
  assert.ok(clean.includes('<img src="https://example.com/chart.png" alt="Grafik" />'));
  assert.ok(clean.includes('<table><thead><tr><th>No</th><th>Nilai</th></tr></thead><tbody><tr><td>1</td><td>90</td></tr></tbody></table>'));
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('alert'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('<iframe'));
  assert.ok(!clean.includes('javascript:'));
});

test('isSafeMediaUrl blocks javascript/data-html and accepts http/https/data-image', () => {
  assert.equal(isSafeMediaUrl('https://cdn.example.com/pic.jpg'), true);
  assert.equal(isSafeMediaUrl('data:image/jpeg;base64,/9j/4AAQ'), true);
  assert.equal(isSafeMediaUrl('data:image/png;base64,iVBORw0K'), true);
  assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMediaUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeMediaUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
});

test('buildHtmlTable and parseHtmlTableToMatrix round-trip cleanly with HTML escaping', () => {
  const html = buildHtmlTable(
    [
      ['Mata Pelajaran', 'KKM'],
      ['Matematika <Wajib>', '75'],
      ['Fikih', '80'],
    ],
    true
  );
  assert.ok(html.startsWith('<table><thead><tr><th>Mata Pelajaran</th><th>KKM</th></tr></thead>'));
  assert.ok(html.includes('Matematika &lt;Wajib&gt;'));

  const parsed = parseHtmlTableToMatrix(html);
  assert.equal(parsed.hasHeader, true);
  assert.deepEqual(parsed.rows, [
    ['Mata Pelajaran', 'KKM'],
    ['Matematika <Wajib>', '75'],
    ['Fikih', '80'],
  ]);
});

test('extractPlainTextFromHtml formats tables and paragraphs into readable plain text', () => {
  const html = '<p>Perhatikan tabel:</p><table><tr><th>Nama</th><th>Skor</th></tr><tr><td>Ali</td><td>95</td></tr></table>';
  const plain = extractPlainTextFromHtml(html);
  assert.equal(plain, 'Perhatikan tabel:\nNama | Skor\nAli | 95');
});

test('sanitizeQuestionItem cleans unsafe URLs and fills fallback plain text from HTML', () => {
  const sanitized = sanitizeQuestionItem({
    id: 'q1',
    tipe: 'PG',
    pertanyaan: '',
    pertanyaanHtml: '<p>Nilai x adalah <strong>5</strong></p><script>bad()</script>',
    gambarUrl: 'javascript:alert(9)',
    opsiImages: {
      A: 'data:image/png;base64,AAA',
      B: 'javascript:evil()',
    },
    bobot: 2,
  });

  assert.equal(sanitized.pertanyaan, 'Nilai x adalah 5');
  assert.equal(sanitized.pertanyaanHtml, '<p>Nilai x adalah <strong>5</strong></p>');
  assert.equal(sanitized.gambarUrl, undefined);
  assert.deepEqual(sanitized.opsiImages, { A: 'data:image/png;base64,AAA' });
});
