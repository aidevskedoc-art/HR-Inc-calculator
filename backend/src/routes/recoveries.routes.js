/**
 * Company-policy EMI deductions (§4b) and exit recoveries (§4a / R9 / D8).
 */
const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, numericParams } = require('../lib/http');
const { unitCondition, canSeeUnit } = require('../lib/scope');
const { exitRecovery, emiPlan } = require('../modules/engine/recovery');
const { Q } = require('../modules/engine/rational');
const { ruleSetFor } = require('../services/rules.service');

const router = express.Router();
numericParams(router, 'id', 'no');
const HR = requireRole('ADMIN', 'HR');

// ------------------------------------------------------------------ EMI schedule for a company policy
const emiBody = z.object({
  count: z.number().int().min(1).max(12).default(4),
  firstMonth: z.string().regex(/^\d{4}-\d{2}$/, 'use YYYY-MM'),
  // Rupees with at most 2 decimals, as text ("12345" or "12345.50"): exact money, never a float.
  employeeShare: z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(/,/g, ''))
    .refine((v) => v === '' || /^\d{1,7}(\.\d{1,2})?$/.test(v), 'Enter the employee share in rupees, e.g. 12345 or 12345.50')
    .optional(),
});

router.post('/company-policies/:id/emi', HR, route(async (req, res) => {
  const b = parse(emiBody, req.body);
  const id = Number(req.params.id);
  const { rows } = await db.query(
    `SELECT cp.*, e.unit_id, e.employee_id FROM company_policies cp JOIN employees e ON e.id = cp.employee_ref WHERE cp.id = $1`, [id]);
  const cp = rows[0];
  if (!cp || !canSeeUnit(req.user, cp.unit_id)) throw new HttpError(404, 'Company policy not found');
  let share = b.employeeShare;
  if (!share) {
    if (!cp.premium || !cp.company_contribution) throw new HttpError(400, 'Premium and company contribution are needed to work out the employee share');
    share = Q.from(cp.premium).sub(cp.company_contribution).toFixed(2);
  }
  share = Q.from(share).toFixed(2);
  if (Q.from(share).isNegative() || Q.from(share).isZero()) throw new HttpError(400, 'Nothing for the employee to pay');
  if (cp.premium && Q.from(share).gt(cp.premium)) {
    throw new HttpError(400, `The employee share (₹${share}) is more than the policy premium (₹${cp.premium})`);
  }
  if (Q.from(share).lt(b.count)) throw new HttpError(400, `₹${share} is too small to split into ${b.count} instalments`);
  const plan = emiPlan({ employeeShare: share, count: b.count, firstMonth: `${b.firstMonth}-01` });

  await db.withTransaction(async (client) => {
    const { rows: done } = await client.query(`SELECT count(*)::int AS n FROM emi_schedules WHERE company_policy_id = $1 AND status = 'DEDUCTED'`, [id]);
    if (done[0].n) throw new HttpError(409, 'Some instalments are already deducted; the schedule can no longer be replaced');
    await client.query(`DELETE FROM emi_schedules WHERE company_policy_id = $1`, [id]);
    for (const p of plan) {
      await client.query(`INSERT INTO emi_schedules (company_policy_id, instalment_no, due_month, amount) VALUES ($1, $2, $3, $4)`, [id, p.no, p.month, p.amount]);
    }
    await client.query(
      `UPDATE company_policies SET employee_contribution = $2, emi_count = $3, emi_start = $4, emi_end = $5, updated_at = now() WHERE id = $1`,
      [id, share, plan.length, plan[0].month, plan[plan.length - 1].month]);
  });
  await logAction({ actorUserId: req.user.id, action: 'EMI_SCHEDULED', entityType: 'employee', entityId: cp.employee_id, details: { companyPolicyId: id, share, count: plan.length }, req });
  res.json({ employeeShare: share, plan });
}));

router.put('/company-policies/:id/emi/:no', HR, route(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['DUE', 'DEDUCTED', 'WAIVED']) }), req.body);
  const { rows: owner } = await db.query(
    `SELECT e.unit_id FROM company_policies cp JOIN employees e ON e.id = cp.employee_ref WHERE cp.id = $1`, [Number(req.params.id)]);
  if (!owner[0] || !canSeeUnit(req.user, owner[0].unit_id)) throw new HttpError(404, 'Instalment not found');
  const { rowCount } = await db.query(
    `UPDATE emi_schedules SET status = $3 WHERE company_policy_id = $1 AND instalment_no = $2`,
    [Number(req.params.id), Number(req.params.no), status]);
  if (!rowCount) throw new HttpError(404, 'Instalment not found');
  await logAction({ actorUserId: req.user.id, action: 'EMI_STATUS_CHANGED', entityType: 'company_policy', entityId: req.params.id, details: { no: Number(req.params.no), status }, req });
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ exits
const exitBody = z.object({
  exitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['RESIGNED', 'ABSCONDED', 'INACTIVE']).default('RESIGNED'),
  involuntary: z.boolean().default(false),
});

// POST /api/recoveries/employees/:id/exit — records the exit and works out what is to be recovered.
router.post('/employees/:id/exit', HR, route(async (req, res) => {
  const b = parse(exitBody, req.body);
  const id = Number(req.params.id);
  const { rows } = await db.query(`SELECT * FROM employees WHERE id = $1`, [id]);
  const e = rows[0];
  if (!e || !canSeeUnit(req.user, e.unit_id)) throw new HttpError(404, 'Employee not found');
  const rules = await ruleSetFor(b.exitDate);
  const within = rules.settings.exitRecoveryWithinMonths;

  const created = [];
  let replaced = 0;
  let alreadySettled = 0;
  await db.withTransaction(async (client) => {
    // One exit at a time per employee: a double click or a second HR user waits here.
    await client.query(`SELECT id FROM employees WHERE id = $1 FOR UPDATE`, [id]);
    await client.query(`UPDATE employees SET employment_status = $2, updated_at = now() WHERE id = $1`, [id, b.status]);

    // Recording the exit again (e.g. to correct the date) replaces the open recoveries worked out before.
    // One already recovered or waived stays, and the same contribution is never recovered twice.
    const { rowCount } = await client.query(
      `DELETE FROM recoveries WHERE employee_ref = $1 AND reason = 'EXIT_WITHIN_6_MONTHS' AND status = 'OPEN'`, [id]);
    replaced = rowCount;
    const { rows: settled } = await client.query(
      `SELECT claim_id, calculation->>'companyPolicyId' AS company_policy_id, calculation->>'source' AS source
         FROM recoveries WHERE employee_ref = $1 AND reason = 'EXIT_WITHIN_6_MONTHS'`, [id]);
    if (b.involuntary) return; // §4j: involuntary exits are not recovered

    // Contributions paid or approved on policies that started within the window before the exit.
    const { rows: paid } = await client.query(
      `SELECT c.id, c.claim_no, c.final_amount, min(p.start_date) AS start_date
         FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
        WHERE c.employee_ref = $1 AND c.status IN ('APPROVED', 'PAID') AND c.final_amount > 0
        GROUP BY c.id`, [id]);
    const { rows: company } = await client.query(
      `SELECT id, policy_number, start_date, company_contribution FROM company_policies
        WHERE employee_ref = $1 AND company_contribution > 0 AND start_date <= $2 AND (end_date IS NULL OR end_date >= $2)`, [id, b.exitDate]);

    const items = [
      ...paid.map((c) => ({ claimId: c.id, companyPolicyId: null, label: c.claim_no, contribution: c.final_amount, start: c.start_date })),
      ...company.map((c) => ({ claimId: null, companyPolicyId: c.id, label: `Company policy ${c.policy_number || ''}`.trim(), contribution: c.company_contribution, start: c.start_date })),
    ];
    for (const it of items) {
      if (!it.start) continue;
      const done = settled.some((s) => (it.claimId && s.claim_id === it.claimId)
        || (it.companyPolicyId && (s.company_policy_id === String(it.companyPolicyId) || (!s.company_policy_id && s.source === it.label))));
      if (done) { alreadySettled++; continue; }
      const r = exitRecovery({ contribution: it.contribution, policyStart: it.start, exitDate: b.exitDate, withinMonths: within });
      if (!r.applies) continue;
      const { rows: rec } = await client.query(
        `INSERT INTO recoveries (employee_ref, claim_id, reason, exit_date, amount, calculation, created_by)
         VALUES ($1, $2, 'EXIT_WITHIN_6_MONTHS', $3, $4, $5::jsonb, $6) RETURNING id`,
        [id, it.claimId, b.exitDate, r.amount,
          JSON.stringify({ ...r, source: it.label, contribution: it.contribution, companyPolicyId: it.companyPolicyId }), req.user.id]);
      created.push({ id: rec[0].id, source: it.label, ...r });
    }
  });
  await logAction({ actorUserId: req.user.id, action: 'EMPLOYEE_EXIT_RECORDED', entityType: 'employee', entityId: e.employee_id,
    details: { exitDate: b.exitDate, status: b.status, involuntary: b.involuntary, recoveries: created.length, replaced, alreadySettled }, req });
  res.json({ recoveries: created, replaced, alreadySettled });
}));

// GET /api/recoveries?status=OPEN
router.get('/', requireRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER'), route(async (req, res) => {
  const params = [];
  const where = [unitCondition(req.user, 'e.unit_id', params)];
  if (req.query.status) { params.push(String(req.query.status)); where.push(`r.status = $${params.length}`); }
  const { rows } = await db.query(
    `SELECT r.*, e.employee_id, e.full_name FROM recoveries r JOIN employees e ON e.id = r.employee_ref
      WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT 500`, params);
  res.json(rows.map((r) => ({ id: r.id, employeeRef: r.employee_ref, employeeId: r.employee_id, fullName: r.full_name, reason: r.reason,
    exitDate: r.exit_date, amount: r.amount, status: r.status, calculation: r.calculation, createdAt: r.created_at })));
}));

router.put('/:id', HR, route(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['OPEN', 'RECOVERED', 'WAIVED']) }), req.body);
  const { rows: owner } = await db.query(
    `SELECT e.unit_id FROM recoveries r JOIN employees e ON e.id = r.employee_ref WHERE r.id = $1`, [Number(req.params.id)]);
  if (!owner[0] || !canSeeUnit(req.user, owner[0].unit_id)) throw new HttpError(404, 'Recovery not found');
  const { rowCount } = await db.query(`UPDATE recoveries SET status = $2 WHERE id = $1`, [Number(req.params.id), status]);
  if (!rowCount) throw new HttpError(404, 'Recovery not found');
  await logAction({ actorUserId: req.user.id, action: 'RECOVERY_STATUS_CHANGED', entityType: 'recovery', entityId: req.params.id, details: { status }, req });
  res.json({ ok: true });
}));

module.exports = router;
