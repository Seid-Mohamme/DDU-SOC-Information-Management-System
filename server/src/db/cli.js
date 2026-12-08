// npm run db:setup | db:migrate | db:seed | db:reset
const env = require('../config/env');
const { migrate } = require('./migrate');
const { tx, query, end } = require('./index');

(async () => {
  const cmd = process.argv[2] || 'setup';
  const seed = async (demo) => { const { seedCore, seedDemo, seedAdminOnly } = require('./seed'); await tx(async (db) => { const ctx = await seedCore(db); if (demo) await seedDemo(db, ctx); else await seedAdminOnly(db, ctx); }); };
  if (cmd === 'reset') {
    if (env.isProd) throw new Error('Refusing to reset a production database');
    await query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); console.log('schema dropped');
  }
  const ran = await migrate(); console.log('migrations applied:', ran.length ? ran.join(', ') : 'none (up to date)');
  if (cmd === 'setup' || cmd === 'reset' || cmd === 'seed') {
    const n = (await query('SELECT count(*)::int n FROM users')).rows[0].n;
    if (n && cmd !== 'seed') console.log('database already has data - skipping seed');
    else { await seed(env.seedDemo); console.log(env.seedDemo ? 'demo data loaded' : 'core data loaded'); }
  }
  await end();
})().catch((e) => { console.error(e); process.exit(1); });
