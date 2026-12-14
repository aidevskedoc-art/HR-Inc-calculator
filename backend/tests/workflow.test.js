/** Tests for the workflow helpers: payout calendar and unit scoping (no database needed). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { nextPayoutMonth, monthLabel } = require('../src/modules/workflow/calendar');
const { canSeeUnit, canSeeAllUnits, unitCondition, documentCondition } = require('../src/lib/scope');
const { linkEmployee } = require('../src/modules/documents/link-employee');
const { claimAfterFileRemoved, lockedMessage, claimEffectText } = require('../src/modules/workflow/file-removal');
const { amountChangeBlocked, checkNewAmount, amountChangeNote, offerLetterNote } = require('../src/modules/workflow/amount-change');

const QUARTERS = [1, 4, 7, 10];

test('Payout calendar: next payout month after today (§4g)', () => {
  assert.equal(nextPayoutMonth('2026-12-08', QUARTERS), '2027-01-01');
  assert.equal(nextPayoutMonth('2027-01-15', QUARTERS), '2027-04-01', 'a payout month itself moves on to the next one');
  assert.equal(nextPayoutMonth('2027-03-31', QUARTERS), '2027-04-01');
  assert.equal(nextPayoutMonth('2027-10-01', QUARTERS), '2028-01-01');
});

test('Payout calendar: follows the rule set, not a fixed list', () => {
  assert.equal(nextPayoutMonth('2026-12-08', [6, 12]), '2027-06-01');
  assert.equal(nextPayoutMonth('2026-05-20', [12, 6]), '2026-06-01', 'order and duplicates do not matter');
  assert.throws(() => nextPayoutMonth('2026-05-20', []), /No payout months/);
});

test('Payout calendar: month label', () => {
  assert.equal(monthLabel('2027-01-01'), 'Jan 2027');
  assert.equal(monthLabel('2026-10-01'), 'Oct 2026');
});

test('Unit scope: a user only sees a batch when every unit in it is theirs', () => {
  const hr = { role: 'HR', unitIds: [1, 2] };
  const admin = { role: 'ADMIN', unitIds: [] };
  assert.equal(canSeeAllUnits(hr, [1, 2]), true);
  assert.equal(canSeeAllUnits(hr, [1, 3]), false, 'one foreign unit hides the batch');
  assert.equal(canSeeAllUnits(hr, null), true, 'no unit recorded = visible (records without a unit)');
  assert.equal(canSeeAllUnits(admin, [7, 8]), true);
  assert.equal(canSeeUnit(hr, 3), false);
});

test('Unit scope: SQL condition binds the user units as a parameter', () => {
  const params = [];
  const sql = unitCondition({ role: 'AUDITOR', unitIds: [4] }, 'c.unit_id', params);
  assert.equal(sql, '(c.unit_id IS NULL OR c.unit_id = ANY($1::int[]))');
  assert.deepEqual(params, [[4]]);
  assert.equal(unitCondition({ role: 'ADMIN' }, 'c.unit_id', []), 'TRUE');
});

test('Unit scope: an unlinked document is seen by its uploader and their units, not by every unit', () => {
  const params = ['x'];
  const sql = documentCondition({ id: 9, role: 'HR', unitIds: [4] }, params);
  assert.deepEqual(params, ['x', [4], 9], 'units and user id are bound as parameters after the existing ones');
  assert.match(sql, /d\.employee_ref IS NOT NULL THEN \(e\.unit_id IS NULL OR e\.unit_id = ANY\(\$2::int\[\]\)\)/);
  assert.match(sql, /d\.uploaded_by = \$3::int/);
  assert.match(sql, /uu\.user_id = d\.uploaded_by AND uu\.unit_id = ANY\(\$2::int\[\]\)/);
  assert.equal(documentCondition({ id: 1, role: 'ADMIN' }, []), 'TRUE');
});

test('Auto-link: a file never links to an employee outside the uploader units', async () => {
  const seen = [];
  const fakeDb = { query: async (sql, params) => { seen.push({ sql, params }); return { rows: [] }; } };
  await linkEmployee(fakeDb, { originalName: 'AD7234_Nov26.pdf', parsed: null, searchText: '', unitIds: [2] });
  assert.equal(seen.length, 1);
  assert.match(seen[0].sql, /unit_id IS NULL OR unit_id = ANY\(\$2::int\[\]\)/);
  assert.deepEqual(seen[0].params, [['AD7234'], [2]]);

  seen.length = 0;
  await linkEmployee(fakeDb, { originalName: 'AD7234_Nov26.pdf', parsed: null, searchText: '' });
  assert.doesNotMatch(seen[0].sql, /ANY\(\$2/, 'Admin (unitIds null) links in every unit');
  assert.deepEqual(seen[0].params, [['AD7234']]);
});

test('Delete a file: refused once the claim is with Audit, confirmed or paid', () => {
  for (const status of ['IN_AUDIT', 'APPROVED', 'PAID']) {
    assert.equal(claimAfterFileRemoved({ status, darwinboxRef: 'DB-1', policiesLeft: 2, hasRecoveries: false }), 'LOCKED', status);
  }
  assert.equal(lockedMessage('CLM-2026-00012', 'IN_AUDIT'),
    'This file belongs to claim CLM-2026-00012, which is already with Audit. It cannot be deleted.');
  assert.match(lockedMessage('CLM-2026-00012', 'APPROVED'), /already confirmed\./);
  assert.match(lockedMessage('CLM-2026-00012', 'PAID'), /already paid\./);
});

test('Delete a file: other files left in the claim -> back to Verify', () => {
  for (const status of ['UPLOADED', 'VERIFY', 'CALCULATED']) {
    assert.equal(claimAfterFileRemoved({ status, darwinboxRef: null, policiesLeft: 1, hasRecoveries: false }), 'VERIFY', status);
  }
  assert.equal(claimAfterFileRemoved({ status: 'CALCULATED', darwinboxRef: 'DB-7', policiesLeft: 3, hasRecoveries: false }), 'VERIFY');
});

test('Delete a file: last file of a Darwinbox claim -> waiting for documents again', () => {
  assert.equal(claimAfterFileRemoved({ status: 'CALCULATED', darwinboxRef: 'DB-7', policiesLeft: 0, hasRecoveries: false }), 'WAITING');
  assert.equal(claimAfterFileRemoved({ status: 'VERIFY', darwinboxRef: 'DB-7', policiesLeft: 0, hasRecoveries: false }), 'WAITING');
});

test('Delete a file: last file of a claim the app opened for it -> the claim is removed', () => {
  assert.equal(claimAfterFileRemoved({ status: 'VERIFY', darwinboxRef: null, policiesLeft: 0, hasRecoveries: false }), 'REMOVE');
  assert.equal(claimAfterFileRemoved({ status: 'CALCULATED', darwinboxRef: '', policiesLeft: 0, hasRecoveries: false }), 'REMOVE');
  // A claim with a recovery on it is never removed (the recovery keeps pointing at it).
  assert.equal(claimAfterFileRemoved({ status: 'VERIFY', darwinboxRef: null, policiesLeft: 0, hasRecoveries: true }), 'WAITING');
});

test('Delete a file: a rejected (closed) claim keeps its record', () => {
  assert.equal(claimAfterFileRemoved({ status: 'REJECTED', darwinboxRef: null, policiesLeft: 0, hasRecoveries: false }), 'KEEP');
  assert.equal(claimAfterFileRemoved({ status: 'REJECTED', darwinboxRef: 'DB-2', policiesLeft: 1, hasRecoveries: false }), 'KEEP');
});

test('Delete a file: what HR is told about each claim', () => {
  assert.equal(claimEffectText({ claimNo: 'CLM-2026-00003', effect: 'VERIFY' }), 'CLM-2026-00003 went back to Verify.');
  assert.equal(claimEffectText({ claimNo: 'CLM-2026-00003', effect: 'WAITING' }), 'CLM-2026-00003 is waiting for documents again.');
  assert.equal(claimEffectText({ claimNo: 'CLM-2026-00003', effect: 'REMOVE' }), 'CLM-2026-00003 was removed (it had no other file).');
  assert.equal(claimEffectText({ claimNo: 'CLM-2026-00003', effect: 'KEEP' }), '');
});

test('Change amount by hand: only a calculated, eligible claim that is not yet confirmed', () => {
  assert.equal(amountChangeBlocked({ status: 'CALCULATED', eligible: true }), null);
  assert.match(amountChangeBlocked({ status: 'VERIFY', eligible: true }), /Calculate the claim first/);
  assert.match(amountChangeBlocked({ status: 'UPLOADED', eligible: false }), /Calculate the claim first/);
  assert.match(amountChangeBlocked({ status: 'CALCULATED', eligible: false }), /not eligible/);
  for (const status of ['IN_AUDIT', 'APPROVED', 'PAID', 'REJECTED']) {
    assert.match(amountChangeBlocked({ status, eligible: true }), /can no longer be changed/, status);
  }
});

test('Change amount by hand: the new amount is checked exactly', () => {
  assert.deepEqual(checkNewAmount({ amount: '12000', rulesAmount: '9000', premium: '30000.00' }), { amount: '12000.00' });
  assert.deepEqual(checkNewAmount({ amount: '₹12,000', rulesAmount: '9000', premium: '30000.00' }), { amount: '12000.00' }, 'commas and ₹ allowed');
  assert.deepEqual(checkNewAmount({ amount: 30000, rulesAmount: '9000', premium: '30000.00' }), { amount: '30000.00' }, 'up to the premium');
  assert.match(checkNewAmount({ amount: '30001', rulesAmount: '9000', premium: '30000.00' }).error, /more than the premium paid \(₹30,000\)/);
  assert.match(checkNewAmount({ amount: '13568', rulesAmount: '6000', premium: '13567.50' }).error, /₹13,567\.50/, 'paise shown when there are any');
  assert.match(checkNewAmount({ amount: '0', rulesAmount: '9000', premium: '30000' }).error, /more than ₹0/);
  assert.match(checkNewAmount({ amount: '12000.50', rulesAmount: '9000', premium: '30000' }).error, /whole rupees/);
  assert.match(checkNewAmount({ amount: '-5', rulesAmount: '9000', premium: '30000' }).error, /whole rupees/);
  assert.match(checkNewAmount({ amount: '', rulesAmount: '9000', premium: '30000' }).error, /whole rupees/);
  assert.match(checkNewAmount({ amount: '9000', rulesAmount: '9000.00', premium: '30000' }).error, /same as the rules' amount \(₹9,000\)\. Nothing to change/);
  assert.match(checkNewAmount({ amount: '9000', rulesAmount: '9000.00', premium: '30000', changedAlready: true }).error, /Use the rules' amount/);
  assert.deepEqual(checkNewAmount({ amount: '5000', rulesAmount: '9000', premium: null }), { amount: '5000.00' }, 'no premium known: no upper check');
});

test('Change amount by hand: notes for the Excel and the history', () => {
  assert.equal(amountChangeNote({ from: '9000.00', to: '12000.00', reason: 'Offer letter dated 01-Mar-2024' }),
    'Amount changed by HR from ₹9,000 to ₹12,000: Offer letter dated 01-Mar-2024');
  assert.equal(amountChangeNote({ from: null, to: '12000.00', reason: null }), 'Amount changed by HR to ₹12,000');
  // D4: the manager's offer-letter amount is noted only when it was the limit the rules used
  assert.equal(offerLetterNote({ custom: '20000.00', cap: '20000.00' }), 'Offer letter limit ₹20,000');
  assert.equal(offerLetterNote({ custom: '5000.00', cap: '6000.00' }), null, 'slab was higher: the slab applied');
  assert.equal(offerLetterNote({ custom: null, cap: '6000.00' }), null);
  assert.equal(offerLetterNote({ custom: '20000', cap: null }), null);
});
