// Spins up the real Express app on an ephemeral port against a real PostgreSQL database.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || 'postgres://ddu:ddu@localhost:5432/socmis_test';
process.env.JWT_SECRET = 'test-secret';
const http = require('http');

async function boot() {
  const { query, end } = require('../src/db');
  await query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const { ensureReady } = require('../src/db/setup');
  await ensureReady();
  const app = require('../src/app');
  const server = http.createServer(app); await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = async (method, path, { token, body, raw } = {}) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (raw) return r;
    let json = null; try { json = await r.json(); } catch (_) { /* empty */ }
    return { status: r.status, body: json };
  };
  const login = async (u, p = 'Demo@12345') => (await call('POST', '/auth/login', { body: { username: u, password: p } })).body.token;
  return { call, login, close: async () => { await new Promise((r) => server.close(r)); await end(); } };
}
module.exports = { boot };
