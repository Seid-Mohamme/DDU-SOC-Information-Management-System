const router = require('express').Router();
const { z, ah, body, pageParams, meta, id, optId } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit, history } = require('../lib/audit');
const { can, assertCan, unitsFor, usersWithPerm, unitInboxUsers } = require('../lib/permissions');
const { notify } = require('../lib/notify');
const { simpleRef } = require('../lib/refno');
const { notFound, forbidden, badRequest, conflict } = require('../lib/errors');

router.use(requirePerm('offering.view'));

/** Record-level scoping of offerings by role (IAM-03). Returns {sql, params} to AND into a WHERE. */
function scopeSql(req, alias = 'o', startIdx = 1) {
  const a = req.auth; const ors = []; const params = []; const $ = (v) => { params.push(v); return `$${startIdx + params.length - 1}`; };
  if (can(a, 'offering.approve') || can(a, 'report.school')) return { sql: 'TRUE', params };
  if (can(a, 'offering.review')) ors.push(`${alias}.status <> 'Draft'`);
  if (can(a, 'schedule.manage') || can(a, 'schedule.approve')) ors.push(`${alias}.status = 'Approved'`);
  const units = unitsFor(a, 'offering.manage');
  if (units === null) ors.push('TRUE'); else if (units.length) ors.push(`${alias}.department_id = ANY(${$(units)}::int[])`);
  if (a.employee) ors.push(`(${alias}.status = 'Approved' AND EXISTS (SELECT 1 FROM offering_sections s JOIN offering_instructors oi ON oi.section_id=s.id WHERE s.offering_id=${alias}.id AND oi.employee_id=${$(a.employee.id)}))`);
  return { sql: ors.length ? `(${ors.join(' OR ')})` : 'FALSE', params };
}

const BASE = `SELECT o.*, c.code AS course_code, c.title AS course_title, c.credit_value, c.lecture_hours, c.lab_hours, d.name AS department_name, d.code AS department_code,
      pt.name AS program_type_name, ap.name AS period_name,
      (SELECT count(*)::int FROM offering_sections s WHERE s.offering_id=o.id) AS section_count
   FROM course_offerings o JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=o.department_id
   JOIN program_types pt ON pt.id=o.program_type_id JOIN academic_periods ap ON ap.id=o.academic_period_id`;

router.get('/', ah(async (req, res) => {
  const p = pageParams(req.query, 50); const sc = scopeSql(req);
  const w = [sc.sql]; const prm = [...sc.params];
  const add = (c, v) => { prm.push(v); w.push(c.replace('?', `$${prm.length}`)); };
  if (req.query.period_id) add('o.academic_period_id = ?', req.query.period_id);
  if (req.query.department_id) add('o.department_id = ?', req.query.department_id);
  if (req.query.status) add('o.status = ?', req.query.status);
  if (req.query.program_type_id) add('o.program_type_id = ?', req.query.program_type_id);
  if (req.query.q) { prm.push(`%${req.query.q}%`); w.push(`(c.code ILIKE $${prm.length} OR c.title ILIKE $${prm.length})`); }
  const total = (await one(`SELECT count(*)::int n FROM course_offerings o JOIN courses c ON c.id=o.course_id WHERE ${w.join(' AND ')}`, prm)).n;
  const data = await rows(`${BASE} WHERE ${w.join(' AND ')} ORDER BY o.updated_at DESC, o.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm);
  res.json({ data, meta: meta(p, total) });
}));

async function loadOffering(req, oid, { forWrite = false } = {}) {
  const sc = scopeSql(req, 'o', 2);
  const o = await one(`${BASE} WHERE o.id=$1 AND ${sc.sql}`, [oid, ...sc.params]);
  if (!o) throw notFound();
  return o;
}
async function detail(o) {
  const sections = await rows('SELECT * FROM offering_sections WHERE offering_id=$1 ORDER BY section_code', [o.id]);
  const inst = await rows(`SELECT oi.*, e.full_name, e.department_id AS employee_department_id FROM offering_instructors oi JOIN employees e ON e.id=oi.employee_id
     WHERE oi.section_id = ANY($1::int[]) ORDER BY e.full_name`, [sections.map((s) => s.id)]);
  const hist = await rows(`SELECT h.*, COALESCE(e.full_name,u.username) AS actor_name FROM status_history h LEFT JOIN users u ON u.id=h.actor_id LEFT JOIN employees e ON e.user_id=h.actor_id
     WHERE h.entity_type='course_offering' AND h.entity_id=$1 ORDER BY h.created_at, h.id`, [o.id]);
  return { ...o, sections: sections.map((s) => ({ ...s, instructors: inst.filter((i) => i.section_id === s.id) })), history: hist };
}
router.get('/summary', ah(async (req, res) => {
  const sc = scopeSql(req); const prm = [...sc.params]; let pw = '';
  if (req.query.period_id) { prm.push(req.query.period_id); pw = ` AND o.academic_period_id=$${prm.length}`; }
  res.json(await rows(`SELECT d.id AS department_id, d.name AS department_name, o.status, count(*)::int AS n FROM course_offerings o JOIN departments d ON d.id=o.department_id WHERE ${sc.sql}${pw} GROUP BY d.id, d.name, o.status ORDER BY d.name`, prm));
}));
router.get('/:id', ah(async (req, res) => res.json(await detail(await loadOffering(req, req.params.id)))));

// ACA-03: course must be in an approved curriculum of the department unless an exception is recorded
async function curriculumCheck(db, courseId, departmentId) {
  const r = await db.one(`SELECT 1 FROM curriculum_courses cc JOIN curricula cu ON cu.id=cc.curriculum_id AND cu.status='Approved'
      JOIN academic_programs ap ON ap.id=cu.program_id WHERE cc.course_id=$1 AND ap.department_id=$2 LIMIT 1`, [courseId, departmentId]);
  return !!r;
}
const sectionSchema = z.object({ section_code: z.string().min(1), student_group: z.string().optional().nullable(), capacity: z.coerce.number().int().min(1).optional().nullable(),
  instructors: z.array(z.object({ employee_id: id, role: z.string().default('Lecturer'), allocation_share: z.coerce.number().gt(0).lte(1).default(1) })).default([]) });
const createSchema = z.object({ course_id: id, academic_period_id: id, program_type_id: id, department_id: id, enrollment_estimate: z.coerce.number().int().min(0).optional().nullable(),
  delivery_group: z.string().optional().nullable(), notes: z.string().optional().nullable(), exception_reason: z.string().optional().nullable(), sections: z.array(sectionSchema).default([]) });

async function writeSections(db, offeringId, sections) {
  await db.query('DELETE FROM offering_sections WHERE offering_id=$1', [offeringId]);
  const seen = new Set();
  for (const s of sections) {
    if (seen.has(s.section_code)) throw badRequest(`Duplicate section ${s.section_code}`); seen.add(s.section_code);
    const row = await db.one('INSERT INTO offering_sections(offering_id,section_code,student_group,capacity) VALUES ($1,$2,$3,$4) RETURNING id', [offeringId, s.section_code, s.student_group || null, s.capacity || null]);
    const emps = new Set();
    for (const i of s.instructors) {
      if (emps.has(i.employee_id)) throw badRequest(`Instructor listed twice in section ${s.section_code}`); emps.add(i.employee_id);
      const e = await db.one("SELECT id, is_instructor, employment_status FROM employees WHERE id=$1", [i.employee_id]);
      if (!e || !e.is_instructor || e.employment_status !== 'Active') throw badRequest('Only active instructors can be allocated');
      await db.query('INSERT INTO offering_instructors(section_id,employee_id,role,allocation_share) VALUES ($1,$2,$3,$4)', [row.id, i.employee_id, i.role, i.allocation_share]);
    }
  }
}

router.post('/', ah(async (req, res) => {
  const d = body(req, createSchema);
  assertCan(req, 'offering.manage', d.department_id);
  const out = await tx(async (db) => {
    const inCurr = await curriculumCheck(db, d.course_id, d.department_id);
    if (!inCurr && !d.exception_reason) throw badRequest('Course is not in an approved curriculum of this department. Provide an exception reason to propose it.');
    const ref = await simpleRef(db, 'OFF');
    const o = await db.one(`INSERT INTO course_offerings(offering_ref,course_id,academic_period_id,program_type_id,department_id,enrollment_estimate,delivery_group,notes,is_exception,exception_reason,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [ref, d.course_id, d.academic_period_id, d.program_type_id, d.department_id, d.enrollment_estimate ?? null, d.delivery_group || null, d.notes || null, !inCurr, inCurr ? null : d.exception_reason, req.user.id]);
    await writeSections(db, o.id, d.sections);
    await history(req, db, 'course_offering', o.id, null, 'Draft', 'Created');
    await audit(req, 'offering.create', 'course_offering', o.id, null, o, db);
    return o;
  });
  res.status(201).json(await detail(await loadOffering(req, out.id)));
}));

router.put('/:id', ah(async (req, res) => {
  const o = await loadOffering(req, req.params.id);
  assertCan(req, 'offering.manage', o.department_id);
  if (!['Draft', 'Returned'].includes(o.status)) throw conflict(`An offering in status ${o.status} cannot be edited`);
  const d = body(req, createSchema.pick({ enrollment_estimate: true, delivery_group: true, notes: true, exception_reason: true, sections: true }).partial());
  await tx(async (db) => {
    await db.query('UPDATE course_offerings SET enrollment_estimate=COALESCE($2,enrollment_estimate), delivery_group=COALESCE($3,delivery_group), notes=COALESCE($4,notes), exception_reason=COALESCE($5,exception_reason), updated_at=now() WHERE id=$1',
      [o.id, d.enrollment_estimate ?? null, d.delivery_group ?? null, d.notes ?? null, d.exception_reason ?? null]);
    if (d.sections) await writeSections(db, o.id, d.sections);
    await audit(req, 'offering.update', 'course_offering', o.id, null, { sections: d.sections ? d.sections.length : undefined }, db);
  });
  res.json(await detail(await loadOffering(req, o.id)));
}));

router.delete('/:id', ah(async (req, res) => {
  const o = await loadOffering(req, req.params.id);
  assertCan(req, 'offering.manage', o.department_id);
  if (o.status !== 'Draft') throw conflict('Only draft offerings can be removed; use Return for corrections');
  await tx(async (db) => { await db.query('DELETE FROM course_offerings WHERE id=$1', [o.id]); await audit(req, 'offering.delete_draft', 'course_offering', o.id, o, null, db); });
  res.json({ ok: true });
}));

/** Explicit state transitions only - no generic "set status" endpoint (Design s11). */
async function transition(req, o, from, to, note, afterFn) {
  if (!from.includes(o.status)) throw conflict(`Cannot move an offering from ${o.status} to ${to}`);
  await tx(async (db) => {
    const bump = o.status === 'Returned' && to === 'Submitted' ? 1 : 0;
    await db.query('UPDATE course_offerings SET status=$2, version=version+$3, updated_at=now() WHERE id=$1', [o.id, to, bump]);
    await history(req, db, 'course_offering', o.id, o.status, to, note);
    await audit(req, `offering.${to.toLowerCase()}`, 'course_offering', o.id, { status: o.status }, { status: to, note }, db);
    if (afterFn) await afterFn(db);
  });
}
const link = (o) => `/offerings/${o.id}`;

router.post('/:id/submit', ah(async (req, res) => {
  const o = await loadOffering(req, req.params.id);
  assertCan(req, 'offering.manage', o.department_id);
  const det = await detail(o);
  if (!det.sections.length) throw badRequest('Add at least one section before submitting');
  if (det.sections.some((s) => !s.instructors.length)) throw badRequest('Every section needs at least one proposed instructor');
  await transition(req, o, ['Draft', 'Returned'], 'Submitted', 'Submitted to Course Offering Committee', async (db) => {
    await notify(db, await usersWithPerm(db, 'offering.review'), { type: 'offering.submitted', title: `Course offering submitted: ${o.course_code}`, message: `${o.department_name} - ${o.period_name}`, link: link(o), sourceType: 'course_offering', sourceId: o.id });
  });
  res.json(await detail(await loadOffering(req, o.id)));
}));
router.post('/submit-all', ah(async (req, res) => {
  const d = body(req, z.object({ department_id: id, academic_period_id: id }));
  assertCan(req, 'offering.manage', d.department_id);
  const list = await rows(`SELECT o.id FROM course_offerings o WHERE o.department_id=$1 AND o.academic_period_id=$2 AND o.status IN ('Draft','Returned')
     AND EXISTS (SELECT 1 FROM offering_sections s WHERE s.offering_id=o.id) AND NOT EXISTS (SELECT 1 FROM offering_sections s WHERE s.offering_id=o.id AND NOT EXISTS (SELECT 1 FROM offering_instructors oi WHERE oi.section_id=s.id))`, [d.department_id, d.academic_period_id]);
  for (const x of list) {
    const o = await loadOffering(req, x.id);
    await transition(req, o, ['Draft', 'Returned'], 'Submitted', 'Submitted to Course Offering Committee (batch)', async (db) => {
      await notify(db, await usersWithPerm(db, 'offering.review'), { type: 'offering.submitted', title: `Course offering submitted: ${o.course_code}`, link: link(o), sourceType: 'course_offering', sourceId: o.id });
    });
  }
  res.json({ submitted: list.length });
}));
router.post('/:id/review', requirePerm('offering.review'), ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['recommend', 'return']), comments: z.string().optional() }));
  if (d.decision === 'return' && !d.comments) throw badRequest('Comments are required when returning an offering');
  const o = await loadOffering(req, req.params.id);
  const to = d.decision === 'recommend' ? 'Recommended' : 'Returned';
  await transition(req, o, ['Submitted'], to, d.comments, async (db) => {
    const targets = [...(await unitInboxUsers(db, o.department_id)), ...(d.decision === 'recommend' ? await usersWithPerm(db, 'offering.approve') : [])];
    await notify(db, targets, { type: `offering.${to.toLowerCase()}`, title: `Course offering ${to.toLowerCase()}: ${o.course_code}`, message: d.comments, link: link(o), sourceType: 'course_offering', sourceId: o.id });
  });
  res.json(await detail(await loadOffering(req, o.id)));
}));
router.post('/:id/approve', requirePerm('offering.approve'), ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['approve', 'return']).default('approve'), comments: z.string().optional() }));
  if (d.decision === 'return' && !d.comments) throw badRequest('Comments are required when returning an offering');
  const o = await loadOffering(req, req.params.id);
  const to = d.decision === 'approve' ? 'Approved' : 'Returned';
  await transition(req, o, ['Recommended'], to, d.comments, async (db) => {
    const targets = [...(await unitInboxUsers(db, o.department_id)), ...(to === 'Approved' ? await usersWithPerm(db, 'schedule.manage') : [])];
    await notify(db, targets, { type: `offering.${to.toLowerCase()}`, title: `Course offering ${to.toLowerCase()}: ${o.course_code}`, message: d.comments, link: link(o), sourceType: 'course_offering', sourceId: o.id });
  });
  res.json(await detail(await loadOffering(req, o.id)));
}));
module.exports = router;
module.exports.scopeSql = scopeSql;
