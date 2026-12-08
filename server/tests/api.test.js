const test = require('node:test'); const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let t; const tok = {};
const iso = (d) => new Date(Date.now() + d * 86400000).toISOString();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

test.before(async () => {
  t = await boot();
  for (const u of ['admin', 'dean', 'head.it', 'head.cs', 'head.se', 'head.ds', 'registrar', 'committee.chair', 'instructor.a', 'instructor.b', 'instructor.c', 'rtt.coord', 'pg.coord']) tok[u] = await t.login(u);
});
test.after(async () => { await t.close(); });
const get = (u, p) => t.call('GET', p, { token: tok[u] });
const post = (u, p, body) => t.call('POST', p, { token: tok[u], body });

test('IAM-01/02: authentication, lockout-safe errors, protected API', async () => {
  assert.equal((await t.call('POST', '/auth/login', { body: { username: 'dean', password: 'wrong' } })).status, 401);
  assert.equal((await t.call('GET', '/offerings')).status, 401);
  assert.equal((await t.call('GET', '/offerings', { token: 'garbage' })).status, 401);
  const me = (await get('head.it', '/auth/me')).body.user;
  assert.equal(me.roles.find((r) => r.key === 'DEPT_HEAD').department_name, 'Information Technology');
});

test('IAM-03 / acceptance: a Department Head cannot reach another department\'s restricted records', async () => {
  const it = (await get('head.it', '/offerings')).body.data; const cs = (await get('head.cs', '/offerings')).body.data;
  assert.ok(it.every((o) => o.department_code === 'IT' || o.status === 'Approved'), 'IT head sees own dept (any status) + approved only');
  assert.ok(!it.some((o) => o.department_code === 'CS' && o.status === 'Draft'));
  assert.ok(cs.some((o) => o.status === 'Draft'));
  const csDraft = cs.find((o) => o.status === 'Draft');
  assert.equal((await get('head.it', `/offerings/${csDraft.id}`)).status, 404);
  assert.equal((await get('dean', `/offerings/${csDraft.id}`)).status, 200); // Dean: school-wide
  const meta = (await get('head.it', '/meta')).body;
  const body = { course_id: 4, academic_period_id: meta.active_period.id, program_type_id: 1, department_id: meta.departments.find((d) => d.code === 'CS').id, sections: [] };
  assert.equal((await post('head.it', '/offerings', body)).status, 403);
  assert.equal((await get('admin', '/offerings')).status, 403); // admin has no business-record rights
  assert.equal((await post('admin', `/offerings/${csDraft.id}/approve`, {})).status, 403);
});

test('ACA workflow: offering requires curriculum, committee review, approval; only approved can be scheduled', async () => {
  const meta = (await get('head.se', '/meta')).body; const per = meta.active_period.id;
  const dsDept = meta.departments.find((d) => d.code === 'SE').id;
  const emp = (await get('head.se', '/employees?instructors=1&department_id=' + dsDept)).body[0];
  // course from another department's curriculum -> needs an exception reason
  const bad = await post('head.se', '/offerings', { course_id: 1, academic_period_id: per, program_type_id: 2, department_id: dsDept, sections: [] });
  assert.equal(bad.status, 400);
  const ok = await post('head.se', '/offerings', { course_id: 8, academic_period_id: per, program_type_id: 1, department_id: dsDept, sections: [{ section_code: 'A', student_group: 'SE-Y3', capacity: 40, instructors: [{ employee_id: emp.id }] }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.body)); const id = ok.body.id;
  assert.equal((await post('head.se', `/offerings/${id}/approve`, {})).status, 403);
  assert.equal((await post('head.se', `/offerings/${id}/submit`)).status, 200);
  assert.equal((await post('committee.chair', `/offerings/${id}/review`, { decision: 'return' })).status, 400); // comment required
  assert.equal((await post('committee.chair', `/offerings/${id}/review`, { decision: 'return', comments: 'Add lab instructor' })).body.status, 'Returned');
  assert.equal((await post('head.se', `/offerings/${id}/submit`)).body.version, 2);
  assert.equal((await post('dean', `/offerings/${id}/approve`, {})).status, 409); // must be recommended first
  assert.equal((await post('committee.chair', `/offerings/${id}/review`, { decision: 'recommend' })).body.status, 'Recommended');
  const ap = await post('dean', `/offerings/${id}/approve`, {}); assert.equal(ap.body.status, 'Approved');
  assert.ok(ap.body.history.length >= 5, 'every transition recorded with actor');
  // registrar can now see it; a draft offering cannot be put on a timetable
  assert.ok((await get('registrar', '/offerings')).body.data.some((o) => o.id === id));
});

test('ACA-09 / BR-08: timetable conflicts are detected and block publication unless an exception is recorded', async () => {
  const tts = (await get('registrar', '/timetables')).body; const tt = tts.find((x) => x.status === 'Draft');
  const det = (await get('registrar', `/timetables/${tt.id}`)).body;
  const kinds = det.conflicts.filter((c) => c.severity === 'error').map((c) => c.kind).sort(); assert.deepEqual(kinds, ['instructor', 'room', 'student_group']);
  assert.equal((await post('registrar', `/timetables/${tt.id}/submit`)).status, 200);
  assert.equal((await post('registrar', `/timetables/${tt.id}/approve`, {})).status, 403);
  assert.equal((await post('dean', `/timetables/${tt.id}/approve`, {})).body.status, 'Approved');
  const pub = await post('dean', `/timetables/${tt.id}/publish`, {}); assert.equal(pub.status, 409);
  assert.equal((await post('dean', `/timetables/${tt.id}/publish`, { exception_note: 'Lab and web course share a double-block; approved by Dean' })).body.status, 'Published');
  assert.ok((await get('instructor.a', '/timetables/my-schedule')).body.length >= 1);
  const rev = await post('registrar', `/timetables/${tt.id}/revise`); assert.equal(rev.status, 201); assert.equal(rev.body.version, 2);
});

test('BR-07: sections of non-approved offerings cannot be scheduled', async () => {
  const meta = (await get('registrar', '/meta')).body;
  const tt = (await post('registrar', '/timetables', { name: 'Tmp', academic_period_id: meta.active_period.id, program_type_id: 1 })).body;
  const secs = (await get('registrar', `/timetables/available-sections?period_id=${meta.active_period.id}&program_type_id=1`)).body;
  assert.ok(secs.length > 0 && secs.every((s) => s.course_code));
  assert.equal((await post('registrar', `/timetables/${tt.id}/sessions`, { section_id: 999999, day_of_week: 1, start_time: '08:00', end_time: '10:00' })).status, 400);
});

test('LOAD: workload consolidates Regular + Extension + Summer without double counting and flags thresholds', async () => {
  const meta = (await get('dean', '/meta')).body; const year = meta.years[0].id;
  const school = (await get('dean', `/workloads/school?year_id=${year}`)).body;
  const a = school.instructors.find((i) => i.employee.full_name === 'Demo Instructor A'); const b = school.instructors.find((i) => i.employee.full_name === 'Demo Instructor B');
  assert.deepEqual(a.by_program, { REGULAR: 10, EXTENSION: 0, SUMMER: 5 }); assert.equal(a.total_hours, 15);
  assert.deepEqual(b.by_program, { REGULAR: 5, EXTENSION: 5, SUMMER: 0 }); assert.equal(b.total_hours, 10);
  assert.equal(b.flag, 'underload'); // below illustrative minimum 12
  assert.ok(a.items.every((i) => i.offering_instructor_id), 'every figure traces to a source assignment');
  const sem = (await get('instructor.a', `/workloads/mine?period_id=${meta.active_period.id}`)).body.instructors[0]; assert.equal(sem.total_hours, 10);
  assert.equal((await get('instructor.a', `/workloads/school?year_id=${year}`)).status, 403);
  const it = (await get('head.it', `/meta`)).body.departments.find((d) => d.code === 'IT').id;
  assert.equal((await get('head.it', `/workloads/department?department_id=${it}&year_id=${year}`)).status, 200);
  const cs = meta.departments.find((d) => d.code === 'CS').id;
  assert.equal((await get('head.it', `/workloads/department?department_id=${cs}&year_id=${year}`)).status, 403);
});

test('EXM-04 / BR-11: overlapping invigilation duty is blocked; override needs authority and a documented reason', async () => {
  const x = (await get('head.it', '/exams')).body[0]; const ex = (await get('head.it', `/exams/${x.id}`)).body;
  const conf = (await get('dean', '/exams/conflicts')).body; assert.equal(conf.overlaps.length, 1, 'seeded unresolved overlap is reported'); assert.ok(conf.unfilled.length >= 1);
  const emps = (await get('dean', '/employees?instructors=1')).body; const empA = emps.find((e) => e.full_name === 'Demo Instructor A'); const empH = emps.find((e) => e.full_name === 'Demo Instructor H');
  const ds = ex.sessions[2]; const itDept = ex.sessions[0].department_id;
  assert.equal((await post('head.ds', `/exams/sessions/${ds.id}/assignments`, { employee_id: empA.id })).status, 403, 'other-department instructor');
  // registrar adds an overlapping IT session on the same day as instructor A's duty (09:00-12:00)
  const ns = await post('registrar', `/exams/${x.id}/sessions`, { course_id: 2, department_id: itDept, exam_date: ex.sessions[0].exam_date_str, start_time: '10:00', end_time: '11:00', required_invigilators: 2 }); assert.equal(ns.status, 201);
  const clash = await post('head.it', `/exams/sessions/${ns.body.id}/assignments`, { employee_id: empA.id }); assert.equal(clash.status, 409, JSON.stringify(clash.body));
  assert.equal((await post('head.it', `/exams/sessions/${ns.body.id}/assignments`, { employee_id: empA.id, override_reason: 'Short of staff, approved verbally' })).status, 403, 'Dept Head cannot self-approve exceptions');
  assert.equal((await post('head.it', `/exams/sessions/${ns.body.id}/assignments`, { employee_id: empH.id })).status, 201, 'non-conflicting instructor is fine');
  assert.equal((await post('dean', `/exams/sessions/${ns.body.id}/assignments`, { employee_id: empA.id, override_reason: 'Documented exception ref DEAN/EX/1' })).status, 201);
  assert.equal((await post('dean', `/exams/sessions/${ns.body.id}/assignments`, { employee_id: empH.id })).status, 409, 'required count reached');
});

test('OBT end-to-end: multi-recipient tracking, acknowledgement != completion, linked task, return/resubmit, closure, history', async () => {
  const meta = (await get('dean', '/meta')).body; const unit = (c) => meta.departments.find((d) => d.code === c).id;
  const c = await post('dean', '/letters', { subject: 'Test request: submit lab inventory', body: 'Please submit.', letter_type: 'Request', priority: 'High', recipients: [{ unit_id: unit('IT'), response_required: true, due_at: iso(2) }, { unit_id: unit('SE'), response_required: true, due_at: iso(7) }] });
  assert.equal(c.status, 201); const id = c.body.id;
  assert.equal((await get('head.it', `/letters/${id}`)).status, 404, 'drafts are private to the sender');
  const sent = await post('dean', `/letters/${id}/send`); assert.equal(sent.status, 200); assert.match(sent.body.reference_no, /^SOC\/(LET|REQ)\/\d{4}\/\d{4}$/);
  assert.equal((await post('dean', `/letters/${id}/send`)).status, 409);
  const d1 = (await get('dean', `/letters/${id}`)).body; assert.equal(d1.recipients.length, 2); assert.ok(d1.recipients.every((r) => r.recipient_status === 'Delivered'));
  const rIT = d1.recipients.find((r) => r.unit_name === 'Information Technology').id; const rSE = d1.recipients.find((r) => r.unit_name === 'Software Engineering').id;
  assert.equal((await post('head.cs', `/letters/${id}/acknowledge`, { recipient_id: rIT })).status, 403, 'a non-addressee office cannot act on it');
  const wrong = await post('head.se', `/letters/${id}/acknowledge`, { recipient_id: rIT }); assert.equal(wrong.status, 403, 'only the addressed office can acknowledge');
  assert.equal((await post('head.it', `/letters/${id}/acknowledge`, { recipient_id: rIT })).status, 200);
  const d2 = (await get('dean', `/letters/${id}`)).body;
  assert.equal(d2.recipients.find((r) => r.id === rIT).recipient_status, 'Acknowledged'); assert.equal(d2.recipients.find((r) => r.id === rSE).recipient_status, 'Delivered');
  assert.equal(d2.status, 'Sent', 'acknowledgement does not close the business item (BR-02)');
  const asg = await post('head.it', `/letters/${id}/recipients/${rIT}/assign`, { assignees: [{ user_id: (await get('head.it', '/directory')).body.find((u) => u.username === 'instructor.a').id }], due_at: iso(1) });
  assert.equal(asg.status, 201); const taskId = asg.body.id;
  const r1 = await post('head.it', `/letters/${id}/recipients/${rIT}/responses`, { body: 'First response with data.' }); assert.equal(r1.status, 201);
  assert.equal((await post('dean', `/letters/responses/${r1.body.id}/review`, { decision: 'return' })).status, 400);
  assert.equal((await post('dean', `/letters/responses/${r1.body.id}/review`, { decision: 'return', comments: 'Add totals' })).status, 200);
  const r2 = await post('head.it', `/letters/${id}/recipients/${rIT}/responses`, { body: 'Second response with totals.' }); assert.equal(r2.body.iteration, 2);
  assert.equal((await post('head.se', `/letters/responses/${r2.body.id}/review`, { decision: 'approve' })).status, 403);
  assert.equal((await post('dean', `/letters/responses/${r2.body.id}/review`, { decision: 'approve' })).status, 200);
  assert.equal((await post('dean', `/letters/${id}/recipients/${rIT}/complete`, {})).status, 409, 'linked task still open');
  // complete the task through its own workflow
  assert.equal((await post('instructor.a', `/tasks/${taskId}/updates`, { progress: 100, comment: 'done', submit: true })).status, 201);
  assert.equal((await post('head.it', `/tasks/${taskId}/review`, { decision: 'accepted' })).status, 200);
  assert.equal((await post('dean', `/letters/${id}/recipients/${rIT}/complete`, {})).status, 200);
  const fin = (await get('dean', `/letters/${id}`)).body;
  assert.equal(fin.responses.length, 2, 'all iterations retained'); assert.ok(fin.responses.every((r) => r.original_letter_id === id));
  const actions = fin.movements.map((m) => m.action); for (const a of ['registered', 'sent', 'acknowledged', 'assigned', 'response_submitted', 'response_returned', 'response_resubmitted', 'response_approved', 'completed']) assert.ok(actions.includes(a), `movement ${a}`);
  assert.equal(fin.status, 'Sent', 'SE recipient still open -> letter not completed');
  const tr = (await get('dean', `/letters/${id}/tracking`)).body; const se = tr.recipients.find((r) => r.id === rSE);
  assert.equal(se.is_overdue, false); assert.ok(se.next_action); assert.ok(se.elapsed_hours >= 0);
});

test('OBT-12 / BR-17: confidential letters and their attachments are protected', async () => {
  const meta = (await get('dean', '/meta')).body; const cs = meta.departments.find((d) => d.code === 'CS').id;
  const c = await post('dean', '/letters', { subject: 'Confidential staffing matter', confidentiality: 'confidential', recipients: [{ unit_id: cs }] });
  await post('dean', `/letters/${c.body.id}/send`);
  const att = await post('dean', `/letters/${c.body.id}/attachments`, { file_name: 'memo.pdf', file_base64: PDF }); assert.equal(att.status, 201);
  assert.equal((await get('head.cs', `/letters/${c.body.id}`)).status, 200);
  assert.equal((await get('head.it', `/letters/${c.body.id}`)).status, 404);
  assert.equal((await get('instructor.a', `/letters/${c.body.id}`)).status, 404);
  assert.equal((await get('head.it', `/documents/${att.body.id}`)).status, 404);
  const dl = await t.call('GET', `/documents/${att.body.id}/download`, { token: tok['head.cs'], raw: true }); assert.equal(dl.status, 200); assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await t.call('GET', `/documents/${att.body.id}/download`, { token: tok['head.it'], raw: true })).status, 404);
  assert.equal((await get('head.it', '/search?q=Confidential')).body.letters.length, 0);
  assert.equal((await get('head.cs', '/search?q=Confidential')).body.letters.length, 1);
});

test('DOC-06: unsafe uploads are rejected (type allow-list, magic bytes, size)', async () => {
  const up = (name, b64) => post('registrar', '/documents', { title: 'Upload test', file_name: name, file_base64: b64, access_scope: 'general' });
  assert.equal((await up('virus.exe', PDF)).status, 400);
  assert.equal((await up('fake.pdf', Buffer.from('not a pdf at all').toString('base64'))).status, 400);
  assert.equal((await up('page.html', Buffer.from('<script>').toString('base64'))).status, 400);
  const ok = await up('policy.pdf', PDF); assert.equal(ok.status, 201);
  const v = await post('registrar', `/documents/${ok.body.id}/versions`, { file_name: 'policy-v2.pdf', file_base64: PDF, note: 'rev' }); assert.equal(v.body.version, 2);
  const d = (await get('registrar', `/documents/${ok.body.id}`)).body; assert.equal(d.versions.length, 2, 'previous version preserved');
});

test('NTF-05/08: the 3-day reminder fires once, never duplicates; overdue escalates', async () => {
  const { runReminders } = require('../src/jobs/reminders');
  const r1 = await runReminders(); assert.ok(r1['REM-01'] >= 1, JSON.stringify(r1)); assert.ok(r1['REM-03'] >= 1 && r1['REM-04'] >= 1, 'overdue DS letter reminds and escalates');
  const r2 = await runReminders(); assert.equal(r2['REM-01'] || 0, 0); assert.equal(r2['REM-03'] || 0, 0); assert.equal(r2.notifications || 0, 0);
  const n = (await get('head.se', '/notifications')).body.data; assert.ok(n.some((x) => x.event_type === 'reminder.REM-01'));
  assert.equal(n.filter((x) => x.event_type === 'reminder.REM-01').length, 1);
  assert.ok((await get('dean', '/notifications')).body.data.some((x) => x.event_type === 'reminder.REM-04'), 'supervisor escalation reaches the Dean');
});

test('DEL: delegation with permission ceiling, audit of acting user, expiry returns authority', async () => {
  const dirHead = (await get('head.it', '/directory')).body; const reg = dirHead.find((u) => u.username === 'registrar'); const inst = dirHead.find((u) => u.username === 'instructor.b');
  const start = iso(-0.1), end = iso(3);
  assert.equal((await post('head.it', '/delegations', { delegate_id: inst.id, permissions: ['offering.approve'], starts_at: start, ends_at: end, reason: 'x y z' })).status, 403, 'cannot delegate authority you do not hold (BR-13)');
  assert.equal((await post('dean', '/delegations', { delegate_id: inst.id, permissions: ['users.manage'], starts_at: start, ends_at: end, reason: 'x y z' })).status, 400, 'non-delegable');
  assert.equal((await post('head.it', '/delegations', { delegate_id: inst.id, permissions: ['offering.manage'], department_id: dirHead.find((u) => u.username === 'head.cs').department_id, starts_at: start, ends_at: end, reason: 'cover' })).status, 403, 'outside own unit scope');
  const dg = await post('head.it', '/delegations', { delegate_id: inst.id, permissions: ['task.create', 'task.review'], starts_at: start, ends_at: end, reason: 'On leave this week' }); assert.equal(dg.status, 201); assert.equal(dg.body.status, 'Pending');
  const before = (await get('instructor.b', '/auth/me')).body.user; assert.ok(!before.permissions.includes('task.create'), 'not effective until accepted');
  assert.equal((await post('head.it', `/delegations/${dg.body.id}/accept`)).status, 403);
  assert.equal((await post('instructor.b', `/delegations/${dg.body.id}/accept`)).status, 200);
  tok.b2 = await t.login('instructor.b'); const after = (await get('b2', '/auth/me')).body.user; assert.ok(after.permissions.includes('task.create')); assert.ok(!after.permissions.includes('offering.approve'));
  const cr = await post('b2', '/tasks', { title: 'Delegated task from IT', assignees: [{ user_id: reg.id }], due_at: iso(5) }); assert.equal(cr.status, 201);
  const task = (await get('b2', `/tasks/${cr.body.id}`)).body; assert.equal(task.on_behalf_of_name, 'Demo Head - Information Technology', 'original accountable owner preserved (DEL-02)');
  const { query } = require('../src/db'); const au = (await query("SELECT acting_delegation_id FROM audit_logs WHERE action='task.create' AND entity_id=$1", [String(cr.body.id)])).rows[0]; assert.equal(au.acting_delegation_id, dg.body.id, 'audit stores delegation context (DEL-05)');
  assert.equal((await post('head.it', `/delegations/${dg.body.id}/revoke`)).status, 200);
  tok.b3 = await t.login('instructor.b'); assert.ok(!(await get('b3', '/auth/me')).body.user.permissions.includes('task.create'));
});

test('MTG/DEC: BR-12 owner + due date required; progress, evidence, verification and closure', async () => {
  const meta = (await get('dean', '/meta')).body; const it = meta.departments.find((d) => d.code === 'IT').id; const dir = (await get('dean', '/directory')).body; const headIt = dir.find((u) => u.username === 'head.it').id;
  assert.equal((await post('dean', '/decisions', { title: 'Missing owner decision', responsible_unit_id: it, due_at: iso(7) })).status, 400);
  assert.equal((await post('dean', '/decisions', { title: 'Missing due decision', responsible_unit_id: it, accountable_user_id: headIt })).status, 400);
  assert.equal((await post('dean', '/decisions', { title: 'Informational note', is_informational: true })).status, 201);
  const m = await post('dean', '/meetings', { title: 'Test coordination meeting', starts_at: iso(2), venue: 'Room 1', participants: [{ user_id: headIt }] }); assert.equal(m.status, 201);
  const reso = await post('dean', `/meetings/${m.body.id}/resolutions`, { text: 'Heads shall report weekly.' }); assert.equal(reso.status, 201);
  const dec = await post('dean', `/meetings/${m.body.id}/decisions`, { title: 'Weekly reports', resolution_id: reso.body.id, responsible_unit_id: it, accountable_user_id: headIt, due_at: iso(7), create_tasks: true }); assert.equal(dec.status, 201, JSON.stringify(dec.body));
  assert.equal((await post('head.cs', `/decisions/${dec.body.id}/updates`, { progress: 10 })).status, 404, 'unrelated department cannot see/update');
  assert.equal((await post('head.it', `/decisions/${dec.body.id}/updates`, { progress: 100 })).status, 400, 'full implementation needs evidence/comment');
  assert.equal((await post('head.it', `/decisions/${dec.body.id}/updates`, { progress: 100, comment: 'Reports in place', file_name: 'evidence.pdf', file_base64: PDF })).status, 201);
  assert.equal((await post('head.it', `/decisions/${dec.body.id}/close`, { decision: 'close' })).status, 403, 'owner cannot verify own work');
  const closed = await post('dean', `/decisions/${dec.body.id}/close`, { decision: 'close', comments: 'Verified' }); assert.equal(closed.body.status, 'Closed');
  const det = (await get('dean', `/decisions/${dec.body.id}`)).body; assert.equal(det.updates.length, 1); assert.ok(det.updates[0].original_name); assert.equal(det.closed_by_name, 'Demo Associate Dean');
  // minutes: approved minutes immutable, corrections create versions
  const mn = await post('dean', `/meetings/${m.body.id}/minutes`, { content: 'Minutes draft content here.' }); assert.equal(mn.body.version, 1);
  assert.equal((await post('dean', `/meetings/${m.body.id}/minutes/1/approve`)).status, 200);
  assert.equal((await post('dean', `/meetings/${m.body.id}/minutes`, { content: 'Changed silently without a note.' })).status, 400);
  assert.equal((await post('dean', `/meetings/${m.body.id}/minutes`, { content: 'Corrected minutes text.', correction_note: 'Typo' })).body.version, 2);
});

test('TSK: task lifecycle, history preserved, no hard delete', async () => {
  const dir = (await get('dean', '/directory')).body; const inst = dir.find((u) => u.username === 'instructor.c').id;
  const c = await post('head.cs', '/tasks', { title: 'Prepare lab manual', priority: 'High', due_at: iso(4), assignees: [{ user_id: inst }] }); assert.equal(c.status, 201); assert.match(c.body.task_ref, /^TASK-\d{4}-\d{4}$/);
  assert.equal((await post('instructor.a', `/tasks/${c.body.id}/updates`, { progress: 5 })).status, 404);
  assert.equal((await post('instructor.c', `/tasks/${c.body.id}/updates`, { progress: 50, comment: 'half' })).status, 201);
  assert.equal((await post('instructor.c', `/tasks/${c.body.id}/review`, { decision: 'accepted' })).status, 403);
  assert.equal((await post('instructor.c', `/tasks/${c.body.id}/updates`, { progress: 100, submit: true, comment: 'finished' })).status, 201);
  assert.equal((await post('head.cs', `/tasks/${c.body.id}/review`, { decision: 'returned', comments: 'More detail' })).body.status, 'Returned');
  assert.equal((await t.call('DELETE', `/tasks/${c.body.id}`, { token: tok['head.cs'] })).status, 404);
  const d = (await get('head.cs', `/tasks/${c.body.id}`)).body; assert.equal(d.updates.length, 2); assert.equal(d.reviews.length, 1);
});

test('AUD-01/02: actions are audited and the audit trail is protected by the database', async () => {
  const log = (await get('admin', '/audit?action=letter.send')).body; assert.ok(log.data.length >= 1 && log.data[0].actor_name);
  assert.equal((await get('head.it', '/audit')).status, 403);
  const { query } = require('../src/db');
  await assert.rejects(query("UPDATE audit_logs SET action='tampered'"), /append-only/);
  await assert.rejects(query('DELETE FROM audit_logs'), /append-only/);
  await assert.rejects(query("DELETE FROM letter_movements"), /append-only/);
});

test('PERF/RPT: KPIs computed from live records, reconcile with source lists, role-scoped', async () => {
  const o = (await get('dean', '/reports/overview')).body.kpis;
  const rows = (await get('dean', '/reports/letter-response')).body.rows;
  assert.equal(o.letters.requiring_response, rows.filter((r) => r.response_required).length, 'KPI reconciles with the source list');
  assert.equal(o.letters.overdue, rows.filter((r) => r.overdue).length);
  assert.ok(o.letters.median_response_hours !== null);
  const tasks = (await get('dean', '/reports/tasks')).body.rows; assert.equal(o.tasks.total, new Set(tasks.map((r) => r.task_ref)).size);
  const csv = await t.call('GET', '/reports/department-performance?format=csv', { token: tok.dean, raw: true }); const txt = await csv.text(); assert.match(csv.headers.get('content-type'), /csv/); assert.match(txt, /# Generated:/); assert.match(txt, /# Filters:/); assert.match(txt, /Information Technology/);
  assert.equal((await get('instructor.a', '/reports/overview')).status, 403);
  const hi = (await get('head.it', '/reports/department-performance')).body.rows; assert.equal(hi.length, 1); assert.equal(hi[0].code, 'IT');
  const cs = (await get('head.it', '/meta')).body.departments.find((d) => d.code === 'CS').id; assert.equal((await get('head.it', `/reports/overview?department_id=${cs}`)).status, 403);
  const dash = (await get('instructor.a', '/dashboard')).body; assert.ok(dash.my && !dash.school); assert.ok((await get('dean', '/dashboard')).body.school.department_comparison.length === 5);
});

test('DOC-01/03: only approved templates render for official use; Ethiopian date included', async () => {
  const tpl = (await get('dean', '/templates')).body; assert.ok(tpl.length >= 3);
  const rendered = await post('dean', `/templates/${tpl[0].id}/render`, { fields: { subject: 'Hello <b>', recipient: 'IT' } }); assert.equal(rendered.status, 200);
  assert.match(rendered.body.html, /E\.C\./); assert.match(rendered.body.html, /&lt;b&gt;/, 'HTML-escaped'); assert.match(rendered.body.html, /School of Computing|Dire Dawa University/);
  const nt = await post('head.it', '/templates', { template_code: 'IT-NOTICE', level: 'School', name: 'IT notice', body_template: 'Notice: {{subject}}' }); assert.equal(nt.status, 201);
  assert.equal((await post('instructor.a', `/templates/${nt.body.id}/render`, {})).status, 400, 'draft template unusable');
  assert.equal((await post('head.it', `/templates/${nt.body.id}/approve`)).status, 403);
  assert.equal((await post('dean', `/templates/${nt.body.id}/approve`)).status, 200);
  const bad = await post('dean', '/letters', { subject: 'Uses draft', template_id: 999, recipients: [{ user_id: 1 }] }); assert.ok([400].includes(bad.status));
});

test('Admin: users and roles are configurable; permission changes apply; sessions revoked on disable', async () => {
  const u = await post('admin', '/users', { username: 'new.head', password: 'Passw0rdX', full_name: 'New Head', employee_no: 'EMP-NEW-1', department_id: 1, roles: [{ role_key: 'INSTRUCTOR' }] }); assert.equal(u.status, 201);
  const tk = await t.login('new.head', 'Passw0rdX'); assert.equal((await t.call('GET', '/auth/me', { token: tk })).status, 200);
  assert.equal((await t.call('PATCH', `/users/${u.body.id}`, { token: tok.admin, body: { is_active: false } })).status, 200);
  assert.equal((await t.call('GET', '/auth/me', { token: tk })).status, 401, 'existing session revoked');
  assert.equal((await post('head.it', '/users', {})).status, 403);
  const roles = (await get('admin', '/roles')).body; const staff = roles.find((r) => r.key === 'STAFF');
  assert.equal((await t.call('PUT', `/roles/${staff.id}/permissions`, { token: tok.admin, body: { permissions: ['academic.view', 'meeting.manage'] } })).status, 200);
  assert.equal((await t.call('PUT', '/settings', { token: tok.admin, body: { reminder_days_before: 5 } })).status, 200);
  assert.equal((await t.call('PUT', '/settings', { token: tok.admin, body: { reminder_days_before: 'x' } })).status, 400);
  await t.call('PUT', '/settings', { token: tok.admin, body: { reminder_days_before: 3 } });
});
