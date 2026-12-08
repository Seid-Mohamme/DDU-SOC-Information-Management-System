const router = require('express').Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { z, ah, body } = require('../lib/util');
const { one, query } = require('../db');
const { sign, authenticate } = require('../middleware/authenticate');
const { loadAuth } = require('../lib/permissions');
const { audit } = require('../lib/audit');
const { unauthorized, badRequest } = require('../lib/errors');

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'Too many sign-in attempts. Try again later.' } }, validate: false });

const MAX_FAILS = 5, LOCK_MIN = 15;

function profile(auth, unread) {
  return {
    id: auth.user.id, username: auth.user.username, email: auth.user.email,
    must_change_password: auth.user.must_change_password,
    full_name: auth.employee ? auth.employee.full_name : auth.user.username,
    employee: auth.employee, roles: auth.roles,
    permissions: [...auth.perms.keys()],
    unit_ids: [...auth.unitIds],
    delegations: auth.activeDelegations,
    unread_notifications: unread || 0,
  };
}

router.post('/login', loginLimiter, ah(async (req, res) => {
  const { username, password } = body(req, z.object({ username: z.string().min(1), password: z.string().min(1) }));
  const u = await one('SELECT * FROM users WHERE lower(username) = lower($1)', [username.trim()]);
  const fail = async (why) => { await audit({ headers: req.headers, ip: req.ip, user: null }, 'auth.login_failed', 'user', u ? u.id : null, null, { username, why }); throw unauthorized('Invalid username or password'); };
  if (!u) { await bcrypt.compare(password, '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali'); return fail('unknown'); }
  if (!u.is_active) return fail('disabled');
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw unauthorized('Account temporarily locked after repeated failures. Try again later.');
  const ok = await bcrypt.compare(password, u.password_hash);
  if (!ok) {
    const n = u.failed_logins + 1;
    await query('UPDATE users SET failed_logins=$2::int, locked_until = CASE WHEN $2::int >= $3::int THEN now() + make_interval(mins => $4::int) ELSE NULL END WHERE id=$1', [u.id, n, MAX_FAILS, LOCK_MIN]);
    return fail('bad_password');
  }
  await query('UPDATE users SET failed_logins=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [u.id]);
  const auth = await loadAuth(u.id);
  await audit({ headers: req.headers, ip: req.ip, user: { id: u.id } }, 'auth.login', 'user', u.id, null, null);
  res.json({ token: sign(u), user: profile(auth, 0) });
}));

router.get('/me', authenticate, ah(async (req, res) => {
  const c = await one('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  res.json({ user: profile(req.auth, c.n) });
}));

router.post('/logout', authenticate, ah(async (req, res) => {
  await audit(req, 'auth.logout', 'user', req.user.id);
  res.json({ ok: true });
}));

// Revoke every session of the current user (token_version bump) - secure session lifecycle
router.post('/revoke-sessions', authenticate, ah(async (req, res) => {
  const u = await one('UPDATE users SET token_version = token_version + 1 WHERE id=$1 RETURNING id, token_version', [req.user.id]);
  await audit(req, 'auth.revoke_sessions', 'user', req.user.id);
  res.json({ token: sign(u), ok: true });
}));

router.post('/change-password', authenticate, ah(async (req, res) => {
  const { current_password, new_password } = body(req, z.object({
    current_password: z.string().min(1),
    new_password: z.string().min(8, 'At least 8 characters').regex(/[A-Za-z]/, 'Include a letter').regex(/\d/, 'Include a digit'),
  }));
  const u = await one('SELECT * FROM users WHERE id=$1', [req.user.id]);
  if (!(await bcrypt.compare(current_password, u.password_hash))) throw badRequest('Current password is incorrect');
  if (current_password === new_password) throw badRequest('New password must differ from the current one');
  const hash = await bcrypt.hash(new_password, 10);
  const upd = await one('UPDATE users SET password_hash=$2, must_change_password=false, token_version=token_version+1, updated_at=now() WHERE id=$1 RETURNING id, token_version', [u.id, hash]);
  await audit(req, 'auth.change_password', 'user', u.id);
  res.json({ ok: true, token: sign(upd) });
}));

module.exports = router;
module.exports.profile = profile;
