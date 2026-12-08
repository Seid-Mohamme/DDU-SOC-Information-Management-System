import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, FileField, Input, Modal, PageHeader, ProgressBar, Query, Select, StatusBadge, Textarea, Timeline, UnitSelect, UserSelect, useApiError, useToast } from '../../components/ui';
import { fmtDateTime, fmtDual, priorityTone, relDays } from '../../utils';

export default function TaskDetail() {
  const { id } = useParams(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const q = useQuery({ queryKey: ['task', id], queryFn: () => api.get(`/tasks/${id}`) });
  const [dlg, setDlg] = useState(null); const [f, setF] = useState({}); const [file, setFile] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const close = () => { setDlg(null); setF({}); setFile(null); };
  const m = useMutation({ mutationFn: ({ path, body }) => api.post(`/tasks/${id}${path}`, body), onSuccess: (_, v) => { toast(v.done); close(); qc.invalidateQueries({ queryKey: ['task', id] }); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); }, onError: fail });

  return (
    <Query q={q}>{(t) => {
      const last = [...(t.updates || [])].reverse().find((u) => u.progress != null);
      const prog = t.status === 'Completed' ? 100 : last?.progress ?? 0;
      const forms = {
        update: { title: 'Report progress', cta: 'Save update', body: <><Input type="number" min="0" max="100" label="Progress (%)" value={f.progress ?? prog} onChange={(e) => set('progress', e.target.value)} /><Textarea label="Comment" rows={3} value={f.comment || ''} onChange={(e) => set('comment', e.target.value)} /><FileField label="Evidence (optional)" onChange={setFile} /></>,
          go: () => m.mutate({ path: '/updates', body: { progress: Number(f.progress ?? prog), comment: f.comment || undefined, file_name: file?.file_name, file_base64: file?.content_base64 }, done: 'Progress saved' }) },
        submit: { title: 'Submit for review', cta: 'Submit', body: <><p className="muted">The task owner will review your work and accept it or return it with comments.</p><Textarea label="Summary of what was done" rows={3} value={f.comment || ''} onChange={(e) => set('comment', e.target.value)} /><FileField label="Evidence (optional)" onChange={setFile} /></>,
          go: () => m.mutate({ path: '/updates', body: { submit: true, comment: f.comment || undefined, file_name: file?.file_name, file_base64: file?.content_base64 }, done: 'Submitted for review' }) },
        accept: { title: 'Accept and complete', cta: 'Complete task', body: <Textarea label="Comments (optional)" rows={3} value={f.comments || ''} onChange={(e) => set('comments', e.target.value)} />,
          go: () => m.mutate({ path: '/review', body: { decision: 'completed', comments: f.comments || undefined }, done: 'Task completed' }) },
        return: { title: 'Return for rework', cta: 'Return', body: <Textarea label="What needs to change" required rows={3} value={f.comments || ''} onChange={(e) => set('comments', e.target.value)} />,
          go: () => (f.comments ? m.mutate({ path: '/review', body: { decision: 'returned', comments: f.comments }, done: 'Task returned' }) : fail(new Error('Explain what needs to change'))) },
        reject: { title: 'Reject task output', cta: 'Reject', body: <Textarea label="Reason" required rows={3} value={f.comments || ''} onChange={(e) => set('comments', e.target.value)} />,
          go: () => (f.comments ? m.mutate({ path: '/review', body: { decision: 'rejected', comments: f.comments }, done: 'Task rejected' }) : fail(new Error('Give a reason'))) },
        assign: { title: 'Assign or reassign', cta: 'Save assignment', body: <><UserSelect label="Person" value={f.user_id} onChange={(v) => set('user_id', v)} /><UnitSelect label="Or a unit" value={f.unit_id} onChange={(v) => set('unit_id', v)} />
          <Select label="Mode" value={f.replace ? 'replace' : 'add'} onChange={(e) => set('replace', e.target.value === 'replace')} options={[{ value: 'add', label: 'Add to current assignees' }, { value: 'replace', label: 'Replace current assignees' }]} /></>,
          go: () => (f.user_id || f.unit_id ? m.mutate({ path: '/assign', body: { assignees: [{ user_id: f.user_id || undefined, unit_id: f.unit_id || undefined }], replace: !!f.replace }, done: 'Assignment saved' }) : fail(new Error('Choose an assignee'))) },
        cancel: { title: 'Cancel task', cta: 'Cancel task', body: <Textarea label="Reason" required rows={3} value={f.reason || ''} onChange={(e) => set('reason', e.target.value)} />,
          go: () => (f.reason && f.reason.length >= 3 ? m.mutate({ path: '/cancel', body: { reason: f.reason }, done: 'Task cancelled' }) : fail(new Error('Give a reason'))) },
      };
      const c = dlg && forms[dlg];
      return (
        <>
          <PageHeader back={<Link to="/tasks" className="small">Back to tasks</Link>} title={t.title} subtitle={t.task_ref}
            actions={<>
              <StatusBadge status={t.status} />{t.is_overdue && <StatusBadge status="Overdue" />}<StatusBadge status={t.priority} tone={priorityTone(t.priority)} />
              {t.can_update && <><Button variant="secondary" onClick={() => setDlg('update')}>Report progress</Button><Button variant="success" onClick={() => setDlg('submit')}>Submit for review</Button></>}
              {t.can_review && <><Button variant="success" onClick={() => setDlg('accept')}>Accept</Button><Button variant="secondary" onClick={() => setDlg('return')}>Return</Button><Button variant="danger" onClick={() => setDlg('reject')}>Reject</Button></>}
              {t.can_assign && !['Completed', 'Cancelled', 'Rejected'].includes(t.status) && <Button variant="secondary" onClick={() => setDlg('assign')}>Assign</Button>}
              {t.can_cancel && <Button variant="danger" onClick={() => setDlg('cancel')}>Cancel task</Button>}
            </>} />
          {t.status === 'Returned' && <Alert tone="warning" title="Returned for rework">{[...(t.reviews || [])].reverse()[0]?.comments || 'See the review history below.'}</Alert>}
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <Card title="Details">
              <dl className="kv">
                <dt>Description</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{t.description || '-'}</dd>
                <dt>Expected output</dt><dd>{t.expected_output || '-'}</dd>
                <dt>Deadline</dt><dd>{t.due_at ? `${fmtDual(t.due_at)} (${relDays(t.due_at)})` : 'No deadline'}</dd>
                <dt>Created by</dt><dd>{t.created_by_name}{t.on_behalf_of_name ? ` on behalf of ${t.on_behalf_of_name}` : ''}</dd>
                <dt>Accountable</dt><dd>{t.accountable_name || '-'}</dd>
                <dt>Source</dt><dd>{t.source_type === 'letter' ? <Link to={`/letters/${t.source_id}`}>Letter {t.source_reference}</Link> : t.source_type === 'meeting' ? <Link to={`/meetings/${t.source_id}`}>Meeting</Link> : t.source_type === 'decision' ? <Link to={`/decisions/${t.source_id}`}>Decision</Link> : t.source_type || 'Direct'}</dd>
                <dt>Progress</dt><dd><ProgressBar value={prog} /> <span className="small muted">{prog}%</span></dd>
              </dl>
            </Card>
            <Card title="Assignees">
              <ul className="plain">{(t.assignees || []).map((a) => <li key={a.id} className="row between"><span>{a.name}</span><StatusBadge status={a.status} tone={a.status === 'Active' ? 'blue' : 'grey'} /></li>)}</ul>
            </Card>
          </div>
          <Card title="Progress and review history">
            <Timeline items={[
              ...(t.updates || []).map((u) => ({ id: `u${u.id}`, at: u.created_at, title: u.is_submission ? 'Submitted for review' : 'Progress update', meta: `${fmtDateTime(u.created_at)} · ${u.user_name}${u.progress != null ? ` · ${u.progress}%` : ''}`, body: u.comment, status: undefined, doc: u })),
              ...(t.reviews || []).map((r) => ({ id: `r${r.id}`, at: r.reviewed_at, title: `Review: ${r.decision}`, meta: `${fmtDateTime(r.reviewed_at)} · ${r.reviewer_name}`, body: r.comments })),
            ].sort((a, b) => new Date(a.at) - new Date(b.at))} />
            {(t.updates || []).filter((u) => u.document_id).map((u) => <Button key={u.id} variant="ghost" size="sm" onClick={() => api.download(`/documents/${u.document_id}/download`, u.original_name || 'evidence').catch(fail)}>Download evidence: {u.original_name}</Button>)}
          </Card>
          {c && <Modal title={c.title} onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button loading={m.isPending} onClick={c.go}>{c.cta}</Button></>}><div className="stack">{c.body}</div></Modal>}
        </>
      );
    }}</Query>
  );
}
