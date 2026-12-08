const { db } = require('../db');
const DEFAULTS = {
  reminder_days_before: 3,        // BR-14 default, configurable
  grace_hours: 0,                 // BR-15 grace period before "overdue"
  escalation_days_after: 2,       // REM-04
  meeting_reminder_hours: 24,     // REM-05
  decision_reminder_days: 3,      // REM-06
  office_code: 'SOC',
  reference_calendar: 'gregorian', // or 'ethiopian'
  delegation_requires_acceptance: true,
  max_upload_mb: 3,
};
async function getSettings(dbx = db) {
  const r = await dbx.rows('SELECT key, value FROM system_settings');
  const out = { ...DEFAULTS };
  r.forEach((x) => { out[x.key] = x.value; });
  return out;
}
module.exports = { DEFAULTS, getSettings };
