import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, DataTable, PageHeader, Query, Select, StatusBadge, Tabs, useMeta } from '../../components/ui';
import { downloadCSV, fmtDate } from '../../utils';

export default function InvigilationConflicts() {
  const { data: meta } = useMeta();
  const [period, setPeriod] = useState(''); const [tab, setTab] = useState('overlaps');
  const c = useQuery({ queryKey: ['inv-conflicts', period], queryFn: () => api.get('/exams/conflicts', { period_id: period }) });
  const r = useQuery({ queryKey: ['duty-report'], queryFn: () => api.get('/exams/duty-report') });
  return (
    <>
      <PageHeader title="Invigilation conflicts and duty report" subtitle="Overlapping duties, sessions that still need invigilators, and the duty load per instructor." />
      <div className="filters"><Select label="Academic period" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="All periods" options={(meta?.periods || []).map((p) => ({ value: p.id, label: p.name }))} /></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overlaps', label: 'Overlapping duties', count: c.data?.overlaps?.length }, { key: 'unfilled', label: 'Unfilled sessions', count: c.data?.unfilled?.length }, { key: 'report', label: 'Duty report' }]} />
      {tab !== 'report' && <Query q={c}>{(d) => tab === 'overlaps' ? (
        <Card flush><DataTable rows={d.overlaps.map((o, i) => ({ ...o, id: i }))} empty="No overlapping duties"
          columns={[
            { key: 'who', label: 'Instructor', render: (o) => o.a.full_name },
            { key: 'date', label: 'Date', render: (o) => fmtDate(o.a.exam_date) },
            { key: 'a', label: 'Duty A', render: (o) => `${o.a.course_code} ${o.a.start_time}-${o.a.end_time}` },
            { key: 'b', label: 'Duty B', render: (o) => `${o.b.course_code} ${o.b.start_time}-${o.b.end_time}` },
            { key: 's', label: 'Status', render: (o) => o.resolved ? <StatusBadge status="Approved" tone="green" /> : <StatusBadge status="Overlap" tone="red" /> },
            { key: 'r', label: 'Exception reason', render: (o) => o.a.override_reason || o.b.override_reason || '-' },
          ]} /></Card>
      ) : (
        <Card flush><DataTable rows={d.unfilled} rowKey="session_id" empty="Every session has enough invigilators"
          columns={[{ key: 'course_code', label: 'Course' }, { key: 'exam_date', label: 'Date', render: (u) => fmtDate(u.exam_date) }, { key: 'start_time', label: 'Start' }, { key: 'department_name', label: 'Department' }, { key: 'x', label: 'Assigned', render: (u) => `${u.assigned} of ${u.required_invigilators}` }]} /></Card>
      )}</Query>}
      {tab === 'report' && <Card flush actions={null}><Query q={r}>{(rows) => (<>
        <div className="card-body row between"><span className="muted small">Duties per instructor, to check that load is shared fairly.</span>
          <Button size="sm" variant="secondary" onClick={() => downloadCSV('invigilation-duty-report.csv', [{ key: 'full_name', label: 'Instructor' }, { key: 'department_name', label: 'Department' }, { key: 'duties', label: 'Duties' }, { key: 'confirmed', label: 'Confirmed' }, { key: 'attended', label: 'Attended' }, { key: 'absent', label: 'Absent' }], rows)}>Download CSV</Button></div>
        <DataTable rows={rows} rowKey="employee_id" columns={[{ key: 'full_name', label: 'Instructor' }, { key: 'department_name', label: 'Department' }, { key: 'duties', label: 'Duties' }, { key: 'confirmed', label: 'Confirmed' }, { key: 'attended', label: 'Attended' }, { key: 'absent', label: 'Absent' }]} /></>
      )}</Query></Card>}
      <Alert tone="info">Open an examination from <Link to="/exams">Examinations</Link> to assign or replace invigilators.</Alert>
    </>
  );
}
