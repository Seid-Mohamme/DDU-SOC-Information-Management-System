import { useState } from 'react';
import { useAuth } from '../auth';
import { api, setToken } from '../api';
import { Alert, Button, Card, Input, PageHeader, StatusBadge, useApiError, useToast } from '../components/ui';

export default function Profile() {
  const { user, refresh, logout } = useAuth(); const toast = useToast(); const onErr = useApiError();
  const [f, setF] = useState({ current_password: '', new_password: '', confirm: '' }); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const change = async (e) => {
    e.preventDefault();
    if (f.new_password !== f.confirm) return onErr(new Error('The new passwords do not match'));
    setBusy(true);
    try { const r = await api.post('/auth/change-password', { current_password: f.current_password, new_password: f.new_password }); if (r.token) setToken(r.token); await refresh(); setF({ current_password: '', new_password: '', confirm: '' }); toast('Password changed'); }
    catch (x) { onErr(x); } finally { setBusy(false); }
  };
  const revoke = async () => { if (!window.confirm('Sign out of all devices?')) return; try { await api.post('/auth/revoke-sessions'); await logout(true); } catch (x) { onErr(x); } };
  const emp = user.employee;
  return (
    <>
      <PageHeader title="My profile" subtitle={user.full_name} />
      {user.must_change_password && <Alert tone="warning" title="Change your password">Your password was set by an administrator. Choose a new one below.</Alert>}
      <div className="grid g2">
        <Card title="Account"><dl className="kv">
          <dt>Username</dt><dd>{user.username}</dd><dt>Email</dt><dd>{user.email || '-'}</dd>
          {emp && <><dt>Employee no.</dt><dd>{emp.employee_no || '-'}</dd><dt>Rank</dt><dd>{emp.rank || '-'}</dd></>}
          <dt>Roles</dt><dd className="row gap wrap">{(user.roles || []).map((r, i) => <StatusBadge key={i} tone="blue" status={r.role_name || r.name || r.code || String(r)} />)}{!user.roles?.length && '-'}</dd>
        </dl></Card>
        <Card title="Change password"><form className="stack" onSubmit={change}>
          <Input label="Current password" type="password" value={f.current_password} onChange={set('current_password')} autoComplete="current-password" required />
          <Input label="New password" type="password" value={f.new_password} onChange={set('new_password')} hint="At least 8 characters with a letter and a digit." autoComplete="new-password" required />
          <Input label="Confirm new password" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required />
          <div className="row gap"><Button type="submit" loading={busy}>Change password</Button><Button variant="ghost" onClick={revoke}>Sign out everywhere</Button></div>
        </form></Card>
      </div>
    </>
  );
}
