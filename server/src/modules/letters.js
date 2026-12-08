const router = require('express').Router();
const { z, ah, body, pageParams, meta, id, optId, priority, isoDateTime, dateStr } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, assertCan, unitInboxUsers, usersWithPerm } = require('../lib/permissions');
const { letterVisibleSql, inboxUnits } = require('../lib/access');
const { notify } = require('../lib/notify');
const { letterReference } = require('../lib/refno');
const { createTask, onBehalfOf } = require('../lib/tasks');
const { getSettings } = require('../lib/settings');
const { createDocument } = require('./documents');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');

const arr = (xs) => `ARRAY[${[...new Set(xs)].map(Number).filter(Number.isInteger).join(',')}]::int[]`;
const DONE = "('Response Submitted','Approved','Completed','Archived')";

const LIST = `SELECT l.*, COALESCE(se.full_name,su.username) AS sender_name, sd.name AS sender_unit_name,
   (SELECT count(*)::int FROM letter_recipients r WHERE r.letter_id=l.id) AS recipient_count,
   (SELECT count(*)::int FROM letter_recipients r WHERE r.letter_id=l.id AND r.recipient_status IN ('Completed','Archived')) AS completed_count,
   (SELECT count(*)::int FROM letter_recipients r WHERE r.letter_id=l.id AND r.recipient_status IN ('Acknowledged','Assigned','In Progress','Response Submitted','Returned','Approved','Completed','Archived')) AS acknowledged_count,
   (SELECT min(r.due_at) FROM letter_recipients r WHERE r.letter_id=l.id AND r.response_required AND r.recipient_status NOT IN ${DONE}) AS next_due_at,
   COALESCE((SELECT json_agg(json_build_object('id', r.id, 'name', COALESCE(ru.username, rd.name), 'unit', rd.name, 'status', r.recipient_status) ORDER BY r.id) FROM letter_recipients r LEFT JOIN departments rd ON rd.id=r.recipient_unit_id
        LEFT JOIN users ru ON ru.id=r.recipient_user_id WHERE r.letter_id=l.id), '[]') AS recipients
   FROM letters l JOIN users su ON su.id=l.sender_user_id LEFT JOIN employees se ON se.user_id=l.sender_user_id LEFT JOIN departments sd ON sd.id=l.sender_unit_id`;

// Visibility is enforced per record (letterVisibleSql); instructors/staff can see letters addressed to them by name.

async function movement(db, req, m) {
  await db.query(`INSERT INTO letter_movements(letter_id,recipient_id,from_user_id,to_user_id,from_unit_id,to_unit_id,action,note,acting_delegation_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [m.letter_id, m.recipient_id || null, m.from_user_id === undefined ? req.user.id : m.from_user_id, m.to_user_id || null, m.from_unit_id || null, m.to_unit_id || null, m.action, m.note || null, req.actingDelegationId || null]);
}
async function loadLetter(req, lid) {
  const l = await one(`${LIST} WHERE l.id=$1 AND ${letterVisibleSql(req, 'l')}`, [lid]);
  if (!l) throw notFound('Letter not found'); return l;
}
const sendersOf = (l) => [l.sender_user_id, l.on_behalf_of];
const isSender = (req, l) => l.sender_user_id === req.user.id || l.on_behalf_of === req.user.id;
async function isRecipientActor(req, r) {
  if ([r.recipient_user_id, r.current_holder_user_id].includes(req.user.id)) return true;
  if (inboxUnits(req.auth).some((u) => u === r.recipient_unit_id || u === r.current_holder_unit_id)) return true;
  return !!(await one("SELECT 1 FROM tasks t JOIN task_assignments ta ON ta.task_id=t.id WHERE t.source_recipient_id=$1 AND ta.status='Active' AND ta.user_id=$2", [r.id, req.user.id]));
}
async function isReviewer(req, l) { return isSender(req, l) || (can(req.auth, 'letter.review') && can(req.auth, 'letter.view_all')); }
async function loadRecipient(lid, rid) {
  const r = await one('SELECT * FROM letter_recipients WHERE id=$1 AND letter_id=$2', [rid, lid]); if (!r) throw notFound('Recipient not found'); return r;
}
async function recipientUsers(db, r) { return r.recipient_user_id ? [r.recipient_user_id] : unitInboxUsers(db, r.recipient_unit_id); }
async function refreshLetterStatus(db, lid) {
  const s = await db.rows('SELECT recipient_status FROM letter_recipients WHERE letter_id=$1', [lid]);
  if (s.length && s.every((x) => ['Completed', 'Archived'].includes(x.recipient_status))) await db.query("UPDATE letters SET status='Completed', updated_at=now() WHERE id=$1 AND status='Sent'", [lid]);
}

// ------------------------------------------------------------------ lists (OBT-09/10)
const listHandler = ah(async (req, res) => {
  const p = pageParams(req.query, 25); const U = req.user.id; const s = await getSettings();
  const w = [letterVisibleSql(req, 'l')]; const prm = [];
  const mineRecipient = `(r.recipient_user_id=${U} OR r.current_holder_user_id=${U} OR r.recipient_unit_id = ANY(${arr(inboxUnits(req.auth))}) OR r.current_holder_unit_id = ANY(${arr(inboxUnits(req.auth))}))`;
  const box = req.query.box || 'all';
  if (box === 'inbox') w.push(`l.status<>'Draft' AND EXISTS (SELECT 1 FROM letter_recipients r WHERE r.letter_id=l.id AND ${mineRecipient})`);
  if (box === 'outbox') w.push(`(l.sender_user_id=${U} OR l.on_behalf_of=${U}) AND l.status<>'Draft'`);
  if (box === 'drafts') w.push(`l.status='Draft' AND l.sender_user_id=${U}`);
  if (box === 'archived') w.push(`l.status='Archived'`);
  if (box === 'pending') w.push(`l.status='Sent' AND EXISTS (SELECT 1 FROM letter_recipients r WHERE r.letter_id=l.id AND r.response_required AND r.recipient_status NOT IN ${DONE})`);
  if (box === 'overdue') w.push(`l.status='Sent' AND EXISTS (SELECT 1 FROM letter_recipients r WHERE r.letter_id=l.id AND r.response_required AND r.recipient_status NOT IN ${DONE} AND r.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now())`);
  if (box === 'all' || box === 'inbox' || box === 'outbox' || box === 'pending' || box === 'overdue') { if (box !== 'drafts' && !req.query.status) w.push(box === 'all' ? "l.status <> 'Archived'" : 'TRUE'); }
  if (req.query.status) { prm.push(req.query.status); w.push(`l.status=$${prm.length}`); }
  if (req.query.recipient_status) { prm.push(req.query.recipient_status); w.push(`EXISTS (SELECT 1 FROM letter_recipients r WHERE r.letter_id=l.id AND r.recipient_status=$${prm.length})`); }
  if (req.query.priority) { prm.push(req.query.priority); w.push(`l.priority=$${prm.length}`); }
  if (req.query.direction) { prm.push(req.query.direction); w.push(`l.direction=$${prm.length}`); }
  if (req.query.q) { prm.push(`%${req.query.q}%`); w.push(`(l.subject ILIKE $${prm.length} OR l.reference_no ILIKE $${prm.length})`); }
  const total = (await one(`SELECT count(*)::int n FROM letters l WHERE ${w.join(' AND ')}`, prm)).n;
  const data = await rows(`${LIST} WHERE ${w.join(' AND ')} ORDER BY COALESCE(l.sent_at, l.created_at) DESC, l.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm);
  res.json({ data, meta: meta(p, total) });
});
router.get('/', listHandler);
router.get('/overdue', (req, res, next) => { req.query.box = 'overdue'; listHandler(req, res, next); });
router.get('/pending-response', (req, res, next) => { req.query.box = 'pending'; listHandler(req, res, next); });

// ------------------------------------------------------------------ create / draft (OBT-01..03)
const recipientSchema = z.object({ unit_id: optId, user_id: optId, response_required: z.boolean().default(false), due_at: isoDateTime.optional().nullable() })
  .refine((r) => r.unit_id || r.user_id, 'Each recipient needs an office/department or a named user');
const letterSchema = z.object({
  letter_type: z.enum(['Letter', 'Memo', 'Circular', 'Request', 'Assignment', 'Response', 'Notice']).default('Letter'),
  direction: z.enum(['incoming', 'outgoing', 'internal']).default('outgoing'),
  subject: z.string().min(3).max(300), body: z.string().max(20000).optional().nullable(), category: z.string().default('General'),
  priority: priority.default('Normal'), confidentiality: z.enum(['general', 'restricted', 'confidential']).default('general'),
  issue_date: dateStr.optional().nullable(), received_date: dateStr.optional().nullable(), external_party: z.string().optional().nullable(),
  parent_letter_id: optId, template_id: optId, recipients: z.array(recipientSchema).min(1).max(50) });

async function checkTemplate(db, tid) {
  if (!tid) return;
  const t = await db.one('SELECT approval_status FROM document_templates WHERE id=$1', [tid]);
  if (!t || t.approval_status !== 'Approved') throw badRequest('Only approved templates can be used for official issue');
}
async function writeRecipients(db, lid, list) {
  await db.query('DELETE FROM letter_recipients WHERE letter_id=$1', [lid]);
  for (const r of list) await db.query('INSERT INTO letter_recipients(letter_id,recipient_unit_id,recipient_user_id,response_required,due_at) VALUES ($1,$2,$3,$4,$5)', [lid, r.unit_id || null, r.user_id || null, r.response_required, r.due_at || null]);
}
router.post('/', requirePerm('letter.create'), ah(async (req, res) => {
  const d = body(req, letterSchema);
  if (d.direction === 'incoming' && !d.external_party) throw badRequest('Incoming letters need the sending party');
  if (d.parent_letter_id && !(await one(`SELECT 1 FROM letters l WHERE l.id=$1 AND ${letterVisibleSql(req, 'l')}`, [d.parent_letter_id]))) throw badRequest('Parent letter not found');
  const out = await tx(async (db) => {
    await checkTemplate(db, d.template_id);
    const l = await db.one(`INSERT INTO letters(letter_type,direction,subject,body,category,priority,confidentiality,sender_user_id,sender_unit_id,on_behalf_of,external_party,issue_date,received_date,parent_letter_id,template_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [d.letter_type, d.direction, d.subject, d.body || null, d.category, d.priority, d.confidentiality, req.user.id, req.employee ? req.employee.department_id : null, onBehalfOf(req),
        d.external_party || null, d.issue_date || null, d.received_date || null, d.parent_letter_id || null, d.template_id || null]);
    await writeRecipients(db, l.id, d.recipients);
    await audit(req, 'letter.create', 'letter', l.id, null, { subject: d.subject, recipients: d.recipients.length }, db);
    return l;
  });
  res.status(201).json(out);
}));
router.put('/:id', requirePerm('letter.create'), ah(async (req, res) => {
  const l = await loadLetter(req, req.params.id);
  if (l.status !== 'Draft') throw conflict('Sent letters are immutable; send a follow-up or response instead');
  if (!isSender(req, l)) throw forbidden();
  const d = body(req, letterSchema.partial());
  await tx(async (db) => {
    const m = { ...l, ...d };
    await checkTemplate(db, d.template_id);
    await db.query(`UPDATE letters SET letter_type=$2,direction=$3,subject=$4,body=$5,category=$6,priority=$7,confidentiality=$8,issue_date=$9,received_date=$10,external_party=$11,template_id=$12,updated_at=now() WHERE id=$1`,
      [l.id, m.letter_type, m.direction, m.subject, m.body, m.category, m.priority, m.confidentiality, m.issue_date || null, m.received_date || null, m.external_party || null, m.template_id || null]);
    if (d.recipients) await writeRecipients(db, l.id, d.recipients);
    await audit(req, 'letter.update_draft', 'letter', l.id, null, { subject: m.subject }, db);
  });
  res.json(await loadLetter(req, l.id));
}));
router.delete('/:id', requirePerm('letter.create'), ah(async (req, res) => {
  const l = await loadLetter(req, req.params.id);
  if (l.status !== 'Draft' || !isSender(req, l)) throw conflict('Only your own drafts can be deleted; official correspondence is archived, never deleted');
  await tx(async (db) => { await db.query('DELETE FROM letters WHERE id=$1', [l.id]); await audit(req, 'letter.delete_draft', 'letter', l.id, { subject: l.subject }, null, db); });
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ send (registers a reference no. and dispatches)
router.post('/:id/send', requirePerm('letter.create'), ah(async (req, res) => {
  const l = await loadLetter(req, req.params.id);
  if (!isSender(req, l)) throw forbidden();
  if (l.status !== 'Draft') throw conflict('This letter has already been sent');
  const recips = await rows('SELECT * FROM letter_recipients WHERE letter_id=$1', [l.id]);
  if (!recips.length) throw badRequest('Select at least one recipient');
  if (recips.some((r) => r.response_required && !r.due_at)) throw badRequest('A response deadline is required for recipients that must respond (OBT-03)');
  await tx(async (db) => {
    const office = req.employee && req.employee.department_code ? undefined : undefined;
    const ref = await letterReference(db, { officeCode: office, letterType: l.letter_type, direction: l.direction });
    await db.query("UPDATE letters SET reference_no=$2, status='Sent', sent_at=now(), issue_date=COALESCE(issue_date,current_date), updated_at=now() WHERE id=$1", [l.id, ref]);
    await movement(db, req, { letter_id: l.id, action: 'registered', note: `Reference ${ref}`, from_unit_id: l.sender_unit_id });
    for (const r of recips) {
      await db.query(`UPDATE letter_recipients SET recipient_status='Delivered', delivered_at=now(), current_holder_user_id=$2, current_holder_unit_id=$3, next_action=$4 WHERE id=$1`,
        [r.id, r.recipient_user_id || null, r.recipient_unit_id || null, r.response_required ? 'Acknowledge receipt and respond' : 'Acknowledge receipt']);
      await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: 'sent', to_user_id: r.recipient_user_id, to_unit_id: r.recipient_unit_id, from_unit_id: l.sender_unit_id });
      await notify(db, await recipientUsers(db, r), { type: 'letter.received', title: `New letter: ${l.subject}`, message: `${ref}${r.due_at ? ` - respond by ${new Date(r.due_at).toISOString().slice(0, 10)}` : ''}`, link: `/letters/${l.id}`,
        sourceType: 'letter', sourceId: l.id, mandatory: true, dedupeKey: `letter.received:${l.id}:${r.id}` });
    }
    await audit(req, 'letter.send', 'letter', l.id, { status: 'Draft' }, { status: 'Sent', reference_no: ref, recipients: recips.length }, db);
  });
  res.json(await loadLetter(req, l.id));
}));

// ------------------------------------------------------------------ detail & tracking
async function tracking(l, s) {
  const recips = await rows(`SELECT r.*, COALESCE(ru.username, '') AS recipient_username, COALESCE(re.full_name, ru.username) AS recipient_user_name, rd.name AS unit_name,
      COALESCE(he.full_name, hu.username) AS holder_name, hd.name AS holder_unit_name,
      (r.response_required AND r.recipient_status NOT IN ${DONE} AND r.due_at IS NOT NULL AND r.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now()) AS is_overdue,
      EXTRACT(EPOCH FROM (COALESCE(r.response_submitted_at, r.completed_at, now()) - COALESCE(r.delivered_at, l.created_at)))/3600 AS elapsed_hours,
      COALESCE((SELECT json_agg(json_build_object('id', t.id, 'task_ref', t.task_ref, 'status', t.status, 'title', t.title, 'due_at', t.due_at)) FROM tasks t WHERE t.source_recipient_id=r.id), '[]') AS tasks
      FROM letter_recipients r JOIN letters l ON l.id=r.letter_id LEFT JOIN users ru ON ru.id=r.recipient_user_id LEFT JOIN employees re ON re.user_id=r.recipient_user_id LEFT JOIN departments rd ON rd.id=r.recipient_unit_id
      LEFT JOIN users hu ON hu.id=r.current_holder_user_id LEFT JOIN employees he ON he.user_id=r.current_holder_user_id LEFT JOIN departments hd ON hd.id=r.current_holder_unit_id
      WHERE r.letter_id=$1 ORDER BY r.id`, [l.id]);
  const moves = await rows(`SELECT m.*, COALESCE(fe.full_name, fu.username) AS from_name, COALESCE(te.full_name, tu.username) AS to_name, fd.name AS from_unit_name, td.name AS to_unit_name
      FROM letter_movements m LEFT JOIN users fu ON fu.id=m.from_user_id LEFT JOIN employees fe ON fe.user_id=m.from_user_id LEFT JOIN users tu ON tu.id=m.to_user_id LEFT JOIN employees te ON te.user_id=m.to_user_id
      LEFT JOIN departments fd ON fd.id=m.from_unit_id LEFT JOIN departments td ON td.id=m.to_unit_id WHERE m.letter_id=$1 ORDER BY m.action_at, m.id`, [l.id]);
  return { recipients: recips, movements: moves };
}
router.get('/:id', ah(async (req, res) => {
  const l = await loadLetter(req, req.params.id); const s = await getSettings();
  const tr = await tracking(l, s);
  const responses = await rows(`SELECT lr.*, COALESCE(e.full_name,u.username) AS submitted_by_name, COALESCE(re.full_name, ru.username) AS reviewed_by_name FROM letter_responses lr JOIN users u ON u.id=lr.submitted_by LEFT JOIN employees e ON e.user_id=lr.submitted_by
      LEFT JOIN users ru ON ru.id=lr.reviewed_by LEFT JOIN employees re ON re.user_id=lr.reviewed_by WHERE lr.original_letter_id=$1 ORDER BY lr.submitted_at, lr.id`, [l.id]);
  const attachments = await rows(`SELECT la.id, la.attachment_type, d.id AS document_id, d.title, v.original_name, v.size_bytes, v.mime_type FROM letter_attachments la JOIN documents d ON d.id=la.document_id
      JOIN document_versions v ON v.document_id=d.id AND v.version=d.current_version WHERE la.letter_id=$1 ORDER BY la.id`, [l.id]);
  const parent = l.parent_letter_id ? await one(`SELECT id, reference_no, subject FROM letters x WHERE x.id=$1 AND ${letterVisibleSql(req, 'x')}`, [l.parent_letter_id]) : null;
  const mineRecips = []; for (const r of tr.recipients) if (await isRecipientActor(req, r)) mineRecips.push(r.id);
  res.json({ ...l, ...tr, responses, attachments, parent, my_recipient_ids: mineRecips, is_sender: isSender(req, l), can_review: await isReviewer(req, l) });
}));
router.get('/:id/tracking', ah(async (req, res) => {
  const l = await loadLetter(req, req.params.id); const tr = await tracking(l, await getSettings());
  res.json({ letter_id: l.id, reference_no: l.reference_no, status: l.status, ...tr });
}));

// ------------------------------------------------------------------ recipient actions
router.post('/:id/receive', ah(async (req, res) => {
  const d = body(req, z.object({ recipient_id: id }));
  const l = await loadLetter(req, req.params.id); const r = await loadRecipient(l.id, d.recipient_id);
  if (!(await isRecipientActor(req, r))) throw forbidden();
  if (r.recipient_status !== 'Delivered') return res.json({ ok: true, unchanged: true });
  await tx(async (db) => {
    await db.query("UPDATE letter_recipients SET recipient_status='Received', received_at=now() WHERE id=$1", [r.id]);
    await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: 'received', to_unit_id: r.recipient_unit_id });
  });
  res.json({ ok: true });
}));
router.post('/:id/acknowledge', ah(async (req, res) => {
  const d = body(req, z.object({ recipient_id: id, note: z.string().optional() }));
  const l = await loadLetter(req, req.params.id); const r = await loadRecipient(l.id, d.recipient_id);
  if (!(await isRecipientActor(req, r))) throw forbidden();
  if (!['Delivered', 'Received'].includes(r.recipient_status)) throw conflict(`Recipient is already ${r.recipient_status}`);
  await tx(async (db) => {
    await db.query("UPDATE letter_recipients SET recipient_status='Acknowledged', received_at=COALESCE(received_at,now()), acknowledged_at=now(), next_action=$2 WHERE id=$1", [r.id, r.response_required ? 'Assign action and submit response' : 'Close when verified']);
    await db.query('INSERT INTO letter_acknowledgments(recipient_id,acknowledged_by,note) VALUES ($1,$2,$3)', [r.id, req.user.id, d.note || null]);
    await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: 'acknowledged', note: d.note, to_unit_id: r.recipient_unit_id });
    await audit(req, 'letter.acknowledge', 'letter', l.id, null, { recipient_id: r.id }, db);
    await notify(db, sendersOf(l), { type: 'letter.acknowledged', title: `Receipt acknowledged: ${l.reference_no}`, link: `/letters/${l.id}`, sourceType: 'letter', sourceId: l.id });
  });
  res.json({ ok: true });
}));
// OBT-08: action-required letters create linked tasks (acknowledgment is NOT completion)
router.post('/:id/recipients/:rid/assign', requirePerm('letter.respond'), ah(async (req, res) => {
  const d = body(req, z.object({ assignees: z.array(z.object({ user_id: optId, unit_id: optId })).min(1), title: z.string().min(3).optional(), description: z.string().optional(), expected_output: z.string().optional(),
    due_at: isoDateTime.optional(), priority: priority.optional() }));
  const l = await loadLetter(req, req.params.id); const r = await loadRecipient(l.id, req.params.rid);
  if (!(await isRecipientActor(req, r))) throw forbidden('Only the receiving office can assign action');
  if (['Response Submitted', 'Approved', 'Completed', 'Archived'].includes(r.recipient_status)) throw conflict('This item is no longer open for assignment');
  const t = await tx(async (db) => {
    const task = await createTask(req, db, { title: d.title || `Action on ${l.reference_no}: ${l.subject}`, description: d.description || l.subject, expected_output: d.expected_output || 'Report / response to the originating office',
      priority: d.priority || l.priority, due_at: d.due_at || r.due_at, source_type: 'letter', source_id: l.id, source_recipient_id: r.id, assignees: d.assignees });
    const firstUser = d.assignees.find((a) => a.user_id);
    await db.query("UPDATE letter_recipients SET recipient_status='Assigned', received_at=COALESCE(received_at,now()), current_holder_user_id=COALESCE($2,current_holder_user_id), next_action='Complete assigned task and submit response' WHERE id=$1", [r.id, firstUser ? firstUser.user_id : null]);
    await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: 'assigned', to_user_id: firstUser ? firstUser.user_id : null, note: `Task ${task.task_ref}` });
    return task;
  });
  res.status(201).json(t);
}));
router.post('/:id/recipients/:rid/responses', ah(async (req, res) => {
  const d = body(req, z.object({ body: z.string().min(5).max(20000), file_name: z.string().optional(), file_base64: z.string().optional() }));
  const l = await loadLetter(req, req.params.id); const r = await loadRecipient(l.id, req.params.rid);
  if (!(await isRecipientActor(req, r))) throw forbidden();
  if (!['Delivered', 'Received', 'Acknowledged', 'Assigned', 'In Progress', 'Returned'].includes(r.recipient_status)) throw conflict(`A response cannot be submitted while the recipient is ${r.recipient_status}`);
  const s = await getSettings();
  const out = await tx(async (db) => {
    const it = (await db.one('SELECT count(*)::int n FROM letter_responses WHERE recipient_id=$1', [r.id])).n + 1;
    const resp = await db.one('INSERT INTO letter_responses(original_letter_id,recipient_id,response_ref,iteration,body,submitted_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [l.id, r.id, `${l.reference_no}/R${it}`, it, d.body, req.user.id]);
    if (d.file_base64) {
      const doc = await createDocument(req, db, { title: `Response ${resp.response_ref}`, category: 'Letter response', access_scope: l.confidentiality, linked_type: 'letter', linked_id: l.id, file_name: d.file_name || 'response.pdf', file_base64: d.file_base64 }, s.max_upload_mb);
      await db.query("INSERT INTO letter_attachments(letter_id,document_id,attachment_type) VALUES ($1,$2,'response')", [l.id, doc.id]);
    }
    await db.query("UPDATE letter_recipients SET recipient_status='Response Submitted', response_submitted_at=now(), current_holder_user_id=$2, current_holder_unit_id=$3, next_action='Awaiting review by originating office' WHERE id=$1", [r.id, l.sender_user_id, l.sender_unit_id]);
    await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: it > 1 ? 'response_resubmitted' : 'response_submitted', to_user_id: l.sender_user_id, to_unit_id: l.sender_unit_id, note: resp.response_ref });
    await audit(req, 'letter.response_submit', 'letter', l.id, null, { response_ref: resp.response_ref }, db);
    await notify(db, sendersOf(l), { type: 'letter.response_submitted', title: `Response submitted: ${l.reference_no}`, message: resp.response_ref, link: `/letters/${l.id}`, sourceType: 'letter', sourceId: l.id, mandatory: true });
    return resp;
  });
  res.status(201).json(out);
}));
router.post('/responses/:rid/review', ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['approve', 'return']), comments: z.string().optional() }));
  if (d.decision === 'return' && !d.comments) throw badRequest('Explain what must be corrected');
  const resp = await one('SELECT * FROM letter_responses WHERE id=$1', [req.params.rid]); if (!resp) throw notFound();
  const l = await loadLetter(req, resp.original_letter_id);
  if (!(await isReviewer(req, l))) throw forbidden('Only the originating office or an authorized reviewer can review responses');
  if (resp.status !== 'Submitted') throw conflict('This response has already been reviewed');
  const r = await loadRecipient(l.id, resp.recipient_id);
  await tx(async (db) => {
    const st = d.decision === 'approve' ? 'Approved' : 'Returned';
    await db.query('UPDATE letter_responses SET status=$2, reviewed_by=$3, reviewed_at=now(), review_comment=$4 WHERE id=$1', [resp.id, st, req.user.id, d.comments || null]);
    await db.query('UPDATE letter_recipients SET recipient_status=$2, current_holder_user_id=$3, current_holder_unit_id=$4, next_action=$5 WHERE id=$1',
      [r.id, st, d.decision === 'approve' ? l.sender_user_id : r.recipient_user_id, d.decision === 'approve' ? l.sender_unit_id : r.recipient_unit_id, d.decision === 'approve' ? 'Verify and close' : 'Correct and resubmit response']);
    await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: d.decision === 'approve' ? 'response_approved' : 'response_returned', note: d.comments, to_unit_id: r.recipient_unit_id });
    await audit(req, `letter.response_${d.decision}`, 'letter', l.id, null, { response_id: resp.id, comments: d.comments }, db);
    await notify(db, [...await recipientUsers(db, r), resp.submitted_by], { type: `letter.response_${st.toLowerCase()}`, title: `Response ${st.toLowerCase()}: ${l.reference_no}`, message: d.comments, link: `/letters/${l.id}`, sourceType: 'letter', sourceId: l.id, mandatory: true });
  });
  res.json({ ok: true });
}));
// BR-02: completion is a distinct, verified step
router.post('/:id/recipients/:rid/complete', ah(async (req, res) => {
  const d = body(req, z.object({ note: z.string().optional() }));
  const l = await loadLetter(req, req.params.id); const r = await loadRecipient(l.id, req.params.rid);
  if (!(await isReviewer(req, l))) throw forbidden();
  const ok = r.recipient_status === 'Approved' || (!r.response_required && ['Acknowledged', 'Assigned', 'In Progress'].includes(r.recipient_status));
  if (!ok) throw conflict(r.response_required ? 'The response must be approved before the business item can be completed' : 'Receipt must be acknowledged first');
  const open = await one("SELECT count(*)::int n FROM tasks WHERE source_recipient_id=$1 AND status NOT IN ('Completed','Cancelled','Rejected')", [r.id]);
  if (open.n) throw conflict(`${open.n} linked task(s) are still open`);
  await tx(async (db) => {
    await db.query("UPDATE letter_recipients SET recipient_status='Completed', completed_at=now(), next_action=NULL WHERE id=$1", [r.id]);
    await movement(db, req, { letter_id: l.id, recipient_id: r.id, action: 'completed', note: d.note });
    await refreshLetterStatus(db, l.id);
    await audit(req, 'letter.complete', 'letter', l.id, null, { recipient_id: r.id }, db);
    await notify(db, await recipientUsers(db, r), { type: 'letter.completed', title: `Business item closed: ${l.reference_no}`, link: `/letters/${l.id}`, sourceType: 'letter', sourceId: l.id });
  });
  res.json(await loadLetter(req, l.id));
}));
router.post('/:id/forward', requirePerm('letter.respond'), ah(async (req, res) => {
  const d = body(req, z.object({ recipient_id: id, to_unit_id: optId, to_user_id: optId, note: z.string().optional(), due_at: isoDateTime.optional() }).refine((x) => x.to_unit_id || x.to_user_id, 'Choose where to forward'));
  const l = await loadLetter(req, req.params.id); const r = await loadRecipient(l.id, d.recipient_id);
  if (!(await isRecipientActor(req, r))) throw forbidden();
  if (['Completed', 'Archived'].includes(r.recipient_status) || l.status === 'Draft') throw conflict('This item cannot be forwarded');
  const nr = await tx(async (db) => {
    const n = await db.one(`INSERT INTO letter_recipients(letter_id,recipient_unit_id,recipient_user_id,response_required,due_at,recipient_status,current_holder_user_id,current_holder_unit_id,forwarded_from_id,delivered_at,next_action)
       VALUES ($1,$2,$3,$4,$5,'Delivered',$3,$2,$6,now(),'Acknowledge receipt') RETURNING *`, [l.id, d.to_unit_id || null, d.to_user_id || null, r.response_required, d.due_at || r.due_at, r.id]);
    await db.query("UPDATE letter_recipients SET next_action=$2 WHERE id=$1", [r.id, 'Forwarded; awaiting forwarded party']);
    await movement(db, req, { letter_id: l.id, recipient_id: n.id, action: 'forwarded', to_user_id: d.to_user_id, to_unit_id: d.to_unit_id, from_unit_id: r.recipient_unit_id, note: d.note });
    await audit(req, 'letter.forward', 'letter', l.id, null, { from: r.id, to_unit: d.to_unit_id, to_user: d.to_user_id }, db);
    await notify(db, await recipientUsers(db, n), { type: 'letter.received', title: `Forwarded letter: ${l.subject}`, message: d.note, link: `/letters/${l.id}`, sourceType: 'letter', sourceId: l.id, mandatory: true, dedupeKey: `letter.received:${l.id}:${n.id}` });
    return n;
  });
  res.status(201).json(nr);
}));
router.post('/:id/archive', ah(async (req, res) => {
  const l = await loadLetter(req, req.params.id);
  if (!(await isReviewer(req, l))) throw forbidden();
  if (l.status !== 'Completed') throw conflict('Only completed correspondence can be archived');
  await tx(async (db) => {
    await db.query("UPDATE letters SET status='Archived', updated_at=now() WHERE id=$1", [l.id]);
    await db.query("UPDATE letter_recipients SET recipient_status='Archived' WHERE letter_id=$1 AND recipient_status='Completed'", [l.id]);
    await movement(db, req, { letter_id: l.id, action: 'archived' });
    await audit(req, 'letter.archive', 'letter', l.id, { status: 'Completed' }, { status: 'Archived' }, db);
  });
  res.json({ ok: true });
}));
router.post('/:id/attachments', ah(async (req, res) => {
  const d = body(req, z.object({ title: z.string().min(2).optional(), file_name: z.string().min(3), file_base64: z.string().min(10) }));
  const l = await loadLetter(req, req.params.id); const s = await getSettings();
  const out = await tx(async (db) => {
    const doc = await createDocument(req, db, { title: d.title || d.file_name, category: 'Letter attachment', access_scope: l.confidentiality, linked_type: 'letter', linked_id: l.id, file_name: d.file_name, file_base64: d.file_base64 }, s.max_upload_mb);
    await db.query("INSERT INTO letter_attachments(letter_id,document_id,attachment_type) VALUES ($1,$2,'attachment')", [l.id, doc.id]);
    return doc;
  });
  res.status(201).json(out);
}));
module.exports = router;
