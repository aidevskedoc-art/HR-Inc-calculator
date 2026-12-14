/**
 * Exit recovery (policy §4a, rule R9, working assumption D8):
 * an employee leaving within N months of the policy start/renewal repays the
 * employer contribution for the months after the exit month:
 *   recovery = contribution ÷ 12 × (12 − months covered up to and including the exit month)
 */
const { Q } = require('./rational');
const dates = require('./dates');

function exitRecovery({ contribution, policyStart, exitDate, withinMonths = 6 }) {
  const startIdx = dates.monthIndex(policyStart);
  const exitIdx = dates.monthIndex(exitDate);
  const monthsServed = exitIdx - startIdx + 1;
  if (exitDate < policyStart || monthsServed > withinMonths) {
    return { applies: false, amount: '0', monthsServed: Math.max(0, monthsServed), monthsRecovered: 0 };
  }
  const monthsRecovered = Math.max(0, 12 - monthsServed);
  const amount = Q.from(contribution).mul(monthsRecovered).div(12).round(0);
  return {
    applies: monthsRecovered > 0,
    amount: amount.toFixed(0),
    monthsServed,
    monthsRecovered,
    explanation: `Left in ${dates.displayMonth(exitDate)}, ${monthsServed} month(s) after the policy start in ${dates.displayMonth(policyStart)} (within ${withinMonths}). Recover ₹${contribution} ÷ 12 × ${monthsRecovered}.`,
  };
}

/** "250" for whole rupees, "250.50" when there are paise. */
function rupees(q) {
  return q.round(0).cmp(q) === 0 ? q.toFixed(0) : q.toFixed(2);
}

/**
 * Splits the employee's share of a company policy into equal monthly
 * deductions (§4b: 4 to 6 instalments). Each instalment is in whole rupees; the last one takes
 * exactly what is left, paise included, so the instalments always add up to the share.
 */
function emiPlan({ employeeShare, count, firstMonth }) {
  const n = Math.max(1, Math.min(12, Number(count) || 4));
  const total = Q.from(Q.from(employeeShare).toFixed(2));
  let each = total.div(n).round(0);
  // Rounding up must never leave the last instalment below zero (e.g. ₹10 in 12 instalments).
  if (each.mul(n - 1).gt(total)) each = each.sub(1);
  const plan = [];
  let allocated = Q.zero();
  const [y, m] = firstMonth.split('-').map(Number);
  for (let i = 0; i < n; i++) {
    const amount = i === n - 1 ? total.sub(allocated) : each;
    allocated = allocated.add(amount);
    const mi = (m - 1) + i;
    const month = `${y + Math.floor(mi / 12)}-${String((mi % 12) + 1).padStart(2, '0')}-01`;
    plan.push({ no: i + 1, month, amount: rupees(amount) });
  }
  return plan;
}

module.exports = { exitRecovery, emiPlan };
