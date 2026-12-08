import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../auth';
import { fmtDate, fmtEC } from '../utils';

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { group: 'Academic work' },
  { to: '/academic', label: 'Academic setup', perm: 'academic.view' },
  { to: '/offerings', label: 'Course offerings', perm: 'offering.view' },
  { to: '/schedule', label: 'Class schedule', perm: 'schedule.view', end: true },
  { to: '/schedule/mine', label: 'My schedule' },
  { to: '/workloads', label: 'Workload', any: ['workload.view_own', 'workload.manage', 'workload.monitor'] },
  { to: '/exams', label: 'Examinations', perm: 'exam.view', end: true },
  { to: '/exams/my-duties', label: 'My duties' },
  { to: '/exams/conflicts', label: 'Invigilation conflicts', any: ['invigilation.monitor', 'invigilation.assign'] },
  { group: 'Office business' },
  { to: '/letters', label: 'Letters' },
  { to: '/tasks', label: 'Tasks' },
  { to: '/meetings', label: 'Meetings' },
  { to: '/decisions', label: 'Decisions' },
  { to: '/delegations', label: 'Delegations' },
  { to: '/documents', label: 'Documents' },
  { group: 'Oversight' },
  { to: '/reports', label: 'Reports', any: ['report.school', 'report.department'] },
  { to: '/admin', label: 'Administration', any: ['users.manage', 'org.manage', 'roles.manage', 'settings.manage', 'audit.view'] },
];

export default function Layout({ children }) {
  const { user, logout, can, canAny } = useAuth();
  const nav = useNavigate(); const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => { setOpen(false); setMenu(false); }, [loc.pathname]);
  const { data: count } = useQuery({ queryKey: ['notif-count'], queryFn: () => api.get('/notifications/count'), refetchInterval: 60000 });
  const unread = count?.unread ?? user.unread_notifications ?? 0;
  const okLink = (n) => (!n.perm || can(n.perm)) && (!n.any || canAny(...n.any));
  const items = [];
  NAV.forEach((n) => { if (n.group) items.push(n); else if (okLink(n)) items.push(n); });
  const visible = items.filter((n, i) => !n.group || (items[i + 1] && !items[i + 1].group));
  const today = new Date();
  const role = user.roles?.[0]?.name || user.roles?.[0]?.role_name || user.roles?.[0];

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <aside className={`side ${open ? 'open' : ''}`}>
        <Link to="/" className="brand"><span className="brand-mark" aria-hidden="true">SoC</span><span><strong>School of Computing</strong><small>Management information system</small></span></Link>
        <nav aria-label="Main">
          {visible.map((n, i) => n.group
            ? <div key={`g${i}`} className="nav-group">{n.group}</div>
            : <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>{n.label}</NavLink>)}
        </nav>
        <div className="side-foot">Dire Dawa University<br />Institute of Technology</div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className="main-col">
        <header className="top">
          <button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setOpen(true)}>☰</button>
          <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 2) nav(`/search?q=${encodeURIComponent(q.trim())}`); }}>
            <input aria-label="Search letters, tasks, meetings, decisions and documents" placeholder="Search letters, tasks, meetings, decisions…" value={q} onChange={(e) => setQ(e.target.value)} />
          </form>
          <div className="today muted small" title="Gregorian and Ethiopian calendar"><span>{fmtDate(today)}</span><span>{fmtEC(today)}</span></div>
          <Link to="/notifications" className="bell" aria-label={`Notifications, ${unread} unread`}>Notifications{unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}</Link>
          <div className="user">
            <button className="user-btn" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <span className="avatar" aria-hidden="true">{(user.full_name || '?').split(' ').map((s) => s[0]).slice(0, 2).join('')}</span>
              <span className="user-name"><strong>{user.full_name}</strong><small>{typeof role === 'string' ? role : ''}</small></span>
            </button>
            {menu && <div className="menu"><Link to="/profile">Profile and security</Link><button onClick={() => logout()}>Sign out</button></div>}
          </div>
        </header>
        <main id="main" className="content">{children}</main>
      </div>
    </div>
  );
}
