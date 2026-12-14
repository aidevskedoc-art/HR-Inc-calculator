/**
 * Unit-level data scoping. ADMIN sees every unit; everyone else sees records in
 * their granted units plus records not yet assigned to a unit.
 * Returns a SQL condition and pushes its parameter into `params`.
 */
function unitCondition(user, column, params) {
  if (user.role === 'ADMIN') return 'TRUE';
  params.push(user.unitIds || []);
  return `(${column} IS NULL OR ${column} = ANY($${params.length}::int[]))`;
}

function canSeeUnit(user, unitId) {
  return user.role === 'ADMIN' || unitId === null || unitId === undefined || (user.unitIds || []).includes(unitId);
}

/** True when the user may see every one of the given units (e.g. all units in a payout batch). */
function canSeeAllUnits(user, unitIds) {
  return (unitIds || []).every((id) => canSeeUnit(user, id));
}

/**
 * Which uploaded documents a user may see. A document linked to an employee follows the employee's unit.
 * One not linked yet (and a duplicate copy) has no unit: the person who uploaded it sees it, and so do users who
 * share a unit with them. An upload by someone with no unit of their own (such as Admin) stays shared.
 * Expects the aliases d (documents) and e (employees, LEFT JOINed on d.employee_ref).
 */
function documentCondition(user, params) {
  if (user.role === 'ADMIN') return 'TRUE';
  params.push(user.unitIds || []);
  const units = `$${params.length}::int[]`;
  params.push(user.id);
  const me = `$${params.length}::int`;
  return `(CASE WHEN d.employee_ref IS NOT NULL THEN (e.unit_id IS NULL OR e.unit_id = ANY(${units}))
     ELSE (d.uploaded_by IS NULL OR d.uploaded_by = ${me}
           OR EXISTS (SELECT 1 FROM user_units uu WHERE uu.user_id = d.uploaded_by AND uu.unit_id = ANY(${units}))
           OR NOT EXISTS (SELECT 1 FROM user_units uu WHERE uu.user_id = d.uploaded_by)) END)`;
}

/** The units whose employees a user's uploads may link to: null = every unit (Admin). */
async function linkUnitsFor(db, userId) {
  if (!userId) return null;
  const { rows } = await db.query(
    `SELECT u.role, COALESCE((SELECT array_agg(uu.unit_id) FROM user_units uu WHERE uu.user_id = u.id), '{}') AS unit_ids
       FROM users u WHERE u.id = $1`, [userId]);
  const u = rows[0];
  if (!u || u.role === 'ADMIN') return null;
  return u.unit_ids;
}

module.exports = { unitCondition, canSeeUnit, canSeeAllUnits, documentCondition, linkUnitsFor };
