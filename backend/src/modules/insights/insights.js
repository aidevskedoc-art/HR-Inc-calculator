/**
 * "Smart insights" on the dashboard: plain rules over counts and totals (no AI, no names — D12).
 * Pure functions, so they are tested without a database (tests/insights.test.js).
 */
const { Q, formatInr } = require('../engine/rational');

/** Whole-number % change from `previous` to `current` (money strings, exact); null when there is no base. */
function percentChange(current, previous) {
  const prev = Q.from(previous || '0');
  if (prev.isZero()) return null;
  const pct = Q.from(current || '0').sub(prev).div(prev).mul(100).round(0);
  return Number(pct.toFixed(0));
}

const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * stats: {
 *   lowConfidence, needsManual, missingDocsOver14, premiumMismatch, notEligible, ready,
 *   thisMonth: { eligible, claims }, lastMonth: { eligible, claims }
 * }  (counts are integers, amounts are exact strings)
 * Returns the lines to show, most urgent first: { tone: warn|info|ok, icon, text, link }.
 */
function insightLines(stats, { hrOnly = true } = {}) {
  const s = stats || {};
  const lines = [];

  if (s.lowConfidence > 0) {
    lines.push({
      tone: 'warn', icon: 'eye', link: '/claims',
      text: `${s.lowConfidence} ${plural(s.lowConfidence, 'claim was', 'claims were')} read below 80% confidence — check those fields first.`,
    });
  }
  if (s.needsManual > 0) {
    lines.push({
      tone: 'warn', icon: 'pencil', link: '/claims',
      text: `${s.needsManual} ${plural(s.needsManual, 'claim needs', 'claims need')} details typed by hand: the policy file could not be read.`,
    });
  }
  if (s.premiumMismatch > 0) {
    lines.push({
      tone: 'warn', icon: 'circle-alert', link: '/claims',
      text: `${s.premiumMismatch} ${plural(s.premiumMismatch, 'claim has', 'claims have')} a Darwinbox premium that differs from the policy.`,
    });
  }
  if (s.missingDocsOver14 > 0) {
    lines.push({
      tone: 'warn', icon: 'clock', link: '/claims',
      text: `${s.missingDocsOver14} ${plural(s.missingDocsOver14, 'claim has', 'claims have')} waited more than 14 days for the policy file.`,
    });
  }
  if (s.ready > 0) {
    lines.push({
      tone: 'info', icon: hrOnly ? 'check' : 'send', link: '/claims',
      text: `${s.ready} ${plural(s.ready, 'claim is', 'claims are')} calculated and ready ${hrOnly ? 'for HR to confirm' : 'to send to Audit'}.`,
    });
  }
  if (s.notEligible > 0) {
    lines.push({
      tone: 'info', icon: 'info', link: '/claims',
      text: `${s.notEligible} open ${plural(s.notEligible, 'claim is', 'claims are')} not eligible — each claim shows why.`,
    });
  }

  const now = s.thisMonth?.eligible;
  if (now && Q.from(now).gt(0)) {
    const pct = percentChange(now, s.lastMonth?.eligible);
    const trend = pct === null ? '' : pct === 0 ? ' (same as last month)' : ` (${pct > 0 ? '+' : ''}${pct}% vs last month)`;
    lines.push({
      tone: 'ok', icon: 'chart-line', link: '/reports',
      text: `Eligible amount this month: ${formatInr(now, 0)}${trend}.`,
    });
  }

  if (!lines.some((l) => l.tone === 'warn')) {
    lines.unshift({ tone: 'ok', icon: 'circle-check', link: '/claims', text: 'All clear: no claim needs special attention right now.' });
  }
  return lines;
}

/** Fills the months with no claims, oldest first: ['2026-01', …] with { claims: 0, eligible: '0.00' }. */
function fillMonths(rows, endYm, count = 12) {
  const byYm = new Map(rows.map((r) => [r.month, r]));
  const [y, m] = endYm.split('-').map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const r = byYm.get(ym);
    out.push({ month: ym, claims: r ? Number(r.claims) : 0, eligible: r ? Q.from(r.eligible || '0').toFixed(2) : '0.00' });
  }
  return out;
}

/**
 * How much less part-year cover pays than the full year (new joiners, company policy overlap — D3, §4e), so the
 * dashboard's total ties to the HR sheet: "Company share" there is the full year, "Prorata Share" what is paid.
 * rows: [{ annualShare, amount }] — prorated claims only: the rules' yearly share and the claim's amount (exact strings).
 * Returns the exact total as a string with 2 decimals.
 */
function partYearReduction(rows) {
  let total = Q.zero();
  for (const r of rows || []) {
    if (r.annualShare === null || r.annualShare === undefined || r.amount === null || r.amount === undefined) continue;
    const less = Q.from(r.annualShare).sub(Q.from(r.amount));
    if (less.gt(0)) total = total.add(less);
  }
  return total.toFixed(2);
}

module.exports = { insightLines, percentChange, fillMonths, partYearReduction };
