import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, Input, PageHeader, Select, Textarea, UnitSelect, UserSelect, useApiError, useToast } from '../../components/ui';
import { fromInputDT, inDays, toInputDT } from '../../utils';

export default function TaskForm() {
  const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const [f, setF] = useState({ title: '', description: '', expected_output: '', priority: 'Normal', start_date: '', due: toInputDT(inDays(7)) });
  const [as, setAs] = useState([{ kind: 'user', user_id: '', unit_id: '' }]); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setA = (i, p) => setAs((x) => x.map((a, j) => (j === i ? { ...a, ...p } : a)));
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    const assignees = as.map((a) => (a.kind === 'user' ? { user_id: a.user_id || undefined } : { unit_id: a.unit_id || undefined })).filter((a) => a.user_id || a.unit_id);
    if (!assignees.length) return setErr('Choose at least one person or unit to assign.');
    setBusy(true);
    try {
      const t = await api.post('/tasks', { title: f.title, description: f.description || null, expected_output: f.expected_output || null, priority: f.priority, start_date: f.start_date || null, due_at: fromInputDT(f.due) || null, assignees });
      qc.invalidateQueries({ queryKey: ['tasks'] }); toast(`Task ${t.task_ref} created`); nav(`/tasks/${t.id}`);
    } catch (x) { fail(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      <PageHeader title="New task" subtitle="Assignees are notified as soon as you save." />
      {err && <Alert tone="error">{err}</Alert>}
      <Card title="Task">
        <div className="form-grid">
          <Input className="full" label="Title" required minLength={3} value={f.title} onChange={(e) => set('title', e.target.value)} />
          <Textarea className="full" label="Description" rows={4} value={f.description} onChange={(e) => set('description', e.target.value)} />
          <Textarea className="full" label="Expected output" rows={2} hint="What should be delivered when the task is done?" value={f.expected_output} onChange={(e) => set('expected_output', e.target.value)} />
          <Select label="Priority" value={f.priority} onChange={(e) => set('priority', e.target.value)} options={['Urgent', 'High', 'Normal', 'Low']} />
          <Input type="date" label="Start date" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} />
          <Input type="datetime-local" label="Deadline" value={f.due} onChange={(e) => set('due', e.target.value)} />
        </div>
      </Card>
      <Card title="Assign to" actions={<Button size="sm" variant="secondary" onClick={() => setAs((x) => [...x, { kind: 'user', user_id: '', unit_id: '' }])}>Add assignee</Button>}>
        <div className="stack">{as.map((a, i) => (
          <div key={i} className="form-grid">
            <Select label="Assign to" value={a.kind} onChange={(e) => setA(i, { kind: e.target.value })} options={[{ value: 'user', label: 'A person' }, { value: 'unit', label: 'A department or office' }]} />
            {a.kind === 'user' ? <UserSelect label="Person" value={a.user_id} onChange={(v) => setA(i, { user_id: v })} /> : <UnitSelect label="Unit" value={a.unit_id} onChange={(v) => setA(i, { unit_id: v })} />}
            {as.length > 1 && <div><Button variant="danger" size="sm" onClick={() => setAs((x) => x.filter((_, j) => j !== i))}>Remove</Button></div>}
          </div>))}</div>
      </Card>
      <div className="row gap" style={{ marginTop: '1rem' }}><Button type="submit" variant="primary" loading={busy} onClick={undefined}>Create task</Button><Button variant="ghost" onClick={() => nav('/tasks')}>Cancel</Button></div>
    </form>
  );
}
