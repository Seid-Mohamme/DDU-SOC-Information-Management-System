const { db } = require('../db');

/** Append an audit record (AUD-01). Pass a tx client as `dbx` to commit atomically with the business change. */
async function audit(req, action, entityType, entityId, before, after, dbx = db) {
  const actor = req && req.user ? req.user.id : null;
  const ip = req && (req.headers?.['x-forwarded-for'] || req.ip || null);
  await dbx.query(
    `INSERT INTO audit_logs(actor_id, acting_delegation_id, action, entity_type, entity_id, before_json, after_json, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [actor, (req && req.actingDelegationId) || null, action, entityType || null, entityId == null ? null : String(entityId),
      before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after),
      ip ? String(ip).split(',')[0].trim() : null]);
}

/** Generic workflow history row (status_history). */
async function history(req, dbx, entityType, entityId, from, to, note) {
  await dbx.query(
    `INSERT INTO status_history(entity_type, entity_id, from_status, to_status, actor_id, acting_delegation_id, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [entityType, entityId, from, to, req?.user?.id || null, req?.actingDelegationId || null, note || null]);
}
module.exports = { audit, history };
