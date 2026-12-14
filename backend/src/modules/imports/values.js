/** Cleaning helpers for spreadsheet cells, where "Self Insurance" or "NA" sit in number and date columns. */
const dates = require('../engine/dates');
const { Q } = require('../engine/rational');

const PLACEHOLDER = /^(na|n\/a|nil|-+|self insurance|not applicable|0)$/i;

function text(v, max = 255) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * Money: '1,13,781', 24372, '₹ 6,000', 'Rs. 12,345/-', 'INR 500.50' → '113781.00'. Placeholders and text → null.
 * Exact: the decimal text is rounded once with BigInt fractions, never through a float.
 */
function money(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) return null;
    // An Excel number: its shortest decimal text ('24372.5'); exponent forms are not money.
    try { return Q.from(String(v)).toFixed(2); } catch { return null; }
  }
  const s = String(v).replace(/[,₹\s]/g, '').replace(/^(rs\.?|inr)/i, '').replace(/\/[-=]?$/, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Q.from(s).toFixed(2);
}

function integer(v) {
  const m = money(v);
  return m === null ? null : Math.round(Number(m));
}

/** Dates before 1940 are placeholders in the client's sheets (e.g. serial 1). */
function date(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' && PLACEHOLDER.test(v.trim())) return null;
  const iso = dates.toIso(v);
  return iso && iso >= '1940-01-01' && iso <= '2100-12-31' ? iso : null;
}

/** Policy numbers: keep as text (they run to 20 digits); drop trailing punctuation and placeholders. */
function policyNo(v) {
  const s = text(v, 64);
  if (!s || PLACEHOLDER.test(s)) return null;
  return s.replace(/[:;,.\s]+$/, '');
}

function employeeId(v) {
  const s = text(v, 20);
  return s ? s.toUpperCase().replace(/\s+/g, '') : null;
}

module.exports = { text, money, integer, date, policyNo, employeeId, PLACEHOLDER };
