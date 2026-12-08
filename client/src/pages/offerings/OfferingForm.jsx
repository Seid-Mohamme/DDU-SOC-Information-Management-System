import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, Input, PageHeader, Select, Textarea, UnitSelect, useApiError, useMeta, useToast } from '../../components/ui';

export const blankSection = (n = 1) => ({ section_code: `S${n}`, student_group: '', capacity: '', instructors: [] });
export const toPayloadSections = (secs) => secs.map((s) => ({ section_code: s.section_code, student_group: s.student_group || null, capacity: s.capacity ? Number(s.capacity) : null,
  instructors: s.instructors.map((i) => ({ employee_id: Number(i.employee_id), role: i.role || 'Lecturer', allocation_share: Number(i.allocation_share) || 1 })) }));

/** Sections with proposed instructors; used by the create form and by the detail page when an offering is editable. */
export function SectionsEditor({ sections, onChange, departmentId }) {
  const emp = useQuery({ queryKey: ['employees-instr', departmentId || 'all'], queryFn: () => api.get('/employees', { instructors: 1 }) });
  const list = (emp.data || []).filter((e) => e.employment_status === 'Active');
  const upd = (i, patch) => onChange(sections.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const updInst = (i, j, patch) => upd(i, { instructors: sections[i].instructors.map((x, k) => (k === j ? { ...x, ...patch } : x)) });
  return (
    <div className="stack">
      {sections.map((s, i) => (
        <div key={i} className="card"><div className="card-body stack">
          <div className="form-grid">
            <Input label="Section" required value={s.section_code} onChange={(e) => upd(i, { section_code: e.target.value })} />
            <Input label="Student group" placeholder="e.g. IT-Y3-A" value={s.student_group || ''} onChange={(e) => upd(i, { student_group: e.target.value })} />
            <Input type="number" min="1" label="Capacity" value={s.capacity || ''} onChange={(e) => upd(i, { capacity: e.target.value })} />
          </div>
          <div>
            <strong className="small">Proposed instructors</strong>
            {s.instructors.map((x, j) => (
              <div key={j} className="row gap wrap" style={{ marginTop: '.5rem', alignItems: 'flex-end' }}>
                <Select label="Instructor" placeholder="Select an instructor" value={x.employee_id} onChange={(e) => updInst(i, j, { employee_id: e.target.value })} options={list.map((e) => ({ value: e.id, label: `${e.full_name}${e.department_name ? ` (${e.department_name})` : ''}` }))} />
                <Select label="Role" options={['Lecturer', 'Lab instructor', 'Tutor']} value={x.role || 'Lecturer'} onChange={(e) => updInst(i, j, { role: e.target.value })} />
                <Input type="number" step="0.05" min="0.05" max="1" label="Share of teaching" value={x.allocation_share ?? 1} onChange={(e) => updInst(i, j, { allocation_share: e.target.value })} />
                <Button variant="ghost" size="sm" onClick={() => upd(i, { instructors: s.instructors.filter((_, k) => k !== j) })}>Remove</Button>
              </div>))}
            <div style={{ marginTop: '.6rem' }}><Button variant="secondary" size="sm" onClick={() => upd(i, { instructors: [...s.instructors, { employee_id: '', role: 'Lecturer', allocation_share: 1 }] })}>Add instructor</Button></div>
          </div>
          {sections.length > 1 && <div><Button variant="danger" size="sm" onClick={() => onChange(sections.filter((_, k) => k !== i))}>Remove section</Button></div>}
        </div></div>))}
      <Button variant="secondary" onClick={() => onChange([...sections, blankSection(sections.length + 1)])}>Add section</Button>
    </div>
  );
}

export default function OfferingForm() {
  const nav = useNavigate(); const { user } = useAuth(); const { data: meta } = useMeta(); const toast = useToast(); const onErr = useApiError(); const qc = useQueryClient();
  const [f, setF] = useState({ department_id: '', academic_period_id: '', program_type_id: '', course_id: '', enrollment_estimate: '', delivery_group: '', notes: '', exception_reason: '' });
  const [sections, setSections] = useState([blankSection()]);
  useEffect(() => {
    if (!meta) return;
    setF((x) => ({ ...x, academic_period_id: x.academic_period_id || meta.active_period?.id || '', program_type_id: x.program_type_id || meta.program_types?.[0]?.id || '',
      department_id: x.department_id || (meta.departments || []).find((d) => d.unit_type === 'department' && (user.unit_ids || []).map(Number).includes(d.id))?.id || '' }));
  }, [meta, user]);
  const courses = useQuery({ queryKey: ['aca-courses-dept', f.department_id], queryFn: () => api.get('/academic/courses', { department_id: f.department_id, limit: 200 }), enabled: !!f.department_id });
  const curr = useQuery({ queryKey: ['aca-curricula'], queryFn: () => api.get('/academic/curricula') });
  const inCurr = new Set((curr.data || []).filter((c) => c.status === 'Approved' && Number(c.department_id) === Number(f.department_id)).flatMap((c) => c.courses.map((x) => x.course_id)));
  const needsException = f.course_id && !inCurr.has(Number(f.course_id));
  const save = useMutation({
    mutationFn: () => api.post('/offerings', { course_id: Number(f.course_id), academic_period_id: Number(f.academic_period_id), program_type_id: Number(f.program_type_id), department_id: Number(f.department_id),
      enrollment_estimate: f.enrollment_estimate === '' ? null : Number(f.enrollment_estimate), delivery_group: f.delivery_group || null, notes: f.notes || null, exception_reason: needsException ? f.exception_reason || undefined : undefined, sections: toPayloadSections(sections) }),
    onSuccess: (o) => { toast('Offering saved as draft'); qc.invalidateQueries({ queryKey: ['offerings'] }); nav(`/offerings/${o.id}`); }, onError: onErr,
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <PageHeader title="New course offering" subtitle="Propose a course for a period. You can save a draft now and submit it to the committee later." />
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="stack">
        <Card title="Offering details"><div className="form-grid">
          <UnitSelect label="Department" type="department" required value={f.department_id} onChange={(v) => setF({ ...f, department_id: v, course_id: '' })} />
          <Select label="Period" required value={f.academic_period_id} onChange={set('academic_period_id')} options={(meta?.periods || []).map((p) => ({ value: p.id, label: `${p.name} (${p.year_label})` }))} />
          <Select label="Program type" required value={f.program_type_id} onChange={set('program_type_id')} options={(meta?.program_types || []).map((p) => ({ value: p.id, label: p.name }))} />
          <Select label="Course" required className="full" placeholder={f.department_id ? 'Select a course' : 'Choose a department first'} value={f.course_id} onChange={set('course_id')} options={(courses.data?.data || []).filter((c) => c.is_active).map((c) => ({ value: c.id, label: `${c.code} - ${c.title}${inCurr.has(c.id) ? '' : ' (not in approved curriculum)'}` }))} />
          <Input type="number" min="0" label="Expected students" value={f.enrollment_estimate} onChange={set('enrollment_estimate')} /><Input label="Delivery group" placeholder="e.g. Regular, Extension" value={f.delivery_group} onChange={set('delivery_group')} />
          <Textarea label="Notes" className="full" rows={2} value={f.notes} onChange={set('notes')} />
        </div>
          {needsException && <div style={{ marginTop: '1rem' }}><Alert tone="warning" title="This course is not in an approved curriculum of the department">Explain why it should be offered. The committee will see this as an exception.</Alert><Textarea label="Exception reason" required rows={2} value={f.exception_reason} onChange={set('exception_reason')} /></div>}
        </Card>
        <Card title="Sections and instructors"><SectionsEditor sections={sections} onChange={setSections} departmentId={f.department_id} /></Card>
        <div className="row gap"><Button type="submit" loading={save.isPending}>Save as draft</Button><Button variant="secondary" onClick={() => nav('/offerings')}>Cancel</Button></div>
      </form>
    </>
  );
}
