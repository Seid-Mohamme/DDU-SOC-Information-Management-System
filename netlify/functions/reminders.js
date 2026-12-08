// Netlify scheduled function: runs the reminder sweep daily (schedule set in netlify.toml)
const { runReminders } = require('../../server/src/jobs/reminders');
const { ensureReady } = require('../../server/src/db/setup');

exports.handler = async () => {
  await ensureReady();
  const r = await runReminders();
  return { statusCode: 200, body: JSON.stringify(r) };
};
