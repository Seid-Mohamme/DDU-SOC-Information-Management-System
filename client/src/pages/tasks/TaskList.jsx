import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Button, DataTable, PageHeader, Pagination, Query, StatusBadge, Tabs } from '../../components/ui';
import { fmtDate, priorityTone, relDays } from '../../utils';

const BOXES = [['mine', 'Assigned to me'], ['by_me', 'Created by me'], ['department', 'My department'], ['pending_review', 'To review'], ['overdue', 'Overdue'], ['open', 'Open'], ['completed', 'Completed'], ['all', 'All']];

export default function TaskList() {
  const nav = useNavigate(); const { can } = useAuth();
  const [box, setBox] = useState('mine'); const [q, setQ] = useState(''); const [priority, setPriority] = useState(''); const [page, setPage] = useState(1);
  const params = { box, q, priority, page };
  const query = useQuery({ queryKey: ['tasks', params], queryFn: () => api.get('/tasks', params) });
  return (
    <>
      <PageHeader title="Tasks" subtitle="Assigned work with deadlines, progress and review." actions={can('task.create') && <Button onClick={() => nav('/tasks/new')}>New task</Button>} />
      <Tabs tabs={BOXES.map(([key, label]) => ({ key, label }))} value={box} onChange={(b) => { setBox(b); setPage(1); }} />
      <div className="filters">
        <input aria-label="Search tasks" placeholder="Search title or reference" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select aria-label="Priority" value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }}><option value="">Any priority</option>{['Urgent', 'High', 'Normal', 'Low'].map((p) => <option key={p}>{p}</option>)}</select>
      </div>
      <div className="card"><Query q={query}>{(r) => (<>
        <DataTable rows={r.data} onRowClick={(t) => nav(`/tasks/${t.id}`)} empty="No tasks in this view" columns={[
          { key: 'task_ref', label: 'Reference' },
          { key: 'title', label: 'Task', render: (t) => <><strong>{t.title}</strong>{t.source_reference && <div className="muted small">From letter {t.source_reference}</div>}</> },
          { key: 'assignees', label: 'Assigned to', render: (t) => (t.assignees || []).filter((a) => a.status === 'Active').map((a) => a.name).join(', ') || '-' },
          { key: 'priority', label: 'Priority', render: (t) => <StatusBadge status={t.priority} tone={priorityTone(t.priority)} /> },
          { key: 'status', label: 'Status', render: (t) => <><StatusBadge status={t.status} />{t.is_overdue && <> <StatusBadge status="Overdue" /></>}</> },
          { key: 'due_at', label: 'Due', render: (t) => t.due_at ? <span>{fmtDate(t.due_at)}<br /><small className="muted">{relDays(t.due_at)}</small></span> : '-' },
        ]} />
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></div>
    </>
  );
}
