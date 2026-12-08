const router = require('express').Router();
const { z, ah, body, pageParams, meta, id, optId, priority, isoDateTime, dateStr } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit, history } = require('../lib/audit');
const { can, assertCan, unitsFor } = require('../lib/permissions');
const { taskVisibleSql, inboxUnits, canSee } = require('../lib/access');
const { notify } = require('../lib/notify');
const { createTask, assigneeUsers } = require('../lib/tasks');
const { getSettings } = require('../lib/settings');
const { createDocument } = require('./documents');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');

const arr = (xs) => `ARRAY[${[...new Set(xs)].map(Number).filter(Number.isInteger).join(',')}]::int[]`;
const OPEN = "('Pending','In Progress','Returned')";

const LIST = (grace) => `SELECT t.*, (t.status IN ${OPEN} AND t.due_at IS NOT NULL AND t.due_at + make_interval(hours => ${Number(grace) || 0}) < now()) AS is_overdue,
   COALESCE(e.full_name,u.username) AS created_by_name,
   COALESCE((SELECT json_agg(json_build_object('id', ta.id, 'user_id', ta.user_id, 'unit_id', ta.unit_id, 'name', COALESCE(ae.full_name, au.username, d.name), 'status', ta.status)) FROM task_assignments ta
      LEFT JOIN users au ON au.id=ta.user_id LEFT JOIN employees ae ON ae.user_id=ta.user_id LEFT JOIN departments d ON d.id=ta.unit_id WHERE ta.task_id=t.id), '[]') AS assignees,
   (SELECT l.reference_no FROM letters l WHERE t.source_type='letter' AND l.id=t.source_id) AS source_reference
   FROM tasks t LEFT JOIN users u ON u.id=t.created_by LEFT JOIN employees e ON e.user_id=t.created_by`;

const isAssignee = (req, tid) => one(`SELECT 1 FROM task_assignments ta WHERE ta.task_id=$1 AND ta.status='Active' AND (ta.user_id=$2 OR ta.unit_id = ANY(${arr(inboxUnits(req.auth))}))`, [tid, req.user.id]);
async function isReviewer(req, t) {
  if ([t.created_by, t.accountable_user_id, t.on_behalf_of].includes(req.user.id)) return true;
  const units = unitsFor(req.auth, 'task.review');
  if (units === null && req.auth.perms.has('task.review')) return true;
  if (units && units.length) return !!(await one(`SELECT 1 FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id WHERE ta.task_id=$1 AND (ta.unit_id = ANY(${arr(units)}) OR e.department_id = ANY(${arr(units)}))`, [t.id]));
  return false;
}

router.get('/', ah(async (req, res) => {
  const p = pageParams(req.query, 30); const s = await getSettings(); const U = req.user.id;
  const w = [taskVisibleSql(req)]; const prm = [];
  const box = req.query.box || 'all';
  if (box === 'mine') w.push(`EXISTS (SELECT 1 FROM task_assignments ta WHERE ta.task_id=t.id AND ta.status='Active' AND (ta.user_id=${U} OR ta.unit_id = ANY(${arr(inboxUnits(req.auth))})))`);
  if (box === 'by_me') w.push(`(t.created_by=${U} OR t.on_behalf_of=${U} OR t.accountable_user_id=${U})`);
  if (box === 'pending_review') w.push(`t.status='Submitted'`);
  if (box === 'overdue') w.push(`t.status IN ${OPEN} AND t.due_at IS NOT NULL AND t.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now()`);
  if (box === 'completed') w.push(`t.status='Completed'`);
  if (box === 'open') w.push(`t.status IN ${OPEN}`);
  if (box === 'department') {
    const du = [...(unitsFor(req.auth, 'task.assign') || []), ...(unitsFor(req.auth, 'task.review') || [])];
    if (du.length) w.push(`EXISTS (SELECT 1 FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id WHERE ta.task_id=t.id AND (ta.unit_id = ANY(${arr(du)}) OR e.department_id = ANY(${arr(du)})))`);
  }
  if (req.query.status) { prm.push(req.query.status); w.push(`t.status=$${prm.length}`); }
  if (req.query.priority) { prm.push(req.query.priority); w.push(`t.priority=$${prm.length}`); }
  if (req.query.source_type && req.query.source_id) { prm.push(req.query.source_type, req.query.source_id); w.push(`t.source_type=$${prm.length - 1} AND t.source_id=$${prm.length}`); }
  if (req.query.q) { prm.push(`%${req.query.q}%`); w.push(`(t.title ILIKE $${prm.length} OR t.task_ref ILIKE $${prm.length})`); }
  const total = (await one(`SELECT count(*)::int n FROM tasks t WHERE ${w.join(' AND ')}`, prm)).n;
  const data = await rows(`${LIST(s.grace_hours)} WHERE ${w.join(' AND ')} ORDER BY (t.status IN ${OPEN}) DESC, t.due_at NULLS LAST, t.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm);
  res.json({ data, meta: meta(p, total) });
}));

const assigneeSchema = z.object({ user_id: optId, unit_id: optId }).refine((a) => a.user_id || a.unit_id, 'Assignee needs a user or unit');
const createSchema = z.object({ title: z.string().min(3).max(300), description: z.string().optional().nullable(), expected_output: z.string().optional().nullable(), priority: priority.default('Normal'),
  start_date: dateStr.optional().nullable(), due_at: isoDateTime.optional().nullable(), source_type: z.enum(['letter', 'meeting', 'decision', 'request']).optional(), source_id: optId,
  source_recipient_id: optId, accountable_user_id: optId, assignees: z.array(assigneeSchema).min(1) });
router.post('/', requirePerm('task.create'), ah(async (req, res) => {
  const d = body(req, createSchema);
  if (d.source_type && d.source_type !== 'request') { if (!d.source_id || !(await canSee(req, d.source_type, d.source_id))) throw forbidden('You cannot create tasks from that record'); }
  if (d.start_date && d.due_at && new Date(d.due_at) < new Date(d.start_date)) throw badRequest('Deadline cannot be before the start date');
  const t = await tx((db) => createTask(req, db, d));
  res.status(201).json(t);
}));

async function loadTask(req, tid) {
  const s = await getSettings();
  const t = await one(`${LIST(s.grace_hours)} WHERE t.id=$1 AND ${taskVisibleSql(req)}`, [tid]);
  if (!t) throw notFound(); return t;
}
router.get('/:id', ah(async (req, res) => {
  const t = await loadTask(req, req.params.id);
  const updates = await rows(`SELECT tu.*, COALESCE(e.full_name,u.username) AS user_name, dv.original_name FROM task_updates tu JOIN users u ON u.id=tu.user_id LEFT JOIN employees e ON e.user_id=tu.user_id
      LEFT JOIN document_versions dv ON dv.document_id=tu.document_id AND dv.version=(SELECT current_version FROM documents WHERE id=tu.document_id) WHERE tu.task_id=$1 ORDER BY tu.created_at, tu.id`, [t.id]);
  const reviews = await rows(`SELECT tr.*, COALESCE(e.full_name,u.username) AS reviewer_name FROM task_reviews tr JOIN users u ON u.id=tr.reviewer_id LEFT JOIN employees e ON e.user_id=tr.reviewer_id WHERE tr.task_id=$1 ORDER BY tr.reviewed_at, tr.id`, [t.id]);
  const assignee = !!(await isAssignee(req, t.id)); const reviewer = await isReviewer(req, t);
  const onBehalf = t.on_behalf_of ? (await one('SELECT COALESCE(e.full_name,u.username) AS n FROM users u LEFT JOIN employees e ON e.user_id=u.id WHERE u.id=$1', [t.on_behalf_of])).n : null;
  const accountable = t.accountable_user_id ? (await one('SELECT COALESCE(e.full_name,u.username) AS n FROM users u LEFT JOIN employees e ON e.user_id=u.id WHERE u.id=$1', [t.accountable_user_id])).n : null;
  res.json({ ...t, updates, reviews, on_behalf_of_name: onBehalf, accountable_name: accountable, can_update: assignee && ['Pending', 'In Progress', 'Returned'].includes(t.status), can_review: reviewer && ['Submitted'].includes(t.status),
    can_assign: reviewer || can(req.auth, 'task.assign'), can_cancel: reviewer && !['Completed', 'Cancelled', 'Rejected'].includes(t.status) });
}));

router.post('/:id/assign', requirePerm('task.assign'), ah(async (req, res) => {
  const d = body(req, z.object({ assignees: z.array(assigneeSchema).min(1), replace: z.boolean().default(false), note: z.string().optional() }));
  const t = await loadTask(req, req.params.id);
  if (!(await isReviewer(req, t)) && !can(req.auth, 'task.assign')) throw forbidden();
  if (['Completed', 'Cancelled', 'Rejected'].includes(t.status)) throw conflict('This task is closed');
  await tx(async (db) => {
    if (d.replace) await db.query("UPDATE task_assignments SET status='Reassigned' WHERE task_id=$1 AND status='Active'", [t.id]);
    for (const a of d.assignees) {
      await db.query('INSERT INTO task_assignments(task_id,unit_id,user_id,assigned_by) VALUES ($1,$2,$3,$4)', [t.id, a.unit_id || null, a.user_id || null, req.user.id]);
      await notify(db, await assigneeUsers(db, a), { type: d.replace ? 'task.reassigned' : 'task.assigned', title: `Task ${d.replace ? 'reassigned' : 'assigned'}: ${t.title}`, link: `/tasks/${t.id}`, sourceType: 'task', sourceId: t.id });
    }
    if (t.status === 'Returned' && d.replace) await db.query("UPDATE tasks SET status='Pending', updated_at=now() WHERE id=$1", [t.id]);
    await audit(req, d.replace ? 'task.reassign' : 'task.assign', 'task', t.id, null, { assignees: d.assignees, note: d.note }, db);
  });
  res.json(await loadTask(req, t.id));
}));

router.post('/:id/updates', ah(async (req, res) => {
  const d = body(req, z.object({ progress: z.coerce.number().int().min(0).max(100).optional(), comment: z.string().max(4000).optional(), submit: z.boolean().default(false),
    file_name: z.string().optional(), file_base64: z.string().optional() }));
  const t = await loadTask(req, req.params.id);
  if (!(await isAssignee(req, t.id))) throw forbidden('Only an assignee can report progress');
  if (!['Pending', 'In Progress', 'Returned'].includes(t.status)) throw conflict(`A task in status ${t.status} cannot be updated`);
  if (!d.comment && d.progress === undefined && !d.file_base64 && !d.submit) throw badRequest('Add a comment, progress or evidence');
  const s = await getSettings();
  const out = await tx(async (db) => {
    let docId = null;
    if (d.file_base64) { const doc = await createDocument(req, db, { title: `Evidence - ${t.task_ref}`, category: 'Task evidence', access_scope: 'restricted', linked_type: 'task', linked_id: t.id, file_name: d.file_name || 'evidence.pdf', file_base64: d.file_base64 }, s.max_upload_mb); docId = doc.id; }
    const progress = d.submit ? 100 : d.progress ?? null;
    const u = await db.one('INSERT INTO task_updates(task_id,user_id,progress,comment,document_id,is_submission) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [t.id, req.user.id, progress, d.comment || null, docId, d.submit]);
    const to = d.submit ? 'Submitted' : 'In Progress';
    await db.query('UPDATE tasks SET status=$2, updated_at=now() WHERE id=$1', [t.id, to]);
    await history(req, db, 'task', t.id, t.status, to, d.comment);
    if (t.source_type === 'letter' && t.source_recipient_id) // OBT-06: letter recipient moves to In Progress on first action
      await db.query("UPDATE letter_recipients SET recipient_status='In Progress', next_action='Submit response' WHERE id=$1 AND recipient_status IN ('Acknowledged','Assigned','Received','Delivered')", [t.source_recipient_id]);
    await audit(req, d.submit ? 'task.submit' : 'task.update', 'task', t.id, { status: t.status }, { status: to, progress }, db);
    if (d.submit) await notify(db, [t.created_by, t.accountable_user_id, t.on_behalf_of], { type: 'task.submitted', title: `Task submitted for review: ${t.title}`, link: `/tasks/${t.id}`, sourceType: 'task', sourceId: t.id });
    return u;
  });
  res.status(201).json(out);
}));

router.post('/:id/review', ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['accepted', 'completed', 'returned', 'rejected']), comments: z.string().optional() }));
  if (['returned', 'rejected'].includes(d.decision) && !d.comments) throw badRequest('Comments are required when returning or rejecting');
  const t = await loadTask(req, req.params.id);
  if (!(await isReviewer(req, t))) throw forbidden('Only the task owner or an authorized reviewer can review');
  if (t.status !== 'Submitted') throw conflict('Only submitted tasks can be reviewed');
  const to = { accepted: 'Completed', completed: 'Completed', returned: 'Returned', rejected: 'Rejected' }[d.decision];
  await tx(async (db) => {
    await db.query('INSERT INTO task_reviews(task_id,reviewer_id,decision,comments) VALUES ($1,$2,$3,$4)', [t.id, req.user.id, d.decision, d.comments || null]);
    await db.query('UPDATE tasks SET status=$2, completed_at=CASE WHEN $2=\'Completed\' THEN now() ELSE completed_at END, updated_at=now() WHERE id=$1', [t.id, to]);
    await history(req, db, 'task', t.id, t.status, to, d.comments);
    await audit(req, `task.review.${d.decision}`, 'task', t.id, { status: t.status }, { status: to }, db);
    const users = []; for (const a of t.assignees) users.push(...await assigneeUsers(db, a));
    await notify(db, users, { type: 'task.reviewed', title: `Task ${to.toLowerCase()}: ${t.title}`, message: d.comments, link: `/tasks/${t.id}`, sourceType: 'task', sourceId: t.id });
  });
  res.json(await loadTask(req, t.id));
}));
// TSK-07: tasks are never hard-deleted; cancellation keeps full history
router.post('/:id/cancel', ah(async (req, res) => {
  const d = body(req, z.object({ reason: z.string().min(3) }));
  const t = await loadTask(req, req.params.id);
  if (!(await isReviewer(req, t))) throw forbidden();
  if (['Completed', 'Cancelled', 'Rejected'].includes(t.status)) throw conflict('This task is already closed');
  await tx(async (db) => {
    await db.query("UPDATE tasks SET status='Cancelled', updated_at=now() WHERE id=$1", [t.id]);
    await history(req, db, 'task', t.id, t.status, 'Cancelled', d.reason);
    await audit(req, 'task.cancel', 'task', t.id, { status: t.status }, { reason: d.reason }, db);
    const users = []; for (const a of t.assignees) users.push(...await assigneeUsers(db, a));
    await notify(db, users, { type: 'task.cancelled', title: `Task cancelled: ${t.title}`, message: d.reason, link: `/tasks/${t.id}`, sourceType: 'task', sourceId: t.id });
  });
  res.json(await loadTask(req, t.id));
}));
module.exports = router;
