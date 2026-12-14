/**
 * Quarterly payout batches (§4g): approved claims are paid in Jan / Apr / Jul / Oct.
 * Any other month is an exception and needs the CFO approval reference.
 */
const express = require('express');
const { z } = require('zod');
const config = require('../config');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, numericParams } = require('../lib/http');
const { unitCondition, canSeeAllUnits } = require('../lib/scope');
const { workbook, sendXlsx } = require('../modules/reports/excel-out');
const { ruleSetFor } = require('../services/rules.service');
const { MONTH_NAMES } = require('../modules/workflow/calendar');

const router = express.Router();
numericParams(router, 'id');
router.use(requireRole('ADMIN', 'HR', 'APPROVER', 'AUDITOR'));

function batchToApi(b) {
  return { id: b.id, payoutMonth: b.payout_month, isException: b.is_exception, exceptionRef: b.exception_ref, status: b.status,
    totalAmount: b.total_amount, claimCount: b.claim_count, createdBy: b.created_by_name, createdAt: b.created_at,
    approvedBy: b.approved_by_name, approvedAt: b.approved_at, paidAt: b.paid_at };
}

const BATCH_SQL = `SELECT b.*, cu.full_name AS created_by_name, au.full_name AS approved_by_name
  FROM payout_batches b LEFT JOIN users cu ON cu.id = b.created_by LEFT JOIN users au ON au.id = b.approved_by`;

/** Loads a batch the user may see (all of its units are theirs); 404 otherwise. */
async function visibleBatch(user, id, client = db) {
  const { rows } = await client.query(`${BATCH_SQL} WHERE b.id = $1`, [id]);
  if (!rows[0] || !canSeeAllUnits(user, rows[0].unit_ids)) throw new HttpError(404, 'Payout batch not found');
  return rows[0];
}

router.get('/', route(async (req, res) => {
  const listParams = [];
  const listScope = req.user.role === 'ADMIN'
    ? 'TRUE'
    : (listParams.push(req.user.unitIds || []), `(b.unit_ids IS NULL OR b.unit_ids <@ $1::int[])`);
  const { rows } = await db.query(`${BATCH_SQL} WHERE ${listScope} ORDER BY b.payout_month DESC, b.id DESC LIMIT 100`, listParams);
  const params = [];
  const scope = unitCondition(req.user, 'c.unit_id', params);
  const { rows: ready } = await db.query(
    `SELECT count(*)::int AS n, COALESCE(sum(c.final_amount), 0) AS total FROM claims c
      WHERE c.status = 'APPROVED' AND c.payout_batch_id IS NULL AND c.final_amount > 0 AND ${scope}`, params);
  res.json({ ready: ready[0], batches: rows.map(batchToApi) });
}));

async function batchItems(batchId) {
  const { rows } = await db.query(
    `SELECT c.id, c.claim_no, c.final_amount, c.hr_amount, c.audit_amount, c.source, e.employee_id, e.full_name, e.designation, e.department, un.name AS unit
       FROM claims c JOIN employees e ON e.id = c.employee_ref LEFT JOIN units un ON un.id = c.unit_id
      WHERE c.payout_batch_id = $1 ORDER BY un.name NULLS LAST, e.employee_id`, [batchId]);
  return rows;
}

router.get('/:id', route(async (req, res) => {
  const batch = await visibleBatch(req.user, Number(req.params.id));
  const items = await batchItems(batch.id);
  res.json({ ...batchToApi(batch), items: items.map((i) => ({ claimId: i.id, claimNo: i.claim_no, amount: i.final_amount,
    employeeId: i.employee_id, fullName: i.full_name, designation: i.designation, department: i.department, unit: i.unit, source: i.source })) });
}));

const createBody = z.object({
  payoutMonth: z.string().regex(/^\d{4}-\d{2}$/, 'use YYYY-MM'),
  exceptionRef: z.string().trim().min(3).max(150).optional(),
});

// POST /api/payouts — collects every approved, unpaid claim the user can see.
router.post('/', requireRole('ADMIN', 'HR'), route(async (req, res) => {
  const b = parse(createBody, req.body);
  const payoutMonth = `${b.payoutMonth}-01`;
  const month = Number(b.payoutMonth.slice(5, 7));
  const rules = await ruleSetFor(payoutMonth);
  const isException = !rules.settings.payoutMonths.includes(month);
  if (isException && !b.exceptionRef) {
    const names = rules.settings.payoutMonths.map((m) => MONTH_NAMES[m - 1]).join(' / ');
    throw new HttpError(400, `Payouts outside ${names} need the CFO approval reference (§4g)`);
  }

  const batch = await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO payout_batches (payout_month, is_exception, exception_ref, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
      [payoutMonth, isException, b.exceptionRef ?? null, req.user.id]);
    const id = rows[0].id;
    const params = [id];
    const scope = unitCondition(req.user, 'unit_id', params);
    await client.query(
      `UPDATE claims SET payout_batch_id = $1, updated_at = now()
        WHERE status = 'APPROVED' AND payout_batch_id IS NULL AND final_amount > 0 AND ${scope}`, params);
    const { rows: tot } = await client.query(
      `SELECT count(*)::int AS n, COALESCE(sum(final_amount), 0) AS total FROM claims WHERE payout_batch_id = $1`, [id]);
    if (!tot[0].n) throw new HttpError(409, 'There are no approved claims waiting for payout');
    await client.query(
      `UPDATE payout_batches SET claim_count = $2, total_amount = $3,
              unit_ids = (SELECT array_agg(DISTINCT unit_id) FROM claims WHERE payout_batch_id = $1 AND unit_id IS NOT NULL)
        WHERE id = $1`, [id, tot[0].n, tot[0].total]);
    return { id, ...tot[0] };
  });
  await logAction({ actorUserId: req.user.id, action: 'PAYOUT_CREATED', entityType: 'payout', entityId: batch.id,
    details: { payoutMonth, isException, exceptionRef: b.exceptionRef, claims: batch.n, total: batch.total }, req });
  res.status(201).json({ id: batch.id });
}));

// POST /api/payouts/:id/approve — HR Head / Approver (not the person who created it).
router.post('/:id/approve', requireRole('ADMIN', 'APPROVER'), route(async (req, res) => {
  if (config.workflow.hrOnly) throw new HttpError(409, 'Batch approval is switched off: HR marks the batch paid once payroll has paid it.');
  const b = await visibleBatch(req.user, Number(req.params.id));
  if (b.status !== 'DRAFT') throw new HttpError(409, 'Only a draft batch can be approved');
  if (b.created_by === req.user.id) throw new HttpError(403, 'The person who created a batch cannot approve it');
  await db.query(`UPDATE payout_batches SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1`, [b.id, req.user.id]);
  await logAction({ actorUserId: req.user.id, action: 'PAYOUT_APPROVED', entityType: 'payout', entityId: b.id, req });
  res.json({ ok: true });
}));

// POST /api/payouts/:id/paid — payroll has paid it.
router.post('/:id/paid', requireRole('ADMIN', 'HR'), route(async (req, res) => {
  const id = Number(req.params.id);
  await visibleBatch(req.user, id);
  await db.withTransaction(async (client) => {
    const { rows } = await client.query(`SELECT status FROM payout_batches WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Payout batch not found');
    // HR_ONLY: no approval step, so a draft batch is marked paid directly.
    const payable = config.workflow.hrOnly ? ['DRAFT', 'APPROVED'] : ['APPROVED'];
    if (!payable.includes(rows[0].status)) {
      throw new HttpError(409, rows[0].status === 'PAID' ? 'This batch is already paid' : 'Approve the batch before marking it paid');
    }
    await client.query(`UPDATE payout_batches SET status = 'PAID', paid_at = now() WHERE id = $1`, [id]);
    await client.query(`UPDATE claims SET status = 'PAID', updated_at = now() WHERE payout_batch_id = $1`, [id]);
  });
  await logAction({ actorUserId: req.user.id, action: 'PAYOUT_PAID', entityType: 'payout', entityId: id, req });
  res.json({ ok: true });
}));

// DELETE /api/payouts/:id — only a draft; its claims go back to "approved".
router.delete('/:id', requireRole('ADMIN', 'HR'), route(async (req, res) => {
  const id = Number(req.params.id);
  await visibleBatch(req.user, id);
  await db.withTransaction(async (client) => {
    const { rows } = await client.query(`SELECT status FROM payout_batches WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Payout batch not found');
    if (rows[0].status !== 'DRAFT') throw new HttpError(409, 'Only a draft batch can be cancelled');
    await client.query(`UPDATE claims SET payout_batch_id = NULL WHERE payout_batch_id = $1`, [id]);
    await client.query(`DELETE FROM payout_batches WHERE id = $1`, [id]);
  });
  await logAction({ actorUserId: req.user.id, action: 'PAYOUT_CANCELLED', entityType: 'payout', entityId: id, req });
  res.json({ ok: true });
}));

// GET /api/payouts/:id/export.xlsx — payroll sheet
router.get('/:id/export.xlsx', route(async (req, res) => {
  const b = await visibleBatch(req.user, Number(req.params.id));
  const items = await batchItems(b.id);
  const buffer = await workbook([{
    name: 'Payroll',
    title: `Insurance reimbursement payout — ${b.payout_month.slice(0, 7)}${b.is_exception ? ` (exception: ${b.exception_ref})` : ''}`,
    columns: [
      { header: 'S.No', key: 'sno', width: 6 },
      { header: 'Unit', key: 'unit', width: 14 },
      { header: 'Employee ID', key: 'employee_id', width: 12 },
      { header: 'Employee Name', key: 'full_name', width: 28 },
      { header: 'Designation', key: 'designation', width: 22 },
      { header: 'Department', key: 'department', width: 20 },
      { header: 'Claim No', key: 'claim_no', width: 16 },
      { header: 'Amount (₹)', key: 'final_amount', width: 14, type: 'money' },
    ],
    rows: items.map((i, n) => ({ ...i, sno: n + 1 })),
    totals: ['final_amount'],
  }]);
  await logAction({ actorUserId: req.user.id, action: 'PAYOUT_EXPORTED', entityType: 'payout', entityId: b.id, req });
  sendXlsx(res, `payout-${b.payout_month.slice(0, 7)}-batch-${b.id}.xlsx`, buffer);
}));

module.exports = router;
