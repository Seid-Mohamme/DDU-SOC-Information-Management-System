const router = require('express').Router();
const { ah } = require('../lib/util');
const { rows, one } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { can, unitsFor } = require('../lib/permissions');
const { taskVisibleSql, letterVisibleSql, inboxUnits } = require('../lib/access');
const { getSettings } = require('../lib/settings');
const { computeWorkload } = require('../lib/workload');
const { forbidden, badRequest } = require('../lib/errors');
const { formatEthiopian } = require('../lib/ethiopianDate');

const DONE = "('Response Submitted','Approved','Completed','Archived')";
const ints = (a) => `ARRAY[${a.map(Number).filter(Number.isInteger).join(',')}]::int[]`;
const D = (ids, col) => (ids ? `${col} = ANY(${ints(ids)})` : 'TRUE');
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

/** PERF-06: department scope. School-level => any/all; department-level => only permitted units. */
function deptScope(req) {
  const requested = req.query.department_id ? [Number(req.query.department_id)].filter(Number.isInteger) : null;
  if (can(req.auth, 'report.school')) return requested;
  const units = unitsFor(req.auth, 'report.department');
  if (units === null) return requested;
  if (!units.length) throw forbidden();
  if (requested) { if (!requested.every((r) => units.includes(r))) throw forbidden('You cannot report on that department'); return requested; }
  return units;
}
const dateRange = (q, col) => {
  const w = []; const p = [];
  if (q.from) { p.push(q.from); w.push(`${col} >= $${p.length}::date`); }
  if (q.to) { p.push(q.to); w.push(`${col} < ($${p.length}::date + 1)`); }
  return { sql: w.length ? w.join(' AND ') : 'TRUE', params: p };
};

const DEFS = {
  letter_response_rate: 'Recipients whose response was accepted ÷ recipients required to respond × 100 (draft letters excluded)',
  overdue_correspondence: 'Response-required recipient items not yet responded to whose deadline (+ grace) has passed',
  median_response_hours: 'Median of (response submitted time − received/delivered time) in hours, for recipients that responded',
  task_completion_rate: 'Completed tasks ÷ tasks in the cohort (created in the period; cancelled excluded) × 100',
  on_time_task_rate: 'Tasks completed on/before their due date ÷ completed tasks × 100',
  decision_implementation_rate: 'Verified-closed decisions ÷ actionable decisions due in the period × 100 (informational excluded)',
  offering_readiness: 'Approved offerings ÷ planned offerings (all statuses) × 100',
  timetable_publication_progress: 'Sections of approved offerings that appear in a published timetable ÷ sections of approved offerings × 100',
  workload_submission_coverage: 'Departments that submitted workload ÷ active departments × 100',
  invigilation_coverage: 'Required invigilator slots filled ÷ total required slots × 100',
};

function csvOut(res, title, columns, data, meta) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [`# ${title}`, `# Generated: ${meta.generated_at} (${meta.generated_at_ec})`, `# Filters: ${JSON.stringify(meta.filters)}`, ...(meta.definitions ? [`# Definitions: ${JSON.stringify(meta.definitions)}`] : []),
    columns.map((c) => esc(c.label)).join(','), ...data.map((r) => columns.map((c) => esc(r[c.key])).join(','))];
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${title.toLowerCase().replace(/\W+/g, '_')}.csv"` }).send('﻿' + lines.join('\r\n'));
}
function send(req, res, title, columns, data, extra = {}) {
  const now = new Date();
  const meta = { generated_at: now.toISOString(), generated_at_ec: formatEthiopian(now), filters: { department_id: req.query.department_id || null, period_id: req.query.period_id || null, from: req.query.from || null, to: req.query.to || null }, ...extra };
  if (req.query.format === 'csv') return csvOut(res, title, columns, data, meta);
  return res.json({ title, columns, rows: data, meta });
}

router.use(requirePerm('report.school', 'report.department'));

// -------------------------------------------------------------------------- overview KPIs (PERF-01..06, 08)
async function kpis(req, ids) {
  const s = await getSettings(); const g = Number(s.grace_hours) || 0; const per = req.query.period_id ? Number(req.query.period_id) : null;
  const lr = dateRange(req.query, 'l.sent_at'); const tr = dateRange(req.query, 't.created_at'); const dr = dateRange(req.query, 'd.due_at');
  const taskDept = `JOIN (SELECT DISTINCT ta.task_id, COALESCE(ta.unit_id, e.department_id) AS dept_id FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id) td ON td.task_id=t.id`;
  const [L, T, De, O, TT, W, I] = await Promise.all([
    one(`SELECT count(*)::int AS recipients, count(*) FILTER (WHERE r.response_required)::int AS requiring,
        count(*) FILTER (WHERE r.response_required AND r.recipient_status IN ('Approved','Completed','Archived'))::int AS accepted,
        count(*) FILTER (WHERE r.response_required AND r.recipient_status NOT IN ${DONE} AND r.due_at + make_interval(hours => ${g}) < now())::int AS overdue,
        count(*) FILTER (WHERE r.response_required AND r.recipient_status NOT IN ${DONE})::int AS pending,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (r.response_submitted_at - COALESCE(r.received_at, r.delivered_at)))/3600) FILTER (WHERE r.response_submitted_at IS NOT NULL) AS median_h,
        count(DISTINCT l.id)::int AS letters
      FROM letter_recipients r JOIN letters l ON l.id=r.letter_id WHERE l.status<>'Draft' AND ${lr.sql} AND ${D(ids, 'r.recipient_unit_id')}`, lr.params),
    one(`SELECT count(DISTINCT t.id)::int AS total, count(DISTINCT t.id) FILTER (WHERE t.status='Completed')::int AS completed,
        count(DISTINCT t.id) FILTER (WHERE t.status='Completed' AND (t.due_at IS NULL OR t.completed_at <= t.due_at))::int AS on_time,
        count(DISTINCT t.id) FILTER (WHERE t.status IN ('Pending','In Progress','Returned') AND t.due_at + make_interval(hours => ${g}) < now())::int AS overdue,
        count(DISTINCT t.id) FILTER (WHERE t.status IN ('Pending','In Progress','Returned','Submitted'))::int AS open
      FROM tasks t ${taskDept} WHERE t.status<>'Cancelled' AND ${tr.sql} AND ${D(ids, 'td.dept_id')}`, tr.params),
    one(`SELECT count(*)::int AS due, count(*) FILTER (WHERE d.status='Closed')::int AS closed,
        count(*) FILTER (WHERE d.status IN ('Active','In Progress','Returned') AND d.due_at + make_interval(hours => ${g}) < now())::int AS overdue,
        count(*) FILTER (WHERE d.status IN ('Active','In Progress','Returned','Implemented'))::int AS open,
        COALESCE(avg(EXTRACT(DAY FROM now() - d.created_at)) FILTER (WHERE d.status IN ('Active','In Progress','Returned','Implemented')),0)::numeric(6,1) AS avg_age
      FROM decisions d WHERE NOT d.is_informational AND ${dr.sql} AND ${D(ids, 'd.responsible_unit_id')}`, dr.params),
    one(`SELECT count(*)::int AS planned, count(*) FILTER (WHERE o.status='Approved')::int AS approved, count(*) FILTER (WHERE o.status IN ('Submitted','Recommended'))::int AS in_review
      FROM course_offerings o WHERE ${per ? `o.academic_period_id=${per}` : 'TRUE'} AND ${D(ids, 'o.department_id')}`),
    one(`SELECT count(*)::int AS approved_sections, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM schedule_sessions ss JOIN timetables tt ON tt.id=ss.timetable_id AND tt.status='Published' WHERE ss.section_id=sec.id))::int AS published_sections
      FROM offering_sections sec JOIN course_offerings o ON o.id=sec.offering_id WHERE o.status='Approved' AND ${per ? `o.academic_period_id=${per}` : 'TRUE'} AND ${D(ids, 'o.department_id')}`),
    one(`SELECT count(*)::int AS depts, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM workload_submissions ws WHERE ws.department_id=d.id ${per ? `AND ws.academic_period_id=${per}` : ''} AND ws.status IN ('Submitted','Accepted')))::int AS submitted
      FROM departments d WHERE d.unit_type='department' AND d.is_active AND ${D(ids, 'd.id')}`),
    one(`SELECT COALESCE(sum(s.required_invigilators),0)::int AS required, COALESCE(sum(LEAST(s.required_invigilators, a.n)),0)::int AS filled
      FROM exam_sessions s JOIN examinations x ON x.id=s.examination_id CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM invigilator_assignments ia WHERE ia.exam_session_id=s.id AND ia.status NOT IN ('Replaced','Cancelled')) a
      WHERE ${per ? `x.academic_period_id=${per}` : 'TRUE'} AND ${D(ids, 's.department_id')}`),
  ]);
  const warnings = [];
  const dq = await Promise.all([
    one(`SELECT count(*)::int n FROM decisions d WHERE NOT d.is_informational AND (d.accountable_user_id IS NULL OR d.due_at IS NULL) AND ${D(ids, 'd.responsible_unit_id')}`),
    one(`SELECT count(*)::int n FROM employees e WHERE e.is_instructor AND e.department_id IS NULL`),
    one(`SELECT count(DISTINCT t.id)::int n FROM tasks t ${taskDept} WHERE t.status IN ('Pending','In Progress') AND t.updated_at < now() - interval '14 days' AND ${D(ids, 'td.dept_id')}`),
    one(`SELECT count(*)::int n FROM offering_sections sec JOIN course_offerings o ON o.id=sec.offering_id WHERE NOT EXISTS (SELECT 1 FROM offering_instructors oi WHERE oi.section_id=sec.id) AND ${D(ids, 'o.department_id')}`),
    one(`SELECT count(*)::int n FROM academic_periods WHERE is_active`),
  ]);
  if (dq[0].n) warnings.push({ code: 'DECISION_NO_OWNER_OR_DUE', count: dq[0].n, message: `${dq[0].n} actionable decision(s) lack an accountable owner or due date` });
  if (dq[1].n) warnings.push({ code: 'INSTRUCTOR_NO_DEPARTMENT', count: dq[1].n, message: `${dq[1].n} instructor(s) have no department affiliation; workload may be incomplete` });
  if (dq[2].n) warnings.push({ code: 'STALE_TASKS', count: dq[2].n, message: `${dq[2].n} open task(s) have had no update for 14+ days` });
  if (dq[3].n) warnings.push({ code: 'SECTION_NO_INSTRUCTOR', count: dq[3].n, message: `${dq[3].n} offering section(s) have no instructor assigned` });
  if (!dq[4].n) warnings.push({ code: 'NO_ACTIVE_PERIOD', count: 1, message: 'No active academic period is configured' });
  return {
    letters: { letters_sent: L.letters, recipients: L.recipients, requiring_response: L.requiring, accepted_responses: L.accepted, pending_responses: L.pending, overdue: L.overdue, response_rate: pct(L.accepted, L.requiring), median_response_hours: L.median_h == null ? null : Math.round(L.median_h * 10) / 10 },
    tasks: { total: T.total, completed: T.completed, open: T.open, overdue: T.overdue, completion_rate: pct(T.completed, T.total), on_time_rate: pct(T.on_time, T.completed) },
    decisions: { due: De.due, closed: De.closed, open: De.open, overdue: De.overdue, implementation_rate: pct(De.closed, De.due), avg_age_days: De.avg_age },
    offerings: { planned: O.planned, approved: O.approved, in_review: O.in_review, readiness: pct(O.approved, O.planned) },
    timetable: { approved_sections: TT.approved_sections, published_sections: TT.published_sections, progress: pct(TT.published_sections, TT.approved_sections) },
    workload: { departments: W.depts, submitted: W.submitted, coverage: pct(W.submitted, W.depts) },
    invigilation: { required_slots: I.required, filled_slots: I.filled, coverage: pct(I.filled, I.required) },
    data_quality: warnings,
  };
}
router.get('/overview', ah(async (req, res) => {
  const ids = deptScope(req); const k = await kpis(req, ids); const now = new Date();
  res.json({ kpis: k, definitions: DEFS, meta: { generated_at: now.toISOString(), generated_at_ec: formatEthiopian(now), filters: { department_id: req.query.department_id || null, period_id: req.query.period_id || null, from: req.query.from || null, to: req.query.to || null }, scope: ids ? 'departments' : 'school' } });
}));

// PERF-02: comparison across departments on a common basis
router.get('/department-performance', ah(async (req, res) => {
  const ids = deptScope(req); const s = await getSettings(); const g = Number(s.grace_hours) || 0; const per = req.query.period_id ? Number(req.query.period_id) : null;
  const lr = dateRange(req.query, 'l.sent_at'); const tr = dateRange(req.query, 't.created_at'); const dr = dateRange(req.query, 'd.due_at');
  const [depts, L, T, De, O, W] = await Promise.all([
    rows(`SELECT id, name, code FROM departments WHERE unit_type='department' AND is_active AND ${D(ids, 'id')} ORDER BY name`),
    rows(`SELECT r.recipient_unit_id AS dept_id, count(*) FILTER (WHERE r.response_required)::int AS requiring, count(*) FILTER (WHERE r.response_required AND r.recipient_status IN ('Approved','Completed','Archived'))::int AS accepted,
        count(*) FILTER (WHERE r.response_required AND r.recipient_status NOT IN ${DONE} AND r.due_at + make_interval(hours => ${g}) < now())::int AS overdue
        FROM letter_recipients r JOIN letters l ON l.id=r.letter_id WHERE l.status<>'Draft' AND ${lr.sql} GROUP BY 1`, lr.params),
    rows(`SELECT td.dept_id, count(DISTINCT t.id)::int AS total, count(DISTINCT t.id) FILTER (WHERE t.status='Completed')::int AS completed,
        count(DISTINCT t.id) FILTER (WHERE t.status='Completed' AND (t.due_at IS NULL OR t.completed_at<=t.due_at))::int AS on_time,
        count(DISTINCT t.id) FILTER (WHERE t.status IN ('Pending','In Progress','Returned') AND t.due_at + make_interval(hours => ${g}) < now())::int AS overdue
        FROM tasks t JOIN (SELECT DISTINCT ta.task_id, COALESCE(ta.unit_id, e.department_id) AS dept_id FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id) td ON td.task_id=t.id
        WHERE t.status<>'Cancelled' AND ${tr.sql} GROUP BY 1`, tr.params),
    rows(`SELECT d.responsible_unit_id AS dept_id, count(*)::int AS due, count(*) FILTER (WHERE d.status='Closed')::int AS closed,
        count(*) FILTER (WHERE d.status IN ('Active','In Progress','Returned') AND d.due_at + make_interval(hours => ${g}) < now())::int AS overdue
        FROM decisions d WHERE NOT d.is_informational AND ${dr.sql} GROUP BY 1`, dr.params),
    rows(`SELECT o.department_id AS dept_id, count(*)::int AS planned, count(*) FILTER (WHERE o.status='Approved')::int AS approved FROM course_offerings o WHERE ${per ? `o.academic_period_id=${per}` : 'TRUE'} GROUP BY 1`),
    rows(`SELECT department_id AS dept_id, status FROM workload_submissions ${per ? `WHERE academic_period_id=${per}` : ''}`),
  ]);
  const by = (arr) => new Map(arr.map((x) => [x.dept_id, x]));
  const l = by(L), t = by(T), d = by(De), o = by(O), w = by(W);
  const data = depts.map((x) => {
    const a = l.get(x.id) || {}, b = t.get(x.id) || {}, c = d.get(x.id) || {}, e = o.get(x.id) || {};
    return { department_id: x.id, department: x.name, code: x.code, letters_requiring_response: a.requiring || 0, letter_response_rate: pct(a.accepted || 0, a.requiring || 0), overdue_letters: a.overdue || 0,
      tasks_total: b.total || 0, task_completion_rate: pct(b.completed || 0, b.total || 0), on_time_task_rate: pct(b.on_time || 0, b.completed || 0), overdue_tasks: b.overdue || 0,
      decisions_due: c.due || 0, decision_implementation_rate: pct(c.closed || 0, c.due || 0), overdue_decisions: c.overdue || 0,
      offerings_planned: e.planned || 0, offering_readiness: pct(e.approved || 0, e.planned || 0), workload_status: w.get(x.id) ? w.get(x.id).status : 'Not submitted' };
  });
  send(req, res, 'Department performance', [
    ['department', 'Department'], ['tasks_total', 'Tasks'], ['task_completion_rate', 'Task completion %'], ['on_time_task_rate', 'On-time %'], ['overdue_tasks', 'Overdue tasks'],
    ['letters_requiring_response', 'Letters requiring response'], ['letter_response_rate', 'Response rate %'], ['overdue_letters', 'Overdue letters'],
    ['decisions_due', 'Decisions due'], ['decision_implementation_rate', 'Decision implementation %'], ['overdue_decisions', 'Overdue decisions'], ['offering_readiness', 'Offering readiness %'], ['workload_status', 'Workload']].map(([key, label]) => ({ key, label })), data,
    { definitions: DEFS, note: 'Comparisons should account for differences in department size and assignment volume; formal evaluation requires approved metric definitions.' });
}));

// -------------------------------------------------------------------------- source lists (reconcile with KPIs)
router.get('/letter-response', ah(async (req, res) => {
  const ids = deptScope(req); const lr = dateRange(req.query, 'l.sent_at'); const s = await getSettings();
  const data = await rows(`SELECT l.reference_no, l.subject, l.sent_at::date::text AS sent_date, d.name AS recipient, r.recipient_status AS status, r.response_required, r.due_at::date::text AS due_date,
      (r.response_required AND r.recipient_status NOT IN ${DONE} AND r.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now()) AS overdue,
      ROUND((EXTRACT(EPOCH FROM (r.response_submitted_at - COALESCE(r.received_at, r.delivered_at)))/3600)::numeric,1) AS response_hours
      FROM letter_recipients r JOIN letters l ON l.id=r.letter_id LEFT JOIN departments d ON d.id=r.recipient_unit_id WHERE l.status<>'Draft' AND ${lr.sql} AND ${D(ids, 'r.recipient_unit_id')} ORDER BY l.sent_at DESC, r.id`, lr.params);
  send(req, res, 'Letter response report', [['reference_no', 'Reference'], ['subject', 'Subject'], ['sent_date', 'Sent'], ['recipient', 'Recipient'], ['status', 'Status'], ['response_required', 'Response required'], ['due_date', 'Due'], ['overdue', 'Overdue'], ['response_hours', 'Response hours']].map(([key, label]) => ({ key, label })), data, { definitions: { letter_response_rate: DEFS.letter_response_rate, overdue_correspondence: DEFS.overdue_correspondence, median_response_hours: DEFS.median_response_hours } });
}));
router.get('/tasks', ah(async (req, res) => {
  const ids = deptScope(req); const tr = dateRange(req.query, 't.created_at'); const s = await getSettings();
  const data = await rows(`SELECT DISTINCT t.task_ref, t.title, t.priority, t.status, t.created_at::date::text AS created, t.due_at::date::text AS due, t.completed_at::date::text AS completed,
      (t.status IN ('Pending','In Progress','Returned') AND t.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now()) AS overdue, d.name AS department
      FROM tasks t JOIN (SELECT DISTINCT ta.task_id, COALESCE(ta.unit_id, e.department_id) AS dept_id FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id) td ON td.task_id=t.id LEFT JOIN departments d ON d.id=td.dept_id
      WHERE t.status<>'Cancelled' AND ${tr.sql} AND ${D(ids, 'td.dept_id')} ORDER BY created DESC, t.task_ref`, tr.params);
  send(req, res, 'Task report', [['task_ref', 'Ref'], ['title', 'Title'], ['department', 'Department'], ['priority', 'Priority'], ['status', 'Status'], ['created', 'Created'], ['due', 'Due'], ['completed', 'Completed'], ['overdue', 'Overdue']].map(([key, label]) => ({ key, label })), data, { definitions: { task_completion_rate: DEFS.task_completion_rate, on_time_task_rate: DEFS.on_time_task_rate } });
}));
router.get('/decisions', ah(async (req, res) => {
  const ids = deptScope(req); const dr = dateRange(req.query, 'd.due_at'); const s = await getSettings();
  const data = await rows(`SELECT d.decision_ref, d.title, u.name AS department, COALESCE(e.full_name, au.username) AS accountable, d.status, d.progress, d.due_at::date::text AS due, GREATEST(0, EXTRACT(DAY FROM now() - d.created_at))::int AS age_days,
      (d.status IN ('Active','In Progress','Returned') AND d.due_at + make_interval(hours => ${Number(s.grace_hours) || 0}) < now()) AS overdue
      FROM decisions d LEFT JOIN departments u ON u.id=d.responsible_unit_id LEFT JOIN users au ON au.id=d.accountable_user_id LEFT JOIN employees e ON e.user_id=d.accountable_user_id
      WHERE NOT d.is_informational AND ${dr.sql} AND ${D(ids, 'd.responsible_unit_id')} ORDER BY d.due_at NULLS LAST`, dr.params);
  send(req, res, 'Decision tracking report', [['decision_ref', 'Ref'], ['title', 'Decision'], ['department', 'Department'], ['accountable', 'Accountable owner'], ['status', 'Status'], ['progress', 'Progress %'], ['due', 'Due'], ['age_days', 'Age (days)'], ['overdue', 'Overdue']].map(([key, label]) => ({ key, label })), data, { definitions: { decision_implementation_rate: DEFS.decision_implementation_rate } });
}));
router.get('/offerings', ah(async (req, res) => {
  const ids = deptScope(req); const per = req.query.period_id ? Number(req.query.period_id) : null;
  const data = await rows(`SELECT o.offering_ref, c.code AS course_code, c.title AS course, d.name AS department, pt.name AS program, ap.name AS period, o.status, o.version, o.enrollment_estimate, o.is_exception,
      (SELECT count(*)::int FROM offering_sections s WHERE s.offering_id=o.id) AS sections FROM course_offerings o JOIN courses c ON c.id=o.course_id JOIN departments d ON d.id=o.department_id JOIN program_types pt ON pt.id=o.program_type_id
      JOIN academic_periods ap ON ap.id=o.academic_period_id WHERE ${per ? `o.academic_period_id=${per}` : 'TRUE'} AND ${D(ids, 'o.department_id')} ORDER BY d.name, c.code`);
  send(req, res, 'Course offering report', [['offering_ref', 'Ref'], ['course_code', 'Course'], ['course', 'Title'], ['department', 'Department'], ['program', 'Program'], ['period', 'Period'], ['status', 'Status'], ['version', 'Version'], ['sections', 'Sections'], ['enrollment_estimate', 'Est. enrollment'], ['is_exception', 'Exception']].map(([key, label]) => ({ key, label })), data, { definitions: { offering_readiness: DEFS.offering_readiness } });
}));
router.get('/workload', ah(async (req, res) => {
  const ids = deptScope(req); if (!req.query.period_id && !req.query.year_id) throw badRequest('period_id or year_id is required');
  const calc = await computeWorkload({ periodId: req.query.period_id, yearId: req.query.period_id ? undefined : req.query.year_id });
  const list = calc.instructors.filter((i) => !ids || ids.includes(i.employee.department_id));
  const data = list.map((i) => ({ instructor: i.employee.full_name, department: i.employee.department_name, ...Object.fromEntries(calc.program_types.map((p) => [p.code, i.by_program[p.code] || 0])), lecture_hours: i.lecture_hours, lab_hours: i.lab_hours, adjustments: i.adjustment_hours, total_hours: i.total_hours, status: i.flag }));
  send(req, res, 'Instructor workload report', [{ key: 'instructor', label: 'Instructor' }, { key: 'department', label: 'Department' }, ...calc.program_types.map((p) => ({ key: p.code, label: p.name })), { key: 'lecture_hours', label: 'Lecture h' }, { key: 'lab_hours', label: 'Lab h' }, { key: 'adjustments', label: 'Adjustments' }, { key: 'total_hours', label: 'Total h' }, { key: 'status', label: 'Status' }], data,
    { rule_version: calc.rule_version, standard: calc.standard, note: 'Figures trace to approved offering assignments; thresholds are configurable and illustrative until official workload rules are loaded.' });
}));
router.get('/invigilation', ah(async (req, res) => {
  const ids = deptScope(req); const per = req.query.period_id ? Number(req.query.period_id) : null;
  const data = await rows(`SELECT x.name AS examination, c.code AS course_code, to_char(s.exam_date,'YYYY-MM-DD') AS exam_date, to_char(s.start_time,'HH24:MI') AS start_time, d.name AS department, r.room_code, s.required_invigilators AS required, a.n AS assigned
      FROM exam_sessions s JOIN examinations x ON x.id=s.examination_id JOIN courses c ON c.id=s.course_id JOIN departments d ON d.id=s.department_id LEFT JOIN classrooms r ON r.id=s.room_id
      CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM invigilator_assignments ia WHERE ia.exam_session_id=s.id AND ia.status NOT IN ('Replaced','Cancelled')) a WHERE ${per ? `x.academic_period_id=${per}` : 'TRUE'} AND ${D(ids, 's.department_id')} ORDER BY s.exam_date, s.start_time`);
  send(req, res, 'Invigilation coverage report', [['examination', 'Examination'], ['course_code', 'Course'], ['exam_date', 'Date'], ['start_time', 'Start'], ['department', 'Department'], ['room_code', 'Room'], ['required', 'Required'], ['assigned', 'Assigned']].map(([key, label]) => ({ key, label })), data, { definitions: { invigilation_coverage: DEFS.invigilation_coverage } });
}));

// -------------------------------------------------------------------------- role-aware dashboard (RPT-01)
const dash = require('express').Router();
dash.get('/', ah(async (req, res) => {
  const U = req.user.id; const a = req.auth; const s = await getSettings(); const g = Number(s.grace_hours) || 0; const iu = inboxUnits(a);
  const mineTask = `EXISTS (SELECT 1 FROM task_assignments ta WHERE ta.task_id=t.id AND ta.status='Active' AND (ta.user_id=${U} OR ta.unit_id = ANY(${ints(iu)})))`;
  const mineRecip = `(r.recipient_user_id=${U} OR r.current_holder_user_id=${U} OR r.recipient_unit_id = ANY(${ints(iu)}))`;
  const [c1, c2, c3, notif, meetings, duties, today, pend] = await Promise.all([
    one(`SELECT count(*) FILTER (WHERE t.status IN ('Pending','In Progress','Returned'))::int AS open_tasks, count(*) FILTER (WHERE t.status IN ('Pending','In Progress','Returned') AND t.due_at + make_interval(hours => ${g}) < now())::int AS overdue_tasks,
        count(*) FILTER (WHERE t.status IN ('Pending','In Progress','Returned') AND t.due_at BETWEEN now() AND now() + interval '7 days')::int AS due_soon FROM tasks t WHERE ${taskVisibleSql(req, 't')} AND ${mineTask}`),
    one(`SELECT count(*) FILTER (WHERE r.recipient_status IN ('Delivered','Received'))::int AS to_acknowledge, count(*) FILTER (WHERE r.response_required AND r.recipient_status NOT IN ${DONE} AND r.recipient_status NOT IN ('Delivered','Received'))::int AS awaiting_response,
        count(*) FILTER (WHERE r.response_required AND r.recipient_status NOT IN ${DONE} AND r.due_at + make_interval(hours => ${g}) < now())::int AS overdue_letters
        FROM letter_recipients r JOIN letters l ON l.id=r.letter_id WHERE l.status='Sent' AND ${mineRecip}`),
    one(`SELECT count(*)::int AS mine FROM decisions d WHERE d.status IN ('Active','In Progress','Returned') AND (d.accountable_user_id=${U} OR EXISTS (SELECT 1 FROM decision_owners o WHERE o.decision_id=d.id AND (o.user_id=${U} OR o.unit_id = ANY(${ints(iu)}))))`),
    one('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [U]),
    rows(`SELECT m.id, m.title, m.starts_at, m.venue FROM meetings m JOIN meeting_participants p ON p.meeting_id=m.id AND p.user_id=$1 WHERE m.status='Scheduled' AND m.starts_at BETWEEN now() - interval '1 hour' AND now() + interval '14 days' ORDER BY m.starts_at LIMIT 5`, [U]),
    a.employee ? rows(`SELECT ia.id, c.code AS course_code, to_char(s.exam_date,'YYYY-MM-DD') AS exam_date, to_char(s.start_time,'HH24:MI') AS start_time, r.room_code, ia.status FROM invigilator_assignments ia JOIN exam_sessions s ON s.id=ia.exam_session_id JOIN examinations x ON x.id=s.examination_id AND x.status='Published'
        JOIN courses c ON c.id=s.course_id LEFT JOIN classrooms r ON r.id=s.room_id WHERE ia.employee_id=$1 AND ia.status NOT IN ('Replaced','Cancelled') AND s.exam_date >= current_date ORDER BY s.exam_date, s.start_time LIMIT 5`, [a.employee.id]) : [],
    a.employee ? rows(`SELECT to_char(ss.start_time,'HH24:MI') AS start_time, to_char(ss.end_time,'HH24:MI') AS end_time, c.code AS course_code, c.title, rr.room_code, ss.session_type FROM schedule_sessions ss JOIN timetables t ON t.id=ss.timetable_id AND t.status='Published'
        JOIN offering_sections sec ON sec.id=ss.section_id JOIN course_offerings o ON o.id=sec.offering_id JOIN courses c ON c.id=o.course_id LEFT JOIN classrooms rr ON rr.id=ss.room_id
        WHERE ss.employee_id=$1 AND ss.day_of_week = EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Africa/Addis_Ababa'))::int ORDER BY ss.start_time`, [a.employee.id]) : [],
    one(`SELECT
        (SELECT count(*)::int FROM tasks t WHERE t.status='Submitted' AND ${taskVisibleSql(req, 't')} AND (t.created_by=${U} OR t.accountable_user_id=${U} OR t.on_behalf_of=${U} OR ${can(a, 'task.review') ? 'TRUE' : 'FALSE'})) AS tasks_to_review,
        (SELECT count(*)::int FROM letter_responses lr JOIN letters l ON l.id=lr.original_letter_id WHERE lr.status='Submitted' AND (l.sender_user_id=${U} OR l.on_behalf_of=${U})) AS responses_to_review,
        (SELECT count(*)::int FROM course_offerings WHERE status='Submitted' AND ${can(a, 'offering.review') ? 'TRUE' : 'FALSE'}) AS offerings_to_review,
        (SELECT count(*)::int FROM course_offerings WHERE status='Recommended' AND ${can(a, 'offering.approve') ? 'TRUE' : 'FALSE'}) AS offerings_to_approve,
        (SELECT count(*)::int FROM timetables WHERE status='Under Review' AND ${can(a, 'schedule.approve') ? 'TRUE' : 'FALSE'}) AS timetables_to_approve,
        (SELECT count(*)::int FROM workload_submissions WHERE status='Submitted' AND ${can(a, 'workload.monitor') ? 'TRUE' : 'FALSE'}) AS workloads_to_review,
        (SELECT count(*)::int FROM decisions d WHERE d.status='Implemented' AND ${can(a, 'decision.review') ? 'TRUE' : 'FALSE'}) AS decisions_to_verify,
        (SELECT count(*)::int FROM delegations WHERE delegate_id=${U} AND status='Pending') AS delegations_to_accept`),
  ]);
  const out = { my: { ...c1, ...c2, decisions: c3.mine, unread_notifications: notif.n }, pending_reviews: pend, meetings, duties, today_schedule: today };
  if (can(a, 'report.school') || can(a, 'report.department')) {
    const ids = can(a, 'report.school') ? null : unitsFor(a, 'report.department');
    req.query = { ...req.query }; const k = await kpis(req, ids);
    const [counts, comp] = await Promise.all([
      one(`SELECT (SELECT count(*)::int FROM departments WHERE unit_type='department' AND is_active AND ${D(ids, 'id')}) AS departments,
         (SELECT count(*)::int FROM employees WHERE is_instructor AND employment_status='Active' AND ${D(ids, 'department_id')}) AS instructors,
         (SELECT count(*)::int FROM courses WHERE is_active AND ${D(ids, 'department_id')}) AS courses`),
      rows(`SELECT d.name AS department, count(DISTINCT t.id) FILTER (WHERE t.status IN ('Pending','In Progress','Returned') AND t.due_at < now())::int AS overdue_tasks, count(DISTINCT t.id) FILTER (WHERE t.status='Completed')::int AS completed_tasks
        FROM departments d LEFT JOIN (SELECT DISTINCT ta.task_id, COALESCE(ta.unit_id, e.department_id) AS dept_id FROM task_assignments ta LEFT JOIN employees e ON e.user_id=ta.user_id) td ON td.dept_id=d.id LEFT JOIN tasks t ON t.id=td.task_id AND t.status<>'Cancelled'
        WHERE d.unit_type='department' AND d.is_active AND ${D(ids, 'd.id')} GROUP BY d.id, d.name ORDER BY d.name`),
    ]);
    out.school = { ...counts, kpis: k, department_comparison: comp, scope: ids ? 'department' : 'school' };
  }
  res.json(out);
}));
module.exports = router;
module.exports.dashboard = dash;
