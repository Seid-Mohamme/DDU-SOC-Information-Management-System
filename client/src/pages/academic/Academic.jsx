import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { fmtDate } from '../../utils';
import { Alert, Button, Card, Checkbox, ConfirmButton, DataTable, Input, Modal, PageHeader, Pagination, Query, Select, StatusBadge, Tabs, UnitSelect, useApiError, useMeta, useToast } from '../../components/ui';

const useSave = (invalidate, onDone) => {
  const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  return { qc, toast, onErr, done: (msg) => { invalidate.forEach((k) => qc.invalidateQueries({ queryKey: [k] })); qc.invalidateQueries({ queryKey: ['meta'] }); toast(msg); onDone?.(); } };
};

function Calendar({ manage }) {
  const [yearOpen, setYearOpen] = useState(false); const [periodOpen, setPeriodOpen] = useState(false);
  const years = useQuery({ queryKey: ['aca-years'], queryFn: () => api.get('/academic/years') });
  const periods = useQuery({ queryKey: ['aca-periods'], queryFn: () => api.get('/academic/periods') });
  const [y, setY] = useState({ label: '', start_date: '', end_date: '' });
  const [p, setP] = useState({ academic_year_id: '', name: '', start_date: '', end_date: '' });
  const s = useSave(['aca-years', 'aca-periods'], () => { setYearOpen(false); setPeriodOpen(false); });
  const addYear = useMutation({ mutationFn: () => api.post('/academic/years', y), onSuccess: () => s.done('Academic year added'), onError: s.onErr });
  const addPeriod = useMutation({ mutationFn: () => api.post('/academic/periods', { ...p, academic_year_id: Number(p.academic_year_id) }), onSuccess: () => s.done('Period added'), onError: s.onErr });
  const activate = useMutation({ mutationFn: (id) => api.post(`/academic/periods/${id}/activate`, {}), onSuccess: (r) => s.done(`Period activated. ${r.tasks_created} course-offering task(s) sent to departments.`), onError: s.onErr });
  return (
    <div className="grid g2">
      <Card title="Academic years" actions={manage && <Button size="sm" onClick={() => setYearOpen(true)}>Add year</Button>}>
        <Query q={years}>{(d) => <DataTable rows={d} columns={[{ key: 'label', label: 'Year' }, { key: 'start_date', label: 'Starts', render: (r) => fmtDate(r.start_date) }, { key: 'end_date', label: 'Ends', render: (r) => fmtDate(r.end_date) }, { key: 'is_active', label: 'Status', render: (r) => r.is_active && <StatusBadge status="Active" /> }]} />}</Query>
      </Card>
      <Card title="Periods" actions={manage && <Button size="sm" onClick={() => setPeriodOpen(true)}>Add period</Button>}>
        <Query q={periods}>{(d) => <DataTable rows={d} columns={[{ key: 'name', label: 'Period', render: (r) => `${r.name} (${r.year_label})` }, { key: 'start_date', label: 'Starts', render: (r) => fmtDate(r.start_date) }, { key: 'end_date', label: 'Ends', render: (r) => fmtDate(r.end_date) },
          { key: 'a', label: '', render: (r) => (r.is_active ? <StatusBadge status="Active" /> : manage && <ConfirmButton variant="secondary" size="sm" message="Make this the active period? Each department will receive a course-offering preparation task." onConfirm={() => activate.mutate(r.id)}>Activate</ConfirmButton>) }]} />}</Query>
      </Card>
      <Modal title="Add academic year" open={yearOpen} onClose={() => setYearOpen(false)} footer={<><Button variant="secondary" onClick={() => setYearOpen(false)}>Cancel</Button><Button loading={addYear.isPending} onClick={() => addYear.mutate()}>Save year</Button></>}>
        <div className="form-grid"><Input label="Label" placeholder="2018 E.C." required value={y.label} onChange={(e) => setY({ ...y, label: e.target.value })} className="full" /><Input type="date" label="Start date" value={y.start_date} onChange={(e) => setY({ ...y, start_date: e.target.value })} /><Input type="date" label="End date" value={y.end_date} onChange={(e) => setY({ ...y, end_date: e.target.value })} /></div>
      </Modal>
      <Modal title="Add period" open={periodOpen} onClose={() => setPeriodOpen(false)} footer={<><Button variant="secondary" onClick={() => setPeriodOpen(false)}>Cancel</Button><Button loading={addPeriod.isPending} onClick={() => addPeriod.mutate()}>Save period</Button></>}>
        <div className="form-grid"><Select label="Academic year" required className="full" placeholder="Select a year" value={p.academic_year_id} onChange={(e) => setP({ ...p, academic_year_id: e.target.value })} options={(years.data || []).map((x) => ({ value: x.id, label: x.label }))} />
          <Input label="Name" placeholder="Semester I" required className="full" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /><Input type="date" label="Start date" value={p.start_date} onChange={(e) => setP({ ...p, start_date: e.target.value })} /><Input type="date" label="End date" value={p.end_date} onChange={(e) => setP({ ...p, end_date: e.target.value })} /></div>
      </Modal>
    </div>
  );
}

function Programs({ manage }) {
  const [open, setOpen] = useState(false); const [f, setF] = useState({ department_id: '', name: '', level: 'Undergraduate' });
  const q = useQuery({ queryKey: ['aca-programs'], queryFn: () => api.get('/academic/programs') });
  const s = useSave(['aca-programs', 'aca-curricula'], () => setOpen(false));
  const add = useMutation({ mutationFn: () => api.post('/academic/programs', { ...f, department_id: Number(f.department_id) }), onSuccess: () => s.done('Program added'), onError: s.onErr });
  return (
    <Card title="Academic programs" actions={manage && <Button size="sm" onClick={() => setOpen(true)}>Add program</Button>}>
      <Query q={q}>{(d) => <DataTable rows={d} columns={[{ key: 'name', label: 'Program' }, { key: 'department_name', label: 'Department' }, { key: 'level', label: 'Level' }]} />}</Query>
      <Modal title="Add program" open={open} onClose={() => setOpen(false)} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={add.isPending} onClick={() => add.mutate()}>Save program</Button></>}>
        <div className="form-grid"><UnitSelect label="Department" type="department" value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} className="full" /><Input label="Program name" required className="full" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Select label="Level" options={['Undergraduate', 'Postgraduate']} value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })} /></div>
      </Modal>
    </Card>
  );
}

const blankCourse = { department_id: '', code: '', title: '', credit_value: 3, lecture_hours: 3, lab_hours: 0, is_active: true };
function Courses() {
  const { can } = useAuth(); const { data: meta } = useMeta();
  const [page, setPage] = useState(1); const [dept, setDept] = useState(''); const [qs, setQs] = useState('');
  const [edit, setEdit] = useState(null); const [f, setF] = useState(blankCourse); const [pre, setPre] = useState([]);
  const q = useQuery({ queryKey: ['aca-courses', page, dept, qs], queryFn: () => api.get('/academic/courses', { page, department_id: dept, q: qs }) });
  const all = useQuery({ queryKey: ['aca-courses-all'], queryFn: () => api.get('/academic/courses', { limit: 200 }) });
  const s = useSave(['aca-courses', 'aca-courses-all', 'aca-curricula'], () => setEdit(null));
  const save = useMutation({
    mutationFn: () => { const b = { ...f, department_id: Number(f.department_id), prerequisites: pre }; return f.id ? api.patch(`/academic/courses/${f.id}`, b) : api.post('/academic/courses', b); },
    onSuccess: () => s.done('Course saved'), onError: s.onErr,
  });
  const open = (c) => { setEdit(true); setF(c ? { ...c } : blankCourse); setPre(c ? (c.prerequisites || []).map((x) => x.id) : []); };
  const canEditAny = can('academic.manage') || can('offering.manage');
  return (
    <Card title="Course catalogue" actions={canEditAny && <Button size="sm" onClick={() => open()}>Add course</Button>}>
      <div className="filters"><Input label="Search" placeholder="Code or title" value={qs} onChange={(e) => { setQs(e.target.value); setPage(1); }} /><Select label="Department" placeholder="All departments" value={dept} onChange={(e) => { setDept(e.target.value); setPage(1); }} options={(meta?.departments || []).filter((d) => d.unit_type === 'department').map((d) => ({ value: d.id, label: d.name }))} /></div>
      <Query q={q}>{(d) => <>
        <DataTable rows={d.data} onRowClick={canEditAny ? open : undefined} columns={[{ key: 'code', label: 'Code' }, { key: 'title', label: 'Title' }, { key: 'department_name', label: 'Department' }, { key: 'credit_value', label: 'Credit' }, { key: 'lecture_hours', label: 'Lecture h' }, { key: 'lab_hours', label: 'Lab h' },
          { key: 'pre', label: 'Prerequisites', render: (r) => r.prerequisites.map((p) => p.code).join(', ') || '-' }, { key: 'is_active', label: 'Status', render: (r) => <StatusBadge status={r.is_active ? 'Active' : 'Retired'} /> }]} />
        <Pagination meta={d.meta} onPage={setPage} /></>}</Query>
      <Modal title={f.id ? 'Edit course' : 'Add course'} open={!!edit} wide onClose={() => setEdit(null)} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save course</Button></>}>
        <div className="form-grid">
          {!f.id ? <UnitSelect label="Department" type="department" value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} /> : <Input label="Department" value={f.department_name || ''} disabled />}
          <Input label="Course code" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /><Input label="Title" required className="full" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <Input type="number" step="0.5" label="Credit value" value={f.credit_value} onChange={(e) => setF({ ...f, credit_value: e.target.value })} /><Input type="number" label="Lecture hours per week" value={f.lecture_hours} onChange={(e) => setF({ ...f, lecture_hours: e.target.value })} /><Input type="number" label="Lab hours per week" value={f.lab_hours} onChange={(e) => setF({ ...f, lab_hours: e.target.value })} />
          <label className="field full"><span className="field-l">Prerequisites</span><select multiple size={6} value={pre.map(String)} onChange={(e) => setPre([...e.target.selectedOptions].map((o) => Number(o.value)))}>{(all.data?.data || []).filter((c) => c.id !== f.id).map((c) => <option key={c.id} value={c.id}>{c.code} - {c.title}</option>)}</select><span className="muted small">Hold Ctrl or Cmd to select several.</span></label>
          <Checkbox label="Course is active" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />
        </div>
      </Modal>
    </Card>
  );
}

function Curricula() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['aca-curricula'], queryFn: () => api.get('/academic/curricula') });
  const programs = useQuery({ queryKey: ['aca-programs'], queryFn: () => api.get('/academic/programs') });
  const courses = useQuery({ queryKey: ['aca-courses-all'], queryFn: () => api.get('/academic/courses', { limit: 200 }) });
  const [open, setOpen] = useState(false); const [f, setF] = useState({ program_id: '', version: '', effective_from: '' });
  const [addTo, setAddTo] = useState(null); const [c, setC] = useState({ course_id: '', semester_no: '', is_required: true });
  const s = useSave(['aca-curricula'], () => { setOpen(false); setAddTo(null); });
  const create = useMutation({ mutationFn: () => api.post('/academic/curricula', { program_id: Number(f.program_id), version: f.version, effective_from: f.effective_from || undefined }), onSuccess: () => s.done('Curriculum created'), onError: s.onErr });
  const addCourse = useMutation({ mutationFn: () => api.post(`/academic/curricula/${addTo.id}/courses`, { course_id: Number(c.course_id), semester_no: c.semester_no ? Number(c.semester_no) : undefined, is_required: c.is_required }), onSuccess: () => s.done('Course added to curriculum'), onError: s.onErr });
  const remove = useMutation({ mutationFn: ({ cid, ccid }) => api.del(`/academic/curricula/${cid}/courses/${ccid}`), onSuccess: () => s.done('Course removed'), onError: s.onErr });
  const canEdit = can('academic.manage') || can('offering.manage');
  return (
    <Card title="Curricula" actions={canEdit && <Button size="sm" onClick={() => setOpen(true)}>Add curriculum</Button>}>
      <Query q={q}>{(d) => !d.length ? <DataTable rows={[]} empty="No curricula yet" /> : d.map((cu) => (
        <div key={cu.id} className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-head"><div><h3>{cu.program_name} - version {cu.version}</h3><span className="muted small">{cu.department_name}{cu.effective_from ? ` · effective ${fmtDate(cu.effective_from)}` : ''}</span></div><div className="row gap"><StatusBadge status={cu.status} />{canEdit && <Button size="sm" variant="secondary" onClick={() => setAddTo(cu)}>Add course</Button>}</div></div>
          <DataTable rows={cu.courses} empty="No courses in this curriculum yet" columns={[{ key: 'semester_no', label: 'Semester' }, { key: 'code', label: 'Code' }, { key: 'title', label: 'Title' }, { key: 'is_required', label: 'Type', render: (r) => (r.is_required ? 'Required' : 'Elective') },
            { key: 'x', label: '', render: (r) => canEdit && <ConfirmButton size="sm" variant="ghost" message={`Remove ${r.code} from this curriculum?`} onConfirm={() => remove.mutate({ cid: cu.id, ccid: r.id })}>Remove</ConfirmButton> }]} />
        </div>))}</Query>
      <Modal title="Add curriculum" open={open} onClose={() => setOpen(false)} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Create curriculum</Button></>}>
        <div className="form-grid"><Select label="Program" required className="full" placeholder="Select a program" value={f.program_id} onChange={(e) => setF({ ...f, program_id: e.target.value })} options={(programs.data || []).map((p) => ({ value: p.id, label: `${p.name} (${p.department_name})` }))} />
          <Input label="Version" required placeholder="2024" value={f.version} onChange={(e) => setF({ ...f, version: e.target.value })} /><Input type="date" label="Effective from" value={f.effective_from} onChange={(e) => setF({ ...f, effective_from: e.target.value })} /></div>
      </Modal>
      <Modal title={`Add course to ${addTo?.program_name || ''}`} open={!!addTo} onClose={() => setAddTo(null)} footer={<><Button variant="secondary" onClick={() => setAddTo(null)}>Cancel</Button><Button loading={addCourse.isPending} onClick={() => addCourse.mutate()}>Add course</Button></>}>
        <div className="form-grid"><Select label="Course" required className="full" placeholder="Select a course" value={c.course_id} onChange={(e) => setC({ ...c, course_id: e.target.value })} options={(courses.data?.data || []).map((x) => ({ value: x.id, label: `${x.code} - ${x.title}` }))} />
          <Input type="number" min="1" max="12" label="Semester number" value={c.semester_no} onChange={(e) => setC({ ...c, semester_no: e.target.value })} /><Checkbox label="Required course" checked={c.is_required} onChange={(e) => setC({ ...c, is_required: e.target.checked })} /></div>
      </Modal>
    </Card>
  );
}

const blankRoom = { building: '', room_code: '', capacity: 40, room_type: 'Classroom', equipment: '', is_active: true };
function Rooms({ manage }) {
  const q = useQuery({ queryKey: ['aca-rooms'], queryFn: () => api.get('/academic/rooms') });
  const [f, setF] = useState(null);
  const s = useSave(['aca-rooms'], () => setF(null));
  const save = useMutation({ mutationFn: () => { const b = { building: f.building || null, room_code: f.room_code, capacity: Number(f.capacity), room_type: f.room_type, equipment: f.equipment || null, is_active: f.is_active }; return f.id ? api.patch(`/academic/rooms/${f.id}`, b) : api.post('/academic/rooms', b); }, onSuccess: () => s.done('Room saved'), onError: s.onErr });
  return (
    <Card title="Classrooms and laboratories" actions={manage && <Button size="sm" onClick={() => setF(blankRoom)}>Add room</Button>}>
      <Query q={q}>{(d) => <DataTable rows={d} onRowClick={manage ? (r) => setF({ ...r, building: r.building || '', equipment: r.equipment || '' }) : undefined} columns={[{ key: 'room_code', label: 'Room' }, { key: 'building', label: 'Building' }, { key: 'room_type', label: 'Type' }, { key: 'capacity', label: 'Capacity' }, { key: 'equipment', label: 'Equipment' }, { key: 'is_active', label: 'Status', render: (r) => <StatusBadge status={r.is_active ? 'Active' : 'Retired'} /> }]} />}</Query>
      <Modal title={f?.id ? 'Edit room' : 'Add room'} open={!!f} onClose={() => setF(null)} footer={<><Button variant="secondary" onClick={() => setF(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save room</Button></>}>
        {f && <div className="form-grid"><Input label="Room code" required value={f.room_code} onChange={(e) => setF({ ...f, room_code: e.target.value })} /><Input label="Building" value={f.building} onChange={(e) => setF({ ...f, building: e.target.value })} />
          <Select label="Type" options={['Classroom', 'Laboratory', 'Hall']} value={f.room_type} onChange={(e) => setF({ ...f, room_type: e.target.value })} /><Input type="number" label="Capacity" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} />
          <Input label="Equipment" className="full" value={f.equipment} onChange={(e) => setF({ ...f, equipment: e.target.value })} /><Checkbox label="Room is in use" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /></div>}
      </Modal>
    </Card>
  );
}

export default function Academic() {
  const { can } = useAuth(); const manage = can('academic.manage');
  const [tab, setTab] = useState('calendar');
  return (
    <>
      <PageHeader title="Academic setup" subtitle="Calendar, programs, courses, curricula and rooms that the rest of the system relies on." />
      {!manage && <Alert tone="info">You can view this information. Calendar, program and room changes need the academic manager role; department heads can edit their own courses and curricula.</Alert>}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'calendar', label: 'Calendar' }, { key: 'programs', label: 'Programs' }, { key: 'courses', label: 'Courses' }, { key: 'curricula', label: 'Curricula' }, { key: 'rooms', label: 'Rooms' }]} />
      {tab === 'calendar' && <Calendar manage={manage} />}
      {tab === 'programs' && <Programs manage={manage} />}
      {tab === 'courses' && <Courses />}
      {tab === 'curricula' && <Curricula />}
      {tab === 'rooms' && <Rooms manage={manage} />}
    </>
  );
}
