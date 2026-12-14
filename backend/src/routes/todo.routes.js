/**
 * GET /api/todo — what is waiting for the signed-in user, by role and unit.
 * Drives the sidebar badges, the notification bell and (later) the "next step" card.
 * Counts only; no personal data.
 */
const express = require('express');
const config = require('../config');
const db = require('../db');
const { route } = require('../lib/http');
const { unitCondition, documentCondition } = require('../lib/scope');

const router = express.Router();

async function count(sql, params) {
  const { rows } = await db.query(sql, params);
  return rows[0];
}

router.get('/', route(async (req, res) => {
  const u = req.user;
  const is = (...roles) => roles.includes(u.role);
  const out = {};

  if (is('ADMIN', 'HR')) {
    const p = [];
    const scope = unitCondition(u, 'c.unit_id', p);
    // HR-only: a claim sent to Audit before the switch is HR's to confirm, as the dashboard and Confirm treat it.
    const ready = config.workflow.hrOnly ? `('CALCULATED', 'IN_AUDIT')` : `('CALCULATED')`;
    const claims = await count(
      `SELECT count(*) FILTER (WHERE c.status = 'UPLOADED')::int AS missing_docs,
              count(*) FILTER (WHERE c.status = 'VERIFY')::int AS to_check,
              count(*) FILTER (WHERE c.status = 'VERIFY' AND c.audit_remarks IS NOT NULL)::int AS returned,
              count(*) FILTER (WHERE c.status IN ${ready})::int AS ready,
              count(*) FILTER (WHERE c.status = 'APPROVED' AND c.payout_batch_id IS NULL AND c.final_amount > 0)::int AS approved_unbatched
         FROM claims c WHERE ${scope}`, p);
    const dp = [];
    const dscope = documentCondition(u, dp);
    const docs = await count(
      `SELECT count(*) FILTER (WHERE d.employee_ref IS NULL AND d.status IN ('READ', 'NEEDS_MANUAL', 'FAILED'))::int AS unlinked,
              count(*) FILTER (WHERE d.status = 'UPLOADED')::int AS reading
         FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref WHERE ${dscope}`, dp);
    const bp = [];
    const bscope = u.role === 'ADMIN' ? 'TRUE' : (bp.push(u.unitIds || []), '(b.unit_ids IS NULL OR b.unit_ids <@ $1::int[])');
    // HR-only workflow: no batch approval, so a draft batch is already HR's to mark paid.
    const payable = config.workflow.hrOnly ? `('DRAFT', 'APPROVED')` : `('APPROVED')`;
    const batches = await count(
      `SELECT count(*) FILTER (WHERE b.status IN ${payable})::int AS to_mark_paid FROM payout_batches b WHERE ${bscope}`, bp);
    Object.assign(out, {
      missingDocs: claims.missing_docs,
      toCheck: claims.to_check,
      returned: claims.returned,
      ready: claims.ready,
      approvedForPayout: claims.approved_unbatched,
      unlinkedFiles: docs.unlinked,
      reading: docs.reading,
      batchesToMarkPaid: batches.to_mark_paid,
    });
  }

  if (is('ADMIN', 'AUDITOR') && !config.workflow.hrOnly) {
    const p = [u.id];
    const scope = unitCondition(u, 'c.unit_id', p);
    // Maker-checker: claims this user sent to Audit are not theirs to audit.
    const r = await count(
      `SELECT count(*)::int AS n FROM claims c WHERE c.status = 'IN_AUDIT' AND c.submitted_by IS DISTINCT FROM $1 AND ${scope}`, p);
    out.withAudit = r.n;
  }

  if (is('ADMIN', 'APPROVER') && !config.workflow.hrOnly) {
    const p = [u.id];
    const bscope = u.role === 'ADMIN' ? 'TRUE' : (p.push(u.unitIds || []), '(b.unit_ids IS NULL OR b.unit_ids <@ $2::int[])');
    const r = await count(
      `SELECT count(*)::int AS n FROM payout_batches b WHERE b.status = 'DRAFT' AND b.created_by <> $1 AND ${bscope}`, p);
    out.batchesToApprove = r.n;
  }

  res.json(out);
}));

module.exports = router;
