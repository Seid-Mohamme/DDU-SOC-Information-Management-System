import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, ConfirmButton, DataTable, Input, Modal, PageHeader, Query, Select, StatusBadge, Textarea, useApiError, useMeta, useToast } from '../../components/ui';
import { downloadCSV, fmtDual, parseCSV, errText } from '../../utils';

const TEMPLATE = 'course_code,department_code,exam_date,start_time,end_time,room_code,required_invigilators\n';

export default function ExamDetail() {
  const { id } = useParams(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const { data: meta } = useMeta();
  const key = ['exam', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get(`/exams/${id}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['exams'] }); };
  const courses = useQuery({ queryKey: ['courses-all'], queryFn: () => api.get('/academic/courses', { limit: 200 }), enabled: can('exam.manage') });
  const rooms = useQuery({ queryKey: ['rooms'], queryFn: () => api.get('/academic/rooms'), enabled: can('exam.manage') });
  const people = useQuery({ queryKey: ['instructors'], queryFn: () => api.get('/employees', { instructors: 1 }), enabled: can('invigilation.assign') || can('invigilation.monitor') });
  const [addOpen, setAddOpen] = useState(false); const [importOpen, setImportOpen] = useState(false);
  const [asg, setAsg] = useState(null); // {session} | {replace: assignment, session}
  const publish = useMutation({ mutationFn: () => api.post(`/exams/${id}/publish`), onSuccess: () => { toast('Examination published'); refresh(); }, onError: onErr });
  const delSess = useMutation({ mutationFn: (sid) => api.del(`/exams/sessions/${sid}`), onSuccess: () => { toast('Session removed'); refresh(); }, onError: onErr });
  const mark = useMutation({ mutationFn: ({ aid, status }) => api.post(`/exams/assignments/${aid}/attendance`, { status }), onSuccess: () => { toast('Attendance recorded'); refresh(); }, onError: onErr });
  const cancel = useMutation({ mutationFn: ({ aid, reason }) => api.post(`/exams/assignments/${aid}/cancel`, { reason }), onSuccess: () => { toast('Assignment cancelled'); refresh(); }, onError: onErr });
  const canAssign = can('invigilation.assign') || can('invigilation.monitor');

  return (
    <Query q={q}>{(x) => (<>
      <PageHeader title={x.name} subtitle={`${x.exam_type} · ${x.period_name}`}
        actions={<><StatusBadge status={x.status} />
          {can('exam.manage') && <><Button variant="secondary" onClick={() => setAddOpen(true)}>Add session</Button><Button variant="secondary" onClick={() => setImportOpen(true)}>Import CSV</Button>
            {x.status !== 'Published' && <Button variant="success" loading={publish.isPending} onClick={() => window.confirm('Publish this schedule? Invigilators and department heads will be notified.') && publish.mutate()}>Publish</Button>}</>}</>} />
      {x.status !== 'Published' && <Alert tone="info">This schedule is a draft. Department heads can assign invigilators now, and instructors see their duties once it is published.</Alert>}
      <Card flush title="Sessions and invigilators">
        <DataTable rows={x.sessions} empty="No sessions yet. Add one or import a CSV."
          columns={[
            { key: 'exam_date_str', label: 'Date', render: (s) => fmtDual(s.exam_date_str) },
            { key: 't', label: 'Time', render: (s) => `${String(s.start_time).slice(0, 5)} - ${String(s.end_time).slice(0, 5)}` },
            { key: 'course_code', label: 'Course', render: (s) => <><strong>{s.course_code}</strong><div className="muted small">{s.course_title}</div></> },
            { key: 'department_name', label: 'Department' }, { key: 'room_code', label: 'Room' },
            { key: 'inv', label: `Invigilators`, render: (s) => (
              <div>
                <div className="small muted">{s.assigned_count} of {s.required_invigilators} assigned</div>
                {s.assignments.filter((a) => !['Replaced', 'Cancelled'].includes(a.status)).map((a) => (
                  <div key={a.id} className="row gap wrap small" style={{ marginTop: 4 }}>
                    <span>{a.full_name}</span><StatusBadge status={a.status} />{a.override_reason && <span className="chip chip-amber" title={a.override_reason}>Exception</span>}
                    {canAssign && <>
                      <Button size="sm" variant="ghost" onClick={() => setAsg({ session: s, replace: a })}>Replace</Button>
                      <Button size="sm" variant="ghost" onClick={() => { const reason = window.prompt('Reason for cancelling this duty'); if (reason && reason.length >= 3) cancel.mutate({ aid: a.id, reason }); }}>Cancel</Button>
                      {x.status === 'Published' && <><Button size="sm" variant="ghost" onClick={() => mark.mutate({ aid: a.id, status: 'Attended' })}>Attended</Button><Button size="sm" variant="ghost" onClick={() => mark.mutate({ aid: a.id, status: 'Absent' })}>Absent</Button></>}
                    </>}
                  </div>))}
              </div>) },
            { key: 'act', label: '', render: (s) => <div className="row gap">
              {canAssign && s.assigned_count < s.required_invigilators && <Button size="sm" onClick={() => setAsg({ session: s })}>Assign</Button>}
              {can('exam.manage') && <ConfirmButton size="sm" message="Remove this session?" onConfirm={() => delSess.mutate(s.id)}>Remove</ConfirmButton>}
            </div> },
          ]} />
      </Card>
      {addOpen && <AddSession examId={id} departments={(meta?.departments || []).filter((d) => d.unit_type === 'department')} courses={courses.data?.data || []} rooms={rooms.data || []} onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); refresh(); }} />}
      {importOpen && <ImportSessions examId={id} onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); refresh(); }} />}
      {asg && <AssignModal ctx={asg} people={people.data || []} canOverride={can('invigilation.override')} onClose={() => setAsg(null)} onDone={() => { setAsg(null); refresh(); }} />}
    </>)}</Query>
  );
}

function AddSession({ examId, departments, courses, rooms, onClose, onDone }) {
  const toast = useToast(); const onErr = useApiError();
  const [f, setF] = useState({ course_id: '', department_id: '', exam_date: '', start_time: '09:00', end_time: '12:00', room_id: '', required_invigilators: 2 });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const m = useMutation({ mutationFn: () => api.post(`/exams/${examId}/sessions`, { ...f, course_id: Number(f.course_id), department_id: Number(f.department_id || courses.find((c) => c.id === Number(f.course_id))?.department_id), room_id: f.room_id ? Number(f.room_id) : null, required_invigilators: Number(f.required_invigilators) }), onSuccess: () => { toast('Session added'); onDone(); }, onError: onErr });
  return (
    <Modal title="Add examination session" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!f.course_id || !f.exam_date} onClick={() => m.mutate()}>Add session</Button></>}>
      <div className="form-grid">
        <Select className="full" label="Course" required value={f.course_id} onChange={set('course_id')} placeholder="Select a course" options={courses.map((c) => ({ value: c.id, label: `${c.code} - ${c.title}` }))} />
        <Select label="Department" value={f.department_id} onChange={set('department_id')} placeholder="Course department" options={departments.map((d) => ({ value: d.id, label: d.name }))} />
        <Select label="Room" value={f.room_id} onChange={set('room_id')} placeholder="No room yet" options={rooms.map((r) => ({ value: r.id, label: `${r.room_code}${r.building ? ` (${r.building})` : ''}` }))} />
        <Input label="Date" type="date" required value={f.exam_date} onChange={set('exam_date')} />
        <Input label="Required invigilators" type="number" min="0" max="20" value={f.required_invigilators} onChange={set('required_invigilators')} />
        <Input label="Start time" type="time" value={f.start_time} onChange={set('start_time')} />
        <Input label="End time" type="time" value={f.end_time} onChange={set('end_time')} />
      </div>
    </Modal>
  );
}

function ImportSessions({ examId, onClose, onDone }) {
  const toast = useToast();
  const [rows, setRows] = useState(null); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  const run = async (dry) => {
    setErr('');
    try { const r = await api.post(`/exams/${examId}/sessions/import`, { dry_run: dry, rows }); setRes(r); if (!dry) { toast(`${r.imported} sessions imported`); onDone(); } }
    catch (e) { if (e.details?.errors) setRes({ valid: false, errors: e.details.errors }); else setErr(errText(e)); }
  };
  return (
    <Modal wide title="Import examination sessions from CSV" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Close</Button>
      <Button variant="secondary" disabled={!rows} onClick={() => run(true)}>Check file</Button><Button disabled={!rows} onClick={() => run(false)}>Import</Button></>}>
      <p className="muted">Columns: course_code, department_code (optional), exam_date (YYYY-MM-DD), start_time, end_time (HH:MM), room_code, required_invigilators. Nothing is saved unless every row is valid.</p>
      <div className="row gap" style={{ marginBottom: '1rem' }}><Button size="sm" variant="secondary" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' })); a.download = 'exam-sessions-template.csv'; a.click(); }}>Download template</Button></div>
      <input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; setRes(null); if (f) setRows(parseCSV(await f.text())); }} />
      {rows && <p className="small muted">{rows.length} rows read.</p>}
      {err && <Alert tone="error">{err}</Alert>}
      {res?.valid && <Alert tone="success">All {res.rows_checked} rows are valid.</Alert>}
      {res && !res.valid && <Alert tone="error" title="Fix these rows and upload again">{(res.errors || []).slice(0, 20).map((e, i) => <div key={i}>Row {e.row}: {e.message}</div>)}</Alert>}
    </Modal>
  );
}

function AssignModal({ ctx, people, canOverride, onClose, onDone }) {
  const toast = useToast();
  const { session: s, replace } = ctx;
  const [emp, setEmp] = useState(''); const [reason, setReason] = useState(''); const [why, setWhy] = useState(''); const [clash, setClash] = useState(''); const [err, setErr] = useState('');
  const m = useMutation({
    mutationFn: () => {
      const body = { employee_id: Number(emp), ...(reason ? { override_reason: reason } : {}) };
      return replace ? api.post(`/exams/assignments/${replace.id}/replace`, { ...body, reason: why }) : api.post(`/exams/sessions/${s.id}/assignments`, body);
    },
    onSuccess: () => { toast(replace ? 'Invigilator replaced' : 'Invigilator assigned'); onDone(); },
    onError: (e) => { if (e.status === 409 && /overlapping/.test(e.message)) setClash(e.message); setErr(errText(e)); },
  });
  const list = people.filter((p) => p.employment_status === 'Active');
  return (
    <Modal title={replace ? `Replace ${replace.full_name}` : `Assign invigilator for ${s.course_code}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!emp || (replace && why.length < 3)} onClick={() => { setErr(''); m.mutate(); }}>{replace ? 'Replace' : 'Assign'}</Button></>}>
      <div className="form-grid">
        <Select className="full" label="Instructor" required value={emp} onChange={(e) => setEmp(e.target.value)} placeholder="Select an instructor" options={list.map((p) => ({ value: p.id, label: `${p.full_name}${p.department_name ? ` (${p.department_name})` : ''}` }))} />
        {replace && <Input className="full" label="Reason for replacing" required value={why} onChange={(e) => setWhy(e.target.value)} />}
        {clash && (canOverride
          ? <Textarea className="full" label="Exception reason" required rows={3} hint="This instructor already has an overlapping duty. Record why the overlap is acceptable (at least 5 characters)." value={reason} onChange={(e) => setReason(e.target.value)} />
          : null)}
      </div>
      {err && <Alert tone={clash && !canOverride ? 'warning' : 'error'} title={clash && !canOverride ? 'Overlapping duty' : undefined}>{err}{clash && !canOverride && ' Choose another instructor; only the Dean-level office can approve an exception.'}</Alert>}
    </Modal>
  );
}
