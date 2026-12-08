const router = require('express').Router();
const { z, ah, body, pageParams, meta } = require('../lib/util');
const { rows, one, query } = require('../db');
const { audit } = require('../lib/audit');
const { notFound } = require('../lib/errors');

router.get('/', ah(async (req, res) => {
  const p = pageParams(req.query, 30);
  const where = ['user_id = $1']; const params = [req.user.id];
  if (req.query.unread === '1') where.push('read_at IS NULL');
  const total = (await one(`SELECT count(*)::int n FROM notifications WHERE ${where.join(' AND ')}`, params)).n;
  const data = await rows(`SELECT * FROM notifications WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, params);
  const unread = (await one('SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id])).n;
  res.json({ data, meta: { ...meta(p, total), unread } });
}));
router.get('/count', ah(async (req, res) => {
  res.json({ unread: (await one('SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id])).n });
}));
router.post('/read-all', ah(async (req, res) => {
  await query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
}));
router.patch('/:id/read', ah(async (req, res) => {
  const r = await one('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.id]);
  if (!r) throw notFound();
  res.json(r);
}));
router.get('/preferences', ah(async (req, res) => {
  res.json(await rows('SELECT event_type, in_app, email FROM notification_preferences WHERE user_id=$1', [req.user.id]));
}));
router.put('/preferences', ah(async (req, res) => {
  const { event_type, in_app, email } = body(req, z.object({ event_type: z.string().min(1), in_app: z.boolean(), email: z.boolean().default(false) }));
  await query(`INSERT INTO notification_preferences(user_id,event_type,in_app,email) VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id,event_type) DO UPDATE SET in_app=$3, email=$4`, [req.user.id, event_type, in_app, email]);
  await audit(req, 'notification.preference', 'user', req.user.id, null, { event_type, in_app, email });
  res.json({ ok: true, note: 'Mandatory institutional alerts are always delivered.' });
}));
module.exports = router;
