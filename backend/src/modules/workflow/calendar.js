/**
 * Payout calendar. Payouts happen in the rule set's payout months (policy §4g: Jan / Apr / Jul / Oct).
 * Pure functions on 'YYYY-MM-DD' strings, so results never shift with the server's time zone.
 */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The next payout month strictly after the month of `today`.
 * @param {string} today        'YYYY-MM-DD'
 * @param {number[]} payoutMonths e.g. [1, 4, 7, 10]
 * @returns {string} 'YYYY-MM-01'
 */
function nextPayoutMonth(today, payoutMonths) {
  const months = [...new Set((payoutMonths || []).map(Number))].filter((m) => m >= 1 && m <= 12).sort((a, b) => a - b);
  if (!months.length) throw new Error('No payout months configured');
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const later = months.find((m) => m > month);
  const y = later ? year : year + 1;
  const m = later ?? months[0];
  return `${y}-${String(m).padStart(2, '0')}-01`;
}

/** 'YYYY-MM-01' → 'Jan 2027' */
function monthLabel(isoMonth) {
  return `${MONTH_NAMES[Number(isoMonth.slice(5, 7)) - 1]} ${isoMonth.slice(0, 4)}`;
}

module.exports = { nextPayoutMonth, monthLabel, MONTH_NAMES };
