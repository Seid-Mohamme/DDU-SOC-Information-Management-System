import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, DataTable, Input, PageHeader, Pagination, Query, Select, StatusBadge, Tabs, useApiError, useMeta, useToast } from '../../components/ui';
import { fmtDate } from '../../utils';

const STATUSES = ['Draft', 'Submitted', 'Recommended', 'Approved', 'Returned'];

export default function OfferingList() {
  const nav = useNavigate(); const { can } = useAuth(); const { data: meta } = useMeta();
  const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const [f, setF] = useState({ period_id: '', department_id: '', status: '', q: '' }); const [page, setPage] = useState(1); const [tab, setTab] = useState('list');
  const period = f.period_id || meta?.active_period?.id || '';
  const params = { ...f, period_id: period, page };
  const list = useQuery({ queryKey: ['offerings', params], queryFn: () => api.get('/offerings', params), enabled: !!meta });
  const sum = useQuery({ queryKey: ['offerings-summary', period], queryFn: () => api.get('/offerings/summary', { period_id: period }), enabled: !!meta });
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const submitAll = useMutation({
    mutationFn: (department_id) => api.post('/offerings/submit-all', { department_id, academic_period_id: Number(period) }),
    onSuccess: (r) => { toast(`${r.submitted} offering(s) submitted to the committee`); qc.invalidateQueries({ queryKey: ['offerings'] }); qc.invalidateQueries({ queryKey: ['offerings-summary'] }); }, onError: onErr,
  });
  const depts = (meta?.departments || []).filter((d) => d.unit_type === 'department');
  const rowsByDept = {};
  (sum.data || []).forEach((r) => { (rowsByDept[r.department_id] ||= { id: r.department_id, name: r.department_name }); rowsByDept[r.department_id][r.status] = r.n; });
  const myUnits = new Set((useAuth().user?.unit_ids || []).map(Number));

  return (
    <>
      <PageHeader title="Course offerings" subtitle="Departments propose, the committee recommends, the school approves."
        actions={can('offering.manage') && <Button onClick={() => nav('/offerings/new')}>New offering</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'list', label: 'Offerings' }, { key: 'progress', label: 'Progress by department' }]} />
      <div className="filters">
        <Select label="Period" value={period} onChange={set('period_id')} options={(meta?.periods || []).map((p) => ({ value: p.id, label: `${p.name} (${p.year_label})` }))} />
        {tab === 'list' && <>
          <Select label="Department" placeholder="All departments" value={f.department_id} onChange={set('department_id')} options={depts.map((d) => ({ value: d.id, label: d.name }))} />
          <Select label="Status" placeholder="Any status" value={f.status} onChange={set('status')} options={STATUSES} />
          <Input label="Search" placeholder="Course code or title" value={f.q} onChange={set('q')} /></>}
      </div>
      {tab === 'list' && (
        <Card flush>
          <Query q={list}>{(d) => <>
            <DataTable rows={d.data} onRowClick={(r) => nav(`/offerings/${r.id}`)} empty="No offerings match these filters"
              columns={[{ key: 'offering_ref', label: 'Reference' }, { key: 'course', label: 'Course', render: (r) => <><strong>{r.course_code}</strong><div className="muted small">{r.course_title}</div></> }, { key: 'department_name', label: 'Department' }, { key: 'program_type_name', label: 'Program type' },
                { key: 'section_count', label: 'Sections' }, { key: 'enrollment_estimate', label: 'Expected students' }, { key: 'is_exception', label: 'Curriculum', render: (r) => (r.is_exception ? <StatusBadge status="Informational" tone="amber" /> : null) }, { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'updated_at', label: 'Updated', render: (r) => fmtDate(r.updated_at) }]} />
            <Pagination meta={d.meta} onPage={setPage} /></>}</Query>
        </Card>)}
      {tab === 'progress' && (
        <Card flush>
          <Query q={sum}>{() => <DataTable rows={Object.values(rowsByDept)} empty="No offerings have been prepared for this period yet"
            columns={[{ key: 'name', label: 'Department' }, ...STATUSES.map((s) => ({ key: s, label: s, render: (r) => r[s] || 0 })),
              { key: 'a', label: '', render: (r) => can('offering.manage') && (can('academic.manage') || myUnits.has(Number(r.id))) && (r.Draft || r.Returned) ? <Button size="sm" variant="secondary" loading={submitAll.isPending} onClick={() => submitAll.mutate(r.id)}>Submit all ready</Button> : null }]} />}</Query>
          <div className="card-body"><Alert tone="info">"Submit all ready" sends every draft or returned offering that has at least one section with an instructor. Incomplete offerings stay in draft.</Alert></div>
        </Card>)}
    </>
  );
}
