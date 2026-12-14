/**
 * Password rules for every account. Returns a list of problems; empty = OK.
 * Kept in one place so the API, the create-admin script and (mirrored) the
 * Angular form all apply the same rules.
 */
const MIN_LENGTH = 10;
const BCRYPT_COST = 12;

function passwordProblems(password, { username, employeeId } = {}) {
  const p = String(password || '');
  const problems = [];
  if (p.length < MIN_LENGTH) problems.push(`at least ${MIN_LENGTH} characters`);
  if (p.length > 128) problems.push('at most 128 characters');
  if (!/[a-z]/.test(p)) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(p)) problems.push('an uppercase letter');
  if (!/[0-9]/.test(p)) problems.push('a number');
  if (!/[^A-Za-z0-9]/.test(p)) problems.push('a symbol');
  const lower = p.toLowerCase();
  if (username && lower.includes(String(username).toLowerCase())) problems.push('not contain your username');
  if (employeeId && lower.includes(String(employeeId).toLowerCase())) problems.push('not contain your employee ID');
  return problems;
}

module.exports = { MIN_LENGTH, BCRYPT_COST, passwordProblems };
