const router = require('express').Router();
const { z, ah, body, id, optId, dateStr, timeStr } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, assertCan, unitsFor, usersWithPerm } = require('../lib/permissions');
const { notify } = require('../lib/notify');
const { overlaps, findDutyOverlaps } = require('../lib/conflicts');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');

router.use(requirePerm('exam.view', 'exam.manage', 'invigilation.view_own', 'invigilation.assign', 'invigilation.monitor'));

const SESS = `SELECT s.*, to_char(s.exam_date,'YYYY-MM-DD') AS exam_date_str, c.code AS course_code, c.title AS course_title, d.name AS department_name, r.room_code, r.building,
     (SELECT count(*)::int FROM invigilator_assignments a WHERE a.exam_session_id=s.id AND a.status NOT IN ('Replaced','Cancelled')) AS assigned_count
   FROM exam_sessions s JOIN courses c ON c.id=s.course_id JOIN departments d ON d.id=s.department_id LEFT JOIN classrooms r ON r.id=s.room_id`;
const ASG = `SELECT a.*, e.full_name, e.department_id AS employee_department_id, s.exam_date, s.start_time, s.end_time, c.code AS course_code, r.room_code, ex.status AS exam_status
   FROM invigilator_assignments a JOIN employees e ON e.id=a.employee_id JOIN exam_sessions s ON s.id=a.exam_session_id JOIN examinations ex ON ex.id=s.examination_id
   JOIN courses c ON c.id=s.course_id LEFT JOIN classrooms r ON r.id=s.room_id`;

function assignmentFilter(req) {
  if (can(req.auth, 'invigilation.monitor') || can(req.auth, 'exam.manage')) return () => true;
  const units = unitsFor(req.auth, 'invigilation.assign');
  return (a, sess) => (units === null && req.auth.perms.has('invigilation.assign')) || (units && sess && units.includes(sess.department_id)) || (req.employee && a.employee_id === req.employee.id);
}

router.get('/', ah(async (req, res) => {
  const w = []; const p = [];
  if (req.query.period_id) { p.push(req.query.period_id); w.push(`x.academic_period_id=$${p.length}`); }
  const canSeeDraft = can(req.auth, 'exam.manage') || can(req.auth, 'invigilation.monitor') || can(req.auth, 'invigilation.assign');
  if (!canSeeDraft) w.push("x.status='Published'");
  res.json(await rows(`SELECT x.*, ap.name AS period_name, (SELECT count(*)::int FROM exam_sessions s WHERE s.examination_id=x.id) AS session_count,
     (SELECT COALESCE(sum(required_invigilators),0)::int FROM exam_sessions s WHERE s.examination_id=x.id) AS required_slots,
     (SELECT count(*)::int FROM invigilator_assignments a JOIN exam_sessions s ON s.id=a.exam_session_id WHERE s.examination_id=x.id AND a.status NOT IN ('Replaced','Cancelled')) AS filled_slots
     FROM examinations x JOIN academic_periods ap ON ap.id=x.academic_period_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY x.created_at DESC`, p));
}));
router.post('/', requirePerm('exam.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ academic_period_id: id, name: z.string().min(2), exam_type: z.string().default('Final') }));
  const r = await one('INSERT INTO examinations(academic_period_id,name,exam_type,created_by) VALUES ($1,$2,$3,$4) RETURNING *', [d.academic_period_id, d.name, d.exam_type, req.user.id]);
  await audit(req, 'exam.create', 'examination', r.id, null, r);
  res.status(201).json(r);
}));

// ---- personal & monitoring views (declared before /:id)
router.get('/my-duties', ah(async (req, res) => {
  if (!req.employee) return res.json([]);
  res.json(await rows(`${ASG} WHERE a.employee_id=$1 AND a.status NOT IN ('Replaced','Cancelled') AND ex.status='Published' ORDER BY s.exam_date, s.start_time`, [req.employee.id]));
}));
async function activeDuties(extraWhere = '', params = []) {
  return rows(`SELECT a.id AS assignment_id, a.employee_id, a.override_reason, e.full_name, to_char(s.exam_date,'YYYY-MM-DD') AS exam_date, to_char(s.start_time,'HH24:MI') AS start_time, to_char(s.end_time,'HH24:MI') AS end_time,
     s.id AS session_id, s.department_id, c.code AS course_code, r.room_code FROM invigilator_assignments a JOIN employees e ON e.id=a.employee_id JOIN exam_sessions s ON s.id=a.exam_session_id
     JOIN courses c ON c.id=s.course_id LEFT JOIN classrooms r ON r.id=s.room_id WHERE a.status NOT IN ('Replaced','Cancelled') ${extraWhere}`, params);
}
router.get('/conflicts', requirePerm('invigilation.monitor', 'invigilation.assign'), ah(async (req, res) => {
  let duties = await activeDuties(req.query.period_id ? 'AND s.examination_id IN (SELECT id FROM examinations WHERE academic_period_id=$1)' : '', req.query.period_id ? [req.query.period_id] : []);
  const units = can(req.auth, 'invigilation.monitor') ? null : unitsFor(req.auth, 'invigilation.assign');
  const overlapsList = findDutyOverlaps(duties).filter((c) => units === null || units.includes(c.a.department_id) || units.includes(c.b.department_id))
    .map((c) => ({ ...c, resolved: !!(c.a.override_reason || c.b.override_reason) }));
  const uw = ['a.n < s.required_invigilators']; const up = [];
  if (units !== null) { up.push(units); uw.push('s.department_id = ANY($1::int[])'); }
  if (req.query.period_id) { up.push(req.query.period_id); uw.push(`x.academic_period_id=$${up.length}`); }
  const unfilled = await rows(`SELECT s.id AS session_id, c.code AS course_code, to_char(s.exam_date,'YYYY-MM-DD') AS exam_date, to_char(s.start_time,'HH24:MI') AS start_time, d.name AS department_name, s.required_invigilators, a.n AS assigned
    FROM exam_sessions s JOIN examinations x ON x.id=s.examination_id JOIN courses c ON c.id=s.course_id JOIN departments d ON d.id=s.department_id
    CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM invigilator_assignments a WHERE a.exam_session_id=s.id AND a.status NOT IN ('Replaced','Cancelled')) a WHERE ${uw.join(' AND ')} ORDER BY s.exam_date`, up);
  res.json({ overlaps: overlapsList, unfilled });
}));
router.get('/duty-report', requirePerm('invigilation.monitor', 'invigilation.assign'), ah(async (req, res) => {
  const units = can(req.auth, 'invigilation.monitor') ? null : unitsFor(req.auth, 'invigilation.assign');
  const data = await rows(`SELECT e.id AS employee_id, e.full_name, e.department_id, d.name AS department_name, count(*) FILTER (WHERE a.status NOT IN ('Replaced','Cancelled'))::int AS duties,
     count(*) FILTER (WHERE a.status='Attended')::int AS attended, count(*) FILTER (WHERE a.status='Absent')::int AS absent, count(*) FILTER (WHERE a.status='Confirmed')::int AS confirmed
     FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN invigilator_assignments a ON a.employee_id=e.id WHERE e.is_instructor GROUP BY e.id, d.name ORDER BY duties DESC, e.full_name`);
  res.json(units === null ? data : data.filter((x) => units.includes(x.department_id)));
}));

// ---- sessions
const sessSchema = z.object({ course_id: id, department_id: id, exam_date: dateStr, start_time: timeStr, end_time: timeStr, room_id: optId, required_invigilators: z.coerce.number().int().min(0).max(20).default(2), notes: z.string().optional().nullable() });
router.post('/:id/sessions', requirePerm('exam.manage'), ah(async (req, res) => {
  const d = body(req, sessSchema);
  if (d.end_time <= d.start_time) throw badRequest('End time must be after start time');
  const x = await one('SELECT * FROM examinations WHERE id=$1', [req.params.id]); if (!x) throw notFound();
  const r = await one(`INSERT INTO exam_sessions(examination_id,course_id,department_id,exam_date,start_time,end_time,room_id,required_invigilators,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [x.id, d.course_id, d.department_id, d.exam_date, d.start_time, d.end_time, d.room_id || null, d.required_invigilators, d.notes || null]);
  await audit(req, 'exam_session.create', 'exam_session', r.id, null, r);
  res.status(201).json(r);
}));
// EXM-02: validated import. Rows are checked first; nothing is stored unless every row is valid.
router.post('/:id/sessions/import', requirePerm('exam.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ dry_run: z.boolean().default(false), rows: z.array(z.record(z.any())).min(1).max(500) }));
  const x = await one('SELECT * FROM examinations WHERE id=$1', [req.params.id]); if (!x) throw notFound();
  const courses = new Map((await rows('SELECT id, code, department_id FROM courses')).map((c) => [c.code.toUpperCase(), c]));
  const depts = new Map((await rows('SELECT id, code FROM departments')).map((c) => [c.code.toUpperCase(), c.id]));
  const rooms = new Map((await rows('SELECT id, room_code FROM classrooms')).map((c) => [c.room_code.toUpperCase(), c.id]));
  const good = []; const errors = [];
  d.rows.forEach((r, i) => {
    const line = i + 1; const err = (m) => errors.push({ row: line, message: m });
    const course = courses.get(String(r.course_code || '').trim().toUpperCase());
    if (!course) return err(`Unknown course_code "${r.course_code}"`);
    const dept = r.department_code ? depts.get(String(r.department_code).trim().toUpperCase()) : course.department_id;
    if (!dept) return err(`Unknown department_code "${r.department_code}"`);
    const date = String(r.exam_date || '').trim(); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return err('exam_date must be YYYY-MM-DD');
    const st = String(r.start_time || '').trim().slice(0, 5), et = String(r.end_time || '').trim().slice(0, 5);
    if (!/^\d{2}:\d{2}$/.test(st) || !/^\d{2}:\d{2}$/.test(et)) return err('start_time/end_time must be HH:MM');
    if (et <= st) return err('end_time must be after start_time');
    let room = null; if (r.room_code) { room = rooms.get(String(r.room_code).trim().toUpperCase()); if (!room) return err(`Unknown room_code "${r.room_code}"`); }
    const req_n = r.required_invigilators === undefined || r.required_invigilators === '' ? 2 : Number(r.required_invigilators);
    if (!Number.isInteger(req_n) || req_n < 0 || req_n > 20) return err('required_invigilators must be 0-20');
    good.push({ course_id: course.id, department_id: dept, exam_date: date, start_time: st, end_time: et, room_id: room, required_invigilators: req_n });
  });
  if (errors.length || d.dry_run) return res.status(errors.length ? 422 : 200).json({ valid: !errors.length, imported: 0, errors, rows_checked: d.rows.length });
  await tx(async (db) => {
    for (const g of good) await db.query('INSERT INTO exam_sessions(examination_id,course_id,department_id,exam_date,start_time,end_time,room_id,required_invigilators) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [x.id, g.course_id, g.department_id, g.exam_date, g.start_time, g.end_time, g.room_id, g.required_invigilators]);
    await audit(req, 'exam_session.import', 'examination', x.id, null, { rows: good.length }, db);
  });
  res.status(201).json({ valid: true, imported: good.length, errors: [] });
}));
router.delete('/sessions/:sid', requirePerm('exam.manage'), ah(async (req, res) => {
  const a = await one("SELECT count(*)::int n FROM invigilator_assignments WHERE exam_session_id=$1 AND status NOT IN ('Replaced','Cancelled')", [req.params.sid]);
  if (a.n) throw conflict('Cancel the invigilator assignments before removing this session');
  const r = await one('DELETE FROM exam_sessions WHERE id=$1 RETURNING *', [req.params.sid]); if (!r) throw notFound();
  await audit(req, 'exam_session.delete', 'exam_session', r.id, r, null);
  res.json({ ok: true });
}));

router.post('/:id/publish', requirePerm('exam.manage'), ah(async (req, res) => {
  const x = await one('SELECT * FROM examinations WHERE id=$1', [req.params.id]); if (!x) throw notFound();
  const n = await one('SELECT count(*)::int n FROM exam_sessions WHERE examination_id=$1', [x.id]); if (!n.n) throw badRequest('Add examination sessions first');
  await tx(async (db) => {
    await db.query("UPDATE examinations SET status='Published' WHERE id=$1", [x.id]);
    const people = await db.rows(`SELECT DISTINCT e.user_id AS id FROM invigilator_assignments a JOIN employees e ON e.id=a.employee_id JOIN exam_sessions s ON s.id=a.exam_session_id WHERE s.examination_id=$1 AND a.status NOT IN ('Replaced','Cancelled') AND e.user_id IS NOT NULL`, [x.id]);
    await notify(db, people.map((p) => p.id), { type: 'invigilation.published', title: `Invigilation duties published: ${x.name}`, link: '/exams/my-duties', sourceType: 'examination', sourceId: x.id, dedupeKey: `inv.pub:${x.id}` });
    await notify(db, await usersWithPerm(db, 'invigilation.assign'), { type: 'exam.published', title: `Examination schedule published: ${x.name}`, message: 'Department Heads can now assign invigilators.', link: `/exams/${x.id}`, sourceType: 'examination', sourceId: x.id, dedupeKey: `exam.pub:${x.id}` });
    await audit(req, 'exam.publish', 'examination', x.id, null, null, db);
  });
  res.json({ ok: true });
}));

// ---- assignments (EXM-03/04/05)
async function checkAssignable(db, req, session, employeeId, override_reason, excludeAssignmentId) {
  const e = await db.one('SELECT * FROM employees WHERE id=$1', [employeeId]);
  if (!e || !e.is_instructor || e.employment_status !== 'Active') throw badRequest('Only active instructors can be assigned as invigilators');
  const mayOverride = can(req.auth, 'invigilation.override');
  if (e.department_id !== session.department_id && !can(req.auth, 'invigilation.monitor') && !mayOverride)
    throw forbidden('Department Heads may only assign instructors of their own department');
  const clash = await db.rows(`SELECT a.id, c.code AS course_code, to_char(s.start_time,'HH24:MI') st, to_char(s.end_time,'HH24:MI') et FROM invigilator_assignments a JOIN exam_sessions s ON s.id=a.exam_session_id JOIN courses c ON c.id=s.course_id
     WHERE a.employee_id=$1 AND a.status NOT IN ('Replaced','Cancelled') AND s.exam_date=$2 AND s.id<>$3 AND ($4::int IS NULL OR a.id<>$4)`, [employeeId, session.exam_date, session.id, excludeAssignmentId || null]);
  const real = clash.filter((c) => overlaps(String(session.start_time).slice(0, 5), String(session.end_time).slice(0, 5), c.st, c.et));
  if (real.length) {
    if (!override_reason) throw conflict(`${e.full_name} already has an overlapping invigilation duty (${real.map((r) => `${r.course_code} ${r.st}-${r.et}`).join(', ')}). An authorized documented exception is required.`, real);
    if (!mayOverride) throw forbidden('Only an authorized office holder can record an invigilation conflict exception');
  }
  return { employee: e, overridden: real.length > 0 };
}
router.post('/sessions/:sid/assignments', requirePerm('invigilation.assign', 'invigilation.monitor'), ah(async (req, res) => {
  const d = body(req, z.object({ employee_id: id, override_reason: z.string().min(5).optional() }));
  const s = await one('SELECT s.*, x.name AS exam_name, x.status AS exam_status, c.code AS course_code FROM exam_sessions s JOIN examinations x ON x.id=s.examination_id JOIN courses c ON c.id=s.course_id WHERE s.id=$1', [req.params.sid]); if (!s) throw notFound();
  s.exam_date = String(s.exam_date).slice(0, 10);
  if (!can(req.auth, 'invigilation.monitor')) assertCan(req, 'invigilation.assign', s.department_id);
  const out = await tx(async (db) => {
    const cnt = await db.one("SELECT count(*)::int n FROM invigilator_assignments WHERE exam_session_id=$1 AND status NOT IN ('Replaced','Cancelled')", [s.id]);
    if (cnt.n >= s.required_invigilators) throw conflict('This session already has the required number of invigilators');
    const chk = await checkAssignable(db, req, s, d.employee_id, d.override_reason);
    const a = await db.one('INSERT INTO invigilator_assignments(exam_session_id,employee_id,assigned_by,override_reason) VALUES ($1,$2,$3,$4) RETURNING *', [s.id, d.employee_id, req.user.id, chk.overridden ? d.override_reason : null]);
    await audit(req, 'invigilation.assign', 'exam_session', s.id, null, { employee_id: d.employee_id, override: chk.overridden ? d.override_reason : undefined }, db);
    if (s.exam_status === 'Published' && chk.employee.user_id) await notify(db, [chk.employee.user_id], { type: 'invigilation.assigned', title: `Invigilation duty: ${s.course_code} on ${s.exam_date}`, message: `${String(s.start_time).slice(0, 5)} - ${String(s.end_time).slice(0, 5)}`, link: '/exams/my-duties', sourceType: 'invigilator_assignment', sourceId: a.id, mandatory: true, dedupeKey: `inv.asg:${a.id}` });
    return a;
  });
  res.status(201).json(out);
}));
router.post('/assignments/:aid/replace', requirePerm('invigilation.assign', 'invigilation.monitor'), ah(async (req, res) => {
  const d = body(req, z.object({ employee_id: id, reason: z.string().min(3), override_reason: z.string().min(5).optional() }));
  const old = await one(`SELECT a.*, s.department_id, s.exam_date, s.start_time, s.end_time, s.id AS sid, c.code AS course_code, x.status AS exam_status FROM invigilator_assignments a JOIN exam_sessions s ON s.id=a.exam_session_id JOIN courses c ON c.id=s.course_id JOIN examinations x ON x.id=s.examination_id WHERE a.id=$1`, [req.params.aid]);
  if (!old || ['Replaced', 'Cancelled'].includes(old.status)) throw notFound('Active assignment not found');
  if (!can(req.auth, 'invigilation.monitor')) assertCan(req, 'invigilation.assign', old.department_id);
  old.exam_date = String(old.exam_date).slice(0, 10); old.id = old.sid;
  const out = await tx(async (db) => {
    const chk = await checkAssignable(db, req, old, d.employee_id, d.override_reason, req.params.aid);
    const na = await db.one('INSERT INTO invigilator_assignments(exam_session_id,employee_id,assigned_by,override_reason) VALUES ($1,$2,$3,$4) RETURNING *', [old.sid, d.employee_id, req.user.id, chk.overridden ? d.override_reason : null]);
    await db.query("UPDATE invigilator_assignments SET status='Replaced', replaced_by_assignment_id=$2, updated_at=now() WHERE id=$1", [req.params.aid, na.id]);
    await audit(req, 'invigilation.replace', 'invigilator_assignment', req.params.aid, { employee_id: old.employee_id }, { employee_id: d.employee_id, reason: d.reason }, db);
    const oldU = await db.one('SELECT user_id FROM employees WHERE id=$1', [old.employee_id]);
    if (old.exam_status === 'Published') {
      await notify(db, [oldU && oldU.user_id], { type: 'invigilation.replaced', title: `Invigilation duty removed: ${old.course_code}`, message: d.reason, link: '/exams/my-duties', mandatory: true, dedupeKey: `inv.rep:${old.id}` });
      await notify(db, [chk.employee.user_id], { type: 'invigilation.assigned', title: `Invigilation duty: ${old.course_code} on ${old.exam_date}`, link: '/exams/my-duties', mandatory: true, dedupeKey: `inv.asg:${na.id}` });
    }
    return na;
  });
  res.status(201).json(out);
}));
router.post('/assignments/:aid/cancel', requirePerm('invigilation.assign', 'invigilation.monitor'), ah(async (req, res) => {
  const d = body(req, z.object({ reason: z.string().min(3) }));
  const a = await one(`SELECT a.*, s.department_id, c.code AS course_code, x.status AS exam_status FROM invigilator_assignments a JOIN exam_sessions s ON s.id=a.exam_session_id JOIN courses c ON c.id=s.course_id JOIN examinations x ON x.id=s.examination_id WHERE a.id=$1`, [req.params.aid]);
  if (!a || ['Replaced', 'Cancelled'].includes(a.status)) throw notFound('Active assignment not found');
  if (!can(req.auth, 'invigilation.monitor')) assertCan(req, 'invigilation.assign', a.department_id);
  await tx(async (db) => {
    await db.query("UPDATE invigilator_assignments SET status='Cancelled', updated_at=now() WHERE id=$1", [a.id]);
    await audit(req, 'invigilation.cancel', 'invigilator_assignment', a.id, { status: a.status }, { reason: d.reason }, db);
    const u = await db.one('SELECT user_id FROM employees WHERE id=$1', [a.employee_id]);
    if (a.exam_status === 'Published') await notify(db, [u && u.user_id], { type: 'invigilation.cancelled', title: `Invigilation duty cancelled: ${a.course_code}`, message: d.reason, link: '/exams/my-duties', mandatory: true });
  });
  res.json({ ok: true });
}));
router.post('/assignments/:aid/attendance', ah(async (req, res) => {
  const d = body(req, z.object({ status: z.enum(['Confirmed', 'Attended', 'Absent']) }));
  const a = await one('SELECT a.*, s.department_id FROM invigilator_assignments a JOIN exam_sessions s ON s.id=a.exam_session_id WHERE a.id=$1', [req.params.aid]);
  if (!a || ['Replaced', 'Cancelled'].includes(a.status)) throw notFound('Active assignment not found');
  const mine = req.employee && a.employee_id === req.employee.id;
  if (d.status === 'Confirmed') { if (!mine) throw forbidden('Only the assigned instructor can confirm a duty'); }
  else if (!(can(req.auth, 'invigilation.monitor') || can(req.auth, 'invigilation.assign', a.department_id))) throw forbidden();
  await tx(async (db) => {
    await db.query('UPDATE invigilator_assignments SET status=$2, updated_at=now() WHERE id=$1', [a.id, d.status]);
    await db.query('INSERT INTO invigilation_attendance(assignment_id,attendance_status,recorded_by) VALUES ($1,$2,$3)', [a.id, d.status, req.user.id]);
    await audit(req, 'invigilation.attendance', 'invigilator_assignment', a.id, { status: a.status }, { status: d.status }, db);
  });
  res.json({ ok: true });
}));

router.get('/:id', ah(async (req, res) => {
  const x = await one('SELECT x.*, ap.name AS period_name FROM examinations x JOIN academic_periods ap ON ap.id=x.academic_period_id WHERE x.id=$1', [req.params.id]); if (!x) throw notFound();
  const canSeeDraft = can(req.auth, 'exam.manage') || can(req.auth, 'invigilation.monitor') || can(req.auth, 'invigilation.assign');
  if (x.status !== 'Published' && !canSeeDraft) throw notFound();
  const sessions = await rows(`${SESS} WHERE s.examination_id=$1 ORDER BY s.exam_date, s.start_time`, [x.id]);
  const asg = await rows(`${ASG} WHERE s.examination_id=$1 ORDER BY a.created_at`, [x.id]);
  const ok = assignmentFilter(req); const bySess = new Map(sessions.map((s) => [s.id, s]));
  const assignments = asg.filter((a) => ok(a, bySess.get(a.exam_session_id)));
  res.json({ ...x, sessions: sessions.map((s) => ({ ...s, assignments: assignments.filter((a) => a.exam_session_id === s.id) })) });
}));
module.exports = router;
