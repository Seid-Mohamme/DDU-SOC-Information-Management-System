import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Button, Card, EmptyState, PageHeader, Pagination, Query, Tabs, useApiError } from '../components/ui';
import { fmtDateTime } from '../utils';

export default function Notifications() {
  const nav = useNavigate(); const qc = useQueryClient(); const onErr = useApiError();
  const [tab, setTab] = useState('all'); const [page, setPage] = useState(1);
  const params = { page, unread: tab === 'unread' ? 1 : undefined };
  const q = useQuery({ queryKey: ['notifications', params], queryFn: () => api.get('/notifications', params) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['notifications'] }); qc.invalidateQueries({ queryKey: ['notif-count'] }); };
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh, onError: onErr });
  const read = useMutation({ mutationFn: (id) => api.patch(`/notifications/${id}/read`), onSuccess: refresh, onError: onErr });
  const open = (n) => { if (!n.read_at) read.mutate(n.id); if (n.link) nav(n.link); };
  return (
    <>
      <PageHeader title="Notifications" subtitle="Updates about your letters, tasks, meetings and schedules." actions={<Button variant="secondary" onClick={() => readAll.mutate()}>Mark all as read</Button>} />
      <Tabs tabs={[{ key: 'all', label: 'All' }, { key: 'unread', label: 'Unread' }]} value={tab} onChange={(t) => { setTab(t); setPage(1); }} />
      <Card flush><Query q={q}>{(r) => !r.data.length ? <EmptyState title={tab === 'unread' ? 'You are all caught up' : 'No notifications yet'} /> : (<>
        <ul className="plain">{r.data.map((n) => (
          <li key={n.id} style={{ padding: '.7rem 1rem', background: n.read_at ? undefined : 'var(--pale-blue)' }}>
            <div className="row between gap wrap">
              <div><strong>{n.title}</strong>{n.message && <div className="muted small">{n.message}</div>}<div className="muted small">{fmtDateTime(n.created_at)}</div></div>
              <div className="row gap">{n.link && <Button size="sm" variant="secondary" onClick={() => open(n)}>Open</Button>}{!n.read_at && <Button size="sm" variant="ghost" onClick={() => read.mutate(n.id)}>Mark as read</Button>}</div>
            </div>
          </li>))}</ul>
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></Card>
    </>
  );
}
