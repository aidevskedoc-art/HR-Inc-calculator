const db = require('./db');

// The client IP comes from Express's req.ip, which honours X-Forwarded-For
// only from the trusted proxy (TRUST_PROXY, i.e. Nginx). A forged header from
// anyone else is ignored.
function clientIp(req) {
  return req?.ip || req?.socket?.remoteAddress || null;
}

// Keys that must never be written into the audit log, wherever they appear.
const REDACT = new Set(['password', 'currentPassword', 'newPassword', 'token', 'password_hash']);

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, REDACT.has(k) ? '[redacted]' : redact(v)]),
    );
  }
  return value;
}

/**
 * Records an action. A logging failure must never break the operation it
 * describes, so errors are caught and printed, never thrown.
 *
 * targetUserId: one account acting on another (login, user changes).
 * entityType / entityId: anything else (a document, a claim, a rule set).
 */
async function logAction({ actorUserId, targetUserId, entityType, entityId, action, details, req }) {
  try {
    await db.query(
      `INSERT INTO audit_logs (actor_user_id, target_user_id, entity_type, entity_id, action, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [
        actorUserId || null,
        targetUserId || null,
        entityType || null,
        entityId != null ? String(entityId) : null,
        action,
        details ? JSON.stringify(redact(details)) : null,
        clientIp(req),
      ],
    );
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Audit log write failed:', err.message);
  }
}

module.exports = { logAction };
