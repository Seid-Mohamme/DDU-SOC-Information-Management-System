import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, DataTable, Input, PageHeader, Query, Select, Stat, Tabs, UnitSelect, useApiError, useMeta } from '../../components/ui';
import { fmtDual } from '../../utils';

const REPORTS = [
  { key: 'overview', label: 'Overview', path: '/reports/overview' },
  { key: 'department-performance', label: 'Departments', path: '/reports/department-performance', dates: true },
  { key: 'tasks', label: 'Tasks', path: '/reports/tasks', dates: true },
  { key: 'decisions', label: 'Decisions', path: '/reports/decisions', dates: true },
  { key: 'letter-response', label: 'Letter responses', path: '/reports/letter-response', dates: true },
  { key: 'offerings', label: 'Course offerings', path: '/reports/offerings', period: true },
  { key: 'workload', label: 'Workload', path: '/reports/workload', period: true, needsPeriod: true },
  { key: 'invigilation', label: 'Invigilation', path: '/reports/invigilation', period: true },
];
const LABELS = { letters: 'Letters', tasks: 'Tasks', decisions: 'Decisions', offerings: 'Course offerings', timetable: 'Timetable', workload: 'Workload', invigilation: 'Invigilation' };
const nice = (k) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const isRate = (k) => /rate|readiness|progress|coverage/.test(k);

export default function Reports() {
  const fail = useApiError(); const meta = useMeta();
  const [tab, setTab] = useState('overview'); const [dept, setDept] = useState(''); const [period, setPeriod] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [busy, setBusy] = useState(false);
  const def = REPORTS.find((r) => r.key === tab);
  const params = { department_id: dept || undefined, period_id: def.period && period ? period : undefined, from: def.dates && from ? from : undefined, to: def.dates && to ? to : undefined };
  const ready = !def.needsPeriod || period;
  const q = useQuery({ queryKey: ['report', tab, params], queryFn: () => api.get(def.path, params), enabled: !!ready });
  const periods = meta.data?.periods || [];
  const csv = async () => { setBusy(true); try { await api.download(def.path, `${tab}.csv`, { ...params, format: 'csv' }); } catch (e) { fail(e); } finally { setBusy(false); } };
  return (
    <>
      <PageHeader title="Reports" subtitle="Figures come from the same records you see elsewhere in the system. Each report states its filters and when it was generated."
        actions={tab !== 'overview' && <Button variant="secondary" loading={busy} disabled={!ready} onClick={csv}>Download CSV</Button>} />
      <Tabs tabs={REPORTS.map((r) => ({ key: r.key, label: r.label }))} value={tab} onChange={setTab} />
      <div className="filters">
        <UnitSelect label="Department" type="department" value={dept} onChange={setDept} placeholder="All departments" />
        {def.period && <Select label="Academic period" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder={def.needsPeriod ? 'Choose a period' : 'All periods'} options={periods.map((p) => ({ value: p.id, label: p.name }))} />}
        {def.dates && <><Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></>}
      </div>
      {!ready ? <Alert tone="info">Choose an academic period to build this report.</Alert> : (
        <Query q={q}>{(r) => (tab === 'overview' ? <Overview r={r} /> : <Table r={r} />)}</Query>
      )}
    </>
  );
}

function Foot({ m }) {
  if (!m) return null;
  return <p className="muted small">Generated {m.generated_at ? new Date(m.generated_at).toLocaleString() : ''}{m.generated_at_ec ? ` (${m.generated_at_ec})` : ''}. Filters: {Object.entries(m.filters || {}).filter(([, v]) => v).map(([k, v]) => `${nice(k)} ${v}`).join(', ') || 'none'}.</p>;
}

function Table({ r }) {
  const cols = r.columns.map((c) => ({ key: c.key, label: c.label, render: (row) => { const v = row[c.key]; return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v ?? '-'; } }));
  return (
    <>
      <Card title={r.title} flush><DataTable rows={r.rows} rowKey="_none" columns={cols} empty="No records match these filters" /></Card>
      {r.meta?.note && <Alert tone="info">{r.meta.note}</Alert>}
      <Foot m={r.meta} />
    </>
  );
}

function Overview({ r }) {
  const k = r.kpis || {};
  return (
    <>
      {(k.data_quality || []).length > 0 && <Alert tone="warning" title="Check these before relying on the figures">{k.data_quality.map((w, i) => <div key={i}>{typeof w === 'string' ? w : w.message}</div>)}</Alert>}
      {Object.entries(k).filter(([key, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([key, group]) => (
        <Card key={key} title={LABELS[key] || nice(key)}>
          <div className="grid g4">{Object.entries(group).map(([n, v]) => <Stat key={n} label={nice(n)} value={v == null ? 'n/a' : isRate(n) ? `${v}%` : v} tone={/overdue/.test(n) && v > 0 ? 'red' : undefined} />)}</div>
        </Card>))}
      <Card title="How these are calculated"><dl className="kv">{Object.entries(r.definitions || {}).map(([key, d]) => <Fragment key={key}><dt>{nice(key)}</dt><dd>{d}</dd></Fragment>)}</dl></Card>
      <Foot m={r.meta} />
    </>
  );
}
