import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, Checkbox, ConfirmButton, DataTable, Input, Modal, PageHeader, Query, Select, StatusBadge, Tabs, Textarea, UnitSelect, UserSelect, useApiError, useToast } from '../../components/ui';
import { fmtDateTime, fromInputDT } from '../../utils';

export default function Delegations() {
  const { user, can } = useAuth(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const [box, setBox] = useState('all'); const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['delegations', box], queryFn: () => api.get('/delegations', { box }) });
  const act = useMutation({ mutationFn: ({ id, verb }) => api.post(`/delegations/${id}/${verb}`), onSuccess: (_, v) => { toast(v.done); ['delegations', 'dashboard'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); qc.invalidateQueries({ queryKey: ['me'] }); }, onError: fail });
  return (
    <>
      <PageHeader title="Delegations" subtitle="Temporarily hand part of your authority to a colleague, within dates you set." actions={can('delegation.create') && <Button onClick={() => setOpen(true)}>New delegation</Button>} />
      <Tabs value={box} onChange={setBox} tabs={[{ key: 'all', label: 'All' }, { key: 'active', label: 'Active now' }, { key: 'by_me', label: 'Given by me' }, { key: 'to_me', label: 'Given to me' }, { key: 'history', label: 'History' }]} />
      <Card flush><Query q={q}>{(list) => (
        <DataTable rows={list} empty="No delegations in this view" columns={[
          { key: 'delegator_name', label: 'From' }, { key: 'delegate_name', label: 'To' },
          { key: 'scope', label: 'Scope', render: (d) => <><div className="small">{(d.scope_json?.permissions || []).join(', ')}</div><div className="muted small">{d.scope_department_name || 'All units you hold them in'}</div></> },
          { key: 'period', label: 'Period', render: (d) => <span>{fmtDateTime(d.starts_at)}<br /><small className="muted">to {fmtDateTime(d.ends_at)}</small></span> },
          { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status', render: (d) => <StatusBadge status={d.status} /> },
          { key: 'a', label: '', render: (d) => (
            <div className="row gap">
              {d.status === 'Pending' && d.delegate_id === user.id && <><Button size="sm" variant="success" onClick={() => act.mutate({ id: d.id, verb: 'accept', done: 'Delegation accepted' })}>Accept</Button><Button size="sm" variant="secondary" onClick={() => act.mutate({ id: d.id, verb: 'decline', done: 'Delegation declined' })}>Decline</Button></>}
              {['Pending', 'Active'].includes(d.status) && d.delegator_id === user.id && <ConfirmButton size="sm" message="Revoke this delegation now? Open tasks held on your behalf return to you." onConfirm={() => act.mutate({ id: d.id, verb: 'revoke', done: 'Delegation revoked' })}>Revoke</ConfirmButton>}
            </div>) },
        ]} />)}</Query></Card>
      {open && <NewDelegation onClose={() => setOpen(false)} onDone={() => { setOpen(false); toast('Delegation created'); qc.invalidateQueries({ queryKey: ['delegations'] }); }} />}
    </>
  );
}

function NewDelegation({ onClose, onDone }) {
  const fail = useApiError(); const [f, setF] = useState({ perms: [] }); const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const opts = useQuery({ queryKey: ['delegable'], queryFn: () => api.get('/delegations/delegable') });
  const mut = useMutation({ mutationFn: () => api.post('/delegations', { delegate_id: f.delegate_id, permissions: f.perms, department_id: f.department_id || null, starts_at: fromInputDT(f.starts_at), ends_at: fromInputDT(f.ends_at), reason: f.reason }), onSuccess: onDone, onError: fail });
  const toggle = (k) => set('perms', f.perms.includes(k) ? f.perms.filter((x) => x !== k) : [...f.perms, k]);
  const groups = {}; (opts.data || []).forEach((p) => { (groups[p.category || 'Other'] ||= []).push(p); });
  return (
    <Modal wide title="New delegation" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={mut.isPending} onClick={() => mut.mutate()}>Create delegation</Button></>}>
      <div className="stack">
        <Alert tone="info">You can only delegate permissions you hold through your own roles. Managing users, roles, settings, units and the audit log, and creating further delegations, cannot be delegated. A delegate never gets more than you have.</Alert>
        <UserSelect label="Delegate" value={f.delegate_id} onChange={(v) => set('delegate_id', v)} />
        <UnitSelect label="Limit to one unit (optional)" value={f.department_id} onChange={(v) => set('department_id', v)} placeholder="All units where I hold the permission" />
        <div className="grid g2"><Input label="Starts" type="datetime-local" required value={f.starts_at || ''} onChange={(e) => set('starts_at', e.target.value)} /><Input label="Ends" type="datetime-local" required value={f.ends_at || ''} onChange={(e) => set('ends_at', e.target.value)} /></div>
        <Textarea label="Reason" rows={2} required value={f.reason || ''} onChange={(e) => set('reason', e.target.value)} />
        <fieldset><legend className="field-l">Permissions to delegate</legend>
          {opts.isLoading ? 'Loading…' : Object.entries(groups).map(([cat, ps]) => <div key={cat} style={{ marginBottom: 8 }}><strong className="small">{cat}</strong>{ps.map((p) => <Checkbox key={p.key} label={`${p.description}${p.school_wide ? '' : ' (your unit only)'}`} checked={f.perms.includes(p.key)} onChange={() => toggle(p.key)} />)}</div>)}
        </fieldset>
      </div>
    </Modal>
  );
}
