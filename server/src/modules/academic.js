const router = require('express').Router();
const { z, ah, body, pageParams, meta, id, optId, dateStr } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, assertCan, unitInboxUsers } = require('../lib/permissions');
const { notify } = require('../lib/notify');
const { simpleRef } = require('../lib/refno');
const { notFound, forbidden, badRequest } = require('../lib/errors');

router.use(requirePerm('academic.view'));

// ----------------------------------------------------------------- years & periods (ACA-01)
router.get('/years', ah(async (req, res) => res.json(await rows('SELECT * FROM academic_years ORDER BY start_date DESC'))));
router.post('/years', requirePerm('academic.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ label: z.string().min(3), start_date: dateStr, end_date: dateStr }));
  const r = await one('INSERT INTO academic_years(label,start_date,end_date) VALUES ($1,$2,$3) RETURNING *', [d.label, d.start_date, d.end_date]);
  await audit(req, 'academic_year.create', 'academic_year', r.id, null, r);
  res.status(201).json(r);
}));
router.get('/periods', ah(async (req, res) => {
  res.json(await rows(`SELECT p.*, y.label AS year_label FROM academic_periods p JOIN academic_years y ON y.id=p.academic_year_id ORDER BY p.start_date DESC`));
}));
router.post('/periods', requirePerm('academic.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ academic_year_id: id, name: z.string().min(2), start_date: dateStr, end_date: dateStr }));
  const r = await one('INSERT INTO academic_periods(academic_year_id,name,start_date,end_date) VALUES ($1,$2,$3,$4) RETURNING *', [d.academic_year_id, d.name, d.start_date, d.end_date]);
  await audit(req, 'academic_period.create', 'academic_period', r.id, null, r);
  res.status(201).json(r);
}));
// Activating a period issues the course-offering preparation task to each department (workflow 6.1 step 1)
router.post('/periods/:id/activate', requirePerm('academic.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ offering_deadline: z.string().optional() }));
  const p = await one('SELECT * FROM academic_periods WHERE id=$1', [req.params.id]); if (!p) throw notFound();
  const out = await tx(async (db) => {
    await db.query('UPDATE academic_periods SET is_active=false');
    await db.query('UPDATE academic_years SET is_active=(id=$1)', [p.academic_year_id]);
    await db.query('UPDATE academic_periods SET is_active=true WHERE id=$1', [p.id]);
    const depts = await db.rows("SELECT id, name FROM departments WHERE unit_type='department' AND is_active");
    const due = d.offering_deadline || new Date(new Date(p.start_date).getTime() - 14 * 86400000).toISOString();
    let created = 0;
    for (const dep of depts) {
      const exists = await db.one("SELECT 1 FROM tasks WHERE source_type='academic_period' AND source_id=$1 AND EXISTS (SELECT 1 FROM task_assignments ta WHERE ta.task_id=tasks.id AND ta.unit_id=$2)", [p.id, dep.id]);
      if (exists) continue;
      const ref = await simpleRef(db, 'TASK');
      const t = await db.one(`INSERT INTO tasks(task_ref,title,description,expected_output,priority,due_at,source_type,source_id,created_by)
        VALUES ($1,$2,$3,$4,'High',$5,'academic_period',$6,$7) RETURNING id`, [ref, `Prepare course offering - ${p.name}`,
        `Prepare and submit the course offering proposal of ${dep.name} for ${p.name}.`, 'Submitted course offering proposals', due, p.id, req.user.id]);
      await db.query('INSERT INTO task_assignments(task_id,unit_id,assigned_by) VALUES ($1,$2,$3)', [t.id, dep.id, req.user.id]);
      const users = await unitInboxUsers(db, dep.id);
      await notify(db, users, { type: 'task.assigned', title: `New task: Prepare course offering - ${p.name}`, link: `/tasks/${t.id}`, sourceType: 'task', sourceId: t.id, dedupeKey: `task.assigned:${t.id}` });
      created++;
    }
    await audit(req, 'academic_period.activate', 'academic_period', p.id, null, { tasks_created: created }, db);
    return { ok: true, tasks_created: created };
  });
  res.json(out);
}));

router.get('/program-types', ah(async (req, res) => res.json(await rows('SELECT * FROM program_types ORDER BY id'))));
router.get('/programs', ah(async (req, res) => res.json(await rows('SELECT p.*, d.name AS department_name FROM academic_programs p JOIN departments d ON d.id=p.department_id ORDER BY d.name, p.name'))));
router.post('/programs', requirePerm('academic.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ department_id: id, name: z.string().min(2), level: z.enum(['Undergraduate', 'Postgraduate']).default('Undergraduate') }));
  const r = await one('INSERT INTO academic_programs(department_id,name,level) VALUES ($1,$2,$3) RETURNING *', [d.department_id, d.name, d.level]);
  await audit(req, 'program.create', 'program', r.id, null, r);
  res.status(201).json(r);
}));

// ----------------------------------------------------------------- courses (ACA-02/03)
function canManageCourse(req, deptId) {
  return can(req.auth, 'academic.manage') || can(req.auth, 'offering.manage', deptId);
}
router.get('/courses', ah(async (req, res) => {
  const p = pageParams(req.query, 50); const w = ['1=1']; const prm = [];
  if (req.query.department_id) { prm.push(req.query.department_id); w.push(`c.department_id=$${prm.length}`); }
  if (req.query.q) { prm.push(`%${req.query.q}%`); w.push(`(c.code ILIKE $${prm.length} OR c.title ILIKE $${prm.length})`); }
  const total = (await one(`SELECT count(*)::int n FROM courses c WHERE ${w.join(' AND ')}`, prm)).n;
  const data = await rows(`SELECT c.*, d.name AS department_name,
      COALESCE((SELECT json_agg(json_build_object('id', pc.id, 'code', pc.code)) FROM course_prerequisites cp JOIN courses pc ON pc.id=cp.prerequisite_course_id WHERE cp.course_id=c.id), '[]') AS prerequisites
      FROM courses c JOIN departments d ON d.id=c.department_id WHERE ${w.join(' AND ')} ORDER BY c.code LIMIT ${p.limit} OFFSET ${p.offset}`, prm);
  res.json({ data, meta: meta(p, total) });
}));
const courseSchema = z.object({ department_id: id, code: z.string().min(2).max(20), title: z.string().min(2), credit_value: z.coerce.number().min(0).max(30),
  lecture_hours: z.coerce.number().min(0).max(40), lab_hours: z.coerce.number().min(0).max(40), is_active: z.boolean().default(true), prerequisites: z.array(id).default([]) });
router.post('/courses', ah(async (req, res) => {
  const d = body(req, courseSchema);
  if (!canManageCourse(req, d.department_id)) throw forbidden();
  const r = await tx(async (db) => {
    const c = await db.one('INSERT INTO courses(department_id,code,title,credit_value,lecture_hours,lab_hours,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [d.department_id, d.code.toUpperCase().replace(/\s+/g, ' '), d.title, d.credit_value, d.lecture_hours, d.lab_hours, d.is_active]);
    for (const pr of d.prerequisites) await db.query('INSERT INTO course_prerequisites(course_id,prerequisite_course_id) VALUES ($1,$2)', [c.id, pr]);
    await audit(req, 'course.create', 'course', c.id, null, c, db);
    return c;
  });
  res.status(201).json(r);
}));
router.patch('/courses/:id', ah(async (req, res) => {
  const d = body(req, courseSchema.partial());
  const before = await one('SELECT * FROM courses WHERE id=$1', [req.params.id]); if (!before) throw notFound();
  if (!canManageCourse(req, before.department_id)) throw forbidden();
  const m = { ...before, ...d };
  const r = await tx(async (db) => {
    const c = await db.one('UPDATE courses SET code=$2,title=$3,credit_value=$4,lecture_hours=$5,lab_hours=$6,is_active=$7 WHERE id=$1 RETURNING *',
      [before.id, String(m.code).toUpperCase(), m.title, m.credit_value, m.lecture_hours, m.lab_hours, m.is_active]);
    if (d.prerequisites) {
      await db.query('DELETE FROM course_prerequisites WHERE course_id=$1', [before.id]);
      for (const pr of d.prerequisites) if (pr !== before.id) await db.query('INSERT INTO course_prerequisites(course_id,prerequisite_course_id) VALUES ($1,$2)', [before.id, pr]);
    }
    await audit(req, 'course.update', 'course', c.id, before, c, db);
    return c;
  });
  res.json(r);
}));

// ----------------------------------------------------------------- curricula (ACA-03)
router.get('/curricula', ah(async (req, res) => {
  const w = ['1=1']; const prm = [];
  if (req.query.program_id) { prm.push(req.query.program_id); w.push(`cu.program_id=$${prm.length}`); }
  res.json(await rows(`SELECT cu.*, p.name AS program_name, p.department_id, d.name AS department_name,
     COALESCE((SELECT json_agg(json_build_object('id', cc.id, 'course_id', c.id, 'code', c.code, 'title', c.title, 'semester_no', cc.semester_no, 'is_required', cc.is_required) ORDER BY cc.semester_no, c.code)
        FROM curriculum_courses cc JOIN courses c ON c.id=cc.course_id WHERE cc.curriculum_id=cu.id), '[]') AS courses
     FROM curricula cu JOIN academic_programs p ON p.id=cu.program_id JOIN departments d ON d.id=p.department_id WHERE ${w.join(' AND ')} ORDER BY d.name, p.name, cu.version`, prm));
}));
router.post('/curricula', ah(async (req, res) => {
  const d = body(req, z.object({ program_id: id, version: z.string().min(1), effective_from: dateStr.optional() }));
  const prog = await one('SELECT * FROM academic_programs WHERE id=$1', [d.program_id]); if (!prog) throw badRequest('Unknown program');
  if (!canManageCourse(req, prog.department_id)) throw forbidden();
  const r = await one('INSERT INTO curricula(program_id,version,effective_from) VALUES ($1,$2,$3) RETURNING *', [d.program_id, d.version, d.effective_from || null]);
  await audit(req, 'curriculum.create', 'curriculum', r.id, null, r);
  res.status(201).json(r);
}));
router.post('/curricula/:id/courses', ah(async (req, res) => {
  const d = body(req, z.object({ course_id: id, semester_no: z.coerce.number().int().min(1).max(12).optional(), is_required: z.boolean().default(true) }));
  const cu = await one('SELECT cu.*, p.department_id FROM curricula cu JOIN academic_programs p ON p.id=cu.program_id WHERE cu.id=$1', [req.params.id]); if (!cu) throw notFound();
  if (!canManageCourse(req, cu.department_id)) throw forbidden();
  const r = await one('INSERT INTO curriculum_courses(curriculum_id,course_id,semester_no,is_required) VALUES ($1,$2,$3,$4) RETURNING *', [cu.id, d.course_id, d.semester_no || null, d.is_required]);
  await audit(req, 'curriculum.course_add', 'curriculum', cu.id, null, r);
  res.status(201).json(r);
}));
router.delete('/curricula/:id/courses/:ccid', ah(async (req, res) => {
  const cu = await one('SELECT cu.*, p.department_id FROM curricula cu JOIN academic_programs p ON p.id=cu.program_id WHERE cu.id=$1', [req.params.id]); if (!cu) throw notFound();
  if (!canManageCourse(req, cu.department_id)) throw forbidden();
  const r = await one('DELETE FROM curriculum_courses WHERE id=$1 AND curriculum_id=$2 RETURNING *', [req.params.ccid, cu.id]); if (!r) throw notFound();
  await audit(req, 'curriculum.course_remove', 'curriculum', cu.id, r, null);
  res.json({ ok: true });
}));

// ----------------------------------------------------------------- rooms (ACA-08)
router.get('/rooms', ah(async (req, res) => res.json(await rows('SELECT * FROM classrooms ORDER BY building, room_code'))));
const roomSchema = z.object({ building: z.string().optional().nullable(), room_code: z.string().min(2), capacity: z.coerce.number().int().min(1).max(2000),
  room_type: z.enum(['Classroom', 'Laboratory', 'Hall']).default('Classroom'), equipment: z.string().optional().nullable(), is_active: z.boolean().default(true) });
router.post('/rooms', requirePerm('academic.manage'), ah(async (req, res) => {
  const d = body(req, roomSchema);
  const r = await one('INSERT INTO classrooms(building,room_code,capacity,room_type,equipment,is_active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [d.building || null, d.room_code, d.capacity, d.room_type, d.equipment || null, d.is_active]);
  await audit(req, 'room.create', 'room', r.id, null, r);
  res.status(201).json(r);
}));
router.patch('/rooms/:id', requirePerm('academic.manage'), ah(async (req, res) => {
  const d = body(req, roomSchema.partial());
  const before = await one('SELECT * FROM classrooms WHERE id=$1', [req.params.id]); if (!before) throw notFound();
  const m = { ...before, ...d };
  const r = await one('UPDATE classrooms SET building=$2,room_code=$3,capacity=$4,room_type=$5,equipment=$6,is_active=$7 WHERE id=$1 RETURNING *', [before.id, m.building, m.room_code, m.capacity, m.room_type, m.equipment, m.is_active]);
  await audit(req, 'room.update', 'room', r.id, before, r);
  res.json(r);
}));
module.exports = router;
