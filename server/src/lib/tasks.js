const { simpleRef } = require('./refno');
const { unitInboxUsers } = require('./permissions');
const { notify } = require('./notify');
const { audit } = require('./audit');
const { badRequest } = require('./errors');

/** original accountable office holder when acting under a delegation (DEL-02) */
function onBehalfOf(req) {
  if (!req.actingDelegationId) return null;
  const d = (req.auth.activeDelegations || []).find((x) => x.id === req.actingDelegationId);
  return d ? d.delegator_id : null;
}

/** Resolve assignee users for notification (unit -> its inbox holders). */
async function assigneeUsers(db, a) {
  if (a.user_id) return [a.user_id];
  if (a.unit_id) return unitInboxUsers(db, a.unit_id);
  return [];
}

/**
 * Shared by tasks, letters (OBT-08), meetings/decisions (TSK-01). Runs inside the caller's transaction.
 * t: {title, description, expected_output, priority, start_date, due_at, source_type, source_id, source_recipient_id, accountable_user_id, assignees:[{user_id?,unit_id?}]}
 */
async function createTask(req, db, t) {
  if (!t.title) throw badRequest('Task title is required');
  if (!t.assignees || !t.assignees.length) throw badRequest('At least one assignee is required');
  const ref = await simpleRef(db, 'TASK');
  const row = await db.one(`INSERT INTO tasks(task_ref,title,description,expected_output,priority,start_date,due_at,source_type,source_id,source_recipient_id,created_by,accountable_user_id,on_behalf_of)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [ref, t.title, t.description || null, t.expected_output || null, t.priority || 'Normal', t.start_date || null, t.due_at || null, t.source_type || null, t.source_id || null,
      t.source_recipient_id || null, req.user.id, t.accountable_user_id || onBehalfOf(req) || req.user.id, onBehalfOf(req)]);
  for (const a of t.assignees) {
    await db.query('INSERT INTO task_assignments(task_id,unit_id,user_id,assigned_by) VALUES ($1,$2,$3,$4)', [row.id, a.unit_id || null, a.user_id || null, req.user.id]);
    await notify(db, await assigneeUsers(db, a), { type: 'task.assigned', title: `Task assigned: ${row.title}`, message: t.due_at ? `Due ${new Date(t.due_at).toISOString().slice(0, 10)}` : null,
      link: `/tasks/${row.id}`, sourceType: 'task', sourceId: row.id, dedupeKey: `task.assigned:${row.id}:${a.user_id || 'u' + a.unit_id}` });
  }
  await audit(req, 'task.create', 'task', row.id, null, { task_ref: ref, source: t.source_type ? `${t.source_type}:${t.source_id}` : null }, db);
  return row;
}
module.exports = { createTask, assigneeUsers, onBehalfOf };
