// Core reference data (always) + illustrative DEMO data (System Design s12). All people/records are FICTIONAL.
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const env = require('../config/env');
const { PERMISSIONS, ROLES } = require('../lib/permissionCatalog');
const { DEFAULTS } = require('../lib/settings');

const DAY = 86400000;
const ago = (d, h = 0) => new Date(Date.now() - d * DAY - h * 3600000).toISOString();
const ahead = (d, h = 0) => new Date(Date.now() + d * DAY + h * 3600000).toISOString();

async function seedCore(db) {
  const inst = await db.one("INSERT INTO institutions(name,code) VALUES ('Dire Dawa University','DDU') RETURNING id");
  const iot = await db.one("INSERT INTO institutes(institution_id,name,code) VALUES ($1,'Institute of Technology','IoT') RETURNING id", [inst.id]);
  const school = await db.one("INSERT INTO schools(institute_id,name,code) VALUES ($1,'School of Computing','SoC') RETURNING id", [iot.id]);
  const dep = {};
  for (const [code, name, type] of [['IT', 'Information Technology', 'department'], ['CS', 'Computer Science', 'department'], ['SE', 'Software Engineering', 'department'], ['DS', 'Data Science', 'department'], ['CY', 'Cyber Security', 'department'],
    ['DEAN', "Associate Dean's Office", 'office'], ['REG', 'School Registrar', 'office'], ['PG', 'Postgraduate Coordination', 'office'], ['RTT', 'Research & Technology Transfer', 'office']])
    dep[code] = (await db.one('INSERT INTO departments(school_id,name,code,unit_type) VALUES ($1,$2,$3,$4) RETURNING id', [school.id, name, code, type])).id;
  const pt = {};
  for (const [code, name] of [['REGULAR', 'Regular'], ['EXTENSION', 'Extension'], ['SUMMER', 'Summer']]) pt[code] = (await db.one('INSERT INTO program_types(code,name) VALUES ($1,$2) RETURNING id', [code, name])).id;
  for (const [k, [description, category]] of Object.entries(PERMISSIONS)) await db.query('INSERT INTO permissions(key,description,category) VALUES ($1,$2,$3)', [k, description, category]);
  for (const r of ROLES) {
    const row = await db.one('INSERT INTO roles(key,name,scope_type,description,is_system) VALUES ($1,$2,$3,$4,true) RETURNING id', [r.key, r.name, r.scope_type, r.description]);
    await db.query('INSERT INTO role_permissions(role_id,permission_id) SELECT $1, id FROM permissions WHERE key = ANY($2::text[])', [row.id, r.perms]);
  }
  for (const [k, v] of Object.entries(DEFAULTS)) await db.query('INSERT INTO system_settings(key,value) VALUES ($1,$2::jsonb)', [k, JSON.stringify(v)]);
  // approved starter templates (provisional letterhead text only - the official logo is NOT recreated)
  const body = '<p>Ref: <b>{{reference_no}}</b><br/>Date: {{date}} ({{date_ec}})</p><p><b>To:</b> {{recipient}}</p><p><b>Subject: {{subject}}</b></p><p>{{body}}</p><p style="margin-top:32px">{{sender_name}}<br/>{{sender_unit}}</p>';
  for (const [code, level, name, lines] of [['SOC-LETTER', 'School', 'School of Computing - Official Letter', ['Dire Dawa University', 'Institute of Technology', 'School of Computing']],
    ['IOT-LETTER', 'Institute', 'Institute of Technology - Official Letter', ['Dire Dawa University', 'Institute of Technology']], ['DDU-MEMO', 'University', 'University - Internal Memo', ['Dire Dawa University']]])
    await db.query(`INSERT INTO document_templates(template_code,level,name,version,approval_status,letterhead_json,body_template,approved_at) VALUES ($1,$2,$3,1,'Approved',$4,$5,now())`,
      [code, level, name, JSON.stringify({ lines, footer: 'PROVISIONAL letterhead - replace with the approved DDU template and logo before official use' }), body]);
  await db.query(`INSERT INTO workload_rules(name,program_type_id,lecture_factor,lab_factor,repeat_lecture_factor,min_hours,max_hours,notes) VALUES ('Illustrative standard (replace with approved rules)',NULL,1,1,1,12,20,'Illustrative thresholds, not an official DDU workload standard')`);
  return { school: school.id, dep, pt };
}

async function mkUser(db, ctx, { username, name, empNo, dept, rank, instructor, roles, hash }) {
  const u = await db.one('INSERT INTO users(username,email,password_hash) VALUES ($1,$2,$3) RETURNING id', [username, `${username}@demo.invalid`, hash]);
  const e = await db.one('INSERT INTO employees(user_id,employee_no,full_name,rank,department_id,is_instructor) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [u.id, empNo, name, rank || null, dept ? ctx.dep[dept] : null, !!instructor]);
  for (const [roleKey, scope] of roles) await db.query('INSERT INTO user_roles(user_id,role_id,department_id) SELECT $1, id, $3 FROM roles WHERE key=$2', [u.id, roleKey, scope ? ctx.dep[scope] : null]);
  return { id: u.id, emp: e.id };
}

async function seedDemo(db, ctx) {
  const hash = await bcrypt.hash(env.demoPassword, 10);
  const U = {};
  const mk = async (key, o) => { U[key] = await mkUser(db, ctx, { ...o, username: key, hash }); };
  await mk('admin', { name: 'Demo System Administrator', empNo: 'EMP-DEMO-900', roles: [['SYS_ADMIN']] });
  await mk('dean', { name: 'Demo Associate Dean', empNo: 'EMP-DEMO-100', dept: 'DEAN', rank: 'Associate Professor', roles: [['ASSOC_DEAN']] });
  for (const [c, n] of [['it', 'Information Technology'], ['cs', 'Computer Science'], ['se', 'Software Engineering'], ['ds', 'Data Science'], ['cy', 'Cyber Security']])
    await mk(`head.${c}`, { name: `Demo Head - ${n}`, empNo: `EMP-DEMO-2${['it', 'cs', 'se', 'ds', 'cy'].indexOf(c) + 1}0`, dept: c.toUpperCase(), rank: 'Assistant Professor', instructor: true, roles: [['DEPT_HEAD', c.toUpperCase()], ['INSTRUCTOR']] });
  await mk('registrar', { name: 'Demo School Registrar', empNo: 'EMP-DEMO-150', dept: 'REG', roles: [['REGISTRAR']] });
  await mk('pg.coord', { name: 'Demo PG Coordinator', empNo: 'EMP-DEMO-160', dept: 'PG', rank: 'Assistant Professor', roles: [['PG_COORD']] });
  await mk('rtt.coord', { name: 'Demo RTT Coordinator', empNo: 'EMP-DEMO-170', dept: 'RTT', rank: 'Lecturer', roles: [['RTT_COORD']] });
  await mk('committee.chair', { name: 'Demo Committee Chair', empNo: 'EMP-DEMO-180', dept: 'CS', rank: 'Lecturer', instructor: true, roles: [['COURSE_COMMITTEE'], ['INSTRUCTOR']] });
  const ins = [['it', 'A'], ['it', 'B'], ['cs', 'C'], ['cs', 'D'], ['se', 'E'], ['ds', 'F'], ['cy', 'G'], ['it', 'H']];
  let n = 1;
  for (const [d, l] of ins) await mk(`instructor.${l.toLowerCase()}`, { name: `Demo Instructor ${l}`, empNo: `EMP-DEMO-${String(n++).padStart(3, '0')}`, dept: d.toUpperCase(), rank: 'Lecturer', instructor: true, roles: [['INSTRUCTOR']] });
  await mk('staff.demo', { name: 'Demo Authorized Staff', empNo: 'EMP-DEMO-190', dept: 'DEAN', roles: [['STAFF']] });
  const dep = ctx.dep, pt = ctx.pt;

  // committee
  const com = await db.one("INSERT INTO committees(name,committee_type,active_from) VALUES ('School Course Offering Committee (sample)','standing',current_date) RETURNING id");
  for (const k of ['committee.chair', 'head.it', 'head.cs', 'head.se', 'head.ds', 'head.cy']) await db.query('INSERT INTO committee_members(committee_id,employee_id,member_role) VALUES ($1,$2,$3)', [com.id, U[k].emp, k === 'committee.chair' ? 'Chair' : 'Member']);

  // academic calendar (Ethiopian year 2019 E.C. starts 11 Sep 2026)
  const yr = await db.one("INSERT INTO academic_years(label,start_date,end_date,is_active) VALUES ('2026/27 (2019 E.C.)','2026-09-11','2027-09-10',true) RETURNING id");
  const p1 = await db.one("INSERT INTO academic_periods(academic_year_id,name,start_date,end_date,is_active) VALUES ($1,'Semester I','2026-09-21','2027-01-31',true) RETURNING id", [yr.id]);
  const p2 = await db.one("INSERT INTO academic_periods(academic_year_id,name,start_date,end_date) VALUES ($1,'Semester II','2027-02-15','2027-06-30') RETURNING id", [yr.id]);
  const p3 = await db.one("INSERT INTO academic_periods(academic_year_id,name,start_date,end_date) VALUES ($1,'Summer','2027-07-05','2027-08-30') RETURNING id", [yr.id]);

  const prog = {};
  for (const [c, name, lvl] of [['IT', 'BSc in Information Technology', 'Undergraduate'], ['CS', 'BSc in Computer Science', 'Undergraduate'], ['SE', 'BSc in Software Engineering', 'Undergraduate'], ['DS', 'BSc in Data Science', 'Undergraduate'], ['CY', 'BSc in Cyber Security', 'Undergraduate'], ['CSPG', 'MSc in Computer Science', 'Postgraduate']])
    prog[c] = (await db.one('INSERT INTO academic_programs(department_id,name,level) VALUES ($1,$2,$3) RETURNING id', [dep[c === 'CSPG' ? 'CS' : c], name, lvl])).id;
  const course = {};
  const courses = [['IT', 'ITEC 301', 'Database Systems', 3, 3, 2], ['IT', 'ITEC 302', 'Computer Networks', 3, 3, 2], ['IT', 'ITEC 311', 'Web Development', 3, 2, 3], ['CS', 'CSEC 201', 'Data Structures and Algorithms', 3, 3, 2],
    ['CS', 'CSEC 312', 'Operating Systems', 3, 3, 2], ['CS', 'CSEC 321', 'Artificial Intelligence', 3, 3, 0], ['SE', 'SENG 301', 'Software Engineering', 3, 3, 0], ['SE', 'SENG 322', 'Software Testing', 3, 2, 3],
    ['DS', 'DSEC 301', 'Machine Learning', 3, 3, 2], ['DS', 'DSEC 311', 'Data Mining', 3, 3, 0], ['CY', 'CYSE 301', 'Network Security', 3, 3, 2], ['CY', 'CYSE 312', 'Digital Forensics', 3, 2, 3]];
  for (const [d, code, title, cr, lec, lab] of courses) course[code] = (await db.one('INSERT INTO courses(department_id,code,title,credit_value,lecture_hours,lab_hours) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [dep[d], code, title, cr, lec, lab])).id;
  await db.query('INSERT INTO course_prerequisites(course_id,prerequisite_course_id) VALUES ($1,$2)', [course['CSEC 312'], course['CSEC 201']]);
  for (const d of ['IT', 'CS', 'SE', 'DS', 'CY']) {
    const cu = await db.one("INSERT INTO curricula(program_id,version,effective_from) VALUES ($1,'2026 Curriculum','2026-09-11') RETURNING id", [prog[d]]);
    let s = 5; for (const [cd, code] of courses.map((x) => [x[0], x[1]])) if (cd === d) await db.query('INSERT INTO curriculum_courses(curriculum_id,course_id,semester_no) VALUES ($1,$2,$3)', [cu.id, course[code], s++ > 6 ? 6 : 5]);
  }
  const room = {};
  for (const [b, code, cap, type, eq] of [['IoT Block A', 'IoT-BLOCK-A-LAB01', 30, 'Laboratory', '30 PCs, projector'], ['IoT Block A', 'IoT-BLOCK-A-R02', 60, 'Classroom', 'Projector'], ['IoT Block B', 'IoT-BLOCK-B-R101', 80, 'Hall', 'Projector, PA system'], ['IoT Block B', 'IoT-BLOCK-B-LAB02', 25, 'Laboratory', '25 PCs']])
    room[code] = (await db.one('INSERT INTO classrooms(building,room_code,capacity,room_type,equipment) VALUES ($1,$2,$3,$4,$5) RETURNING id', [b, code, cap, type, eq])).id;

  // course offerings
  let off = 0;
  const offer = async ({ c, per, ptype, d, status, sections, est = 60 }) => {
    off++; const o = await db.one(`INSERT INTO course_offerings(offering_ref,course_id,academic_period_id,program_type_id,department_id,status,enrollment_estimate,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [`OFF-DEMO-${String(off).padStart(4, '0')}`, course[c], per, pt[ptype], dep[d], status, est, U[`head.${d.toLowerCase()}`].id]);
    const out = [];
    for (const [code, group, cap, instr] of sections) {
      const s = await db.one('INSERT INTO offering_sections(offering_id,section_code,student_group,capacity) VALUES ($1,$2,$3,$4) RETURNING id', [o.id, code, group, cap]);
      for (const i of instr) await db.query('INSERT INTO offering_instructors(section_id,employee_id,allocation_share) VALUES ($1,$2,$3)', [s.id, U[i.k].emp, i.share || 1]);
      out.push({ id: s.id, group, instr: instr[0].k });
    }
    await db.query("INSERT INTO status_history(entity_type,entity_id,from_status,to_status,actor_id,note,created_at) VALUES ('course_offering',$1,NULL,'Draft',$2,'Created',now() - interval '20 days')", [o.id, U[`head.${d.toLowerCase()}`].id]);
    for (const [f, t, who] of [['Draft', 'Submitted', `head.${d.toLowerCase()}`], ['Submitted', 'Recommended', 'committee.chair'], ['Recommended', 'Approved', 'dean']].filter((x) => ['Submitted', 'Recommended', 'Approved'].indexOf(status) >= ['Submitted', 'Recommended', 'Approved'].indexOf(x[1])))
      await db.query("INSERT INTO status_history(entity_type,entity_id,from_status,to_status,actor_id,note,created_at) VALUES ('course_offering',$1,$2,$3,$4,$5,now() - interval '10 days')", [o.id, f, t, U[who].id, t === 'Recommended' ? 'Recommended - matches curriculum' : null]);
    return { id: o.id, sections: out };
  };
  const itDb = await offer({ c: 'ITEC 301', per: p1.id, ptype: 'REGULAR', d: 'IT', status: 'Approved', sections: [['A', 'IT-Y3-A', 40, [{ k: 'instructor.a' }]], ['B', 'IT-Y3-B', 40, [{ k: 'instructor.b' }]]] });
  const itWeb = await offer({ c: 'ITEC 311', per: p1.id, ptype: 'REGULAR', d: 'IT', status: 'Approved', sections: [['A', 'IT-Y3-A', 40, [{ k: 'instructor.a' }]]] });
  const itExt = await offer({ c: 'ITEC 301', per: p1.id, ptype: 'EXTENSION', d: 'IT', status: 'Approved', sections: [['EXT-A', 'IT-EXT-Y3', 35, [{ k: 'instructor.b' }]]], est: 35 });
  const csDs = await offer({ c: 'CSEC 201', per: p1.id, ptype: 'REGULAR', d: 'CS', status: 'Approved', sections: [['A', 'CS-Y2-A', 45, [{ k: 'instructor.c' }]]] });
  await offer({ c: 'CSEC 201', per: p1.id, ptype: 'EXTENSION', d: 'CS', status: 'Approved', sections: [['EXT-A', 'CS-EXT-Y2', 30, [{ k: 'instructor.c' }]]], est: 30 });
  await offer({ c: 'ITEC 302', per: p3.id, ptype: 'SUMMER', d: 'IT', status: 'Approved', sections: [['SUM-A', 'IT-SUM', 25, [{ k: 'instructor.a' }]]], est: 25 });
  await offer({ c: 'CSEC 312', per: p1.id, ptype: 'REGULAR', d: 'CS', status: 'Submitted', sections: [['A', 'CS-Y3-A', 45, [{ k: 'instructor.d' }]]] });
  await offer({ c: 'SENG 301', per: p1.id, ptype: 'REGULAR', d: 'SE', status: 'Recommended', sections: [['A', 'SE-Y3-A', 40, [{ k: 'instructor.e' }]]] });
  await offer({ c: 'CSEC 321', per: p1.id, ptype: 'REGULAR', d: 'CS', status: 'Draft', sections: [['A', 'CS-Y4-A', 40, [{ k: 'instructor.d' }]]] });
  await offer({ c: 'DSEC 301', per: p1.id, ptype: 'REGULAR', d: 'DS', status: 'Draft', sections: [['A', 'DS-Y3-A', 40, [{ k: 'instructor.f' }]]] });

  // timetable (draft) with ONE deliberate room + instructor conflict for testing conflict detection
  const tt = await db.one("INSERT INTO timetables(name,academic_period_id,program_type_id,created_by) VALUES ('Semester I - Regular Timetable (DEMO draft)',$1,$2,$3) RETURNING id", [p1.id, pt.REGULAR, U.registrar.id]);
  await db.query("INSERT INTO status_history(entity_type,entity_id,to_status,actor_id,note) VALUES ('timetable',$1,'Draft',$2,'Created')", [tt.id, U.registrar.id]);
  const sess = (sec, dow, st, et, r, who, type, grp) => db.query('INSERT INTO schedule_sessions(timetable_id,section_id,day_of_week,start_time,end_time,room_id,employee_id,session_type,student_group) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tt.id, sec, dow, st, et, room[r], U[who].emp, type, grp]);
  await sess(itDb.sections[0].id, 1, '08:00', '10:00', 'IoT-BLOCK-A-LAB01', 'instructor.a', 'lab', 'IT-Y3-A');
  await sess(itWeb.sections[0].id, 1, '09:00', '11:00', 'IoT-BLOCK-A-LAB01', 'instructor.a', 'lab', 'IT-Y3-A'); // <- deliberate conflict (room, instructor, group)
  await sess(itDb.sections[1].id, 2, '08:00', '10:00', 'IoT-BLOCK-A-R02', 'instructor.b', 'lecture', 'IT-Y3-B');
  await sess(csDs.sections[0].id, 3, '10:00', '12:00', 'IoT-BLOCK-B-R101', 'instructor.c', 'lecture', 'CS-Y2-A');

  // workload standard already created in core; one pending adjustment
  await db.query("INSERT INTO workload_adjustments(employee_id,academic_period_id,hours,reason,requested_by) VALUES ($1,$2,2,'Thesis advising load (demo)',$3)", [U['instructor.a'].emp, p1.id, U['head.it'].id]);

  // examination with one deliberate overlapping duty
  const ex = await db.one("INSERT INTO examinations(academic_period_id,name,exam_type,status,created_by) VALUES ($1,'Semester I Final Examination (DEMO)','Final','Published',$2) RETURNING id", [p1.id, U.registrar.id]);
  const es1 = await db.one("INSERT INTO exam_sessions(examination_id,course_id,department_id,exam_date,start_time,end_time,room_id,required_invigilators) VALUES ($1,$2,$3,'2027-01-20','09:00','12:00',$4,2) RETURNING id", [ex.id, course['ITEC 301'], dep.IT, room['IoT-BLOCK-B-R101']]);
  const es2 = await db.one("INSERT INTO exam_sessions(examination_id,course_id,department_id,exam_date,start_time,end_time,room_id,required_invigilators) VALUES ($1,$2,$3,'2027-01-20','10:00','12:00',$4,2) RETURNING id", [ex.id, course['CSEC 201'], dep.CS, room['IoT-BLOCK-A-R02']]);
  await db.query("INSERT INTO exam_sessions(examination_id,course_id,department_id,exam_date,start_time,end_time,room_id,required_invigilators) VALUES ($1,$2,$3,'2027-01-22','09:00','11:00',$4,2)", [ex.id, course['DSEC 301'], dep.DS, room['IoT-BLOCK-A-LAB01']]);
  for (const [s, k, by] of [[es1.id, 'instructor.b', 'head.it'], [es1.id, 'instructor.a', 'head.it'], [es2.id, 'instructor.c', 'head.cs'], [es2.id, 'instructor.b', 'head.cs']]) // last row overlaps instructor.b's 09:00-12:00 duty
    await db.query('INSERT INTO invigilator_assignments(exam_session_id,employee_id,assigned_by) VALUES ($1,$2,$3)', [s, U[k].emp, U[by].id]);

  // letters: SOC/LET/DEMO/0001 to three departments (acknowledged / response submitted / pending) + an overdue one
  const L1 = await db.one(`INSERT INTO letters(reference_no,letter_type,direction,subject,body,category,priority,status,sender_user_id,sender_unit_id,issue_date,sent_at)
    VALUES ('SOC/LET/DEMO/0001','Request','outgoing','Request for Departmental Course Offering Report','Please submit your department''s Semester I course offering summary, including proposed instructors and sections, before the deadline.','Academic','High','Sent',$1,$2,current_date - 5, now() - interval '5 days') RETURNING id`, [U.dean.id, dep.DEAN]);
  const rec = async (lid, unit, due, status, extra = {}) => (await db.one(`INSERT INTO letter_recipients(letter_id,recipient_unit_id,response_required,due_at,recipient_status,current_holder_unit_id,delivered_at,received_at,acknowledged_at,response_submitted_at,next_action)
    VALUES ($1,$2,true,$3,$4,$2,now() - interval '5 days',$5,$6,$7,$8) RETURNING id`, [lid, dep[unit], due, status, extra.rec || null, extra.ack || null, extra.resp || null, extra.next || 'Acknowledge receipt and respond'])).id;
  const rIT = await rec(L1.id, 'IT', ahead(2, 12), 'Response Submitted', { rec: ago(4), ack: ago(4), resp: ago(1), next: 'Awaiting review by originating office' });
  const rCS = await rec(L1.id, 'CS', ahead(4), 'Assigned', { rec: ago(3), ack: ago(3), next: 'Complete assigned task and submit response' });
  const rSE = await rec(L1.id, 'SE', ahead(2, 12), 'Delivered');
  const mv = (lid, rid, from, to, fu, tu, action, note, at) => db.query('INSERT INTO letter_movements(letter_id,recipient_id,from_user_id,to_user_id,from_unit_id,to_unit_id,action,note,action_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [lid, rid, from, to, fu, tu, action, note, at]);
  await mv(L1.id, null, U.dean.id, null, dep.DEAN, null, 'registered', 'Reference SOC/LET/DEMO/0001', ago(5));
  for (const [rid, u] of [[rIT, 'IT'], [rCS, 'CS'], [rSE, 'SE']]) await mv(L1.id, rid, U.dean.id, null, dep.DEAN, dep[u], 'sent', null, ago(5));
  await mv(L1.id, rIT, U['head.it'].id, null, dep.IT, null, 'received', null, ago(4)); await mv(L1.id, rIT, U['head.it'].id, null, dep.IT, null, 'acknowledged', null, ago(4));
  await mv(L1.id, rIT, U['head.it'].id, U.dean.id, dep.IT, dep.DEAN, 'response_submitted', 'SOC/LET/DEMO/0001/R1', ago(1));
  await mv(L1.id, rCS, U['head.cs'].id, null, dep.CS, null, 'acknowledged', null, ago(3));
  await db.query("INSERT INTO letter_acknowledgments(recipient_id,acknowledged_by,acknowledged_at) VALUES ($1,$2,$3),($4,$5,$6)", [rIT, U['head.it'].id, ago(4), rCS, U['head.cs'].id, ago(3)]);
  await db.query("INSERT INTO letter_responses(original_letter_id,recipient_id,response_ref,iteration,body,submitted_by,submitted_at) VALUES ($1,$2,'SOC/LET/DEMO/0001/R1',1,'IT department course offering summary is attached in the system: 3 offerings across Regular, Extension and Summer.',$3,$4)", [L1.id, rIT, U['head.it'].id, ago(1)]);
  const t1 = await db.one(`INSERT INTO tasks(task_ref,title,description,expected_output,priority,due_at,status,source_type,source_id,source_recipient_id,created_by,accountable_user_id)
    VALUES ('TASK-DEMO-0001','Submit semester course offering summary','Prepare the course offering summary requested in SOC/LET/DEMO/0001','Course offering summary report','High',$1,'In Progress','letter',$2,$3,$4,$4) RETURNING id`, [ahead(3), L1.id, rCS, U['head.cs'].id]);
  await db.query('INSERT INTO task_assignments(task_id,user_id,assigned_by) VALUES ($1,$2,$3)', [t1.id, U['committee.chair'].id, U['head.cs'].id]);
  await db.query("INSERT INTO task_updates(task_id,user_id,progress,comment) VALUES ($1,$2,40,'Collected section and instructor data; drafting summary.')", [t1.id, U['committee.chair'].id]);
  await mv(L1.id, rCS, U['head.cs'].id, U['committee.chair'].id, dep.CS, null, 'assigned', 'Task TASK-DEMO-0001', ago(2));
  await db.query("UPDATE letter_recipients SET current_holder_user_id=$2 WHERE id=$1", [rCS, U['committee.chair'].id]);

  const L2 = await db.one(`INSERT INTO letters(reference_no,letter_type,direction,subject,body,category,priority,status,sender_user_id,sender_unit_id,issue_date,sent_at)
    VALUES ('SOC/LET/DEMO/0002','Request','outgoing','Submit Reviewed Departmental Course Load Report','Submit the reviewed instructor course load report for Semester I.','Academic','Normal','Sent',$1,$2,current_date - 10, now() - interval '10 days') RETURNING id`, [U.dean.id, dep.DEAN]);
  const rDS = await rec(L2.id, 'DS', ago(3), 'Delivered');
  await mv(L2.id, null, U.dean.id, null, dep.DEAN, null, 'registered', 'Reference SOC/LET/DEMO/0002', ago(10)); await mv(L2.id, rDS, U.dean.id, null, dep.DEAN, dep.DS, 'sent', null, ago(10));
  await db.query("INSERT INTO letters(letter_type,direction,subject,body,category,priority,status,sender_user_id,sender_unit_id) VALUES ('Circular','outgoing','Draft: Semester II registration circular (DEMO draft)','Draft body...','General','Normal','Draft',$1,$2)", [U.dean.id, dep.DEAN]);
  await db.query("INSERT INTO reference_counters(scope,year,seq) VALUES ('SOC/LET',2026,2),('TASK',2026,5),('SOC-MTG',2026,2),('SOC-DEC',2026,1),('OFF',2026,20) ON CONFLICT DO NOTHING");

  // more tasks
  await db.query(`INSERT INTO tasks(task_ref,title,description,expected_output,priority,due_at,status,created_by,accountable_user_id) VALUES ('TASK-DEMO-0002','Submit instructor workload report','Department workload report for Semester I','Workload report','High',$1,'In Progress',$2,$2)`, [ago(2), U.dean.id]);
  await db.query("INSERT INTO task_assignments(task_id,user_id,assigned_by) SELECT id,$1,$2 FROM tasks WHERE task_ref='TASK-DEMO-0002'", [U['head.ds'].id, U.dean.id]);
  await db.query(`INSERT INTO tasks(task_ref,title,expected_output,priority,due_at,status,completed_at,created_by,accountable_user_id) VALUES ('TASK-DEMO-0003','Update room inventory','Updated room list','Normal',$1,'Completed',$2,$3,$3)`, [ago(6), ago(7), U.dean.id]);
  await db.query("INSERT INTO task_assignments(task_id,user_id,assigned_by) SELECT id,$1,$2 FROM tasks WHERE task_ref='TASK-DEMO-0003'", [U.registrar.id, U.dean.id]);
  await db.query(`INSERT INTO tasks(task_ref,title,description,priority,due_at,status,created_by,accountable_user_id) VALUES ('TASK-DEMO-0004','Review RTT annual activity plan','Review and comment','Normal',$1,'Submitted',$2,$2)`, [ahead(5), U.dean.id]);
  await db.query("INSERT INTO task_assignments(task_id,user_id,assigned_by) SELECT id,$1,$2 FROM tasks WHERE task_ref='TASK-DEMO-0004'", [U['rtt.coord'].id, U.dean.id]);
  await db.query("INSERT INTO task_updates(task_id,user_id,progress,comment,is_submission) SELECT id,$1,100,'Plan submitted for review.',true FROM tasks WHERE task_ref='TASK-DEMO-0004'", [U['rtt.coord'].id]);

  // meeting -> resolution -> decision (+ another upcoming meeting)
  const m1 = await db.one(`INSERT INTO meetings(meeting_ref,title,meeting_type,organizer_id,starts_at,ends_at,venue,status,agenda_status) VALUES ('SOC-MTG-DEMO-001','School Academic Coordination Meeting','School',$1,$2,$3,'IoT Block B - Meeting Room','Held','Published') RETURNING id`, [U.dean.id, ago(3), ago(3, -2)]);
  for (const k of ['dean', 'head.it', 'head.cs', 'head.se', 'head.ds', 'head.cy', 'registrar', 'pg.coord', 'rtt.coord']) await db.query("INSERT INTO meeting_participants(meeting_id,user_id,attendance_status,response_status) VALUES ($1,$2,'Present','Accepted')", [m1.id, U[k].id]);
  await db.query("INSERT INTO agenda_items(meeting_id,item_no,title,presenter,duration_min) VALUES ($1,1,'Semester I course offering status','Associate Dean',20),($1,2,'Instructor workload review','Department Heads',30),($1,3,'Examination invigilation plan','School Registrar',20)", [m1.id]);
  await db.query("INSERT INTO meeting_minutes(meeting_id,version,content,status,written_by,approved_by,approved_at) VALUES ($1,1,'Minutes (demo): The meeting reviewed the Semester I course offering status, agreed to consolidate instructor workload across Regular, Extension and Summer programs, and planned examination invigilation.','Approved',$2,$2,now() - interval '2 days')", [m1.id, U.dean.id]);
  const res1 = await db.one("INSERT INTO meeting_resolutions(meeting_id,resolution_no,text) VALUES ($1,1,'Each department shall submit a reviewed course load report within two weeks.') RETURNING id", [m1.id]);
  const dec = await db.one(`INSERT INTO decisions(decision_ref,source_meeting_id,resolution_id,title,description,responsible_unit_id,accountable_user_id,due_at,status,progress,created_by)
    VALUES ('SOC-DEC-DEMO-001',$1,$2,'Submit reviewed departmental course load report','Each department submits a reviewed course load report.',$3,$4,$5,'In Progress',40,$6) RETURNING id`, [m1.id, res1.id, dep.IT, U['head.it'].id, ahead(10), U.dean.id]);
  await db.query("INSERT INTO decision_owners(decision_id,unit_id,user_id,responsibility) VALUES ($1,$2,$3,'Accountable owner'),($1,$2,NULL,'Responsible unit')", [dec.id, dep.IT, U['head.it'].id]);
  await db.query("INSERT INTO decision_updates(decision_id,user_id,progress,comment) VALUES ($1,$2,40,'Data collection complete; review under way.')", [dec.id, U['head.it'].id]);
  await db.query("INSERT INTO meetings(meeting_ref,title,meeting_type,organizer_id,starts_at,ends_at,venue) VALUES ('SOC-MTG-DEMO-002','Course Offering Committee Review','Committee',$1,$2,$3,'IoT Block B - Meeting Room')", [U.dean.id, ahead(1, 2), ahead(1, 4)]);
  await db.query("INSERT INTO meeting_participants(meeting_id,user_id) SELECT m.id, u FROM meetings m, unnest($1::int[]) u WHERE m.meeting_ref='SOC-MTG-DEMO-002'", [[U.dean.id, U['committee.chair'].id, U['head.it'].id, U['head.cs'].id]]);

  // delegation: dean -> registrar (review authority while travelling)
  await db.query(`INSERT INTO delegations(delegator_id,delegate_id,scope_json,reason,starts_at,ends_at,status,accepted_at) VALUES ($1,$2,$3,'Dean on official travel (demo)',now() - interval '1 day', now() + interval '6 days','Active',now() - interval '1 day')`,
    [U.dean.id, U.registrar.id, JSON.stringify({ permissions: ['task.review', 'letter.review', 'task.create'], department_id: null })]);

  // a few starter notifications
  const note = (u, type, title, link, mand = false) => db.query('INSERT INTO notifications(user_id,event_type,title,link,is_mandatory) VALUES ($1,$2,$3,$4,$5)', [u, type, title, link, mand]);
  await note(U['head.se'].id, 'letter.received', 'New letter: Request for Departmental Course Offering Report', `/letters/${L1.id}`, true);
  await note(U['head.ds'].id, 'letter.received', 'New letter: Submit Reviewed Departmental Course Load Report', `/letters/${L2.id}`, true);
  await note(U.dean.id, 'letter.response_submitted', 'Response submitted: SOC/LET/DEMO/0001', `/letters/${L1.id}`, true);
  await note(U.registrar.id, 'delegation.created', 'Responsibilities delegated to you by the Associate Dean', '/delegations', true);
  console.log(`[seed] demo users created (password: ${env.demoPassword === 'Demo@12345' ? 'Demo@12345' : '<DEMO_PASSWORD>'})`);
}

/** production without demo data: only an administrator is created */
async function seedAdminOnly(db, ctx) {
  const pw = env.adminPassword || crypto.randomBytes(9).toString('base64url') + '9a';
  const u = await db.one("INSERT INTO users(username,email,password_hash,must_change_password) VALUES ('admin','admin@example.invalid',$1,true) RETURNING id", [await bcrypt.hash(pw, 10)]);
  await db.query("INSERT INTO employees(user_id,employee_no,full_name) VALUES ($1,'EMP-ADMIN-001','System Administrator')", [u.id]);
  await db.query("INSERT INTO user_roles(user_id,role_id) SELECT $1, id FROM roles WHERE key='SYS_ADMIN'", [u.id]);
  if (!env.adminPassword) console.log(`[seed] ADMIN LOGIN  username: admin   password: ${pw}   (change it after first login)`);
}
const seedCoreWrapped = seedCore;
module.exports = { seedCore, seedDemo: async (db, ctx) => seedDemo(db, ctx), seedAdminOnly };
