import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Alert, Card, EmptyState, PageHeader, Spinner, StatusBadge } from '../components/ui';
import { errText } from '../utils';

const GROUPS = [['letters', 'Letters', '/letters'], ['tasks', 'Tasks', '/tasks'], ['meetings', 'Meetings', '/meetings'], ['decisions', 'Decisions', '/decisions'], ['documents', 'Documents', '/documents']];

export default function Search() {
  const [sp, setSp] = useSearchParams(); const q = (sp.get('q') || '').trim();
  const res = useQuery({ queryKey: ['search', q], queryFn: () => api.get('/search', { q }), enabled: q.length >= 2 });
  const total = res.data ? GROUPS.reduce((n, [k]) => n + (res.data[k]?.length || 0), 0) : 0;
  return (
    <>
      <PageHeader title="Search" subtitle="Finds only the records you are allowed to see." />
      <div className="filters"><input aria-label="Search" placeholder="Search by title or reference number" defaultValue={q} key={q} onKeyDown={(e) => { if (e.key === 'Enter') setSp({ q: e.target.value }); }} /></div>
      {q.length < 2 && <EmptyState title="Type at least 2 characters">Search letters, tasks, meetings, decisions and documents.</EmptyState>}
      {res.isLoading && q.length >= 2 && <Spinner />}
      {res.isError && <Alert tone="error">{errText(res.error)}</Alert>}
      {res.data && !total && <EmptyState title={`No results for "${q}"`}>Try a shorter phrase or a reference number.</EmptyState>}
      {res.data && total > 0 && <div className="grid g2">{GROUPS.filter(([k]) => res.data[k]?.length).map(([k, label, base]) => (
        <Card key={k} title={label}><ul className="plain">{res.data[k].map((r) => (
          <li key={r.id}><Link to={k === 'documents' ? base : `${base}/${r.id}`}>{r.title}</Link><div className="row gap muted small">{r.ref && <span>{r.ref}</span>}{r.status && k !== 'documents' && <StatusBadge status={r.status} />}</div></li>))}</ul></Card>))}</div>}
    </>
  );
}
