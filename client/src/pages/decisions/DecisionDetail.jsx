import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, DataTable, FileField, Input, Modal, PageHeader, ProgressBar, Query, StatusBadge, Textarea, Timeline, useApiError, useToast } from '../../components/ui';
import { fmtDateTime, fmtDual, relDays } from '../../utils';

export default function DecisionDetail() {
  const { id } = useParams(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const q = useQuery({ queryKey: ['decision', id], queryFn: () => api.get(`/decisions/${id}`) });
  const [dlg, setDlg] = useState(null); const [f, setF] = useState({}); const [file, setFile] = useState(null);
  const close = () => { setDlg(null); setF({}); setFile(null); };
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const m = useMutation({ mutationFn: ({ path, body }) => api.post(`/decisions/${id}${path}`, body), onSuccess: (_, v) => { toast(v.done); close(); ['decision', 'decisions', 'dashboard', 'tasks'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }, onError: fail });
  return (
    <Query q={q}>{(d) => (
      <>
        <PageHeader back={<Link to="/decisions" className="small">Back to decisions</Link>} title={d.title} subtitle={d.decision_ref}
          actions={<>
            <StatusBadge status={d.status} />{d.is_overdue && <StatusBadge status="Overdue" />}
            {d.can_update && <Button onClick={() => { setF({ progress: d.progress || 0 }); setDlg('update'); }}>Report progress</Button>}
            {d.can_review && <><Button variant="success" onClick={() => setDlg('close')}>Verify and close</Button><Button variant="secondary" onClick={() => setDlg('return')}>Return</Button></>}
          </>} />
        {d.status === 'Implemented' && <Alert tone="info" title="Waiting for verification">The owners reported this as implemented. An authorized reviewer who is not an owner must verify it.</Alert>}
        {d.status === 'Returned' && d.closing_comment && <Alert tone="warning" title="Returned for more work">{d.closing_comment}</Alert>}
        <div className="grid g2" style={{ alignItems: 'start' }}>
          <Card title="Details"><dl className="kv">
            <dt>Description</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{d.description || '-'}</dd>
            <dt>Source meeting</dt><dd>{d.source_meeting_id ? <Link to={`/meetings/${d.source_meeting_id}`}>{d.meeting_ref}: {d.meeting_title}</Link> : 'Registered directly'}</dd>
            <dt>Responsible unit</dt><dd>{d.responsible_unit_name || '-'}</dd>
            <dt>Accountable owner</dt><dd>{d.accountable_name || '-'}</dd>
            <dt>Due</dt><dd>{d.due_at ? `${fmtDual(d.due_at)} (${relDays(d.due_at)})` : d.is_informational ? 'Informational' : 'No date'}</dd>
            <dt>Progress</dt><dd><ProgressBar value={d.progress || 0} /> <span className="small muted">{d.progress || 0}%</span></dd>
            {d.closed_at && <><dt>Closed</dt><dd>{fmtDateTime(d.closed_at)} by {d.closed_by_name}{d.closing_comment ? `: ${d.closing_comment}` : ''}</dd></>}
          </dl></Card>
          <Card title="Owners"><ul className="plain">{d.owners.map((o) => <li key={o.id}><strong>{o.name}</strong>{o.responsibility && <span className="muted small"> · {o.responsibility}</span>}</li>)}</ul></Card>
        </div>
        <Card title="Implementation history">
          <Timeline items={d.updates.map((u) => ({ id: u.id, title: `Progress ${u.progress}%`, meta: `${fmtDateTime(u.created_at)} · ${u.user_name}`, body: u.comment }))} />
          {d.updates.filter((u) => u.evidence_document_id).map((u) => <Button key={u.id} variant="ghost" size="sm" onClick={() => api.download(`/documents/${u.evidence_document_id}/download`, u.original_name || 'evidence').catch(fail)}>Download evidence: {u.original_name || 'file'}</Button>)}
        </Card>
        <Card title="Linked tasks" flush>
          <DataTable rows={d.tasks} empty="No tasks were created from this decision" columns={[
            { key: 'task_ref', label: 'Task', render: (t) => <Link to={`/tasks/${t.id}`}>{t.task_ref}</Link> }, { key: 'title', label: 'Title' },
            { key: 'status', label: 'Status', render: (t) => <StatusBadge status={t.status} /> }, { key: 'due_at', label: 'Due', render: (t) => (t.due_at ? fmtDateTime(t.due_at) : '-') }]} />
        </Card>
        {dlg === 'update' && <Modal title="Report progress" onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate({ path: '/updates', body: { progress: Number(f.progress), comment: f.comment || undefined, file_name: file?.file_name, file_base64: file?.content_base64 }, done: Number(f.progress) >= 100 ? 'Reported as implemented' : 'Progress saved' })}>Save update</Button></>}>
          <div className="stack"><Input type="number" min="0" max="100" label="Progress (%)" value={f.progress ?? 0} onChange={(e) => set('progress', e.target.value)} hint="100% sends the decision for verification and needs a comment or evidence." />
            <Textarea label="Comment" rows={3} value={f.comment || ''} onChange={(e) => set('comment', e.target.value)} /><FileField label="Evidence (optional)" onChange={setFile} /></div></Modal>}
        {(dlg === 'close' || dlg === 'return') && <Modal title={dlg === 'close' ? 'Verify and close' : 'Return for more work'} onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button loading={m.isPending} onClick={() => (dlg === 'return' && !f.comments ? fail(new Error('Explain what is missing')) : m.mutate({ path: '/close', body: { decision: dlg, comments: f.comments || undefined }, done: dlg === 'close' ? 'Decision closed' : 'Decision returned' }))}>{dlg === 'close' ? 'Close decision' : 'Return'}</Button></>}>
          <Textarea label={dlg === 'close' ? 'Comments (optional)' : 'What is missing'} rows={3} value={f.comments || ''} onChange={(e) => set('comments', e.target.value)} /></Modal>}
      </>
    )}</Query>
  );
}
