const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

const ROLES = Object.freeze(['ADMIN', 'HR', 'AUDITOR', 'APPROVER', 'VIEWER']);

function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, tv: user.token_version },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn, algorithm: 'HS256' },
  );
}

function verifyToken(token) {
  return jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] });
}

/**
 * Checks the token AND the current state of the account on every request.
 * A user who is deactivated, has their role changed or logs out elsewhere
 * loses access immediately, not when the token expires.
 * Sets req.user = { id, role, employeeId, fullName, unitIds, mustChangePassword }.
 */
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });

  let claims;
  try {
    claims = verifyToken(token);
  } catch (err) {
    return res.status(401).json({ error: err.name === 'TokenExpiredError' ? 'Session expired' : 'Invalid token' });
  }

  try {
    const { rows } = await db.query(
      `SELECT u.id, u.role, u.employee_id, u.full_name, u.is_active, u.token_version, u.must_change_password,
              COALESCE((SELECT array_agg(uu.unit_id) FROM user_units uu WHERE uu.user_id = u.id), '{}') AS unit_ids
         FROM users u WHERE u.id = $1`,
      [claims.sub],
    );
    const user = rows[0];
    if (!user || !user.is_active || user.token_version !== claims.tv) {
      return res.status(401).json({ error: 'Session is no longer valid. Please sign in again.' });
    }
    req.user = {
      id: user.id,
      role: user.role,
      employeeId: user.employee_id,
      fullName: user.full_name,
      unitIds: user.unit_ids,
      mustChangePassword: user.must_change_password,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Until the password is changed, an account may only reach the endpoints it
 * needs to change it. Enforced on the server, not just hidden in the UI.
 */
function requirePasswordChanged(allowedPaths) {
  const allowed = new Set(allowedPaths);
  return (req, res, next) => {
    if (!req.user?.mustChangePassword) return next();
    const urlPath = (req.originalUrl || '').split('?')[0].replace(/\/+$/, '');
    if (allowed.has(urlPath)) return next();
    return res.status(403).json({ error: 'Please change your password first', code: 'MUST_CHANGE_PASSWORD' });
  };
}

/** Only the listed roles may continue. Use on every route that changes or reveals data. */
function requireRole(...roles) {
  const allowed = new Set(roles);
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!allowed.has(req.user.role)) return res.status(403).json({ error: 'You do not have access to this action' });
    return next();
  };
}

/**
 * Units the user may see. ADMIN sees every unit; everyone else only the units
 * granted to them. Use in every query that returns employee or claim data.
 */
function unitScope(user) {
  return user.role === 'ADMIN' ? { all: true, unitIds: [] } : { all: false, unitIds: user.unitIds };
}

/** requireAuth for everything under a mount point except the listed public paths. Secure by default. */
function requireAuthExcept(publicPaths) {
  const open = new Set(publicPaths);
  return (req, res, next) => {
    const urlPath = (req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '');
    return open.has(urlPath) ? next() : requireAuth(req, res, next);
  };
}

module.exports = {
  ROLES,
  signToken,
  verifyToken,
  requireAuth,
  requireAuthExcept,
  requirePasswordChanged,
  requireRole,
  unitScope,
};
