import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Button, DataTable, Pagination, PageHeader, Query, StatusBadge, Tabs } from '../../components/ui';
import { fmtDate, priorityTone, relDays } from '../../utils';

const BOXES = [['all', 'All'], ['inbox', 'Inbox'], ['outbox', 'Sent'], ['pending', 'Awaiting response'], ['overdue', 'Overdue'], ['drafts', 'Drafts'], ['archived', 'Archived']];

export default function LetterList() {
  const nav = useNavigate(); const { can } = useAuth();
  const [box, setBox] = useState('inbox'); const [q, setQ] = useState(''); const [priority, setPriority] = useState(''); const [page, setPage] = useState(1);
  const params = { box, q, priority, page };
  const query = useQuery({ queryKey: ['letters', params], queryFn: () => api.get('/letters', params), keepPreviousData: true });
  return (
    <>
      <PageHeader title="Letters" subtitle="Track official correspondence from sending to completion."
        actions={can('letter.create') && <Button onClick={() => nav('/letters/new')}>New letter</Button>} />
      <Tabs tabs={BOXES.map(([key, label]) => ({ key, label }))} value={box} onChange={(b) => { setBox(b); setPage(1); }} />
      <div className="filters">
        <input aria-label="Search letters" placeholder="Search subject or reference" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select aria-label="Priority" value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }}>
          <option value="">Any priority</option>{['Urgent', 'High', 'Normal', 'Low'].map((p) => <option key={p}>{p}</option>)}
        </select>
      </div>
      <div className="card">
        <Query q={query}>{(r) => (
          <>
            <DataTable rows={r.data} onRowClick={(l) => nav(l.status === 'Draft' ? `/letters/${l.id}/edit` : `/letters/${l.id}`)} empty="No letters in this view"
              columns={[
                { key: 'reference_no', label: 'Reference', render: (l) => l.reference_no || <span className="muted">Not yet registered</span> },
                { key: 'subject', label: 'Subject', render: (l) => <strong>{l.subject}</strong> },
                { key: 'sender_name', label: 'From', render: (l) => l.sender_unit_name || l.sender_name },
                { key: 'recipients', label: 'To', render: (l) => (l.recipients || []).map((x) => x.name).join(', ') || '-' },
                { key: 'priority', label: 'Priority', render: (l) => <StatusBadge status={l.priority} tone={priorityTone(l.priority)} /> },
                { key: 'status', label: 'Status', render: (l) => <StatusBadge status={l.status} /> },
                { key: 'progress', label: 'Progress', render: (l) => l.status === 'Draft' ? '-' : `${l.acknowledged_count}/${l.recipient_count} acknowledged` },
                { key: 'next_due_at', label: 'Response due', render: (l) => l.next_due_at ? <span>{fmtDate(l.next_due_at)}<br /><small className="muted">{relDays(l.next_due_at)}</small></span> : '-' },
              ]} />
            <Pagination meta={r.meta} onPage={setPage} />
          </>
        )}</Query>
      </div>
    </>
  );
}
