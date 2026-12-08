import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, ConfirmButton, Modal, PageHeader, Query, Select, StatusBadge, Textarea, Timeline, useApiError, useToast } from '../../components/ui';
import { DAYS, fmtDateTime } from '../../utils';

const hourOf = (t) => Number(String(t).slice(0, 2));

function Grid({ sessions, conflictIds, onClick }) {
  if (!sessions.length) return <p className="muted">No sessions yet.</p>;
  const hrs = []; const lo = Math.min(...sessions.map((s) => hourOf(s.st))); const hi = Math.max(...sessions.map((s) => hourOf(s.et) + (String(s.et).slice(3, 5) !== '00' ? 1 : 0)));
  for (let h = lo; h < Math.max(hi, lo + 1); h++) hrs.push(h);
  return (
    <div className="sched-grid">
      <div className="hd" />{[1, 2, 3, 4, 5, 6].map((d) => <div key={d} className="hd">{DAYS[d]}</div>)}
      {hrs.map((h) => (<>{[<div key={`h${h}`} className="hd">{String(h).padStart(2, '0')}:00</div>,
        ...[1, 2, 3, 4, 5, 6].map((d) => <div key={`${h}-${d}`}>{sessions.filter((s) => s.day_of_week === d && hourOf(s.st) === h).map((s) => (
          <div key={s.id} className={`sess${conflictIds.has(s.id) ? ' conflict' : ''}`} onClick={onClick ? () => onClick(s) : undefined} style={onClick ? { cursor: 'pointer' } : undefined}>
            <strong>{s.course_code}</strong> {s.section_code}<br />{s.st}–{s.et} · {s.room_code || 'No room'}<br /><span className="muted">{s.instructor_name || 'No instructor'}</span></div>))}</div>)]}</>))}
    </div>
  );
}

function SessionForm({ t, session, onClose, onSaved }) {
  const onErr = useApiError();
  const avail = useQuery({ queryKey: ['avail', t.academic_period_id, t.program_type_id], queryFn: () => api.get('/timetables/available-sections', { period_id: t.academic_period_id, program_type_id: t.program_type_id }) });
  const rooms = useQuery({ queryKey: ['rooms'], queryFn: () => api.get('/academic/rooms') });
  const [f, setF] = useState(session ? { section_id: session.section_id, day_of_week: session.day_of_week, start_time: session.st, end_time: session.et, room_id: session.room_id || '', employee_id: session.employee_id || '', session_type: session.session_type, student_group: session.student_group || '' }
    : { section_id: '', day_of_week: 1, start_time: '08:00', end_time: '09:00', room_id: '', employee_id: '', session_type: 'lecture', student_group: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const sec = (avail.data || []).find((s) => String(s.section_id) === String(f.section_id));
  const save = useMutation({
    mutationFn: () => { const body = { ...f, section_id: Number(f.section_id), day_of_week: Number(f.day_of_week), room_id: f.room_id ? Number(f.room_id) : null, employee_id: f.employee_id ? Number(f.employee_id) : null, student_group: f.student_group || null };
      return session ? api.patch(`/timetables/${t.id}/sessions/${session.id}`, body) : api.post(`/timetables/${t.id}/sessions`, body); },
    onSuccess: onSaved, onError: onErr });
  return (
    <Modal title={session ? 'Edit session' : 'Add session'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.section_id} onClick={() => save.mutate()}>Save session</Button></>}>
      <div className="form-grid">
        <Select label="Course section" value={f.section_id} onChange={set('section_id')} placeholder="Select a section" options={(avail.data || []).map((s) => ({ value: s.section_id, label: `${s.course_code} ${s.course_title} – ${s.section_code} (${s.department_name})` }))} />
        <Select label="Day" value={f.day_of_week} onChange={set('day_of_week')} options={[1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: d, label: DAYS[d] }))} />
        <label className="field"><span className="field-l">Start</span><input type="time" value={f.start_time} onChange={set('start_time')} /></label>
        <label className="field"><span className="field-l">End</span><input type="time" value={f.end_time} onChange={set('end_time')} /></label>
        <Select label="Type" value={f.session_type} onChange={set('session_type')} options={['lecture', 'lab']} />
        <Select label="Room" value={f.room_id} onChange={set('room_id')} placeholder="No room yet" options={(rooms.data || []).filter((r) => r.is_active !== false).map((r) => ({ value: r.id, label: `${r.room_code} (${r.capacity} seats)` }))} />
        <Select label="Instructor" value={f.employee_id} onChange={set('employee_id')} placeholder="Not assigned" hint="Only instructors allocated to the section are accepted." options={(sec?.instructors || []).map((i) => ({ value: i.employee_id, label: i.full_name }))} />
        <label className="field"><span className="field-l">Student group</span><input value={f.student_group} onChange={set('student_group')} /></label>
      </div>
    </Modal>
  );
}

export default function TimetableDetail() {
  const { id } = useParams(); const nav = useNavigate(); const qc = useQueryClient(); const { can } = useAuth(); const toast = useToast(); const onErr = useApiError();
  const q = useQuery({ queryKey: ['timetable', id], queryFn: () => api.get(`/timetables/${id}`) });
  const [form, setForm] = useState(null); const [dlg, setDlg] = useState(null); const [note, setNote] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: ['timetable', id] }); qc.invalidateQueries({ queryKey: ['timetables'] }); };
  const act = useMutation({ mutationFn: ({ path, body, msg }) => api.post(`/timetables/${id}/${path}`, body).then((r) => ({ r, msg })), onSuccess: ({ r, msg }) => { toast(msg); setDlg(null); setNote(''); if (r?.id && String(r.id) !== String(id)) nav(`/schedule/${r.id}`); else refresh(); }, onError: onErr });
  const del = useMutation({ mutationFn: (sid) => api.del(`/timetables/${id}/sessions/${sid}`), onSuccess: () => { toast('Session removed'); refresh(); }, onError: onErr });
  return (
    <Query q={q}>{(t) => {
      const manage = can('schedule.manage'); const approve = can('schedule.approve'); const draft = t.status === 'Draft';
      const errors = (t.conflicts || []).filter((c) => c.severity === 'error'); const warns = (t.conflicts || []).filter((c) => c.severity !== 'error');
      const ids = new Set(errors.flatMap((c) => [c.a?.id, c.b?.id])); const editable = manage && draft;
      return (<>
        <PageHeader back={<Link to="/schedule" className="small">← All timetables</Link>} title={t.name} subtitle={`${t.period_name} · ${t.program_type_name} · version ${t.version}`}
          actions={<><StatusBadge status={t.status} />
            {manage && draft && <Button onClick={() => act.mutate({ path: 'submit', msg: 'Submitted for review' })} loading={act.isPending}>Submit for review</Button>}
            {approve && t.status === 'Under Review' && <><Button variant="success" onClick={() => act.mutate({ path: 'approve', body: { decision: 'approve' }, msg: 'Timetable approved' })}>Approve</Button><Button variant="secondary" onClick={() => setDlg('return')}>Return with comments</Button></>}
            {approve && t.status === 'Approved' && <Button onClick={() => (errors.length ? setDlg('publish') : act.mutate({ path: 'publish', body: {}, msg: 'Timetable published' }))}>Publish</Button>}
            {manage && ['Approved', 'Published'].includes(t.status) && <ConfirmButton variant="secondary" message="Create a new draft revision of this timetable?" onConfirm={() => act.mutate({ path: 'revise', msg: 'Revision created' })}>Revise</ConfirmButton>}
            <Button variant="ghost" onClick={() => window.print()}>Print</Button></>} />
        {t.exception_note && <Alert tone="warning" title="Published with an authorised exception">{t.exception_note}</Alert>}
        {errors.length > 0 && <Alert tone="error" title={`${errors.length} conflict${errors.length === 1 ? '' : 's'} to resolve`}><ul className="plain">{errors.map((c, i) => <li key={i}>{c.message || `${c.kind}: ${c.a?.course_code} and ${c.b?.course_code}`}</li>)}</ul></Alert>}
        {warns.length > 0 && <Alert tone="warning" title="Warnings"><ul className="plain">{warns.map((c, i) => <li key={i}>{c.message}</li>)}</ul></Alert>}
        <div className="stack">
          <Card title="Weekly grid" actions={editable && <Button onClick={() => setForm({})}>Add session</Button>}><Grid sessions={t.sessions} conflictIds={ids} onClick={editable ? (s) => setForm(s) : undefined} /></Card>
          <Card title={`Sessions (${t.sessions.length})`} flush><div className="table-wrap"><table className="table"><thead><tr><th>Day</th><th>Time</th><th>Course</th><th>Section</th><th>Room</th><th>Instructor</th><th>Type</th>{editable && <th />}</tr></thead><tbody>
            {t.sessions.map((s) => <tr key={s.id}><td>{DAYS[s.day_of_week]}</td><td>{s.st}–{s.et}</td><td>{s.course_code} {s.course_title}</td><td>{s.section_code}</td><td>{s.room_code || '-'}</td><td>{s.instructor_name || '-'}</td><td>{s.session_type}</td>
              {editable && <td className="row gap"><Button size="sm" variant="ghost" onClick={() => setForm(s)}>Edit</Button><ConfirmButton size="sm" variant="ghost" message="Remove this session?" onConfirm={() => del.mutate(s.id)}>Remove</ConfirmButton></td>}</tr>)}
          </tbody></table></div></Card>
          <Card title="History"><Timeline items={(t.history || []).map((h) => ({ id: h.id, title: `${h.from_status ? `${h.from_status} → ` : ''}${h.to_status}`, meta: `${h.actor_name || 'System'} · ${fmtDateTime(h.created_at)}`, body: h.note }))} /></Card>
        </div>
        {form && <SessionForm t={t} session={form.id ? form : null} onClose={() => setForm(null)} onSaved={(r) => { setForm(null); refresh(); if (r?.conflicts?.length) toast('Saved, but this session has conflicts', 'error'); else toast('Session saved'); }} />}
        {dlg === 'return' && <Modal title="Return to draft" onClose={() => setDlg(null)} footer={<><Button variant="ghost" onClick={() => setDlg(null)}>Cancel</Button><Button disabled={!note.trim()} onClick={() => act.mutate({ path: 'approve', body: { decision: 'return', comments: note }, msg: 'Timetable returned' })}>Return timetable</Button></>}><Textarea label="Comments for the scheduler" value={note} onChange={(e) => setNote(e.target.value)} required /></Modal>}
        {dlg === 'publish' && <Modal title="Publish with conflicts" onClose={() => setDlg(null)} footer={<><Button variant="ghost" onClick={() => setDlg(null)}>Cancel</Button><Button disabled={note.trim().length < 5} onClick={() => act.mutate({ path: 'publish', body: { exception_note: note }, msg: 'Timetable published with exception' })}>Publish anyway</Button></>}>
          <Alert tone="warning">{errors.length} unresolved conflict(s). Publishing needs a recorded reason, which is kept in the audit trail.</Alert><Textarea label="Reason for the exception" value={note} onChange={(e) => setNote(e.target.value)} required /></Modal>}
      </>);
    }}</Query>
  );
}
