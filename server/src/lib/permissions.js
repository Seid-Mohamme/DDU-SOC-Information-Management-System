const { rows, one } = require('../db');
const { NON_DELEGABLE } = require('./permissionCatalog');
const { forbidden } = require('./errors');

/**
 * Effective permission model (IAM-02/03/04, DEL-03):
 *  perms: Map<permissionKey, Grant[]>   Grant = { all: boolean, unit: number|null, delegationId: number|null }
 * Own role grants come from active user_roles (date-bounded, unit-scoped);
 * delegated grants come from Active, in-window delegations and can never exceed the delegator's own grants.
 */
async function roleGrants(userId) {
  const rs = await rows(
    `SELECT r.key AS role_key, r.name AS role_name, ur.department_id, d.name AS department_name, p.key AS perm
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
       LEFT JOIN departments d ON d.id = ur.department_id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = $1 AND ur.valid_from <= current_date AND (ur.valid_to IS NULL OR ur.valid_to >= current_date)`,
    [userId]);
  const roles = []; const seen = new Set(); const perms = new Map();
  for (const r of rs) {
    const rk = `${r.role_key}:${r.department_id || '*'}`;
    if (!seen.has(rk)) { seen.add(rk); roles.push({ key: r.role_key, name: r.role_name, department_id: r.department_id, department_name: r.department_name }); }
    if (!r.perm) continue;
    if (!perms.has(r.perm)) perms.set(r.perm, []);
    const list = perms.get(r.perm);
    const g = { all: !r.department_id, unit: r.department_id || null, delegationId: null };
    if (!list.some((x) => x.all === g.all && x.unit === g.unit && x.delegationId === null)) list.push(g);
  }
  return { roles, perms };
}

async function loadAuth(userId) {
  const user = await one(
    'SELECT id, username, email, is_active, must_change_password, token_version FROM users WHERE id = $1', [userId]);
  if (!user) return null;
  const employee = await one(
    `SELECT e.id, e.employee_no, e.full_name, e.rank, e.department_id, e.is_instructor, d.name AS department_name, d.code AS department_code
       FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.user_id = $1`, [userId]);
  const { roles, perms } = await roleGrants(userId);

  const delegations = await rows(
    `SELECT dg.id, dg.delegator_id, dg.scope_json, u.username AS delegator_username, e.full_name AS delegator_name
       FROM delegations dg JOIN users u ON u.id = dg.delegator_id LEFT JOIN employees e ON e.user_id = dg.delegator_id
      WHERE dg.delegate_id = $1 AND dg.status = 'Active' AND dg.starts_at <= now() AND dg.ends_at > now()`, [userId]);
  const activeDelegations = [];
  for (const dg of delegations) {
    const { perms: dperms } = await roleGrants(dg.delegator_id); // ceiling = delegator's own role grants
    const scopeUnit = dg.scope_json.department_id || null;
    for (const key of dg.scope_json.permissions || []) {
      if (NON_DELEGABLE.includes(key)) continue;
      const dgrants = dperms.get(key);
      if (!dgrants) continue; // delegator no longer holds it -> nothing granted
      if (!perms.has(key)) perms.set(key, []);
      for (const g of dgrants) {
        if (scopeUnit) {
          if (g.all || g.unit === scopeUnit) perms.get(key).push({ all: false, unit: scopeUnit, delegationId: dg.id });
        } else perms.get(key).push({ all: g.all, unit: g.unit, delegationId: dg.id });
      }
    }
    activeDelegations.push({ id: dg.id, delegator_id: dg.delegator_id, delegator_name: dg.delegator_name || dg.delegator_username });
  }

  const unitIds = new Set();
  if (employee && employee.department_id) unitIds.add(employee.department_id);
  roles.forEach((r) => r.department_id && unitIds.add(r.department_id));
  return { user, employee, roles, perms, unitIds, activeDelegations };
}

/** Return the best matching grant (own grants win over delegated ones) or null. */
function grantFor(auth, key, unitId) {
  const list = auth.perms.get(key);
  if (!list || !list.length) return null;
  const match = list.filter((g) => unitId === undefined || unitId === null ? true : g.all || g.unit === Number(unitId));
  if (!match.length) return null;
  return match.find((g) => g.delegationId === null) || match[0];
}
const can = (auth, key, unitId) => !!grantFor(auth, key, unitId);
const canAny = (auth, keys) => keys.some((k) => can(auth, k));

/** null => school-wide; array => restricted to those unit ids (may be empty) */
function unitsFor(auth, key) {
  const list = auth.perms.get(key) || [];
  if (list.some((g) => g.all)) return null;
  return [...new Set(list.map((g) => g.unit).filter(Boolean))];
}

/** Throw 403 unless allowed; remember delegation context for audit (DEL-05). */
function assertCan(req, key, unitId) {
  const g = grantFor(req.auth, key, unitId);
  if (!g) throw forbidden();
  if (g.delegationId) req.actingDelegationId = g.delegationId;
  return g;
}

const isSchoolLevel = (auth) => can(auth, 'letter.view_all') || can(auth, 'task.view_all');

/** user ids that should receive letters/notifications addressed to a unit (head/coordinator) */
async function unitInboxUsers(dbx, unitId) {
  const r = await dbx.rows(
    `SELECT DISTINCT u.id FROM users u
       LEFT JOIN employees e ON e.user_id = u.id
       JOIN user_roles ur ON ur.user_id = u.id AND ur.valid_from <= current_date AND (ur.valid_to IS NULL OR ur.valid_to >= current_date)
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id AND p.key = 'letter.receive'
      WHERE u.is_active AND (ur.department_id = $1 OR e.department_id = $1)`, [unitId]);
  return r.map((x) => x.id);
}
/** supervisors for escalation: Associate Dean(s) + heads of the unit */
async function supervisorsOf(dbx, unitId) {
  const r = await dbx.rows(
    `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles ro ON ro.id = ur.role_id
      WHERE u.is_active AND ur.valid_from <= current_date AND (ur.valid_to IS NULL OR ur.valid_to >= current_date)
        AND (ro.key = 'ASSOC_DEAN' OR (ro.key = 'DEPT_HEAD' AND ur.department_id = $1))`, [unitId || 0]);
  return r.map((x) => x.id);
}

/** active users holding a permission (school-wide, or scoped to unitId when given) */
async function usersWithPerm(dbx, key, unitId) {
  const r = await dbx.rows(
    `SELECT DISTINCT ur.user_id AS id FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id AND p.key = $1
       JOIN users u ON u.id = ur.user_id AND u.is_active
      WHERE ur.valid_from <= current_date AND (ur.valid_to IS NULL OR ur.valid_to >= current_date)
        AND ($2::int IS NULL OR ur.department_id IS NULL OR ur.department_id = $2)`, [key, unitId || null]);
  return r.map((x) => x.id);
}

module.exports = { usersWithPerm, loadAuth, grantFor, can, canAny, unitsFor, assertCan, isSchoolLevel, unitInboxUsers, supervisorsOf };
