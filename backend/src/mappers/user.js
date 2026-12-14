/** Database row → API shape. Never includes the password hash or lockout internals. */
function userRowToApi(row) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    email: row.email ?? null,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    lastLoginAt: row.last_login_at ?? null,
    units: row.units ?? [],
  };
}

module.exports = { userRowToApi };
