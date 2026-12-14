/**
 * Help for HR when a read policy found no employee (pure functions, no database):
 *   - whyNotLinked(): which of the automatic ways failed, in plain words (see link-employee.js);
 *   - searchWords(): words to look the person up in the employee master;
 *   - rankCandidates(): possible employees, best first, each with the reason it is suggested.
 * A suggestion is never linked by itself: HR looks at the policy and presses "Link".
 */
const { nameMatchScore, tokens } = require('../engine/names');

/** Name words of 3+ letters (titles and initials left out), at most 6, for a LIKE search of the master. */
function searchWords(...names) {
  const words = names.flatMap((n) => tokens(n)).filter((t) => t.length >= 3);
  return [...new Set(words)].slice(0, 6);
}

/** The person the policy is for: the "Self" member, else the policyholder. */
function personOf(policy) {
  const self = (policy?.members || []).find((m) => String(m.relation || '').toUpperCase() === 'SELF');
  return {
    name: self?.name || policy?.policyholderName || null,
    dob: self?.dob || null,
    names: [...new Set([self?.name, policy?.policyholderName].filter(Boolean))],
  };
}

/**
 * Possible employees for a policy, best first (at most `limit`).
 * Kept: a name that matches more than half ("Similar name": one shared word of two, like a common surname,
 * is not enough), or the same date of birth with any shared name word.
 * @param {{ id, employee_id, full_name, dob }[]} employees
 * @param {{ names: string[], dob: string|null }} person
 */
function rankCandidates(employees, person, limit = 5) {
  const out = [];
  for (const e of employees) {
    const score = Math.max(0, ...person.names.map((n) => nameMatchScore(e.full_name, n)));
    const sameDob = !!person.dob && e.dob === person.dob;
    if (score <= 0.5 && !(sameDob && score > 0)) continue;
    const reasons = [score >= 1 ? 'Same name' : 'Similar name'];
    if (sameDob) reasons.push('Same date of birth');
    out.push({ employee: e, score, sameDob, reasons, rank: score + (sameDob ? 1 : 0) });
  }
  out.sort((a, b) => b.rank - a.rank || String(a.employee.full_name).localeCompare(String(b.employee.full_name)));
  return out.slice(0, limit);
}

/**
 * Why the automatic linking found nobody, one plain line per way it tried.
 * @param {object} f
 * @param {string|null} f.fileId          employee ID at the start of the file name, if any
 * @param {boolean}     f.fileIdInMaster  that ID is in the employee master (now)
 * @param {string|null} f.personName      Self member / policyholder name as read
 * @param {string|null} f.dob             Self member's date of birth as read
 * @param {number}      f.exactMatches    employees with the same name AND date of birth
 */
function whyNotLinked({ fileId, fileIdInMaster, personName, dob, exactMatches }) {
  const lines = [];
  if (!fileId) lines.push('The file name does not start with an employee ID (like AD7234_Nov26.pdf).');
  else if (fileIdInMaster) lines.push(`${fileId} (from the file name) is in the employee master now. Press "Read again" to link it.`);
  else lines.push(`The file name starts with ${fileId}, but ${fileId} is not in the employee master.`);

  if (!personName) lines.push('No policyholder or "Self" name could be read from the policy.');
  else if (!dob) lines.push('The date of birth of the "Self" person was not read, so name + date of birth could not be checked.');
  else if (exactMatches > 1) lines.push(`${exactMatches} employees have this name and date of birth: choose the right one.`);
  else if (exactMatches === 1) lines.push('One employee has this name and date of birth: check and link below.');
  else lines.push('No employee in the master has this name and date of birth.');
  return lines;
}

module.exports = { searchWords, personOf, rankCandidates, whyNotLinked };
