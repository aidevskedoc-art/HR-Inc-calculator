const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, numericParams } = require('../lib/http');
const { rowToRuleSet } = require('../services/rules.service');
const { calculateClaim } = require('../modules/engine/calculate');
const { addDays } = require('../modules/engine/dates');

const router = express.Router();
numericParams(router, 'id');
router.use(requireRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER'));

const money = z.union([z.string(), z.number()]).transform(String).refine((s) => /^\d+(\.\d{1,2})?$/.test(s), 'must be an amount');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

const slabSchema = z.object({
  coverage: z.enum(['WITHOUT_PARENTS', 'WITH_PARENTS']),
  ageBasis: z.enum(['EMPLOYEE', 'ELDEST_PARENT']),
  minAge: z.number().int().min(0).max(120),
  maxAge: z.number().int().min(0).max(120).nullable(),
  cap: money,
});

const settingsSchema = z.object({
  contributionPercent: money,
  ageAsOf: z.enum(['POLICY_START']),
  rounding: z.enum(['RUPEE_HALF_UP']),
  premiumBase: z.enum(['TOTAL_INCL_GST', 'BEFORE_GST']),
  multiYear: z.enum(['ANNUAL_SHARE']),
  newJoinerProration: z.boolean(),
  // D3 month count: HALF_MONTH (default, as the client counts) or CALENDAR_MONTH (joining month → policy end month)
  newJoinerMonthCount: z.enum(['HALF_MONTH', 'CALENDAR_MONTH']).optional(),
  companyToSelfProration: z.boolean(),
  customEligibility: z.enum(['REPLACES_CAP_NOT_BELOW_SLAB']),
  nursingFullCover: z.boolean(),
  exitRecoveryWithinMonths: z.number().int().min(0).max(24),
  payoutMonths: z.array(z.number().int().min(1).max(12)).min(1).max(12),
  parentRelations: z.array(z.string().trim().min(2).max(30)).min(1).max(20),
});

/** Slabs for each coverage must cover every age from 0 upwards with no gaps or overlaps. */
function checkSlabs(slabs) {
  for (const coverage of ['WITHOUT_PARENTS', 'WITH_PARENTS']) {
    const list = slabs.filter((s) => s.coverage === coverage).sort((a, b) => a.minAge - b.minAge);
    if (!list.length) throw new HttpError(400, `Add at least one slab for ${coverage.toLowerCase().replace('_', ' ')}`);
    if (list[0].minAge !== 0) throw new HttpError(400, `${coverage}: the first slab must start at age 0`);
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.maxAge !== null && s.maxAge < s.minAge) throw new HttpError(400, `${coverage}: a slab ends before it starts`);
      const next = list[i + 1];
      if (next && (s.maxAge === null || next.minAge !== s.maxAge + 1)) throw new HttpError(400, `${coverage}: slabs must follow on without gaps or overlaps`);
      if (!next && s.maxAge !== null) throw new HttpError(400, `${coverage}: the last slab must have no upper age`);
    }
  }
}

// GET /api/rules
router.get('/', route(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM rule_sets ORDER BY effective_from DESC, id DESC`);
  res.json(rows.map(rowToRuleSet));
}));

// GET /api/rules/:id
router.get('/:id', route(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM rule_sets WHERE id = $1`, [Number(req.params.id)]);
  if (!rows[0]) throw new HttpError(404, 'Rule set not found');
  res.json(rowToRuleSet(rows[0]));
}));

const createBody = z.object({
  code: z.string().trim().min(3).max(32).regex(/^[A-Z0-9_]+$/, 'capitals, digits and _ only'),
  name: z.string().trim().min(3).max(150),
  effectiveFrom: isoDate,
  notes: z.string().trim().max(1000).optional(),
  settings: settingsSchema,
  slabs: z.array(slabSchema).min(2).max(20),
});

// POST /api/rules (ADMIN) — a new version; the previous one ends the day before.
router.post('/', requireRole('ADMIN'), route(async (req, res) => {
  const body = parse(createBody, req.body);
  checkSlabs(body.slabs);
  const created = await db.withTransaction(async (client) => {
    const { rows: later } = await client.query(
      `SELECT id FROM rule_sets WHERE status = 'ACTIVE' AND effective_from >= $1`, [body.effectiveFrom]);
    if (later.length) throw new HttpError(409, 'A rule set already starts on or after that date. Choose a later effective date.');
    await client.query(
      `UPDATE rule_sets SET effective_to = $1 WHERE status = 'ACTIVE' AND effective_to IS NULL`,
      [addDays(body.effectiveFrom, -1)]);
    try {
      const { rows } = await client.query(
        `INSERT INTO rule_sets (code, name, effective_from, settings, slabs, status, notes, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, 'ACTIVE', $6, $7) RETURNING *`,
        [body.code, body.name, body.effectiveFrom, JSON.stringify(body.settings), JSON.stringify(body.slabs), body.notes || null, req.user.id]);
      return rows[0];
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'That rule set code is already used');
      throw err;
    }
  });
  await logAction({ actorUserId: req.user.id, action: 'RULE_SET_CREATED', entityType: 'rule_set', entityId: created.id, details: { code: body.code, effectiveFrom: body.effectiveFrom }, req });
  res.status(201).json(rowToRuleSet(created));
}));

// POST /api/rules/:id/simulate — "what if" calculator, nothing is saved.
const simulateBody = z.object({
  fullName: z.string().trim().max(150).default('Employee'),
  category: z.string().trim().max(32).optional(),
  doj: isoDate.optional(),
  employeeAge: z.number().int().min(18).max(80).optional(),
  customEligibility: money.optional(),
  startDate: isoDate,
  endDate: isoDate,
  totalPremium: money,
  parentAges: z.array(z.number().int().min(18).max(110)).max(4).default([]),
  alreadyPaid: money.optional(),
  companyPolicyEndDate: isoDate.optional(),
});

router.post('/:id/simulate', route(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM rule_sets WHERE id = $1`, [Number(req.params.id)]);
  if (!rows[0]) throw new HttpError(404, 'Rule set not found');
  const b = parse(simulateBody, req.body);
  const members = [{ name: b.fullName, relation: 'Self', age: b.employeeAge ?? null }];
  b.parentAges.forEach((age, i) => members.push({ name: `Parent ${i + 1}`, relation: i % 2 ? 'Mother' : 'Father', age }));
  const result = calculateClaim({
    ruleSet: rowToRuleSet(rows[0]),
    employee: { fullName: b.fullName, status: 'Active', category: b.category, doj: b.doj, customEligibility: b.customEligibility ?? null },
    policies: [{ policyholderName: b.fullName, startDate: b.startDate, endDate: b.endDate, totalPremium: b.totalPremium, members }],
    alreadyPaid: b.alreadyPaid ?? null,
    companyPolicyEndDate: b.companyPolicyEndDate ?? null,
  });
  res.json(result);
}));

module.exports = router;
