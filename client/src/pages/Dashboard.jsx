import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../auth';
import { Card, EmptyState, PageHeader, ProgressBar, Query, Stat } from '../components/ui';
import { fmtDateTime, fmtDate } from '../utils';

const PENDING = [['tasks_to_review', 'Tasks to review', '/tasks'], ['responses_to_review', 'Letter responses to review', '/letters'], ['offerings_to_review', 'Offerings to review', '/offerings'], ['offerings_to_approve', 'Offerings to approve', '/offerings'],
  ['timetables_to_approve', 'Timetables to approve', '/schedule'], ['workloads_to_review', 'Workloads to review', '/workloads'], ['decisions_to_verify', 'Decisions to verify', '/decisions'], ['delegations_to_accept', 'Delegations to accept', '/delegations']];
const KPI = [['letters', 'response_rate', 'Letter response rate', '%'], ['tasks', 'completion_rate', 'Task completion', '%'], ['decisions', 'implementation_rate', 'Decision implementation', '%'], ['offerings', 'readiness', 'Offering readiness', '%'], ['timetable', 'progress', 'Timetable published', '%'], ['workload', 'coverage', 'Workload submitted', '%'], ['invigilation', 'coverage', 'Invigilation coverage', '%']];

export default function Dashboard() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard') });
  return (
    <>
      <PageHeader title={`Welcome, ${user.full_name}`} subtitle="What needs your attention today." />
      <Query q={q}>{(d) => { const m = d.my || {}; const pend = PENDING.filter(([k]) => d.pending_reviews?.[k] > 0); return (<div className="stack">
        <div className="grid g4">
          <Stat label="Open tasks" value={m.open_tasks} to="/tasks" hint={`${m.due_soon || 0} due within 7 days`} />
          <Stat label="Overdue tasks" value={m.overdue_tasks} tone={m.overdue_tasks ? 'red' : undefined} to="/tasks" />
          <Stat label="Letters to acknowledge" value={m.to_acknowledge} to="/letters" />
          <Stat label="Responses awaited" value={m.awaiting_response} hint={`${m.overdue_letters || 0} overdue`} to="/letters" />
          <Stat label="My decisions" value={m.decisions} to="/decisions" />
          <Stat label="Unread notifications" value={m.unread_notifications} to="/notifications" />
        </div>
        {pend.length > 0 && <Card title="Waiting for your review"><ul className="plain">{pend.map(([k, l, to]) => <li key={k}><Link to={to}>{l}</Link> <strong>({d.pending_reviews[k]})</strong></li>)}</ul></Card>}
        <div className="grid g2">
          <Card title="Teaching today" actions={<Link to="/schedule/mine">Full schedule</Link>}>{d.today_schedule?.length ? <ul className="plain">{d.today_schedule.map((s, i) => <li key={i}><strong>{s.start_time}–{s.end_time}</strong> {s.course_code} {s.title}<div className="muted small">{s.session_type} · {s.room_code || 'Room to be confirmed'}</div></li>)}</ul> : <EmptyState title="No classes today" />}</Card>
          <Card title="Upcoming meetings" actions={<Link to="/meetings">All meetings</Link>}>{d.meetings?.length ? <ul className="plain">{d.meetings.map((x) => <li key={x.id}><Link to={`/meetings/${x.id}`}>{x.title}</Link><div className="muted small">{fmtDateTime(x.starts_at)}{x.venue && ` · ${x.venue}`}</div></li>)}</ul> : <EmptyState title="No meetings in the next two weeks" />}</Card>
          {d.duties?.length > 0 && <Card title="My invigilation duties" actions={<Link to="/exams/my-duties">All duties</Link>}><ul className="plain">{d.duties.map((x) => <li key={x.id}><strong>{x.course_code}</strong> · {fmtDate(x.exam_date)} {x.start_time}<div className="muted small">{x.room_code || 'Room to be confirmed'} · {x.status}</div></li>)}</ul></Card>}
        </div>
        {d.school && <Card title={d.school.scope === 'school' ? 'School overview' : 'Department overview'} actions={<Link to="/reports">Reports</Link>}>
          <div className="grid g4" style={{ marginBottom: '1rem' }}><Stat label="Departments" value={d.school.departments} /><Stat label="Instructors" value={d.school.instructors} /><Stat label="Courses" value={d.school.courses} /></div>
          <div className="grid g3">{KPI.map(([g, k, label]) => { const v = d.school.kpis?.[g]?.[k]; return <div key={g + k}><div className="row between"><span>{label}</span><strong>{v == null ? '-' : `${v}%`}</strong></div><ProgressBar value={v || 0} /></div>; })}</div>
          {d.school.kpis?.data_quality?.length > 0 && <ul className="plain" style={{ marginTop: '1rem' }}>{d.school.kpis.data_quality.map((w) => <li key={w.code} className="muted small">{w.message}</li>)}</ul>}
        </Card>}
      </div>); }}</Query>
    </>
  );
}
