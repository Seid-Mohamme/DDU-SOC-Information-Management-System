const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z, ah, body, pageParams, meta, id, optId } = require('../lib/util');
const { rows, one, query, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { PERMISSIONS } = require('../lib/permissionCatalog');
const { getSettings, DEFAULTS } = require('../lib/settings');
const { notFound, badRequest } = require('../lib/errors');
const { can } = require('../lib/permissions');

const pw = z.string().min(8).regex(/[A-Za-z]/, 'Include a letter').regex(/\d/, 'Include a digit');

// ------------------------------------------------------------- bootstrap metadata for the client
router.get('/meta', ah(async (req, res) => {
  const [departments, programTypes, periods, years, roles] = await Promise.all([
    rows('SELECT id, name, code, unit_type, is_active FROM departments ORDER BY unit_type, name'),
    rows('SELECT * FROM program_types ORDER BY id'),
    rows(`SELECT p.*, y.label AS year_label FROM academic_periods p JOIN academic_years y ON y.id=p.academic_year_id ORDER BY p.start_date DESC`),
    rows('SELECT * FROM academic_years ORDER BY start_date DESC'),
    rows('SELECT id, key, name FROM roles ORDER BY id'),
  ]);
  const s = await getSettings();
  res.json({ departments, program_types: programTypes, periods, years, roles,
    active_period: periods.find((p) => p.is_active) || periods[0] || null,
    settings: { timezone: 'Africa/Addis_Ababa', reminder_days_before: s.reminder_days_before, max_upload_mb: s.max_upload_mb } });
}));

// light directory for pickers (names only)
router.get('/directory', ah(async (req, res) => {
  const data = await rows(
    `SELECT u.id, u.username, COALESCE(e.full_name,u.username) AS full_name, e.id AS employee_id, e.department_id, d.name AS department_name,
            e.is_instructor, e.rank,
            COALESCE((SELECT string_agg(DISTINCT r.name, ', ') FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id),'') AS roles
       FROM users u LEFT JOIN employees e ON e.user_id=u.id LEFT JOIN departments d ON d.id=e.department_id
      WHERE u.is_active ORDER BY full_name`);
  res.json(data);
}));
router.get('/employees', ah(async (req, res) => {
  const w = ['1=1']; const p = [];
  if (req.query.department_id) { p.push(req.query.department_id); w.push(`e.department_id=$${p.length}`); }
  if (req.query.instructors === '1') w.push('e.is_instructor');
  res.json(await rows(`SELECT e.*, d.name AS department_name FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE ${w.join(' AND ')} ORDER BY e.full_name`, p));
}));

// ------------------------------------------------------------- departments / units
router.get('/departments', ah(async (req, res) => res.json(await rows('SELECT * FROM departments ORDER BY unit_type, name'))));
const deptSchema = z.object({ name: z.string().min(2), code: z.string().min(2).max(12), unit_type: z.enum(['department', 'office']).default('department'), is_active: z.boolean().default(true) });
router.post('/departments', requirePerm('org.manage'), ah(async (req, res) => {
  const d = body(req, deptSchema);
  const school = await one('SELECT id FROM schools ORDER BY id LIMIT 1');
  const r = await one('INSERT INTO departments(school_id,name,code,unit_type,is_active) VALUES ($1,$2,$3,$4,$5) RETURNING *', [school.id, d.name, d.code.toUpperCase(), d.unit_type, d.is_active]);
  await audit(req, 'department.create', 'department', r.id, null, r);
  res.status(201).json(r);
}));
router.patch('/departments/:id', requirePerm('org.manage'), ah(async (req, res) => {
  const d = body(req, deptSchema.partial());
  const before = await one('SELECT * FROM departments WHERE id=$1', [req.params.id]); if (!before) throw notFound();
  const m = { ...before, ...d };
  const r = await one('UPDATE departments SET name=$2, code=$3, unit_type=$4, is_active=$5 WHERE id=$1 RETURNING *', [before.id, m.name, String(m.code).toUpperCase(), m.unit_type, m.is_active]);
  await audit(req, 'department.update', 'department', r.id, before, r);
  res.json(r);
}));

// ------------------------------------------------------------- employees (personnel)
const empSchema = z.object({ employee_no: z.string().min(2), full_name: z.string().min(2), rank: z.string().optional().nullable(),
  department_id: optId, phone: z.string().optional().nullable(), is_instructor: z.boolean().default(false),
  employment_status: z.string().default('Active'), user_id: optId });
router.post('/employees', requirePerm('org.manage'), ah(async (req, res) => {
  const d = body(req, empSchema);
  const r = await one(`INSERT INTO employees(employee_no,full_name,rank,department_id,phone,is_instructor,employment_status,user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [d.employee_no, d.full_name, d.rank || null, d.department_id || null, d.phone || null, d.is_instructor, d.employment_status, d.user_id || null]);
  await audit(req, 'employee.create', 'employee', r.id, null, r);
  res.status(201).json(r);
}));
router.patch('/employees/:id', requirePerm('org.manage'), ah(async (req, res) => {
  const d = body(req, empSchema.partial());
  const before = await one('SELECT * FROM employees WHERE id=$1', [req.params.id]); if (!before) throw notFound();
  const m = { ...before, ...d };
  const r = await one(`UPDATE employees SET employee_no=$2, full_name=$3, rank=$4, department_id=$5, phone=$6, is_instructor=$7, employment_status=$8 WHERE id=$1 RETURNING *`,
    [before.id, m.employee_no, m.full_name, m.rank, m.department_id, m.phone, m.is_instructor, m.employment_status]);
  await audit(req, 'employee.update', 'employee', r.id, before, r);
  res.json(r);
}));

// ------------------------------------------------------------- committees (IAM-07)
router.get('/committees', ah(async (req, res) => {
  const c = await rows('SELECT c.*, d.name AS department_name FROM committees c LEFT JOIN departments d ON d.id=c.department_id ORDER BY c.name');
  const m = await rows(`SELECT cm.*, e.full_name, e.user_id FROM committee_members cm JOIN employees e ON e.id=cm.employee_id`);
  res.json(c.map((x) => ({ ...x, members: m.filter((y) => y.committee_id === x.id) })));
}));
router.post('/committees', requirePerm('org.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ name: z.string().min(2), department_id: optId, committee_type: z.string().default('standing'), active_from: z.string().optional(), active_to: z.string().optional() }));
  const r = await one('INSERT INTO committees(name,department_id,committee_type,active_from,active_to) VALUES ($1,$2,$3,$4,$5) RETURNING *', [d.name, d.department_id || null, d.committee_type, d.active_from || null, d.active_to || null]);
  await audit(req, 'committee.create', 'committee', r.id, null, r);
  res.status(201).json(r);
}));
router.post('/committees/:id/members', requirePerm('org.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ employee_id: id, member_role: z.string().default('Member'), active_from: z.string().optional(), active_to: z.string().optional() }));
  const r = await one('INSERT INTO committee_members(committee_id,employee_id,member_role,active_from,active_to) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.params.id, d.employee_id, d.member_role, d.active_from || null, d.active_to || null]);
  await audit(req, 'committee.member_add', 'committee', req.params.id, null, r);
  res.status(201).json(r);
}));
router.delete('/committees/:id/members/:mid', requirePerm('org.manage'), ah(async (req, res) => {
  const r = await one('DELETE FROM committee_members WHERE id=$1 AND committee_id=$2 RETURNING *', [req.params.mid, req.params.id]);
  if (!r) throw notFound();
  await audit(req, 'committee.member_remove', 'committee', req.params.id, r, null);
  res.json({ ok: true });
}));

// ------------------------------------------------------------- users (IAM-01..04)
const roleAssign = z.object({ role_key: z.string(), department_id: optId, valid_from: z.string().optional(), valid_to: z.string().optional().nullable() });
async function setRoles(db, req, userId, roles) {
  await db.query('DELETE FROM user_roles WHERE user_id=$1', [userId]);
  for (const r of roles) {
    const role = await db.one('SELECT id FROM roles WHERE key=$1', [r.role_key]);
    if (!role) throw badRequest(`Unknown role ${r.role_key}`);
    await db.query('INSERT INTO user_roles(user_id,role_id,department_id,valid_from,valid_to,created_by) VALUES ($1,$2,$3,COALESCE($4::date,current_date),$5,$6)',
      [userId, role.id, r.department_id || null, r.valid_from || null, r.valid_to || null, req.user.id]);
  }
}
router.get('/users', requirePerm('users.manage'), ah(async (req, res) => {
  const p = pageParams(req.query, 50);
  const params = []; let where = '1=1';
  if (req.query.q) { params.push(`%${req.query.q}%`); where += ` AND (u.username ILIKE $1 OR e.full_name ILIKE $1 OR u.email ILIKE $1)`; }
  const total = (await one(`SELECT count(*)::int n FROM users u LEFT JOIN employees e ON e.user_id=u.id WHERE ${where}`, params)).n;
  const data = await rows(
    `SELECT u.id, u.username, u.email, u.is_active, u.last_login_at, u.must_change_password, e.id AS employee_id, e.full_name, e.employee_no, e.department_id, d.name AS department_name, e.is_instructor, e.rank,
       COALESCE((SELECT json_agg(json_build_object('id', ur.id, 'role_key', r.key, 'role_name', r.name, 'department_id', ur.department_id, 'valid_to', ur.valid_to)) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '[]') AS roles
       FROM users u LEFT JOIN employees e ON e.user_id=u.id LEFT JOIN departments d ON d.id=e.department_id WHERE ${where}
       ORDER BY e.full_name NULLS LAST, u.username LIMIT ${p.limit} OFFSET ${p.offset}`, params);
  res.json({ data, meta: meta(p, total) });
}));
router.post('/users', requirePerm('users.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ username: z.string().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/), email: z.string().email().optional().or(z.literal('')),
    password: pw, full_name: z.string().min(2), employee_no: z.string().min(2), department_id: optId, rank: z.string().optional(),
    is_instructor: z.boolean().default(false), roles: z.array(roleAssign).default([]), must_change_password: z.boolean().default(true) }));
  const out = await tx(async (db) => {
    const hash = await bcrypt.hash(d.password, 10);
    const u = await db.one('INSERT INTO users(username,email,password_hash,must_change_password) VALUES ($1,$2,$3,$4) RETURNING id, username', [d.username, d.email || null, hash, d.must_change_password]);
    await db.query('INSERT INTO employees(user_id,employee_no,full_name,rank,department_id,is_instructor) VALUES ($1,$2,$3,$4,$5,$6)', [u.id, d.employee_no, d.full_name, d.rank || null, d.department_id || null, d.is_instructor]);
    await setRoles(db, req, u.id, d.roles);
    await audit(req, 'user.create', 'user', u.id, null, { username: d.username, roles: d.roles }, db);
    return u;
  });
  res.status(201).json(out);
}));
router.patch('/users/:id', requirePerm('users.manage'), ah(async (req, res) => {
  const d = body(req, z.object({ email: z.string().email().optional().or(z.literal('')), is_active: z.boolean().optional(), password: pw.optional(),
    full_name: z.string().optional(), department_id: optId, rank: z.string().optional(), is_instructor: z.boolean().optional(), roles: z.array(roleAssign).optional() }));
  const before = await one('SELECT id, username, email, is_active FROM users WHERE id=$1', [req.params.id]); if (!before) throw notFound();
  if (Number(req.params.id) === req.user.id && d.is_active === false) throw badRequest('You cannot disable your own account');
  await tx(async (db) => {
    if (d.email !== undefined) await db.query('UPDATE users SET email=$2, updated_at=now() WHERE id=$1', [before.id, d.email || null]);
    if (d.is_active !== undefined) await db.query('UPDATE users SET is_active=$2, token_version=token_version+1, updated_at=now() WHERE id=$1', [before.id, d.is_active]);
    if (d.password) await db.query('UPDATE users SET password_hash=$2, must_change_password=true, token_version=token_version+1 WHERE id=$1', [before.id, await bcrypt.hash(d.password, 10)]);
    if (d.full_name || d.department_id !== undefined || d.rank !== undefined || d.is_instructor !== undefined)
      await db.query(`UPDATE employees SET full_name=COALESCE($2,full_name), department_id=COALESCE($3,department_id), rank=COALESCE($4,rank), is_instructor=COALESCE($5,is_instructor) WHERE user_id=$1`,
        [before.id, d.full_name || null, d.department_id || null, d.rank || null, d.is_instructor ?? null]);
    if (d.roles) { await setRoles(db, req, before.id, d.roles); await db.query('UPDATE users SET token_version=token_version WHERE id=$1', [before.id]); }
    await audit(req, 'user.update', 'user', before.id, before, { ...d, password: d.password ? '***' : undefined }, db);
  });
  res.json({ ok: true });
}));

// ------------------------------------------------------------- roles & permissions (configurable matrix)
router.get('/permissions', requirePerm('roles.manage', 'users.manage'), ah(async (req, res) => {
  res.json(Object.entries(PERMISSIONS).map(([key, [description, category]]) => ({ key, description, category })));
}));
router.get('/roles', requirePerm('roles.manage', 'users.manage'), ah(async (req, res) => {
  res.json(await rows(`SELECT r.*, COALESCE((SELECT json_agg(p.key ORDER BY p.key) FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=r.id), '[]') AS permissions FROM roles r ORDER BY r.id`));
}));
router.put('/roles/:id/permissions', requirePerm('roles.manage'), ah(async (req, res) => {
  const { permissions } = body(req, z.object({ permissions: z.array(z.string()) }));
  const role = await one('SELECT * FROM roles WHERE id=$1', [req.params.id]); if (!role) throw notFound();
  const before = (await rows('SELECT p.key FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=$1', [role.id])).map((x) => x.key);
  await tx(async (db) => {
    await db.query('DELETE FROM role_permissions WHERE role_id=$1', [role.id]);
    await db.query('INSERT INTO role_permissions(role_id,permission_id) SELECT $1, id FROM permissions WHERE key = ANY($2::text[])', [role.id, permissions]);
    await audit(req, 'role.permissions_update', 'role', role.id, { permissions: before }, { permissions }, db);
  });
  res.json({ ok: true });
}));

// ------------------------------------------------------------- settings
router.get('/settings', requirePerm('settings.manage'), ah(async (req, res) => res.json({ settings: await getSettings(), defaults: DEFAULTS })));
router.put('/settings', requirePerm('settings.manage'), ah(async (req, res) => {
  const d = body(req, z.record(z.any()));
  const before = await getSettings();
  await tx(async (db) => {
    for (const [k, v] of Object.entries(d)) {
      if (!(k in DEFAULTS)) throw badRequest(`Unknown setting ${k}`);
      if (typeof DEFAULTS[k] !== typeof v) throw badRequest(`Setting ${k} must be a ${typeof DEFAULTS[k]}`);
      await db.query(`INSERT INTO system_settings(key,value,updated_by) VALUES ($1,$2::jsonb,$3) ON CONFLICT (key) DO UPDATE SET value=$2::jsonb, updated_by=$3, updated_at=now()`, [k, JSON.stringify(v), req.user.id]);
    }
    await audit(req, 'settings.update', 'settings', null, before, d, db);
  });
  res.json({ settings: await getSettings() });
}));

// ------------------------------------------------------------- audit trail (read-only)
router.get('/audit', requirePerm('audit.view'), ah(async (req, res) => {
  const p = pageParams(req.query, 50); const w = ['1=1']; const prm = [];
  const add = (cond, v) => { prm.push(v); w.push(cond.replace('?', `$${prm.length}`)); };
  if (req.query.actor_id) add('a.actor_id = ?', req.query.actor_id);
  if (req.query.action) add('a.action ILIKE ?', `%${req.query.action}%`);
  if (req.query.entity_type) add('a.entity_type = ?', req.query.entity_type);
  if (req.query.entity_id) add('a.entity_id = ?', req.query.entity_id);
  if (req.query.from) add('a.occurred_at >= ?', req.query.from);
  if (req.query.to) add("a.occurred_at < (?::date + 1)", req.query.to);
  const total = (await one(`SELECT count(*)::int n FROM audit_logs a WHERE ${w.join(' AND ')}`, prm)).n;
  const data = await rows(`SELECT a.*, COALESCE(e.full_name, u.username) AS actor_name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id LEFT JOIN employees e ON e.user_id=a.actor_id
    WHERE ${w.join(' AND ')} ORDER BY a.occurred_at DESC, a.id DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm);
  res.json({ data, meta: meta(p, total) });
}));
module.exports = router;
