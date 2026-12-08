const { Pool, types } = require('pg');
const env = require('../config/env');

// numeric -> JS number, int8 -> number (counts); dates stay strings via explicit casts in queries
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));
types.setTypeParser(1082, (v) => v); // DATE as 'YYYY-MM-DD' (no timezone shifting)
types.setTypeParser(1083, (v) => (v ? v.slice(0, 5) : v)); // TIME as 'HH:MM'

function useSsl(url) {
  if (env.dbSsl !== undefined && env.dbSsl !== '') return ['1', 'true', 'yes'].includes(String(env.dbSsl).toLowerCase());
  return !/localhost|127\.0\.0\.1|@db[:/]/.test(url) && !/sslmode=disable/.test(url);
}

let pool;
function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: env.databaseUrl,
      max: env.dbPoolMax,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: useSsl(env.databaseUrl) ? { rejectUnauthorized: false } : false,
    });
    pool.on('error', (e) => console.error('[pg] idle client error', e.message));
  }
  return pool;
}

const query = (text, params) => getPool().query(text, params);
const rows = async (text, params) => (await query(text, params)).rows;
const one = async (text, params) => (await query(text, params)).rows[0] || null;

/** Run fn inside a transaction. fn receives a client with the same helpers. */
async function tx(fn) {
  const client = await getPool().connect();
  const db = {
    query: (t, p) => client.query(t, p),
    rows: async (t, p) => (await client.query(t, p)).rows,
    one: async (t, p) => (await client.query(t, p)).rows[0] || null,
  };
  try {
    await client.query('BEGIN');
    const out = await fn(db);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

const dbDefault = { query, rows, one };
module.exports = { getPool, query, rows, one, tx, db: dbDefault, end: async () => { if (pool) { await pool.end(); pool = null; } } };
