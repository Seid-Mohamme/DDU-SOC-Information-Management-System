import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Button, Card, DataTable, Pagination, PageHeader, Query, Select, StatusBadge, Tabs, Input } from '../../components/ui';
import { fmtDateTime } from '../../utils';

export default function MeetingList() {
  const { can } = useAuth(); const nav = useNavigate();
  const [tab, setTab] = useState('upcoming'); const [page, setPage] = useState(1); const [type, setType] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const params = { page, upcoming: tab === 'upcoming' ? 1 : undefined, status: tab === 'held' ? 'Held' : tab === 'cancelled' ? 'Cancelled' : undefined, meeting_type: type, from, to };
  const q = useQuery({ queryKey: ['meetings', params], queryFn: () => api.get('/meetings', params) });
  return (
    <>
      <PageHeader title="Meetings" subtitle="Schedules, agendas, minutes and the decisions that come out of them."
        actions={can('meeting.manage') && <Link className="btn btn-primary" to="/meetings/new">Schedule a meeting</Link>} />
      <Tabs value={tab} onChange={(t) => { setTab(t); setPage(1); }} tabs={[{ key: 'upcoming', label: 'Upcoming' }, { key: 'held', label: 'Held' }, { key: 'cancelled', label: 'Cancelled' }, { key: 'all', label: 'All' }]} />
      <div className="filters">
        <Select label="Type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} placeholder="All types" options={['School', 'Department', 'Committee', 'Coordination']} />
        <Input label="From" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        <Input label="To" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
      </div>
      <Card flush><Query q={q}>{(r) => (<>
        <DataTable rows={r.data} onRowClick={(m) => nav(`/meetings/${m.id}`)} empty="No meetings found"
          columns={[
            { key: 'meeting_ref', label: 'Reference' }, { key: 'title', label: 'Meeting', render: (m) => <strong>{m.title}</strong> },
            { key: 'meeting_type', label: 'Type' }, { key: 'starts_at', label: 'When', render: (m) => fmtDateTime(m.starts_at) },
            { key: 'venue', label: 'Venue', render: (m) => m.venue || (m.online_link ? 'Online' : '-') },
            { key: 'participant_count', label: 'People' }, { key: 'decision_count', label: 'Decisions' },
            { key: 'status', label: 'Status', render: (m) => <StatusBadge status={m.status} /> },
          ]} />
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></Card>
    </>
  );
}
