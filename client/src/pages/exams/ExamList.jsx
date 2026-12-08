import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Button, Card, DataTable, Input, Modal, PageHeader, ProgressBar, Query, Select, StatusBadge, useMeta, useToast, useApiError } from '../../components/ui';

export default function ExamList() {
  const { can } = useAuth(); const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const { data: meta } = useMeta();
  const [period, setPeriod] = useState('');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', exam_type: 'Final', academic_period_id: '' });
  const q = useQuery({ queryKey: ['exams', period], queryFn: () => api.get('/exams', { period_id: period }) });
  const create = useMutation({
    mutationFn: () => api.post('/exams', { ...f, academic_period_id: Number(f.academic_period_id || meta?.active_period?.id) }),
    onSuccess: (r) => { toast('Examination created'); qc.invalidateQueries({ queryKey: ['exams'] }); setOpen(false); nav(`/exams/${r.id}`); }, onError: onErr,
  });
  const periods = (meta?.periods || []).map((p) => ({ value: p.id, label: `${p.name} (${p.year_label})` }));
  return (
    <>
      <PageHeader title="Examinations" subtitle="Examination schedules, invigilator coverage and publication."
        actions={can('exam.manage') && <Button onClick={() => setOpen(true)}>New examination</Button>} />
      <div className="filters"><Select label="Academic period" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="All periods" options={periods} /></div>
      <Card flush>
        <Query q={q}>{(rows) => (
          <DataTable rows={rows} onRowClick={(r) => nav(`/exams/${r.id}`)} empty="No examinations yet"
            columns={[
              { key: 'name', label: 'Examination', render: (r) => <strong>{r.name}</strong> },
              { key: 'exam_type', label: 'Type' }, { key: 'period_name', label: 'Period' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'session_count', label: 'Sessions' },
              { key: 'cov', label: 'Invigilators filled', render: (r) => <div className="row gap"><ProgressBar value={r.required_slots ? Math.round((r.filled_slots / r.required_slots) * 100) : 0} /><span className="small">{r.filled_slots}/{r.required_slots}</span></div> },
            ]} />
        )}</Query>
      </Card>
      <Modal open={open} title="New examination" onClose={() => setOpen(false)} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} disabled={f.name.length < 2} onClick={() => create.mutate()}>Create</Button></>}>
        <div className="form-grid">
          <Input className="full" label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Final examination, Semester I" />
          <Select label="Type" value={f.exam_type} onChange={(e) => setF({ ...f, exam_type: e.target.value })} options={['Final', 'Midterm', 'Supplementary', 'Makeup']} />
          <Select label="Academic period" value={f.academic_period_id || meta?.active_period?.id || ''} onChange={(e) => setF({ ...f, academic_period_id: e.target.value })} options={periods} />
        </div>
      </Modal>
    </>
  );
}
