/**
 * HR changes a claim's calculated amount by hand (user, 10-Dec-2026: any HR user or Admin, reason required),
 * for cases the rules cannot cover, e.g. a manager's offer letter. The rules' amount is kept
 * (claims.amount_changed_from and the stored calculation); the claim's HR amount becomes the new one and is
 * what gets confirmed and paid. Calculating again puts the rules' amount back.
 * Money is exact (rational.js); amounts are whole rupees, as every final amount is (D5).
 */
const { Q, formatInr } = require('../engine/rational');

/** ₹12,000 for whole rupees, ₹12,000.50 otherwise. */
function rupees(value) {
  const q = Q.from(value);
  return formatInr(q, q.round(0).cmp(q) === 0 ? 0 : 2);
}

/** Why the amount cannot be changed now, in plain words; null when it can. */
function amountChangeBlocked({ status, eligible }) {
  if (status === 'UPLOADED' || status === 'VERIFY') {
    return 'Calculate the claim first. The amount can be changed once the rules have given one.';
  }
  if (status !== 'CALCULATED') {
    return 'This claim is already confirmed, sent on or closed. Its amount can no longer be changed.';
  }
  if (!eligible) {
    return 'The rules found this claim not eligible, so there is no amount to change. Fix the details (or the '
      + "employee's offer-letter amount) and calculate again, or close the claim as not eligible.";
  }
  return null;
}

/**
 * Checks the amount HR typed. Returns { amount: '12000.00' } or { error }.
 * premium: total premium of the claim's policies (the amount can never be more); rulesAmount: the engine's.
 */
function checkNewAmount({ amount, rulesAmount, premium, changedAlready = false }) {
  const text = String(amount ?? '').replace(/[,\s₹]/g, '');
  if (!/^\d+$/.test(text)) return { error: 'Enter the amount in whole rupees, for example 12000.' };
  const q = Q.from(text);
  if (q.isZero()) return { error: 'The amount must be more than ₹0. To pay nothing, reject the claim instead.' };
  if (premium !== null && premium !== undefined && premium !== '' && q.gt(premium)) {
    return { error: `The amount cannot be more than the premium paid (${rupees(premium)}).` };
  }
  if (rulesAmount !== null && rulesAmount !== undefined && rulesAmount !== '' && q.cmp(rulesAmount) === 0) {
    return {
      error: `This is the same as the rules' amount (${rupees(rulesAmount)}).`
        + (changedAlready ? ' Use "Use the rules\' amount" to go back to it.' : ' Nothing to change.'),
    };
  }
  return { amount: q.toFixed(2) };
}

/** For the Excel and the history: "Amount changed by HR from ₹9,000 to ₹12,000: <reason>". */
function amountChangeNote({ from, to, reason }) {
  const has = (v) => v !== null && v !== undefined && v !== '';
  const head = `Amount changed by HR${has(from) ? ` from ${rupees(from)}` : ''}${has(to) ? ` to ${rupees(to)}` : ''}`;
  return reason ? `${head}: ${reason}` : head;
}

/**
 * "Offer letter limit ₹20,000" when the HR-set amount for the employee (D4, managers' offer letter) was the
 * limit the rules used; null when there is none or the policy slab was higher (then the slab applied).
 * custom: the amount in the calculation input; cap: the limit in the result.
 */
function offerLetterNote({ custom, cap }) {
  const has = (v) => v !== null && v !== undefined && v !== '';
  if (!has(custom) || !has(cap)) return null;
  return Q.from(custom).cmp(cap) === 0 ? `Offer letter limit ${rupees(custom)}` : null;
}

module.exports = { amountChangeBlocked, checkNewAmount, amountChangeNote, offerLetterNote, rupees };
