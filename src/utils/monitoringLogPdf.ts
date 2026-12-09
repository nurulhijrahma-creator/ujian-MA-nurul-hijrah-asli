import { jsPDF } from 'jspdf';
import type { ExamSession } from '../types';

export interface MonitoringLogRow {
  no: number;
  noPeserta: string;
  namaSiswa: string;
  kelasNama: string;
  mapelNama: string;
  scheduleJudul: string;
  status: ExamSession['status'];
  progressText: string;
  tabViolations: number;
  faceViolations: number;
  reentryAttempts: number;
  volumeViolations: number;
  extraMinutes: number;
  connectionLabel: string;
  violationEntries: Array<{
    timeText: string;
    reason: string;
  }>;
}

export interface MonitoringLogSummary {
  generatedAtText: string;
  scheduleLabel: string;
  totalStudents: number;
  activeCount: number;
  finishedCount: number;
  lockedCount: number;
  totalViolations: number;
  totalFaceViolations: number;
  totalReentryAttempts: number;
  studentsWithViolations: number;
  rows: MonitoringLogRow[];
}

function formatDateTimeId(ts: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString();
  }
}

function formatTimeId(ts: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
    return '--:--';
  }
  try {
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toTimeString().slice(0, 8);
  }
}

export function buildMonitoringLogSummary(
  sessions: ExamSession[],
  scheduleLabel = 'Semua Jadwal Ujian',
  generatedAt = Date.now()
): MonitoringLogSummary {
  const sorted = [...sessions].sort((a, b) => {
    const clsCmp = a.kelasNama.localeCompare(b.kelasNama);
    if (clsCmp !== 0) return clsCmp;
    return a.namaSiswa.localeCompare(b.namaSiswa);
  });

  let activeCount = 0;
  let finishedCount = 0;
  let lockedCount = 0;
  let totalViolations = 0;
  let totalFaceViolations = 0;
  let totalReentryAttempts = 0;
  let studentsWithViolations = 0;

  const rows: MonitoringLogRow[] = sorted.map((s, idx) => {
    if (s.status === 'Mengerjakan') activeCount += 1;
    else if (s.status === 'Selesai') finishedCount += 1;
    else lockedCount += 1;

    const violations = s.tabViolations || 0;
    const faceViolations = s.faceViolations || 0;
    const reentryAttempts = s.reentryAttempts || 0;
    const volumeViolations = s.volumeViolations || 0;
    totalViolations += violations;
    totalFaceViolations += faceViolations;
    totalReentryAttempts += reentryAttempts;
    if (
      violations > 0 ||
      faceViolations > 0 ||
      reentryAttempts > 0 ||
      volumeViolations > 0 ||
      (s.violationLogs?.length ?? 0) > 0 ||
      (s.reentryLogs?.length ?? 0) > 0
    ) {
      studentsWithViolations += 1;
    }

    const violationEntries = [
      ...(s.violationLogs ?? []).map((v) => ({
        timeText: formatTimeId(typeof v === 'object' && v !== null ? v.timestamp : 0),
        reason: typeof v === 'object' && v !== null ? v.reason : String(v ?? 'Pelanggaran tercatat'),
      })),
      ...(s.reentryLogs ?? []).map((r) => ({
        timeText: formatTimeId(typeof r === 'object' && r !== null ? r.timestamp : 0),
        reason: typeof r === 'object' && r !== null ? r.reason : String(r ?? 'Percobaan masuk ulang'),
      })),
    ];

    return {
      no: idx + 1,
      noPeserta: s.noPeserta,
      namaSiswa: s.namaSiswa,
      kelasNama: s.kelasNama,
      mapelNama: s.mapelNama,
      scheduleJudul: s.scheduleJudul,
      status: s.status,
      progressText: `${s.answeredCount}/${s.totalQuestions}`,
      tabViolations: violations,
      faceViolations,
      reentryAttempts,
      volumeViolations,
      extraMinutes: s.extraMinutes || 0,
      connectionLabel: s.connectionState === 'online' ? 'Online' : 'Lokal',
      violationEntries,
    };
  });

  return {
    generatedAtText: formatDateTimeId(generatedAt),
    scheduleLabel: scheduleLabel || 'Semua Jadwal Ujian',
    totalStudents: sorted.length,
    activeCount,
    finishedCount,
    lockedCount,
    totalViolations,
    totalFaceViolations,
    totalReentryAttempts,
    studentsWithViolations,
    rows,
  };
}

function drawSectionHeader(doc: jsPDF, title: string, y: number): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(6, 78, 59);
  doc.text(title, 14, y);
  doc.setDrawColor(203, 213, 225);
  doc.line(14, y + 2, 196, y + 2);
  return y + 7;
}

function drawStatusTableHeader(doc: jsPDF, y: number): number {
  doc.setFillColor(6, 78, 59);
  doc.rect(14, y, 182, 7.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text('No', 16, y + 5);
  doc.text('No. Peserta', 24, y + 5);
  doc.text('Nama Siswa', 54, y + 5);
  doc.text('Kelas', 96, y + 5);
  doc.text('Mapel', 116, y + 5);
  doc.text('Progres', 146, y + 5);
  doc.text('Tab', 164, y + 5);
  doc.text('Status', 175, y + 5);
  return y + 7.5;
}

export function exportMonitoringLogsPdf(
  sessions: ExamSession[],
  scheduleLabel = 'Semua Jadwal Ujian'
): { fileName: string; summary: MonitoringLogSummary } {
  const summary = buildMonitoringLogSummary(sessions, scheduleLabel);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageHeight = 297;
  const bottomMargin = 20;

  // Header Banner
  doc.setFillColor(6, 78, 59);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text('CBT MA NURUL HIJRAH — LOG PENGAWASAN UJIAN', 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(209, 250, 229);
  doc.text(`Filter Jadwal: ${summary.scheduleLabel}`, 14, 18.5);
  doc.text(`Dicetak pada: ${summary.generatedAtText}`, 14, 23.5);

  // Executive Summary Strip
  let y = 35;
  const boxes = [
    { label: 'Total Peserta', value: String(summary.totalStudents) },
    { label: 'Mengerjakan', value: String(summary.activeCount) },
    { label: 'Selesai', value: String(summary.finishedCount) },
    { label: 'Dikunci', value: String(summary.lockedCount) },
    { label: 'Total Pindah Tab', value: String(summary.totalViolations) },
  ];
  const boxW = 34.4;
  boxes.forEach((b, idx) => {
    const x = 14 + idx * (boxW + 2.5);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, boxW, 15, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(b.label, x + 2.5, y + 5.2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(b.value, x + 2.5, y + 12);
  });

  y += 23;
  y = drawSectionHeader(doc, '1. Ringkasan Status Peserta Ujian', y);

  if (summary.rows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Belum ada peserta ujian yang tercatat untuk filter ini.', 14, y + 4);
    y += 12;
  } else {
    y = drawStatusTableHeader(doc, y);
    for (const row of summary.rows) {
      if (y + 8 > pageHeight - bottomMargin) {
        doc.addPage();
        y = 16;
        y = drawStatusTableHeader(doc, y);
      }

      if (row.no % 2 === 0) {
        doc.setFillColor(248, 250, 252);
        doc.rect(14, y, 182, 7, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(14, y + 7, 196, y + 7);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);

      const trimText = (val: string, maxLen: number) =>
        val.length > maxLen ? `${val.slice(0, maxLen - 1)}…` : val;

      doc.text(String(row.no), 16, y + 4.8);
      doc.text(trimText(row.noPeserta, 17), 24, y + 4.8);
      doc.text(trimText(row.namaSiswa, 23), 54, y + 4.8);
      doc.text(trimText(row.kelasNama, 10), 96, y + 4.8);
      doc.text(trimText(row.mapelNama, 16), 116, y + 4.8);
      doc.text(
        row.extraMinutes > 0 ? `${row.progressText} (+${row.extraMinutes}m)` : row.progressText,
        146,
        y + 4.8
      );
      if (row.tabViolations > 0) {
        doc.setTextColor(185, 28, 28);
        doc.setFont('helvetica', 'bold');
      }
      doc.text(`${row.tabViolations}x`, 164, y + 4.8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(row.status, 175, y + 4.8);

      y += 7;
    }
    y += 10;
  }

  if (y + 24 > pageHeight - bottomMargin) {
    doc.addPage();
    y = 16;
  }
  y = drawSectionHeader(doc, '2. Riwayat Log Pelanggaran & Kejadian Pengawasan', y);

  const rowsWithLogs = summary.rows.filter(
    (r) =>
      r.tabViolations > 0 ||
      r.faceViolations > 0 ||
      r.reentryAttempts > 0 ||
      r.volumeViolations > 0 ||
      r.violationEntries.length > 0
  );

  if (rowsWithLogs.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(4, 120, 87);
    doc.text('Seluruh peserta tertib — tidak ada pelanggaran pindah tab, wajah, volume, atau percobaan masuk ulang.', 14, y + 4);
    y += 12;
  } else {
    for (const r of rowsWithLogs) {
      if (y + 18 > pageHeight - bottomMargin) {
        doc.addPage();
        y = 16;
      }

      doc.setFillColor(254, 242, 242);
      doc.setDrawColor(254, 202, 202);
      doc.roundedRect(14, y, 182, 7.5, 1, 1, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(153, 27, 27);
      doc.text(
        `${r.namaSiswa} (${r.noPeserta} · ${r.kelasNama}) — Tab: ${r.tabViolations}x · Wajah: ${r.faceViolations}/50 · Vol: ${r.volumeViolations}x · Masuk Ulang: ${r.reentryAttempts}x`,
        16.5,
        y + 5
      );
      y += 9.5;

      const entries =
        r.violationEntries.length > 0
          ? r.violationEntries
          : [{ timeText: '-', reason: `Tercatat ${r.tabViolations}x pindah tab, ${r.faceViolations}x wajah, ${r.volumeViolations}x alarm volume, ${r.reentryAttempts}x masuk ulang` }];

      for (const entry of entries) {
        const lines = doc.splitTextToSize(`[${entry.timeText}] ${entry.reason}`, 174) as string[];
        const blockH = lines.length * 4.5 + 1.5;
        if (y + blockH > pageHeight - bottomMargin) {
          doc.addPage();
          y = 16;
        }
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(51, 65, 85);
        doc.text(lines, 18, y + 3);
        y += blockH;
      }
      y += 3;
    }
  }

  // Administrative signature block
  if (y + 28 > pageHeight - 12) {
    doc.addPage();
    y = 20;
  } else {
    y += 6;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Dokumen arsip resmi pengawasan CBT MA Nurul Hijrah.', 14, y);
  doc.text('Pengawas / Operator Ujian,', 140, y);
  doc.line(140, y + 16, 192, y + 16);
  doc.text('Tanda Tangan & Nama Terang', 140, y + 20.5);

  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `log-pengawasan-cbt-nurul-hijrah-${dateStamp}.pdf`;
  doc.save(fileName);

  return { fileName, summary };
}
