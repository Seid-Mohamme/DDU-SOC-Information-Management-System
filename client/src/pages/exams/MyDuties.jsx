import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Button, Card, DataTable, PageHeader, Query, StatusBadge, useApiError, useToast } from '../../components/ui';
import { fmtDual } from '../../utils';

export default function MyDuties() {
  const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const q = useQuery({ queryKey: ['my-duties'], queryFn: () => api.get('/exams/my-duties') });
  const confirm = useMutation({ mutationFn: (id) => api.post(`/exams/assignments/${id}/attendance`, { status: 'Confirmed' }), onSuccess: () => { toast('Duty confirmed'); qc.invalidateQueries({ queryKey: ['my-duties'] }); }, onError: onErr });
  return (
    <>
      <PageHeader title="My invigilation duties" subtitle="Duties assigned to you in published examination schedules." actions={<Button variant="secondary" onClick={() => window.print()}>Print</Button>} />
      <Card flush><Query q={q}>{(rows) => (
        <DataTable rows={rows} empty="You have no invigilation duties assigned"
          columns={[
            { key: 'exam_date', label: 'Date', render: (r) => fmtDual(r.exam_date) },
            { key: 't', label: 'Time', render: (r) => `${String(r.start_time).slice(0, 5)} - ${String(r.end_time).slice(0, 5)}` },
            { key: 'course_code', label: 'Course' }, { key: 'room_code', label: 'Room' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'a', label: '', render: (r) => r.status === 'Assigned' && <Button size="sm" onClick={() => confirm.mutate(r.id)}>Confirm duty</Button> },
          ]} />
      )}</Query></Card>
    </>
  );
}
