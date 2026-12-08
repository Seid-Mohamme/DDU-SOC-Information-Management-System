import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, Checkbox, ConfirmButton, DataTable, Input, Modal, PageHeader, Pagination, Query, Select, StatusBadge, Tabs, UnitSelect, useApiError, useMeta, useToast } from '../../components/ui';
import { fmtDateTime, toInputDate } from '../../utils';

const bool = (v) => v === true || v === 'true';

/* ---------------------------------------------------------------- Users */
function RoleRows({ roles, setRoles }) {
  const { data: meta } = useMeta();
  const all = meta?.roles || [];
  const upd = (i, patch) => setRoles(roles.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div>
      <strong>Roles</strong>
      {roles.length === 0 && <p className="muted small">No roles yet. A user with no role can only see their own basics.</p>}
      {roles.map((r, i) => (
        <div className="grid g3" key={i} style={{ alignItems: 'end', marginTop: '.5rem' }}>
          <Select label="Role" value={r.role_key} onChange={(e) => upd(i, { role_key: e.target.value })} options={all.map((x) => ({ value: x.key, label: x.name }))} />
          <UnitSelect label="Unit (blank = whole school)" value={r.department_id ?? ''} onChange={(v) => upd(i, { department_id: v || null })} placeholder="Whole school" />
          <Input label="Valid until" type="date" value={r.valid_to ? toInputDate(r.valid_to) : ''} onChange={(e) => upd(i, { valid_to: e.target.value || null })} />
          <Button variant="ghost" size="sm" onClick={() => setRoles(roles.filter((_, j) => j !== i))}>Remove role</Button>
        </div>
      ))}
      <div style={{ marginTop: '.6rem' }}><Button variant="secondary" size="sm" onClick={() => setRoles([...roles, { role_key: all[0]?.key || '', department_id: null, valid_to: null }])}>Add role</Button></div>
    </div>
  );
}

function UserModal({ user, onClose }) {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const isNew = !user;
  const [f, setF] = useState(user ? { full_name: user.full_name || '', email: user.email || '', department_id: user.department_id || '', rank: user.rank || '', is_instructor: !!user.is_instructor, password: '' }
    : { username: '', full_name: '', employee_no: '', email: '', department_id: '', rank: '', is_instructor: false, password: '', must_change_password: true });
  const [roles, setRoles] = useState((user?.roles || []).map((r) => ({ role_key: r.role_key, department_id: r.department_id, valid_to: r.valid_to })));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const clean = (rs) => rs.map((r) => ({ role_key: r.role_key, department_id: r.department_id || null, valid_to: r.valid_to ? toInputDate(r.valid_to) : null }));
  const save = async () => {
    setBusy(true);
    try {
      if (isNew) {
        await api.post('/users', { ...f, department_id: f.department_id || undefined, rank: f.rank || undefined, email: f.email || undefined, roles: clean(roles) });
        toast('User created');
      } else {
        const b = { full_name: f.full_name, email: f.email, department_id: f.department_id || undefined, rank: f.rank || undefined, is_instructor: f.is_instructor, roles: clean(roles) };
        if (f.password) b.password = f.password;
        await api.patch(`/users/${user.id}`, b); toast('User updated');
      }
      qc.invalidateQueries({ queryKey: ['admin-users'] }); qc.invalidateQueries({ queryKey: ['directory'] }); onClose();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={isNew ? 'New user' : `Edit ${user.username}`} onClose={onClose} wide footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>{isNew ? 'Create user' : 'Save changes'}</Button></>}>
      <div className="grid g2">
        {isNew && <Input label="Username" required value={f.username} onChange={set('username')} hint="Letters, digits, dot, dash or underscore." />}
        <Input label="Full name" required value={f.full_name} onChange={set('full_name')} />
        {isNew && <Input label="Employee number" required value={f.employee_no} onChange={set('employee_no')} />}
        <Input label="Email" type="email" value={f.email} onChange={set('email')} />
        <UnitSelect label="Department or office" value={f.department_id} onChange={(v) => setF({ ...f, department_id: v })} />
        <Input label="Academic rank or title" value={f.rank} onChange={set('rank')} />
        <Input label={isNew ? 'Initial password' : 'Reset password (optional)'} type="password" autoComplete="new-password" required={isNew} value={f.password} onChange={set('password')} hint="At least 8 characters with a letter and a digit. The user must change it at next sign-in." />
      </div>
      <div className="row gap wrap" style={{ margin: '.6rem 0' }}>
        <Checkbox label="Teaches courses (appears in instructor lists)" checked={f.is_instructor} onChange={set('is_instructor')} />
      </div>
      <RoleRows roles={roles} setRoles={setRoles} />
    </Modal>
  );
}

function UsersTab() {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError(); const { user: me } = useAuth();
  const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [edit, setEdit] = useState(undefined);
  const query = useQuery({ queryKey: ['admin-users', q, page], queryFn: () => api.get('/users', { q, page }) });
  const toggle = async (u) => {
    try { await api.patch(`/users/${u.id}`, { is_active: !u.is_active }); toast(u.is_active ? 'Account disabled and sessions ended' : 'Account enabled'); qc.invalidateQueries({ queryKey: ['admin-users'] }); } catch (e) { fail(e); }
  };
  return (
    <>
      <div className="filters">
        <input aria-label="Search users" placeholder="Search name, username or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Button onClick={() => setEdit(null)}>New user</Button>
      </div>
      <div className="card"><Query q={query}>{(r) => (<>
        <DataTable rows={r.data} empty="No users match" columns={[
          { key: 'full_name', label: 'Name', render: (u) => <><strong>{u.full_name || u.username}</strong><div className="muted small">{u.username}{u.employee_no ? ` · ${u.employee_no}` : ''}</div></> },
          { key: 'department_name', label: 'Unit' },
          { key: 'roles', label: 'Roles', render: (u) => (u.roles || []).map((x) => x.role_name).join(', ') || '-' },
          { key: 'is_active', label: 'Status', render: (u) => <StatusBadge status={u.is_active ? 'Active' : 'Disabled'} tone={u.is_active ? 'green' : 'grey'} /> },
          { key: 'last_login_at', label: 'Last sign-in', render: (u) => (u.last_login_at ? fmtDateTime(u.last_login_at) : 'Never') },
          { key: 'act', label: '', render: (u) => (
            <div className="row gap">
              <Button variant="ghost" size="sm" onClick={() => setEdit(u)}>Edit</Button>
              {u.id !== me?.id && (u.is_active
                ? <ConfirmButton size="sm" variant="ghost" message={`Disable ${u.username}? Their sessions end immediately.`} onConfirm={() => toggle(u)}>Disable</ConfirmButton>
                : <Button variant="ghost" size="sm" onClick={() => toggle(u)}>Enable</Button>)}
            </div>) },
        ]} />
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></div>
      {edit !== undefined && <UserModal user={edit} onClose={() => setEdit(undefined)} />}
    </>
  );
}

/* ---------------------------------------------------------------- Roles */
function RolesTab() {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const perms = useQuery({ queryKey: ['admin-perms'], queryFn: () => api.get('/permissions') });
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api.get('/roles') });
  const [draft, setDraft] = useState({}); // roleId -> Set
  const [busy, setBusy] = useState(false);
  const isOn = (r, k) => (draft[r.id] ? draft[r.id].has(k) : (r.permissions || []).includes(k));
  const flip = (r, k) => {
    const cur = new Set(draft[r.id] || r.permissions || []);
    cur.has(k) ? cur.delete(k) : cur.add(k);
    setDraft({ ...draft, [r.id]: cur });
  };
  const dirty = Object.keys(draft);
  const save = async () => {
    setBusy(true);
    try {
      for (const id of dirty) await api.put(`/roles/${id}/permissions`, { permissions: [...draft[id]] });
      toast('Permissions saved. People get the change at their next page load.'); setDraft({});
      qc.invalidateQueries({ queryKey: ['admin-roles'] });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Query q={perms}>{(pl) => (
      <Query q={roles}>{(rl) => {
        const cats = [...new Set(pl.map((p) => p.category))];
        return (
          <Card title="Role permissions" actions={<><Button variant="ghost" disabled={!dirty.length} onClick={() => setDraft({})}>Discard</Button><Button loading={busy} disabled={!dirty.length} onClick={save}>Save changes{dirty.length ? ` (${dirty.length} role${dirty.length > 1 ? 's' : ''})` : ''}</Button></>}>
            <p className="muted small">Tick a box to grant a permission to a role. Delegation never lets someone pass on more than they hold themselves.</p>
            <div className="matrix"><table>
              <thead><tr><th>Permission</th>{rl.map((r) => <th key={r.id} title={r.description || r.name}>{r.name}</th>)}</tr></thead>
              <tbody>{cats.map((c) => (
                <>
                  <tr className="cat" key={`c-${c}`}><td colSpan={rl.length + 1}>{c}</td></tr>
                  {pl.filter((p) => p.category === c).map((p) => (
                    <tr key={p.key}><td><div>{p.description}</div><div className="muted small mono">{p.key}</div></td>
                      {rl.map((r) => <td key={r.id}><input type="checkbox" aria-label={`${r.name}: ${p.key}`} checked={isOn(r, p.key)} onChange={() => flip(r, p.key)} /></td>)}</tr>
                  ))}
                </>
              ))}</tbody>
            </table></div>
          </Card>
        );
      }}</Query>
    )}</Query>
  );
}

/* ---------------------------------------------------------------- Units */
function UnitsTab() {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const query = useQuery({ queryKey: ['admin-units'], queryFn: () => api.get('/departments') });
  const [m, setM] = useState(null);
  const save = async () => {
    try {
      const b = { name: m.name, code: m.code, unit_type: m.unit_type, is_active: m.is_active };
      m.id ? await api.patch(`/departments/${m.id}`, b) : await api.post('/departments', b);
      toast('Unit saved'); setM(null); qc.invalidateQueries({ queryKey: ['admin-units'] }); qc.invalidateQueries({ queryKey: ['meta'] });
    } catch (e) { fail(e); }
  };
  return (
    <>
      <PageHeaderRow action={<Button onClick={() => setM({ name: '', code: '', unit_type: 'department', is_active: true })}>New unit</Button>} text="Departments and offices (Dean, Registrar, PG, RTT) that own records and receive letters." />
      <div className="card"><Query q={query}>{(rows) => <DataTable rows={rows} columns={[
        { key: 'name', label: 'Name' }, { key: 'code', label: 'Code' },
        { key: 'unit_type', label: 'Type', render: (u) => (u.unit_type === 'office' ? 'Office' : 'Department') },
        { key: 'is_active', label: 'Status', render: (u) => <StatusBadge status={u.is_active ? 'Active' : 'Inactive'} tone={u.is_active ? 'green' : 'grey'} /> },
        { key: 'a', label: '', render: (u) => <Button variant="ghost" size="sm" onClick={() => setM(u)}>Edit</Button> },
      ]} />}</Query></div>
      {m && <Modal title={m.id ? 'Edit unit' : 'New unit'} onClose={() => setM(null)} footer={<><Button variant="ghost" onClick={() => setM(null)}>Cancel</Button><Button onClick={save}>Save unit</Button></>}>
        <Input label="Name" required value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
        <Input label="Code" required value={m.code} onChange={(e) => setM({ ...m, code: e.target.value })} hint="2 to 12 letters, used in reference numbers." />
        <Select label="Type" value={m.unit_type} onChange={(e) => setM({ ...m, unit_type: e.target.value })} options={[{ value: 'department', label: 'Department' }, { value: 'office', label: 'Office' }]} />
        <Checkbox label="Active" checked={m.is_active} onChange={(e) => setM({ ...m, is_active: e.target.checked })} />
      </Modal>}
    </>
  );
}
function PageHeaderRow({ text, action }) { return <div className="row gap wrap" style={{ justifyContent: 'space-between', margin: '.5rem 0' }}><p className="muted">{text}</p>{action}</div>; }

/* ---------------------------------------------------------------- Employees */
function EmployeesTab() {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const [dep, setDep] = useState(''); const [m, setM] = useState(null);
  const query = useQuery({ queryKey: ['admin-employees', dep], queryFn: () => api.get('/employees', dep ? { department_id: dep } : {}) });
  const save = async () => {
    try {
      const b = { employee_no: m.employee_no, full_name: m.full_name, rank: m.rank || null, department_id: m.department_id || null, phone: m.phone || null, is_instructor: !!m.is_instructor, employment_status: m.employment_status || 'Active' };
      m.id ? await api.patch(`/employees/${m.id}`, b) : await api.post('/employees', b);
      toast('Employee saved'); setM(null); qc.invalidateQueries({ queryKey: ['admin-employees'] }); qc.invalidateQueries({ queryKey: ['directory'] });
    } catch (e) { fail(e); }
  };
  return (
    <>
      <div className="filters">
        <UnitSelect label="" value={dep} onChange={setDep} placeholder="All units" aria-label="Filter by unit" />
        <Button onClick={() => setM({ employee_no: '', full_name: '', rank: '', department_id: '', phone: '', is_instructor: false, employment_status: 'Active' })}>New employee</Button>
      </div>
      <div className="card"><Query q={query}>{(rows) => <DataTable rows={rows} columns={[
        { key: 'employee_no', label: 'No.' }, { key: 'full_name', label: 'Name' }, { key: 'rank', label: 'Rank' }, { key: 'department_name', label: 'Unit' },
        { key: 'is_instructor', label: 'Instructor', render: (e) => (e.is_instructor ? 'Yes' : 'No') },
        { key: 'employment_status', label: 'Status', render: (e) => <StatusBadge status={e.employment_status} /> },
        { key: 'a', label: '', render: (e) => <Button variant="ghost" size="sm" onClick={() => setM(e)}>Edit</Button> },
      ]} />}</Query></div>
      {m && <Modal title={m.id ? 'Edit employee' : 'New employee'} onClose={() => setM(null)} footer={<><Button variant="ghost" onClick={() => setM(null)}>Cancel</Button><Button onClick={save}>Save employee</Button></>}>
        <div className="grid g2">
          <Input label="Employee number" required value={m.employee_no} onChange={(e) => setM({ ...m, employee_no: e.target.value })} />
          <Input label="Full name" required value={m.full_name} onChange={(e) => setM({ ...m, full_name: e.target.value })} />
          <Input label="Rank or title" value={m.rank || ''} onChange={(e) => setM({ ...m, rank: e.target.value })} />
          <UnitSelect label="Unit" value={m.department_id || ''} onChange={(v) => setM({ ...m, department_id: v })} />
          <Input label="Phone" value={m.phone || ''} onChange={(e) => setM({ ...m, phone: e.target.value })} />
          <Select label="Employment status" value={m.employment_status} onChange={(e) => setM({ ...m, employment_status: e.target.value })} options={['Active', 'On leave', 'Retired', 'Resigned']} />
        </div>
        <Checkbox label="Teaches courses" checked={!!m.is_instructor} onChange={(e) => setM({ ...m, is_instructor: e.target.checked })} />
        <p className="muted small">To give someone a sign-in, create a user instead.</p>
      </Modal>}
    </>
  );
}

/* ---------------------------------------------------------------- Committees */
function CommitteesTab() {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const query = useQuery({ queryKey: ['admin-committees'], queryFn: () => api.get('/committees') });
  const emps = useQuery({ queryKey: ['admin-employees', ''], queryFn: () => api.get('/employees') });
  const [c, setC] = useState(null); const [mem, setMem] = useState(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-committees'] });
  const saveC = async () => { try { await api.post('/committees', { name: c.name, department_id: c.department_id || undefined, committee_type: c.committee_type, active_from: c.active_from || undefined, active_to: c.active_to || undefined }); toast('Committee created'); setC(null); refresh(); } catch (e) { fail(e); } };
  const addM = async () => { try { await api.post(`/committees/${mem.committee.id}/members`, { employee_id: Number(mem.employee_id), member_role: mem.member_role, active_from: mem.active_from || undefined, active_to: mem.active_to || undefined }); toast('Member added'); setMem(null); refresh(); } catch (e) { fail(e); } };
  const rm = async (cm, mm) => { try { await api.del(`/committees/${cm.id}/members/${mm.id}`); toast('Member removed'); refresh(); } catch (e) { fail(e); } };
  return (
    <>
      <PageHeaderRow text="Standing and ad-hoc committees. Membership drives who can review and see committee records." action={<Button onClick={() => setC({ name: '', department_id: '', committee_type: 'standing', active_from: '', active_to: '' })}>New committee</Button>} />
      <Query q={query}>{(list) => !list.length ? <Alert>No committees yet.</Alert> : list.map((cm) => (
        <Card key={cm.id} title={cm.name} actions={<Button size="sm" variant="secondary" onClick={() => setMem({ committee: cm, employee_id: '', member_role: 'Member', active_from: '', active_to: '' })}>Add member</Button>}>
          <p className="muted small">{cm.committee_type}{cm.department_name ? ` · ${cm.department_name}` : ' · School-wide'}{cm.active_from ? ` · from ${toInputDate(cm.active_from)}` : ''}{cm.active_to ? ` to ${toInputDate(cm.active_to)}` : ''}</p>
          <DataTable rows={cm.members} empty="No members yet" columns={[
            { key: 'full_name', label: 'Member' }, { key: 'member_role', label: 'Role' },
            { key: 'active_to', label: 'Until', render: (x) => (x.active_to ? toInputDate(x.active_to) : 'Open') },
            { key: 'a', label: '', render: (x) => <ConfirmButton size="sm" variant="ghost" message={`Remove ${x.full_name} from ${cm.name}?`} onConfirm={() => rm(cm, x)}>Remove</ConfirmButton> },
          ]} />
        </Card>))}</Query>
      {c && <Modal title="New committee" onClose={() => setC(null)} footer={<><Button variant="ghost" onClick={() => setC(null)}>Cancel</Button><Button onClick={saveC}>Create committee</Button></>}>
        <Input label="Name" required value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />
        <UnitSelect label="Department (blank = school-wide)" value={c.department_id} onChange={(v) => setC({ ...c, department_id: v })} placeholder="School-wide" />
        <Select label="Type" value={c.committee_type} onChange={(e) => setC({ ...c, committee_type: e.target.value })} options={['standing', 'ad-hoc']} />
        <div className="grid g2"><Input label="Active from" type="date" value={c.active_from} onChange={(e) => setC({ ...c, active_from: e.target.value })} /><Input label="Active until" type="date" value={c.active_to} onChange={(e) => setC({ ...c, active_to: e.target.value })} /></div>
      </Modal>}
      {mem && <Modal title={`Add member to ${mem.committee.name}`} onClose={() => setMem(null)} footer={<><Button variant="ghost" onClick={() => setMem(null)}>Cancel</Button><Button disabled={!mem.employee_id} onClick={addM}>Add member</Button></>}>
        <Select label="Employee" required value={mem.employee_id} onChange={(e) => setMem({ ...mem, employee_id: e.target.value })} placeholder="Select an employee" options={(emps.data || []).map((x) => ({ value: x.id, label: `${x.full_name}${x.department_name ? ` (${x.department_name})` : ''}` }))} />
        <Select label="Role in committee" value={mem.member_role} onChange={(e) => setMem({ ...mem, member_role: e.target.value })} options={['Chair', 'Secretary', 'Member']} />
        <div className="grid g2"><Input label="From" type="date" value={mem.active_from} onChange={(e) => setMem({ ...mem, active_from: e.target.value })} /><Input label="Until" type="date" value={mem.active_to} onChange={(e) => setMem({ ...mem, active_to: e.target.value })} /></div>
      </Modal>}
    </>
  );
}

/* ---------------------------------------------------------------- Settings */
const SETTING_LABELS = {
  reminder_days_before: ['Reminder lead time (days before a deadline)', 'Applies to tasks, letters and responses.'],
  grace_hours: ['Grace period before overdue (hours)', ''],
  escalation_days_after: ['Escalate overdue work after (days)', 'Supervisors are notified.'],
  meeting_reminder_hours: ['Meeting reminder (hours before)', ''],
  decision_reminder_days: ['Decision follow-up reminder (days before due)', ''],
  office_code: ['Office code in reference numbers', 'For example SOC/LTR/2026/0001.'],
  reference_calendar: ['Calendar used in reference numbers', ''],
  delegation_requires_acceptance: ['Delegations must be accepted by the delegate', ''],
  max_upload_mb: ['Maximum upload size (MB)', 'Serverless hosting caps request bodies, so keep this at 3 or below.'],
};
function SettingsTab() {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const query = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.get('/settings') });
  const [d, setD] = useState(null);
  const run = useMutationRunner();
  return (
    <Query q={query}>{(r) => {
      const cur = d || r.settings;
      const set = (k, v) => setD({ ...cur, [k]: v });
      const save = () => run(async () => { await api.put('/settings', cur); toast('Settings saved'); setD(null); qc.invalidateQueries({ queryKey: ['admin-settings'] }); qc.invalidateQueries({ queryKey: ['meta'] }); }, fail);
      return (
        <Card title="System settings" actions={<><Button variant="ghost" disabled={!d} onClick={() => setD(null)}>Discard</Button><Button disabled={!d} onClick={save}>Save settings</Button></>}>
          <div className="grid g2">
            {Object.keys(r.defaults).map((k) => {
              const [label, hint] = SETTING_LABELS[k] || [k, ''];
              const def = r.defaults[k];
              if (typeof def === 'boolean') return <Checkbox key={k} label={label} checked={!!cur[k]} onChange={(e) => set(k, e.target.checked)} />;
              if (k === 'reference_calendar') return <Select key={k} label={label} value={cur[k]} onChange={(e) => set(k, e.target.value)} options={[{ value: 'gregorian', label: 'Gregorian' }, { value: 'ethiopian', label: 'Ethiopian' }]} />;
              if (typeof def === 'number') return <Input key={k} label={label} hint={hint} type="number" min="0" value={cur[k]} onChange={(e) => set(k, Number(e.target.value))} />;
              return <Input key={k} label={label} hint={hint} value={cur[k]} onChange={(e) => set(k, e.target.value)} />;
            })}
          </div>
        </Card>
      );
    }}</Query>
  );
}
function useMutationRunner() { return async (fn, fail) => { try { await fn(); } catch (e) { fail(e); } }; }

/* ---------------------------------------------------------------- Audit */
function AuditTab() {
  const [f, setF] = useState({ action: '', entity_type: '', from: '', to: '' }); const [page, setPage] = useState(1); const [open, setOpen] = useState(null);
  const params = { ...f, page };
  const query = useQuery({ queryKey: ['admin-audit', params], queryFn: () => api.get('/audit', params) });
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  return (
    <>
      <div className="filters">
        <input aria-label="Action contains" placeholder="Action, e.g. letter.send" value={f.action} onChange={set('action')} />
        <input aria-label="Record type" placeholder="Record type, e.g. letter" value={f.entity_type} onChange={set('entity_type')} />
        <input aria-label="From date" type="date" value={f.from} onChange={set('from')} />
        <input aria-label="To date" type="date" value={f.to} onChange={set('to')} />
      </div>
      <div className="card"><Query q={query}>{(r) => (<>
        <DataTable rows={r.data} onRowClick={setOpen} empty="No audit entries match" columns={[
          { key: 'occurred_at', label: 'When', render: (a) => fmtDateTime(a.occurred_at) },
          { key: 'actor_name', label: 'Who', render: (a) => a.actor_name || 'System' },
          { key: 'action', label: 'Action', render: (a) => <span className="mono">{a.action}</span> },
          { key: 'entity_type', label: 'Record', render: (a) => `${a.entity_type || '-'}${a.entity_id ? ` #${a.entity_id}` : ''}` },
        ]} />
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></div>
      {open && <Modal title="Audit entry" wide onClose={() => setOpen(null)}>
        <dl className="kv"><dt>When</dt><dd>{fmtDateTime(open.occurred_at)}</dd><dt>Who</dt><dd>{open.actor_name || 'System'}</dd><dt>Action</dt><dd className="mono">{open.action}</dd><dt>Record</dt><dd>{open.entity_type} {open.entity_id}</dd></dl>
        <h3>Before</h3><pre className="mono">{JSON.stringify(open.before_json ?? null, null, 2)}</pre>
        <h3>After</h3><pre className="mono">{JSON.stringify(open.after_json ?? null, null, 2)}</pre>
      </Modal>}
    </>
  );
}

/* ---------------------------------------------------------------- Page */
export default function Admin() {
  const { can } = useAuth();
  const all = [
    ['users', 'Users', 'users.manage', UsersTab], ['roles', 'Roles and permissions', 'roles.manage', RolesTab], ['units', 'Units', 'org.manage', UnitsTab],
    ['employees', 'Employees', 'org.manage', EmployeesTab], ['committees', 'Committees', 'org.manage', CommitteesTab],
    ['settings', 'Settings', 'settings.manage', SettingsTab], ['audit', 'Audit log', 'audit.view', AuditTab],
  ].filter((t) => can(t[2]));
  const [tab, setTab] = useState(all[0]?.[0]);
  const Cur = all.find((t) => t[0] === tab)?.[3];
  return (
    <>
      <PageHeader title="Administration" subtitle="People, roles, organisation structure, settings and the audit trail." />
      <Tabs tabs={all.map((t) => ({ key: t[0], label: t[1] }))} value={tab} onChange={setTab} />
      {Cur && <Cur />}
    </>
  );
}
