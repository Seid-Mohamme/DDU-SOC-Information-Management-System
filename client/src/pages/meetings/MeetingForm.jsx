import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Alert, Button, Card, Checkbox, Input, PageHeader, Query, Select, useApiError, useDirectory, useMeta, useToast } from '../../components/ui';
import { fromInputDT, toInputDT } from '../../utils';

export default function MeetingForm() {
  const { id } = useParams(); const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast(); const onErr = useApiError();
  const q = useQuery({ queryKey: ['meeting', id], queryFn: () => api.get(`/meetings/${id}`), enabled: !!id });
  if (id) return <Query q={q}>{(m) => <Form m={m} {...{ id, nav, qc, toast, onErr }} />}</Query>;
  return <Form {...{ nav, qc, toast, onErr }} />;
}

function Form({ m, id, nav, qc, toast, onErr }) {
  const { data: meta } = useMeta(); const { data: dir } = useDirectory();
  const committees = useQuery({ queryKey: ['committees'], queryFn: () => api.get('/committees') });
  const [f, setF] = useState({ title: m?.title || '', meeting_type: m?.meeting_type || 'School', committee_id: m?.committee_id || '', department_id: m?.department_id || '',
    starts_at: toInputDT(m?.starts_at), ends_at: toInputDT(m?.ends_at), venue: m?.venue || '', online_link: m?.online_link || '' });
  const [people, setPeople] = useState([]); const [search, setSearch] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const users = dir?.data || dir || [];
  const save = useMutation({
    mutationFn: () => {
      const body = { title: f.title, starts_at: fromInputDT(f.starts_at), ends_at: f.ends_at ? fromInputDT(f.ends_at) : null, venue: f.venue || null, online_link: f.online_link || null };
      if (id) return api.patch(`/meetings/${id}`, body);
      return api.post('/meetings', { ...body, meeting_type: f.meeting_type, committee_id: f.committee_id ? Number(f.committee_id) : null, department_id: f.department_id ? Number(f.department_id) : null, participants: people.map((u) => ({ user_id: u, is_required: true })) });
    },
    onSuccess: (r) => { toast(id ? 'Meeting updated' : 'Meeting scheduled'); qc.invalidateQueries({ queryKey: ['meetings'] }); qc.invalidateQueries({ queryKey: ['meeting'] }); nav(`/meetings/${id || r.id}`); }, onError: onErr,
  });
  const shown = users.filter((u) => !search || u.full_name.toLowerCase().includes(search.toLowerCase()));
  const ok = f.title.length >= 3 && f.starts_at && (f.venue || f.online_link);
  return (
    <>
      <PageHeader title={id ? 'Edit meeting' : 'Schedule a meeting'} subtitle="Invitees are notified. Provide a venue, an online link, or both." />
      <Card>
        <div className="form-grid">
          <Input className="full" label="Title" required value={f.title} onChange={set('title')} />
          {!id && <Select label="Meeting type" value={f.meeting_type} onChange={set('meeting_type')} options={['School', 'Department', 'Committee', 'Coordination']} />}
          {!id && f.meeting_type === 'Committee' && <Select label="Committee" value={f.committee_id} onChange={set('committee_id')} placeholder="Select a committee" options={(committees.data || []).map((c) => ({ value: c.id, label: c.name }))} hint="Committee members are invited automatically." />}
          {!id && f.meeting_type === 'Department' && <Select label="Department" required value={f.department_id} onChange={set('department_id')} placeholder="Select a department" options={(meta?.departments || []).filter((d) => d.unit_type === 'department').map((d) => ({ value: d.id, label: d.name }))} />}
          <Input label="Starts" type="datetime-local" required value={f.starts_at} onChange={set('starts_at')} hint="Addis Ababa time" />
          <Input label="Ends" type="datetime-local" value={f.ends_at} onChange={set('ends_at')} />
          <Input label="Venue" value={f.venue} onChange={set('venue')} />
          <Input label="Online link" type="url" value={f.online_link} onChange={set('online_link')} placeholder="https://" />
        </div>
        {!id && <>
          <h3 style={{ marginTop: '1.5rem' }}>Participants</h3>
          <Input label="Find a person" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="pick-list">{shown.map((u) => <Checkbox key={u.id} label={`${u.full_name}${u.department_name ? ` · ${u.department_name}` : ''}`} checked={people.includes(u.id)} onChange={(e) => setPeople(e.target.checked ? [...people, u.id] : people.filter((x) => x !== u.id))} />)}</div>
          <p className="muted small">{people.length} selected</p>
        </>}
        {!ok && <Alert tone="info">Enter a title, a start time and a venue or online link to continue.</Alert>}
        <div className="row gap" style={{ marginTop: '1rem' }}><Button loading={save.isPending} disabled={!ok} onClick={() => save.mutate()}>{id ? 'Save changes' : 'Schedule meeting'}</Button><Button variant="secondary" onClick={() => nav(-1)}>Cancel</Button></div>
      </Card>
    </>
  );
}
