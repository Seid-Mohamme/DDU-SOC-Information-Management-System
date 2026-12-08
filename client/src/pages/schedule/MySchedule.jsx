import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Button, Card, EmptyState, PageHeader, Query } from '../../components/ui';
import { DAYS } from '../../utils';

export default function MySchedule() {
  const q = useQuery({ queryKey: ['my-schedule'], queryFn: () => api.get('/timetables/my-schedule') });
  return (
    <>
      <PageHeader title="My schedule" subtitle="Your teaching sessions from published timetables." actions={<Button variant="secondary" onClick={() => window.print()}>Print</Button>} />
      <Query q={q}>{(rows) => !rows.length ? <EmptyState title="No published sessions yet">Sessions appear here once a timetable that includes you is published.</EmptyState> : (
        <div className="stack">{[1, 2, 3, 4, 5, 6, 7].map((d) => { const list = rows.filter((s) => s.day_of_week === d); return list.length ? (
          <Card key={d} title={DAYS[d]}><ul className="plain">{list.map((s) => <li key={s.id}><strong>{s.st}–{s.et}</strong> {s.course_code} {s.course_title}<div className="muted small">Section {s.section_code} · {s.session_type} · {s.room_code || 'Room to be confirmed'}{s.student_group && ` · ${s.student_group}`}</div></li>)}</ul></Card>) : null; })}</div>)}</Query>
    </>
  );
}
