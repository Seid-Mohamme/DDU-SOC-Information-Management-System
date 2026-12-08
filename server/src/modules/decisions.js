const router = require('express').Router();
const { z, ah, body, pageParams, meta, id, optId, isoDateTime } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, assertCan, unitsFor, unitInboxUsers } = require('../lib/permissions');
const { decisionVisibleSql, meetingVisibleSql, canSee, inboxUnits } = require('../lib/access');
const { notify } = require('../lib/notify');
const { simpleRef } = require('../lib/refno');
const { createTask, assigneeUsers } = require('../lib/tasks');
const { getSettings } = require('../lib/settings');
const { createDocument } = require('./documents');
const { notFound, badRequest, conflict, forbidden } = require('../lib/errors');

const arr = (xs) => `ARRAY[${[...new Set(xs)].map(Number).filter(Number.isInteger).join(',')}]::int[]`;
const OPEN = "('Active','In Progress','Returned')";
const LIST = (g) => `SELECT d.*, (d.status IN ${OPEN} AND d.due_at IS NOT NULL AND d.due_at + make_interval(hours => ${Number(g) || 0}) < now()) AS is_overdue,
  GREATEST(0, EXTRACT(DAY FROM now() - d.created_at))::int AS age_days, un.name AS responsible_unit_name, COALESCE(ae.full_name, au.username) AS accountable_name, m.meeting_ref, m.title AS meeting_title
  FROM decisions d LEFT JOIN departments un ON un.id=d.responsible_unit_id LEFT JOIN users au ON au.id=d.accountable_user_id LEFT JOIN employees ae ON ae.user_id=d.accountable_user_id LEFT JOIN meetings m ON m.id=d.source_meeting_id`;

router.get('/', ah(async (req, res) => {
  const p = pageParams(req.query, 30); const s = await getSettings(); const w = [decisionVisibleSql(req, 'd')]; const prm = [];
  if (req.query.status) { prm.push(req.query.status); w.push(`d.status=$${prm.length}`); }
  if (req.query.unit_id) { prm.push(req.query.unit_id); w.push(`d.responsible_unit_id=$${prm.length}`); }
  if (req.query.overdue === '1') w.push(`d.status IN ${OPEN} AND d.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now()`);
  if (req.query.mine === '1') w.push(`(d.accountable_user_id=${req.user.id} OR EXISTS (SELECT 1 FROM decision_owners o WHERE o.decision_id=d.id AND (o.user_id=${req.user.id} OR o.unit_id = ANY(${arr(inboxUnits(req.auth))}))))`);
  if (req.query.q) { prm.push(`%${req.query.q}%`); w.push(`(d.title ILIKE $${prm.length} OR d.decision_ref ILIKE $${prm.length})`); }
  const total = (await one(`SELECT count(*)::int n FROM decisions d WHERE ${w.join(' AND ')}`, prm)).n;
  res.json({ data: await rows(`${LIST(s.grace_hours)} WHERE ${w.join(' AND ')} ORDER BY d.due_at NULLS LAST, d.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm), meta: meta(p, total) });
}));

const ownerSchema = z.object({ unit_id: optId, user_id: optId, responsibility: z.string().optional() }).refine((o) => o.unit_id || o.user_id, 'Owner needs a unit or a user');
const dSchema = z.object({ title: z.string().min(3).max(300), description: z.string().optional().nullable(), resolution_id: optId, responsible_unit_id: optId, accountable_user_id: optId,
  due_at: isoDateTime.optional().nullable(), is_informational: z.boolean().default(false), owners: z.array(ownerSchema).default([]), create_tasks: z.boolean().default(false) });

async function createDecision(req, meetingId, d) {
  // BR-12 / DEC-02: actionable decisions need an accountable owner and due date
  if (!d.is_informational) {
    if (!d.accountable_user_id) throw badRequest('An accountable owner is required unless the decision is informational');
    if (!d.due_at) throw badRequest('A due date is required unless the decision is informational');
  }
  return tx(async (db) => {
    if (meetingId && d.resolution_id) { const r = await db.one('SELECT 1 FROM meeting_resolutions WHERE id=$1 AND meeting_id=$2', [d.resolution_id, meetingId]); if (!r) throw badRequest('Resolution does not belong to this meeting'); }
    const ref = await simpleRef(db, 'SOC-DEC');
    const dec = await db.one(`INSERT INTO decisions(decision_ref,source_meeting_id,resolution_id,title,description,responsible_unit_id,accountable_user_id,due_at,status,is_informational,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [ref, meetingId || null, d.resolution_id || null, d.title, d.description || null, d.responsible_unit_id || null, d.accountable_user_id || null, d.due_at || null,
      d.is_informational ? 'Informational' : 'Active', d.is_informational, req.user.id]);
    const owners = [...d.owners]; if (d.accountable_user_id && !owners.some((o) => o.user_id === d.accountable_user_id)) owners.push({ user_id: d.accountable_user_id, responsibility: 'Accountable owner' });
    if (d.responsible_unit_id && !owners.some((o) => o.unit_id === d.responsible_unit_id)) owners.push({ unit_id: d.responsible_unit_id, responsibility: 'Responsible unit' });
    for (const o of owners) {
      await db.query('INSERT INTO decision_owners(decision_id,unit_id,user_id,responsibility) VALUES ($1,$2,$3,$4)', [dec.id, o.unit_id || null, o.user_id || null, o.responsibility || null]);
      await notify(db, await assigneeUsers(db, o), { type: 'decision.assigned', title: `Decision assigned: ${dec.title}`, message: dec.due_at ? `Due ${new Date(dec.due_at).toISOString().slice(0, 10)}` : null, link: `/decisions/${dec.id}`, sourceType: 'decision', sourceId: dec.id, mandatory: true, dedupeKey: `decision.assigned:${dec.id}:${o.user_id || 'u' + o.unit_id}` });
    }
    if (d.create_tasks && !d.is_informational) { // TSK-01: tasks from decisions keep the source reference
      for (const o of owners.filter((x) => x.responsibility !== 'Accountable owner')) await createTask(req, db, { title: `Implement: ${dec.title}`, description: dec.description, expected_output: 'Progress report with evidence', due_at: dec.due_at, source_type: 'decision', source_id: dec.id, accountable_user_id: dec.accountable_user_id, assignees: [o] });
    }
    await audit(req, 'decision.create', 'decision', dec.id, null, { ref, meeting_id: meetingId }, db);
    return dec;
  });
}
router.post('/', requirePerm('decision.manage'), ah(async (req, res) => {
  const d = body(req, dSchema);
  if (d.responsible_unit_id) assertCan(req, 'decision.manage', d.responsible_unit_id);
  res.status(201).json(await createDecision(req, null, d));
}));
// design endpoint: POST /meetings/:id/decisions (mounted from here as /decisions/from-meeting/:mid and aliased in app)
router.post('/from-meeting/:mid', requirePerm('decision.manage'), ah(async (req, res) => {
  const d = body(req, dSchema);
  const m = await one(`SELECT m.* FROM meetings m WHERE m.id=$1 AND ${meetingVisibleSql(req, 'm')}`, [req.params.mid]); if (!m) throw notFound('Meeting not found');
  if (m.organizer_id !== req.user.id && !can(req.auth, 'decision.view_all')) throw forbidden('Only the meeting organizer can register decisions');
  res.status(201).json(await createDecision(req, m.id, d));
}));

async function load(req, did) {
  const s = await getSettings();
  const d = await one(`${LIST(s.grace_hours)} WHERE d.id=$1 AND ${decisionVisibleSql(req, 'd')}`, [did]); if (!d) throw notFound(); return d;
}
async function isOwner(req, d) {
  return d.accountable_user_id === req.user.id || !!(await one(`SELECT 1 FROM decision_owners o WHERE o.decision_id=$1 AND (o.user_id=$2 OR o.unit_id = ANY(${arr(inboxUnits(req.auth))}))`, [d.id, req.user.id]));
}
async function isReviewer(req, d) {
  if (d.created_by === req.user.id) return true;
  if (!can(req.auth, 'decision.review')) return false;
  return can(req.auth, 'decision.review', d.responsible_unit_id || undefined) || can(req.auth, 'decision.view_all');
}
router.get('/:id', ah(async (req, res) => {
  const d = await load(req, req.params.id);
  const [owners, updates, tasks] = await Promise.all([
    rows(`SELECT o.*, COALESCE(e.full_name,u.username, dp.name) AS name, dp.name AS unit_name FROM decision_owners o LEFT JOIN users u ON u.id=o.user_id LEFT JOIN employees e ON e.user_id=o.user_id LEFT JOIN departments dp ON dp.id=o.unit_id WHERE o.decision_id=$1`, [d.id]),
    rows(`SELECT du.*, COALESCE(e.full_name,u.username) AS user_name, dv.original_name FROM decision_updates du JOIN users u ON u.id=du.user_id LEFT JOIN employees e ON e.user_id=du.user_id LEFT JOIN document_versions dv ON dv.document_id=du.evidence_document_id AND dv.version=(SELECT current_version FROM documents WHERE id=du.evidence_document_id) WHERE du.decision_id=$1 ORDER BY du.created_at, du.id`, [d.id]),
    rows("SELECT id, task_ref, title, status, due_at FROM tasks WHERE source_type='decision' AND source_id=$1 ORDER BY id", [d.id]),
  ]);
  const closer = d.closed_by ? (await one('SELECT COALESCE(e.full_name,u.username) AS n FROM users u LEFT JOIN employees e ON e.user_id=u.id WHERE u.id=$1', [d.closed_by])).n : null;
  res.json({ ...d, owners, updates, tasks, closed_by_name: closer, can_update: (await isOwner(req, d)) && ['Active', 'In Progress', 'Returned'].includes(d.status), can_review: (await isReviewer(req, d)) && d.status === 'Implemented' });
}));
router.post('/:id/updates', ah(async (req, res) => {
  const d = body(req, z.object({ progress: z.coerce.number().int().min(0).max(100), comment: z.string().max(4000).optional(), file_name: z.string().optional(), file_base64: z.string().optional() }));
  const dec = await load(req, req.params.id);
  if (!(await isOwner(req, dec))) throw forbidden('Only decision owners can report progress');
  if (!['Active', 'In Progress', 'Returned'].includes(dec.status)) throw conflict(`A decision in status ${dec.status} cannot be updated`);
  if (d.progress === 100 && !d.file_base64 && !d.comment) throw badRequest('Provide a comment or evidence when reporting full implementation');
  const s = await getSettings();
  await tx(async (db) => {
    let docId = null;
    if (d.file_base64) docId = (await createDocument(req, db, { title: `Evidence - ${dec.decision_ref}`, category: 'Decision evidence', access_scope: 'restricted', linked_type: 'decision', linked_id: dec.id, file_name: d.file_name || 'evidence.pdf', file_base64: d.file_base64 }, s.max_upload_mb)).id;
    await db.query('INSERT INTO decision_updates(decision_id,user_id,progress,comment,evidence_document_id) VALUES ($1,$2,$3,$4,$5)', [dec.id, req.user.id, d.progress, d.comment || null, docId]);
    const to = d.progress >= 100 ? 'Implemented' : 'In Progress';
    await db.query('UPDATE decisions SET progress=$2, status=$3 WHERE id=$1', [dec.id, d.progress, to]);
    await audit(req, 'decision.update', 'decision', dec.id, { status: dec.status, progress: dec.progress }, { status: to, progress: d.progress }, db);
    const sup = [dec.created_by, ...(dec.responsible_unit_id ? await require('../lib/permissions').supervisorsOf(db, dec.responsible_unit_id) : [])];
    await notify(db, sup, { type: 'decision.updated', title: `Decision ${to === 'Implemented' ? 'implemented - verification needed' : 'progress'}: ${dec.title}`, message: `${d.progress}%`, link: `/decisions/${dec.id}`, sourceType: 'decision', sourceId: dec.id });
  });
  res.status(201).json(await load(req, dec.id));
}));
router.post('/:id/close', ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['close', 'return']), comments: z.string().optional() }));
  if (d.decision === 'return' && !d.comments) throw badRequest('Explain what is missing');
  const dec = await load(req, req.params.id);
  if (!(await isReviewer(req, dec))) throw forbidden('Only an authorized reviewer can verify and close decisions');
  if ((await isOwner(req, dec)) && dec.created_by !== req.user.id) throw forbidden('Decision owners cannot verify their own implementation');
  if (dec.status !== 'Implemented') throw conflict('Only decisions reported as implemented can be verified');
  await tx(async (db) => {
    if (d.decision === 'close') await db.query("UPDATE decisions SET status='Closed', closed_by=$2, closed_at=now(), closing_comment=$3 WHERE id=$1", [dec.id, req.user.id, d.comments || null]);
    else await db.query("UPDATE decisions SET status='Returned', progress=LEAST(progress,90), closing_comment=$2 WHERE id=$1", [dec.id, d.comments]);
    await audit(req, `decision.${d.decision}`, 'decision', dec.id, { status: dec.status }, { comments: d.comments }, db);
    const users = []; const owners = await db.rows('SELECT * FROM decision_owners WHERE decision_id=$1', [dec.id]); for (const o of owners) users.push(...await assigneeUsers(db, o));
    await notify(db, users, { type: 'decision.reviewed', title: `Decision ${d.decision === 'close' ? 'verified and closed' : 'returned'}: ${dec.title}`, message: d.comments, link: `/decisions/${dec.id}`, sourceType: 'decision', sourceId: dec.id, mandatory: true });
  });
  res.json(await load(req, dec.id));
}));
module.exports = router;
