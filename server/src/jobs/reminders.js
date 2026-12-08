// Reminder & escalation engine (NTF-05/06/08, REM-01..06, BR-14/15). Idempotent: safe to run as often as you like.
const { tx, db: pool } = require('../db');
const { notify } = require('../lib/notify');
const { getSettings } = require('../lib/settings');
const { unitInboxUsers, supervisorsOf } = require('../lib/permissions');
const { assigneeUsers } = require('../lib/tasks');
const { expireDue } = require('../modules/delegations');

const DONE = "('Response Submitted','Approved','Completed','Archived')";
const TZ = "'Africa/Addis_Ababa'";

async function fire(db, c, { rule, type, id, users, title, message, link }) {
  const key = `${rule}:${type}:${id}`;
  const ins = await db.one(`INSERT INTO reminder_jobs(source_type,source_id,rule_key,scheduled_at,sent_at,status,idempotency_key) VALUES ($1,$2,$3,now(),now(),'sent',$4)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`, [type, id, rule, key]);
  if (!ins) return false; // already delivered once -> never duplicate (NTF-08)
  const n = await notify(db, users, { type: `reminder.${rule}`, title, message, link, sourceType: type, sourceId: id, mandatory: true, dedupeKey: key });
  c[rule] = (c[rule] || 0) + 1; c.notifications = (c.notifications || 0) + n;
  return true;
}

/** classify an open item relative to its due date. Returns array of rule keys now eligible. */
function dueRules(row, s, nowMs) {
  const due = new Date(row.due_at).getTime(); const day = 86400000; const out = [];
  const grace = (Number(s.grace_hours) || 0) * 3600000;
  if (nowMs < due && nowMs >= due - s.reminder_days_before * day) out.push('REM-01');
  if (row.due_today) out.push('REM-02');
  if (nowMs >= due + grace + day) out.push('REM-03');
  if (nowMs >= due + grace + s.escalation_days_after * day) out.push('REM-04');
  return out;
}

async function runReminders(now = new Date()) {
  const counts = {}; const s = await getSettings(); const nowMs = now.getTime();
  await tx(async (db) => {
    counts.delegations_expired = await expireDue(db);
    const N = now.toISOString();

    // ---- letters: per recipient
    const lr = await db.rows(`SELECT r.id, r.due_at, r.recipient_unit_id, r.recipient_user_id, r.current_holder_user_id, l.id AS letter_id, l.subject, l.reference_no, l.sender_user_id, l.on_behalf_of,
        ((r.due_at AT TIME ZONE ${TZ})::date = ($1::timestamptz AT TIME ZONE ${TZ})::date) AS due_today
      FROM letter_recipients r JOIN letters l ON l.id=r.letter_id WHERE l.status='Sent' AND r.response_required AND r.due_at IS NOT NULL AND r.recipient_status NOT IN ${DONE}`, [N]);
    for (const r of lr) {
      const users = r.recipient_user_id ? [r.recipient_user_id, r.current_holder_user_id] : [...await unitInboxUsers(db, r.recipient_unit_id), r.current_holder_user_id];
      for (const rule of dueRules(r, s, nowMs)) {
        const ds = new Date(r.due_at).toISOString().slice(0, 10);
        const titles = { 'REM-01': `Response due in ${s.reminder_days_before} days: ${r.reference_no}`, 'REM-02': `Response due today: ${r.reference_no}`, 'REM-03': `Response overdue: ${r.reference_no}`, 'REM-04': `Escalation - overdue response: ${r.reference_no}` };
        const targets = rule === 'REM-04' ? [...await supervisorsOf(db, r.recipient_unit_id), r.sender_user_id, r.on_behalf_of] : users;
        await fire(db, counts, { rule, type: 'letter_recipient', id: r.id, users: targets, title: titles[rule], message: `${r.subject} (deadline ${ds})`, link: `/letters/${r.letter_id}` });
      }
    }

    // ---- tasks
    const tk = await db.rows(`SELECT t.id, t.title, t.due_at, t.created_by, t.accountable_user_id,
        ((t.due_at AT TIME ZONE ${TZ})::date = ($1::timestamptz AT TIME ZONE ${TZ})::date) AS due_today
      FROM tasks t WHERE t.status IN ('Pending','In Progress','Returned') AND t.due_at IS NOT NULL`, [N]);
    for (const t of tk) {
      const as = await db.rows("SELECT * FROM task_assignments WHERE task_id=$1 AND status='Active'", [t.id]);
      const users = []; const units = new Set();
      for (const a of as) { users.push(...await assigneeUsers(db, a)); if (a.unit_id) units.add(a.unit_id); }
      for (const rule of dueRules(t, s, nowMs)) {
        const titles = { 'REM-01': `Task due in ${s.reminder_days_before} days: ${t.title}`, 'REM-02': `Task due today: ${t.title}`, 'REM-03': `Task overdue: ${t.title}`, 'REM-04': `Escalation - overdue task: ${t.title}` };
        let targets = users;
        if (rule === 'REM-04') { targets = [t.created_by, t.accountable_user_id]; for (const u of units) targets.push(...await supervisorsOf(db, u)); }
        await fire(db, counts, { rule, type: 'task', id: t.id, users: targets, title: titles[rule], link: `/tasks/${t.id}` });
      }
    }

    // ---- decisions (REM-06)
    const dc = await db.rows(`SELECT d.id, d.title, d.due_at, d.responsible_unit_id, d.created_by, ((d.due_at AT TIME ZONE ${TZ})::date = ($1::timestamptz AT TIME ZONE ${TZ})::date) AS due_today
      FROM decisions d WHERE d.status IN ('Active','In Progress','Returned') AND d.due_at IS NOT NULL AND NOT d.is_informational`, [N]);
    for (const d of dc) {
      const owners = await db.rows('SELECT * FROM decision_owners WHERE decision_id=$1', [d.id]); const users = [];
      for (const o of owners) users.push(...await assigneeUsers(db, o));
      const due = new Date(d.due_at).getTime(); const day = 86400000; const rules = [];
      if (nowMs < due && nowMs >= due - s.decision_reminder_days * day) rules.push('REM-06');
      if (d.due_today) rules.push('REM-02');
      if (nowMs >= due + day) rules.push('REM-03');
      if (nowMs >= due + s.escalation_days_after * day) rules.push('REM-04');
      for (const rule of rules) {
        const titles = { 'REM-06': `Decision due soon: ${d.title}`, 'REM-02': `Decision due today: ${d.title}`, 'REM-03': `Decision overdue: ${d.title}`, 'REM-04': `Escalation - overdue decision: ${d.title}` };
        const targets = rule === 'REM-04' ? [d.created_by, ...await supervisorsOf(db, d.responsible_unit_id)] : users;
        await fire(db, counts, { rule, type: 'decision', id: d.id, users: targets, title: titles[rule], link: `/decisions/${d.id}` });
      }
    }

    // ---- meetings (REM-05)
    const mt = await db.rows(`SELECT id, title, starts_at FROM meetings WHERE status='Scheduled' AND starts_at > $1::timestamptz AND starts_at <= $1::timestamptz + make_interval(hours => $2)`, [N, Number(s.meeting_reminder_hours)]);
    for (const m of mt) {
      const users = (await db.rows('SELECT user_id FROM meeting_participants WHERE meeting_id=$1', [m.id])).map((x) => x.user_id);
      await fire(db, counts, { rule: 'REM-05', type: 'meeting', id: m.id, users, title: `Meeting reminder: ${m.title}`, message: `Starts ${new Date(m.starts_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`, link: `/meetings/${m.id}` });
    }
  });
  return { ran_at: now.toISOString(), ...counts };
}
module.exports = { runReminders, dueRules };
