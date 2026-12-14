/**
 * Calendar-date helpers on plain 'YYYY-MM-DD' strings (no time zones, no JS
 * Date shifting). All policy, joining and birth dates use this form.
 */
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function parts(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) throw new Error(`Not a date (expected YYYY-MM-DD): "${iso}"`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function isIsoDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/** '13-Mar-26', '13-Mar-2026', '13/03/2026', '13-03-2026', '2026-03-13', Excel serial 46094 → '2026-03-13'. */
function toIso(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' || /^\d{5}(\.\d+)?$/.test(String(raw))) return fromExcelSerial(Number(raw));
  const s = String(raw).trim();
  if (isIsoDate(s)) return s;
  let m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/.exec(s);
  if (m) return build(m[3], m[2], m[1]);
  m = /^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]*(\d{2,4})$/.exec(s);
  if (m) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()];
    return mon ? build(m[3], mon, m[1]) : null;
  }
  return null;
}

/**
 * Two-digit years: 20xx up to 10 years ahead of this year, otherwise 19xx — policy dates ('05-Dec-26' → 2026) and
 * dates of birth ('15/04/58' → 1958, not 2058, which made a 68-year-old father younger than the mother; audit 10-Dec-2026).
 */
function fullYear(yy, thisYear = new Date().getFullYear()) {
  return 2000 + yy <= thisYear + 10 ? 2000 + yy : 1900 + yy;
}

function build(y, m, d) {
  let year = Number(y);
  if (year < 100) year = fullYear(year);
  const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValid(iso) ? iso : null;
}

function isValid(iso) {
  const { y, m, d } = parts(iso);
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

function daysInMonth(y, m) {
  return [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** Excel stores dates as days since 1899-12-30 (with the 1900 leap-year bug baked in). */
function fromExcelSerial(serial) {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

function toDayNumber(iso) {
  const { y, m, d } = parts(iso);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function addDays(iso, days) {
  return new Date((toDayNumber(iso) + days) * 86400000).toISOString().slice(0, 10);
}

/** Days from a to b, inclusive of both. */
function daysInclusive(a, b) {
  return toDayNumber(b) - toDayNumber(a) + 1;
}

/** Month number for month arithmetic: Jan-2026 and Feb-2026 differ by 1. */
function monthIndex(iso) {
  const { y, m } = parts(iso);
  return y * 12 + (m - 1);
}

/** Same day n months later; a day the month does not have becomes its last day (31-Jan + 1 → 28/29-Feb). */
function addMonths(iso, n) {
  const { y, m, d } = parts(iso);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/**
 * Months of cover from a date to the end of the policy year (both inclusive), as the client counts them
 * (Nov'26 HR sheet, 7 of 8 new joiners): whole months, plus one more when the part month left over is
 * `halfMonthDays` (15) days or more. 0 when `from` is after `end`; never more than 12.
 * Example: 02-May-2026 → 07-Feb-2027 = 9 months + 6 days → 9; 05-Apr-2026 → 21-Jan-2027 = 9 months + 17 days → 10.
 */
function coverMonths(from, end, halfMonthDays = 15) {
  if (from > end) return { months: 0, whole: 0, days: 0 };
  const stop = addDays(end, 1); // the first day after the cover
  let whole = 0;
  while (whole < 12 && addMonths(from, whole + 1) <= stop) whole += 1;
  const days = whole >= 12 ? 0 : toDayNumber(stop) - toDayNumber(addMonths(from, whole));
  return { months: Math.min(12, whole + (days >= halfMonthDays ? 1 : 0)), whole, days };
}

/** Completed years of age on a date. */
function ageOn(dob, onDate) {
  const b = parts(dob);
  const o = parts(onDate);
  let age = o.y - b.y;
  if (o.m < b.m || (o.m === b.m && o.d < b.d)) age -= 1;
  return age;
}

/** Policy tenure in whole years: 365 days → 1, 730 → 2, 1096 → 3. Never less than 1. */
function tenureYears(start, end) {
  return Math.max(1, Math.round(daysInclusive(start, end) / 365.25));
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** '2026-03-13' → '13-Mar-2026' for breakdown text. */
function display(iso) {
  if (!iso) return '—';
  const { y, m, d } = parts(iso);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d).padStart(2, '0')}-${names[m - 1]}-${y}`;
}

function displayMonth(iso) {
  const { y, m } = parts(iso);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}-${y}`;
}

module.exports = {
  toIso, isIsoDate, isValid, fromExcelSerial, addDays, addMonths, coverMonths, daysInclusive, monthIndex, ageOn, tenureYears,
  compare, display, displayMonth, fullYear,
};
