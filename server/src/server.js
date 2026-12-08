const app = require('./app');
const env = require('./config/env');
const { ensureReady } = require('./db/setup');
const { runReminders } = require('./jobs/reminders');

ensureReady().then(() => {
  app.listen(env.port, () => console.log(`SoC-MIS API listening on http://localhost:${env.port}  (env: ${env.nodeEnv})`));
  // Long-running server only (local dev / VPS / Docker): hourly reminder sweep. Serverless uses cron instead.
  setInterval(() => runReminders().then((r) => r.notifications && console.log('[reminders]', r)).catch((e) => console.error('[reminders]', e.message)), 60 * 60 * 1000).unref();
}).catch((e) => { console.error('Startup failed:', e.message); process.exit(1); });
