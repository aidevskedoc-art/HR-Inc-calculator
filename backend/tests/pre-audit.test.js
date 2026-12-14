/** Pre-Audit workbook in the client's layout (no database needed, made-up people only). */
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { COLUMNS, preAuditWorkbook, monthTitle, preAuditFileName, relationLabel } = require('../src/modules/reports/pre-audit-sheet');

// The 23 headers exactly as in the client's "Audit" sheet (their spelling kept on purpose).
const CLIENT_HEADERS = [
  'S.NO', 'MONTH', 'LOCATION', 'ID NO.', 'NAME OF THE EMPLOYEE', 'Designation', 'Department', 'Joining Date',
  'Name of Policy Holder', 'Relation to Staff', 'POLICY PERIOD', 'POLICY NUMBER', 'INSURED COMPANY', 'Policy Coverage',
  'TOTAL PREMIMUM AMOUNT PAID BY EMPLOYEE', 'PLAN A/B', 'AGE', 'EMOPLOYER CONTRIBUTION AS PER HR',
  'EMOPLOYER CONTRIBUTION AS PER AUDIT', 'EXCESS AMOUNT CLAIMED', 'AUDIT ASSOCIATE VERIFICATION DATE', 'REMARKS', 'HR REMARKS',
];

const row = (over) => ({
  location: 'Test Unit', employeeId: 'ZZ9001', name: 'Test Person One', designation: 'Staff Nurse', department: 'Nursing',
  doj: '2020-06-01', holder: 'Test Person One', relation: 'Self', period: '01-Nov-25 to 31-Oct-26', policyNumbers: 'P-0001',
  insurers: 'Sample Insurance Co', coverage: '500000.00', premiums: ['12000.00'], plan: 'A', age: 34,
  hrAmount: '6000.00', auditAmount: null, auditedOn: null, auditRemarks: null, hrRemarks: null, ...over,
});

async function read(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb;
}

test('pre-audit: month title and file name follow the client', () => {
  assert.equal(monthTitle('2026-11'), "NOV'26");
  assert.equal(monthTitle('2027-01'), "JAN'27");
  assert.equal(preAuditFileName('2026-11', 'HTC'), "Reimbursement Pre Audit-Nov'26 (HTC).xlsx");
  assert.equal(preAuditFileName('2026-11', null), "Reimbursement Pre Audit-Nov'26 (All units).xlsx");
  assert.throws(() => monthTitle('2026-13'));
});

test('pre-audit: relation to staff', () => {
  assert.equal(relationLabel(null), 'Self');
  assert.equal(relationLabel('SELF'), 'Self');
  assert.equal(relationLabel('SPOUSE'), 'Spouse');
  assert.equal(relationLabel('FATHER-IN-LAW'), 'Father-in-law');
});

test('pre-audit: same 23 columns, titles, subtotals and formats as the client sheet', async () => {
  assert.deepEqual(COLUMNS.map((c) => c.header), CLIENT_HEADERS);
  const buffer = await preAuditWorkbook({
    orgName: 'Test Hospital', month: '2026-11',
    groups: [{
      sheetName: 'Audit', unitName: 'Test Unit',
      rows: [
        row({}),
        // two policies on one claim, audited lower than HR, holder is the spouse
        row({ employeeId: 'ZZ9002', name: 'Test Person Two', holder: 'Test Spouse', relation: 'Spouse', premiums: ['42345.00', '36198.50'],
          period: '01-Jan-26 to 31-Dec-26&01-Feb-26 to 31-Jan-27', plan: 'B', hrAmount: '15000.00', auditAmount: '9000.00', auditedOn: '2026-11-20',
          auditRemarks: 'Prorated for 7 months' }),
        row({ employeeId: 'ZZ9003', period: null, premiums: [], hrAmount: '0.00', auditRemarks: '=cmd' }),
      ],
    }],
  });
  const wb = await read(buffer);
  const ws = wb.getWorksheet('Audit');
  assert.ok(ws, 'sheet is named "Audit" like the client file');

  // rows 1–2: title bands; row 4: headers
  assert.equal(ws.getCell('A1').value, 'TEST HOSPITAL - TEST UNIT');
  assert.equal(ws.getCell('A2').value, "REIMBURSEMENT DETAILS - NOV'26");
  assert.ok(ws.getCell('N1').isMerged && ws.getCell('N2').isMerged);
  assert.deepEqual(CLIENT_HEADERS.map((_, i) => ws.getRow(4).getCell(i + 1).value), CLIENT_HEADERS);
  assert.equal(ws.getCell('S4').fill.fgColor.argb, 'FF92D050', 'audit column is green');
  assert.equal(ws.views[0].xSplit, 8);
  assert.equal(ws.views[0].ySplit, 4);

  // row 3: SUBTOTALs that follow the filter, with exact results
  assert.equal(ws.getCell('A3').value.formula, 'SUBTOTAL(3,A5:A7)');
  assert.equal(ws.getCell('A3').value.result, 3);
  assert.equal(ws.getCell('O3').value.formula, 'SUBTOTAL(9,O5:O7)');
  assert.equal(ws.getCell('O3').value.result, 12000 + 42345 + 36198.5);
  assert.equal(ws.getCell('R3').value.result, 21000);
  assert.equal(ws.getCell('T3').value.result, 6000);

  // data
  assert.equal(ws.getCell('A5').value.formula, 'ROW()-4');
  const month = ws.getCell('B5');
  assert.equal(month.value.toISOString().slice(0, 10), '2026-11-01');
  assert.equal(month.numFmt, 'mmm/yy');
  assert.equal(ws.getCell('H5').numFmt, 'dd/mmm/yy');
  assert.equal(ws.getCell('J6').value, 'Spouse');
  assert.equal(ws.getCell('O5').value, 12000);
  assert.equal(ws.getCell('O6').value.formula, '42345+36198.5', 'two premiums shown as the client writes them');
  assert.equal(ws.getCell('T6').value.formula, 'IF(S6="","",R6-S6)');
  assert.equal(ws.getCell('T6').value.result, 6000);
  assert.equal(ws.getCell('U6').value.toISOString().slice(0, 10), '2026-11-20');
  assert.equal(ws.getCell('K7').value, '-', 'no period is written as "-"');
  assert.equal(ws.getCell('O7').value, null);
  assert.equal(ws.getCell('V7').value, "'=cmd", 'text that looks like a formula is not run');
  assert.ok(ws.getCell('N5').numFmt.includes('#,##0'));
});

// The 31 headers exactly as in the client's "HR" sheet (tabs, "Pilicy", trailing spaces and the 0.5 kept on purpose).
const CLIENT_HR_HEADERS = [
  'Employee Id', 'Employee Name', 'Event Date', 'Date Of Joining', 'Category', 'Current Department', 'Current Designation',
  '1. Name Of The Insurance Company', '2.\tPolicy Number', '3.\tPolicy Period', 'Pilicy Ending Date', '4.\tTotal Premium Paid',
  0.5, 'Actual Premium By Policy Copy', 'Company share', 'Per Month ', 'Prorata Share ', 'Plan ', 'Age',
  '5.\tDate Of Premium Payment', '6.\tCovered Members', 'DOB', '7. Documents Attached', 'Signature Of Employee', 'Event Type',
  'Form Name', 'Insurance Master Remarks', 'Insurance Master Status', 'Insurance Master Sub Status', 'Remarks for Validation', 'Remarks',
];

const hrRow = (over) => ({
  employeeId: 'ZZ9001', fullName: 'Test Person One', eventDate: '2026-11-05', doj: '2020-06-01', category: 'General',
  department: 'Nursing', designation: 'Staff Nurse', insurer: 'Sample Insurance Co', policyNumber: 'P-0001',
  policyPeriod: '2025-11-01', policyEnd: null, premiums: ['12000.00'], policyPremiums: ['12000.00'],
  annualShare: '6000.00', alreadyPaid: '0.00', eligibleMonths: 12, hrAmount: '6000', plan: null, dob: '1990-03-15',
  paymentDate: '2025-10-30', coveredMembers: 'Self,Spouse', documents: 'ZZ9001_Nov26.pdf', signature: 'Yes',
  eventType: 'Business Workflow', formName: 'Test Form', masterRemarks: null, masterStatus: 'Self Insurance',
  masterSubStatus: 'Self Insurance', validation: 'To Pay', remarks: null, ...over,
});

test('pre-audit: sheet "HR" after "Audit", same 31 columns, formulas and formats as the client sheet', async () => {
  const { HR_COLUMNS } = require('../src/modules/reports/pre-audit-sheet');
  assert.deepEqual(HR_COLUMNS.map((c) => c.header), CLIENT_HR_HEADERS);
  const wb = await read(await preAuditWorkbook({
    orgName: 'Test Hospital', month: '2026-11',
    groups: [{
      sheetName: 'Audit', hrSheetName: 'HR', unitName: 'Test Unit', rows: [row({})],
      hrRows: [
        hrRow({}),
        // two policies; joined after the policy start: 7 of 12 months; parents → plan B
        hrRow({ employeeId: 'ZZ9002', premiums: ['81259.00', '32522.00'], policyPremiums: ['81259.00', '32522.00'],
          policyPeriod: '12/11/2026 & 05-Dec-26', annualShare: '15000.00', eligibleMonths: 7, hrAmount: '8750', plan: 'B' }),
        // full year, 6,000 already paid earlier
        hrRow({ employeeId: 'ZZ9003', annualShare: '15000.00', alreadyPaid: '6000.00', hrAmount: '9000', masterRemarks: '2' }),
        // not eligible: no share, reason in Remarks
        hrRow({ employeeId: 'ZZ9004', annualShare: null, alreadyPaid: null, eligibleMonths: null, hrAmount: '0',
          validation: 'Call and Check', remarks: 'Employee not named in the policy', dob: null }),
      ],
    }],
  }));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Audit', 'HR'], 'two sheets, in the client order');
  const ws = wb.getWorksheet('HR');
  assert.deepEqual(CLIENT_HR_HEADERS.map((_, i) => ws.getRow(1).getCell(i + 1).value), CLIENT_HR_HEADERS);
  assert.equal(ws.getCell('M1').numFmt, '0%', '0.5 shows as 50%');
  assert.equal(ws.getCell('A1').fill.fgColor.theme, 4, 'Darwinbox headers blue');
  assert.equal(ws.getCell('O1').fill.fgColor.argb, 'FF00B050', 'company share green');
  assert.equal(ws.getCell('N1').fill.fgColor.argb, 'FFFFFF00', 'HR columns yellow');
  assert.equal(ws.getCell('A1').font.name, 'Arial');
  assert.equal(ws.views[0].ySplit, 1);

  // row 2: full year, no proration
  assert.equal(ws.getCell('C2').value.toISOString().slice(0, 10), '2026-11-05');
  assert.equal(ws.getCell('C2').numFmt, 'dd/mmm/yyyy');
  assert.equal(ws.getCell('E2').numFmt, '@');
  assert.equal(ws.getCell('L2').value, 12000);
  assert.equal(ws.getCell('M2').value.formula, 'L2/2');
  assert.equal(ws.getCell('M2').value.result, 6000);
  assert.equal(ws.getCell('N2').value, 6000, 'Actual Premium By Policy Copy = the yearly amount allowed, as the client fills it');
  assert.equal(ws.getCell('O2').value, 6000);
  assert.equal(ws.getCell('P2').value, null);
  assert.equal(ws.getCell('Q2').value, null);
  assert.equal(ws.getCell('S2').value.formula, 'DATEDIF(V2,TODAY(),"y")');
  assert.equal(ws.getCell('V2').value.toISOString().slice(0, 10), '1990-03-15');
  assert.equal(ws.getCell('AD2').value, 'To Pay');

  // row 3: two policies and 7 months
  assert.equal(ws.getCell('L3').value.formula, '81259+32522');
  assert.equal(ws.getCell('J3').value, '12/11/2026 & 05-Dec-26', 'two periods stay as typed');
  assert.equal(ws.getCell('N3').value, 15000, 'the slab limit, not the two premiums');
  assert.equal(ws.getCell('O3').value, 15000);
  assert.equal(ws.getCell('P3').value.formula, 'O3/12');
  assert.equal(ws.getCell('Q3').value.formula, 'P3*7');
  assert.equal(ws.getCell('Q3').value.result, 8750);
  assert.equal(ws.getCell('R3').value, 'B');

  // row 4: already paid → "=15000-6000" as the client writes it
  assert.equal(ws.getCell('O4').value.formula, '15000-6000');
  assert.equal(ws.getCell('O4').value.result, 9000);
  assert.equal(ws.getCell('AA4').value, 2);

  // row 5: not eligible
  assert.equal(ws.getCell('N5').value, null, 'no share: empty, as the client leaves it');
  assert.equal(ws.getCell('O5').value, 0);
  assert.equal(ws.getCell('S5').value, null);
  assert.equal(ws.getCell('AD5').value, 'Call and Check');
  assert.equal(ws.getCell('AE5').value, 'Employee not named in the policy');

  // totals under the table, after one empty row: full-year Company share, and the amount to pay
  assert.equal(ws.getCell('A6').value, null);
  assert.equal(ws.getCell('B7').value, 'Total Company share (full year)');
  assert.equal(ws.getCell('O7').value.formula, 'SUM(O2:O5)');
  assert.equal(ws.getCell('O7').value.result, 30000, '6,000 + 15,000 + 9,000 + 0');
  assert.match(ws.getCell('B8').value, /^Total to pay/);
  assert.equal(ws.getCell('Q8').value.formula, 'SUMPRODUCT((AD2:AD5="To Pay")*(Q2:Q5+(Q2:Q5="")*O2:O5))');
  assert.equal(ws.getCell('Q8').value.result, 23750, '6,000 + 8,750 prorated + 9,000; the "Call and Check" row is left out');
  // Read back from the file, the filter is the range text: it ends on row 5, so the totals stay outside it.
  assert.equal(ws.autoFilter, 'A1:AE5', 'totals stay outside the filter range');
});

test('pre-audit: HR-only workflow gives only the HR sheet (no Audit sheet)', async () => {
  const wb = await read(await preAuditWorkbook({
    orgName: 'Test Hospital', month: '2026-11', auditSheet: false,
    groups: [{ sheetName: 'Audit', hrSheetName: 'HR', unitName: 'Test Unit', rows: [row({})], hrRows: [hrRow({})] }],
  }));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['HR']);
  assert.equal(wb.getWorksheet('HR').getCell('A2').value, 'ZZ9001');
  assert.equal(wb.getWorksheet('HR').getCell('AD2').value, 'To Pay');
});

test('pre-audit: an amount HR changed by hand is the company share, with the reason in Remarks', async () => {
  const wb = await read(await preAuditWorkbook({
    orgName: 'Test Hospital', month: '2026-11', auditSheet: false,
    groups: [{
      sheetName: 'Audit', hrSheetName: 'HR', unitName: 'Test Unit', rows: [row({})],
      hrRows: [
        // rules: 7 of 12 months of 15,000 = 8,750; HR changed it to 12,000
        hrRow({ annualShare: '15000.00', eligibleMonths: 7, hrAmount: '12000.00', amountChanged: true,
          remarks: 'Amount changed by HR from ₹8,750 to ₹12,000: Offer letter dated 01-Mar-2024' }),
        // not changed, same facts: the pro-rata formulas stay
        hrRow({ employeeId: 'ZZ9002', annualShare: '15000.00', eligibleMonths: 7, hrAmount: '8750.00' }),
      ],
    }],
  }));
  const ws = wb.getWorksheet('HR');
  assert.equal(ws.getCell('O2').value, 12000, 'company share = the changed amount');
  assert.equal(ws.getCell('P2').value, null, 'no Per Month formula');
  assert.equal(ws.getCell('Q2').value, null, 'no Prorata formula');
  assert.equal(ws.getCell('AD2').value, 'To Pay');
  assert.equal(ws.getCell('AE2').value, 'Amount changed by HR from ₹8,750 to ₹12,000: Offer letter dated 01-Mar-2024');
  assert.equal(ws.getCell('O3').value, 15000);
  assert.equal(ws.getCell('Q3').value.formula, 'P3*7');
});

test('pre-audit: Darwinbox import keeps the row as typed for the HR sheet', () => {
  const { parseDarwinboxClaims } = require('../src/modules/imports/darwinbox-claims');
  const sheets = [{
    name: 'HR',
    rows: [
      ['Employee Id', 'Employee Name', 'Event Date', 'Date Of Joining', 'Category', 'Current Department', 'Current Designation',
        '1. Name Of The Insurance Company', '2.\tPolicy Number', '3.\tPolicy Period', 'Pilicy Ending Date', '4.\tTotal Premium Paid',
        '5.\tDate Of Premium Payment', '6.\tCovered Members', '7. Documents Attached', 'Signature Of Employee', 'Event Type', 'Form Name'],
      ['zz9001', 'Test Person One', 46331, 43983, 'General', 'Nursing', 'Staff Nurse', 'Sample Insurance Co', 'P-0001',
        '12/11/2026\n& 05-Dec-26', null, 24372, 46325, 'Self,Spouse', 'ZZ9001_Nov26.pdf', 'Yes', 'Business Workflow', 'Test Form'],
    ],
  }];
  const parsed = parseDarwinboxClaims(sheets);
  assert.equal(parsed.ok, true);
  const s = parsed.records[0].sheetRow;
  assert.equal(parsed.records[0].employeeId, 'ZZ9001');
  assert.equal(s.eventDate, '2026-11-05');
  assert.equal(s.doj, '2020-06-01');
  assert.equal(s.category, 'General');
  assert.equal(s.policyPeriod, '12/11/2026 & 05-Dec-26', 'not a date: kept as text');
  assert.equal(s.policyEnd, null);
  assert.equal(s.premium, '24372.00');
  assert.equal(s.coveredMembers, 'Self,Spouse');
  assert.equal(s.signature, 'Yes');
  assert.equal(s.eventType, 'Business Workflow');
  assert.equal(s.formName, 'Test Form');
});

test('pre-audit: an empty month still gives a valid sheet', async () => {
  const wb = await read(await preAuditWorkbook({ orgName: 'Test Hospital', month: '2026-11', groups: [{ sheetName: 'Audit', unitName: 'Test Unit', rows: [] }] }));
  const ws = wb.getWorksheet('Audit');
  assert.equal(ws.getCell('A3').value.formula, 'SUBTOTAL(3,A5:A5)'); // Excel recalculates it to 0 on open
  assert.equal(ws.getRow(4).getCell(1).value, 'S.NO');
});
