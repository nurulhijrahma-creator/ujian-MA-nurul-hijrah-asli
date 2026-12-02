import React, { useState } from 'react';
import { CheckCircle2, Database, HardDrive, RefreshCw, RotateCcw } from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import { DEFAULT_FIREBASE_CONFIG } from '../../services/firebaseConfig';
import type { FirebaseConfig } from '../../types';
import { StatusBadge } from '../common/StatusBadge';

export const DatabaseSettingsView: React.FC = () => {
  const {
    dbStatus,
    firebaseConfig,
    testAndSaveFirebaseConfig,
    forceLocalMode,
    resetToDefaultFirebaseConfig,
  } = useCbtStore();

  const [jsonInput, setJsonInput] = useState(() => JSON.stringify(firebaseConfig, null, 2));
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const handleSaveAndTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const parsed = JSON.parse(jsonInput) as Partial<FirebaseConfig>;
      if (!parsed.apiKey || !parsed.projectId || !parsed.appId) {
        setFeedback({
          ok: false,
          message: 'JSON tidak lengkap. Pastikan berisi apiKey, projectId, dan appId.',
        });
        return;
      }
      const cfg: FirebaseConfig = {
        apiKey: parsed.apiKey,
        authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
        projectId: parsed.projectId,
        storageBucket: parsed.storageBucket || `${parsed.projectId}.firebasestorage.app`,
        messagingSenderId: parsed.messagingSenderId || '',
        appId: parsed.appId,
      };
      const res = await testAndSaveFirebaseConfig(cfg);
      setFeedback(res);
    } catch (err) {
      setFeedback({
        ok: false,
        message: `Format JSON tidak valid: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setTesting(false);
    }
  };

  const handleForceLocal = async () => {
    await forceLocalMode(dbStatus.mode !== 'local_forced');
    setFeedback({
      ok: true,
      message:
        dbStatus.mode !== 'local_forced'
          ? 'Aplikasi dialihkan ke Mode Lokal (Dipaksa).'
          : 'Mode Lokal dicabut. Mencoba menghubungkan ke Firebase Firestore.',
    });
  };

  const handleResetDefault = async () => {
    setTesting(true);
    const res = await resetToDefaultFirebaseConfig();
    setJsonInput(JSON.stringify(DEFAULT_FIREBASE_CONFIG, null, 2));
    setFeedback(res);
    setTesting(false);
  };

  return (
    <div className="space-y-6">
      {/* Active Status & Project Detail */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Pengaturan Koneksi Database
              </h2>
              <p className="text-xs text-slate-500">
                Konfigurasi utama Firebase Firestore sudah tertanam otomatis untuk seluruh perangkat.
              </p>
            </div>
          </div>

          <StatusBadge
            tone={dbStatus.mode === 'firebase' ? 'green' : 'yellow'}
            label={dbStatus.label}
          />
        </div>

        <dl className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
            <dt className="text-xs font-semibold text-slate-500">Project ID</dt>
            <dd className="mt-1 font-mono text-xs sm:text-sm font-bold text-slate-900 break-all">
              {firebaseConfig.projectId}
            </dd>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
            <dt className="text-xs font-semibold text-slate-500">Auth Domain</dt>
            <dd className="mt-1 font-mono text-xs sm:text-sm text-slate-900 break-all">
              {firebaseConfig.authDomain}
            </dd>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
            <dt className="text-xs font-semibold text-slate-500">API Key</dt>
            <dd className="mt-1 font-mono text-xs text-slate-800 break-all">
              {firebaseConfig.apiKey}
            </dd>
          </div>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
            <dt className="text-xs font-semibold text-slate-500">App ID</dt>
            <dd className="mt-1 font-mono text-xs text-slate-800 break-all">
              {firebaseConfig.appId}
            </dd>
          </div>
        </dl>

        {dbStatus.errorMessage && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            Catatan Koneksi: {dbStatus.errorMessage}
          </div>
        )}
      </section>

      {/* Optional JSON Config Editor & Actions */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
        <div>
          <label htmlFor="firebase-json-input" className="block text-sm font-bold text-slate-900">
            Konfigurasi JSON Firebase (Opsional untuk Penggantian)
          </label>
          <p className="text-xs text-slate-500 mt-0.5">
            Biarkan bawaan untuk menggunakan proyek <span className="font-mono">cbt-mts-nurul-hijrah-baru</span>, atau tempel JSON konfigurasi baru bila diperlukan.
          </p>
        </div>

        <textarea
          id="firebase-json-input"
          rows={9}
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3.5 font-mono text-xs text-slate-900 focus:border-[#047857] focus:bg-white focus:outline-none"
        />

        {feedback && (
          <div
            className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
              feedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {feedback.message}
          </div>
        )}

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={testing}
            onClick={() => void handleSaveAndTest()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065f46] disabled:opacity-50"
          >
            {testing ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            <span>Simpan &amp; Tes Koneksi</span>
          </button>

          <button
            type="button"
            onClick={() => void handleForceLocal()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-900 hover:bg-amber-100"
          >
            <HardDrive className="h-4 w-4" />
            <span>
              {dbStatus.mode === 'local_forced' ? 'Aktifkan Kembali Online' : 'Paksa Mode Lokal'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleResetDefault()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Kembalikan Config Utama</span>
          </button>
        </div>
      </section>
    </div>
  );
};
