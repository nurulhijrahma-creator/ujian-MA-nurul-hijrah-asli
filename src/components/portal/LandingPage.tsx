import React from 'react';
import { GraduationCap, ShieldCheck, ArrowRight, RefreshCw, Radio } from 'lucide-react';
import { SchoolLogo } from '../common/SchoolLogo';
import { PwaInstallPanel } from '../common/PwaInstallPanel';
import { StatusBadge } from '../common/StatusBadge';
import { useCbtStore } from '../../services/cbtStore';

interface LandingPageProps {
  onSelectStudent: () => void;
  onSelectAdmin: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  onSelectStudent,
  onSelectAdmin,
}) => {
  const { dbStatus, schedules, globalBroadcast, refreshFromServer } = useCbtStore();
  const activeExamCount = schedules.filter((s) => s.status === 'Aktif').length;

  return (
    <div className="min-h-screen bg-[#f3f4f6] flex flex-col">
      <header className="bg-[#064e3b] text-white shadow-sm">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <SchoolLogo size="md" />
            <div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                CBT MA Nurul Hijrah - Ujian Online
              </h1>
              <p className="text-xs sm:text-sm text-emerald-100/90">
                Sistem Asesmen Berbasis Komputer · Real-Time &amp; Anti-Cache Usang
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <StatusBadge
              tone={dbStatus.mode === 'firebase' ? 'green' : 'yellow'}
              label={dbStatus.label}
            />
            <button
              type="button"
              onClick={() => void refreshFromServer()}
              title="Muat ulang data terbaru dari server"
              aria-label="Segarkan data server"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#065f46] hover:bg-[#047857] border border-emerald-400/25 px-3 py-2 text-xs font-semibold text-white transition-colors min-h-[40px]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sinkronkan</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 py-8 sm:py-12 space-y-6">
        <div className="text-center max-w-2xl mx-auto">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
            Portal Resmi Ujian Madrasah Aliyah
          </p>
          <h2 className="mt-1.5 text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Pilih Portal Masuk Aplikasi
          </h2>
          <p className="mt-2 text-sm sm:text-base text-slate-600">
            Saat ini tersedia <strong className="text-emerald-800 tabular-nums">{activeExamCount}</strong> jadwal ujian aktif yang siap dikerjakan peserta.
          </p>
        </div>

        {globalBroadcast && (
          <div
            data-testid="global-broadcast-banner"
            aria-live="polite"
            className="mx-auto max-w-3xl rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950 shadow-sm"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="h-4 w-4 text-emerald-700 shrink-0 animate-pulse" aria-hidden="true" />
              <span className="font-semibold">Siaran Real-Time:</span>
              <span className="truncate">{globalBroadcast.summary}</span>
            </div>
            <span className="font-mono text-[11px] text-emerald-800 shrink-0 tabular-nums">
              {new Date(globalBroadcast.updatedAt).toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <article className="rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-7 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="h-12 w-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <GraduationCap className="h-6 w-6" aria-hidden="true" />
                </div>
                <StatusBadge
                  tone={activeExamCount > 0 ? 'green' : 'gray'}
                  label={activeExamCount > 0 ? `${activeExamCount} Sesi Aktif` : 'Menunggu Jadwal'}
                />
              </div>
              <h3 className="mt-5 text-xl font-bold text-slate-900">
                Portal Ujian Siswa
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Masuk ke ruang pengerjaan ujian menggunakan Nomor Peserta, Kelas, dan Token Ujian
                yang diberikan oleh pengawas. Mendukung auto-save jawaban dan anti-kecurangan.
              </p>
            </div>

            <button
              type="button"
              onClick={onSelectStudent}
              className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#065f46] active:scale-[0.99] transition-all min-h-[48px]"
            >
              <span>Mulai Ujian</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </article>

          <article className="rounded-xl bg-white border border-slate-200 shadow-sm p-6 sm:p-7 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="h-12 w-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <ShieldCheck className="h-6 w-6" aria-hidden="true" />
                </div>
                <StatusBadge tone="blue" label="Guru · Operator · Admin" showIcon={false} />
              </div>
              <h3 className="mt-5 text-xl font-bold text-slate-900">
                Portal Guru &amp; Operator
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Kelola bank soal dengan Smart AI Parser (Word/CSV/Copy-Paste), atur jadwal dan token
                ujian, pantau kamera siswa secara live, serta ekspor rekap dan analisis nilai.
              </p>
            </div>

            <button
              type="button"
              onClick={onSelectAdmin}
              className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#047857] px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#065f46] active:scale-[0.99] transition-all min-h-[48px]"
            >
              <span>Masuk Portal</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </article>
        </div>

        <PwaInstallPanel />
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 px-4 text-center text-xs text-slate-500">
        CBT MA Nurul Hijrah - Ujian Online · Tersinkronisasi Real-Time ({dbStatus.projectId})
      </footer>
    </div>
  );
};
