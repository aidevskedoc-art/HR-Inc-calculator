/** User management: ADMIN only (enforced here, not just in the UI). */
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const db = require('../db');
const { requireRole, ROLES } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { userRowToApi } = require('../mappers/user');
const { BCRYPT_COST } = require('../lib/password-policy');
const { HttpError, parse, route, numericParams } = require('../lib/http');

const router = express.Router();
numericParams(router, 'id');
router.use(requireRole('ADMIN'));

const LIST_COLUMNS = `
  u.id, u.employee_id, u.username, u.full_name, u.role, u.email, u.is_active, u.must_change_password,
  u.last_login_at, u.locked_until, u.failed_login_attempts, u.created_at,
  COALESCE((SELECT json_agg(json_build_object('id', un.id, 'code', un.code, 'name', un.name) ORDER BY un.name)
              FROM user_units uu JOIN units un ON un.id = uu.unit_id WHERE uu.user_id = u.id), '[]') AS units
`;

function toApi(row) {
  return {
    ...userRowToApi(row),
    isLocked: !!row.locked_until && new Date(row.locked_until) > new Date(),
    createdAt: row.created_at,
  };
}

/** A one-time password shown once to the admin; the user must change it on first sign-in. */
function temporaryPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '#@%&*!?'];
  const all = sets.join('');
  const chars = sets.map((s) => s[crypto.randomInt(s.length)]);
  while (chars.length < 14) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function loadUser(id) {
  const { rows } = await db.query(`SELECT ${LIST_COLUMNS} FROM users u WHERE u.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'User not found');
  return rows[0];
}

async function setUnits(client, userId, unitIds, grantedBy) {
  await client.query(`DELETE FROM user_units WHERE user_id = $1`, [userId]);
  if (unitIds.length) {
    await client.query(
      `INSERT INTO user_units (user_id, unit_id, granted_by)
       SELECT $1, u.id, $3 FROM units u WHERE u.id = ANY($2::int[]) AND u.active`,
      [userId, unitIds, grantedBy],
    );
  }
}

// GET /api/users
router.get('/', route(async (req, res) => {
  const { rows } = await db.query(`SELECT ${LIST_COLUMNS} FROM users u ORDER BY u.is_active DESC, u.full_name`);
  res.json(rows.map(toApi));
}));

const createBody = z.object({
  employeeId: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9/-]+$/, 'letters, digits, / and - only'),
  username: z.string().trim().min(3).max(50).regex(/^[A-Za-z0-9._-]+$/, 'letters, digits, . _ - only'),
  fullName: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  role: z.enum(ROLES),
  unitIds: z.array(z.number().int().positive()).max(50).default([]),
});

// POST /api/users — returns the temporary password once.
router.post('/', route(async (req, res) => {
  const body = parse(createBody, req.body);
  const tempPassword = temporaryPassword();
  const hash = await bcrypt.hash(tempPassword, BCRYPT_COST);
  try {
    const id = await db.withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users (employee_id, username, password_hash, full_name, role, email, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING id`,
        [body.employeeId.toUpperCase(), body.username, hash, body.fullName, body.role, body.email || null],
      );
      await setUnits(client, rows[0].id, body.unitIds, req.user.id);
      return rows[0].id;
    });
    await logAction({ actorUserId: req.user.id, targetUserId: id, action: 'USER_CREATED', details: { role: body.role, unitIds: body.unitIds }, req });
    res.status(201).json({ user: toApi(await loadUser(id)), temporaryPassword: tempPassword });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'That username or employee ID is already in use');
    throw err;
  }
}));

const updateBody = z.object({
  fullName: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  role: z.enum(ROLES).optional(),
  unitIds: z.array(z.number().int().positive()).max(50).optional(),
  isActive: z.boolean().optional(),
});

// PUT /api/users/:id — role/active changes sign the user out everywhere.
router.put('/:id', route(async (req, res) => {
  const id = Number(req.params.id);
  const body = parse(updateBody, req.body);
  const before = await loadUser(id);
  if (id === req.user.id && (body.role && body.role !== 'ADMIN' || body.isActive === false)) {
    throw new HttpError(400, 'You cannot remove your own admin access or deactivate yourself');
  }
  const revoke = (body.role && body.role !== before.role) || (body.isActive !== undefined && body.isActive !== before.is_active);
  await db.withTransaction(async (client) => {
    await client.query(
      `UPDATE users SET
         full_name = COALESCE($2, full_name),
         email = CASE WHEN $3::text IS NULL THEN email WHEN $3 = '' THEN NULL ELSE $3 END,
         role = COALESCE($4, role),
         is_active = COALESCE($5, is_active),
         token_version = token_version + CASE WHEN $6 THEN 1 ELSE 0 END,
         updated_at = now()
       WHERE id = $1`,
      [id, body.fullName ?? null, body.email ?? null, body.role ?? null, body.isActive ?? null, revoke],
    );
    if (body.unitIds) await setUnits(client, id, body.unitIds, req.user.id);
  });
  await logAction({
    actorUserId: req.user.id, targetUserId: id, action: 'USER_UPDATED', req,
    details: { changes: body, before: { role: before.role, isActive: before.is_active } },
  });
  res.json(toApi(await loadUser(id)));
}));

// POST /api/users/:id/reset-password — new temporary password, shown once.
router.post('/:id/reset-password', route(async (req, res) => {
  const id = Number(req.params.id);
  await loadUser(id);
  const tempPassword = temporaryPassword();
  await db.query(
    `UPDATE users SET password_hash = $2, must_change_password = true, failed_login_attempts = 0, locked_until = NULL,
            token_version = token_version + 1, updated_at = now() WHERE id = $1`,
    [id, await bcrypt.hash(tempPassword, BCRYPT_COST)],
  );
  await logAction({ actorUserId: req.user.id, targetUserId: id, action: 'PASSWORD_RESET', req });
  res.json({ temporaryPassword: tempPassword });
}));

// POST /api/users/:id/unlock
router.post('/:id/unlock', route(async (req, res) => {
  const id = Number(req.params.id);
  await db.query(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1`, [id]);
  await logAction({ actorUserId: req.user.id, targetUserId: id, action: 'ACCOUNT_UNLOCKED', req });
  res.json(toApi(await loadUser(id)));
}));

module.exports = router;
