import React from 'react';
import {
  Activity,
  BookOpen,
  CalendarCheck,
  Database,
  Library,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useCbtStore } from '../../services/cbtStore';
import type { UserAccount } from '../../types';
import { StatusBadge } from '../common/StatusBadge';
import type { AdminMenuId } from './AdminShell';

const ROLE_LABELS: Record<UserAccount['role'], string> = {
  super_admin: 'Super Admin',
  operator: 'Operator',
  guru: 'Guru Mapel',
};

interface DashboardViewProps {
  currentUser: UserAccount;
  onNavigate: (menu: AdminMenuId) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ currentUser, onNavigate }) => {
  const { users, subjects, banks, schedules, sessions, dbStatus } = useCbtStore();

  const totalGuru = users.filter((u) => u.role === 'guru').length;
  const totalMapel = subjects.length;
  const totalBank = banks.length;
  const siswaMengerjakan = sessions.filter((s) => s.status === 'Mengerjakan').length;
  const jadwalAktif = schedules.filter((s) => s.status === 'Aktif').length;

  const stats = [
    {
      label: 'Total Akun Guru',
      value: totalGuru,
      icon: Users,
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      label: 'Total Mata Pelajaran',
      value: totalMapel,
      icon: BookOpen,
      tone: 'text-sky-700 bg-sky-50 border-sky-200',
    },
    {
      label: 'Total Bank Soal',
      value: totalBank,
      icon: Library,
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
    {
      label: 'Siswa Sedang Ujian',
      value: siswaMengerjakan,
      icon: Activity,
      tone: 'text-amber-700 bg-amber-50 border-amber-200',
    },
    {
      label: 'Jadwal Ujian Aktif',
      value: jadwalAktif,
      icon: CalendarCheck,
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    },
  ];

  const guideSteps = [
    {
      no: '1',
      title: 'Siapkan Mata Pelajaran, Kelas & Akun Guru',
      desc: 'Pastikan daftar mata pelajaran (beserta nilai KKM), data kelas, peserta ujian, dan akun guru pengampu sudah tersimpan.',
      actionLabel: 'Kelola Data Master',
      target: 'guru' as AdminMenuId,
    },
    {
      no: '2',
      title: 'Susun atau Impor Soal via Smart AI Parser',
      desc: 'Unggah soal dari Word (.docx), CSV/Excel, atau tempel langsung dari dokumen/WhatsApp di menu Bank Soal.',
      actionLabel: 'Buka Bank Soal',
      target: 'bank_soal' as AdminMenuId,
    },
    {
      no: '3',
      title: 'Aktifkan Jadwal & Bagikan Token Ujian',
      desc: 'Buat jadwal ujian, tentukan durasi, acak soal/opsi, mode kamera pengawas, lalu klik Mulai/Aktifkan agar tampil di HP siswa.',
      actionLabel: 'Kontrol Jadwal',
      target: 'jadwal' as AdminMenuId,
    },
    {
      no: '4',
      title: 'Pantau Live Monitoring & Unduh Rekap Nilai',
      desc: 'Awasi kamera siswa & pelanggaran pindah tab secara real-time, koreksi esai, lalu ekspor hasil ke Excel/PDF/Google Sheets.',
      actionLabel: 'Live Monitoring',
      target: 'live_monitoring' as AdminMenuId,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Greeting Banner */}
      <section className="rounded-xl bg-[#064e3b] text-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-emerald-200">
          Panel Kontrol CBT MA Nurul Hijrah
        </p>
        <h2 className="mt-1 text-xl sm:text-2xl font-bold">
          Selamat datang, {currentUser.nama} ({ROLE_LABELS[currentUser.role]})
        </h2>
        <p className="mt-1.5 text-sm text-emerald-100/90 max-w-2xl">
          Kelola seluruh pelaksanaan ujian berbasis komputer secara real-time, hemat kuota, dan
          tersinkronisasi langsung dengan perangkat siswa.
        </p>
      </section>

      {/* 5 Summary Stat Cards */}
      <section aria-label="Ringkasan statistik" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {stats.map((st) => {
          const Icon = st.icon;
          return (
            <div
              key={st.label}
              className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">{st.label}</span>
                <span className={`h-8 w-8 rounded-lg border flex items-center justify-center ${st.tone}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-extrabold text-slate-900 tabular-nums">
                {st.value}
              </p>
            </div>
          );
        })}
      </section>

      {/* 2-Column Main Workspace: Panduan Penggunaan Sistem + Info Akun & Status Server */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 rounded-xl bg-white border border-slate-200 shadow-sm p-6">
          <h3 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
            Panduan Penggunaan Sistem
          </h3>
          <div className="mt-4 space-y-4">
            {guideSteps.map((step) => (
              <div
                key={step.no}
                className="flex items-start gap-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4"
              >
                <div className="h-8 w-8 rounded-lg bg-[#047857] text-white text-sm font-bold flex items-center justify-center shrink-0 tabular-nums">
                  {step.no}
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">{step.title}</h4>
                  <p className="mt-1 text-xs sm:text-sm text-slate-600 leading-relaxed">
                    {step.desc}
                  </p>
                  {!(currentUser.role === 'guru' && step.target === 'guru') && (
                    <button
                      type="button"
                      onClick={() => onNavigate(step.target)}
                      className="mt-2.5 text-xs font-semibold text-[#047857] hover:text-[#065f46] underline"
                    >
                      {step.actionLabel} →
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <aside className="lg:col-span-4 space-y-4">
          <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <ShieldCheck className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h3 className="text-base font-bold text-slate-900">Info Akun</h3>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Nama</dt>
                <dd className="font-semibold text-slate-900 text-right">{currentUser.nama}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Username</dt>
                <dd className="font-mono text-slate-900">{currentUser.username}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Peran</dt>
                <dd>
                  <StatusBadge tone="green" label={ROLE_LABELS[currentUser.role]} showIcon={false} />
                </dd>
              </div>
              {currentUser.mapelAmpuan && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Ampuan</dt>
                  <dd className="font-medium text-slate-800 text-right">{currentUser.mapelAmpuan}</dd>
                </div>
              )}
            </dl>
          </section>

          <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <Database className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              <h3 className="text-base font-bold text-slate-900">Status Server &amp; Database</h3>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Koneksi</span>
                <StatusBadge
                  tone={dbStatus.mode === 'firebase' ? 'green' : 'yellow'}
                  label={dbStatus.mode === 'firebase' ? 'Firebase Online' : 'Mode Lokal'}
                />
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Project ID</span>
                <span className="font-mono text-xs text-slate-800 truncate">
                  {dbStatus.projectId}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Cache Policy</span>
                <span className="text-xs font-medium text-emerald-800">
                  Anti-Cache Usang (Memory)
                </span>
              </div>
              {currentUser.role !== 'guru' && (
                <button
                  type="button"
                  onClick={() => onNavigate('koneksi_db')}
                  className="mt-2 w-full rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Pengaturan Koneksi Database
                </button>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
