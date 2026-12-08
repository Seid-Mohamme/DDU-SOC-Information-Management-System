// Record-level visibility rules (IAM-03, OBT-12, BR-17). All interpolated values are server-side integers.
const { one } = require('../db');
const { can, unitsFor } = require('./permissions');

const arr = (xs) => `ARRAY[${[...new Set(xs)].map(Number).filter(Number.isInteger).join(',')}]::int[]`;
/** units for which the user acts as office/department inbox holder (letter.receive) */
const inboxUnits = (auth) => (can(auth, 'letter.receive') ? [...auth.unitIds] : []);
const scopedUnits = (auth, ...perms) => { const out = []; for (const p of perms) { const u = unitsFor(auth, p); if (u && u.length) out.push(...u); } return out; };

/** letters: Draft = sender only; general = any office holder; restricted = involved + school oversight; confidential = involved + confidential holders */
function letterVisibleSql(req, a = 'l') {
  const U = Number(req.user.id); const auth = req.auth; const iu = inboxUnits(auth);
  const viewAll = can(auth, 'letter.view_all'), conf = can(auth, 'letter.confidential'), receiver = can(auth, 'letter.receive');
  const involved = `EXISTS (SELECT 1 FROM letter_recipients r WHERE r.letter_id=${a}.id AND (r.recipient_user_id=${U} OR r.current_holder_user_id=${U} OR r.recipient_unit_id = ANY(${arr(iu)}) OR r.current_holder_unit_id = ANY(${arr(iu)})))
     OR EXISTS (SELECT 1 FROM tasks t JOIN task_assignments ta ON ta.task_id=t.id WHERE t.source_type='letter' AND t.source_id=${a}.id AND (ta.user_id=${U} OR ta.unit_id = ANY(${arr(iu)})))`;
  const parts = [`${a}.sender_user_id=${U}`, `${a}.on_behalf_of=${U}`, `(${a}.status<>'Draft' AND (${involved}))`];
  if (receiver) parts.push(`(${a}.status<>'Draft' AND ${a}.confidentiality='general')`);
  if (viewAll) parts.push(`(${a}.status<>'Draft' AND ${a}.confidentiality<>'confidential')`);
  if (conf) parts.push(`(${a}.status<>'Draft')`);
  return `(${parts.join(' OR ')})`;
}
function taskVisibleSql(req, a = 't') {
  const U = Number(req.user.id); const auth = req.auth; const iu = inboxUnits(auth);
  const deptUnits = scopedUnits(auth, 'task.assign', 'task.review');
  const parts = [`${a}.created_by=${U}`, `${a}.accountable_user_id=${U}`, `${a}.on_behalf_of=${U}`,
    `EXISTS (SELECT 1 FROM task_assignments ta WHERE ta.task_id=${a}.id AND (ta.user_id=${U} OR ta.unit_id = ANY(${arr(iu)})))`];
  if (can(auth, 'task.view_all')) parts.push('TRUE');
  if (deptUnits.length) parts.push(`EXISTS (SELECT 1 FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id WHERE ta.task_id=${a}.id AND (ta.unit_id = ANY(${arr(deptUnits)}) OR e.department_id = ANY(${arr(deptUnits)})))`);
  return `(${parts.join(' OR ')})`;
}
function meetingVisibleSql(req, a = 'm') {
  const U = Number(req.user.id); const auth = req.auth;
  const parts = [`${a}.organizer_id=${U}`, `EXISTS (SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=${a}.id AND mp.user_id=${U})`];
  if (can(auth, 'decision.view_all')) parts.push('TRUE');
  const du = scopedUnits(auth, 'meeting.manage');
  if (du.length) parts.push(`${a}.department_id = ANY(${arr(du)})`);
  return `(${parts.join(' OR ')})`;
}
function decisionVisibleSql(req, a = 'd') {
  const U = Number(req.user.id); const auth = req.auth; const iu = inboxUnits(auth);
  const parts = [`${a}.created_by=${U}`, `${a}.accountable_user_id=${U}`, `${a}.responsible_unit_id = ANY(${arr(iu)})`,
    `EXISTS (SELECT 1 FROM decision_owners o WHERE o.decision_id=${a}.id AND (o.user_id=${U} OR o.unit_id = ANY(${arr(iu)})))`,
    `(${a}.source_meeting_id IS NOT NULL AND EXISTS (SELECT 1 FROM meetings m WHERE m.id=${a}.source_meeting_id AND ${meetingVisibleSql(req, 'm')}))`];
  if (can(auth, 'decision.view_all')) parts.push('TRUE');
  const du = scopedUnits(auth, 'decision.manage', 'decision.review');
  if (du.length) parts.push(`${a}.responsible_unit_id = ANY(${arr(du)})`);
  return `(${parts.join(' OR ')})`;
}
const TABLES = { letter: ['letters', 'l', letterVisibleSql], task: ['tasks', 't', taskVisibleSql], meeting: ['meetings', 'm', meetingVisibleSql], decision: ['decisions', 'd', decisionVisibleSql] };
async function canSee(req, type, idv) {
  const t = TABLES[type]; if (!t) return false;
  return !!(await one(`SELECT 1 FROM ${t[0]} ${t[1]} WHERE ${t[1]}.id=$1 AND ${t[2](req, t[1])}`, [idv]));
}
module.exports = { letterVisibleSql, taskVisibleSql, meetingVisibleSql, decisionVisibleSql, canSee, inboxUnits };
