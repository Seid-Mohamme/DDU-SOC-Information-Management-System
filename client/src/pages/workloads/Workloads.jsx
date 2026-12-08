import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, DataTable, Input, Modal, PageHeader, Query, Select, StatusBadge, Tabs, Textarea, useApiError, useMeta, useToast } from '../../components/ui';
import { downloadCSV } from '../../utils';

const flagTone = { ok: 'green', underload: 'amber', overload: 'red' };

function Detail({ inst, std }) {
  return (<div className="stack">
    <p className="muted small">Standard: {std ? `${std.name} v${std.version}, ${std.min_hours ?? '-'}–${std.max_hours ?? '-'} hours` : 'none'}</p>
    <DataTable rows={inst.items} rowKey="offering_instructor_id" empty="No assignments" columns={[{ key: 'course_code', label: 'Course' }, { key: 'section_code', label: 'Section' }, { key: 'component', label: 'Component' }, { key: 'pt_code', label: 'Program' }, { key: 'rule_name', label: 'Rule' }, { key: 'hours', label: 'Hours' }]} />
    {inst.adjustments?.length > 0 && <DataTable rows={inst.adjustments} empty="" columns={[{ key: 'hours', label: 'Adjustment hours' }, { key: 'reason', label: 'Reason' }]} />}
  </div>);
}

export default function Workloads() {
  const { can, user } = useAuth(); const { data: meta } = useMeta(); const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const monitor = can('workload.monitor'); const manage = can('workload.manage');
  const [period, setPeriod] = useState(''); const [dept, setDept] = useState(''); const [tab, setTab] = useState(monitor ? 'school' : manage ? 'department' : 'mine');
  const [open, setOpen] = useState(null); const [adj, setAdj] = useState(null); const [ret, setRet] = useState(null);
  const per = period || meta?.active_period?.id || '';
  const myDept = dept || (meta?.departments || []).find((d) => (user.unit_ids || []).includes(d.id) && d.unit_type === 'department')?.id || '';
  const key = [tab, per, myDept];
  const q = useQuery({ queryKey: ['workload', ...key], enabled: !!per && (tab !== 'department' || !!myDept), queryFn: () => (tab === 'mine' ? api.get('/workloads/mine', { period_id: per }) : tab === 'school' ? api.get('/workloads/school', { period_id: per }) : api.get('/workloads/department', { period_id: per, department_id: myDept })) });
  const adjQ = useQuery({ queryKey: ['wl-adj', per], enabled: !!per && tab !== 'mine', queryFn: () => api.get('/workloads/adjustments', { period_id: per }) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['workload'] }); qc.invalidateQueries({ queryKey: ['wl-adj'] }); };
  const submit = useMutation({ mutationFn: () => api.post('/workloads/submit', { department_id: Number(myDept), academic_period_id: Number(per) }), onSuccess: () => { toast('Workload submitted'); refresh(); }, onError: onErr });
  const review = useMutation({ mutationFn: ({ id, decision, comment }) => api.post(`/workloads/submissions/${id}/review`, { decision, comment }), onSuccess: () => { toast('Review recorded'); setRet(null); refresh(); }, onError: onErr });
  const adjReview = useMutation({ mutationFn: ({ id, decision }) => api.post(`/workloads/adjustments/${id}/review`, { decision }), onSuccess: () => { toast('Adjustment reviewed'); refresh(); }, onError: onErr });
  const addAdj = useMutation({ mutationFn: (f) => api.post('/workloads/adjustments', { employee_id: Number(f.employee_id), academic_period_id: Number(per), hours: Number(f.hours), reason: f.reason }), onSuccess: () => { toast('Adjustment requested'); setAdj(null); refresh(); }, onError: onErr });
  const emps = useQuery({ queryKey: ['instructors'], queryFn: () => api.get('/employees', { instructors: 1 }), enabled: !!adj });
  const tabs = [monitor && { key: 'school', label: 'School' }, manage && { key: 'department', label: 'Department' }, { key: 'mine', label: 'My workload' }].filter(Boolean);
  const exportCsv = (r) => downloadCSV('workload.csv', [{ key: 'name', label: 'Instructor' }, { key: 'dept', label: 'Department' }, { key: 'lecture', label: 'Lecture' }, { key: 'lab', label: 'Lab' }, { key: 'adj', label: 'Adjustments' }, { key: 'total', label: 'Total' }, { key: 'flag', label: 'Flag' }],
    r.instructors.map((i) => ({ name: i.employee.full_name, dept: i.employee.department_name, lecture: i.lecture_hours, lab: i.lab_hours, adj: i.adjustment_hours, total: i.total_hours, flag: i.flag })));
  const subs = (r) => (tab === 'school' ? r.submissions : r.submission ? [r.submission] : []) || [];
  return (
    <>
      <PageHeader title="Workload" subtitle="Teaching hours calculated from approved offerings using the active rules." />
      <div className="filters">
        <select aria-label="Period" value={per} onChange={(e) => setPeriod(e.target.value)}>{(meta?.periods || []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.year_label})</option>)}</select>
        {tab === 'department' && <select aria-label="Department" value={myDept} onChange={(e) => setDept(e.target.value)}><option value="">Select a department</option>{(meta?.departments || []).filter((d) => d.unit_type === 'department').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
      </div>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <Query q={q}>{(r) => (<div className="stack">
        <Card title="Instructors" flush actions={<>{r.instructors?.length > 0 && <Button size="sm" variant="secondary" onClick={() => exportCsv(r)}>Export CSV</Button>}{tab === 'department' && manage && <><Button size="sm" variant="secondary" onClick={() => setAdj({ employee_id: '', hours: '', reason: '' })}>Request adjustment</Button><Button size="sm" loading={submit.isPending} onClick={() => submit.mutate()}>Submit to school</Button></>}</>}>
          {tab === 'department' && r.submission && <div style={{ padding: '.8rem 1rem' }}><Alert tone="info">Submission status: <StatusBadge status={r.submission.status} />{r.submission.review_comment && ` — ${r.submission.review_comment}`}</Alert></div>}
          <div className="table-wrap"><table className="table"><thead><tr><th>Instructor</th>{tab !== 'mine' && <th>Department</th>}<th>Lecture</th><th>Lab</th><th>Adjust.</th><th>Total</th><th>Status</th></tr></thead><tbody>
            {r.instructors.map((i) => <Fragment key={i.employee.id}><tr className="clickable" onClick={() => setOpen(open === i.employee.id ? null : i.employee.id)}>
              <td><strong>{i.employee.full_name}</strong><div className="muted small">{i.employee.rank}</div></td>{tab !== 'mine' && <td>{i.employee.department_name || '-'}</td>}
              <td>{i.lecture_hours}</td><td>{i.lab_hours}</td><td>{i.adjustment_hours}</td><td><strong>{i.total_hours}</strong></td><td><StatusBadge tone={flagTone[i.flag]} status={i.flag === 'ok' ? 'Within standard' : i.flag === 'underload' ? 'Below minimum' : 'Above maximum'} /></td></tr>
              {open === i.employee.id && <tr><td colSpan={7}><Detail inst={i} std={r.standard} /></td></tr>}</Fragment>)}
            {!r.instructors.length && <tr><td colSpan={7} className="muted">No instructor workload for this selection.</td></tr>}
          </tbody></table></div>
          <p className="muted small" style={{ padding: '0 1rem' }}>Rules applied: {r.rule_version}. Select a row to see the assignments behind each figure.</p>
        </Card>
        {tab !== 'mine' && monitor && subs(r).length > 0 && <Card title="Department submissions" flush><DataTable rows={subs(r)} columns={[{ key: 'department_name', label: 'Department' }, { key: 'status', label: 'Status', render: (s) => <StatusBadge status={s.status} /> }, { key: 'review_comment', label: 'Comment' },
          { key: 'a', label: '', render: (s) => s.status === 'Submitted' && <div className="row gap"><Button size="sm" variant="success" onClick={() => review.mutate({ id: s.id, decision: 'Accepted' })}>Accept</Button><Button size="sm" variant="secondary" onClick={() => setRet({ id: s.id, comment: '' })}>Return</Button></div> }]} /></Card>}
        {tab !== 'mine' && <Card title="Adjustments" flush><Query q={adjQ}>{(rows) => <DataTable rows={rows} empty="No adjustments for this period" columns={[{ key: 'full_name', label: 'Instructor' }, { key: 'hours', label: 'Hours' }, { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status', render: (a) => <StatusBadge status={a.status} /> },
          { key: 'a', label: '', render: (a) => monitor && a.status === 'Pending' && <div className="row gap"><Button size="sm" variant="success" onClick={() => adjReview.mutate({ id: a.id, decision: 'Approved' })}>Approve</Button><Button size="sm" variant="secondary" onClick={() => adjReview.mutate({ id: a.id, decision: 'Rejected' })}>Reject</Button></div> }]} />}</Query></Card>}
      </div>)}</Query>
      {adj && <Modal title="Request workload adjustment" onClose={() => setAdj(null)} footer={<><Button variant="ghost" onClick={() => setAdj(null)}>Cancel</Button><Button loading={addAdj.isPending} disabled={!adj.employee_id || adj.hours === '' || adj.reason.length < 5} onClick={() => addAdj.mutate(adj)}>Send for approval</Button></>}>
        <div className="stack"><Select label="Instructor" value={adj.employee_id} onChange={(e) => setAdj({ ...adj, employee_id: e.target.value })} placeholder="Select an instructor" options={(emps.data || []).filter((e) => !myDept || e.department_id === Number(myDept)).map((e) => ({ value: e.id, label: e.full_name }))} />
          <Input label="Hours (negative to reduce)" type="number" step="0.5" value={adj.hours} onChange={(e) => setAdj({ ...adj, hours: e.target.value })} /><Textarea label="Reason" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} required /></div></Modal>}
      {ret && <Modal title="Return submission" onClose={() => setRet(null)} footer={<><Button variant="ghost" onClick={() => setRet(null)}>Cancel</Button><Button disabled={!ret.comment.trim()} onClick={() => review.mutate({ id: ret.id, decision: 'Returned', comment: ret.comment })}>Return</Button></>}><Textarea label="Comment" value={ret.comment} onChange={(e) => setRet({ ...ret, comment: e.target.value })} required /></Modal>}
    </>
  );
}
