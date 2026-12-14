/**
 * Reimbursement calculation engine (PROJECT-PLAN §6).
 *
 * Pure function: same input → same output, no database, no clock. Every step
 * is recorded so HR and Audit see exactly how the amount was reached, and the
 * whole result is stored as a snapshot with the rule-set version.
 *
 * Money is exact (BigInt fractions) and rounded once at the end (D5).
 */
const { Q, formatInr } = require('./rational');
const dates = require('./dates');
const { nameMatchScore } = require('./names');
const { explain, shortReason } = require('./explain');

const STATUS = { PASS: 'pass', WARN: 'warn', FAIL: 'fail' };

/**
 * @param {object} input
 * @param {object} input.ruleSet   { code, name, settings, slabs } (see default-rules.js)
 * @param {object} input.employee  { employeeId, fullName, dob, doj, category, status, customEligibility }
 * @param {Array}  input.policies  [{ policyNumber, insurer, policyholderName, startDate, endDate, totalPremium,
 *                                    source: 'SELF'|'COMPANY', members: [{ name, relation, dob, age }] }]
 *                                 Several policies (e.g. self + parents) are calculated as one claim (R4/R5).
 * @param {string} [input.companyPolicyEndDate]  end date of a company policy that overlaps this one (R10)
 * @param {string} [input.companyPolicyStartDate] its start date: only matters when it starts during this policy year
 * @param {string} [input.alreadyPaid]           amount already reimbursed for this policy year
 * @param {object} [input.duplicate]             { isDuplicate, reason } from the duplicate checks (R12)
 * @param {number} [input.policyYear]            which year of a multi-year policy (1 = first)
 * @param {object} [input.companyPolicy]         { policyNumber, vendor, endDate } of that company policy, for the explanation
 * @param {string[]} [input.alreadyPaidFrom]     claim numbers the "already paid" amount came from, for the explanation
 */
function calculateClaim(input) {
  const { ruleSet, employee, policies = [] } = input;
  const settings = ruleSet.settings;
  const checks = [];
  const steps = [];
  const explanations = []; // plain-words reasons when the claim is not eligible or incomplete (explain.js)
  const check = (key, status, label, detail, why) => {
    checks.push({ key, status, label, detail });
    if (why) explanations.push(why);
  };
  const step = (key, label, detail, value) => steps.push({ key, label, detail, value });

  // ---------------------------------------------------------------- validation
  if (!policies.length) {
    check('policies', STATUS.FAIL, 'Policy details present', 'No policy attached to this claim', explain.noPolicy());
    return finish();
  }
  for (const [i, p] of policies.entries()) {
    const label = policies.length > 1 ? `Policy ${i + 1} details complete` : 'Policy details complete';
    const name = policies.length > 1 ? `Policy ${i + 1}` : 'Policy';
    const missing = [];
    if (!dates.isIsoDate(p.startDate)) missing.push('start date');
    if (!dates.isIsoDate(p.endDate)) missing.push('end date');
    if (!isPositive(p.totalPremium)) missing.push('premium');
    if (missing.length) check(`policy-${i}`, STATUS.FAIL, label, `Missing or invalid: ${missing.join(', ')}`, explain.missingFields(name, missing));
    else if (p.endDate < p.startDate) check(`policy-${i}`, STATUS.FAIL, label, 'End date is before start date', explain.badDates(name, p.startDate, p.endDate));
  }
  // R12: one policy counted twice in the same claim would double the premium (a PDF and a scan of it have
  // different bytes, so the file check does not catch it). Policy numbers compared on letters and digits only.
  const seen = new Map();
  for (const p of policies) {
    const key = String(p.policyNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!key) continue;
    if (seen.has(key)) {
      check('same-policy-twice', STATUS.FAIL, 'Each policy attached once', `Policy ${p.policyNumber} is attached twice (R12)`,
        explain.samePolicyTwice(p.policyNumber));
      break;
    }
    seen.set(key, true);
  }
  if (checks.some((c) => c.status === STATUS.FAIL)) return finish();

  // ---------------------------------------------------------------- eligibility gates
  const status = String(employee.status || '').toUpperCase();
  if (status === 'ACTIVE') check('employee-active', STATUS.PASS, 'Full-time on-roll employee', `Status Active · ${employee.category || 'category not set'}`);
  else check('employee-active', STATUS.FAIL, 'Full-time on-roll employee', `Employee status is "${employee.status || 'unknown'}" (R1)`,
    status ? explain.notActive(employee.status) : explain.noStatus());

  const nameResult = bestNameMatch(employee.fullName, policies);
  if (nameResult.score >= 1) {
    check('name-in-policy', STATUS.PASS, 'Employee named in policy', `"${employee.fullName}" found as ${nameResult.where}`);
  } else if (nameResult.score >= 0.5) {
    check('name-in-policy', STATUS.WARN, 'Employee named in policy', `Possible match "${nameResult.name}" (${nameResult.where}). HR to confirm (R3)`);
  } else {
    const holders = [...new Set(policies.map((p) => p.policyholderName).filter(Boolean))];
    const members = [...new Set(policies.flatMap((p) => (p.members || []).map((m) => m.name)).filter(Boolean))];
    check('name-in-policy', STATUS.FAIL, 'Employee named in policy', `"${employee.fullName}" is not the policyholder or an insured member (R3)`,
      explain.notNamed(employee.fullName, holders.join(' & '), members));
  }

  if (input.duplicate?.isDuplicate) {
    check('duplicate', STATUS.FAIL, 'Not a duplicate claim', input.duplicate.reason || 'Already claimed (R12)', explain.duplicate(input.duplicate.reason));
  } else check('duplicate', STATUS.PASS, 'Not a duplicate claim', 'File, policy number and period are new');

  const isNursing = String(employee.category || '').toUpperCase() === 'NURSING';

  // ---------------------------------------------------------------- policy year
  const yearIndex = Math.max(1, Number(input.policyYear) || 1);
  const firstStart = policies.map((p) => p.startDate).sort()[0];
  const yearStart = addYears(firstStart, yearIndex - 1);

  // ---------------------------------------------------------------- step 1–2: annual premium
  let annualPremium = Q.zero();
  const premiumParts = [];
  for (const p of policies) {
    const years = dates.tenureYears(p.startDate, p.endDate);
    const total = Q.from(p.totalPremium);
    const annual = total.div(years);
    annualPremium = annualPremium.add(annual);
    premiumParts.push({ p, years, total, annual });
  }
  const totalPaid = premiumParts.reduce((s, x) => s.add(x.total), Q.zero());
  step('premium', 'Total premium paid', premiumParts.length > 1
    ? premiumParts.map((x) => `${formatInr(x.total)} (${x.p.insurer || x.p.policyNumber || 'policy'})`).join(' + ')
    : `From policy schedule · ${settings.premiumBase === 'TOTAL_INCL_GST' ? 'incl. GST' : 'excl. GST'}`, formatInr(totalPaid));
  step('annual', 'Annual premium', premiumParts.map((x) => `${dates.display(x.p.startDate)} → ${dates.display(x.p.endDate)}: ${x.years} year${x.years > 1 ? 's' : ''} → ÷ ${x.years}`).join(' · '), formatInr(annualPremium));
  if (premiumParts.some((x) => x.years > 1)) {
    check('multi-year', STATUS.PASS, 'Multi-year policy', `One year's share is paid per policy year (D7). This is policy year ${yearIndex}.`);
  }

  // ---------------------------------------------------------------- step 3: coverage + age
  const parentSet = new Set(settings.parentRelations.map((r) => r.toUpperCase()));
  const parents = [];
  for (const p of policies) {
    for (const m of p.members || []) {
      const rel = String(m.relation || '').toUpperCase().trim();
      if (parentSet.has(rel)) parents.push({ ...m, relation: rel, policyStart: p.startDate });
    }
  }
  const coverage = parents.length ? 'WITH_PARENTS' : 'WITHOUT_PARENTS';
  if (parents.some((m) => m.relation.includes('LAW'))) {
    check('in-laws', STATUS.WARN, 'Parents-in-law counted as parents', 'Policy §3 says "Parents". Confirm in-laws qualify for the with-parents slab');
  }

  let basisAge = null;
  let basisText = '';
  const ageDate = yearStart;
  if (coverage === 'WITH_PARENTS') {
    const ages = parents.map((m) => ({ m, age: memberAge(m, ageDate) })).filter((x) => x.age !== null);
    if (!ages.length) {
      check('age', STATUS.FAIL, 'Parent age available', 'No date of birth or age for the covered parent(s)', explain.noParentAge());
      return finish();
    }
    const eldest = ages.reduce((a, b) => (b.age > a.age ? b : a));
    basisAge = eldest.age;
    basisText = `With parents · eldest parent (${titleCase(eldest.m.relation)}) age ${basisAge} on ${dates.display(ageDate)}`;
  } else {
    basisAge = employeeAge(employee, policies, ageDate);
    if (basisAge === null) {
      check('age', STATUS.FAIL, 'Employee age available', 'No date of birth for the employee or a "Self" member', explain.noEmployeeAge());
      return finish();
    }
    basisText = `Without parents · employee age ${basisAge} on ${dates.display(ageDate)}`;
  }

  const slab = ruleSet.slabs.find(
    (s) => s.coverage === coverage && basisAge >= s.minAge && (s.maxAge === null || basisAge <= s.maxAge),
  );
  if (!slab) {
    check('slab', STATUS.FAIL, 'Matching slab', `No slab for ${coverage} at age ${basisAge}`, explain.noSlab(coverage, basisAge));
    return finish();
  }
  let cap = Q.from(slab.cap);
  step('slab', 'Coverage & slab', `${basisText} → slab "${slabLabel(slab)}"`, `Cap ${formatInr(cap, 0)}`);

  // Custom eligibility (D4): replaces the slab cap, never below it.
  if (hasValue(employee.customEligibility)) {
    const custom = Q.from(employee.customEligibility);
    const newCap = Q.max(custom, cap);
    step('custom', 'Custom eligibility', `HR-set amount ${formatInr(custom, 0)} for this employee (offer letter)${custom.lt(cap) ? '; policy slab is higher, so the slab applies' : ''}`, `Cap ${formatInr(newCap, 0)}`);
    cap = newCap;
  }

  if (isNursing && coverage === 'WITHOUT_PARENTS') {
    check('nursing', STATUS.WARN, 'Nursing staff', 'Nursing staff are fully covered by the company policy for self, spouse and children (§2c). Confirm this self-policy claim is due');
  }

  // ---------------------------------------------------------------- step 4–5: percent and cap
  const pct = Q.from(settings.contributionPercent);
  const percentAmount = annualPremium.mul(pct).div(100);
  step('percent', `${pct.toFixed(0)}% of annual premium`, `${formatInr(annualPremium)} × ${pct.toFixed(0)}%`, formatInr(percentAmount));
  const capped = Q.min(percentAmount, cap);
  step('lower', 'Lower of the two', `min(${formatInr(percentAmount)}, ${formatInr(cap)})`, formatInr(capped));

  // ---------------------------------------------------------------- step 6: proration
  const startMonth = dates.monthIndex(yearStart);
  const policyYearEnd = dates.addDays(addYears(firstStart, yearIndex), -1);
  let months = 12;
  const reasons = [];
  if (settings.newJoinerProration && employee.doj && employee.doj > yearStart) {
    // D3, as the client counts (Nov'26 HR sheet): months of cover from the joining date to the policy-year end,
    // a part month of 15 days or more counting as a month. 'CALENDAR_MONTH' keeps the first count (joining month →
    // policy end month), for rule sets that ask for it.
    if (settings.newJoinerMonthCount === 'CALENDAR_MONTH') {
      months = Math.min(months, 12 - (dates.monthIndex(employee.doj) - startMonth));
      reasons.push(`joined ${dates.display(employee.doj)} (D3)`);
    } else {
      const cover = dates.coverMonths(employee.doj, policyYearEnd);
      months = Math.min(months, cover.months);
      const part = cover.days ? ` + ${cover.days} day${cover.days === 1 ? '' : 's'}` : '';
      const why = cover.days ? (cover.days >= 15 ? ' (15 days or more count as a month)' : ' (under 15 days: not counted)') : '';
      reasons.push(`joined ${dates.display(employee.doj)}: ${cover.whole} month${cover.whole === 1 ? '' : 's'}${part} of cover to ${dates.display(policyYearEnd)}${why} (D3)`);
    }
  }
  const companyStart = input.companyPolicyStartDate || null;
  const companyFromMidYear = Boolean(companyStart && companyStart > yearStart);
  if (settings.companyToSelfProration && input.companyPolicyEndDate && input.companyPolicyEndDate >= yearStart
      && (!companyStart || companyStart <= policyYearEnd)) {
    // §4e: the months of this policy year the company policy covers are not eligible. The company policy's first
    // and last months count as covered. Usually it ends during the year (company → own policy); when it only
    // starts during the year, the months before it stay eligible.
    const fromMonth = companyFromMidYear ? dates.monthIndex(companyStart) : startMonth;
    const toMonth = Math.min(dates.monthIndex(input.companyPolicyEndDate), startMonth + 11);
    months = Math.min(months, 12 - Math.max(0, toMonth - fromMonth + 1));
    const assumed = input.companyPolicy?.endAssumed ? ' (no end date in the employee master: taken as one year from its start)' : '';
    if (companyFromMidYear) {
      reasons.push(`company policy from ${dates.display(companyStart)} to ${dates.display(input.companyPolicyEndDate)} (§4e)`);
      check('company-policy', STATUS.WARN, 'Company policy starts during this year',
        `Company policy from ${dates.display(companyStart)} to ${dates.display(input.companyPolicyEndDate)}${assumed}. Only the months it does not cover are eligible`
        + (employee.doj && employee.doj > yearStart ? '. The employee also joined during this year: check the months by hand' : ''));
    } else {
      reasons.push(`company policy active until ${dates.display(input.companyPolicyEndDate)} (§4e)`);
      check('company-policy', STATUS.WARN, 'Active company policy', `Company policy active until ${dates.display(input.companyPolicyEndDate)}${assumed}. Only the months after it are eligible`);
    }
  } else {
    check('company-policy', STATUS.PASS, 'No overlapping company policy', 'No active company policy in this period');
  }
  months = Math.min(12, Math.max(0, months));
  const prorated = capped.mul(months).div(12);
  // Why nothing is left, in plain words (shown to HR and the client).
  let zeroWhy = null;
  if (months === 0) {
    const yearEnd = policyYearEnd;
    const companyEnd = input.companyPolicyEndDate;
    zeroWhy = settings.companyToSelfProration && companyEnd && !companyFromMidYear && dates.monthIndex(companyEnd) + 1 >= startMonth + 12
      ? explain.companyCovers({ endDate: companyEnd, policyNumber: input.companyPolicy?.policyNumber, vendor: input.companyPolicy?.vendor, yearStart, yearEnd })
      : explain.joinedAfter({ doj: employee.doj, yearEnd });
  }
  if (months < 12) {
    step('proration', 'Proration', `${reasons.join('; ')} → ${months} of 12 months · ${formatInr(capped)} ÷ 12 × ${months}`, formatInr(prorated));
  } else if (reasons.length) {
    // e.g. joined with 11 months + 15 days of cover left: counts as the full year
    step('proration', 'Proration', `${reasons.join('; ')} → 12 of 12 months: no reduction`, '× 12/12');
  } else {
    step('proration', 'Proration', 'Full policy year: no proration', '× 12/12');
  }

  // ---------------------------------------------------------------- step 7: already paid
  const paid = hasValue(input.alreadyPaid) ? Q.from(input.alreadyPaid) : Q.zero();
  let net = prorated.sub(paid);
  if (net.isNegative()) net = Q.zero();
  step('paid', 'Less already paid', paid.isZero() ? 'No earlier payment for this policy year' : `Paid earlier for this policy year`, `− ${formatInr(paid)}`);

  // ---------------------------------------------------------------- step 8: rounding
  const finalAmount = net.round(0);
  step('round', 'Rounded to the rupee', 'Nearest whole rupee, half up (D5)', formatInr(finalAmount, 0));
  if (!zeroWhy && finalAmount.isZero()) {
    zeroWhy = paid.isZero() ? explain.nothingDue() : explain.alreadyPaid({ due: prorated, paid, fromClaims: input.alreadyPaidFrom });
  }

  return finish({ amount: finalAmount, exact: net, coverage, basisAge, months, annualPremium, cap, share: capped, paid, zeroWhy });

  // ---------------------------------------------------------------- result
  function finish(calc) {
    const blocking = checks.filter((c) => c.status === STATUS.FAIL);
    const eligible = blocking.length === 0 && !!calc && !calc.amount.isZero();
    if (!eligible && !blocking.length && calc) explanations.push(calc.zeroWhy || explain.nothingDue());
    // NOT_ELIGIBLE: the rules say no. INCOMPLETE: details are missing; fix them and calculate again.
    const outcome = eligible ? 'ELIGIBLE' : explanations.some((e) => e.kind === 'NOT_ELIGIBLE') ? 'NOT_ELIGIBLE' : 'INCOMPLETE';
    return {
      engineVersion: 1,
      ruleSet: { code: ruleSet.code, name: ruleSet.name },
      eligible,
      outcome,
      amount: eligible ? calc.amount.toFixed(0) : '0',
      exactAmount: calc ? calc.exact.toFixed(4) : '0.0000',
      reason: eligible ? null : shortReason(explanations),
      explanations: eligible ? [] : explanations,
      coverage: calc?.coverage ?? null,
      basisAge: calc?.basisAge ?? null,
      eligibleMonths: calc?.months ?? null,
      annualPremium: calc ? calc.annualPremium.toFixed(2) : null,
      cap: calc ? calc.cap.toFixed(2) : null,
      // Company share for a full year (lower of percent and cap), before proration and earlier payments:
      // the client's "Company share" column; "Prorata Share" = share ÷ 12 × eligibleMonths.
      annualShare: calc ? calc.share.toFixed(2) : null,
      alreadyPaid: calc ? calc.paid.toFixed(2) : null,
      checks,
      steps,
    };
  }
}

// -------------------------------------------------------------------- helpers
function isPositive(v) {
  try { return hasValue(v) && Q.from(v).gt(0); } catch { return false; }
}
function hasValue(v) {
  return v !== null && v !== undefined && v !== '';
}
function memberAge(m, onDate) {
  if (m.dob && dates.isIsoDate(m.dob)) return dates.ageOn(m.dob, onDate);
  if (Number.isFinite(Number(m.age)) && m.age !== null && m.age !== '') return Number(m.age);
  return null;
}
function employeeAge(employee, policies, onDate) {
  if (employee.dob && dates.isIsoDate(employee.dob)) return dates.ageOn(employee.dob, onDate);
  for (const p of policies) {
    const self = (p.members || []).find((m) => String(m.relation || '').toUpperCase() === 'SELF');
    if (self) {
      const a = memberAge(self, onDate);
      if (a !== null) return a;
    }
  }
  return null;
}
function bestNameMatch(fullName, policies) {
  let best = { score: 0, name: null, where: null };
  for (const p of policies) {
    const candidates = [
      ...(p.policyholderName ? [{ name: p.policyholderName, where: 'policyholder' }] : []),
      ...(p.members || []).map((m, i) => ({ name: m.name, where: `${m.relation || 'member'} (member ${i + 1})` })),
    ];
    for (const c of candidates) {
      const score = nameMatchScore(fullName, c.name);
      if (score > best.score) best = { score, name: c.name, where: c.where };
    }
  }
  return best;
}
function addYears(iso, n) {
  if (!n) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  const day = m === 2 && d === 29 ? 28 : d;
  return `${y + n}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function slabLabel(s) {
  const who = s.ageBasis === 'ELDEST_PARENT' ? 'parent' : 'employee';
  const range = s.maxAge === null ? `${who} ${s.minAge}+` : s.minAge === 0 ? `${who} up to ${s.maxAge}` : `${who} ${s.minAge}–${s.maxAge}`;
  return `${s.coverage === 'WITH_PARENTS' ? 'With parents' : 'Without parents'}, ${range}`;
}
function titleCase(s) {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

module.exports = { calculateClaim, STATUS };
