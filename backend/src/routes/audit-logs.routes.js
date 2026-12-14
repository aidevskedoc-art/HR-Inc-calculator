/** Read-only audit trail for ADMIN and Internal Audit. */
const express = require('express');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { route, paging } = require('../lib/http');

const router = express.Router();
router.use(requireRole('ADMIN', 'AUDITOR'));

// GET /api/audit-logs?action=&entityType=&entityId=&userId=&from=&to=&page=&size=
router.get('/', route(async (req, res) => {
  const { page, size, offset } = paging(req.query, { defaultSize: 100, maxSize: 500 });
  const where = [];
  const params = [];
  const add = (sql, value) => { params.push(value); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (req.query.action) add('l.action = ?', String(req.query.action));
  if (req.query.entityType) add('l.entity_type = ?', String(req.query.entityType));
  if (req.query.entityId) add('l.entity_id = ?', String(req.query.entityId));
  if (req.query.userId) add('(l.actor_user_id = ? OR l.target_user_id = ?)', Number(req.query.userId));
  if (req.query.from) add('l.created_at >= ?::date', String(req.query.from));
  if (req.query.to) add(`l.created_at < (?::date + 1)`, String(req.query.to));
  if (req.user.role !== 'ADMIN') {
    // Internal Audit sees what the people of its own units did (and system / Admin entries, which have no unit),
    // not the work of other units.
    params.push(req.user.unitIds || []);
    const units = `$${params.length}::int[]`;
    params.push(req.user.id);
    where.push(`(l.actor_user_id IS NULL OR l.actor_user_id = $${params.length}::int
      OR EXISTS (SELECT 1 FROM user_units uu WHERE uu.user_id = l.actor_user_id AND uu.unit_id = ANY(${units}))
      OR NOT EXISTS (SELECT 1 FROM user_units uu WHERE uu.user_id = l.actor_user_id))`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT l.id, l.action, l.entity_type, l.entity_id, l.details, l.ip_address, l.created_at,
            a.full_name AS actor_name, a.employee_id AS actor_employee_id,
            t.full_name AS target_name
       FROM audit_logs l
       LEFT JOIN users a ON a.id = l.actor_user_id
       LEFT JOIN users t ON t.id = l.target_user_id
       ${whereSql}
      ORDER BY l.created_at DESC
      LIMIT ${size} OFFSET ${offset}`,
    params,
  );
  const { rows: count } = await db.query(`SELECT count(*)::int AS n FROM audit_logs l ${whereSql}`, params);
  res.json({
    page, size, total: count[0].n,
    items: rows.map((r) => ({
      id: r.id, action: r.action, entityType: r.entity_type, entityId: r.entity_id, details: r.details,
      ipAddress: r.ip_address, createdAt: r.created_at,
      actor: r.actor_name ? `${r.actor_name} (${r.actor_employee_id})` : null, target: r.target_name,
    })),
  });
}));

// GET /api/audit-logs/actions — distinct action names for the filter
router.get('/actions', route(async (req, res) => {
  const { rows } = await db.query(`SELECT DISTINCT action FROM audit_logs ORDER BY action`);
  res.json(rows.map((r) => r.action));
}));

module.exports = router;
