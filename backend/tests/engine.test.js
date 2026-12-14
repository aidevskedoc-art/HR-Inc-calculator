/**
 * Calculation engine tests.
 *
 * "Audit row" cases are rows from the client's Nov-2026 HTC Pre-Audit sheet,
 * anonymised to amounts, dates and ages only. Expected values are the
 * "as per Audit" column rounded to the rupee (decision D5). Where the agreed
 * decisions differ from that sheet, the test says so.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateClaim } = require('../src/modules/engine/calculate');
const { MEDICLAIM_POLICY_V1 } = require('../src/modules/engine/default-rules');
const { Q, formatInr } = require('../src/modules/engine/rational');
const dates = require('../src/modules/engine/dates');
const { nameMatchScore } = require('../src/modules/engine/names');

const NAME = 'Test Employee';

function claim({ premium, start, end, selfAge, parentAge, custom, paid, doj, companyEnd, status = 'Active',
  category = 'General', holder = NAME, extraPolicies = [] }) {
  const members = [];
  if (selfAge !== undefined) members.push({ name: NAME, relation: 'Self', age: selfAge });
  if (parentAge !== undefined) members.push({ name: 'Parent One', relation: 'Father', age: parentAge });
  return calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { employeeId: 'T0001', fullName: NAME, status, category, doj: doj ?? '2020-01-01', customEligibility: custom ?? null },
    policies: [
      { policyNumber: 'P1', insurer: 'Test Insurer', policyholderName: holder, startDate: start, endDate: end, totalPremium: premium, members },
      ...extraPolicies,
    ],
    companyPolicyEndDate: companyEnd ?? null,
    alreadyPaid: paid ?? null,
  });
}

// ---------------------------------------------------------------- Audit sheet rows
test('Audit row: without parents, 50% below the ₹6,000 cap', () => {
  const r = claim({ premium: '11856', start: '2026-02-25', end: '2027-02-24', selfAge: 28 });
  assert.equal(r.amount, '5928');
  assert.equal(r.eligible, true);
});

test('Audit row: 2-year policy is annualised first (Audit ₹5,265.50 → ₹5,266)', () => {
  const r = claim({ premium: '21062', start: '2025-01-31', end: '2027-01-30', selfAge: 30 });
  assert.equal(r.amount, '5266');
  assert.equal(r.exactAmount, '5265.5000');
});

test('Audit row: half rupee rounds up as HR does (₹5,042.50 → ₹5,043)', () => {
  assert.equal(claim({ premium: '10085', start: '2026-07-15', end: '2027-07-14', selfAge: 35 }).amount, '5043');
  assert.equal(claim({ premium: '10395', start: '2026-09-29', end: '2027-09-28', selfAge: 30 }).amount, '5198');
});

test('Audit row: parents 66+, capped at ₹25,000', () => {
  const r = claim({ premium: '113781', start: '2026-06-25', end: '2027-06-24', parentAge: 68 });
  assert.equal(r.amount, '25000');
  assert.equal(r.coverage, 'WITH_PARENTS');
  const r2 = claim({ premium: '66635', start: '2026-03-13', end: '2027-03-12', selfAge: 57, parentAge: 69 });
  assert.equal(r2.amount, '25000');
});

test('Audit row: parents up to 65, 50% below the ₹15,000 cap (₹12,832.50 → ₹12,833)', () => {
  const r = claim({ premium: '25665', start: '2026-10-08', end: '2027-10-07', selfAge: 27, parentAge: 50 });
  assert.equal(r.amount, '12833');
});

test('Audit row: with parents, the parent slab applies even when the employee is 51+ (D1)', () => {
  const r = claim({ premium: '39060', start: '2026-04-11', end: '2027-04-10', selfAge: 55, parentAge: 55, paid: '6000' });
  assert.equal(r.cap, '15000.00');
  assert.equal(r.amount, '9000'); // ₹15,000 eligibility less ₹6,000 already paid
  // HR sheet "Company share" is written as "=15000-6000", as the client does
  assert.equal(r.annualShare, '15000.00');
  assert.equal(r.alreadyPaid, '6000.00');
});

test('Audit row: 3-year policy, one year per policy year (D7)', () => {
  assert.equal(claim({ premium: '26594', start: '2026-09-17', end: '2029-09-16', selfAge: 31 }).amount, '4432');
  assert.equal(claim({ premium: '58360', start: '2024-09-21', end: '2027-09-20', selfAge: 36 }).amount, '6000');
});

test('Audit row: self + parents policies calculated as one claim (R4/R5)', () => {
  const r = claim({
    premium: '42345', start: '2026-09-23', end: '2027-09-22', selfAge: 34,
    extraPolicies: [{ policyNumber: 'P2', insurer: 'Second', policyholderName: NAME, startDate: '2026-09-23',
      endDate: '2027-09-22', totalPremium: '36198', members: [{ name: 'Parent One', relation: 'Mother', age: 59 }] }],
  });
  assert.equal(r.annualPremium, '78543.00');
  assert.equal(r.amount, '15000');
});

test('dates: two-digit years — policy dates stay 20xx, old dates of birth become 19xx', () => {
  assert.equal(dates.fullYear(26, 2026), 2026);
  assert.equal(dates.fullYear(36, 2026), 2036);
  assert.equal(dates.fullYear(37, 2026), 1937);
  assert.equal(dates.fullYear(58, 2026), 1958);
  assert.equal(dates.toIso('05-Dec-26'), '2026-12-05');
  assert.equal(dates.toIso('15/04/58'), '1958-04-15');
});

test('R12: the same policy attached twice in one claim is not added twice (details to fix, not "not eligible")', () => {
  // a PDF and a scan of policy P1: same number written differently, same premium
  const r = claim({
    premium: '8000', start: '2026-04-01', end: '2027-03-31', selfAge: 30,
    extraPolicies: [{ policyNumber: 'p-1', insurer: 'Test Insurer', policyholderName: NAME, startDate: '2026-04-01',
      endDate: '2027-03-31', totalPremium: '8000', members: [{ name: NAME, relation: 'Self', age: 30 }] }],
  });
  assert.equal(r.eligible, false);
  assert.equal(r.outcome, 'INCOMPLETE');
  assert.ok(r.checks.some((c) => c.key === 'same-policy-twice' && c.status === 'fail'));
  // two different policies are still added together
  const two = claim({
    premium: '8000', start: '2026-04-01', end: '2027-03-31', selfAge: 30,
    extraPolicies: [{ policyNumber: 'P2', insurer: 'Other', policyholderName: NAME, startDate: '2026-04-01',
      endDate: '2027-03-31', totalPremium: '2000', members: [{ name: NAME, relation: 'Self', age: 30 }] }],
  });
  assert.equal(two.amount, '5000');
});

test('Audit row: capped at ₹6,000', () => {
  assert.equal(claim({ premium: '22004', start: '2026-09-25', end: '2027-09-24', selfAge: 45 }).amount, '6000');
  assert.equal(claim({ premium: '40563', start: '2026-08-21', end: '2027-08-20', selfAge: 49 }).amount, '6000');
  assert.equal(claim({ premium: '20700', start: '2026-08-31', end: '2027-08-30', selfAge: 35 }).amount, '6000');
});

test('Audit row: custom eligibility ₹9,580 replaces the cap (D4)', () => {
  assert.equal(claim({ premium: '27831', start: '2026-09-26', end: '2027-09-25', selfAge: 41, custom: '9580' }).amount, '9580');
  // ₹9,580 less ₹6,000 paid in an earlier payroll
  assert.equal(claim({ premium: '26860', start: '2026-05-02', end: '2027-05-01', selfAge: 46, custom: '9580', paid: '6000' }).amount, '3580');
});

test('Audit row: active company policy covers the whole year → ₹0 (§4e)', () => {
  for (const [premium, start, end, companyEnd] of [
    ['10260', '2025-11-05', '2026-11-04', '2027-06-28'],
    ['10000', '2026-04-02', '2027-04-01', '2027-03-29'],
    ['13859', '2026-03-31', '2027-03-30', '2027-03-29'],
  ]) {
    const r = claim({ premium, start, end, selfAge: 40, companyEnd });
    assert.equal(r.amount, '0', `${premium} should be 0`);
    assert.equal(r.eligible, false);
    assert.equal(r.eligibleMonths, 0);
  }
});

// ---------------------------------------------------------------- decisions
test('D3: new joiner, policy Feb-2026, joined May-2026 → 9 months → ₹4,500', () => {
  const r = claim({ premium: '20000', start: '2026-02-01', end: '2027-01-31', selfAge: 30, doj: '2026-05-10' });
  assert.equal(r.eligibleMonths, 9);
  assert.equal(r.amount, '4500');
  // HR sheet: Company share 6,000 → Per Month ÷ 12 → Prorata Share × 9 = 4,500
  assert.equal(r.annualShare, '6000.00');
  assert.equal(r.alreadyPaid, '0.00');
});

// D3 month count as the client's Nov'26 HR sheet counts it (7 of 8 new joiners): months of cover from the joining
// date to the policy-year end, a part month of 15 days or more counting as a month. Made-up dates and premiums.
test('D3 (client count): 9 months + 6 days of cover → 9 months', () => {
  const r = claim({ premium: '10000', start: '2026-02-08', end: '2027-02-07', selfAge: 30, doj: '2026-05-02' });
  assert.equal(r.eligibleMonths, 9);
  assert.equal(r.amount, '3750'); // 5,000 ÷ 12 × 9
});

test('D3 (client count): 9 months + 17 days → 10 months', () => {
  const r = claim({ premium: '20000', start: '2026-01-22', end: '2027-01-21', selfAge: 30, doj: '2026-04-05' });
  assert.equal(r.eligibleMonths, 10);
  assert.equal(r.amount, '5000'); // 6,000 ÷ 12 × 10
});

test('D3 (client count): 11 months + 15 days → the full year', () => {
  const r = claim({ premium: '20000', start: '2026-03-17', end: '2027-03-16', selfAge: 30, doj: '2026-04-02' });
  assert.equal(r.eligibleMonths, 12);
  assert.equal(r.amount, '6000');
  assert.match(r.steps.find((s) => s.key === 'proration').detail, /15 days or more count as a month/);
});

test('D3 (client count): joined in the first month with under 15 days left in it → 11 months', () => {
  const r = claim({ premium: '20000', start: '2026-04-01', end: '2027-03-31', selfAge: 30, doj: '2026-04-20' });
  assert.equal(r.eligibleMonths, 11);
  assert.equal(r.amount, '5500');
});

test('D3: a rule set asking for CALENDAR_MONTH keeps the first count (joining month → policy end month)', () => {
  const ruleSet = { ...MEDICLAIM_POLICY_V1, settings: { ...MEDICLAIM_POLICY_V1.settings, newJoinerMonthCount: 'CALENDAR_MONTH' } };
  const r = calculateClaim({
    ruleSet,
    employee: { employeeId: 'T0001', fullName: NAME, status: 'Active', category: 'General', doj: '2026-04-05' },
    policies: [{ policyNumber: 'P1', insurer: 'Test Insurer', policyholderName: NAME, startDate: '2026-01-22', endDate: '2027-01-21',
      totalPremium: '20000', members: [{ name: NAME, relation: 'Self', age: 30 }] }],
  });
  assert.equal(r.eligibleMonths, 9);
  assert.equal(r.amount, '4500');
});

test('dates: months of cover and month-end days', () => {
  const dates = require('../src/modules/engine/dates');
  assert.equal(dates.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(dates.addMonths('2027-12-15', 2), '2028-02-15');
  assert.deepEqual(dates.coverMonths('2026-05-10', '2027-01-31'), { months: 9, whole: 8, days: 22 });
  assert.deepEqual(dates.coverMonths('2026-04-01', '2027-03-31'), { months: 12, whole: 12, days: 0 });
  assert.equal(dates.coverMonths('2027-04-01', '2027-03-31').months, 0);
});

test('D3: joining before the policy start → no proration', () => {
  const r = claim({ premium: '20000', start: '2026-02-01', end: '2027-01-31', selfAge: 30, doj: '2025-12-01' });
  assert.equal(r.eligibleMonths, 12);
  assert.equal(r.amount, '6000');
});

test('Company → self move: company policy ends mid-year → months after it only', () => {
  // Self policy Apr-2026; company policy ends Jun-2026 → Jul..Mar = 9 months of ₹6,000
  const r = claim({ premium: '20000', start: '2026-04-01', end: '2027-03-31', selfAge: 30, companyEnd: '2026-06-30' });
  assert.equal(r.eligibleMonths, 9);
  assert.equal(r.amount, '4500');
});

test('Slab: employee 51+ without parents → ₹9,000 cap', () => {
  assert.equal(claim({ premium: '30000', start: '2026-04-01', end: '2027-03-31', selfAge: 55 }).amount, '9000');
});

test('Custom amount lower than the slab never reduces eligibility', () => {
  const r = claim({ premium: '60000', start: '2026-04-01', end: '2027-03-31', selfAge: 40, parentAge: 70, custom: '9580' });
  assert.equal(r.amount, '25000');
});

test('R3: employee not named in the policy → not eligible', () => {
  const r = calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { fullName: 'Ravi Kumar', status: 'Active', doj: '2020-01-01' },
    policies: [{ policyholderName: 'Suresh Babu', startDate: '2026-04-01', endDate: '2027-03-31', totalPremium: '20000',
      members: [{ name: 'Suresh Babu', relation: 'Self', age: 40 }] }],
  });
  assert.equal(r.eligible, false);
  assert.equal(r.amount, '0');
  assert.equal(r.outcome, 'NOT_ELIGIBLE');
  assert.equal(r.reason, 'Employee not named in the policy');
  const e = r.explanations[0];
  assert.equal(e.code, 'NOT_NAMED');
  assert.match(e.why, /"Ravi Kumar" is not the policyholder \(the policyholder is "Suresh Babu"\)/);
  assert.match(e.rule, /own name must be in the policy/);
});

test('R1: inactive employee → not eligible', () => {
  const r = claim({ premium: '20000', start: '2026-04-01', end: '2027-03-31', selfAge: 30, status: 'Resigned' });
  assert.equal(r.eligible, false);
  assert.equal(r.outcome, 'NOT_ELIGIBLE');
  assert.equal(r.reason, 'Employee status Resigned: not on-roll');
  assert.match(r.explanations[0].why, /shows this employee as "Resigned"/);
});

test('R12: duplicate → not eligible', () => {
  const r = calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { fullName: NAME, status: 'Active', doj: '2020-01-01' },
    policies: [{ policyholderName: NAME, startDate: '2026-04-01', endDate: '2027-03-31', totalPremium: '20000',
      members: [{ name: NAME, relation: 'Self', age: 30 }] }],
    duplicate: { isDuplicate: true, reason: 'Same policy and year is already in claim CLM-2026-00007 (in audit)' },
  });
  assert.equal(r.eligible, false);
  assert.equal(r.reason, 'Already claimed in CLM-2026-00007');
  assert.match(r.explanations[0].why, /already in claim CLM-2026-00007 \(in audit\)\. Each policy year is paid only once\./);
});

test('Missing premium is reported, not guessed: "cannot calculate yet", not "not eligible"', () => {
  const r = claim({ premium: '', start: '2026-04-01', end: '2027-03-31', selfAge: 30 });
  assert.equal(r.eligible, false);
  assert.equal(r.outcome, 'INCOMPLETE');
  assert.equal(r.reason, 'Policy: premium missing');
  assert.match(r.explanations[0].fix, /Policy details/);
});

test('§4e: a company policy that only starts during the year leaves the months before it eligible', () => {
  // Own policy Apr-26..Mar-27, company policy from Oct-26: Apr–Sep (6 months) are the employee's own cover.
  const base = { premium: '20000', start: '2026-04-01', end: '2027-03-31', selfAge: 30 };
  const r = calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { fullName: NAME, status: 'Active', doj: '2020-01-01' },
    policies: [{ policyholderName: NAME, startDate: base.start, endDate: base.end, totalPremium: base.premium,
      members: [{ name: NAME, relation: 'Self', age: base.selfAge }] }],
    companyPolicyStartDate: '2026-10-05',
    companyPolicyEndDate: '2027-10-04',
    companyPolicy: { policyNumber: 'CP-2', vendor: 'Test Vendor', startDate: '2026-10-05', endDate: '2027-10-04' },
  });
  assert.equal(r.eligibleMonths, 6, 'Apr–Sep');
  assert.equal(r.amount, '3000', '₹6,000 cap ÷ 12 × 6');
  assert.ok(r.checks.some((c) => c.key === 'company-policy' && /starts during this year/.test(c.label)));

  // The usual case is unchanged: a company policy running from before the year until 30-Jun-2026 → Jul–Mar.
  const usual = claim({ ...base, companyEnd: '2026-06-30' });
  assert.equal(usual.eligibleMonths, 9);
});

// ---------------------------------------------------------------- explanations for the client
test('Explain: company policy covering the whole year names the dates', () => {
  const r = calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { fullName: NAME, status: 'Active', doj: '2020-01-01' },
    policies: [{ policyholderName: NAME, startDate: '2026-04-02', endDate: '2027-04-01', totalPremium: '10000',
      members: [{ name: NAME, relation: 'Self', age: 40 }] }],
    companyPolicyEndDate: '2027-06-28',
    companyPolicy: { policyNumber: 'CP-1', vendor: 'Test Vendor', endDate: '2027-06-28' },
  });
  assert.equal(r.outcome, 'NOT_ELIGIBLE');
  assert.equal(r.reason, 'Company policy active till 28-Jun-2027');
  const e = r.explanations[0];
  assert.equal(e.code, 'COMPANY_POLICY');
  assert.match(e.why, /\(Test Vendor, CP-1\) covers this employee until 28-Jun-2027/);
  assert.match(e.why, /from 02-Apr-2026 to 01-Apr-2027/);
});

test('Explain: already paid in full says how much and where', () => {
  const r = calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { fullName: NAME, status: 'Active', doj: '2020-01-01' },
    policies: [{ policyholderName: NAME, startDate: '2026-04-01', endDate: '2027-03-31', totalPremium: '20000',
      members: [{ name: NAME, relation: 'Self', age: 30 }] }],
    alreadyPaid: '6000.00',
    alreadyPaidFrom: ['CLM-2026-00003'],
  });
  assert.equal(r.outcome, 'NOT_ELIGIBLE');
  assert.equal(r.reason, 'Already paid ₹6,000 for this policy year');
  assert.match(r.explanations[0].why, /is ₹6,000 and ₹6,000 was already paid \(in claim CLM-2026-00003\)/);
});

test('Explain: every reason has a title, a short line, the facts and a next step; eligible claims have none', () => {
  const cases = [
    claim({ premium: '20000', start: '2026-04-01', end: '2027-03-31', selfAge: 30, status: 'Inactive' }),
    claim({ premium: '20000', start: '2026-04-01', end: '2026-03-01', selfAge: 30 }),
    claim({ premium: '20000', start: '2026-04-01', end: '2027-03-31' }), // no age anywhere
    claim({ premium: '10000', start: '2026-04-02', end: '2027-04-01', selfAge: 40, companyEnd: '2027-06-28' }),
  ];
  for (const r of cases) {
    assert.equal(r.eligible, false);
    assert.ok(r.explanations.length >= 1);
    for (const e of r.explanations) {
      for (const k of ['code', 'kind', 'title', 'short', 'why', 'fix']) assert.ok(e[k], `${e.code} has ${k}`);
      assert.ok(e.short.length <= 60, `short line stays short: ${e.short}`);
    }
  }
  assert.equal(cases[1].outcome, 'INCOMPLETE');
  assert.equal(cases[2].explanations[0].code, 'NO_EMPLOYEE_AGE');
  const ok = claim({ premium: '11856', start: '2026-02-25', end: '2027-02-24', selfAge: 28 });
  assert.equal(ok.outcome, 'ELIGIBLE');
  assert.deepEqual(ok.explanations, []);
  assert.equal(ok.reason, null);
});

test('Every result carries a step-by-step breakdown', () => {
  const r = claim({ premium: '46320', start: '2026-10-15', end: '2027-10-14', selfAge: 36, parentAge: 68 });
  assert.equal(r.amount, '23160');
  assert.deepEqual(r.steps.map((s) => s.key), ['premium', 'annual', 'slab', 'percent', 'lower', 'proration', 'paid', 'round']);
});

// ---------------------------------------------------------------- building blocks
test('Exact money: no floating-point drift', () => {
  assert.equal(Q.from('0.1').add('0.2').toFixed(2), '0.30');
  assert.equal(Q.from('5042.5').round(0).toFixed(0), '5043');
  assert.equal(Q.from('26594').div(3).div(2).toFixed(4), '4432.3333');
  assert.equal(formatInr('113781'), '₹1,13,781.00');
  assert.equal(formatInr(Q.from('1859168.46')), '₹18,59,168.46');
});

test('Dates: client formats and policy tenure', () => {
  assert.equal(dates.toIso('13-Mar-26'), '2026-03-13');
  assert.equal(dates.toIso('09/06/2026'), '2026-06-09');
  assert.equal(dates.toIso('14-July-2026'), '2026-07-14');
  assert.equal(dates.toIso(46094), '2026-03-13');
  assert.equal(dates.tenureYears('2026-02-25', '2027-02-24'), 1);
  assert.equal(dates.tenureYears('2025-01-31', '2027-01-30'), 2);
  assert.equal(dates.tenureYears('2026-09-17', '2029-09-16'), 3);
  assert.equal(dates.ageOn('1991-06-03', '2026-06-09'), 35);
});

test('Names: schedule spellings match the employee', () => {
  assert.equal(nameMatchScore('Dr.N Geeta', 'N GEETA'), 1);
  assert.equal(nameMatchScore('Devi Maale', 'MS DEVI MAALE'), 1);
  assert.equal(nameMatchScore('Kasani Monika Sasi Priya', 'Kasani Monika Sasi Priya(POC4078827)'), 1);
  assert.equal(nameMatchScore('Ravi Kumar', 'Suresh Babu'), 0);
  assert.ok(nameMatchScore('Ravi Teja Kumar', 'Ravi Kumar') >= 0.5);
});

test('Names: one letter apart is only a possible match (HR confirms), never a sure one', () => {
  // short name in the master, fuller spelling on the policy
  assert.equal(nameMatchScore('Ramesh K', 'MR K. RAMESHU'), 0.75);
  assert.equal(nameMatchScore('Ganesh Prasad', 'GANESH PRASADU'), 0.75);
  assert.equal(nameMatchScore('Mahesh', 'MAHESX'), 0.75); // one changed letter
  // short words and two-letter differences stay "no match"
  assert.equal(nameMatchScore('Ravi', 'Ravu'), 0);
  assert.equal(nameMatchScore('Ramesh', 'Rameshwar'), 0);
  // the claim is then eligible with a warning, not refused
  const r = calculateClaim({
    ruleSet: MEDICLAIM_POLICY_V1,
    employee: { fullName: 'Ramesh K', status: 'Active', doj: '2020-01-01' },
    policies: [{ policyholderName: 'MR K. RAMESHU', startDate: '2026-04-01', endDate: '2027-03-31', totalPremium: '20000',
      members: [{ name: 'Kandula Rameshu', relation: 'Self', age: 40 }] }],
  });
  assert.equal(r.eligible, true);
  assert.equal(r.checks.find((c) => c.key === 'name-in-policy').status, 'warn');
});
