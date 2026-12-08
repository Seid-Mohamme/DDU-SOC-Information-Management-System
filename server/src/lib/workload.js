const { rows } = require('../db');

/** Pick the most specific active rule for a program type (LOAD-04). */
function pickRule(rules, programTypeId) {
  const specific = rules.filter((r) => r.program_type_id === programTypeId);
  const pool = specific.length ? specific : rules.filter((r) => r.program_type_id === null);
  return pool.sort((a, b) => b.version - a.version || String(b.effective_from).localeCompare(String(a.effective_from)))[0] || null;
}

/**
 * Pure calculation. Traceable: each item points to its source offering_instructor (LOAD-02/03).
 * Double-counting guard (LOAD-06, BR-10): a given (instructor, section) can exist only once (DB unique key) and
 * repeated sections of the same course within the same program type use the rule's repeat_lecture_factor.
 */
function calcItems(assignments, rules) {
  const items = [];
  const sorted = [...assignments].sort((a, b) => a.section_code.localeCompare(b.section_code));
  const seenLecture = new Set();
  for (const a of sorted) {
    const rule = pickRule(rules, a.program_type_id) || { lecture_factor: 1, lab_factor: 1, repeat_lecture_factor: 1, name: 'default', version: 0 };
    const key = `${a.employee_id}:${a.program_type_id}:${a.course_id}`;
    const repeat = seenLecture.has(key); seenLecture.add(key);
    const share = Number(a.allocation_share);
    const base = { offering_instructor_id: a.oi_id, employee_id: a.employee_id, program_type_id: a.program_type_id, pt_code: a.pt_code,
      course_code: a.code, course_title: a.title, section_code: a.section_code, rule_name: `${rule.name} v${rule.version}`, share };
    if (Number(a.lecture_hours) > 0) items.push({ ...base, component: 'lecture', repeated_section: repeat,
      hours: round2(a.lecture_hours * rule.lecture_factor * share * (repeat ? rule.repeat_lecture_factor : 1)) });
    if (Number(a.lab_hours) > 0) items.push({ ...base, component: 'lab', hours: round2(a.lab_hours * rule.lab_factor * share) });
  }
  return items;
}
const round2 = (n) => Math.round(n * 100) / 100;

async function computeWorkload({ periodId, yearId, departmentId, employeeId }) {
  const rules = await rows('SELECT * FROM workload_rules WHERE is_active');
  const prm = [yearId || periodId]; const w = ["o.status='Approved'", yearId ? 'o.academic_period_id IN (SELECT id FROM academic_periods WHERE academic_year_id=$1)' : 'o.academic_period_id=$1'];
  if (departmentId) { prm.push(departmentId); w.push(`e.department_id=$${prm.length}`); }
  if (employeeId) { prm.push(employeeId); w.push(`e.id=$${prm.length}`); }
  const assignments = await rows(`SELECT oi.id AS oi_id, oi.employee_id, oi.allocation_share, sec.section_code, o.course_id, o.program_type_id, c.code, c.title, c.lecture_hours, c.lab_hours, pt.code AS pt_code
     FROM offering_instructors oi JOIN offering_sections sec ON sec.id=oi.section_id JOIN course_offerings o ON o.id=sec.offering_id JOIN courses c ON c.id=o.course_id
     JOIN program_types pt ON pt.id=o.program_type_id JOIN employees e ON e.id=oi.employee_id WHERE ${w.join(' AND ')}`, prm);
  const ew = ['e.is_instructor', "e.employment_status='Active'"]; const ep = [];
  if (departmentId) { ep.push(departmentId); ew.push(`e.department_id=$${ep.length}`); }
  if (employeeId) { ep.push(employeeId); ew.push(`e.id=$${ep.length}`); }
  const people = await rows(`SELECT e.id, e.full_name, e.employee_no, e.rank, e.department_id, d.name AS department_name FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE ${ew.join(' AND ')} ORDER BY e.full_name`, ep);
  const adj = await rows(yearId ? "SELECT * FROM workload_adjustments WHERE academic_period_id IN (SELECT id FROM academic_periods WHERE academic_year_id=$1) AND status='Approved'" : "SELECT * FROM workload_adjustments WHERE academic_period_id=$1 AND status='Approved'", [yearId || periodId]);
  const ptypes = await rows('SELECT id, code, name FROM program_types ORDER BY id');
  const std = rules.filter((r) => r.program_type_id === null).sort((a, b) => b.version - a.version)[0] || null;
  const items = calcItems(assignments, rules);

  const result = people.map((p) => {
    const its = items.filter((i) => i.employee_id === p.id);
    const byProgram = {}; ptypes.forEach((t) => { byProgram[t.code] = 0; });
    its.forEach((i) => { byProgram[i.pt_code] = round2((byProgram[i.pt_code] || 0) + i.hours); });
    const lecture = round2(its.filter((i) => i.component === 'lecture').reduce((s, i) => s + i.hours, 0));
    const lab = round2(its.filter((i) => i.component === 'lab').reduce((s, i) => s + i.hours, 0));
    const adjustments = adj.filter((a) => a.employee_id === p.id);
    const adjHours = round2(adjustments.reduce((s, a) => s + Number(a.hours), 0));
    const total = round2(lecture + lab + adjHours);
    let flag = 'ok';
    if (std && std.min_hours != null && total < std.min_hours) flag = 'underload';
    if (std && std.max_hours != null && total > std.max_hours) flag = 'overload';
    return { employee: p, by_program: byProgram, lecture_hours: lecture, lab_hours: lab, adjustment_hours: adjHours, total_hours: total, flag, items: its, adjustments };
  });
  const ruleVersions = [...new Set(items.map((i) => i.rule_name))].join(', ') || (std ? `${std.name} v${std.version}` : 'none');
  return { period_id: periodId ? Number(periodId) : null, year_id: yearId ? Number(yearId) : null, standard: std ? { name: std.name, min_hours: std.min_hours, max_hours: std.max_hours, version: std.version } : null,
    rule_version: ruleVersions, program_types: ptypes, instructors: result };
}
module.exports = { computeWorkload, calcItems, pickRule };
