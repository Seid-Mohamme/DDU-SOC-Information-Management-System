const router = require('express').Router();
const { z, ah, body, id, optId } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit, history } = require('../lib/audit');
const { can, assertCan, unitsFor, usersWithPerm } = require('../lib/permissions');
const { notify } = require('../lib/notify');
const { computeWorkload } = require('../lib/workload');
const { badRequest, notFound, forbidden } = require('../lib/errors');

router.use(requirePerm('workload.view_own', 'workload.manage', 'workload.monitor', 'workload.rules'));
const needPeriod = (req) => { const p = req.query.period_id || req.body?.academic_period_id; if (!p && !req.query.year_id) throw badRequest('period_id (or year_id) is required'); return p ? Number(p) : null; };
const yearOf = (req) => (req.query.year_id && !req.query.period_id ? Number(req.query.year_id) : undefined);

router.get('/mine', ah(async (req, res) => {
  if (!req.employee) return res.json({ instructors: [] });
  res.json(await computeWorkload({ periodId: needPeriod(req), yearId: yearOf(req), employeeId: req.employee.id }));
}));
router.get('/department', requirePerm('workload.manage', 'workload.monitor'), ah(async (req, res) => {
  const dept = Number(req.query.department_id); if (!dept) throw badRequest('department_id is required');
  if (!can(req.auth, 'workload.monitor')) assertCan(req, 'workload.manage', dept);
  const r = await computeWorkload({ periodId: needPeriod(req), yearId: yearOf(req), departmentId: dept });
  r.submission = await one('SELECT * FROM workload_submissions WHERE department_id=$1 AND academic_period_id=$2', [dept, r.period_id]);
  res.json(r);
}));
router.get('/school', requirePerm('workload.monitor'), ah(async (req, res) => {
  const r = await computeWorkload({ periodId: needPeriod(req), yearId: yearOf(req) });
  r.submissions = await rows(`SELECT s.*, d.name AS department_name FROM workload_submissions s JOIN departments d ON d.id=s.department_id WHERE s.academic_period_id=COALESCE($1, s.academic_period_id)`, [r.period_id]);
  r.departments = await rows("SELECT id, name FROM departments WHERE unit_type='department' AND is_active ORDER BY name");
  res.json(r);
}));
// traceability (LOAD-02): every figure -> source assignments
router.get('/instructors/:eid', ah(async (req, res) => {
  const e = await one('SELECT * FROM employees WHERE id=$1', [req.params.eid]); if (!e) throw notFound();
  const own = req.employee && req.employee.id === e.id;
  if (!own && !can(req.auth, 'workload.monitor')) assertCan(req, 'workload.manage', e.department_id);
  const r = await computeWorkload({ periodId: needPeriod(req), yearId: yearOf(req), employeeId: e.id });
  res.json(r.instructors[0] ? { ...r.instructors[0], rule_version: r.rule_version, standard: r.standard } : null);
}));

// ---- rules (versioned, LOAD-04)
router.get('/rules', ah(async (req, res) => res.json(await rows(`SELECT r.*, pt.name AS program_type_name FROM workload_rules r LEFT JOIN program_types pt ON pt.id=r.program_type_id ORDER BY r.is_active DESC, r.name, r.version DESC`))));
const ruleSchema = z.object({ name: z.string().min(2), program_type_id: optId, lecture_factor: z.coerce.number().min(0).max(10), lab_factor: z.coerce.number().min(0).max(10),
  repeat_lecture_factor: z.coerce.number().min(0).max(10).default(1), min_hours: z.coerce.number().min(0).optional().nullable(), max_hours: z.coerce.number().min(0).optional().nullable(), notes: z.string().optional().nullable() });
router.post('/rules', requirePerm('workload.rules'), ah(async (req, res) => {
  const d = body(req, ruleSchema);
  const r = await one(`INSERT INTO workload_rules(name,program_type_id,lecture_factor,lab_factor,repeat_lecture_factor,min_hours,max_hours,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [d.name, d.program_type_id || null, d.lecture_factor, d.lab_factor, d.repeat_lecture_factor, d.min_hours ?? null, d.max_hours ?? null, d.notes || null]);
  await audit(req, 'workload_rule.create', 'workload_rule', r.id, null, r);
  res.status(201).json(r);
}));
// editing creates a new version; the old one is retired but kept for traceability of past results
router.put('/rules/:id', requirePerm('workload.rules'), ah(async (req, res) => {
  const d = body(req, ruleSchema.partial());
  const old = await one('SELECT * FROM workload_rules WHERE id=$1', [req.params.id]); if (!old) throw notFound();
  const m = { ...old, ...d };
  const r = await tx(async (db) => {
    await db.query('UPDATE workload_rules SET is_active=false WHERE id=$1', [old.id]);
    const n = await db.one(`INSERT INTO workload_rules(name,program_type_id,lecture_factor,lab_factor,repeat_lecture_factor,min_hours,max_hours,version,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [m.name, m.program_type_id || null, m.lecture_factor, m.lab_factor, m.repeat_lecture_factor, m.min_hours ?? null, m.max_hours ?? null, old.version + 1, m.notes || null]);
    await audit(req, 'workload_rule.new_version', 'workload_rule', n.id, old, n, db);
    return n;
  });
  res.json(r);
}));

// ---- adjustments (LOAD-06)
router.get('/adjustments', ah(async (req, res) => {
  const per = needPeriod(req); const units = unitsFor(req.auth, 'workload.manage');
  const mon = can(req.auth, 'workload.monitor');
  const data = await rows(`SELECT a.*, e.full_name, e.department_id FROM workload_adjustments a JOIN employees e ON e.id=a.employee_id WHERE a.academic_period_id=$1 ORDER BY a.created_at DESC`, [per]);
  res.json(data.filter((a) => mon || units === null || (units && units.includes(a.department_id)) || (req.employee && a.employee_id === req.employee.id)));
}));
router.post('/adjustments', requirePerm('workload.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ employee_id: id, academic_period_id: id, hours: z.coerce.number().min(-40).max(40), reason: z.string().min(5) }));
  const e = await one('SELECT * FROM employees WHERE id=$1', [d.employee_id]); if (!e) throw badRequest('Unknown employee');
  assertCan(req, 'workload.manage', e.department_id);
  const r = await one('INSERT INTO workload_adjustments(employee_id,academic_period_id,hours,reason,requested_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.employee_id, d.academic_period_id, d.hours, d.reason, req.user.id]);
  await audit(req, 'workload_adjustment.request', 'workload_adjustment', r.id, null, r);
  await notify(null, await usersWithPerm(require('../db').db, 'workload.monitor'), { type: 'workload.adjustment', title: `Workload adjustment awaiting approval (${e.full_name})`, link: '/workloads', sourceType: 'workload_adjustment', sourceId: r.id });
  res.status(201).json(r);
}));
router.post('/adjustments/:id/review', requirePerm('workload.monitor'), ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['Approved', 'Rejected']) }));
  const r = await one("UPDATE workload_adjustments SET status=$2, approved_by=$3 WHERE id=$1 AND status='Pending' RETURNING *", [req.params.id, d.decision, req.user.id]);
  if (!r) throw notFound('Pending adjustment not found');
  await audit(req, `workload_adjustment.${d.decision.toLowerCase()}`, 'workload_adjustment', r.id, null, r);
  res.json(r);
}));

// ---- submission for school monitoring (LOAD-07)
router.get('/submissions', ah(async (req, res) => {
  const per = needPeriod(req); const units = unitsFor(req.auth, 'workload.manage');
  const all = await rows(`SELECT s.*, d.name AS department_name FROM workload_submissions s JOIN departments d ON d.id=s.department_id WHERE s.academic_period_id=$1`, [per]);
  res.json(can(req.auth, 'workload.monitor') ? all : all.filter((s) => units === null || (units && units.includes(s.department_id))));
}));
router.post('/submit', requirePerm('workload.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ department_id: id, academic_period_id: id }));
  assertCan(req, 'workload.manage', d.department_id);
  const calc = await computeWorkload({ periodId: d.academic_period_id, departmentId: d.department_id });
  const out = await tx(async (db) => {
    for (const inst of calc.instructors) {
      const rec = await db.one(`INSERT INTO workload_records(employee_id,academic_period_id,status,rule_version,total_hours,snapshot_at) VALUES ($1,$2,'Submitted',$3,$4,now())
        ON CONFLICT (employee_id, academic_period_id) DO UPDATE SET status='Submitted', rule_version=$3, total_hours=$4, snapshot_at=now() RETURNING id`, [inst.employee.id, d.academic_period_id, calc.rule_version, inst.total_hours]);
      await db.query('DELETE FROM workload_items WHERE record_id=$1', [rec.id]);
      for (const it of inst.items) await db.query('INSERT INTO workload_items(record_id,offering_instructor_id,program_type_id,course_code,section_code,component,hours) VALUES ($1,$2,$3,$4,$5,$6,$7)', [rec.id, it.offering_instructor_id, it.program_type_id, it.course_code, it.section_code, it.component, it.hours]);
    }
    const prev = await db.one('SELECT status FROM workload_submissions WHERE department_id=$1 AND academic_period_id=$2', [d.department_id, d.academic_period_id]);
    const s = await db.one(`INSERT INTO workload_submissions(department_id,academic_period_id,status,submitted_by,submitted_at) VALUES ($1,$2,'Submitted',$3,now())
       ON CONFLICT (department_id, academic_period_id) DO UPDATE SET status='Submitted', submitted_by=$3, submitted_at=now(), reviewed_by=NULL, reviewed_at=NULL, review_comment=NULL RETURNING *`, [d.department_id, d.academic_period_id, req.user.id]);
    await history(req, db, 'workload_submission', s.id, prev ? prev.status : null, 'Submitted', `${calc.instructors.length} instructors, rule ${calc.rule_version}`);
    await audit(req, 'workload.submit', 'workload_submission', s.id, null, { instructors: calc.instructors.length, rule_version: calc.rule_version }, db);
    const dep = await db.one('SELECT name FROM departments WHERE id=$1', [d.department_id]);
    await notify(db, await usersWithPerm(db, 'workload.monitor'), { type: 'workload.submitted', title: `Workload submitted: ${dep.name}`, link: '/workloads', sourceType: 'workload_submission', sourceId: s.id });
    return s;
  });
  res.status(201).json(out);
}));
router.post('/submissions/:id/review', requirePerm('workload.monitor'), ah(async (req, res) => {
  const d = body(req, z.object({ decision: z.enum(['Accepted', 'Returned']), comment: z.string().optional() }));
  if (d.decision === 'Returned' && !d.comment) throw badRequest('Comment required when returning');
  const s = await one('SELECT * FROM workload_submissions WHERE id=$1', [req.params.id]); if (!s) throw notFound();
  if (s.status !== 'Submitted') throw badRequest('Only submitted workloads can be reviewed');
  await tx(async (db) => {
    await db.query('UPDATE workload_submissions SET status=$2, reviewed_by=$3, reviewed_at=now(), review_comment=$4 WHERE id=$1', [s.id, d.decision, req.user.id, d.comment || null]);
    await history(req, db, 'workload_submission', s.id, 'Submitted', d.decision, d.comment);
    await audit(req, `workload.${d.decision.toLowerCase()}`, 'workload_submission', s.id, s, d, db);
    await notify(db, await usersWithPerm(db, 'workload.manage', s.department_id), { type: 'workload.reviewed', title: `Workload ${d.decision.toLowerCase()}`, message: d.comment, link: '/workloads', sourceType: 'workload_submission', sourceId: s.id });
  });
  res.json({ ok: true });
}));
module.exports = router;
