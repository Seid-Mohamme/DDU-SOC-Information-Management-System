import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import { Alert, Spinner } from './components/ui';
import Login from './pages/Login';

const L = (f) => lazy(f);
const Dashboard = L(() => import('./pages/Dashboard'));
const Notifications = L(() => import('./pages/Notifications'));
const Search = L(() => import('./pages/Search'));
const Profile = L(() => import('./pages/Profile'));
const Academic = L(() => import('./pages/academic/Academic'));
const OfferingList = L(() => import('./pages/offerings/OfferingList'));
const OfferingForm = L(() => import('./pages/offerings/OfferingForm'));
const OfferingDetail = L(() => import('./pages/offerings/OfferingDetail'));
const TimetableList = L(() => import('./pages/schedule/TimetableList'));
const MySchedule = L(() => import('./pages/schedule/MySchedule'));
const TimetableDetail = L(() => import('./pages/schedule/TimetableDetail'));
const Workloads = L(() => import('./pages/workloads/Workloads'));
const LetterList = L(() => import('./pages/letters/LetterList'));
const LetterCompose = L(() => import('./pages/letters/LetterCompose'));
const LetterDetail = L(() => import('./pages/letters/LetterDetail'));
const TaskList = L(() => import('./pages/tasks/TaskList'));
const TaskForm = L(() => import('./pages/tasks/TaskForm'));
const TaskDetail = L(() => import('./pages/tasks/TaskDetail'));
const Documents = L(() => import('./pages/documents/Documents'));
const ExamList = L(() => import('./pages/exams/ExamList'));
const MyDuties = L(() => import('./pages/exams/MyDuties'));
const InvigilationConflicts = L(() => import('./pages/exams/InvigilationConflicts'));
const ExamDetail = L(() => import('./pages/exams/ExamDetail'));
const MeetingList = L(() => import('./pages/meetings/MeetingList'));
const MeetingForm = L(() => import('./pages/meetings/MeetingForm'));
const MeetingDetail = L(() => import('./pages/meetings/MeetingDetail'));
const DecisionList = L(() => import('./pages/decisions/DecisionList'));
const DecisionDetail = L(() => import('./pages/decisions/DecisionDetail'));
const Delegations = L(() => import('./pages/delegations/Delegations'));
const Reports = L(() => import('./pages/reports/Reports'));
const Admin = L(() => import('./pages/admin/Admin'));

function Guard({ perm, any, children }) {
  const { can, canAny } = useAuth();
  const ok = perm ? can(perm) : any ? canAny(...any) : true;
  return ok ? children : <Alert tone="warning" title="You do not have access to this page">Ask the school administrator if you need a role that includes it.</Alert>;
}

export default function App() {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Spinner />;
  if (!user) return <Routes><Route path="/login" element={<Login />} /><Route path="*" element={<Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />} /></Routes>;
  const P = (el, perm, any) => <Guard perm={perm} any={any}>{el}</Guard>;
  return (
    <Layout>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/" element={<Dashboard />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/search" element={<Search />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/academic" element={P(<Academic />, 'academic.view')} />
          <Route path="/offerings" element={P(<OfferingList />, 'offering.view')} />
          <Route path="/offerings/new" element={P(<OfferingForm />, 'offering.manage')} />
          <Route path="/offerings/:id" element={P(<OfferingDetail />, 'offering.view')} />
          <Route path="/schedule" element={P(<TimetableList />, 'schedule.view')} />
          <Route path="/schedule/mine" element={<MySchedule />} />
          <Route path="/schedule/:id" element={P(<TimetableDetail />, 'schedule.view')} />
          <Route path="/workloads" element={P(<Workloads />, null, ['workload.view_own', 'workload.manage', 'workload.monitor'])} />
          <Route path="/letters" element={<LetterList />} />
          <Route path="/letters/new" element={P(<LetterCompose />, 'letter.create')} />
          <Route path="/letters/:id/edit" element={P(<LetterCompose />, 'letter.create')} />
          <Route path="/letters/:id" element={<LetterDetail />} />
          <Route path="/tasks" element={<TaskList />} />
          <Route path="/tasks/new" element={P(<TaskForm />, 'task.create')} />
          <Route path="/tasks/:id" element={<TaskDetail />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/exams" element={P(<ExamList />, 'exam.view')} />
          <Route path="/exams/my-duties" element={<MyDuties />} />
          <Route path="/exams/conflicts" element={P(<InvigilationConflicts />, null, ['invigilation.monitor', 'invigilation.assign'])} />
          <Route path="/exams/:id" element={P(<ExamDetail />, 'exam.view')} />
          <Route path="/meetings" element={<MeetingList />} />
          <Route path="/meetings/new" element={P(<MeetingForm />, 'meeting.manage')} />
          <Route path="/meetings/:id/edit" element={P(<MeetingForm />, 'meeting.manage')} />
          <Route path="/meetings/:id" element={<MeetingDetail />} />
          <Route path="/decisions" element={<DecisionList />} />
          <Route path="/decisions/:id" element={<DecisionDetail />} />
          <Route path="/delegations" element={<Delegations />} />
          <Route path="/reports" element={P(<Reports />, null, ['report.school', 'report.department'])} />
          <Route path="/admin" element={P(<Admin />, null, ['users.manage', 'org.manage', 'roles.manage', 'settings.manage', 'audit.view'])} />
          <Route path="*" element={<Alert tone="warning" title="Page not found">Check the address or use the menu.</Alert>} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
