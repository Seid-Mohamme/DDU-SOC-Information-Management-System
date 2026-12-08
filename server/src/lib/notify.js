const { db } = require('../db');

/**
 * Create in-app notifications (NTF-01..04). dedupeKey makes delivery idempotent per user (NTF-08).
 * Users who switched off in-app delivery for an event type are skipped unless the alert is mandatory (NTF-09).
 */
async function notify(dbx, userIds, n) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return 0;
  const r = await (dbx || db).query(
    `INSERT INTO notifications(user_id, event_type, title, message, link, source_type, source_id, is_mandatory, dedupe_key)
     SELECT u, $2, $3, $4, $5, $6, $7, $8, $9 FROM unnest($1::int[]) AS u
      WHERE $8 OR NOT EXISTS (SELECT 1 FROM notification_preferences np WHERE np.user_id = u AND np.event_type = $2 AND np.in_app = false)
     ON CONFLICT DO NOTHING`,
    [ids, n.type, n.title, n.message || null, n.link || null, n.sourceType || null, n.sourceId || null, !!n.mandatory, n.dedupeKey || null]);
  return r.rowCount;
}
module.exports = { notify };
