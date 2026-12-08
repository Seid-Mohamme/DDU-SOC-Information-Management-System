import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Button, Card, DataTable, Modal, PageHeader, Query, Select, Input, StatusBadge, useApiError, useMeta } from '../../components/ui';
import { fmtDate } from '../../utils';

export default function TimetableList() {
  const nav = useNavigate(); const { can } = useAuth(); const { data: meta } = useMeta(); const onErr = useApiError();
  const [period, setPeriod] = useState(''); const [status, setStatus] = useState(''); const [form, setForm] = useState(null);
  const q = useQuery({ queryKey: ['timetables', period, status], queryFn: () => api.get('/timetables', { period_id: period, status }) });
  const create = useMutation({ mutationFn: (f) => api.post('/timetables', { name: f.name, academic_period_id: Number(f.academic_period_id), program_type_id: Number(f.program_type_id) }), onSuccess: (t) => nav(`/schedule/${t.id}`), onError: onErr });
  return (
    <>
      <PageHeader title="Class schedule" subtitle="Timetables built from approved course offerings." actions={can('schedule.manage') && <Button onClick={() => setForm({ name: '', academic_period_id: meta?.active_period?.id || '', program_type_id: '' })}>New timetable</Button>} />
      <div className="filters">
        <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="">All periods</option>{(meta?.periods || []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.year_label})</option>)}</select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option>{['Draft', 'Under Review', 'Approved', 'Published', 'Superseded'].map((s) => <option key={s}>{s}</option>)}</select>
      </div>
      <Card flush><Query q={q}>{(rows) => <DataTable rows={rows} onRowClick={(t) => nav(`/schedule/${t.id}`)} empty="No timetables yet" columns={[
        { key: 'name', label: 'Timetable', render: (t) => <strong>{t.name}</strong> },
        { key: 'period_name', label: 'Period' }, { key: 'program_type_name', label: 'Program type' },
        { key: 'version', label: 'Version', render: (t) => `v${t.version}` },
        { key: 'session_count', label: 'Sessions' },
        { key: 'status', label: 'Status', render: (t) => <StatusBadge status={t.status} /> },
        { key: 'published_at', label: 'Published', render: (t) => (t.published_at ? fmtDate(t.published_at) : '-') },
      ]} />}</Query></Card>
      {form && <Modal title="New timetable" onClose={() => setForm(null)} footer={<><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button loading={create.isPending} disabled={!form.name || !form.academic_period_id || !form.program_type_id} onClick={() => create.mutate(form)}>Create timetable</Button></>}>
        <div className="stack">
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Semester I regular timetable" required />
          <Select label="Academic period" value={form.academic_period_id} onChange={(e) => setForm({ ...form, academic_period_id: e.target.value })} placeholder="Select a period" options={(meta?.periods || []).map((p) => ({ value: p.id, label: `${p.name} (${p.year_label})` }))} />
          <Select label="Program type" value={form.program_type_id} onChange={(e) => setForm({ ...form, program_type_id: e.target.value })} placeholder="Select a program type" options={(meta?.program_types || []).map((p) => ({ value: p.id, label: p.name }))} />
        </div>
      </Modal>}
    </>
  );
}
