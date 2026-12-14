/**
 * Claim assembly: turns database rows into the calculation engine's input,
 * runs the engine and stores the snapshot. Also creates claims when a
 * document arrives for an employee with no open claim.
 */
const db = require('../db');
const { calculateClaim } = require('../modules/engine/calculate');
const { Q } = require('../modules/engine/rational');
const dates = require('../modules/engine/dates');
const { ruleSetFor } = require('./rules.service');

const { OPEN_STATUSES, LOCKED_STATUSES } = require('../modules/workflow/claim-status');

/** SQL SET part that forgets an amount HR changed by hand (the rules' amount applies again). */
const CLEAR_AMOUNT_CHANGE = 'amount_changed_from = NULL, amount_change_reason = NULL, amount_changed_by = NULL, amount_changed_at = NULL';

async function nextClaimNo(client) {
  const { rows } = await client.query(`SELECT nextval('claim_no_seq') AS n`);
  return `CLM-${new Date().getFullYear()}-${String(rows[0].n).padStart(5, '0')}`;
}

/**
 * Takes a policy out of open claims of OTHER employees (it was linked to the wrong person before).
 * A claim left without any policy goes back to "waiting for documents" when it came from Darwinbox,
 * otherwise it is removed. Returns the claim numbers that were removed.
 */
async function detachPolicyFromOtherClaims(client, policyId, employeeId) {
  const { rows: stale } = await client.query(
    `SELECT c.id, c.claim_no, c.darwinbox_ref FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id
      WHERE cp.policy_id = $1 AND c.employee_ref <> $2 AND c.status = ANY($3::text[])`,
    [policyId, employeeId, OPEN_STATUSES]);
  return releasePolicy(client, stale, policyId);
}

/**
 * Takes a policy out of every open claim except `keepClaimId` (combining it into one claim, R4). Each claim it
 * leaves is reset, so its old amount can never be confirmed (audit 10-Dec-2026: it stayed CALCULATED with the
 * amount and no policy, and could be paid together with the claim the policy moved to).
 */
async function detachPolicyFromOpenClaims(client, policyId, keepClaimId) {
  const { rows: stale } = await client.query(
    `SELECT c.id, c.claim_no, c.darwinbox_ref FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id
      WHERE cp.policy_id = $1 AND c.id <> $2 AND c.status = ANY($3::text[])`,
    [policyId, keepClaimId, OPEN_STATUSES]);
  return releasePolicy(client, stale, policyId);
}

/** Removes the policy from each claim: back to Verify (no amount) if policies are left, else waiting / removed. */
async function releasePolicy(client, claims, policyId) {
  const removed = [];
  for (const c of claims) {
    await client.query(`DELETE FROM claim_policies WHERE claim_id = $1 AND policy_id = $2`, [c.id, policyId]);
    const { rows: left } = await client.query(`SELECT count(*)::int AS n FROM claim_policies WHERE claim_id = $1`, [c.id]);
    if (left[0].n) {
      await client.query(`UPDATE claims SET status = 'VERIFY', hr_amount = NULL, ${CLEAR_AMOUNT_CHANGE}, updated_at = now() WHERE id = $1`, [c.id]);
    } else if (c.darwinbox_ref) {
      await client.query(`UPDATE claims SET status = 'UPLOADED', hr_amount = NULL, ${CLEAR_AMOUNT_CHANGE}, updated_at = now() WHERE id = $1`, [c.id]);
    } else {
      await client.query(`DELETE FROM claims WHERE id = $1`, [c.id]);
      removed.push(c.claim_no);
    }
  }
  return removed;
}

/** The claim a document's policy sits in when that claim can no longer change (with Audit, approved, paid). */
async function lockedClaimForDocument(client, documentId) {
  const { rows } = await client.query(
    `SELECT c.id, c.claim_no, c.status FROM claims c
       JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
      WHERE p.document_id = $1 AND c.status = ANY($2::text[]) LIMIT 1`,
    [documentId, LOCKED_STATUSES]);
  return rows[0] || null;
}

/** Attach a freshly read policy to the employee's open claim, or open a new claim. */
async function attachPolicyToClaim(client, { policyId, employee, source, createdBy }) {
  await detachPolicyFromOtherClaims(client, policyId, employee.id);
  const { rows: open } = await client.query(
    `SELECT id FROM claims WHERE employee_ref = $1 AND status = ANY($2::text[]) AND source = $3
      ORDER BY created_at DESC LIMIT 1`,
    [employee.id, OPEN_STATUSES, source],
  );
  let claimId = open[0]?.id;
  if (!claimId) {
    const claimNo = await nextClaimNo(client);
    const { rows } = await client.query(
      `INSERT INTO claims (claim_no, employee_ref, unit_id, source, status, created_by)
       VALUES ($1, $2, $3, $4, 'VERIFY', $5) RETURNING id`,
      [claimNo, employee.id, employee.unit_id ?? null, source, createdBy],
    );
    claimId = rows[0].id;
  }
  await client.query(`INSERT INTO claim_policies (claim_id, policy_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [claimId, policyId]);
  await client.query(
    `UPDATE claims SET status = CASE WHEN status IN ('UPLOADED', 'CALCULATED') THEN 'VERIFY' ELSE status END, updated_at = now() WHERE id = $1`,
    [claimId],
  );
  return claimId;
}

async function loadClaimPolicies(client, claimId) {
  const { rows: policies } = await client.query(
    `SELECT p.* FROM policies p JOIN claim_policies cp ON cp.policy_id = p.id WHERE cp.claim_id = $1 ORDER BY p.start_date NULLS LAST, p.id`,
    [claimId],
  );
  if (!policies.length) return [];
  const { rows: members } = await client.query(
    `SELECT * FROM insured_members WHERE policy_id = ANY($1::int[]) ORDER BY policy_id, sort_order, id`,
    [policies.map((p) => p.id)],
  );
  return policies.map((p) => ({ ...p, members: members.filter((m) => m.policy_id === p.id) }));
}

/** Year N of a policy that starts on `firstStart`: { start, end } ('YYYY-MM-DD'), or null with no start date. */
function policyYearWindow(firstStart, policyYear) {
  const first = firstStart ? String(firstStart).slice(0, 10) : '';
  if (!dates.isIsoDate(first)) return null;
  const start = dates.addMonths(first, 12 * (Math.max(1, Number(policyYear) || 1) - 1));
  return { start, end: dates.addDays(dates.addMonths(start, 12), -1) };
}

/** Days two { start, end } windows share (0 when apart). */
function overlapDays(a, b) {
  const from = a.start > b.start ? a.start : b.start;
  const to = a.end < b.end ? a.end : b.end;
  return to < from ? 0 : dates.daysInclusive(from, to);
}

/** Builds the engine input from the database (also saved as the calculation snapshot). */
async function buildEngineInput(client, claimId) {
  const { rows: claims } = await client.query(`SELECT * FROM claims WHERE id = $1`, [claimId]);
  const claim = claims[0];
  if (!claim) throw Object.assign(new Error('Claim not found'), { status: 404 });
  const { rows: emps } = await client.query(`SELECT * FROM employees WHERE id = $1`, [claim.employee_ref]);
  const e = emps[0];
  const policies = await loadClaimPolicies(client, claimId);

  const starts = policies.map((p) => p.start_date).filter(Boolean).sort();
  const ends = policies.map((p) => p.end_date).filter(Boolean).sort();
  const firstStart = starts[0] || null;
  // This claim's policy year (D7: year N of a multi-year policy).
  const year = policyYearWindow(firstStart, claim.policy_year);

  // D4: the offer-letter limit in force at any time in this policy year (it used to count only when it started on
  // or before the policy start, so a limit HR entered today was ignored for the current policy — audit 10-Dec-2026).
  const { rows: custom } = await client.query(
    `SELECT amount FROM custom_eligibility
      WHERE employee_ref = $1 AND revoked_at IS NULL AND ($2::date IS NULL OR effective_from <= $2::date)
      ORDER BY effective_from DESC LIMIT 1`,
    [e.id, year?.end ?? null],
  );

  // §4e: a company policy that overlaps this policy year limits the eligible months. One with no end date in the
  // master is taken as one year from its start (company policies are yearly), instead of being left out.
  let companyPolicyEndDate = null;
  let companyPolicyStartDate = null;
  let companyPolicy = null;
  if (claim.source === 'SELF' && firstStart) {
    const key = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const ownNumbers = policies.map((p) => key(p.policy_number)).filter(Boolean);
    const { rows: cps } = await client.query(
      `SELECT policy_number, vendor, start_date, end_date IS NULL AS end_assumed,
              COALESCE(end_date, (start_date + interval '1 year' - interval '1 day')::date) AS end_date
         FROM company_policies
        WHERE employee_ref = $1 AND start_date <= $3
          AND COALESCE(end_date, (start_date + interval '1 year' - interval '1 day')::date) >= $2`,
      [e.id, year?.start ?? firstStart, year?.end ?? (ends[ends.length - 1] || firstStart)],
    );
    const overlapping = cps.filter((c) => !ownNumbers.includes(key(c.policy_number)));
    if (overlapping.length) {
      const latest = overlapping.reduce((a, b) => (b.end_date > a.end_date ? b : a));
      companyPolicyEndDate = latest.end_date;
      // Back-to-back company policies count as one stretch of cover: from the earliest start.
      companyPolicyStartDate = overlapping.reduce((a, b) => (b.start_date < a ? b.start_date : a), latest.start_date);
      companyPolicy = { policyNumber: latest.policy_number, vendor: latest.vendor, startDate: companyPolicyStartDate,
        endDate: latest.end_date, endAssumed: latest.end_assumed };
    }
  }

  // Already paid (+ any amount HR entered). Exact money (D5). Two kinds of earlier claims count:
  //  1. the same policy and policy year (policy numbers compared on letters and digits only: "P/123/45" = "P 123 45");
  //  2. another policy of the same employee whose policy year overlaps this one by more than a month — the slab
  //     is per employee per year, so a self policy paid ₹6,000 earlier leaves ₹9,000 of a ₹15,000 parents claim
  //     (client's Nov'26 sheet, rows 22/39/43; audit 10-Dec-2026).
  let alreadyPaid = Q.from(claim.already_paid || 0);
  const alreadyPaidFrom = [];
  const counted = new Set();
  const keyOf = (n) => String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const numbers = [...new Set(policies.map((p) => keyOf(p.policy_number)).filter(Boolean))];
  let duplicate = null;
  if (numbers.length) {
    const { rows: others } = await client.query(
      `SELECT DISTINCT c.id, c.claim_no, c.status, c.final_amount
         FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
        WHERE c.id <> $1 AND c.employee_ref = $2 AND c.policy_year = $3 AND c.status <> 'REJECTED'
          AND regexp_replace(upper(COALESCE(p.policy_number, '')), '[^A-Z0-9]', '', 'g') = ANY($4::text[])`,
      [claimId, e.id, claim.policy_year, numbers],
    );
    for (const o of others) {
      if (['APPROVED', 'PAID'].includes(o.status)) {
        alreadyPaid = alreadyPaid.add(o.final_amount || 0);
        alreadyPaidFrom.push(o.claim_no);
        counted.add(o.id);
      } else {
        duplicate = { isDuplicate: true, reason: `Same policy and year is already in claim ${o.claim_no} (${o.status.toLowerCase().replace('_', ' ')})` };
      }
    }
  }
  if (year) {
    const { rows: paidClaims } = await client.query(
      `SELECT c.id, c.claim_no, c.final_amount, c.policy_year, min(p.start_date)::text AS first_start
         FROM claims c JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
        WHERE c.id <> $1 AND c.employee_ref = $2 AND c.source = $3 AND c.status IN ('APPROVED', 'PAID')
          AND c.final_amount > 0
        GROUP BY c.id`,
      [claimId, e.id, claim.source],
    );
    for (const o of paidClaims) {
      if (counted.has(o.id)) continue;
      const other = policyYearWindow(o.first_start, o.policy_year);
      if (!other || overlapDays(year, other) <= 31) continue;
      alreadyPaid = alreadyPaid.add(o.final_amount);
      alreadyPaidFrom.push(o.claim_no);
      counted.add(o.id);
    }
  }

  const statusWord = { ACTIVE: 'Active', RESIGNED: 'Resigned', ABSCONDED: 'Absconded', INACTIVE: 'Inactive' };
  return {
    claim,
    employeeRow: e,
    ruleDate: firstStart || new Date().toISOString().slice(0, 10),
    input: {
      employee: {
        employeeId: e.employee_id,
        fullName: e.full_name,
        dob: e.dob,
        doj: e.doj,
        category: e.category,
        status: statusWord[e.employment_status] || e.employment_status,
        customEligibility: custom[0]?.amount ?? null,
      },
      policies: policies.map((p) => ({
        id: p.id,
        policyNumber: p.policy_number,
        insurer: p.insurer,
        policyholderName: p.policyholder_name,
        startDate: p.start_date,
        endDate: p.end_date,
        totalPremium: p.total_premium,
        source: p.source,
        members: p.members.map((m) => ({ name: m.name, relation: m.relation, dob: m.dob, age: m.age })),
      })),
      companyPolicyEndDate,
      companyPolicyStartDate,
      companyPolicy,
      alreadyPaid: alreadyPaid.isZero() ? null : alreadyPaid.toFixed(2),
      alreadyPaidFrom,
      duplicate,
      policyYear: claim.policy_year,
    },
  };
}

/** Runs the rules for a claim without storing anything (Confirm checks the stored calculation is still current). */
async function previewCalculation(claimId, client = db) {
  const { input, ruleDate } = await buildEngineInput(client, claimId);
  const ruleSet = await ruleSetFor(ruleDate, client);
  return calculateClaim({ ruleSet, ...input });
}

/**
 * Runs the engine for a claim and stores the result. Returns { calculationId, result, changeCleared }.
 * An amount HR changed by hand is dropped: the new rules' amount applies (changeCleared tells the caller).
 */
async function calculateAndStore(claimId, userId) {
  return db.withTransaction(async (client) => {
    await client.query(`SELECT id FROM claims WHERE id = $1 FOR UPDATE`, [claimId]);
    const { claim, input, ruleDate } = await buildEngineInput(client, claimId);
    const changeCleared = !!claim.amount_changed_at && ['VERIFY', 'CALCULATED'].includes(claim.status)
      ? { amount: claim.hr_amount, from: claim.amount_changed_from, reason: claim.amount_change_reason } : null;
    const ruleSet = await ruleSetFor(ruleDate, client);
    const result = calculateClaim({ ruleSet, ...input });
    const { rows } = await client.query(
      `INSERT INTO calculations (claim_id, rule_set_id, input_snapshot, result, amount, eligible, calculated_by)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7) RETURNING id`,
      [claimId, ruleSet.id, JSON.stringify(input), JSON.stringify(result), result.amount, result.eligible, userId],
    );
    // Details missing (INCOMPLETE): the claim stays "To check" with no amount, so it is never mistaken for
    // "not eligible". Otherwise it is calculated (eligible, or not eligible with the reasons stored).
    const incomplete = result.outcome === 'INCOMPLETE';
    await client.query(
      `UPDATE claims SET hr_amount = $2, status = $3, ${CLEAR_AMOUNT_CHANGE}, updated_at = now()
        WHERE id = $1 AND status IN ('VERIFY', 'CALCULATED')`,
      [claimId, incomplete ? null : result.amount, incomplete ? 'VERIFY' : 'CALCULATED'],
    );
    return { calculationId: rows[0].id, result, changeCleared };
  });
}

module.exports = {
  attachPolicyToClaim, detachPolicyFromOtherClaims, detachPolicyFromOpenClaims, lockedClaimForDocument, buildEngineInput, calculateAndStore,
  previewCalculation,
  loadClaimPolicies, nextClaimNo, OPEN_STATUSES, LOCKED_STATUSES, CLEAR_AMOUNT_CHANGE,
};
