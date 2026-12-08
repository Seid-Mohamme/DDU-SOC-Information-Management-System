import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, DataTable, EmptyState, FileField, Input, Modal, PageHeader, Query, Select, StatusBadge, Textarea, Timeline, UnitSelect, UserSelect, useApiError, useToast } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtDual, fromInputDT, priorityTone } from '../../utils';

const ACTION_LABEL = { registered: 'Registered', sent: 'Sent', received: 'Received', acknowledged: 'Acknowledged', assigned: 'Action assigned', response_submitted: 'Response submitted', response_resubmitted: 'Response resubmitted',
  response_approved: 'Response approved', response_returned: 'Response returned', completed: 'Completed', forwarded: 'Forwarded', archived: 'Archived' };
const FINAL = ['Completed', 'Archived'];

export default function LetterDetail() {
  const { id } = useParams(); const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError(); const { can } = useAuth();
  const q = useQuery({ queryKey: ['letter', id], queryFn: () => api.get(`/letters/${id}`) });
  const [dlg, setDlg] = useState(null); // {kind, recipient?, response?}
  const refresh = () => { qc.invalidateQueries({ queryKey: ['letter', id] }); qc.invalidateQueries({ queryKey: ['letters'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const act = useMutation({ mutationFn: ({ path, body }) => api.post(path, body), onSuccess: (_, v) => { toast(v.done || 'Done'); setDlg(null); refresh(); }, onError: fail });

  return (
    <Query q={q}>{(l) => {
      const mine = new Set(l.my_recipient_ids || []);
      const sentOpen = l.status === 'Sent';
      const resps = (rid) => (l.responses || []).filter((r) => r.recipient_id === rid);
      return (
        <>
          <PageHeader back={<Link to="/letters" className="small">Back to letters</Link>} title={l.subject}
            subtitle={<span>{l.reference_no || 'Draft - not yet registered'} · {l.letter_type} · {l.direction}</span>}
            actions={<>
              <StatusBadge status={l.status} /><StatusBadge status={l.priority} tone={priorityTone(l.priority)} />
              <Button variant="secondary" onClick={() => window.print()}>Print</Button>
              {l.status === 'Draft' && l.is_sender && <Button onClick={() => nav(`/letters/${l.id}/edit`)}>Edit draft</Button>}
              {l.status === 'Completed' && l.can_review && <Button variant="secondary" onClick={() => act.mutate({ path: `/letters/${l.id}/archive`, done: 'Letter archived' })}>Archive</Button>}
            </>} />
          {l.confidentiality !== 'general' && <Alert tone="warning">This letter is marked {l.confidentiality}. Share it only with people who need it.</Alert>}

          <div className="print-only letterhead"><strong>Dire Dawa University Institute of Technology</strong><div>School of Computing</div><div className="muted small">Provisional letterhead - replace with the approved official template</div></div>
          <div className="grid g2" style={{ alignItems: 'start' }}>
            <Card title="Letter">
              <dl className="kv">
                <dt>From</dt><dd>{l.sender_unit_name ? `${l.sender_name}, ${l.sender_unit_name}` : l.sender_name}</dd>
                {l.external_party && <><dt>External party</dt><dd>{l.external_party}</dd></>}
                <dt>Issue date</dt><dd>{fmtDual(l.issue_date)}</dd>
                {l.received_date && <><dt>Received on</dt><dd>{fmtDual(l.received_date)}</dd></>}
                <dt>Category</dt><dd>{l.category}</dd>
                {l.parent && <><dt>In reply to</dt><dd><Link to={`/letters/${l.parent.id}`}>{l.parent.reference_no} - {l.parent.subject}</Link></dd></>}
              </dl>
              <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '1rem 0' }} />
              <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--serif)' }}>{l.body || <span className="muted">No body text.</span>}</div>
            </Card>
            <Card title="Attachments" actions={l.status !== 'Draft' && <Button size="sm" variant="secondary" onClick={() => setDlg({ kind: 'attach' })}>Add file</Button>}>
              {l.attachments?.length ? <ul className="plain">{l.attachments.map((a) => (
                <li key={a.id} className="row between"><span>{a.title} <span className="muted small">({a.attachment_type}, {Math.ceil(a.size_bytes / 1024)} KB)</span></span>
                  <Button variant="ghost" size="sm" onClick={() => api.download(`/documents/${a.document_id}/download`, a.original_name).catch(fail)}>Download</Button></li>))}</ul>
                : <EmptyState title="No attachments" />}
            </Card>
          </div>

          <Card title="Recipients and progress" flush>
            <DataTable rows={l.recipients} empty="No recipients" columns={[
              { key: 'to', label: 'Recipient', render: (r) => <><strong>{r.unit_name || r.recipient_user_name}</strong>{r.forwarded_from_id && <div className="muted small">Forwarded</div>}</> },
              { key: 'recipient_status', label: 'Status', render: (r) => <><StatusBadge status={r.recipient_status} />{r.is_overdue && <> <StatusBadge status="Overdue" /></>}</> },
              { key: 'holder', label: 'Currently with', render: (r) => r.holder_name || r.holder_unit_name || '-' },
              { key: 'due_at', label: 'Respond by', render: (r) => r.response_required ? fmtDate(r.due_at) : 'No response needed' },
              { key: 'next', label: 'Next step', render: (r) => r.next_action || '-' },
              { key: 'tasks', label: 'Tasks', render: (r) => r.tasks?.length ? r.tasks.map((t) => <div key={t.id}><Link to={`/tasks/${t.id}`}>{t.task_ref}</Link> <StatusBadge status={t.status} /></div>) : '-' },
              { key: 'actions', label: 'Actions', render: (r) => {
                const out = []; const st = r.recipient_status; const isMine = mine.has(r.id);
                if (sentOpen && isMine) {
                  if (st === 'Delivered') out.push(<Button key="rc" size="sm" variant="ghost" onClick={() => act.mutate({ path: `/letters/${l.id}/receive`, body: { recipient_id: r.id }, done: 'Marked as received' })}>Mark received</Button>);
                  if (['Delivered', 'Received'].includes(st)) out.push(<Button key="ack" size="sm" onClick={() => setDlg({ kind: 'ack', recipient: r })}>Acknowledge</Button>);
                  if (can('letter.respond') && !['Response Submitted', 'Approved', ...FINAL].includes(st)) out.push(<Button key="as" size="sm" variant="secondary" onClick={() => setDlg({ kind: 'assign', recipient: r })}>Assign action</Button>);
                  if (['Delivered', 'Received', 'Acknowledged', 'Assigned', 'In Progress', 'Returned'].includes(st)) out.push(<Button key="rs" size="sm" variant="secondary" onClick={() => setDlg({ kind: 'respond', recipient: r })}>Submit response</Button>);
                  if (can('letter.respond') && !FINAL.includes(st)) out.push(<Button key="fw" size="sm" variant="ghost" onClick={() => setDlg({ kind: 'forward', recipient: r })}>Forward</Button>);
                }
                if (l.can_review && sentOpen && (st === 'Approved' || (!r.response_required && ['Acknowledged', 'Assigned', 'In Progress'].includes(st))))
                  out.push(<Button key="cm" size="sm" variant="success" onClick={() => setDlg({ kind: 'complete', recipient: r })}>Close item</Button>);
                return out.length ? <div className="row gap wrap">{out}</div> : <span className="muted">-</span>;
              } },
            ]} />
          </Card>

          {l.responses?.length > 0 && (
            <Card title="Responses">
              <div className="stack">{l.responses.map((r) => (
                <div key={r.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: '.8rem' }}>
                  <div className="row gap wrap"><strong>{r.response_ref}</strong><StatusBadge status={r.status} /><span className="muted small">by {r.submitted_by_name}, {fmtDateTime(r.submitted_at)}</span></div>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{r.body}</p>
                  {r.review_comment && <p className="muted small">Review note ({r.reviewed_by_name}): {r.review_comment}</p>}
                  {r.status === 'Submitted' && l.can_review && <div className="row gap"><Button size="sm" variant="success" onClick={() => setDlg({ kind: 'approve', response: r })}>Approve</Button><Button size="sm" variant="danger" onClick={() => setDlg({ kind: 'return', response: r })}>Return for correction</Button></div>}
                </div>))}</div>
            </Card>
          )}

          <Card title="Tracking history">
            <Timeline items={(l.movements || []).map((m) => ({ id: m.id, title: ACTION_LABEL[m.action] || m.action, meta: `${fmtDateTime(m.action_at)} · ${m.from_name || ''}${m.to_name || m.to_unit_name ? ` → ${m.to_name || m.to_unit_name}` : ''}`, body: m.note }))} />
          </Card>

          <Dialogs dlg={dlg} setDlg={setDlg} l={l} act={act} fail={fail} refresh={refresh} toast={toast} />
        </>
      );
    }}</Query>
  );
}

function Dialogs({ dlg, setDlg, l, act, fail, refresh, toast }) {
  const [f, setF] = useState({}); const [file, setFile] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const close = () => { setDlg(null); setF({}); setFile(null); };
  if (!dlg) return null;
  const r = dlg.recipient; const base = `/letters/${l.id}`;
  const run = (path, body, done) => act.mutate({ path, body, done }, { onSuccess: close });
  const attach = async () => {
    if (!file) return; setBusy(true);
    try { await api.post(`${base}/attachments`, { title: f.title || undefined, file_name: file.file_name, file_base64: file.content_base64 }); toast('File attached'); close(); refresh(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const forms = {
    ack: { title: 'Acknowledge receipt', body: <><p className="muted">Acknowledging confirms you received the letter. It does not close the business item.</p><Textarea label="Note (optional)" rows={3} value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></>,
      go: () => run(`${base}/acknowledge`, { recipient_id: r.id, note: f.note || undefined }, 'Receipt acknowledged'), cta: 'Acknowledge' },
    assign: { title: 'Assign action', body: <><UserSelect label="Assign to" value={f.user_id} onChange={(v) => set('user_id', v)} /><UnitSelect label="Or to a unit" value={f.unit_id} onChange={(v) => set('unit_id', v)} />
      <Input label="Task title" value={f.title || ''} onChange={(e) => set('title', e.target.value)} placeholder={`Action on ${l.reference_no}`} /><Textarea label="Instructions" rows={3} value={f.description || ''} onChange={(e) => set('description', e.target.value)} />
      <Input type="datetime-local" label="Due" value={f.due || ''} onChange={(e) => set('due', e.target.value)} /></>,
      go: () => { if (!f.user_id && !f.unit_id) return fail(new Error('Choose who should act')); run(`${base}/recipients/${r.id}/assign`, { assignees: [{ user_id: f.user_id || undefined, unit_id: f.unit_id || undefined }], title: f.title || undefined, description: f.description || undefined, due_at: fromInputDT(f.due) }, 'Action assigned'); }, cta: 'Assign' },
    respond: { title: 'Submit response', body: <><Textarea label="Response" required rows={6} value={f.body || ''} onChange={(e) => set('body', e.target.value)} /><FileField label="Supporting file (optional)" onChange={setFile} /></>,
      go: () => run(`${base}/recipients/${r.id}/responses`, { body: f.body, file_name: file?.file_name, file_base64: file?.content_base64 }, 'Response submitted'), cta: 'Submit response' },
    forward: { title: 'Forward to another office or person', body: <><UnitSelect label="Office or department" value={f.unit} onChange={(v) => set('unit', v)} /><UserSelect label="Or a person" value={f.user} onChange={(v) => set('user', v)} /><Textarea label="Note" rows={2} value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></>,
      go: () => { if (!f.unit && !f.user) return fail(new Error('Choose where to forward')); run(`${base}/forward`, { recipient_id: r.id, to_unit_id: f.unit || undefined, to_user_id: f.user || undefined, note: f.note || undefined }, 'Forwarded'); }, cta: 'Forward' },
    complete: { title: 'Close business item', body: <><p className="muted">Closing records that the work is verified as finished.</p><Textarea label="Note (optional)" rows={2} value={f.note || ''} onChange={(e) => set('note', e.target.value)} /></>,
      go: () => run(`${base}/recipients/${r.id}/complete`, { note: f.note || undefined }, 'Item closed'), cta: 'Close item' },
    approve: { title: 'Approve response', body: <Textarea label="Comments (optional)" rows={3} value={f.comments || ''} onChange={(e) => set('comments', e.target.value)} />,
      go: () => run(`/letters/responses/${dlg.response.id}/review`, { decision: 'approve', comments: f.comments || undefined }, 'Response approved'), cta: 'Approve' },
    return: { title: 'Return response', body: <Textarea label="What must be corrected" required rows={3} value={f.comments || ''} onChange={(e) => set('comments', e.target.value)} />,
      go: () => { if (!f.comments) return fail(new Error('Explain what must be corrected')); run(`/letters/responses/${dlg.response.id}/review`, { decision: 'return', comments: f.comments }, 'Response returned'); }, cta: 'Return' },
    attach: { title: 'Add attachment', body: <><Input label="Title (optional)" value={f.title || ''} onChange={(e) => set('title', e.target.value)} /><FileField onChange={setFile} /></>, go: attach, cta: 'Upload' },
  };
  const c = forms[dlg.kind];
  return <Modal title={c.title} onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button loading={busy || act.isPending} onClick={c.go} disabled={dlg.kind === 'attach' && !file}>{c.cta}</Button></>}><div className="stack">{c.body}</div></Modal>;
}
