/** Tests for the document, import and recovery building blocks (no database needed). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readGeneric } = require('../src/modules/documents/generic-reader');
const { idFromFileName, idsNearHospital } = require('../src/modules/documents/link-employee');
const { detectFileType, pdfHasActiveContent } = require('../src/modules/documents/file-type');
const { normaliseRelation } = require('../src/modules/documents/relations');
const { exitRecovery, emiPlan } = require('../src/modules/engine/recovery');
const { Q } = require('../src/modules/engine/rational');
const values = require('../src/modules/imports/values');

// A made-up schedule in the New India "Yuva Bharat" layout (no real person's data).
const SAMPLE = `THE NEW INDIA ASSURANCE CO. LTD.
Yuva Bharat Health Policy
Policy Schedule
Policy No 61190461262499999999 Current Policy Period From:04/07/2026 12:00:01 AM
To:03/07/2027 11:59:59 PM
Policyholder Name SAMPLE PERSON ONE Customer ID POC0000001
Policyholder's address Z99999, C/O. YASHODA HOSPITAL,
S.P.ROAD, SECUNDERABAD - 500003
Insured Person's details
1 Sample Person One(POC0000001) 15/04/2001 25 Female SELF NA 5 Lakhs 0 04/07/2025
Total Gross Premium(Without GST) 4486
Total GST 0
Net Premium(With GST) 4486`;

test('generic reader: reads the main fields of an unknown layout', () => {
  const r = readGeneric({ fullText: SAMPLE });
  assert.equal(r.insuranceCompany, 'The New India Assurance Co. Ltd.');
  assert.equal(r.policyNumber, '61190461262499999999');
  assert.equal(r.policyStartDate, '2026-07-04');
  assert.equal(r.policyEndDate, '2027-07-03');
  assert.equal(r.policyholderName, 'SAMPLE PERSON ONE');
  assert.equal(r.totalPremium, 4486);
  assert.equal(r.members.length, 1);
  assert.deepEqual(
    { name: r.members[0].name, dob: r.members[0].dateOfBirth, age: r.members[0].age, rel: r.members[0].relationWithPolicyHolder },
    { name: 'Sample Person One', dob: '2001-04-15', age: 25, rel: 'SELF' },
  );
});

test('linking: employee ID from the Darwinbox file name', () => {
  assert.equal(idFromFileName('AD7234_Nov26.pdf'), 'AD7234');
  assert.equal(idFromFileName('BL9084-Nov26.pdf'), 'BL9084');
  assert.equal(idFromFileName('GA9375.jpg'), 'GA9375');
  assert.equal(idFromFileName('insurance SBI..pdf'), null);
  assert.equal(idFromFileName('YU_POLICYSCHEDULEYU_12153432.PDF'), null);
});

test('linking: employee ID printed next to the hospital address', () => {
  assert.deepEqual(idsNearHospital('N66882, C/O. YASHODA HOSPITAL, NEAR HARI HARA'), ['N66882']);
  assert.deepEqual(idsNearHospital('Z99999 C/O YASHODA HOSPITAL'), ['Z99999']);
  assert.deepEqual(idsNearHospital('H NO 3-41, POLUR, NANDYAL'), []);
});

test('file type is decided by the bytes, not the name', () => {
  // PDF-like strings are assembled from character codes so security scanners don't flag this file.
  const pdfMagic = String.fromCharCode(37, 80, 68, 70, 45); // the 5-byte PDF header
  assert.equal(detectFileType(Buffer.from(`${pdfMagic}1.7\n...`))?.mime, 'application/pdf');
  assert.equal(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0]))?.mime, 'image/jpeg');
  assert.equal(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.mime, 'image/png');
  // Built at runtime so antivirus scanners don't flag this test file itself.
  const exeHeader = Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0x00]), Buffer.from(' not a document')]);
  assert.equal(detectFileType(exeHeader), null);
  const scriptKey = '/' + String.fromCharCode(74, 97, 118, 97, 83, 99, 114, 105, 112, 116);
  assert.equal(pdfHasActiveContent(Buffer.from(`${pdfMagic}1.4 ${scriptKey}`)), true);
  assert.equal(pdfHasActiveContent(Buffer.from(`${pdfMagic}1.4 plain schedule`)), false);
});

test('relations from many insurers map to one vocabulary', () => {
  assert.equal(normaliseRelation('Self'), 'SELF');
  assert.equal(normaliseRelation('Proposer'), 'SELF');
  assert.equal(normaliseRelation('WIFE'), 'SPOUSE');
  assert.equal(normaliseRelation('Father in Law'), 'FATHER-IN-LAW');
  assert.equal(normaliseRelation('mother'), 'MOTHER');
  assert.equal(normaliseRelation('Daughter'), 'CHILD');
  assert.equal(normaliseRelation(''), null);
  assert.equal(normaliseRelation('Grand Father'), 'GRANDPARENT', 'not a parent: no with-parents slab');
  assert.equal(normaliseRelation('GRANDMOTHER'), 'GRANDPARENT');
  assert.equal(normaliseRelation("Spouse's Father"), 'FATHER-IN-LAW', 'not the spouse');
  assert.equal(normaliseRelation('Wife Mother'), 'MOTHER-IN-LAW');
  assert.equal(normaliseRelation('Husband'), 'SPOUSE');
});

test('spreadsheet cells: placeholders are not treated as data', () => {
  assert.equal(values.money('Self Insurance'), null);
  assert.equal(values.money('1,13,781'), '113781.00');
  assert.equal(values.money(24372), '24372.00');
  assert.equal(values.money('Rs. 12,345/-'), '12345.00', 'the "/-" after rupees on receipts');
  assert.equal(values.money('INR 500.50'), '500.50');
  assert.equal(values.money(1.005), '1.01', 'exact half-up, not the float 1.00');
  assert.equal(values.money(1e21), null);
  assert.equal(values.date(1), null); // the master's placeholder serial
  assert.equal(values.date(45985.000011574077), '2025-11-24');
  assert.equal(values.policyNo('61190461252400002827:'), '61190461252400002827');
  assert.equal(values.policyNo('Self Insurance'), null);
  assert.equal(values.employeeId(' ph 1001 '), 'PH1001');
});

test('EMI: employee share split into equal instalments, last one absorbs rounding', () => {
  const plan = emiPlan({ employeeShare: '42640', count: 6, firstMonth: '2026-07-01' });
  assert.equal(plan.length, 6);
  assert.deepEqual(plan.map((p) => p.month), ['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
  assert.equal(plan.reduce((s, p) => s + Number(p.amount), 0), 42640);
  assert.equal(plan[0].amount, '7107');
  assert.equal(plan[5].amount, '7105');
  const wrap = emiPlan({ employeeShare: '1000', count: 4, firstMonth: '2026-11-01' });
  assert.deepEqual(wrap.map((p) => p.month), ['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01']);
});

test('EMI plan: the instalments add up to the share exactly, paise included, never below zero', () => {
  const sum = (plan) => plan.reduce((s, p) => s.add(p.amount), Q.zero()).toFixed(2);
  const paise = emiPlan({ employeeShare: '1000.50', count: 4, firstMonth: '2026-07-01' });
  assert.deepEqual(paise.map((p) => p.amount), ['250', '250', '250', '250.50']);
  assert.equal(sum(paise), '1000.50');

  const small = emiPlan({ employeeShare: '10', count: 12, firstMonth: '2026-07-01' });
  assert.ok(small.every((p) => !Q.from(p.amount).isNegative()), 'no negative instalment');
  assert.equal(sum(small), '10.00');
});

test('exit recovery (D8): within 6 months → recover the remaining months', () => {
  const r = exitRecovery({ contribution: '6000', policyStart: '2026-04-10', exitDate: '2026-06-20', withinMonths: 6 });
  assert.equal(r.applies, true);
  assert.equal(r.monthsServed, 3); // Apr, May, Jun
  assert.equal(r.amount, '4500'); // 6000 / 12 × 9
  const late = exitRecovery({ contribution: '6000', policyStart: '2026-04-10', exitDate: '2026-11-02', withinMonths: 6 });
  assert.equal(late.applies, false);
  assert.equal(late.amount, '0');
});
