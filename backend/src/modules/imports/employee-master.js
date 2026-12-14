/**
 * Employee master import ("Insurance Validation" workbook, Sheet1).
 * Produces clean employee + company-policy records and a list of row errors.
 * Personal mobile numbers and other columns the rules don't need are ignored.
 */
const { locateTable, cell } = require('./excel-read');
const v = require('./values');

const ALIASES = {
  employeeId: ['empid', 'employeeid', 'idno', 'empcode'],
  fullName: ['employeename', 'nameoftheemployee', 'name'],
  doj: ['doj', 'dateofjoining', 'joiningdate'],
  category: ['category'],
  department: ['department', 'currentdepartment'],
  designation: ['designation', 'currentdesignation'],
  employeeStatus: ['employeestatus'],
  dob: ['dob', 'dateofbirth'],
  gender: ['gender'],
  unit: ['location', 'unit'],
  plan: ['plan', 'planab'],
  sumInsured: ['sumassured', 'suminsured'],
  vendor: ['vendor', 'insurancecompany'],
  policyNo: ['policyno', 'policynumber'],
  policyStart: ['policystartdate'],
  policyEnd: ['policyenddate'],
  premium: ['actualpremiumamount', 'premium'],
  companyContribution: ['companycontribution'],
  employeeContribution: ['employeecontribution'],
  emiCount: ['noofemi'],
  emiStart: ['emistartdate'],
  emiEnd: ['emienddate'],
  status: ['status'],
  subStatus: ['substatus'],
  remarks: ['remarks'],
};
const REQUIRED = ['employeeId', 'fullName'];

/** 'general' / 'GENERAL' → 'General'; short codes like 'DPPD', 'YCF' stay upper case. */
function titleCase(s) {
  if (!s) return s;
  if (/^[A-Z]{2,5}$/.test(s)) return s;
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function employmentStatus(explicit, insuranceStatus) {
  const s = `${explicit || ''} ${insuranceStatus || ''}`.toLowerCase();
  if (/abscond/.test(s)) return 'ABSCONDED';
  if (/resign|resing|relieved|exit/.test(s)) return 'RESIGNED';
  if (/inactive/.test(s)) return 'INACTIVE';
  return 'ACTIVE';
}

/**
 * @param {Array} sheets  from readWorkbook
 * @param {Map<string, number>} unitsByName  lower-case unit name/code → unit id
 * @returns {{ ok: boolean, error?: string, records: Array, errors: Array, stats: object }}
 */
function parseEmployeeMaster(sheets, unitsByName = new Map()) {
  const table = locateTable(sheets, ALIASES, REQUIRED);
  if (!table) {
    return { ok: false, error: 'Could not find the employee table. It needs at least "Emp ID" and "Employee Name" columns.', records: [], errors: [], stats: {} };
  }
  const { sheet, headerIndex, columns } = table;
  const records = [];
  const errors = [];
  const seen = new Map();

  for (let r = headerIndex + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] || [];
    const excelRow = r + 1;
    const get = (f) => cell(row, columns, f);
    const employeeId = v.employeeId(get('employeeId'));
    const fullName = v.text(get('fullName'), 150);
    if (!employeeId && !fullName) continue; // blank line
    if (!employeeId) { errors.push({ row: excelRow, error: 'Emp ID is missing' }); continue; }
    if (!/^[A-Z0-9/-]{2,20}$/.test(employeeId)) { errors.push({ row: excelRow, employeeId, error: `Emp ID "${employeeId}" has unexpected characters` }); continue; }
    if (!fullName) { errors.push({ row: excelRow, employeeId, error: 'Employee name is missing' }); continue; }
    if (seen.has(employeeId)) {
      errors.push({ row: excelRow, employeeId, error: `Duplicate Emp ID (also on row ${seen.get(employeeId)}); the later row is used` });
    }
    seen.set(employeeId, excelRow);

    const insuranceStatus = v.text(get('status'), 64);
    const unitText = v.text(get('unit'), 64);
    const unitId = unitText ? unitsByName.get(unitText.toLowerCase()) ?? null : null;
    if (unitText && !unitId) errors.push({ row: excelRow, employeeId, error: `Unknown unit "${unitText}"; the import's unit is used`, warning: true });

    const record = {
      row: excelRow,
      employeeId,
      fullName,
      doj: v.date(get('doj')),
      dob: v.date(get('dob')),
      gender: v.text(get('gender'), 16),
      category: titleCase(v.text(get('category'), 32)),
      department: v.text(get('department'), 100),
      designation: v.text(get('designation'), 100),
      unitId,
      employmentStatus: employmentStatus(get('employeeStatus'), insuranceStatus),
      insuranceStatus,
      insuranceSubStatus: v.text(get('subStatus'), 64),
      hrRemarks: v.text(get('remarks'), 500),
      companyPolicy: null,
    };

    const policyNo = v.policyNo(get('policyNo'));
    const start = v.date(get('policyStart'));
    if (policyNo && start) {
      record.companyPolicy = {
        vendor: v.text(get('vendor'), 150),
        policyNumber: policyNo,
        plan: v.text(get('plan'), 16),
        sumInsured: v.money(get('sumInsured')),
        startDate: start,
        endDate: v.date(get('policyEnd')),
        premium: v.money(get('premium')),
        companyContribution: v.money(get('companyContribution')),
        employeeContribution: v.money(get('employeeContribution')),
        emiCount: v.integer(get('emiCount')) || null,
        emiStart: v.date(get('emiStart')),
        emiEnd: v.date(get('emiEnd')),
      };
    }
    if (!record.dob) errors.push({ row: excelRow, employeeId, error: 'DOB missing or not a date: age-based slabs need it', warning: true });
    records.push(record);
  }

  // Later duplicates win
  const unique = [...new Map(records.map((r) => [r.employeeId, r])).values()];
  return {
    ok: true,
    sheet: sheet.name,
    records: unique,
    errors,
    stats: {
      rows: unique.length,
      withCompanyPolicy: unique.filter((r) => r.companyPolicy).length,
      active: unique.filter((r) => r.employmentStatus === 'ACTIVE').length,
      errors: errors.filter((e) => !e.warning).length,
      warnings: errors.filter((e) => e.warning).length,
      columnsFound: Object.keys(columns),
    },
  };
}

module.exports = { parseEmployeeMaster, ALIASES };
