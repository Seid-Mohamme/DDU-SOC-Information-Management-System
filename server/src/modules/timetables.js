const router = require('express').Router();
const { z, ah, body, id, optId, timeStr } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit, history } = require('../lib/audit');
const { can, assertCan, usersWithPerm } = require('../lib/permissions');
const { notify } = require('../lib/notify');
const { findSessionConflicts } = require('../lib/conflicts');
const { notFound, badRequest, conflict } = require('../lib/errors');

router.use(requirePerm('schedule.view', 'schedule.manage', 'schedule.approve'));

const SESSION_SELECT = `SELECT s.*, to_char(s.start_time,'HH24:MI') AS st, to_char(s.end_time,'HH24:MI') AS et,
    sec.section_code, sec.capacity AS section_capacity, o.id AS offering_id, o.department_id, d.name AS department_name,
    c.code AS course_code, c.title AS course_title, r.room_code, r.capacity AS room_capacity, r.room_type, e.full_name AS instructor_name
  FROM schedule_sessions s JOIN offering_sections sec ON sec.id=s.section_id JOIN course_offerings o ON o.id=sec.offering_id
  JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=o.department_id
  LEFT JOIN classrooms r ON r.id=s.room_id LEFT JOIN employees e ON e.id=s.employee_id`;

function visibility(req) {
  if (can(req.auth, 'schedule.manage') || can(req.auth, 'schedule.approve')) return 'TRUE';
  if (can(req.auth, 'offering.manage')) return `t.status IN ('Under Review','Approved','Published')`;
  return `t.status = 'Published'`;
}
const TT = `SELECT t.*, ap.name AS period_name, pt.name AS program_type_name, (SELECT count(*)::int FROM schedule_sessions s WHERE s.timetable_id=t.id) AS session_count
   FROM timetables t JOIN academic_periods ap ON ap.id=t.academic_period_id JOIN program_types pt ON pt.id=t.program_type_id`;

async function loadTT(req, tid) {
  const t = await one(`${TT} WHERE t.id=$1 AND ${visibility(req)}`, [tid]);
  if (!t) throw notFound(); return t;
}
async function conflictsFor(t) {
  const all = await rows(`${SESSION_SELECT} JOIN timetables t ON t.id=s.timetable_id WHERE t.academic_period_id=$1 AND t.status <> 'Superseded'`, [t.academic_period_id]);
  const list = findSessionConflicts(all, t.id).map((c) => ({ ...c, a: slim(c.a), b: slim(c.b) }));
  const warnings = all.filter((s) => s.timetable_id === t.id && s.room_capacity && s.section_capacity && s.section_capacity > s.room_capacity)
    .map((s) => ({ kind: 'capacity', severity: 'warning', a: slim(s), b: null, message: `${s.course_code} section ${s.section_code} needs ${s.section_capacity} seats but ${s.room_code} has ${s.room_capacity}` }));
  return [...list, ...warnings];
}
const slim = (s) => ({ id: s.id, timetable_id: s.timetable_id, day_of_week: s.day_of_week, start_time: s.st || s.start_time, end_time: s.et || s.end_time,
  course_code: s.course_code, section_code: s.section_code, room_code: s.room_code, instructor_name: s.instructor_name, student_group: s.student_group, session_type: s.session_type });

router.get('/', ah(async (req, res) => {
  const w = [visibility(req)]; const p = [];
  if (req.query.period_id) { p.push(req.query.period_id); w.push(`t.academic_period_id=$${p.length}`); }
  if (req.query.status) { p.push(req.query.status); w.push(`t.status=$${p.length}`); }
  res.json(await rows(`${TT} WHERE ${w.join(' AND ')} ORDER BY t.created_at DESC, t.id DESC`, p));
}));

// instructor/personal weekly timetable from published schedules
router.get('/my-schedule', ah(async (req, res) => {
  if (!req.employee) return res.json([]);
  res.json(await rows(`${SESSION_SELECT} JOIN timetables t ON t.id=s.timetable_id WHERE t.status='Published' AND s.employee_id=$1 ORDER BY s.day_of_week, s.start_time`, [req.employee.id]));
}));
// approved offering sections that can still be scheduled (BR-07)
router.get('/available-sections', requirePerm('schedule.manage'), ah(async (req, res) => {
  const { period_id, program_type_id } = req.query;
  if (!period_id || !program_type_id) throw badRequest('period_id and program_type_id are required');
  res.json(await rows(`SELECT sec.id AS section_id, sec.section_code, sec.student_group, sec.capacity, o.id AS offering_id, c.code AS course_code, c.title AS course_title,
      c.lecture_hours, c.lab_hours, d.name AS department_name,
      COALESCE((SELECT json_agg(json_build_object('employee_id', e.id, 'full_name', e.full_name)) FROM offering_instructors oi JOIN employees e ON e.id=oi.employee_id WHERE oi.section_id=sec.id), '[]') AS instructors,
      (SELECT count(*)::int FROM schedule_sessions ss JOIN timetables tt ON tt.id=ss.timetable_id WHERE ss.section_id=sec.id AND tt.status <> 'Superseded') AS scheduled_sessions
     FROM offering_sections sec JOIN course_offerings o ON o.id=sec.offering_id JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=o.department_id
     WHERE o.status='Approved' AND o.academic_period_id=$1 AND o.program_type_id=$2 ORDER BY c.code, sec.section_code`, [period_id, program_type_id]));
}));

router.post('/', requirePerm('schedule.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ name: z.string().min(2), academic_period_id: id, program_type_id: id }));
  const t = await one('INSERT INTO timetables(name,academic_period_id,program_type_id,created_by) VALUES ($1,$2,$3,$4) RETURNING *', [d.name, d.academic_period_id, d.program_type_id, req.user.id]);
  await history(req, { query: (q, p) => require('../db').query(q, p) }, 'timetable', t.id, null, 'Draft', 'Created');
  await audit(req, 'timetable.create', 'timetable', t.id, null, t);
  res.status(201).json(t);
}));

router.get('/:id', ah(async (req, res) => {
  const t = await loadTT(req, req.params.id);
  const w = ['s.timetable_id=$1']; const p = [t.id];
  for (const [q, col] of [['room_id', 's.room_id'], ['employee_id', 's.employee_id'], ['student_group', 's.student_group'], ['department_id', 'o.department_id']]) {
    if (req.query[q]) { p.push(req.query[q]); w.push(`${col}=$${p.length}`); }
  }
  const sessions = await rows(`${SESSION_SELECT} WHERE ${w.join(' AND ')} ORDER BY s.day_of_week, s.start_time`, p);
  const hist = await rows(`SELECT h.*, COALESCE(e.full_name,u.username) AS actor_name FROM status_history h LEFT JOIN users u ON u.id=h.actor_id LEFT JOIN employees e ON e.user_id=h.actor_id WHERE entity_type='timetable' AND entity_id=$1 ORDER BY h.id`, [t.id]);
  const conflicts = can(req.auth, 'schedule.manage') || can(req.auth, 'schedule.approve') ? await conflictsFor(t) : [];
  res.json({ ...t, sessions, conflicts, history: hist });
}));
router.get('/:id/conflicts', requirePerm('schedule.manage', 'schedule.approve'), ah(async (req, res) => res.json(await conflictsFor(await loadTT(req, req.params.id)))));

const sessionSchema = z.object({ section_id: id, day_of_week: z.coerce.number().int().min(1).max(7), start_time: timeStr, end_time: timeStr,
  room_id: optId, employee_id: optId, session_type: z.enum(['lecture', 'lab']).default('lecture'), student_group: z.string().optional().nullable() });

async function validateSession(db, t, d) {
  const sec = await db.one(`SELECT sec.*, o.status AS offering_status, o.academic_period_id, o.program_type_id FROM offering_sections sec JOIN course_offerings o ON o.id=sec.offering_id WHERE sec.id=$1`, [d.section_id]);
  if (!sec) throw badRequest('Unknown section');
  if (sec.offering_status !== 'Approved') throw badRequest('Only sections of approved course offerings can be scheduled (BR-07)');
  if (sec.academic_period_id !== t.academic_period_id || sec.program_type_id !== t.program_type_id) throw badRequest('Section belongs to a different period or program type than this timetable');
  if (d.start_time >= d.end_time) throw badRequest('End time must be after start time');
  if (d.employee_id) {
    const ok = await db.one('SELECT 1 FROM offering_instructors WHERE section_id=$1 AND employee_id=$2', [d.section_id, d.employee_id]);
    if (!ok) throw badRequest('Instructor is not allocated to this section in the approved offering');
  }
  return sec;
}
router.post('/:id/sessions', requirePerm('schedule.manage'), ah(async (req, res) => {
  const t = await loadTT(req, req.params.id);
  if (t.status !== 'Draft') throw conflict('Only draft timetables can be edited. Create a new revision instead.');
  const d = body(req, sessionSchema);
  const out = await tx(async (db) => {
    const sec = await validateSession(db, t, d);
    const s = await db.one(`INSERT INTO schedule_sessions(timetable_id,section_id,day_of_week,start_time,end_time,room_id,employee_id,session_type,student_group) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [t.id, d.section_id, d.day_of_week, d.start_time, d.end_time, d.room_id || null, d.employee_id || null, d.session_type, d.student_group || sec.student_group || null]);
    await audit(req, 'timetable.session_add', 'timetable', t.id, null, s, db);
    return s;
  });
  const conflicts = (await conflictsFor(t)).filter((c) => c.a.id === out.id || (c.b && c.b.id === out.id));
  res.status(201).json({ session: out, conflicts });
}));
router.patch('/:id/sessions/:sid', requirePerm('schedule.manage'), ah(async (req, res) => {
  const t = await loadTT(req, req.params.id);
  if (t.status !== 'Draft') throw conflict('Only draft timetables can be edited');
  const before = await one('SELECT * FROM schedule_sessions WHERE id=$1 AND timetable_id=$2', [req.params.sid, t.id]); if (!before) throw notFound();
  const d = body(req, sessionSchema.partial());
  const m = { ...before, ...d, start_time: d.start_time || String(before.start_time).slice(0, 5), end_time: d.end_time || String(before.end_time).slice(0, 5) };
  const out = await tx(async (db) => {
    await validateSession(db, t, m);
    const s = await db.one(`UPDATE schedule_sessions SET day_of_week=$2,start_time=$3,end_time=$4,room_id=$5,employee_id=$6,session_type=$7,student_group=$8 WHERE id=$1 RETURNING *`,
      [before.id, m.day_of_week, m.start_time, m.end_time, m.room_id || null, m.employee_id || null, m.session_type, m.student_group || null]);
    await audit(req, 'timetable.session_update', 'timetable', t.id, before, s, db);
    return s;
  });
  res.json(out);
}));
router.delete('/:id/sessions/:sid', requirePerm('schedule.manage'), ah(async (req, res) => {
  const t = await loadTT(req, req.params.id);
  if (t.status !== 'Draft') throw conflict('Only draft timetables can be edited');
  const r = await one('DELETE FROM schedule_sessions WHERE id=$1 AND timetable_id=$2 RETURNING *', [req.params.sid, t.id]); if (!r) throw notFound();
  await audit(req, 'timetable.session_remove', 'timetable', t.id, r, null);
  res.json({ ok: true });
}));

async function move(req, t, from, to, note, after) {
  if (!from.includes(t.status)) throw conflict(`Timetable is ${t.status}; expected ${from.join(' / ')}`);
  await tx(async (db) => {
    await db.query('UPDATE timetables SET status=$2 WHERE id=$1', [t.id, to]);
    await history(req, db, 'timetable', t.id, t.status, to, note);
    await audit(req, `timetable.${to.toLowerCase().replace(' ', '_')}`, 'timetable', t.id, { status: t.status }, { status: to, note }, db);
    if (after) await after(db);
  });
}
router.post('/:id/submit', requirePerm('schedule.manage'), ah(async (req, res) => {
  const t = await loadTT(req, req.params.id);
  if (!t.session_count) throw badRequest('Add sessions before submitting for review');
  await move(req, t, ['Draft'], 'Under Review', 'Submitted for review', async (db) => {
    await notify(db, [...await usersWithPerm(db, 'schedule.approve'), ...await usersWithPerm(db, 'offering.manage')], { type: 'timetable.review', title: `Timetable for review: ${t.name}`, link: `/schedule/${t.id}`, sourceType: 'timetable', sourceId: t.id });
  });
  res.json(await loadTT(req, t.id));
}));
router.post('/:id/approve', requirePerm('schedule.approve'), ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['approve', 'return']).default('approve'), comments: z.string().optional() }));
  if (d.decision === 'return' && !d.comments) throw badRequest('Comments are required when returning');
  const t = await loadTT(req, req.params.id);
  await move(req, t, ['Under Review'], d.decision === 'approve' ? 'Approved' : 'Draft', d.comments, async (db) => {
    await notify(db, await usersWithPerm(db, 'schedule.manage'), { type: 'timetable.decision', title: `Timetable ${d.decision === 'approve' ? 'approved' : 'returned'}: ${t.name}`, message: d.comments, link: `/schedule/${t.id}`, sourceType: 'timetable', sourceId: t.id });
  });
  res.json(await loadTT(req, t.id));
}));
router.post('/:id/publish', requirePerm('schedule.approve'), ah(async (req, res) => {
  const d = body(req, z.object({ exception_note: z.string().min(5).optional() }));
  const t = await loadTT(req, req.params.id);
  const errs = (await conflictsFor(t)).filter((c) => c.severity === 'error');
  if (errs.length && !d.exception_note) throw conflict(`${errs.length} unresolved room/instructor/student-group conflict(s). Resolve them or record an authorized exception.`, errs);
  await move(req, t, ['Approved'], 'Published', errs.length ? `Published with authorized exception: ${d.exception_note}` : 'Published', async (db) => {
    await db.query("UPDATE timetables SET status='Superseded' WHERE academic_period_id=$1 AND program_type_id=$2 AND status='Published' AND id<>$3", [t.academic_period_id, t.program_type_id, t.id]);
    await db.query('UPDATE timetables SET published_at=now(), exception_note=$2 WHERE id=$1', [t.id, errs.length ? d.exception_note : null]);
    const people = await db.rows('SELECT DISTINCT e.user_id AS id FROM schedule_sessions s JOIN employees e ON e.id=s.employee_id WHERE s.timetable_id=$1 AND e.user_id IS NOT NULL', [t.id]);
    await notify(db, people.map((x) => x.id), { type: 'timetable.published', title: `Class timetable published: ${t.name}`, message: 'Your teaching sessions are now visible in My Schedule.', link: '/schedule/mine', sourceType: 'timetable', sourceId: t.id });
    await notify(db, await usersWithPerm(db, 'offering.manage'), { type: 'timetable.published', title: `Class timetable published: ${t.name}`, link: `/schedule/${t.id}`, sourceType: 'timetable', sourceId: t.id });
  });
  res.json(await loadTT(req, t.id));
}));
// new version of a timetable (ACA-10/11 revisions with version history)
router.post('/:id/revise', requirePerm('schedule.manage'), ah(async (req, res) => {
  const t = await loadTT(req, req.params.id);
  if (!['Approved', 'Published'].includes(t.status)) throw conflict('Only approved or published timetables can be revised');
  const nt = await tx(async (db) => {
    const v = (await db.one('SELECT max(version) AS v FROM timetables WHERE academic_period_id=$1 AND program_type_id=$2', [t.academic_period_id, t.program_type_id])).v + 1;
    const n = await db.one('INSERT INTO timetables(name,academic_period_id,program_type_id,version,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [t.name.replace(/ \(v\d+\)$/, '') + ` (v${v})`, t.academic_period_id, t.program_type_id, v, req.user.id]);
    await db.query(`INSERT INTO schedule_sessions(timetable_id,section_id,day_of_week,start_time,end_time,room_id,employee_id,session_type,student_group)
       SELECT $1,section_id,day_of_week,start_time,end_time,room_id,employee_id,session_type,student_group FROM schedule_sessions WHERE timetable_id=$2`, [n.id, t.id]);
    await history(req, db, 'timetable', n.id, null, 'Draft', `Revision of version ${t.version}`);
    await audit(req, 'timetable.revise', 'timetable', n.id, { from: t.id }, n, db);
    return n;
  });
  res.status(201).json(nt);
}));
module.exports = router;
