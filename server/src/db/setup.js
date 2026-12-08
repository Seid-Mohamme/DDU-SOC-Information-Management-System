const crypto = require('crypto');
const env = require('../config/env');
const { getPool, tx, one } = require('./index');
const { migrate, isEmpty } = require('./migrate');

let ready = null;
/** Memoised per process/cold start. Takes a Postgres advisory lock so parallel cold starts cannot double-seed. */
function ensureReady() {
  if (!ready) {
    ready = (async () => {
      if (!env.autoSetup) return;
      const client = await getPool().connect();
      try {
        await client.query('SELECT pg_advisory_lock(727272)');
        await migrate();
        if (await isEmpty()) {
          const { seedCore, seedDemo, seedAdminOnly } = require('./seed');
          await tx(async (db) => {
            const ctx = await seedCore(db);
            if (env.seedDemo) await seedDemo(db, ctx); else await seedAdminOnly(db, ctx);
          });
          console.log(env.seedDemo ? '[setup] database created and demo data loaded' : '[setup] database created (no demo data)');
        }
      } finally {
        try { await client.query('SELECT pg_advisory_unlock(727272)'); } catch (_) { /* ignore */ }
        client.release();
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
module.exports = { ensureReady };
