/**
 * Excel reports in the layouts HR and Internal Audit already use.
 */
const express = require('express');
const config = require('../config');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { route, HttpError } = require('../lib/http');
const { unitCondition } = require('../lib/scope');
const { workbook, sendXlsx } = require('../modules/reports/excel-out');
const { preAuditWorkbook, preAuditFileName, relationLabel } = require('../modules/reports/pre-audit-sheet');
const dates = require('../modules/engine/dates');
const { amountChangeNote, offerLetterNote } = require('../modules/workflow/amount-change');

const router = express.Router();
router.use(requireRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER', 'VIEWER'));

function range(query) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(query.from || '') ? query.from : '2000-01-01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '') ? query.to : '2100-12-31';
  return { from, to };
}

const isoDay = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d || null);

/** Insured members' relations in Darwinbox words: "Self,Spouse,Children,Parents". */
function coveredMembers(relations) {
  const set = new Set((relations || []).map((r) => String(r).toUpperCase()));
  const words = [];
  if (set.has('SELF')) words.push('Self');
  if (set.has('SPOUSE')) words.push('Spouse');
  if (set.has('CHILD')) words.push('Children');
  if (['FATHER', 'MOTHER', 'PARENT', 'PARENTS', 'FATHER-IN-LAW', 'MOTHER-IN-LAW'].some((r) => set.has(r))) words.push('Parents');
  return words.join(',') || null;
}
const thisMonth = () => new Date().toISOString().slice(0, 7);

/** The month the sheet is for, and the claims it covers (sent to Audit — or created — in that month). */
function preAuditPeriod(query) {
  const ok = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v || '');
  if (query.month && !ok(query.month)) throw new HttpError(400, 'Choose a month, for example 2026-11');
  if (ok(query.month)) {
    const [y, m] = query.month.split('-').map(Number);
    return { month: query.month, from: `${query.month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  const { from, to } = range(query);
  const month = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '') ? query.to.slice(0, 7) : thisMonth();
  return { month: month > thisMonth() ? thisMonth() : month, from, to };
}

// GET /api/reports/pre-audit.xlsx?month=YYYY-MM&unitId= (or from=&to=) — the Internal Audit
// "Reimbursement details" workbook in the client's own layout (sheet "Audit"), one sheet per unit.
router.get('/pre-audit.xlsx', route(async (req, res) => {
  const { month, from, to } = preAuditPeriod(req.query);
  const params = [from, to];
  const where = [`COALESCE(c.submitted_at, c.created_at)::date BETWEEN $1 AND $2`, `c.status IN ('CALCULATED','IN_AUDIT','APPROVED','PAID','REJECTED')`, unitCondition(req.user, 'c.unit_id', params)];
  if (req.query.unitId) {
    const unitId = Number(req.query.unitId);
    if (!Number.isInteger(unitId) || unitId < 1) throw new HttpError(400, 'Unknown unit');
    params.push(unitId);
    where.push(`c.unit_id = $${params.length}`);
  }
  const { rows } = await db.query(
    `SELECT c.*, e.employee_id, e.full_name, e.designation, e.department, e.doj, e.dob, e.category,
            e.insurance_status, e.insurance_sub_status, e.hr_remarks AS master_remarks,
            un.name AS unit, un.code AS unit_code,
            agg.holder, agg.holder_relation, agg.period, agg.numbers, agg.insurers, agg.sum_insured, agg.premiums, agg.has_parents,
            agg.starts, agg.ends, mem.relations, docs.doc_names,
            calc.basis_age, calc.reason, calc.eligible, calc.outcome, calc.annual_share, calc.calc_paid, calc.eligible_months
       FROM claims c JOIN employees e ON e.id = c.employee_ref LEFT JOIN units un ON un.id = c.unit_id
       LEFT JOIN LATERAL (
         SELECT string_agg(DISTINCT p.policyholder_name, ' & ') AS holder,
                (array_agg(hm.relation ORDER BY p.start_date) FILTER (WHERE hm.relation IS NOT NULL))[1] AS holder_relation,
                string_agg(to_char(p.start_date, 'DD-Mon-YY') || ' to ' || to_char(p.end_date, 'DD-Mon-YY'), '&' ORDER BY p.start_date) AS period,
                string_agg(p.policy_number, ' & ' ORDER BY p.start_date) AS numbers, string_agg(DISTINCT p.insurer, ' & ') AS insurers,
                max(p.sum_insured) AS sum_insured,
                array_agg(p.total_premium::text ORDER BY p.start_date) FILTER (WHERE p.total_premium IS NOT NULL) AS premiums,
                array_agg(p.start_date::text ORDER BY p.start_date) FILTER (WHERE p.start_date IS NOT NULL) AS starts,
                array_agg(p.end_date::text ORDER BY p.start_date) FILTER (WHERE p.end_date IS NOT NULL) AS ends,
                bool_or(EXISTS (SELECT 1 FROM insured_members m WHERE m.policy_id = p.id AND m.relation IN ('FATHER','MOTHER','PARENT','PARENTS','FATHER-IN-LAW','MOTHER-IN-LAW'))) AS has_parents
           FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id
           LEFT JOIN LATERAL (
             -- the insured member who is the policy holder: gives "Relation to Staff" (Self, Spouse, …)
             SELECT m.relation FROM insured_members m
              WHERE m.policy_id = p.id
                AND regexp_replace(upper(m.name), '[^A-Z]', '', 'g') = regexp_replace(upper(p.policyholder_name), '[^A-Z]', '', 'g')
              ORDER BY m.sort_order LIMIT 1) hm ON true
          WHERE cp.claim_id = c.id) agg ON true
       LEFT JOIN LATERAL (
         SELECT array_agg(DISTINCT m.relation) FILTER (WHERE m.relation IS NOT NULL) AS relations
           FROM claim_policies cp JOIN insured_members m ON m.policy_id = cp.policy_id WHERE cp.claim_id = c.id) mem ON true
       LEFT JOIN LATERAL (
         SELECT string_agg(d.original_name, ', ' ORDER BY d.id) AS doc_names
           FROM claim_policies cp JOIN policies p ON p.id = cp.policy_id JOIN documents d ON d.id = p.document_id
          WHERE cp.claim_id = c.id) docs ON true
       LEFT JOIN LATERAL (
         SELECT (k.result->>'basisAge')::int AS basis_age, k.result->>'reason' AS reason, k.eligible, k.result->>'outcome' AS outcome,
                k.result->>'annualShare' AS annual_share, k.result->>'alreadyPaid' AS calc_paid,
                (k.result->>'eligibleMonths')::int AS eligible_months,
                k.result->>'cap' AS calc_cap, k.input_snapshot->'employee'->>'customEligibility' AS custom_amount
           FROM calculations k WHERE k.claim_id = c.id ORDER BY k.calculated_at DESC LIMIT 1) calc ON true
      WHERE ${where.join(' AND ')}
      ORDER BY un.name NULLS LAST, COALESCE(c.submitted_at, c.created_at), c.id`, params);
  // REMARKS: Audit's own remark first; otherwise why the claim is not eligible, in the short form the client uses.
  const remark = (c) => c.audit_remarks
    || (c.status === 'REJECTED' ? c.rejection_reason : null)
    || (c.eligible === false && c.reason ? `Not eligible: ${c.reason}` : null);
  // HR's notes on the amount: the manager's offer-letter limit (D4) when the rules used it, and an amount HR
  // changed by hand ("Amount changed by HR from ₹9,000 to ₹12,000: reason").
  const amountNotes = (c) => [
    c.eligible ? offerLetterNote({ custom: c.custom_amount, cap: c.calc_cap }) : null,
    c.amount_changed_at ? amountChangeNote({ from: c.amount_changed_from, to: c.hr_amount, reason: c.amount_change_reason }) : null,
  ];

  const toRow = (c) => ({
    location: c.unit || '',
    employeeId: c.employee_id,
    name: c.full_name,
    designation: c.designation,
    department: c.department,
    doj: c.doj,
    holder: c.holder,
    relation: relationLabel(c.holder_relation),
    period: c.period,
    policyNumbers: c.numbers,
    insurers: c.insurers,
    coverage: c.sum_insured,
    premiums: c.premiums || [],
    plan: c.has_parents ? 'B' : 'A',
    age: c.basis_age,
    hrAmount: c.hr_amount,
    auditAmount: c.audit_amount,
    auditedOn: isoDay(c.audited_at),
    auditRemarks: remark(c),
    hrRemarks: [c.hr_remarks, ...amountNotes(c)].filter(Boolean).join('; ') || null,
  });
  // The "HR" sheet: the claim's Darwinbox row as typed; when a claim has none (document only), the same
  // columns are filled from the master and the policy copy. Then HR's working columns.
  const toHrRow = (c) => {
    const typed = !!c.darwinbox_row;
    const d = c.darwinbox_row || {};
    const pick = (typed, ours) => (typed !== null && typed !== undefined && typed !== '' ? typed : ours ?? null);
    const datesOf = (list) => (!list?.length ? null : list.length === 1 ? list[0] : list.map((x) => dates.display(x)).join('\n& '));
    const eligible = c.outcome ? c.outcome === 'ELIGIBLE' : c.eligible === true;
    return {
      employeeId: c.employee_id,
      fullName: pick(d.fullName, c.full_name),
      eventDate: pick(d.eventDate, c.claim_date || isoDay(c.created_at)),
      doj: pick(d.doj, c.doj),
      category: pick(d.category, c.category),
      department: pick(d.department, c.department),
      designation: pick(d.designation, c.designation),
      insurer: pick(d.insurer, c.insurers),
      policyNumber: pick(d.policyNumber, c.numbers),
      policyPeriod: pick(d.policyPeriod, datesOf(c.starts)),
      policyEnd: typed ? d.policyEnd ?? null : datesOf(c.ends), // Darwinbox often leaves it empty: kept as typed
      premiums: d.premium ? [d.premium] : c.claimed_premium ? [c.claimed_premium] : c.premiums || [],
      policyPremiums: c.premiums || [],
      // Not eligible (or rejected): no share in Company share / Actual Premium By Policy Copy, as the client leaves
      // it — the engine still reports the slab share when a gate fails (audit 10-Dec-2026).
      annualShare: eligible && c.status !== 'REJECTED' ? c.annual_share : null,
      alreadyPaid: c.calc_paid,
      eligibleMonths: c.eligible_months,
      hrAmount: c.hr_amount,
      amountChanged: !!c.amount_changed_at, // Company share = the changed amount; no Per Month / Prorata formulas
      plan: c.has_parents ? 'B' : null, // the client writes only "B" here
      dob: c.dob,
      paymentDate: d.paymentDate ?? null,
      coveredMembers: pick(d.coveredMembers, coveredMembers(c.relations)),
      documents: pick(d.documents, c.doc_names),
      signature: d.signature ?? null,
      eventType: d.eventType ?? null,
      formName: d.formName ?? null,
      masterRemarks: c.master_remarks,
      masterStatus: c.insurance_status,
      masterSubStatus: c.insurance_sub_status,
      // The client's two words: "To Pay" or "Call and Check"; the reason goes to Remarks.
      validation: eligible && c.status !== 'REJECTED' ? 'To Pay' : 'Call and Check',
      remarks: [c.hr_remarks, ...(eligible ? amountNotes(c) : []),
        !eligible || c.status === 'REJECTED' ? (c.status === 'REJECTED' ? c.rejection_reason : c.reason) : null]
        .filter(Boolean).join('; ') || null,
    };
  };
  // Claims of employees with no unit (master imported without one) are grouped under id 0.
  const units = [...new Map(rows.map((r) => [r.unit_id ?? 0, r.unit_id ? { name: r.unit, code: r.unit_code } : null])).entries()];
  const single = req.query.unitId
    ? units[0]?.[1] || (await unitById(Number(req.query.unitId)))
    : units.length === 1 ? units[0][1] : null;
  let groups;
  if (units.length <= 1) {
    // One unit: exactly the client's file — sheets "Audit" and "HR".
    groups = [{ sheetName: 'Audit', hrSheetName: 'HR', unitName: single?.name || 'All units', rows: rows.map(toRow), hrRows: rows.map(toHrRow) }];
  } else {
    // Several units: all of them together first, then each unit's pair (the client keeps one file per unit).
    groups = [{ sheetName: 'All units', hrSheetName: 'HR all units', unitName: 'All units', rows: rows.map(toRow), hrRows: rows.map(toHrRow) }];
    for (const [id, u] of units) {
      const mine = rows.filter((r) => (r.unit_id ?? 0) === id);
      groups.push({
        sheetName: u ? `Audit ${u.code}` : 'Audit (no unit)', hrSheetName: u ? `HR ${u.code}` : 'HR (no unit)',
        unitName: u?.name || 'No unit', rows: mine.map(toRow), hrRows: mine.map(toHrRow),
      });
    }
  }
  const fileUnit = single?.code || null;
  // HR-only workflow (default): no Internal Audit step, so only the HR sheet(s).
  const buffer = await preAuditWorkbook({ orgName: config.reports.orgName, month, groups, auditSheet: !config.workflow.hrOnly });
  await logAction({ actorUserId: req.user.id, action: 'REPORT_EXPORTED', entityType: 'report', entityId: 'pre-audit', details: { month, from, to, rows: rows.length }, req });
  sendXlsx(res, preAuditFileName(month, fileUnit), buffer);
}));

async function unitById(id) {
  if (!id) return null;
  const { rows } = await db.query('SELECT name, code FROM units WHERE id = $1', [id]);
  return rows[0] || null;
}

// GET /api/reports/tracker.xlsx — Insurance Tracker (§4k): company and self insurance.
router.get('/tracker.xlsx', route(async (req, res) => {
  const params = [];
  const scope = unitCondition(req.user, 'e.unit_id', params);
  const { rows: company } = await db.query(
    `SELECT e.employee_id, e.full_name, e.category, e.department, un.name AS unit, cp.*
       FROM company_policies cp JOIN employees e ON e.id = cp.employee_ref LEFT JOIN units un ON un.id = e.unit_id
      WHERE ${scope} ORDER BY cp.end_date NULLS LAST`, params);
  const { rows: self } = await db.query(
    `SELECT e.employee_id, e.full_name, e.category, e.department, un.name AS unit, c.claim_no, c.status, c.hr_amount, c.audit_amount, c.final_amount,
            p.insurer, p.policy_number, p.start_date, p.end_date, p.total_premium
       FROM claims c JOIN employees e ON e.id = c.employee_ref LEFT JOIN units un ON un.id = c.unit_id
       JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
      WHERE ${scope} ORDER BY p.end_date NULLS LAST`, params);
  const today = new Date().toISOString().slice(0, 10);
  const daysLeft = (end) => (end ? dates.daysInclusive(today, end) - 1 : null);
  const buffer = await workbook([
    { name: 'Company insurance', title: 'Insurance tracker — company insurance', totals: ['premium', 'company_contribution', 'employee_contribution'],
      columns: [
        { header: 'Emp ID', key: 'employee_id', width: 10 }, { header: 'Name', key: 'full_name', width: 26 },
        { header: 'Unit', key: 'unit', width: 13 }, { header: 'Category', key: 'category', width: 11 },
        { header: 'Vendor', key: 'vendor', width: 26 }, { header: 'Policy No', key: 'policy_number', width: 24 },
        { header: 'Plan', key: 'plan', width: 6 }, { header: 'Start', key: 'start_date', type: 'date', width: 11 },
        { header: 'End', key: 'end_date', type: 'date', width: 11 }, { header: 'Days to renewal', key: 'days', width: 9 },
        { header: 'Premium', key: 'premium', type: 'money' }, { header: 'Company share', key: 'company_contribution', type: 'money' },
        { header: 'Employee share', key: 'employee_contribution', type: 'money' }, { header: 'EMIs', key: 'emi_count', width: 6 },
      ],
      rows: company.map((r) => ({ ...r, days: daysLeft(r.end_date) })) },
    { name: 'Self insurance', title: 'Insurance tracker — self insurance reimbursements', totals: ['total_premium', 'final_amount'],
      columns: [
        { header: 'Emp ID', key: 'employee_id', width: 10 }, { header: 'Name', key: 'full_name', width: 26 },
        { header: 'Unit', key: 'unit', width: 13 }, { header: 'Claim', key: 'claim_no', width: 15 },
        { header: 'Status', key: 'status', width: 11 }, { header: 'Insurer', key: 'insurer', width: 26 },
        { header: 'Policy No', key: 'policy_number', width: 24 }, { header: 'Start', key: 'start_date', type: 'date', width: 11 },
        { header: 'End', key: 'end_date', type: 'date', width: 11 }, { header: 'Days to renewal', key: 'days', width: 9 },
        { header: 'Premium', key: 'total_premium', type: 'money' }, { header: 'HR amount', key: 'hr_amount', type: 'money' },
        { header: 'Audit amount', key: 'audit_amount', type: 'money' }, { header: 'Final amount', key: 'final_amount', type: 'money' },
      ],
      rows: self.map((r) => ({ ...r, days: daysLeft(r.end_date) })) },
  ]);
  await logAction({ actorUserId: req.user.id, action: 'REPORT_EXPORTED', entityType: 'report', entityId: 'tracker', req });
  sendXlsx(res, `insurance-tracker-${today}.xlsx`, buffer);
}));

// GET /api/reports/emi.xlsx?month=YYYY-MM — salary deductions due in a month (or all).
router.get('/emi.xlsx', route(async (req, res) => {
  const params = [];
  const where = [unitCondition(req.user, 'e.unit_id', params)];
  if (/^\d{4}-\d{2}$/.test(req.query.month || '')) { params.push(`${req.query.month}-01`); where.push(`s.due_month = $${params.length}`); }
  const { rows } = await db.query(
    `SELECT e.employee_id, e.full_name, un.name AS unit, cp.policy_number, s.instalment_no, cp.emi_count, s.due_month, s.amount, s.status
       FROM emi_schedules s JOIN company_policies cp ON cp.id = s.company_policy_id JOIN employees e ON e.id = cp.employee_ref
       LEFT JOIN units un ON un.id = e.unit_id
      WHERE ${where.join(' AND ')} ORDER BY s.due_month, e.employee_id`, params);
  const buffer = await workbook([{ name: 'EMI deductions', title: 'Insurance premium salary deductions', totals: ['amount'],
    columns: [
      { header: 'Payroll month', key: 'due_month', type: 'date', width: 12 }, { header: 'Emp ID', key: 'employee_id', width: 10 },
      { header: 'Name', key: 'full_name', width: 26 }, { header: 'Unit', key: 'unit', width: 13 },
      { header: 'Policy No', key: 'policy_number', width: 24 }, { header: 'Instalment', key: 'inst', width: 10 },
      { header: 'Amount', key: 'amount', type: 'money' }, { header: 'Status', key: 'status', width: 10 },
    ],
    rows: rows.map((r) => ({ ...r, inst: `${r.instalment_no} of ${r.emi_count}` })) }]);
  await logAction({ actorUserId: req.user.id, action: 'REPORT_EXPORTED', entityType: 'report', entityId: 'emi', req });
  sendXlsx(res, `emi-deductions${req.query.month ? `-${req.query.month}` : ''}.xlsx`, buffer);
}));

module.exports = router;
