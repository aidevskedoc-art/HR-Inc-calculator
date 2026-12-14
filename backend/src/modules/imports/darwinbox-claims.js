/**
 * Darwinbox "Insurance Reimbursement claim Form" export (the HR sheet).
 * Each row is one claim an employee raised; the policy documents are
 * uploaded separately and linked by employee ID (decision D10).
 */
const { locateTable, cell } = require('./excel-read');
const v = require('./values');

const ALIASES = {
  employeeId: ['employeeid', 'empid', 'idno'],
  fullName: ['employeename', 'nameoftheemployee'],
  eventDate: ['eventdate', 'claimdate'],
  doj: ['dateofjoining', 'doj', 'joiningdate'],
  category: ['category'],
  department: ['currentdepartment', 'department'],
  designation: ['currentdesignation', 'designation'],
  insurer: ['nameoftheinsurancecompany', 'insurancecompany', 'insuredcompany'],
  policyNo: ['policynumber', 'policyno'],
  policyPeriod: ['policyperiod'],
  policyEnd: ['pilicyendingdate', 'policyendingdate', 'policyenddate'],
  premium: ['totalpremiumpaid', 'totalpremiumamountpaidbyemployee', 'premium'],
  coveredMembers: ['coveredmembers'],
  paymentDate: ['dateofpremiumpayment'],
  documents: ['documentsattached'],
  signature: ['signatureofemployee'],
  eventType: ['eventtype'],
  formName: ['formname'],
};
const REQUIRED = ['employeeId', 'premium'];

/** A date column as typed: ISO date when it is a date, else the text (e.g. two periods "12/11/2026 & 05-Dec-26"). */
function dateOrText(x) {
  return v.date(x) || v.text(x, 120);
}

/**
 * The Darwinbox columns of one row, kept with the claim so the Pre-Audit Excel can give the
 * client's "HR" sheet back as it was typed (only the claim's own columns; no mobile numbers).
 */
function sheetRow(get) {
  return {
    fullName: v.text(get('fullName'), 150),
    eventDate: dateOrText(get('eventDate')),
    doj: dateOrText(get('doj')),
    category: v.text(get('category'), 32),
    department: v.text(get('department'), 100),
    designation: v.text(get('designation'), 100),
    insurer: v.text(get('insurer'), 255),
    policyNumber: v.text(get('policyNo'), 128),
    policyPeriod: dateOrText(get('policyPeriod')),
    policyEnd: dateOrText(get('policyEnd')),
    premium: v.money(get('premium')),
    paymentDate: dateOrText(get('paymentDate')),
    coveredMembers: v.text(get('coveredMembers'), 200),
    documents: v.text(get('documents'), 1000),
    signature: v.text(get('signature'), 16),
    eventType: v.text(get('eventType'), 64),
    formName: v.text(get('formName'), 120),
  };
}

function parseDarwinboxClaims(sheets) {
  const table = locateTable(sheets, ALIASES, REQUIRED);
  if (!table) {
    return { ok: false, error: 'Could not find the claim table. It needs "Employee Id" and "Total Premium Paid" columns.', records: [], errors: [], stats: {} };
  }
  const { sheet, headerIndex, columns } = table;
  const records = [];
  const errors = [];

  for (let r = headerIndex + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] || [];
    const excelRow = r + 1;
    const get = (f) => cell(row, columns, f);
    const employeeId = v.employeeId(get('employeeId'));
    if (!employeeId) {
      if (row.some((x) => x !== null && x !== '')) errors.push({ row: excelRow, error: 'Employee Id is missing' });
      continue;
    }
    const premium = v.money(get('premium'));
    if (!premium) errors.push({ row: excelRow, employeeId, error: 'Total premium is missing or not a number; HR will enter it from the policy', warning: true });

    const covered = (v.text(get('coveredMembers'), 200) || '')
      .split(/[,/]/).map((s) => s.trim()).filter(Boolean);
    const eventDate = v.date(get('eventDate'));
    records.push({
      row: excelRow,
      employeeId,
      fullName: v.text(get('fullName'), 150),
      claimDate: eventDate,
      insurer: v.text(get('insurer'), 255),
      policyNumber: v.policyNo(get('policyNo')),
      policyStart: v.date(get('policyPeriod')),
      policyEnd: v.date(get('policyEnd')),
      claimedPremium: premium,
      paymentDate: v.date(get('paymentDate')),
      coveredMembers: covered,
      includesParents: covered.some((c) => /parent|father|mother/i.test(c)),
      documentNames: (v.text(get('documents'), 1000) || '')
        .split(',').map((s) => s.trim()).filter((s) => s && !/no attachment/i.test(s)),
      darwinboxRef: `${employeeId}-${eventDate || excelRow}`,
      sheetRow: sheetRow(get),
    });
  }
  return {
    ok: true,
    sheet: sheet.name,
    records,
    errors,
    stats: {
      rows: records.length,
      withParents: records.filter((r) => r.includesParents).length,
      errors: errors.filter((e) => !e.warning).length,
      warnings: errors.filter((e) => e.warning).length,
      columnsFound: Object.keys(columns),
    },
  };
}

module.exports = { parseDarwinboxClaims, ALIASES };
