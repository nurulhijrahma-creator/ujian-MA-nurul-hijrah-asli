import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { CbtStoreProvider, useCbtStore } from './services/cbtStore';
import { LandingPage } from './components/portal/LandingPage';
import { readActiveExamLock, saveActiveExamLock } from './utils/examSecurity';
import type { ExamSchedule, ExamSession, UserAccount } from './types';
import type { AdminMenuId } from './components/admin/AdminShell';

function lazyNamed<T extends React.ComponentType<any>, K extends string>(
  loader: () => Promise<Record<K, T>>,
  exportName: K
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    const mod = await loader();
    return { default: mod[exportName] };
  });
}

const AdminLoginPage = lazyNamed(
  () => import('./components/portal/AdminLoginPage'),
  'AdminLoginPage'
);
const StudentLoginPage = lazyNamed(
  () => import('./components/student/StudentLoginPage'),
  'StudentLoginPage'
);
const ExamRoomPage = lazyNamed(
  () => import('./components/student/ExamRoomPage'),
  'ExamRoomPage'
);
const AdminShell = lazyNamed(() => import('./components/admin/AdminShell'), 'AdminShell');
const DashboardView = lazyNamed(
  () => import('./components/admin/DashboardView'),
  'DashboardView'
);
const TeachersView = lazyNamed(() => import('./components/admin/TeachersView'), 'TeachersView');
const SubjectsView = lazyNamed(() => import('./components/admin/SubjectsView'), 'SubjectsView');
const ClassesStudentsView = lazyNamed(
  () => import('./components/admin/ClassesStudentsView'),
  'ClassesStudentsView'
);
const QuestionBanksView = lazyNamed(
  () => import('./components/admin/QuestionBanksView'),
  'QuestionBanksView'
);
const ExamSchedulesView = lazyNamed(
  () => import('./components/admin/ExamSchedulesView'),
  'ExamSchedulesView'
);
const ScoreRecapView = lazyNamed(
  () => import('./components/admin/ScoreRecapView'),
  'ScoreRecapView'
);
const ScoreAnalysisView = lazyNamed(
  () => import('./components/admin/ScoreAnalysisView'),
  'ScoreAnalysisView'
);
const LiveMonitoringView = lazyNamed(
  () => import('./components/admin/LiveMonitoringView'),
  'LiveMonitoringView'
);
const GoogleSheetsView = lazyNamed(
  () => import('./components/admin/GoogleSheetsView'),
  'GoogleSheetsView'
);
const DatabaseSettingsView = lazyNamed(
  () => import('./components/admin/DatabaseSettingsView'),
  'DatabaseSettingsView'
);
const AdminAccountView = lazyNamed(
  () => import('./components/admin/AdminAccountView'),
  'AdminAccountView'
);
const StudentFeedbackView = lazyNamed(
  () => import('./components/admin/StudentFeedbackView'),
  'StudentFeedbackView'
);

type AppRoute = 'landing' | 'student_login' | 'exam_room' | 'admin_login' | 'admin_portal';

const GURU_RESTRICTED_MENUS = new Set<AdminMenuId>([
  'guru',
  'mapel',
  'kelas',
  'google_sheets',
  'koneksi_db',
]);

interface ChunkBoundaryState {
  hasError: boolean;
}

class ChunkErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ChunkBoundaryState
> {
  state: ChunkBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChunkBoundaryState {
    return { hasError: true };
  }

  componentDidCatch() {
    try {
      const reloadKey = 'cbt_nh_chunk_reload_once';
      if (!sessionStorage.getItem(reloadKey)) {
        sessionStorage.setItem(reloadKey, '1');
        window.location.reload();
      }
    } catch {
      // ignore storage restrictions
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f3f4f6] flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-white border border-slate-200 shadow-sm p-6 text-center space-y-3">
            <h1 className="text-lg font-bold text-slate-900">Memperbarui Modul Aplikasi</h1>
            <p className="text-sm text-slate-600">
              Terjadi pembaruan versi aplikasi atau gangguan koneksi sementara saat memuat halaman.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full rounded-lg bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065f46]"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const RouteLoadingFallback: React.FC = () => (
  <div className="min-h-[45vh] flex items-center justify-center p-6">
    <div className="inline-flex items-center gap-3 rounded-xl bg-white border border-slate-200 shadow-sm px-5 py-3 text-sm font-semibold text-slate-700">
      <span
        className="h-4 w-4 rounded-full border-2 border-emerald-700 border-t-transparent animate-spin"
        aria-hidden="true"
      />
      <span>Memuat halaman...</span>
    </div>
  </div>
);

function AppRouter() {
  const { loading, users, sessions, schedules, setSyncScope, ensureBankLoaded } = useCbtStore();
  const [route, setRoute] = useState<AppRoute>('landing');
  const [adminUser, setAdminUser] = useState<UserAccount | null>(null);
  const [activeMenu, setActiveMenu] = useState<AdminMenuId>('dashboard');
  const [studentLoginBankId, setStudentLoginBankId] = useState<string | undefined>(undefined);
  const [activeExam, setActiveExam] = useState<{
    session: ExamSession;
    schedule: ExamSchedule;
  } | null>(null);

  const lockWaitStartedAtRef = useRef<number | null>(null);

  // Sync Firestore subscription scope dynamically to avoid O(N^2) unused listeners
  useEffect(() => {
    if (route === 'exam_room' && activeExam) {
      setSyncScope({
        route: 'student_exam',
        sessionId: activeExam.session.id,
        scheduleId: activeExam.schedule.id,
        bankId: activeExam.schedule.bankId,
      });
      return;
    }
    if (route === 'admin_portal') {
      setSyncScope({ route: 'admin_portal' });
      return;
    }
    if (route === 'admin_login') {
      setSyncScope({ route: 'admin_login' });
      return;
    }
    if (route === 'student_login') {
      setSyncScope({ route: 'student_login', bankId: studentLoginBankId });
      return;
    }

    const lock = readActiveExamLock();
    if (lock) {
      const matchedSchedule = schedules.find((sc) => sc.id === lock.scheduleId);
      setSyncScope({
        route: 'student_exam',
        sessionId: lock.sessionId,
        scheduleId: lock.scheduleId,
        bankId: matchedSchedule?.bankId,
      });
      return;
    }

    setSyncScope({ route: 'landing' });
  }, [activeExam, route, schedules, setSyncScope, studentLoginBankId]);

  // Restore locked student exam automatically on page refresh if session is still active ('Mengerjakan')
  useEffect(() => {
    if (activeExam || route === 'exam_room') {
      lockWaitStartedAtRef.current = null;
      return;
    }
    const lock = readActiveExamLock();
    if (!lock) {
      lockWaitStartedAtRef.current = null;
      return;
    }

    const matchedSession = sessions.find((s) => s.id === lock.sessionId);
    const matchedSchedule = schedules.find((sc) => sc.id === lock.scheduleId);

    if (matchedSession && matchedSchedule) {
      lockWaitStartedAtRef.current = null;
      if (matchedSession.status === 'Mengerjakan') {
        void ensureBankLoaded(matchedSchedule.bankId);
        setActiveExam({ session: matchedSession, schedule: matchedSchedule });
        setRoute('exam_room');
      } else {
        saveActiveExamLock(null);
      }
      return;
    }

    if (!loading) {
      if (lockWaitStartedAtRef.current === null) {
        lockWaitStartedAtRef.current = Date.now();
        const graceTimer = setTimeout(() => {
          const latestLock = readActiveExamLock();
          if (!latestLock) return;
          saveActiveExamLock(null);
        }, 2500);
        return () => clearTimeout(graceTimer);
      }
    }
  }, [activeExam, ensureBankLoaded, loading, route, schedules, sessions]);

  // Resolve live account from real-time store so subject/profile updates apply immediately without re-login
  const liveAdminUser = useMemo(
    () => (adminUser ? users.find((u) => u.id === adminUser.id) ?? adminUser : null),
    [adminUser, users]
  );

  if (route === 'landing') {
    return (
      <LandingPage
        onSelectStudent={() => setRoute('student_login')}
        onSelectAdmin={() => setRoute('admin_login')}
      />
    );
  }

  return (
    <ChunkErrorBoundary>
      <Suspense fallback={<RouteLoadingFallback />}>
        {route === 'student_login' && (
          <StudentLoginPage
            onBack={() => setRoute('landing')}
            onScheduleBankChange={setStudentLoginBankId}
            onStartExam={(session, schedule) => {
              saveActiveExamLock({
                sessionId: session.id,
                scheduleId: schedule.id,
                startedAt: session.startedAt,
              });
              setActiveExam({ session, schedule });
              setRoute('exam_room');
            }}
          />
        )}

        {route === 'exam_room' && activeExam && (
          <ExamRoomPage
            initialSession={activeExam.session}
            initialSchedule={activeExam.schedule}
            onExitExam={() => {
              saveActiveExamLock(null);
              setActiveExam(null);
              setRoute('landing');
            }}
          />
        )}

        {route === 'admin_login' && (
          <AdminLoginPage
            onBack={() => setRoute('landing')}
            onLoginSuccess={(user) => {
              setAdminUser(user);
              setActiveMenu('dashboard');
              setRoute('admin_portal');
            }}
          />
        )}

        {route === 'admin_portal' && liveAdminUser && (
          <AdminShell
            currentUser={liveAdminUser}
            activeMenu={
              liveAdminUser.role === 'guru' && GURU_RESTRICTED_MENUS.has(activeMenu)
                ? 'dashboard'
                : activeMenu
            }
            onSelectMenu={setActiveMenu}
            onLogout={() => {
              setAdminUser(null);
              setRoute('landing');
            }}
          >
            <Suspense fallback={<RouteLoadingFallback />}>
              {(() => {
                const effectiveMenu: AdminMenuId =
                  liveAdminUser.role === 'guru' && GURU_RESTRICTED_MENUS.has(activeMenu)
                    ? 'dashboard'
                    : activeMenu;
                return (
                  <>
                    {effectiveMenu === 'dashboard' && (
                      <DashboardView currentUser={liveAdminUser} onNavigate={setActiveMenu} />
                    )}
                    {effectiveMenu === 'guru' && <TeachersView />}
                    {effectiveMenu === 'mapel' && <SubjectsView />}
                    {effectiveMenu === 'kelas' && <ClassesStudentsView />}
                    {effectiveMenu === 'bank_soal' && (
                      <QuestionBanksView currentUser={liveAdminUser} />
                    )}
                    {effectiveMenu === 'jadwal' && (
                      <ExamSchedulesView currentUser={liveAdminUser} />
                    )}
                    {effectiveMenu === 'rekap_nilai' && (
                      <ScoreRecapView currentUser={liveAdminUser} />
                    )}
                    {effectiveMenu === 'analisis_nilai' && (
                      <ScoreAnalysisView currentUser={liveAdminUser} />
                    )}
                    {effectiveMenu === 'live_monitoring' && (
                      <LiveMonitoringView currentUser={liveAdminUser} />
                    )}
                    {effectiveMenu === 'masukan_siswa' && (
                      <StudentFeedbackView currentUser={liveAdminUser} />
                    )}
                    {effectiveMenu === 'google_sheets' && <GoogleSheetsView />}
                    {effectiveMenu === 'koneksi_db' && <DatabaseSettingsView />}
                    {effectiveMenu === 'akun_admin' && (
                      <AdminAccountView
                        currentUser={liveAdminUser}
                        onUserUpdated={setAdminUser}
                      />
                    )}
                  </>
                );
              })()}
            </Suspense>
          </AdminShell>
        )}

        {route !== 'student_login' &&
          !(route === 'exam_room' && activeExam) &&
          route !== 'admin_login' &&
          !(route === 'admin_portal' && liveAdminUser) && (
            <LandingPage
              onSelectStudent={() => setRoute('student_login')}
              onSelectAdmin={() => setRoute('admin_login')}
            />
          )}
      </Suspense>
    </ChunkErrorBoundary>
  );
}

export function App() {
  return (
    <CbtStoreProvider>
      <AppRouter />
    </CbtStoreProvider>
  );
}

export default App;
