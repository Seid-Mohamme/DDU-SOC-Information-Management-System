const test = require('node:test'); const assert = require('node:assert/strict');
const { toEthiopian, fromEthiopian } = require('../src/lib/ethiopianDate');
const { findSessionConflicts, findDutyOverlaps, overlaps } = require('../src/lib/conflicts');
const { calcItems } = require('../src/lib/workload');
const { dueRules } = require('../src/jobs/reminders');

test('Ethiopian calendar conversion round-trips and matches known new-year dates', () => {
  assert.deepEqual(toEthiopian('2026-09-11'), { year: 2019, month: 1, day: 1, monthName: 'Meskerem' });
  assert.equal(toEthiopian('2023-09-12').year, 2016); assert.equal(toEthiopian('2023-09-11').month, 13); // Pagume 6 of leap year
  assert.deepEqual(fromEthiopian(2019, 3, 23), { year: 2026, month: 12, day: 2 });
  for (const d of ['2024-02-29', '2027-01-20', '2030-09-10']) { const e = toEthiopian(d); const g = fromEthiopian(e.year, e.month, e.day); assert.equal(`${g.year}-${String(g.month).padStart(2, '0')}-${String(g.day).padStart(2, '0')}`, d); }
});
test('session conflict detection: room, instructor, group, and back-to-back is fine', () => {
  const s = (id, o) => ({ id, timetable_id: 1, day_of_week: 1, start_time: '08:00', end_time: '10:00', room_id: 1, employee_id: 1, student_group: 'G', ...o });
  const c = findSessionConflicts([s(1, {}), s(2, { start_time: '09:00', end_time: '11:00' })], 1);
  assert.deepEqual(c.map((x) => x.kind).sort(), ['instructor', 'room', 'student_group']);
  assert.equal(findSessionConflicts([s(1, {}), s(2, { start_time: '10:00', end_time: '12:00' })], 1).length, 0);
  assert.equal(findSessionConflicts([s(1, {}), s(2, { day_of_week: 2 })], 1).length, 0);
  assert.equal(overlaps('08:00', '10:00', '09:59', '11:00'), true);
});
test('invigilation overlap detection', () => {
  const d = (id, o) => ({ assignment_id: id, employee_id: 7, exam_date: '2027-01-20', start_time: '09:00', end_time: '12:00', ...o });
  assert.equal(findDutyOverlaps([d(1), d(2, { start_time: '11:00', end_time: '13:00' })]).length, 1);
  assert.equal(findDutyOverlaps([d(1), d(2, { exam_date: '2027-01-21' })]).length, 0);
});
test('workload: no double counting and configurable repeat-section factor (BR-09/10)', () => {
  const base = { employee_id: 1, program_type_id: 1, pt_code: 'REGULAR', course_id: 5, code: 'X 1', title: 'X', lecture_hours: 3, lab_hours: 2, allocation_share: 1 };
  const rules = [{ program_type_id: null, name: 'r', version: 1, lecture_factor: 1, lab_factor: 1, repeat_lecture_factor: 0.5, effective_from: '2026-01-01' }];
  const items = calcItems([{ ...base, oi_id: 1, section_code: 'A' }, { ...base, oi_id: 2, section_code: 'B' }], rules);
  const lecture = items.filter((i) => i.component === 'lecture').map((i) => i.hours);
  assert.deepEqual(lecture, [3, 1.5]); assert.equal(items.filter((i) => i.component === 'lab').reduce((s, i) => s + i.hours, 0), 4);
  const shared = calcItems([{ ...base, oi_id: 1, section_code: 'A', allocation_share: 0.5 }], rules);
  assert.equal(shared.reduce((s, i) => s + i.hours, 0), 2.5);
});
test('reminder eligibility: default 3 calendar days before the deadline (BR-14)', () => {
  const s = { reminder_days_before: 3, grace_hours: 0, escalation_days_after: 2 }; const due = new Date('2027-01-10T12:00:00Z'); const at = (d) => new Date(due.getTime() + d * 86400000).getTime();
  assert.deepEqual(dueRules({ due_at: due, due_today: false }, s, at(-4)), []);
  assert.deepEqual(dueRules({ due_at: due, due_today: false }, s, at(-2.9)), ['REM-01']);
  assert.deepEqual(dueRules({ due_at: due, due_today: false }, s, at(1.5)), ['REM-03']);
  assert.deepEqual(dueRules({ due_at: due, due_today: false }, s, at(2.5)), ['REM-03', 'REM-04']);
});
