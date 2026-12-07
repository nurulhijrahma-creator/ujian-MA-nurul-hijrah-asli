import React from 'react';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  Database,
  FileSpreadsheet,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  MessageSquareText,
  Radio,
  RefreshCw,
  Settings,
  Users,
  Video,
  X,
} from 'lucide-react';
import { SchoolLogo } from '../common/SchoolLogo';
import { StatusBadge } from '../common/StatusBadge';
import { useCbtStore } from '../../services/cbtStore';
import { summarizeFeedbackStats } from '../../utils/studentFeedback';
import { filterFeedbacksForUser, getTeacherSubjectLabel } from '../../utils/teacherScope';
import type { UserAccount } from '../../types';

export type AdminMenuId =
  | 'dashboard'
  | 'guru'
  | 'mapel'
  | 'kelas'
  | 'bank_soal'
  | 'jadwal'
  | 'rekap_nilai'
  | 'analisis_nilai'
  | 'live_monitoring'
  | 'masukan_siswa'
  | 'google_sheets'
  | 'koneksi_db'
  | 'akun_admin';

interface AdminShellProps {
  currentUser: UserAccount;
  activeMenu: AdminMenuId;
  onSelectMenu: (id: AdminMenuId) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const ROLE_LABELS: Record<UserAccount['role'], string> = {
  super_admin: 'Super Admin',
  operator: 'Operator',
  guru: 'Guru Mapel',
};

export const AdminShell: React.FC<AdminShellProps> = ({
  currentUser,
  activeMenu,
  onSelectMenu,
  onLogout,
  children,
}) => {
  const { dbStatus, globalBroadcast, subjects, schedules, feedbacks, refreshFromServer } =
    useCbtStore();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const teacherSubjectLabel =
    currentUser.role === 'guru' ? getTeacherSubjectLabel(currentUser, subjects) : '';

  const unreadFeedbackCount = React.useMemo(() => {
    const scoped = filterFeedbacksForUser(feedbacks, schedules, currentUser, subjects);
    return summarizeFeedbackStats(scoped, currentUser.role).unreadCount;
  }, [currentUser, feedbacks, schedules, subjects]);

  const menuItems: {
    id: AdminMenuId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    ...(currentUser.role !== 'guru'
      ? [
          { id: 'guru' as AdminMenuId, label: 'Manajemen Guru', icon: Users },
          { id: 'mapel' as AdminMenuId, label: 'Mata Pelajaran', icon: BookOpen },
          { id: 'kelas' as AdminMenuId, label: 'Manajemen Kelas', icon: GraduationCap },
        ]
      : []),
    {
      id: 'bank_soal',
      label: currentUser.role === 'guru' ? 'Bank Soal Saya' : 'Monitor Bank Soal',
      icon: Library,
    },
    { id: 'jadwal', label: 'Jadwal & Kontrol Ujian', icon: KeyRound },
    { id: 'rekap_nilai', label: 'Rekap Nilai Terpusat', icon: ClipboardList },
    { id: 'analisis_nilai', label: 'Analisis Nilai', icon: BarChart3 },
    { id: 'live_monitoring', label: 'Live Monitoring', icon: Video },
    {
      id: 'masukan_siswa',
      label: 'Masukan Siswa',
      icon: MessageSquareText,
      badge: unreadFeedbackCount,
    },
    ...(currentUser.role !== 'guru'
      ? [
          { id: 'google_sheets' as AdminMenuId, label: 'Pengaturan Google Sheets', icon: FileSpreadsheet },
          { id: 'koneksi_db' as AdminMenuId, label: 'Koneksi Database', icon: Database },
        ]
      : []),
    {
      id: 'akun_admin',
      label: currentUser.role === 'guru' ? 'Pengaturan Akun' : 'Pengaturan Akun Admin',
      icon: Settings,
    },
  ];

  const activeItem = menuItems.find((m) => m.id === activeMenu) ?? menuItems[0];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#064e3b] text-white">
      <div className="flex items-center justify-between gap-3 px-4 py-4 border-b border-emerald-800/70">
        <div className="flex items-center gap-3 min-w-0">
          <SchoolLogo size="sm" />
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-white truncate">
              CBT MA Nurul Hijrah
            </div>
            <div className="text-xs font-medium text-emerald-200 truncate">
              {ROLE_LABELS[currentUser.role]}
            </div>
            {currentUser.role === 'guru' && (
              <div
                data-testid="sidebar-teacher-subject"
                className="text-[11px] font-semibold text-emerald-100/95 truncate"
                title={teacherSubjectLabel}
              >
                {teacherSubjectLabel}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Tutup menu sidebar"
          className="lg:hidden rounded-lg p-1.5 text-emerald-200 hover:bg-emerald-800"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Menu utama admin" className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeMenu;
          return (
              <button
                key={item.id}
                type="button"
                data-testid={`sidebar-menu-${item.id}`}
                onClick={() => {
                  onSelectMenu(item.id);
                  setMobileOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors min-h-[42px] ${
                  active
                    ? 'bg-[#047857] text-white shadow-sm'
                    : 'text-emerald-100/85 hover:bg-[#065f46] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    data-testid={`sidebar-badge-${item.id}`}
                    className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-400 px-1.5 text-[11px] font-bold text-slate-950 tabular-nums shrink-0"
                  >
                    {item.badge}
                  </span>
                )}
              </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-emerald-800/70 space-y-2">
        <div className="px-2.5 py-2 rounded-lg bg-[#065f46]/70 text-xs">
          <div className="font-semibold text-white truncate">{currentUser.nama}</div>
          <div className="text-emerald-200 truncate">@{currentUser.username}</div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-950/60 hover:bg-rose-700 px-3 py-2 text-xs font-semibold text-emerald-100 hover:text-white transition-colors min-h-[40px]"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>Keluar</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f3f4f6] flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {activeItem.label}
              </h1>
              {currentUser.role === 'guru' && (
                <p className="text-xs font-medium text-emerald-800 truncate">
                  Portal Mapel: {teacherSubjectLabel}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {globalBroadcast && (
              <span
                data-testid="admin-global-broadcast"
                title={globalBroadcast.summary}
                className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-900 max-w-xs"
              >
                <Radio className="h-3 w-3 text-emerald-700 shrink-0 animate-pulse" aria-hidden="true" />
                <span className="truncate">{globalBroadcast.summary}</span>
              </span>
            )}
            <StatusBadge
              tone={dbStatus.mode === 'firebase' ? 'green' : 'yellow'}
              label={
                dbStatus.mode === 'firebase'
                  ? `Mode Online · Sync ${new Date(dbStatus.lastCheckedAt).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}`
                  : dbStatus.label
              }
            />
            <button
              type="button"
              onClick={() => void refreshFromServer()}
              title="Sinkronkan data terbaru"
              aria-label="Sinkronkan data terbaru"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[36px]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
