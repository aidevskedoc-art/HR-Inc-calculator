/**
 * Plain-words reasons for a claim that is NOT ELIGIBLE (the hospital's rules say no) or that
 * is INCOMPLETE (details are missing, so it cannot be calculated yet).
 *
 * Written so HR can pass them on to the employee or the client as they are:
 *   title  what the problem is, in a few words
 *   short  one line for lists and the Excel REMARKS column (the client writes ~30 characters there)
 *   why    the facts of this claim and the rule, in full sentences
 *   rule   the hospital policy rule that applies (Policy v1.0), in plain words
 *   fix    what HR can do next
 * No database and no clock: the engine passes in every fact.
 */
const dates = require('./dates');
const { formatInr } = require('./rational');

const RULES = {
  R1: 'Only full-time, on-roll employees get the insurance reimbursement.',
  R3: "The employee's own name must be in the policy, as the policyholder or an insured member.",
  R7: 'New joiners are paid only for the months from their joining month.',
  R10: 'While a company-arranged policy covers the employee, the self policy is not paid; it is paid only for the months after the company policy ends.',
  R12: 'Each policy year is reimbursed only once. Repeat claims are not paid.',
  PAID: 'The hospital pays up to the eligible amount once for each policy year.',
  DATA: 'The amount is worked out from the policy dates, the premium and the ages, so these must be known.',
  RULESET: 'Every claim is calculated with the rule set in force on the policy start date.',
};

const day = (iso) => dates.display(iso);
const money = (q) => formatInr(q, 0);
const list = (words) => (words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);

function make(code, ruleCode, kind, title, short, why, fix) {
  return { code, ruleCode, rule: RULES[ruleCode] || null, kind, title, short, why, fix };
}

const explain = {
  noPolicy: () => make('NO_POLICY', 'DATA', 'INCOMPLETE',
    'No policy document', 'No policy document attached',
    'This claim has no policy attached yet, so there is nothing to check or pay.',
    'Upload the policy file named with the employee ID. It joins this claim by itself; then calculate again.'),

  missingFields: (label, missing) => make('POLICY_INCOMPLETE', 'DATA', 'INCOMPLETE',
    `${label}: details missing`, `${label}: ${list(missing)} missing`,
    `The ${list(missing)} ${missing.length > 1 ? 'are' : 'is'} not filled in, so the amount cannot be worked out.`,
    `Open "Policy details", type the ${list(missing)} from the policy document, save, then calculate again.`),

  samePolicyTwice: (policyNumber) => make('SAME_POLICY_TWICE', 'R12', 'INCOMPLETE',
    'Same policy attached twice', `Policy ${policyNumber} attached twice`,
    `Policy ${policyNumber} is attached to this claim more than once (for example a PDF and a scan of the same policy). Counting it twice would double the premium.`,
    'Remove the extra copy from this claim (Documents), then calculate again.'),

  badDates: (label, start, end) => make('POLICY_DATES', 'DATA', 'INCOMPLETE',
    `${label}: dates are wrong`, `${label}: end date before start date`,
    `The end date (${day(end)}) is before the start date (${day(start)}).`,
    'Correct the dates in "Policy details" from the policy document, then calculate again.'),

  noStatus: () => make('NO_STATUS', 'R1', 'INCOMPLETE',
    'Employee status not known', 'Employee status missing in the master',
    'The employee master has no employment status for this employee, so the on-roll check cannot be done.',
    'Import the employee master with the status filled in, then calculate again.'),

  notActive: (status) => make('NOT_ACTIVE', 'R1', 'NOT_ELIGIBLE',
    'Not an active on-roll employee', `Employee status ${status}: not on-roll`,
    `The employee master shows this employee as "${status}". Only full-time, on-roll employees get the reimbursement.`,
    'If the status is wrong, correct it in the employee master, import it again and calculate again. If it is right, close the claim as not eligible.'),

  notNamed: (fullName, holder, members) => {
    const shown = members.slice(0, 4);
    const more = members.length > shown.length ? ` and ${members.length - shown.length} more` : '';
    return make('NOT_NAMED', 'R3', 'NOT_ELIGIBLE',
      'Employee not named in the policy', 'Employee not named in the policy',
      `"${fullName}" is not the policyholder${holder ? ` (the policyholder is "${holder}")` : ''} and not one of the insured members`
        + `${shown.length ? ` (${shown.join(', ')}${more})` : ''}. The hospital reimburses only a policy that covers the employee.`,
      'If it is the same person with a different spelling, correct the name in "Policy details" and calculate again. A policy that covers only family members is not reimbursed: close the claim as not eligible.');
  },

  duplicate: (detail) => {
    const claimNo = /\bCLM-[A-Z0-9-]+/i.exec(detail || '')?.[0];
    return make('DUPLICATE', 'R12', 'NOT_ELIGIBLE',
      'Already claimed', claimNo ? `Already claimed in ${claimNo}` : 'Duplicate claim',
      `${sentence(detail || 'This policy and year was claimed before')} Each policy year is paid only once.`,
      'Nothing to pay here: close this claim as not eligible. If the other claim is the wrong one, correct that claim instead.');
  },

  noParentAge: () => make('NO_PARENT_AGE', 'DATA', 'INCOMPLETE',
    'Parent age not known', 'Parent age missing',
    "The policy covers a parent, so the amount depends on the eldest parent's age, but no date of birth or age was found for the parent(s).",
    'Type the parent\'s date of birth or age in "Policy details" → Insured members, save, then calculate again.'),

  noEmployeeAge: () => make('NO_EMPLOYEE_AGE', 'DATA', 'INCOMPLETE',
    'Employee age not known', 'Employee age missing',
    'The amount depends on the employee\'s age on the policy start date, but there is no date of birth in the employee master and no "Self" member with an age in the policy.',
    'Add the "Self" member\'s date of birth or age in "Policy details", or the date of birth in the employee master, then calculate again.'),

  noSlab: (coverage, age) => make('NO_SLAB', 'RULESET', 'INCOMPLETE',
    'No rule for this case', `No slab for age ${age}`,
    `The rule set has no amount for a policy ${coverage === 'WITH_PARENTS' ? 'with parents' : 'without parents'} at age ${age}.`,
    'Ask the admin to check the rule set on the Rules page, then calculate again.'),

  companyCovers: ({ endDate, policyNumber, vendor, yearStart, yearEnd }) => make('COMPANY_POLICY', 'R10', 'NOT_ELIGIBLE',
    'Covered by a company policy for the whole year', `Company policy active till ${day(endDate)}`,
    `A company-arranged policy${policyNumber ? ` (${[vendor, policyNumber].filter(Boolean).join(', ')})` : ''} covers this employee until ${day(endDate)}. `
      + `This policy year runs from ${day(yearStart)} to ${day(yearEnd)}, so every month of it is already covered by the hospital.`,
    'Nothing to pay for this policy year: close the claim as not eligible. If the company policy dates are wrong, correct them in the employee master and calculate again.'),

  joinedAfter: ({ doj, yearEnd }) => make('JOINED_AFTER', 'R7', 'NOT_ELIGIBLE',
    'Joined after this policy year', `Joined ${day(doj)}, after the policy year`,
    `The employee joined on ${day(doj)}, after this policy year ended on ${day(yearEnd)}, so no month of it can be paid.`,
    'Check the joining date and the policy year in "Claim settings". If they are right, close the claim as not eligible.'),

  alreadyPaid: ({ due, paid, fromClaims }) => make('ALREADY_PAID', 'PAID', 'NOT_ELIGIBLE',
    'Already paid in full', `Already paid ${money(paid)} for this policy year`,
    `The eligible amount for this policy year is ${money(due)} and ${money(paid)} was already paid`
      + `${fromClaims?.length ? ` (in claim ${list(fromClaims)})` : ''}, so nothing is left to pay.`,
    'If the "Already paid" amount is wrong, correct it in "Claim settings" and calculate again. Otherwise close the claim as not eligible.'),

  nothingDue: () => make('NOTHING_DUE', 'PAID', 'NOT_ELIGIBLE',
    'Nothing to pay', 'No amount payable',
    'The rules give no amount for this policy year.',
    'Open the calculation steps to see where the amount became zero. Close the claim as not eligible if they are right.'),
};

/** One line per reason: "Already claimed in CLM-0007; Employee not named in the policy". */
function shortReason(explanations) {
  return explanations.length ? explanations.map((e) => e.short).join('; ') : null;
}

module.exports = { explain, shortReason, RULES };
