const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { unitScope, requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, numericParams } = require('../lib/http');

const router = express.Router();
numericParams(router, 'id');

// GET /api/units — the units this user may work with (ADMIN: all, including inactive with ?all=1).
router.get('/', route(async (req, res) => {
  const scope = unitScope(req.user);
  if (scope.all) {
    const showAll = req.query.all === '1';
    const { rows } = await db.query(`SELECT id, code, name, active FROM units ${showAll ? '' : 'WHERE active'} ORDER BY name`);
    return res.json(rows);
  }
  const { rows } = await db.query(
    `SELECT id, code, name, active FROM units WHERE active AND id = ANY($1::int[]) ORDER BY name`,
    [scope.unitIds],
  );
  res.json(rows);
}));

const unitBody = z.object({
  code: z.string().trim().min(2).max(16).regex(/^[A-Za-z0-9-]+$/),
  name: z.string().trim().min(2).max(64),
  active: z.boolean().default(true),
});

// POST /api/units (ADMIN)
router.post('/', requireRole('ADMIN'), route(async (req, res) => {
  const body = parse(unitBody, req.body);
  try {
    const { rows } = await db.query(
      `INSERT INTO units (code, name, active) VALUES ($1, $2, $3) RETURNING id, code, name, active`,
      [body.code.toUpperCase(), body.name, body.active],
    );
    await logAction({ actorUserId: req.user.id, action: 'UNIT_CREATED', entityType: 'unit', entityId: rows[0].id, details: body, req });
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'A unit with that code or name already exists');
    throw err;
  }
}));

// PUT /api/units/:id (ADMIN)
router.put('/:id', requireRole('ADMIN'), route(async (req, res) => {
  const body = parse(unitBody.partial(), req.body);
  const { rows } = await db.query(
    `UPDATE units SET code = COALESCE($2, code), name = COALESCE($3, name), active = COALESCE($4, active), updated_at = now()
      WHERE id = $1 RETURNING id, code, name, active`,
    [Number(req.params.id), body.code?.toUpperCase() ?? null, body.name ?? null, body.active ?? null],
  );
  if (!rows[0]) throw new HttpError(404, 'Unit not found');
  await logAction({ actorUserId: req.user.id, action: 'UNIT_UPDATED', entityType: 'unit', entityId: rows[0].id, details: body, req });
  res.json(rows[0]);
}));

module.exports = router;
