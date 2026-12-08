const router = require('express').Router();
const { z, ah, body, id, optId, isoDateTime } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, grantFor } = require('../lib/permissions');
const { NON_DELEGABLE, PERMISSIONS } = require('../lib/permissionCatalog');
const { notify } = require('../lib/notify');
const { getSettings } = require('../lib/settings');
const { notFound, badRequest, conflict, forbidden } = require('../lib/errors');

const LIST = `SELECT dg.*, COALESCE(de.full_name, du.username) AS delegator_name, COALESCE(ge.full_name, gu.username) AS delegate_name, dd.name AS scope_department_name
  FROM delegations dg JOIN users du ON du.id=dg.delegator_id LEFT JOIN employees de ON de.user_id=dg.delegator_id JOIN users gu ON gu.id=dg.delegate_id LEFT JOIN employees ge ON ge.user_id=dg.delegate_id
  LEFT JOIN departments dd ON dd.id = NULLIF(dg.scope_json->>'department_id','')::int`;

router.get('/delegable', requirePerm('delegation.create'), ah(async (req, res) => {
  // permissions the user holds through their OWN roles (delegated authority cannot be re-delegated)
  const own = [...req.auth.perms.entries()].filter(([k, gs]) => gs.some((g) => g.delegationId === null) && !NON_DELEGABLE.includes(k)).map(([k, gs]) => ({ key: k, description: PERMISSIONS[k] ? PERMISSIONS[k][0] : k, category: PERMISSIONS[k] ? PERMISSIONS[k][1] : '', school_wide: gs.some((g) => g.all && g.delegationId === null) }));
  res.json(own);
}));
router.get('/', ah(async (req, res) => {
  const U = req.user.id; const box = req.query.box || 'all'; const w = [`(dg.delegator_id=${U} OR dg.delegate_id=${U})`];
  if (box === 'by_me') w.push(`dg.delegator_id=${U}`);
  if (box === 'to_me') w.push(`dg.delegate_id=${U}`);
  if (box === 'active') w.push("dg.status='Active' AND dg.starts_at<=now() AND dg.ends_at>now()");
  if (box === 'history') w.push("dg.status IN ('Revoked','Expired','Declined')");
  res.json(await rows(`${LIST} WHERE ${w.join(' AND ')} ORDER BY dg.created_at DESC`));
}));
router.get('/active', ah(async (req, res) => res.json(await rows(`${LIST} WHERE dg.status='Active' AND dg.starts_at<=now() AND dg.ends_at>now() AND (dg.delegator_id=$1 OR dg.delegate_id=$1) ORDER BY dg.ends_at`, [req.user.id]))));

router.post('/', requirePerm('delegation.create'), ah(async (req, res) => {
  const d = body(req, z.object({ delegate_id: id, permissions: z.array(z.string()).min(1), department_id: optId, starts_at: isoDateTime, ends_at: isoDateTime, reason: z.string().min(3) }));
  if (d.delegate_id === req.user.id) throw badRequest('You cannot delegate to yourself');
  if (new Date(d.ends_at) <= new Date(d.starts_at)) throw badRequest('End must be after start');
  if (new Date(d.ends_at) <= new Date()) throw badRequest('The delegation period has already ended');
  const target = await one('SELECT id, is_active FROM users WHERE id=$1', [d.delegate_id]); if (!target || !target.is_active) throw badRequest('Delegate not found or inactive');
  // DEL-03 / BR-13: permission ceiling = delegator's OWN-role grants; non-delegable list; unit scope inside own scope
  for (const k of d.permissions) {
    if (NON_DELEGABLE.includes(k)) throw badRequest(`${k} cannot be delegated`);
    const g = (req.auth.perms.get(k) || []).filter((x) => x.delegationId === null);
    if (!g.length) throw forbidden(`You do not hold ${k}, so you cannot delegate it`);
    if (d.department_id && !g.some((x) => x.all || x.unit === d.department_id)) throw forbidden(`${k} is outside your own department scope`);
  }
  const s = await getSettings();
  const status = s.delegation_requires_acceptance ? 'Pending' : 'Active';
  const out = await tx(async (db) => {
    const dg = await db.one('INSERT INTO delegations(delegator_id,delegate_id,scope_json,reason,starts_at,ends_at,status,accepted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [req.user.id, d.delegate_id, JSON.stringify({ permissions: d.permissions, department_id: d.department_id || null }), d.reason, d.starts_at, d.ends_at, status, status === 'Active' ? new Date() : null]);
    await audit(req, 'delegation.create', 'delegation', dg.id, null, { delegate_id: d.delegate_id, permissions: d.permissions, department_id: d.department_id }, db);
    await notify(db, [d.delegate_id], { type: 'delegation.created', title: 'Responsibilities delegated to you', message: d.reason, link: '/delegations', sourceType: 'delegation', sourceId: dg.id, mandatory: true });
    return dg;
  });
  res.status(201).json(out);
}));

async function loadMine(req, did) { const d = await one('SELECT * FROM delegations WHERE id=$1 AND (delegator_id=$2 OR delegate_id=$2)', [did, req.user.id]); if (!d) throw notFound(); return d; }
router.post('/:id/accept', ah(async (req, res) => {
  const dg = await loadMine(req, req.params.id); if (dg.delegate_id !== req.user.id) throw forbidden();
  if (dg.status !== 'Pending') throw conflict(`Delegation is ${dg.status}`);
  await tx(async (db) => {
    await db.query("UPDATE delegations SET status='Active', accepted_at=now() WHERE id=$1", [dg.id]);
    await audit(req, 'delegation.accept', 'delegation', dg.id, null, null, db);
    await notify(db, [dg.delegator_id], { type: 'delegation.accepted', title: 'Delegation accepted', link: '/delegations', sourceType: 'delegation', sourceId: dg.id });
  });
  res.json({ ok: true });
}));
router.post('/:id/decline', ah(async (req, res) => {
  const dg = await loadMine(req, req.params.id); if (dg.delegate_id !== req.user.id) throw forbidden();
  if (dg.status !== 'Pending') throw conflict(`Delegation is ${dg.status}`);
  await tx(async (db) => {
    await db.query("UPDATE delegations SET status='Declined' WHERE id=$1", [dg.id]);
    await audit(req, 'delegation.decline', 'delegation', dg.id, null, null, db);
    await notify(db, [dg.delegator_id], { type: 'delegation.declined', title: 'Delegation declined', link: '/delegations', sourceType: 'delegation', sourceId: dg.id });
  });
  res.json({ ok: true });
}));

/** DW 6.4 step 31: open tasks the delegate holds on behalf of the delegator return to the delegator */
async function returnOpenTasks(db, dg) {
  const t = await db.rows(`SELECT DISTINCT t.id FROM tasks t JOIN task_assignments ta ON ta.task_id=t.id AND ta.status='Active' AND ta.user_id=$1
     WHERE t.on_behalf_of=$2 AND t.status IN ('Pending','In Progress','Returned')`, [dg.delegate_id, dg.delegator_id]);
  for (const x of t) {
    await db.query("UPDATE task_assignments SET status='Reassigned' WHERE task_id=$1 AND user_id=$2 AND status='Active'", [x.id, dg.delegate_id]);
    await db.query('INSERT INTO task_assignments(task_id,user_id,assigned_by,delegated_from) VALUES ($1,$2,$2,$3)', [x.id, dg.delegator_id, dg.delegate_id]);
  }
  return t.length;
}
router.post('/:id/revoke', ah(async (req, res) => {
  const dg = await loadMine(req, req.params.id); if (dg.delegator_id !== req.user.id) throw forbidden('Only the delegator can revoke');
  if (!['Pending', 'Active'].includes(dg.status)) throw conflict(`Delegation is already ${dg.status}`);
  await tx(async (db) => {
    await db.query("UPDATE delegations SET status='Revoked', revoked_at=now(), revoked_by=$2 WHERE id=$1", [dg.id, req.user.id]);
    const n = await returnOpenTasks(db, dg);
    await audit(req, 'delegation.revoke', 'delegation', dg.id, null, { tasks_returned: n }, db);
    await notify(db, [dg.delegate_id], { type: 'delegation.revoked', title: 'A delegation to you was revoked', link: '/delegations', sourceType: 'delegation', sourceId: dg.id, mandatory: true });
  });
  res.json({ ok: true });
}));
/** called by the scheduled job: expire finished delegations (DEL-04) */
async function expireDue(db) {
  const due = await db.rows("SELECT * FROM delegations WHERE status IN ('Active','Pending') AND ends_at <= now()");
  for (const dg of due) {
    await db.query("UPDATE delegations SET status='Expired' WHERE id=$1", [dg.id]);
    const n = await returnOpenTasks(db, dg);
    await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,after_json) VALUES (NULL,'delegation.expire','delegation',$1,$2)", [String(dg.id), JSON.stringify({ tasks_returned: n })]);
    await notify(db, [dg.delegator_id, dg.delegate_id], { type: 'delegation.expired', title: 'Delegation period ended', link: '/delegations', sourceType: 'delegation', sourceId: dg.id, dedupeKey: `delegation.expired:${dg.id}` });
  }
  return due.length;
}
module.exports = router;
module.exports.expireDue = expireDue;
