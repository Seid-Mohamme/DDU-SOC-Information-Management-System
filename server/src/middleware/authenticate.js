const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { loadAuth } = require('../lib/permissions');
const { unauthorized } = require('../lib/errors');

const sign = (user) => jwt.sign({ sub: user.id, tv: user.token_version }, env.jwtSecret, { expiresIn: env.jwtExpiresIn });

async function authenticate(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) throw unauthorized();
    let payload;
    try { payload = jwt.verify(token, env.jwtSecret); } catch { throw unauthorized('Session expired or invalid'); }
    const auth = await loadAuth(payload.sub);
    if (!auth || !auth.user.is_active || auth.user.token_version !== payload.tv) throw unauthorized('Session expired or account disabled');
    req.auth = auth; req.user = auth.user; req.employee = auth.employee;
    next();
  } catch (e) { next(e); }
}

const { assertCan, canAny } = require('../lib/permissions');
const { forbidden } = require('../lib/errors');
/** Route guard: user needs the permission (any scope). Record-level scope is enforced in handlers. */
const requirePerm = (...keys) => (req, res, next) => {
  try {
    if (!canAny(req.auth, keys)) throw forbidden();
    const k = keys.find((x) => req.auth.perms.has(x));
    assertCan(req, k);
    next();
  } catch (e) { next(e); }
};
module.exports = { authenticate, requirePerm, sign };
