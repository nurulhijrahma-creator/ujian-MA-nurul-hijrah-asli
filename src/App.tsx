import React, { useEffect, useMemo, useState } from 'react';
import { CbtStoreProvider, useCbtStore } from './services/cbtStore';
import { LandingPage } from './components/portal/LandingPage';
import { AdminLoginPage } from './components/portal/AdminLoginPage';
import { StudentLoginPage } from './components/student/StudentLoginPage';
import { ExamRoomPage } from './components/student/ExamRoomPage';
import { AdminShell, type AdminMenuId } from './components/admin/AdminShell';
import { DashboardView } from './components/admin/DashboardView';
import { TeachersView } from './components/admin/TeachersView';
import { SubjectsView } from './components/admin/SubjectsView';
import { ClassesStudentsView } from './components/admin/ClassesStudentsView';
import { QuestionBanksView } from './components/admin/QuestionBanksView';
import { ExamSchedulesView } from './components/admin/ExamSchedulesView';
import { ScoreRecapView } from './components/admin/ScoreRecapView';
import { ScoreAnalysisView } from './components/admin/ScoreAnalysisView';
import { LiveMonitoringView } from './components/admin/LiveMonitoringView';
import { GoogleSheetsView } from './components/admin/GoogleSheetsView';
import { DatabaseSettingsView } from './components/admin/DatabaseSettingsView';
import { AdminAccountView } from './components/admin/AdminAccountView';
import { StudentFeedbackView } from './components/admin/StudentFeedbackView';
import { readActiveExamLock, saveActiveExamLock } from './utils/examSecurity';
import type { ExamSchedule, ExamSession, UserAccount } from './types';

type AppRoute = 'landing' | 'student_login' | 'exam_room' | 'admin_login' | 'admin_portal';

const GURU_RESTRICTED_MENUS = new Set<AdminMenuId>([
  'guru',
  'mapel',
  'kelas',
  'google_sheets',
  'koneksi_db',
]);

function AppRouter() {
  const { loading, users, sessions, schedules } = useCbtStore();
  const [route, setRoute] = useState<AppRoute>('landing');
  const [adminUser, setAdminUser] = useState<UserAccount | null>(null);
  const [activeMenu, setActiveMenu] = useState<AdminMenuId>('dashboard');
  const [activeExam, setActiveExam] = useState<{
    session: ExamSession;
    schedule: ExamSchedule;
  } | null>(null);

  // Restore locked student exam automatically on page refresh if session is still active ('Mengerjakan')
  useEffect(() => {
    if (activeExam || route === 'exam_room') return;
    const lock = readActiveExamLock();
    if (!lock) return;

    const matchedSession = sessions.find((s) => s.id === lock.sessionId);
    const matchedSchedule = schedules.find((sc) => sc.id === lock.scheduleId);

    if (matchedSession && matchedSchedule) {
      if (matchedSession.status === 'Mengerjakan') {
        setActiveExam({ session: matchedSession, schedule: matchedSchedule });
        setRoute('exam_room');
      } else {
        saveActiveExamLock(null);
      }
    } else if (!loading) {
      // If finished loading from Firestore/local and session no longer exists (e.g. reset by proctor), clear stale lock
      saveActiveExamLock(null);
    }
  }, [activeExam, loading, route, schedules, sessions]);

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

  if (route === 'student_login') {
    return (
      <StudentLoginPage
        onBack={() => setRoute('landing')}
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
    );
  }

  if (route === 'exam_room' && activeExam) {
    return (
      <ExamRoomPage
        initialSession={activeExam.session}
        initialSchedule={activeExam.schedule}
        onExitExam={() => {
          saveActiveExamLock(null);
          setActiveExam(null);
          setRoute('landing');
        }}
      />
    );
  }

  if (route === 'admin_login') {
    return (
      <AdminLoginPage
        onBack={() => setRoute('landing')}
        onLoginSuccess={(user) => {
          setAdminUser(user);
          setActiveMenu('dashboard');
          setRoute('admin_portal');
        }}
      />
    );
  }

  if (route === 'admin_portal' && liveAdminUser) {
    const effectiveMenu: AdminMenuId =
      liveAdminUser.role === 'guru' && GURU_RESTRICTED_MENUS.has(activeMenu)
        ? 'dashboard'
        : activeMenu;

    return (
      <AdminShell
        currentUser={liveAdminUser}
        activeMenu={effectiveMenu}
        onSelectMenu={setActiveMenu}
        onLogout={() => {
          setAdminUser(null);
          setRoute('landing');
        }}
      >
        {effectiveMenu === 'dashboard' && (
          <DashboardView currentUser={liveAdminUser} onNavigate={setActiveMenu} />
        )}
        {effectiveMenu === 'guru' && <TeachersView />}
        {effectiveMenu === 'mapel' && <SubjectsView />}
        {effectiveMenu === 'kelas' && <ClassesStudentsView />}
        {effectiveMenu === 'bank_soal' && <QuestionBanksView currentUser={liveAdminUser} />}
        {effectiveMenu === 'jadwal' && <ExamSchedulesView currentUser={liveAdminUser} />}
        {effectiveMenu === 'rekap_nilai' && <ScoreRecapView currentUser={liveAdminUser} />}
        {effectiveMenu === 'analisis_nilai' && <ScoreAnalysisView currentUser={liveAdminUser} />}
        {effectiveMenu === 'live_monitoring' && <LiveMonitoringView currentUser={liveAdminUser} />}
        {effectiveMenu === 'masukan_siswa' && <StudentFeedbackView currentUser={liveAdminUser} />}
        {effectiveMenu === 'google_sheets' && <GoogleSheetsView />}
        {effectiveMenu === 'koneksi_db' && <DatabaseSettingsView />}
        {effectiveMenu === 'akun_admin' && (
          <AdminAccountView currentUser={liveAdminUser} onUserUpdated={setAdminUser} />
        )}
      </AdminShell>
    );
  }

  return (
    <LandingPage
      onSelectStudent={() => setRoute('student_login')}
      onSelectAdmin={() => setRoute('admin_login')}
    />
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
