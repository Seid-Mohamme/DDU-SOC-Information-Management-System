import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { Alert, Button, Input } from '../components/ui';
import { errText } from '../utils';

export default function Login() {
  const { login } = useAuth(); const nav = useNavigate(); const loc = useLocation();
  const [username, setU] = useState(''); const [password, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await login(username, password); nav(loc.state?.from || '/', { replace: true }); }
    catch (x) { setErr(errText(x)); } finally { setBusy(false); }
  };
  return (
    <div className="login-wrap">
      <div className="login-art">
        <p className="muted" style={{ color: '#bcd3e4' }}>Dire Dawa University · Institute of Technology</p>
        <h1>School of Computing management system</h1>
        <p>Course offerings, class schedules, workload, examinations, letters, tasks, meetings and decisions in one place.</p>
      </div>
      <div className="login-form">
        <form onSubmit={submit} className="stack">
          <h2>Sign in</h2>
          {err && <Alert tone="error">{err}</Alert>}
          <Input label="Username" value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" autoFocus required />
          <Input label="Password" type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
          <Button type="submit" loading={busy}>Sign in</Button>
          <div className="demo-box">Demo data only. Try <code>admin</code>, <code>dean</code>, <code>head.it</code> or <code>instructor.a</code> with the demo password from your setup (default <code>Demo@12345</code>).</div>
        </form>
      </div>
    </div>
  );
}
