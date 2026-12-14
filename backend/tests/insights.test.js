/** Dashboard "smart insights": plain rules over counts and exact totals (no database needed). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { insightLines, percentChange, fillMonths, partYearReduction } = require('../src/modules/insights/insights');

test('part-year cover: full-year share minus the amount paid, exact, ties the dashboard to the HR sheet', () => {
  // 9 months of a ₹5,059 share → ₹3,794 paid (rounded once); 2 months of ₹6,000 → ₹1,000
  assert.equal(partYearReduction([{ annualShare: '5059.00', amount: '3794.00' }, { annualShare: '6000.00', amount: '1000.00' }]), '6265.00');
  assert.equal(partYearReduction([]), '0.00');
  assert.equal(partYearReduction(null), '0.00');
  // missing values are skipped; an amount above the share (changed elsewhere) never adds a negative
  assert.equal(partYearReduction([{ annualShare: null, amount: '100' }, { annualShare: '6000.00', amount: '6500.00' }]), '0.00');
});

test('percent change is exact and whole', () => {
  assert.equal(percentChange('11500.00', '10000.00'), 15);
  assert.equal(percentChange('9000', '12000'), -25);
  assert.equal(percentChange('10000.50', '10000.50'), 0);
  // 1/3 → 33.33…% rounds to 33; 2/3 → 66.67% rounds to 67
  assert.equal(percentChange('4', '3'), 33);
  assert.equal(percentChange('5', '3'), 67);
  assert.equal(percentChange('500', '0'), null);
  assert.equal(percentChange('500', null), null);
});

test('problems come first, then ready claims, then the month total', () => {
  const lines = insightLines({
    lowConfidence: 4, needsManual: 0, premiumMismatch: 1, missingDocsOver14: 2, notEligible: 3, ready: 9,
    thisMonth: { eligible: '115000.00' }, lastMonth: { eligible: '100000.00' },
  });
  assert.deepEqual(lines.map((l) => l.tone), ['warn', 'warn', 'warn', 'info', 'info', 'ok']);
  assert.match(lines[0].text, /^4 claims were read below 80% confidence/);
  assert.match(lines[1].text, /^1 claim has a Darwinbox premium/);
  assert.match(lines[2].text, /^2 claims have waited more than 14 days/);
  assert.match(lines[3].text, /^9 claims are calculated and ready for HR to confirm\.$/);
  assert.match(lines[4].text, /^3 open claims are not eligible/);
  assert.equal(lines[5].text, 'Eligible amount this month: ₹1,15,000 (+15% vs last month).');
});

test('full workflow wording sends ready claims to Audit', () => {
  const [line] = insightLines({ ready: 1 }, { hrOnly: false });
  assert.equal(line.tone, 'ok'); // "all clear" goes first when there is no warning
  const ready = insightLines({ ready: 1 }, { hrOnly: false }).find((l) => l.tone === 'info');
  assert.equal(ready.text, '1 claim is calculated and ready to send to Audit.');
});

test('nothing to flag → all clear; no month line when nothing is eligible yet', () => {
  const lines = insightLines({ thisMonth: { eligible: '0.00' }, lastMonth: { eligible: '0.00' } });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'All clear: no claim needs special attention right now.');
  assert.deepEqual(insightLines(null).map((l) => l.tone), ['ok']);
});

test('month total without a previous month shows no percentage', () => {
  const lines = insightLines({ thisMonth: { eligible: '6000' }, lastMonth: { eligible: '0' } });
  assert.equal(lines.at(-1).text, 'Eligible amount this month: ₹6,000.');
});

test('months are filled, oldest first, across a year end, with exact totals', () => {
  const out = fillMonths([{ month: '2026-12', claims: 3, eligible: '15000.5' }, { month: '2026-02', claims: '1', eligible: '6000.00' }], '2027-01', 12);
  assert.equal(out.length, 12);
  assert.equal(out[0].month, '2026-02');
  assert.deepEqual(out[0], { month: '2026-02', claims: 1, eligible: '6000.00' });
  assert.deepEqual(out[10], { month: '2026-12', claims: 3, eligible: '15000.50' });
  assert.deepEqual(out[11], { month: '2027-01', claims: 0, eligible: '0.00' });
});
