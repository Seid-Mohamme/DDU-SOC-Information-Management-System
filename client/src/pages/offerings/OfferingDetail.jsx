import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, ConfirmButton, DataTable, Modal, PageHeader, Query, StatusBadge, Textarea, Timeline, useApiError, useToast } from '../../components/ui';
import { fmtDateTime } from '../../utils';
import { SectionsEditor, toPayloadSections } from './OfferingForm';

export default function OfferingDetail() {
  const { id } = useParams(); const nav = useNavigate(); const { can, user } = useAuth();
  const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const q = useQuery({ queryKey: ['offering', id], queryFn: () => api.get(`/offerings/${id}`) });
  const [dlg, setDlg] = useState(null); const [comments, setComments] = useState('');
  const [editing, setEditing] = useState(null);
  const refresh = (msg) => { qc.invalidateQueries({ queryKey: ['offering', id] }); qc.invalidateQueries({ queryKey: ['offerings'] }); qc.invalidateQueries({ queryKey: ['offerings-summary'] }); if (msg) toast(msg); };
  const act = useMutation({ mutationFn: ({ path, body }) => api.post(`/offerings/${id}/${path}`, body), onSuccess: (_, v) => { setDlg(null); setComments(''); refresh(v.done); }, onError: onErr });
  const saveSections = useMutation({ mutationFn: () => api.put(`/offerings/${id}`, { sections: toPayloadSections(editing) }), onSuccess: () => { setEditing(null); refresh('Sections saved'); }, onError: onErr });
  const del = useMutation({ mutationFn: () => api.del(`/offerings/${id}`), onSuccess: () => { toast('Draft removed'); qc.invalidateQueries({ queryKey: ['offerings'] }); nav('/offerings'); }, onError: onErr });

  return (
    <Query q={q}>{(o) => {
      const mine = can('offering.manage') && (can('academic.manage') || (user.unit_ids || []).map(Number).includes(o.department_id));
      const editable = mine && ['Draft', 'Returned'].includes(o.status);
      const decide = (path, decision, done) => ({ path, body: { decision, comments: comments || undefined }, done });
      return (
        <>
          <PageHeader back={<Link to="/offerings" className="small">All offerings</Link>} title={`${o.course_code} - ${o.course_title}`} subtitle={`${o.offering_ref} · ${o.department_name} · ${o.program_type_name} · ${o.period_name}`}
            actions={<>
              <StatusBadge status={o.status} />
              {editable && <Button variant="secondary" onClick={() => setEditing(o.sections.map((s) => ({ ...s, instructors: s.instructors.map((i) => ({ employee_id: i.employee_id, role: i.role, allocation_share: i.allocation_share })) })))}>Edit sections</Button>}
              {editable && <Button loading={act.isPending} onClick={() => act.mutate({ path: 'submit', body: {}, done: 'Submitted to the committee' })}>Submit to committee</Button>}
              {o.status === 'Draft' && mine && <ConfirmButton message="Delete this draft offering?" onConfirm={() => del.mutate()}>Delete draft</ConfirmButton>}
              {o.status === 'Submitted' && can('offering.review') && <><Button variant="success" onClick={() => setDlg('recommend')}>Recommend</Button><Button variant="danger" onClick={() => setDlg('return-review')}>Return</Button></>}
              {o.status === 'Recommended' && can('offering.approve') && <><Button variant="success" onClick={() => setDlg('approve')}>Approve</Button><Button variant="danger" onClick={() => setDlg('return-approve')}>Return</Button></>}
            </>} />
          {o.status === 'Returned' && <Alert tone="warning" title="Returned for correction">{[...o.history].reverse().find((h) => h.to_status === 'Returned')?.note || 'Check the history below, update the offering and submit again.'}</Alert>}
          {o.is_exception && <Alert tone="warning" title="Exception: course is not in an approved curriculum">{o.exception_reason}</Alert>}
          <div className="grid g2">
            <Card title="Details"><dl className="kv">
              <dt>Credit value</dt><dd>{o.credit_value}</dd><dt>Lecture / lab hours</dt><dd>{o.lecture_hours} / {o.lab_hours} per week</dd>
              <dt>Expected students</dt><dd>{o.enrollment_estimate ?? '-'}</dd><dt>Delivery group</dt><dd>{o.delivery_group || '-'}</dd><dt>Version</dt><dd>{o.version}</dd><dt>Notes</dt><dd>{o.notes || '-'}</dd></dl></Card>
            <Card title="History"><Timeline items={o.history.map((h) => ({ id: h.id, title: `${h.from_status ? `${h.from_status} to ` : ''}${h.to_status}`, meta: `${h.actor_name || 'System'} · ${fmtDateTime(h.created_at)}`, body: h.note }))} /></Card>
          </div>
          <Card title="Sections and instructors" flush>
            <DataTable rows={o.sections} empty="No sections yet. Edit the offering to add sections." columns={[{ key: 'section_code', label: 'Section' }, { key: 'student_group', label: 'Student group' }, { key: 'capacity', label: 'Capacity' },
              { key: 'instructors', label: 'Instructors', render: (s) => s.instructors.map((i) => `${i.full_name} (${i.role}, ${Math.round(i.allocation_share * 100)}%)`).join('; ') || <span className="muted">None proposed</span> }]} />
          </Card>
          <Modal title="Edit sections" wide open={!!editing} onClose={() => setEditing(null)} footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={saveSections.isPending} onClick={() => saveSections.mutate()}>Save sections</Button></>}>
            {editing && <SectionsEditor sections={editing} onChange={setEditing} departmentId={o.department_id} />}
          </Modal>
          {['recommend', 'return-review', 'approve', 'return-approve'].map((k) => {
            const isReturn = k.startsWith('return'); const title = { recommend: 'Recommend this offering', 'return-review': 'Return to the department', approve: 'Approve this offering', 'return-approve': 'Return to the department' }[k];
            const go = () => (k === 'recommend' ? act.mutate(decide('review', 'recommend', 'Recommended for approval')) : k === 'return-review' ? act.mutate(decide('review', 'return', 'Returned to the department')) : k === 'approve' ? act.mutate(decide('approve', 'approve', 'Offering approved')) : act.mutate(decide('approve', 'return', 'Returned to the department')));
            return <Modal key={k} title={title} open={dlg === k} onClose={() => setDlg(null)} footer={<><Button variant="secondary" onClick={() => setDlg(null)}>Cancel</Button><Button variant={isReturn ? 'danger' : 'success'} disabled={isReturn && !comments.trim()} loading={act.isPending} onClick={go}>{title}</Button></>}>
              <Textarea label={isReturn ? 'What needs to change?' : 'Comments (optional)'} required={isReturn} value={comments} onChange={(e) => setComments(e.target.value)} /></Modal>;
          })}
        </>
      );
    }}</Query>
  );
}
