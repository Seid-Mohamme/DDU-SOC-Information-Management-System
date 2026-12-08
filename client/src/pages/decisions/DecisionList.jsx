import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Card, DataTable, PageHeader, Pagination, ProgressBar, Query, StatusBadge, Tabs, UnitSelect } from '../../components/ui';
import { fmtDate, relDays } from '../../utils';

const TABS = [['mine', 'Assigned to me'], ['all', 'All visible'], ['overdue', 'Overdue'], ['Implemented', 'To verify'], ['Active', 'Active'], ['In Progress', 'In progress'], ['Closed', 'Closed']];

export default function DecisionList() {
  const nav = useNavigate(); const [tab, setTab] = useState('mine'); const [q, setQ] = useState(''); const [unit, setUnit] = useState(''); const [page, setPage] = useState(1);
  const params = { page, q, unit_id: unit || undefined, mine: tab === 'mine' ? 1 : undefined, overdue: tab === 'overdue' ? 1 : undefined, status: ['Implemented', 'Active', 'In Progress', 'Closed'].includes(tab) ? tab : undefined };
  const query = useQuery({ queryKey: ['decisions', params], queryFn: () => api.get('/decisions', params) });
  return (
    <>
      <PageHeader title="Decisions" subtitle="Decisions from meetings, who owns them, and whether they have been carried out." />
      <Tabs tabs={TABS.map(([key, label]) => ({ key, label }))} value={tab} onChange={(t) => { setTab(t); setPage(1); }} />
      <div className="filters">
        <input aria-label="Search decisions" placeholder="Search title or reference" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <UnitSelect label="Responsible unit" value={unit} onChange={(v) => { setUnit(v); setPage(1); }} placeholder="All units" />
      </div>
      <Card flush><Query q={query}>{(r) => (<>
        <DataTable rows={r.data} onRowClick={(d) => nav(`/decisions/${d.id}`)} empty="No decisions in this view" columns={[
          { key: 'decision_ref', label: 'Reference' },
          { key: 'title', label: 'Decision', render: (d) => <><strong>{d.title}</strong>{d.meeting_ref && <div className="muted small">From meeting {d.meeting_ref}</div>}</> },
          { key: 'responsible_unit_name', label: 'Unit' }, { key: 'accountable_name', label: 'Accountable' },
          { key: 'progress', label: 'Progress', render: (d) => (d.is_informational ? '-' : <ProgressBar value={d.progress || 0} />) },
          { key: 'status', label: 'Status', render: (d) => <><StatusBadge status={d.status} />{d.is_overdue && <> <StatusBadge status="Overdue" /></>}</> },
          { key: 'due_at', label: 'Due', render: (d) => (d.due_at ? <span>{fmtDate(d.due_at)}<br /><small className="muted">{relDays(d.due_at)}</small></span> : '-') },
        ]} />
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></Card>
    </>
  );
}
