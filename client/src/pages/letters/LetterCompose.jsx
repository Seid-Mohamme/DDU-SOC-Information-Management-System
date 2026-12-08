import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, Input, PageHeader, Select, Spinner, Textarea, UnitSelect, UserSelect, Checkbox, useApiError, useToast } from '../../components/ui';
import { fromInputDT, toInputDT, toInputDate } from '../../utils';

const blank = { letter_type: 'Letter', direction: 'outgoing', subject: '', body: '', category: 'General', priority: 'Normal', confidentiality: 'general', issue_date: '', received_date: '', external_party: '', template_id: '', recipients: [{ kind: 'unit', unit_id: '', user_id: '', response_required: false, due_at: '' }] };

export default function LetterCompose() {
  const { id } = useParams(); const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const [f, setF] = useState(blank); const [busy, setBusy] = useState(false); const [errs, setErrs] = useState('');
  const existing = useQuery({ queryKey: ['letter', id], queryFn: () => api.get(`/letters/${id}`), enabled: !!id });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get('/templates') });
  useEffect(() => {
    const l = existing.data; if (!l) return;
    setF({ ...blank, ...l, body: l.body || '', external_party: l.external_party || '', template_id: l.template_id || '', issue_date: toInputDate(l.issue_date) , received_date: toInputDate(l.received_date) });
  }, [existing.data]);
  // recipient rows come from the tracking block (have recipient_unit_id etc.)
  useEffect(() => {
    const l = existing.data; if (!l?.recipients) return;
    setF((x) => ({ ...x, recipients: l.recipients.map((r) => ({ kind: r.recipient_user_id ? 'user' : 'unit', unit_id: r.recipient_unit_id || '', user_id: r.recipient_user_id || '', response_required: !!r.response_required, due_at: toInputDT(r.due_at) })) }));
  }, [existing.data]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setR = (i, patch) => setF((x) => ({ ...x, recipients: x.recipients.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  if (id && existing.isLoading) return <Spinner />;
  if (id && existing.data && existing.data.status !== 'Draft') return <Alert tone="warning" title="This letter has been sent">Sent letters cannot be edited. Send a follow-up or response instead.</Alert>;

  const payload = () => ({
    letter_type: f.letter_type, direction: f.direction, subject: f.subject, body: f.body || null, category: f.category, priority: f.priority, confidentiality: f.confidentiality,
    issue_date: f.issue_date || null, received_date: f.received_date || null, external_party: f.external_party || null, template_id: f.template_id ? Number(f.template_id) : undefined,
    recipients: f.recipients.map((r) => ({ unit_id: r.kind === 'unit' && r.unit_id ? Number(r.unit_id) : undefined, user_id: r.kind === 'user' && r.user_id ? Number(r.user_id) : undefined, response_required: !!r.response_required, due_at: r.response_required && r.due_at ? fromInputDT(r.due_at) : null })),
  });
  const save = async (andSend) => {
    setErrs('');
    if (f.recipients.some((r) => !(r.kind === 'unit' ? r.unit_id : r.user_id))) return setErrs('Choose an office, department or person for every recipient.');
    if (andSend && f.recipients.some((r) => r.response_required && !r.due_at)) return setErrs('Set a response deadline for every recipient who must respond.');
    setBusy(true);
    try {
      const saved = id ? await api.put(`/letters/${id}`, payload()) : await api.post('/letters', payload());
      const lid = saved.id;
      if (andSend) { await api.post(`/letters/${lid}/send`); toast('Letter sent'); } else toast('Draft saved');
      qc.invalidateQueries({ queryKey: ['letters'] }); qc.invalidateQueries({ queryKey: ['letter', String(lid)] });
      nav(`/letters/${lid}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const del = async () => { if (!window.confirm('Delete this draft?')) return; try { await api.del(`/letters/${id}`); qc.invalidateQueries({ queryKey: ['letters'] }); toast('Draft deleted'); nav('/letters'); } catch (e) { fail(e); } };
  const approved = (templates.data || []).filter((t) => t.approval_status === 'Approved');

  return (
    <>
      <PageHeader title={id ? 'Edit draft letter' : 'New letter'} subtitle="A reference number is assigned when you send." />
      {errs && <Alert tone="error">{errs}</Alert>}
      <Card title="Letter details">
        <div className="form-grid">
          <Select label="Type" value={f.letter_type} onChange={(e) => set('letter_type', e.target.value)} options={['Letter', 'Memo', 'Circular', 'Request', 'Assignment', 'Response', 'Notice']} />
          <Select label="Direction" value={f.direction} onChange={(e) => set('direction', e.target.value)} options={[{ value: 'outgoing', label: 'Outgoing' }, { value: 'internal', label: 'Internal' }, { value: 'incoming', label: 'Incoming (register received letter)' }]} />
          <Select label="Priority" value={f.priority} onChange={(e) => set('priority', e.target.value)} options={['Urgent', 'High', 'Normal', 'Low']} />
          <Select label="Confidentiality" value={f.confidentiality} onChange={(e) => set('confidentiality', e.target.value)} options={[{ value: 'general', label: 'General' }, { value: 'restricted', label: 'Restricted' }, { value: 'confidential', label: 'Confidential' }]} />
          <Input className="full" label="Subject" required value={f.subject} onChange={(e) => set('subject', e.target.value)} maxLength={300} />
          {f.direction === 'incoming' && <Input label="Sending party" required value={f.external_party} onChange={(e) => set('external_party', e.target.value)} />}
          {f.direction === 'incoming' && <Input type="date" label="Date received" value={f.received_date} onChange={(e) => set('received_date', e.target.value)} />}
          <Input type="date" label="Issue date" hint="Defaults to the sending date" value={f.issue_date} onChange={(e) => set('issue_date', e.target.value)} />
          <Input label="Category" value={f.category} onChange={(e) => set('category', e.target.value)} />
          <Select label="Official template" value={f.template_id} onChange={(e) => set('template_id', e.target.value)} placeholder="None" options={approved.map((t) => ({ value: t.id, label: `${t.name} (v${t.version})` }))} hint="Only approved templates can be used." />
          <Textarea className="full" label="Body" rows={9} value={f.body} onChange={(e) => set('body', e.target.value)} />
        </div>
      </Card>
      <Card title="Recipients" actions={<Button variant="secondary" size="sm" onClick={() => setF((x) => ({ ...x, recipients: [...x.recipients, { kind: 'unit', unit_id: '', user_id: '', response_required: false, due_at: '' }] }))}>Add recipient</Button>}>
        <div className="stack">
          {f.recipients.map((r, i) => (
            <div key={i} className="form-grid" style={{ borderBottom: '1px solid var(--line)', paddingBottom: '1rem' }}>
              <Select label="Send to" value={r.kind} onChange={(e) => setR(i, { kind: e.target.value })} options={[{ value: 'unit', label: 'Office or department' }, { value: 'user', label: 'A named person' }]} />
              {r.kind === 'unit' ? <UnitSelect label="Office or department" value={r.unit_id} onChange={(v) => setR(i, { unit_id: v })} /> : <UserSelect label="Person" value={r.user_id} onChange={(v) => setR(i, { user_id: v })} />}
              <Checkbox label="Response required" checked={r.response_required} onChange={(e) => setR(i, { response_required: e.target.checked })} />
              {r.response_required && <Input type="datetime-local" label="Respond by" value={r.due_at} onChange={(e) => setR(i, { due_at: e.target.value })} />}
              {f.recipients.length > 1 && <div><Button variant="danger" size="sm" onClick={() => setF((x) => ({ ...x, recipients: x.recipients.filter((_, j) => j !== i) }))}>Remove</Button></div>}
            </div>
          ))}
        </div>
      </Card>
      <div className="row gap wrap" style={{ marginTop: '1rem' }}>
        <Button loading={busy} onClick={() => save(true)}>Send letter</Button>
        <Button variant="secondary" loading={busy} onClick={() => save(false)}>Save draft</Button>
        {id && <Button variant="danger" onClick={del}>Delete draft</Button>}
        <Button variant="ghost" onClick={() => nav('/letters')}>Cancel</Button>
      </div>
    </>
  );
}
