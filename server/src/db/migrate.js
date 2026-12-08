const { query, one, tx } = require('./index');
const initSql = require('./schema.generated');

// Append new migrations here (never edit an applied one).
const MIGRATIONS = [{ id: '001_init', sql: initSql }];

async function migrate() {
  await query('CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const applied = new Set((await query('SELECT id FROM schema_migrations')).rows.map((r) => r.id));
  const ran = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    await tx(async (db) => {
      await db.query(m.sql);
      await db.query('INSERT INTO schema_migrations(id) VALUES ($1)', [m.id]);
    });
    ran.push(m.id);
  }
  return ran;
}

async function isEmpty() {
  const r = await one("SELECT to_regclass('public.users') AS t");
  if (!r || !r.t) return true;
  const c = await one('SELECT count(*)::int AS n FROM users');
  return c.n === 0;
}

module.exports = { migrate, isEmpty };
