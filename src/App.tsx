import React, { useState } from 'react';
import { CbtStoreProvider } from './services/cbtStore';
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
import type { ExamSchedule, ExamSession, UserAccount } from './types';

type AppRoute = 'landing' | 'student_login' | 'exam_room' | 'admin_login' | 'admin_portal';

function AppRouter() {
  const [route, setRoute] = useState<AppRoute>('landing');
  const [adminUser, setAdminUser] = useState<UserAccount | null>(null);
  const [activeMenu, setActiveMenu] = useState<AdminMenuId>('dashboard');
  const [activeExam, setActiveExam] = useState<{
    session: ExamSession;
    schedule: ExamSchedule;
  } | null>(null);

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

  if (route === 'admin_portal' && adminUser) {
    return (
      <AdminShell
        currentUser={adminUser}
        activeMenu={activeMenu}
        onSelectMenu={setActiveMenu}
        onLogout={() => {
          setAdminUser(null);
          setRoute('landing');
        }}
      >
        {activeMenu === 'dashboard' && (
          <DashboardView currentUser={adminUser} onNavigate={setActiveMenu} />
        )}
        {activeMenu === 'guru' && <TeachersView />}
        {activeMenu === 'mapel' && <SubjectsView />}
        {activeMenu === 'kelas' && <ClassesStudentsView />}
        {activeMenu === 'bank_soal' && <QuestionBanksView currentUser={adminUser} />}
        {activeMenu === 'jadwal' && <ExamSchedulesView />}
        {activeMenu === 'rekap_nilai' && <ScoreRecapView />}
        {activeMenu === 'analisis_nilai' && <ScoreAnalysisView />}
        {activeMenu === 'live_monitoring' && <LiveMonitoringView />}
        {activeMenu === 'google_sheets' && <GoogleSheetsView />}
        {activeMenu === 'koneksi_db' && <DatabaseSettingsView />}
        {activeMenu === 'akun_admin' && (
          <AdminAccountView currentUser={adminUser} onUserUpdated={setAdminUser} />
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
