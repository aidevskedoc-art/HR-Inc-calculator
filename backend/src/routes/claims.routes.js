const express = require('express');
const { z } = require('zod');
const config = require('../config');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, paging, sha256, excelUpload, assertExcelBytes, numericParams } = require('../lib/http');
const { unitCondition, canSeeUnit } = require('../lib/scope');
const { readWorkbook } = require('../modules/imports/excel-read');
const { parseDarwinboxClaims } = require('../modules/imports/darwinbox-claims');
const {
  calculateAndStore, loadClaimPolicies, nextClaimNo, detachPolicyFromOpenClaims, previewCalculation, CLEAR_AMOUNT_CHANGE, LOCKED_STATUSES,
} = require('../services/claims.service');
const { normaliseRelation } = require('../modules/documents/relations');
const { Q, formatInr } = require('../modules/engine/rational');
const { insightLines, fillMonths, partYearReduction } = require('../modules/insights/insights');
const { searchCondition } = require('../lib/search');
const { amountChangeBlocked, checkNewAmount } = require('../modules/workflow/amount-change');

const router = express.Router();
numericParams(router, 'id', 'policyId', 'batchId');
const CAN_READ = requireRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER', 'VIEWER');
const HR = requireRole('ADMIN', 'HR');
const AUDIT = requireRole('ADMIN', 'AUDITOR');

const money = z.union([z.string(), z.number()]).transform((v) => String(v).replace(/,/g, '')).refine((s) => /^\d+(\.\d{1,2})?$/.test(s), 'must be an amount');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

// ------------------------------------------------------------------ list + summary
function claimListSql(user, query, params) {
  const where = [unitCondition(user, 'c.unit_id', params)];
  if (query.status) { params.push(String(query.status).split(',')); where.push(`c.status = ANY($${params.length}::text[])`); }
  if (query.source) { params.push(String(query.source)); where.push(`c.source = $${params.length}`); }
  if (query.unitId) { params.push(Number(query.unitId)); where.push(`c.unit_id = $${params.length}`); }
  // Name or claim number as typed; employee ID with case, spaces and dashes ignored; exact ID first.
  const search = searchCondition(query.q, { idCol: 'e.employee_id', textCols: ['e.full_name', 'c.claim_no'] }, params);
  if (search) where.push(search.where);
  return { whereSql: where.join(' AND '), exactFirst: search?.exactFirst ?? null };
}

// GET /api/claims?status=&source=&unitId=&q=&page=&size=
router.get('/', CAN_READ, route(async (req, res) => {
  const { page, size, offset } = paging(req.query, { defaultSize: 200, maxSize: 500 });
  const params = [];
  const { whereSql, exactFirst } = claimListSql(req.user, req.query, params);
  const { rows } = await db.query(
    `SELECT c.*, e.employee_id AS emp_code, e.full_name AS emp_name, e.designation, un.name AS unit_name,
            pol.insurers, pol.premium, pol.has_parents, pol.policy_count, pol.unverified,
            doc.min_conf, doc.ocr, doc.needs_manual,
            calc.eligible, calc.reason, calc.outcome
       FROM claims c
       JOIN employees e ON e.id = c.employee_ref
       LEFT JOIN units un ON un.id = c.unit_id
       LEFT JOIN LATERAL (
         SELECT string_agg(DISTINCT p.insurer, ', ') AS insurers, sum(p.total_premium) AS premium, count(*)::int AS policy_count,
                count(*) FILTER (WHERE p.verified_at IS NULL)::int AS unverified,
                bool_or(EXISTS (SELECT 1 FROM insured_members m WHERE m.policy_id = p.id AND m.relation IN ('FATHER','MOTHER','PARENT','PARENTS','FATHER-IN-LAW','MOTHER-IN-LAW'))) AS has_parents
           FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id WHERE cp.claim_id = c.id) pol ON true
       LEFT JOIN LATERAL (
         SELECT min(d.confidence) AS min_conf, bool_or(d.text_source = 'OCR') AS ocr, bool_or(d.status = 'NEEDS_MANUAL') AS needs_manual
           FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id JOIN documents d ON d.id = p.document_id WHERE cp.claim_id = c.id) doc ON true
       LEFT JOIN LATERAL (
         SELECT k.eligible, k.result->>'reason' AS reason, k.result->>'outcome' AS outcome
           FROM calculations k WHERE k.claim_id = c.id ORDER BY k.calculated_at DESC LIMIT 1) calc ON true
      WHERE ${whereSql}
      ORDER BY ${exactFirst ? `${exactFirst}, ` : ''}c.updated_at DESC LIMIT ${size} OFFSET ${offset}`, params);
  res.json(rows.map((r) => ({
    id: r.id, claimNo: r.claim_no, status: r.status, source: r.source, policyYear: r.policy_year,
    employee: { id: r.employee_ref, employeeId: r.emp_code, fullName: r.emp_name, designation: r.designation },
    unit: r.unit_name, insurers: r.insurers, premium: r.premium, hasParents: !!r.has_parents,
    policyCount: r.policy_count || 0, unverifiedPolicies: r.unverified || 0,
    minConfidence: r.min_conf, usedOcr: !!r.ocr, needsManual: !!r.needs_manual,
    hrAmount: r.hr_amount, auditAmount: r.audit_amount, finalAmount: r.final_amount,
    amountChanged: !!r.amount_changed_at, // HR changed the rules' amount by hand
    eligible: r.eligible, reason: r.reason, rejectionReason: r.rejection_reason,
    // ELIGIBLE | NOT_ELIGIBLE | INCOMPLETE (details missing); null for claims calculated before this was added
    outcome: r.outcome || (r.eligible === null || r.eligible === undefined ? null : r.eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE'),
    claimDate: r.claim_date, updatedAt: r.updated_at,
  })));
}));

// A claim's money on the dashboard: the confirmed amount, else the rules' (or HR's changed) amount — only while it
// holds one. A claim sent back to Verify keeps an old hr_amount until it is calculated again; it is not counted.
const HAS_AMOUNT = `c.status IN ('CALCULATED', 'IN_AUDIT', 'APPROVED', 'PAID')`;
const AMOUNT_SQL = 'COALESCE(c.final_amount, c.hr_amount)';

// GET /api/claims/summary — KPI tiles
router.get('/summary', CAN_READ, route(async (req, res) => {
  const params = [];
  const scope = unitCondition(req.user, 'c.unit_id', params);
  const { rows } = await db.query(
    `SELECT
       count(*) FILTER (WHERE c.status NOT IN ('REJECTED'))::int AS claims,
       count(*) FILTER (WHERE c.status = 'IN_AUDIT')::int AS pending_audit,
       COALESCE(sum(${AMOUNT_SQL}) FILTER (WHERE ${HAS_AMOUNT}), 0) AS eligible,
       COALESCE(sum(c.hr_amount - c.audit_amount) FILTER (WHERE c.audit_amount IS NOT NULL AND c.hr_amount > c.audit_amount), 0) AS excess,
       min(c.submitted_at) FILTER (WHERE c.status = 'IN_AUDIT') AS oldest_audit
     FROM claims c WHERE ${scope}`, params);
  const { rows: statuses } = await db.query(
    `SELECT c.status, count(*)::int AS n FROM claims c WHERE ${scope} GROUP BY c.status`, params);
  // Part-year cover (new joiners): the HR sheet's "Company share" is the full year, the amount paid is its
  // "Prorata Share". The dashboard shows both, so its total ties to the sheet.
  const { rows: prorated } = await db.query(
    `SELECT k.result->>'annualShare' AS annual_share, ${AMOUNT_SQL} AS amount
       FROM claims c
       JOIN LATERAL (SELECT eligible, result FROM calculations WHERE claim_id = c.id ORDER BY calculated_at DESC LIMIT 1) k ON true
      WHERE ${scope} AND ${HAS_AMOUNT} AND c.amount_changed_at IS NULL AND k.eligible
        AND ${AMOUNT_SQL} IS NOT NULL
        AND k.result->>'annualShare' IS NOT NULL AND (k.result->>'eligibleMonths')::int < 12`, params);
  const partYear = partYearReduction(prorated.map((p) => ({ annualShare: p.annual_share, amount: p.amount })));
  res.json({
    ...rows[0],
    part_year: partYear,
    full_year: Q.from(rows[0].eligible ?? '0').add(Q.from(partYear)).toFixed(2),
    byStatus: Object.fromEntries(statuses.map((s) => [s.status, s.n])),
  });
}));

// GET /api/claims/insights — dashboard charts and "smart insights": counts and totals only (no names).
router.get('/insights', CAN_READ, route(async (req, res) => {
  const params = [];
  const scope = unitCondition(req.user, 'c.unit_id', params);
  const hrOnly = config.workflow.hrOnly;
  const money = (v) => Q.from(v ?? '0').toFixed(2);

  const [months, outcomes, units, insurers, reading, flags] = await Promise.all([
    db.query(
      `SELECT to_char(date_trunc('month', COALESCE(c.claim_date, c.created_at::date)), 'YYYY-MM') AS month,
              count(*)::int AS claims, COALESCE(sum(${AMOUNT_SQL}) FILTER (WHERE ${HAS_AMOUNT}), 0) AS eligible
         FROM claims c
        WHERE ${scope} AND c.status <> 'REJECTED'
          AND COALESCE(c.claim_date, c.created_at::date) >= (date_trunc('month', CURRENT_DATE) - interval '11 months')::date
        GROUP BY 1`, params),
    db.query(
      `SELECT COALESCE(k.result->>'outcome', CASE WHEN k.eligible THEN 'ELIGIBLE' ELSE 'NOT_ELIGIBLE' END) AS outcome, count(*)::int AS n
         FROM claims c
         JOIN LATERAL (SELECT eligible, result FROM calculations WHERE claim_id = c.id ORDER BY calculated_at DESC LIMIT 1) k ON true
        WHERE ${scope} AND c.status <> 'REJECTED'
        GROUP BY 1`, params),
    db.query(
      `SELECT COALESCE(u.name, 'No unit') AS unit, u.code, count(*)::int AS claims,
              COALESCE(sum(${AMOUNT_SQL}) FILTER (WHERE ${HAS_AMOUNT}), 0) AS eligible
         FROM claims c LEFT JOIN units u ON u.id = c.unit_id
        WHERE ${scope} AND c.status <> 'REJECTED'
        GROUP BY u.name, u.code
        ORDER BY 4 DESC, 3 DESC`, params),
    db.query(
      `SELECT COALESCE(NULLIF(trim(p.insurer), ''), 'Not read yet') AS insurer, count(DISTINCT p.id)::int AS policies,
              COALESCE(sum(p.total_premium), 0) AS premium
         FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
        WHERE ${scope} AND c.status <> 'REJECTED'
        GROUP BY 1
        ORDER BY 2 DESC, 3 DESC
        LIMIT 6`, params),
    db.query(
      `SELECT count(DISTINCT d.id)::int AS documents,
              round(avg(d.confidence))::int AS avg_confidence,
              count(DISTINCT d.id) FILTER (WHERE d.text_source = 'OCR')::int AS ocr,
              count(DISTINCT d.id) FILTER (WHERE d.status = 'NEEDS_MANUAL')::int AS needs_manual,
              count(DISTINCT d.id) FILTER (WHERE d.confidence < 80)::int AS low_confidence
         FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
         JOIN documents d ON d.id = p.document_id
        WHERE ${scope}`, params),
    db.query(
      `SELECT
         count(*) FILTER (WHERE c.status NOT IN ('APPROVED', 'PAID', 'REJECTED') AND pol.unverified > 0 AND doc.min_conf < 80)::int AS low_confidence,
         count(*) FILTER (WHERE c.status NOT IN ('APPROVED', 'PAID', 'REJECTED') AND pol.unverified > 0 AND doc.needs_manual)::int AS needs_manual,
         count(*) FILTER (WHERE c.status = 'UPLOADED' AND c.created_at < now() - interval '14 days')::int AS missing_docs_over14,
         count(*) FILTER (WHERE c.status IN ('VERIFY', 'CALCULATED', 'IN_AUDIT') AND c.claimed_premium IS NOT NULL
                            AND pol.premium IS NOT NULL AND abs(c.claimed_premium - pol.premium) >= 1)::int AS premium_mismatch,
         count(*) FILTER (WHERE c.status IN ('VERIFY', 'CALCULATED', 'IN_AUDIT') AND k.eligible = false
                            AND COALESCE(k.result->>'outcome', 'NOT_ELIGIBLE') = 'NOT_ELIGIBLE')::int AS not_eligible,
         count(*) FILTER (WHERE c.status IN (${hrOnly ? `'CALCULATED', 'IN_AUDIT'` : `'CALCULATED'`}))::int AS ready
         FROM claims c
         LEFT JOIN LATERAL (
           SELECT sum(p.total_premium) AS premium, count(*) FILTER (WHERE p.verified_at IS NULL)::int AS unverified
             FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id WHERE cp.claim_id = c.id) pol ON true
         LEFT JOIN LATERAL (
           SELECT min(d.confidence) AS min_conf, bool_or(d.status = 'NEEDS_MANUAL') AS needs_manual
             FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id JOIN documents d ON d.id = p.document_id
            WHERE cp.claim_id = c.id) doc ON true
         LEFT JOIN LATERAL (SELECT eligible, result FROM calculations WHERE claim_id = c.id ORDER BY calculated_at DESC LIMIT 1) k ON true
        WHERE ${scope}`, params),
  ]);

  const now = new Date();
  const thisYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const byMonth = fillMonths(months.rows, thisYm, 12);
  const f = flags.rows[0];
  const r = reading.rows[0];
  const stats = {
    lowConfidence: f.low_confidence, needsManual: f.needs_manual, missingDocsOver14: f.missing_docs_over14,
    premiumMismatch: f.premium_mismatch, notEligible: f.not_eligible, ready: f.ready,
    thisMonth: byMonth[byMonth.length - 1], lastMonth: byMonth[byMonth.length - 2],
  };

  res.json({
    byMonth,
    byOutcome: Object.fromEntries(outcomes.rows.map((o) => [o.outcome, o.n])),
    byUnit: units.rows.map((u) => ({ unit: u.unit, code: u.code, claims: u.claims, eligible: money(u.eligible) })),
    topInsurers: insurers.rows.map((i) => ({ insurer: i.insurer, policies: i.policies, premium: money(i.premium) })),
    reading: {
      documents: r.documents, avgConfidence: r.avg_confidence, ocr: r.ocr, needsManual: r.needs_manual, lowConfidence: r.low_confidence,
    },
    flags: stats,
    insights: insightLines(stats, { hrOnly }),
  });
}));

// ------------------------------------------------------------------ detail
async function loadClaim(req, client = db) {
  const { rows } = await client.query(
    `SELECT c.*, e.employee_id AS emp_code, e.full_name AS emp_name, e.designation, e.department, e.category, e.doj, e.dob,
            e.employment_status, e.insurance_status, un.name AS unit_name,
            sb.full_name AS submitted_by_name, ab.full_name AS audited_by_name, mb.full_name AS amount_changed_by_name
       FROM claims c JOIN employees e ON e.id = c.employee_ref LEFT JOIN units un ON un.id = c.unit_id
       LEFT JOIN users sb ON sb.id = c.submitted_by LEFT JOIN users ab ON ab.id = c.audited_by
       LEFT JOIN users mb ON mb.id = c.amount_changed_by
      WHERE c.id = $1`, [Number(req.params.id)]);
  const c = rows[0];
  if (!c || !canSeeUnit(req.user, c.unit_id)) throw new HttpError(404, 'Claim not found');
  return c;
}

router.get('/:id', CAN_READ, route(async (req, res) => {
  const c = await loadClaim(req);
  const policies = await loadClaimPolicies(db, c.id);
  const docIds = policies.map((p) => p.document_id);
  const { rows: docs } = docIds.length
    ? await db.query(`SELECT id, original_name, mime_type, status, text_source, source_format, confidence, page_count, error_message, link_method FROM documents WHERE id = ANY($1::int[])`, [docIds])
    : { rows: [] };
  const { rows: fields } = docIds.length
    ? await db.query(`SELECT document_id, path, label, value_text, confidence, confidence_score, source_page FROM extraction_fields WHERE document_id = ANY($1::int[]) ORDER BY id`, [docIds])
    : { rows: [] };
  const { rows: calcs } = await db.query(
    `SELECT k.id, k.result, k.amount, k.eligible, k.calculated_at, u.full_name AS by_name, r.name AS rule_name
       FROM calculations k LEFT JOIN users u ON u.id = k.calculated_by JOIN rule_sets r ON r.id = k.rule_set_id
      WHERE k.claim_id = $1 ORDER BY k.calculated_at DESC LIMIT 10`, [c.id]);
  const { rows: history } = await db.query(
    `SELECT l.action, l.details, l.created_at, u.full_name AS by_name FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_user_id
      WHERE l.entity_type = 'claim' AND l.entity_id = $1 ORDER BY l.created_at DESC LIMIT 100`, [String(c.id)]);

  res.json({
    id: c.id, claimNo: c.claim_no, status: c.status, source: c.source, policyYear: c.policy_year,
    darwinboxRef: c.darwinbox_ref, claimedPremium: c.claimed_premium, claimDate: c.claim_date, alreadyPaid: c.already_paid,
    hrAmount: c.hr_amount, auditAmount: c.audit_amount, finalAmount: c.final_amount,
    // HR changed the rules' amount by hand: hrAmount is the changed one, rulesAmount what the rules gave.
    amountChange: c.amount_changed_at
      ? { rulesAmount: c.amount_changed_from, reason: c.amount_change_reason, by: c.amount_changed_by_name, at: c.amount_changed_at }
      : null,
    hrRemarks: c.hr_remarks, auditRemarks: c.audit_remarks, rejectionReason: c.rejection_reason,
    submittedBy: c.submitted_by_name, submittedAt: c.submitted_at, auditedBy: c.audited_by_name, auditedAt: c.audited_at,
    unit: c.unit_name,
    employee: { id: c.employee_ref, employeeId: c.emp_code, fullName: c.emp_name, designation: c.designation, department: c.department,
      category: c.category, doj: c.doj, dob: c.dob, employmentStatus: c.employment_status, insuranceStatus: c.insurance_status },
    policies: policies.map((p) => {
      const d = docs.find((x) => x.id === p.document_id);
      return {
        id: p.id, source: p.source, insurer: p.insurer, policyNumber: p.policy_number, policyholderName: p.policyholder_name,
        planName: p.plan_name, startDate: p.start_date, endDate: p.end_date, sumInsured: p.sum_insured,
        premiumBeforeGst: p.premium_before_gst, gst: p.gst, totalPremium: p.total_premium, verifiedAt: p.verified_at,
        members: p.members.map((m) => ({ id: m.id, name: m.name, relation: m.relation, dob: m.dob, age: m.age, gender: m.gender })),
        document: d ? { id: d.id, name: d.original_name, mimeType: d.mime_type, status: d.status, textSource: d.text_source,
          reader: d.source_format, confidence: d.confidence, pageCount: d.page_count, note: d.error_message, linkMethod: d.link_method } : null,
        fields: fields.filter((f) => f.document_id === p.document_id).map((f) => ({ path: f.path, label: f.label, value: f.value_text,
          confidence: f.confidence, confidenceScore: f.confidence_score, sourcePage: f.source_page })),
      };
    }),
    calculation: calcs[0] ? { id: calcs[0].id, ...calcs[0].result, calculatedAt: calcs[0].calculated_at, calculatedBy: calcs[0].by_name, ruleSetName: calcs[0].rule_name } : null,
    calculationHistory: calcs.map((k) => ({ id: k.id, amount: k.amount, eligible: k.eligible, at: k.calculated_at, by: k.by_name })),
    history: history.map((h) => ({ action: h.action, details: h.details, at: h.created_at, by: h.by_name })),
  });
}));

// ------------------------------------------------------------------ HR: edit, verify, calculate, submit
function assertStatus(c, allowed, what) {
  if (!allowed.includes(c.status)) throw new HttpError(409, `Cannot ${what} a claim that is ${c.status.toLowerCase().replace('_', ' ')}`);
}

const claimUpdate = z.object({
  alreadyPaid: money.optional(),
  policyYear: z.number().int().min(1).max(5).optional(),
  hrRemarks: z.string().trim().max(1000).optional(),
  source: z.enum(['SELF', 'COMPANY']).optional(),
});

router.put('/:id', HR, route(async (req, res) => {
  const c = await loadClaim(req);
  assertStatus(c, ['UPLOADED', 'VERIFY', 'CALCULATED'], 'edit');
  const b = parse(claimUpdate, req.body);
  await db.query(
    `UPDATE claims SET already_paid = COALESCE($2, already_paid), policy_year = COALESCE($3, policy_year),
            hr_remarks = COALESCE($4, hr_remarks), source = COALESCE($5, source),
            status = CASE WHEN status = 'CALCULATED' THEN 'VERIFY' ELSE status END, updated_at = now() WHERE id = $1`,
    [c.id, b.alreadyPaid ?? null, b.policyYear ?? null, b.hrRemarks ?? null, b.source ?? null]);
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_UPDATED', entityType: 'claim', entityId: c.id, details: b, req });
  res.json({ ok: true });
}));

const memberSchema = z.object({
  name: z.string().trim().min(1).max(255),
  relation: z.string().trim().max(32).nullable().optional(),
  dob: isoDate.nullable().optional(),
  age: z.number().int().min(0).max(120).nullable().optional(),
  gender: z.string().trim().max(16).nullable().optional(),
});
const policyUpdate = z.object({
  insurer: z.string().trim().max(255).nullable().optional(),
  policyNumber: z.string().trim().max(128).nullable().optional(),
  policyholderName: z.string().trim().max(255).nullable().optional(),
  planName: z.string().trim().max(255).nullable().optional(),
  startDate: isoDate,
  endDate: isoDate,
  sumInsured: money.nullable().optional(),
  premiumBeforeGst: money.nullable().optional(),
  gst: money.nullable().optional(),
  totalPremium: money,
  members: z.array(memberSchema).min(1, 'Add at least one insured member').max(12),
  verified: z.boolean().default(true),
});

// PUT /api/claims/:id/policies/:policyId — HR corrects and verifies what was read.
router.put('/:id/policies/:policyId', HR, route(async (req, res) => {
  const c = await loadClaim(req);
  assertStatus(c, ['UPLOADED', 'VERIFY', 'CALCULATED'], 'edit');
  const b = parse(policyUpdate, req.body);
  if (b.endDate < b.startDate) throw new HttpError(400, 'End date is before start date');
  const policyId = Number(req.params.policyId);
  await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT p.* FROM policies p JOIN claim_policies cp ON cp.policy_id = p.id WHERE cp.claim_id = $1 AND p.id = $2`, [c.id, policyId]);
    if (!rows[0]) throw new HttpError(404, 'Policy not in this claim');
    await client.query(
      `UPDATE policies SET insurer = $2, policy_number = $3, policyholder_name = $4, plan_name = $5, start_date = $6, end_date = $7,
              sum_insured = $8, premium_before_gst = $9, gst = $10, total_premium = $11,
              verified_by = CASE WHEN $12 THEN $13::int ELSE NULL END, verified_at = CASE WHEN $12 THEN now() ELSE NULL END,
              updated_at = now()
        WHERE id = $1`,
      [policyId, b.insurer ?? null, b.policyNumber ?? null, b.policyholderName ?? null, b.planName ?? null, b.startDate, b.endDate,
        b.sumInsured ?? null, b.premiumBeforeGst ?? null, b.gst ?? null, b.totalPremium, b.verified, req.user.id]);
    await client.query(`DELETE FROM insured_members WHERE policy_id = $1`, [policyId]);
    for (const [i, m] of b.members.entries()) {
      await client.query(
        `INSERT INTO insured_members (policy_id, name, relation, dob, age, gender, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [policyId, m.name, normaliseRelation(m.relation), m.dob ?? null, m.age ?? null, m.gender ?? null, i]);
    }
    await client.query(`UPDATE claims SET status = CASE WHEN status IN ('UPLOADED','CALCULATED') THEN 'VERIFY' ELSE status END, updated_at = now() WHERE id = $1`, [c.id]);
    // HR has now entered what could not be read: the document no longer needs entering by hand.
    if (b.verified) {
      await client.query(`UPDATE documents SET status = 'LINKED' WHERE id = $1 AND status = 'NEEDS_MANUAL'`, [rows[0].document_id]);
    }
  });
  await logAction({ actorUserId: req.user.id, action: b.verified ? 'POLICY_VERIFIED' : 'POLICY_EDITED', entityType: 'claim', entityId: c.id,
    details: { policyId, totalPremium: b.totalPremium, startDate: b.startDate, endDate: b.endDate, members: b.members.length }, req });
  res.json({ ok: true });
}));

// POST /api/claims/:id/policies { policyId } — combine a separate parents policy into this claim (R4).
router.post('/:id/policies', HR, route(async (req, res) => {
  const c = await loadClaim(req);
  assertStatus(c, ['UPLOADED', 'VERIFY', 'CALCULATED'], 'change');
  const { policyId } = parse(z.object({ policyId: z.number().int().positive() }), req.body);
  const released = await db.withTransaction(async (client) => {
    await client.query(`SELECT id FROM claims WHERE id = $1 FOR UPDATE`, [c.id]);
    const { rows } = await client.query(`SELECT id, employee_ref FROM policies WHERE id = $1`, [policyId]);
    if (!rows[0] || rows[0].employee_ref !== c.employee_ref) throw new HttpError(400, 'That policy belongs to a different employee');
    // A policy in a claim that is confirmed, paid or with Audit is final: reusing it would pay it again, and editing
    // it here would change the paid claim's facts.
    const { rows: locked } = await client.query(
      `SELECT c.claim_no, c.status FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id
        WHERE cp.policy_id = $1 AND c.status = ANY($2::text[]) LIMIT 1`, [policyId, LOCKED_STATUSES]);
    if (locked[0]) {
      throw new HttpError(409, `That policy is already in claim ${locked[0].claim_no} (${locked[0].status === 'APPROVED' ? 'confirmed' : locked[0].status.toLowerCase().replace('_', ' ')}), so it cannot be added again.`);
    }
    const out = await detachPolicyFromOpenClaims(client, policyId, c.id);
    await client.query(`INSERT INTO claim_policies (claim_id, policy_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [c.id, policyId]);
    await client.query(`UPDATE claims SET status = 'VERIFY', hr_amount = NULL, ${CLEAR_AMOUNT_CHANGE}, updated_at = now() WHERE id = $1`, [c.id]);
    return out;
  });
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_POLICY_ADDED', entityType: 'claim', entityId: c.id,
    details: { policyId, ...(released.length ? { claimsRemoved: released } : {}) }, req });
  res.json({ ok: true });
}));

// POST /api/claims/:id/calculate
router.post('/:id/calculate', HR, route(async (req, res) => {
  const c = await loadClaim(req);
  assertStatus(c, ['VERIFY', 'CALCULATED'], 'calculate');
  const policies = await loadClaimPolicies(db, c.id);
  if (!policies.length) throw new HttpError(409, 'Attach the policy document before calculating');
  const { result, calculationId, changeCleared } = await calculateAndStore(c.id, req.user.id);
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_CALCULATED', entityType: 'claim', entityId: c.id,
    details: { calculationId, amount: result.amount, eligible: result.eligible, outcome: result.outcome, reason: result.reason, ruleSet: result.ruleSet.code,
      ...(changeCleared ? { changedAmountDropped: changeCleared.amount } : {}) }, req });
  res.json(result);
}));

// ------------------------------------------------------------------ HR changes the calculated amount by hand
// (user, 10-Dec-2026: any HR user or Admin, reason required). Only a calculated, eligible claim that is not yet
// confirmed. The rules' amount is kept beside it; calculating again puts it back. Every change is in the log.
const amountChangeBody = z.object({
  amount: z.union([z.string(), z.number()]).transform((v) => String(v)),
  reason: z.string().trim().min(5, 'Give the reason (at least 5 characters)').max(500),
});

/** The latest calculation and the claim's total premium, read under the claim's row lock. */
async function amountFacts(client, claimId) {
  const { rows: k } = await client.query(
    `SELECT eligible, amount FROM calculations WHERE claim_id = $1 ORDER BY calculated_at DESC, id DESC LIMIT 1`, [claimId]);
  const { rows: p } = await client.query(
    `SELECT sum(p.total_premium) AS premium FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id WHERE cp.claim_id = $1`, [claimId]);
  return { latest: k[0] || null, premium: p[0]?.premium ?? null };
}

// POST /api/claims/:id/amount { amount, reason }
router.post('/:id/amount', HR, route(async (req, res) => {
  const b = parse(amountChangeBody, req.body);
  const out = await db.withTransaction(async (client) => {
    await client.query(`SELECT id FROM claims WHERE id = $1 FOR UPDATE`, [Number(req.params.id)]);
    const c = await loadClaim(req, client);
    const { latest, premium } = await amountFacts(client, c.id);
    const blocked = amountChangeBlocked({ status: c.status, eligible: !!latest?.eligible });
    if (blocked) throw new HttpError(409, blocked);
    const checked = checkNewAmount({ amount: b.amount, rulesAmount: latest.amount, premium, changedAlready: !!c.amount_changed_at });
    if (checked.error) throw new HttpError(400, checked.error);
    await client.query(
      `UPDATE claims SET hr_amount = $2, amount_changed_from = $3, amount_change_reason = $4, amount_changed_by = $5,
              amount_changed_at = now(), updated_at = now() WHERE id = $1`,
      [c.id, checked.amount, latest.amount, b.reason, req.user.id]);
    return { id: c.id, rulesAmount: latest.amount, previous: c.hr_amount, amount: checked.amount };
  });
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_AMOUNT_CHANGED', entityType: 'claim', entityId: out.id,
    details: { from: out.rulesAmount, previous: out.previous, amount: out.amount, reason: b.reason }, req });
  res.json({ ok: true, amount: out.amount, rulesAmount: out.rulesAmount });
}));

// DELETE /api/claims/:id/amount — back to the rules' amount.
router.delete('/:id/amount', HR, route(async (req, res) => {
  const out = await db.withTransaction(async (client) => {
    await client.query(`SELECT id FROM claims WHERE id = $1 FOR UPDATE`, [Number(req.params.id)]);
    const c = await loadClaim(req, client);
    if (!c.amount_changed_at) throw new HttpError(409, 'The amount of this claim was not changed by hand.');
    if (c.status !== 'CALCULATED') throw new HttpError(409, amountChangeBlocked({ status: c.status, eligible: true }));
    const { latest } = await amountFacts(client, c.id);
    if (!latest?.eligible) throw new HttpError(409, 'Calculate the claim again to get the rules\' amount.');
    await client.query(
      `UPDATE claims SET hr_amount = $2, ${CLEAR_AMOUNT_CHANGE}, updated_at = now() WHERE id = $1`, [c.id, latest.amount]);
    return { id: c.id, previous: c.hr_amount, amount: latest.amount };
  });
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_AMOUNT_RESET', entityType: 'claim', entityId: out.id,
    details: { previous: out.previous, amount: out.amount }, req });
  res.json({ ok: true, amount: out.amount });
}));

// POST /api/claims/:id/submit — HR's final step.
//   HR_ONLY (default): HR confirms the amount; the claim is final and waits for the next payout batch.
//   FULL: the claim goes to Internal Audit.
router.post('/:id/submit', HR, route(async (req, res) => {
  const hrOnly = config.workflow.hrOnly;
  const c = await loadClaim(req);
  // HR-only: a claim sent to Audit before the switch (nobody audits now) is confirmed by HR too.
  assertStatus(c, hrOnly ? ['CALCULATED', 'IN_AUDIT'] : ['CALCULATED'], hrOnly ? 'confirm' : 'submit');
  const policies = await loadClaimPolicies(db, c.id);
  if (!policies.length) throw new HttpError(409, 'This claim has no policy attached, so there is nothing to confirm.');
  const unverified = policies.filter((p) => !p.verified_at);
  if (unverified.length) throw new HttpError(409, hrOnly ? 'Verify every policy before confirming the amount' : 'Verify every policy before sending to Audit');
  const latest = await latestCalculation(c.id);
  if (!latest?.eligible || !(Number(c.hr_amount) > 0)) {
    throw new HttpError(409, `This claim is not eligible, so there is nothing to ${hrOnly ? 'confirm' : 'send to Audit'}. Use "Close as not eligible" instead.`);
  }
  // Something the amount depends on may have changed since it was calculated (employee master re-imported, exit,
  // offer-letter limit, company policy, rule set): the rules are run again, nothing stored, and must agree.
  const stale = await staleReason(c, latest);
  if (stale) throw new HttpError(409, `${stale} Calculate the claim again, then ${hrOnly ? 'confirm' : 'send it'}.`);
  const { remarks } = parse(z.object({ remarks: z.string().trim().max(1000).optional() }), req.body);
  const from = hrOnly ? ['CALCULATED', 'IN_AUDIT'] : ['CALCULATED'];
  // "AND status = ANY(…)": a recalculation or another click at the same moment cannot slip in between.
  const done = hrOnly
    ? await db.query(
      `UPDATE claims SET status = 'APPROVED', final_amount = hr_amount, submitted_by = $2, submitted_at = now(),
              hr_remarks = COALESCE($3, hr_remarks), updated_at = now()
        WHERE id = $1 AND status = ANY($4::text[]) AND hr_amount = $5 RETURNING final_amount`,
      [c.id, req.user.id, remarks ?? null, from, c.hr_amount])
    : await db.query(
      `UPDATE claims SET status = 'IN_AUDIT', submitted_by = $2, submitted_at = now(), hr_remarks = COALESCE($3, hr_remarks), updated_at = now()
        WHERE id = $1 AND status = ANY($4::text[]) AND hr_amount = $5 RETURNING hr_amount`,
      [c.id, req.user.id, remarks ?? null, from, c.hr_amount]);
  if (!done.rowCount) throw new HttpError(409, 'This claim changed a moment ago. Reload it and check the amount again.');
  if (hrOnly) {
    await logAction({ actorUserId: req.user.id, action: 'CLAIM_CONFIRMED', entityType: 'claim', entityId: c.id,
      details: { amount: done.rows[0].final_amount, ...(c.amount_changed_at ? { changedByHand: true, rulesAmount: c.amount_changed_from } : {}) }, req });
  } else {
    await logAction({ actorUserId: req.user.id, action: 'CLAIM_SUBMITTED', entityType: 'claim', entityId: c.id, details: { hrAmount: c.hr_amount }, req });
  }
  res.json({ ok: true, status: hrOnly ? 'APPROVED' : 'IN_AUDIT' });
}));

/**
 * Why the stored calculation no longer holds, or null. The rules are run again on today's data (nothing stored)
 * and must give the same result: eligible, and the same rules' amount (an amount HR changed by hand is compared
 * through the rules' amount it replaced).
 */
async function staleReason(c, latest) {
  const now = await previewCalculation(c.id);
  if (!now.eligible) return `The rules no longer find this claim eligible (${now.reason || 'see the checks'}).`;
  if (Q.from(now.amount).cmp(Q.from(latest.amount)) !== 0) {
    return `The rules now give ${formatInr(Q.from(now.amount), 0)}, not ${formatInr(Q.from(latest.amount), 0)}: something changed since the claim was calculated.`;
  }
  return null;
}

async function latestCalculation(claimId) {
  const { rows } = await db.query(
    `SELECT id, eligible, amount, result FROM calculations WHERE claim_id = $1 ORDER BY calculated_at DESC, id DESC LIMIT 1`, [claimId]);
  return rows[0] || null;
}

// POST /api/claims/:id/close-not-eligible — HR closes a claim the rules found not eligible (₹0),
// so it does not wait in a queue for ever. The engine's reason is kept; HR may add a note.
router.post('/:id/close-not-eligible', HR, route(async (req, res) => {
  const c = await loadClaim(req);
  assertStatus(c, ['VERIFY', 'CALCULATED'], 'close');
  const latest = await latestCalculation(c.id);
  if (!latest) throw new HttpError(409, 'Calculate the claim first');
  if (latest.eligible) throw new HttpError(409, 'The latest calculation found this claim eligible. Reject it instead if it must not be paid.');
  if (latest.result?.outcome === 'INCOMPLETE') {
    throw new HttpError(409, 'Details are missing, so the rules could not decide yet. Fill them in and calculate again, or reject the claim with a reason.');
  }
  // The stored result may be old (e.g. HR fixed the members after an R3 refusal): the rules must still say no.
  const now = await previewCalculation(c.id);
  if (now.eligible || now.outcome === 'INCOMPLETE') {
    throw new HttpError(409, 'Something changed since the last calculation. Calculate the claim again and check the result before closing it.');
  }
  const { note } = parse(z.object({ note: z.string().trim().max(1000).optional() }), req.body || {});
  const reason = [`Not eligible: ${latest.result?.reason || 'no amount payable'}`, note].filter(Boolean).join(' · ');
  const done = await db.query(
    `UPDATE claims SET status = 'REJECTED', rejection_reason = $2, final_amount = 0, updated_at = now()
      WHERE id = $1 AND status IN ('VERIFY', 'CALCULATED')`, [c.id, reason]);
  if (!done.rowCount) throw new HttpError(409, 'This claim changed a moment ago. Reload it.');
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_CLOSED_NOT_ELIGIBLE', entityType: 'claim', entityId: c.id, details: { reason }, req });
  res.json({ ok: true, reason });
}));

// ------------------------------------------------------------------ Audit
const auditBody = z.object({
  decision: z.enum(['APPROVE', 'RETURN']),
  auditAmount: money.optional(),
  remarks: z.string().trim().max(1000).optional(),
});

router.post('/:id/audit', AUDIT, route(async (req, res) => {
  if (config.workflow.hrOnly) throw new HttpError(409, 'The Internal Audit step is switched off: HR confirms each claim directly.');
  const c = await loadClaim(req);
  assertStatus(c, ['IN_AUDIT'], 'audit');
  if (c.submitted_by === req.user.id) throw new HttpError(403, 'The person who submitted a claim cannot audit it');
  const b = parse(auditBody, req.body);
  if (b.decision === 'RETURN') {
    if (!b.remarks) throw new HttpError(400, 'Say why the claim is going back to HR');
    await db.query(`UPDATE claims SET status = 'VERIFY', audit_remarks = $2, audited_by = $3, audited_at = now(), updated_at = now() WHERE id = $1`,
      [c.id, b.remarks, req.user.id]);
  } else {
    const amount = b.auditAmount ?? c.hr_amount;
    if (amount === null || amount === undefined) throw new HttpError(400, 'Enter the audit amount');
    if (!(Number(amount) > 0)) throw new HttpError(400, 'An approved amount must be more than ₹0. Reject the claim instead.');
    if (Number(amount) !== Number(c.hr_amount) && !b.remarks) throw new HttpError(400, 'A remark is required when the audit amount differs from HR');
    await db.query(
      `UPDATE claims SET status = 'APPROVED', audit_amount = $2, final_amount = $2, audit_remarks = $3, audited_by = $4, audited_at = now(), updated_at = now()
        WHERE id = $1`, [c.id, amount, b.remarks ?? null, req.user.id]);
  }
  await logAction({ actorUserId: req.user.id, action: b.decision === 'APPROVE' ? 'CLAIM_APPROVED' : 'CLAIM_RETURNED', entityType: 'claim', entityId: c.id,
    details: { hrAmount: c.hr_amount, auditAmount: b.auditAmount ?? c.hr_amount, remarks: b.remarks }, req });
  res.json({ ok: true });
}));

// POST /api/claims/:id/reject — HR before audit, Audit during audit.
router.post('/:id/reject', requireRole('ADMIN', 'HR', 'AUDITOR'), route(async (req, res) => {
  const c = await loadClaim(req);
  const allowed = req.user.role === 'AUDITOR' ? ['IN_AUDIT'] : ['UPLOADED', 'VERIFY', 'CALCULATED', ...(req.user.role === 'ADMIN' ? ['IN_AUDIT'] : [])];
  assertStatus(c, allowed, 'reject');
  const { reason } = parse(z.object({ reason: z.string().trim().min(5).max(1000) }), req.body);
  const done = await db.query(
    `UPDATE claims SET status = 'REJECTED', rejection_reason = $2, final_amount = 0, updated_at = now()
      WHERE id = $1 AND status = ANY($3::text[])`, [c.id, reason, allowed]);
  if (!done.rowCount) throw new HttpError(409, 'This claim changed a moment ago (it may be confirmed already). Reload it.');
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_REJECTED', entityType: 'claim', entityId: c.id, details: { reason }, req });
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ Darwinbox import (preview → commit)
router.post('/import/preview', HR, excelUpload.single('file'), route(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose the Darwinbox claim export');
  assertExcelBytes(req.file.buffer);
  const parsed = parseDarwinboxClaims(readWorkbook(req.file.buffer));
  if (!parsed.ok) throw new HttpError(400, parsed.error);

  const ids = [...new Set(parsed.records.map((r) => r.employeeId))];
  const { rows: emps } = await db.query(`SELECT id, UPPER(employee_id) AS eid, full_name, unit_id FROM employees WHERE UPPER(employee_id) = ANY($1::text[])`, [ids]);
  const byId = new Map(emps.map((e) => [e.eid, e]));
  const { rows: existing } = await db.query(
    `SELECT darwinbox_ref, bool_and(darwinbox_row IS NULL) AS no_row FROM claims WHERE darwinbox_ref = ANY($1::text[]) GROUP BY darwinbox_ref`,
    [parsed.records.map((r) => r.darwinboxRef)]);
  const known = new Map(existing.map((x) => [x.darwinbox_ref, x.no_row]));

  const rows = parsed.records.map((r) => {
    const e = byId.get(r.employeeId);
    let action = 'CREATE';
    let problem = null;
    if (!e) { action = 'SKIP'; problem = 'Employee not in the master: import the master first'; }
    else if (!canSeeUnit(req.user, e.unit_id)) { action = 'SKIP'; problem = 'Employee is in a unit you do not handle'; }
    else if (known.has(r.darwinboxRef)) {
      // Imported before the typed row was kept: add only that row (for the HR sheet), change nothing else.
      if (known.get(r.darwinboxRef)) { action = 'FILL'; problem = 'Already imported: only the Darwinbox row is added, for the HR sheet of the Pre-Audit Excel'; }
      else { action = 'SKIP'; problem = 'Already imported'; }
    }
    return { ...r, employeeRef: e?.id ?? null, unitId: e?.unit_id ?? null, action, problem };
  });
  const summary = {
    ...parsed.stats, sheet: parsed.sheet,
    toCreate: rows.filter((r) => r.action === 'CREATE').length,
    toFill: rows.filter((r) => r.action === 'FILL').length,
    skipped: rows.filter((r) => r.action === 'SKIP').length,
  };
  const { rows: batch } = await db.query(
    `INSERT INTO import_batches (kind, file_name, file_hash, status, summary, rows, created_by)
     VALUES ('DARWINBOX_CLAIMS', $1, $2, 'PREVIEW', $3::jsonb, $4::jsonb, $5) RETURNING id`,
    [req.file.originalname.slice(0, 255), sha256(req.file.buffer), JSON.stringify(summary), JSON.stringify(rows), req.user.id]);
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_IMPORT_PREVIEWED', entityType: 'import', entityId: batch[0].id, details: summary, req });
  res.json({ batchId: batch[0].id, summary, errors: parsed.errors, rows: rows.map((r) => ({
    row: r.row, employeeId: r.employeeId, fullName: r.fullName, insurer: r.insurer, claimedPremium: r.claimedPremium,
    claimDate: r.claimDate, includesParents: r.includesParents, action: r.action, problem: r.problem })) });
}));

router.post('/import/:batchId/commit', HR, route(async (req, res) => {
  const batchId = Number(req.params.batchId);
  const created = await db.withTransaction(async (client) => {
    const { rows } = await client.query(`SELECT * FROM import_batches WHERE id = $1 AND kind = 'DARWINBOX_CLAIMS' FOR UPDATE`, [batchId]);
    const batch = rows[0];
    if (!batch) throw new HttpError(404, 'Import not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, `This import is already ${batch.status.toLowerCase()}`);
    if (batch.created_by !== req.user.id && req.user.role !== 'ADMIN') throw new HttpError(403, 'Only the person who previewed this import can commit it');
    let n = 0;
    let skipped = 0;
    for (const r of batch.rows.filter((x) => x.action === 'CREATE')) {
      // Imported in the meantime (another preview of the same file was committed first): not again.
      const { rows: dup } = await client.query(`SELECT 1 FROM claims WHERE darwinbox_ref = $1 LIMIT 1`, [r.darwinboxRef]);
      if (dup[0]) { skipped++; continue; }
      // A document may already have opened a claim for this employee: fill it in instead of making a second one.
      // Only an open self-policy claim, and the one holding the same policy number when the row has one
      // (audit 10-Dec-2026: it took any open claim, even a company-policy claim or last year's).
      const policyKey = String(r.sheetRow?.policyNumber ?? r.policyNumber ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const { rows: open } = await client.query(
        `SELECT c.id FROM claims c
          WHERE c.employee_ref = $1 AND c.source = 'SELF' AND c.status IN ('UPLOADED','VERIFY','CALCULATED') AND c.darwinbox_ref IS NULL
          ORDER BY EXISTS (SELECT 1 FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id
                            WHERE cp.claim_id = c.id AND $2 <> ''
                              AND regexp_replace(upper(COALESCE(p.policy_number, '')), '[^A-Z0-9]', '', 'g') = $2) DESC,
                   c.created_at DESC
          LIMIT 1`,
        [r.employeeRef, policyKey]);
      // The row as typed is kept with the claim: it becomes the "HR" sheet of the Pre-Audit Excel.
      const sheetRow = r.sheetRow ? JSON.stringify(r.sheetRow) : null;
      if (open[0]) {
        await client.query(`UPDATE claims SET darwinbox_ref = $2, claimed_premium = $3, claim_date = $4, darwinbox_row = $5::jsonb, updated_at = now() WHERE id = $1`,
          [open[0].id, r.darwinboxRef, r.claimedPremium, r.claimDate, sheetRow]);
      } else {
        await client.query(
          `INSERT INTO claims (claim_no, employee_ref, unit_id, source, status, darwinbox_ref, claimed_premium, claim_date, darwinbox_row, created_by)
           VALUES ($1, $2, $3, 'SELF', 'UPLOADED', $4, $5, $6, $7::jsonb, $8)`,
          [await nextClaimNo(client), r.employeeRef, r.unitId, r.darwinboxRef, r.claimedPremium, r.claimDate, sheetRow, req.user.id]);
      }
      n++;
    }
    let filled = 0;
    for (const r of batch.rows.filter((x) => x.action === 'FILL' && x.sheetRow)) {
      const { rowCount } = await client.query(
        `UPDATE claims SET darwinbox_row = $2::jsonb, updated_at = now() WHERE darwinbox_ref = $1 AND darwinbox_row IS NULL`,
        [r.darwinboxRef, JSON.stringify(r.sheetRow)]);
      filled += rowCount;
    }
    await client.query(`UPDATE import_batches SET status = 'COMMITTED', committed_at = now(), rows = NULL WHERE id = $1`, [batchId]);
    return { n, filled, skipped };
  });
  await logAction({ actorUserId: req.user.id, action: 'CLAIM_IMPORT_COMMITTED', entityType: 'import', entityId: batchId,
    details: { claims: created.n, rowsAdded: created.filled, alreadyImported: created.skipped }, req });
  res.json({ claims: created.n, filled: created.filled, alreadyImported: created.skipped });
}));

module.exports = router;
