import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, Checkbox, DataTable, EmptyState, Input, Modal, PageHeader, Query, Select, StatusBadge, Textarea, UnitSelect, UserSelect, useApiError, useToast } from '../../components/ui';
import { fmtDateTime, fmtDual, toInputDT, fromInputDT } from '../../utils';

export default function MeetingDetail() {
  const { id } = useParams(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const q = useQuery({ queryKey: ['meeting', id], queryFn: () => api.get(`/meetings/${id}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['meeting', id] }); qc.invalidateQueries({ queryKey: ['meetings'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const run = useMutation({ mutationFn: ({ method = 'post', path, body }) => api[method](`/meetings/${id}${path}`, body), onSuccess: (_, v) => { toast(v.done || 'Saved'); v.after?.(); refresh(); }, onError: fail });
  const [dlg, setDlg] = useState(null);
  return (
    <Query q={q}>{(m) => (
      <>
        <PageHeader back={<Link to="/meetings" className="small">Back to meetings</Link>} title={m.title} subtitle={m.meeting_ref}
          actions={<>
            <StatusBadge status={m.status} />
            {m.can_manage && m.status !== 'Cancelled' && <><Link className="btn btn-secondary" to={`/meetings/${m.id}/edit`}>Edit</Link><Button variant="danger" onClick={() => setDlg('cancel')}>Cancel meeting</Button></>}
          </>} />
        {m.status === 'Cancelled' && <Alert tone="warning" title="This meeting was cancelled" />}
        {m.my_response && m.status === 'Scheduled' && (
          <Alert tone="info" title={`Your response: ${m.my_response}`}>
            <div className="row gap wrap">{['Accepted', 'Tentative', 'Declined'].map((r) => <Button key={r} size="sm" variant={m.my_response === r ? 'primary' : 'secondary'} onClick={() => run.mutate({ path: '/rsvp', body: { response: r }, done: `Response saved: ${r}` })}>{r === 'Accepted' ? 'Accept' : r === 'Declined' ? 'Decline' : 'Maybe'}</Button>)}</div>
          </Alert>
        )}
        <div className="grid g2" style={{ alignItems: 'start' }}>
          <Card title="Details"><dl className="kv">
            <dt>When</dt><dd>{fmtDateTime(m.starts_at)}{m.ends_at ? ` to ${fmtDateTime(m.ends_at)}` : ''}<div className="muted small">{fmtDual(m.starts_at)}</div></dd>
            <dt>Type</dt><dd>{m.meeting_type}{m.department_name ? ` · ${m.department_name}` : ''}</dd>
            <dt>Venue</dt><dd>{m.venue || '-'}</dd>
            <dt>Online link</dt><dd>{m.online_link ? <a href={m.online_link} target="_blank" rel="noreferrer">Join online</a> : '-'}</dd>
            <dt>Organizer</dt><dd>{m.organizer_name}</dd>
          </dl></Card>
          <Card title={`Participants (${m.participants.length})`} actions={m.can_manage && <><Button size="sm" variant="secondary" onClick={() => setDlg('invite')}>Add people</Button><Button size="sm" onClick={() => setDlg('attendance')}>Record attendance</Button></>} flush>
            <DataTable rows={m.participants} rowKey="user_id" empty="No participants" columns={[
              { key: 'full_name', label: 'Name' },
              { key: 'is_required', label: 'Role', render: (p) => (p.is_required ? 'Required' : 'Optional') },
              { key: 'response_status', label: 'Response', render: (p) => <StatusBadge status={p.response_status} /> },
              { key: 'attendance_status', label: 'Attendance', render: (p) => <StatusBadge status={p.attendance_status} /> },
            ]} />
          </Card>
        </div>
        <Card title="Agenda" actions={m.can_manage && <Button size="sm" variant="secondary" onClick={() => setDlg('agenda')}>Edit agenda</Button>}>
          {m.agenda_status !== 'Published' && <p className="muted small">{m.can_manage ? 'The agenda is a draft. Participants see it once you publish it.' : 'The agenda has not been published yet.'}</p>}
          {m.agenda.length ? <ol className="plain">{m.agenda.map((a) => <li key={a.id}><strong>{a.item_no}. {a.title}</strong>{(a.presenter || a.duration_min) && <span className="muted small"> · {[a.presenter, a.duration_min && `${a.duration_min} min`].filter(Boolean).join(' · ')}</span>}</li>)}</ol> : <EmptyState title="No agenda items" />}
          {m.agenda_status === 'Published' && <p className="muted small">Published, version {m.agenda_version}.</p>}
        </Card>
        <Card title="Minutes" actions={m.can_manage && <Button size="sm" variant="secondary" onClick={() => setDlg('minutes')}>Write minutes</Button>}>
          {m.minutes.length ? m.minutes.map((x) => (
            <div key={x.version} className="stack" style={{ marginBottom: 16 }}>
              <div className="row gap wrap"><strong>Version {x.version}</strong><StatusBadge status={x.status} /><span className="muted small">{x.written_by_name}{x.approved_at ? ` · approved ${fmtDateTime(x.approved_at)}` : ''}</span>
                {m.can_manage && x.status === 'Draft' && <Button size="sm" variant="success" onClick={() => { if (window.confirm('Approve these minutes? Approved text cannot be edited, only corrected in a new version.')) run.mutate({ path: `/minutes/${x.version}/approve`, done: 'Minutes approved' }); }}>Approve</Button>}</div>
              {x.correction_note && <div className="muted small">Correction: {x.correction_note}</div>}
              <div style={{ whiteSpace: 'pre-wrap' }}>{x.content}</div>
            </div>)) : <EmptyState title="No minutes yet" />}
        </Card>
        <div className="grid g2" style={{ alignItems: 'start' }}>
          <Card title="Resolutions" actions={m.can_manage && <Button size="sm" variant="secondary" onClick={() => setDlg('resolution')}>Add resolution</Button>}>
            {m.resolutions.length ? <ol className="plain">{m.resolutions.map((r) => <li key={r.id}><strong>R{r.resolution_no}.</strong> {r.text}</li>)}</ol> : <EmptyState title="No resolutions recorded" />}
          </Card>
          <Card title="Decisions" actions={m.can_manage && <Button size="sm" onClick={() => setDlg('decision')}>Register decision</Button>} flush>
            <DataTable rows={m.decisions} empty="No decisions registered" columns={[
              { key: 'decision_ref', label: 'Ref', render: (d) => <Link to={`/decisions/${d.id}`}>{d.decision_ref}</Link> },
              { key: 'title', label: 'Decision' }, { key: 'status', label: 'Status', render: (d) => <StatusBadge status={d.status} /> }]} />
          </Card>
        </div>
        {dlg === 'cancel' && <CancelDlg onClose={() => setDlg(null)} run={run} />}
        {dlg === 'invite' && <InviteDlg onClose={() => setDlg(null)} run={run} />}
        {dlg === 'attendance' && <AttendanceDlg m={m} onClose={() => setDlg(null)} run={run} />}
        {dlg === 'agenda' && <AgendaDlg m={m} onClose={() => setDlg(null)} run={run} />}
        {dlg === 'minutes' && <MinutesDlg m={m} onClose={() => setDlg(null)} run={run} />}
        {dlg === 'resolution' && <ResolutionDlg onClose={() => setDlg(null)} run={run} />}
        {dlg === 'decision' && <DecisionDlg m={m} onClose={() => setDlg(null)} onDone={() => { toast('Decision registered'); setDlg(null); refresh(); }} />}
      </>
    )}</Query>
  );
}

const Foot = ({ onClose, go, loading, cta = 'Save' }) => <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={loading} onClick={go}>{cta}</Button></>;

function CancelDlg({ onClose, run }) {
  return <Modal title="Cancel this meeting" onClose={onClose} footer={<Foot onClose={onClose} cta="Cancel meeting" loading={run.isPending} go={() => run.mutate({ method: 'patch', path: '', body: { status: 'Cancelled' }, done: 'Meeting cancelled', after: onClose })} />}>
    <p>Participants will be notified that the meeting is cancelled. This cannot be undone.</p></Modal>;
}
function InviteDlg({ onClose, run }) {
  const [u, setU] = useState(''); const [req, setReq] = useState(true);
  return <Modal title="Add people" onClose={onClose} footer={<Foot onClose={onClose} cta="Send invitation" loading={run.isPending} go={() => u && run.mutate({ path: '/participants', body: { user_ids: [u], is_required: req }, done: 'Invitation sent', after: onClose })} />}>
    <div className="stack"><UserSelect label="Person" value={u} onChange={setU} /><Checkbox label="Attendance is required" checked={req} onChange={(e) => setReq(e.target.checked)} /></div></Modal>;
}
function AttendanceDlg({ m, onClose, run }) {
  const [st, setSt] = useState(() => Object.fromEntries(m.participants.map((p) => [p.user_id, p.attendance_status || 'Invited'])));
  return <Modal wide title="Record attendance" onClose={onClose} footer={<Foot onClose={onClose} loading={run.isPending} go={() => run.mutate({ path: '/attendance', body: { entries: Object.entries(st).map(([user_id, status]) => ({ user_id: Number(user_id), status })) }, done: 'Attendance saved', after: onClose })} />}>
    <p className="muted small">Saving attendance marks a scheduled meeting as held.</p>
    <div className="stack">{m.participants.map((p) => <Select key={p.user_id} label={p.full_name} value={st[p.user_id]} onChange={(e) => setSt((x) => ({ ...x, [p.user_id]: e.target.value }))} options={['Invited', 'Present', 'Absent', 'Apology']} />)}</div></Modal>;
}
function AgendaDlg({ m, onClose, run }) {
  const [items, setItems] = useState(() => (m.agenda.length ? m.agenda.map((a) => ({ title: a.title, presenter: a.presenter || '', duration_min: a.duration_min || '' })) : [{ title: '', presenter: '', duration_min: '' }]));
  const set = (i, k, v) => setItems((x) => x.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  const payload = (publish) => ({ publish, items: items.filter((i) => i.title.trim().length >= 2).map((i) => ({ title: i.title.trim(), presenter: i.presenter || null, duration_min: i.duration_min ? Number(i.duration_min) : null })) });
  return <Modal wide title="Edit agenda" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="secondary" loading={run.isPending} onClick={() => run.mutate({ method: 'put', path: '/agenda', body: payload(false), done: 'Agenda saved', after: onClose })}>Save draft</Button><Button loading={run.isPending} onClick={() => run.mutate({ method: 'put', path: '/agenda', body: payload(true), done: 'Agenda published', after: onClose })}>Publish agenda</Button></>}>
    <div className="stack">{items.map((it, i) => (
      <div key={i} className="row gap wrap" style={{ alignItems: 'end' }}>
        <Input label={`Item ${i + 1}`} value={it.title} onChange={(e) => set(i, 'title', e.target.value)} style={{ minWidth: 220 }} />
        <Input label="Presenter" value={it.presenter} onChange={(e) => set(i, 'presenter', e.target.value)} />
        <Input label="Minutes" type="number" min="1" value={it.duration_min} onChange={(e) => set(i, 'duration_min', e.target.value)} style={{ width: 90 }} />
        <Button variant="ghost" size="sm" onClick={() => setItems((x) => x.filter((_, j) => j !== i))}>Remove</Button>
      </div>))}
      <div><Button variant="secondary" size="sm" onClick={() => setItems((x) => [...x, { title: '', presenter: '', duration_min: '' }])}>Add item</Button></div></div></Modal>;
}
function MinutesDlg({ m, onClose, run }) {
  const last = m.minutes[0]; const approved = last?.status === 'Approved';
  const [content, setContent] = useState(last ? last.content : ''); const [note, setNote] = useState('');
  return <Modal wide title={approved ? 'Correct approved minutes' : 'Write minutes'} onClose={onClose} footer={<Foot onClose={onClose} loading={run.isPending} cta="Save as draft" go={() => run.mutate({ path: '/minutes', body: { content, correction_note: approved ? note : undefined }, done: 'Minutes saved', after: onClose })} />}>
    <div className="stack">{approved && <><Alert tone="info">Approved minutes are kept. Your changes are saved as a new draft version that you approve separately.</Alert><Input label="Reason for correction" required value={note} onChange={(e) => setNote(e.target.value)} /></>}
      <Textarea label="Minutes" rows={14} value={content} onChange={(e) => setContent(e.target.value)} hint="At least 10 characters." /></div></Modal>;
}
function ResolutionDlg({ onClose, run }) {
  const [t, setT] = useState('');
  return <Modal title="Add resolution" onClose={onClose} footer={<Foot onClose={onClose} loading={run.isPending} go={() => run.mutate({ path: '/resolutions', body: { text: t }, done: 'Resolution added', after: onClose })} />}>
    <Textarea label="Resolution text" rows={4} value={t} onChange={(e) => setT(e.target.value)} /></Modal>;
}
function DecisionDlg({ m, onClose, onDone }) {
  const fail = useApiError(); const [f, setF] = useState({ is_informational: false, create_tasks: false }); const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const mut = useMutation({ mutationFn: () => api.post(`/meetings/${m.id}/decisions`, { title: f.title, description: f.description || null, resolution_id: f.resolution_id || null, responsible_unit_id: f.responsible_unit_id || null,
    accountable_user_id: f.accountable_user_id || null, due_at: f.due ? fromInputDT(`${f.due}T17:00`) : null, is_informational: f.is_informational, create_tasks: f.create_tasks }), onSuccess: onDone, onError: fail });
  return <Modal wide title="Register decision" onClose={onClose} footer={<Foot onClose={onClose} loading={mut.isPending} cta="Register decision" go={() => mut.mutate()} />}>
    <div className="stack">
      <Input label="Decision" required value={f.title || ''} onChange={(e) => set('title', e.target.value)} />
      <Textarea label="Details" rows={3} value={f.description || ''} onChange={(e) => set('description', e.target.value)} />
      <Select label="Linked resolution" value={f.resolution_id || ''} onChange={(e) => set('resolution_id', e.target.value ? Number(e.target.value) : '')} placeholder="None" options={m.resolutions.map((r) => ({ value: r.id, label: `R${r.resolution_no}: ${r.text.slice(0, 60)}` }))} />
      <Checkbox label="Informational only (no action or due date needed)" checked={f.is_informational} onChange={(e) => set('is_informational', e.target.checked)} />
      {!f.is_informational && <>
        <UnitSelect label="Responsible unit" value={f.responsible_unit_id} onChange={(v) => set('responsible_unit_id', v)} />
        <UserSelect label="Accountable owner" value={f.accountable_user_id} onChange={(v) => set('accountable_user_id', v)} />
        <Input label="Due date" type="date" required value={f.due || ''} onChange={(e) => set('due', e.target.value)} />
        <Checkbox label="Create implementation tasks for the responsible owners" checked={f.create_tasks} onChange={(e) => set('create_tasks', e.target.checked)} /></>}
    </div></Modal>;
}
