import { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import * as XLSX from 'xlsx';

function sanitizeCsvCell(val: unknown): string {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsvString(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');
}

export function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function parseCsvString(csvText: string): Record<string, string>[] {
  const text = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = r[idx] ?? '';
    });
    return obj;
  });
}

export function downloadQuestionTemplateCsv() {
  const headers = [
    'Tipe',
    'Pertanyaan',
    'Opsi_A',
    'Opsi_B',
    'Opsi_C',
    'Opsi_D',
    'Opsi_E',
    'Kunci',
    'Bobot',
    'Pembahasan',
  ];
  const sampleRows = [
    [
      'PG',
      'Hukum bacaan nun sukun bertemu huruf ba disebut...',
      'Idzhar Halqi',
      'Iqlab',
      'Idgham Bighunnah',
      'Ikhfa Haqiqi',
      'Idgham Bilaghunnah',
      'B',
      '1',
      'Nun mati bertemu ba dibaca iqlab (mengganti bunyi nun menjadi mim).',
    ],
    [
      'PG_KOMPLEKS',
      'Manakah yang termasuk rukun iman? (Pilih lebih dari satu)',
      'Iman kepada Allah SWT',
      'Membayar zakat fitrah',
      'Iman kepada Malaikat',
      'Melaksanakan haji',
      'Iman kepada Kitab-kitab Allah',
      'A, C, E',
      '2',
      'Rukun iman berjumlah 6 perkara.',
    ],
    [
      'BENAR_SALAH',
      'Surah Al-Fatihah terdiri dari 7 ayat dan diturunkan di Kota Makkah.',
      '',
      '',
      '',
      '',
      '',
      'Benar',
      '1',
      'Al-Fatihah termasuk golongan surah Makkiyah.',
    ],
    [
      'MENJODOHKAN',
      'Pasangkan nama kitab suci berikut dengan nabi penerimanya!',
      '',
      '',
      '',
      '',
      '',
      'Taurat->Nabi Musa AS; Zabur->Nabi Daud AS; Injil->Nabi Isa AS; Al-Quran->Nabi Muhammad SAW',
      '2',
      'Empat kitab suci utama beserta nabi penerimanya.',
    ],
    [
      'ISIAN',
      'Ibu kota negara Indonesia yang baru bernama...',
      '',
      '',
      '',
      '',
      '',
      'Nusantara|IKN',
      '1',
      'Ibu Kota Nusantara terletak di Kalimantan Timur.',
    ],
    [
      'URAIAN',
      'Jelaskan perbedaan antara zakat fitrah dan zakat mal secara singkat!',
      '',
      '',
      '',
      '',
      '',
      'Zakat fitrah wajib dikeluarkan setiap muslim di bulan Ramadhan berupa makanan pokok, sedangkan zakat mal dikenakan atas harta yang mencapai nisab dan haul.',
      '4',
      'Rubrik penilaian kelengkapan konsep nisab, haul, dan waktu pelaksanaan.',
    ],
  ];

  const csv = toCsvString(headers, sampleRows);
  downloadTextFile('template-soal-cbt-ma-nurul-hijrah.csv', csv);
}

export async function downloadQuestionTemplateDocx() {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text: 'TEMPLATE SOAL RESMI - CBT MA NURUL HIJRAH',
                bold: true,
                size: 28,
                color: '064E3B',
              }),
            ],
          }),
          new Paragraph({
            text: 'Panduan Singkat: Anda dapat mengisi tabel di bawah ini ATAU mengetik soal bernomor biasa (1., A., B., C., D., Kunci: A). Untuk soal bergambar, cukup tempelkan gambar langsung di sel/baris pertanyaan.',
          }),
          new Paragraph({ text: '' }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: ['Tipe', 'Pertanyaan', 'Opsi_A', 'Opsi_B', 'Opsi_C', 'Opsi_D', 'Opsi_E', 'Kunci', 'Bobot'].map(
                  (h) =>
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: h, bold: true })],
                        }),
                      ],
                    })
                ),
              }),
              new TableRow({
                children: [
                  'PG',
                  'Berapakah hasil dari 12 x 8 + 4?',
                  '96',
                  '100',
                  '104',
                  '92',
                  '88',
                  'B',
                  '1',
                ].map((c) => new TableCell({ children: [new Paragraph(c)] })),
              }),
              new TableRow({
                children: [
                  'PG_KOMPLEKS',
                  'Pilih dua bilangan prima di bawah ini!',
                  '4',
                  '7',
                  '9',
                  '11',
                  '15',
                  'B, D',
                  '2',
                ].map((c) => new TableCell({ children: [new Paragraph(c)] })),
              }),
              new TableRow({
                children: [
                  'BENAR_SALAH',
                  'Air mendidih pada suhu 100 derajat Celcius pada tekanan 1 atm.',
                  '-',
                  '-',
                  '-',
                  '-',
                  '-',
                  'Benar',
                  '1',
                ].map((c) => new TableCell({ children: [new Paragraph(c)] })),
              }),
              new TableRow({
                children: [
                  'MENJODOHKAN',
                  'Pasangkan besaran dengan satuannya!',
                  '-',
                  '-',
                  '-',
                  '-',
                  '-',
                  'Panjang->Meter; Massa->Kilogram; Waktu->Sekon',
                  '2',
                ].map((c) => new TableCell({ children: [new Paragraph(c)] })),
              }),
              new TableRow({
                children: [
                  'URAIAN',
                  'Jelaskan manfaat fotosintesis bagi makhluk hidup!',
                  '-',
                  '-',
                  '-',
                  '-',
                  '-',
                  'Menghasilkan oksigen dan glukosa sebagai sumber energi.',
                  '4',
                ].map((c) => new TableCell({ children: [new Paragraph(c)] })),
              }),
            ],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'template-soal-cbt-ma-nurul-hijrah.docx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportToExcelFile(filename: string, sheetName: string, rows: Record<string, unknown>[]) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}
