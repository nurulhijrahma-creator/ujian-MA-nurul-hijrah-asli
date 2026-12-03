import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, Save, Send } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';

const APPS_SCRIPT_SNIPPET = `function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var payload = JSON.parse(e.postData.contents);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["No Peserta", "Nama Siswa", "Kelas", "Mapel", "Ujian", "Nilai Akhir", "Pelanggaran Tab", "Waktu Selesai"]);
  }
  (payload.rows || []).forEach(function(r) {
    sheet.appendRow([r.noPeserta, r.namaSiswa, r.kelas, r.mapel, r.ujian, r.nilaiAkhir, r.pelanggaranTab, r.waktuSelesai]);
  });
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}`;

export const GoogleSheetsView: React.FC = () => {
  const { sheetsConfig, saveSheetsConfig, syncResultsToGoogleSheets } = useCbtStore();
  const [webhookUrl, setWebhookUrl] = useState(sheetsConfig.webhookUrl);
  const [autoSyncOnSubmit, setAutoSyncOnSubmit] = useState(sheetsConfig.autoSyncOnSubmit);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    setWebhookUrl(sheetsConfig.webhookUrl);
    setAutoSyncOnSubmit(sheetsConfig.autoSyncOnSubmit);
  }, [sheetsConfig.autoSyncOnSubmit, sheetsConfig.webhookUrl]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveSheetsConfig({
      ...sheetsConfig,
      webhookUrl: webhookUrl.trim(),
      autoSyncOnSubmit,
    });
    setStatusMsg('Pengaturan Google Sheets berhasil disimpan.');
  };

  const handleTestSync = async () => {
    const res = await syncResultsToGoogleSheets();
    setStatusMsg(res.message);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <section className="lg:col-span-7 rounded-xl bg-white border border-slate-200 shadow-sm p-6">
        <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
          <FileSpreadsheet className="h-5 w-5 text-emerald-700" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">
            Integrasi Google Apps Script (Auto-Sync Nilai)
          </h2>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div>
            <label htmlFor="sheets-webhook" className="block text-xs font-semibold text-slate-700 mb-1.5">
              URL Web App Google Apps Script
            </label>
            <input
              id="sheets-webhook"
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/AKfycb.../exec"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoSyncOnSubmit}
              onChange={(e) => setAutoSyncOnSubmit(e.target.checked)}
              className="rounded"
            />
            <span>Kirim nilai otomatis ke Google Sheets setiap siswa selesai ujian</span>
          </label>

          {sheetsConfig.lastSyncStatus && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs text-slate-600">
              Sinkronisasi terakhir: <strong>{sheetsConfig.lastSyncStatus}</strong>
            </div>
          )}

          {statusMsg && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs font-medium text-emerald-900">
              {statusMsg}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
            >
              <Save className="h-4 w-4" /> Simpan Pengaturan
            </button>
            <button
              type="button"
              onClick={() => void handleTestSync()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Send className="h-4 w-4" /> Sinkronkan Sekarang
            </button>
          </div>
        </form>
      </section>

      <section className="lg:col-span-5 rounded-xl bg-white border border-slate-200 shadow-sm p-6">
        <h3 className="text-sm font-bold text-slate-900">Kode Google Apps Script Siap Pakai</h3>
        <p className="mt-1 text-xs text-slate-600">
          Buka Google Spreadsheet → Ekstensi → Apps Script, tempel kode ini, lalu Deploy sebagai Web App (Akses: Siapa saja).
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-3.5 text-[11px] text-emerald-200 font-mono leading-relaxed">
          {APPS_SCRIPT_SNIPPET}
        </pre>
      </section>
    </div>
  );
};
