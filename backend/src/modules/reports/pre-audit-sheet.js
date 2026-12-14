/**
 * The Internal Audit "Pre Audit" workbook in the client's own layout, copied
 * from "Reimbursment Pre Audit-Nov'26 (HTC).xlsx": sheet "Audit" (below) and
 * sheet "HR" (the Darwinbox rows + HR's working columns, see addHrSheet).
 * Sheet "Audit":
 *
 *   row 1   YASHODA HOSPITAL - HITECH CITY       (merged A:N, light blue band)
 *   row 2   REIMBURSEMENT DETAILS - NOV'26       (merged A:N, light gold band)
 *   row 3   SUBTOTAL count and sums (they follow the filter)
 *   row 4   the 23 column headers (turquoise; the AUDIT amount column green)
 *   row 5+  one row per claim
 *
 * Header text is kept exactly as in the client's file, spelling included, so
 * rows can be pasted into their own workbooks. Money stays exact (rational.js):
 * numbers are handed to Excel only as display values; the sums and the excess
 * are live formulas, as in the client's sheet.
 */
const ExcelJS = require('exceljs');
const { safe } = require('./excel-out');
const { Q } = require('../engine/rational');

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ACCOUNTING = '_ * #,##0_ ;_ * -#,##0_ ;_ * "-"??_ ;_ @_ ';
const DATE_FMT = 'dd/mmm/yy';
const HEADER_ROW = 4;
const FIRST = 5;
const TITLE_SPAN = 14; // the client's title rows are merged across A:N

const COLUMNS = [
  { key: 'sno', header: 'S.NO', width: 5.1, align: 'center' },
  { key: 'month', header: 'MONTH', width: 7.9, type: 'month', align: 'center' },
  { key: 'location', header: 'LOCATION', width: 11 },
  { key: 'employeeId', header: 'ID NO.', width: 8.4 },
  { key: 'name', header: 'NAME OF THE EMPLOYEE', width: 23 },
  { key: 'designation', header: 'Designation', width: 11.6 },
  { key: 'department', header: 'Department', width: 11.9 },
  { key: 'doj', header: 'Joining Date', width: 13.9, type: 'date' },
  { key: 'holder', header: 'Name of Policy Holder', width: 22 },
  { key: 'relation', header: 'Relation to Staff', width: 9.7 },
  { key: 'period', header: 'POLICY PERIOD', width: 23.7 },
  { key: 'policyNumbers', header: 'POLICY NUMBER', width: 15.1 },
  { key: 'insurers', header: 'INSURED COMPANY', width: 18.3 },
  { key: 'coverage', header: 'Policy Coverage', width: 12.4, type: 'money' },
  { key: 'premium', header: 'TOTAL PREMIMUM AMOUNT PAID BY EMPLOYEE', width: 14.9, type: 'money', total: 'sum' },
  { key: 'plan', header: 'PLAN A/B', width: 5.9, align: 'center', total: 'count' },
  { key: 'age', header: 'AGE', width: 4.6, type: 'number', align: 'center' },
  { key: 'hrAmount', header: 'EMOPLOYER CONTRIBUTION AS PER HR', width: 12.9, type: 'money', total: 'sum' },
  { key: 'auditAmount', header: 'EMOPLOYER CONTRIBUTION AS PER AUDIT', width: 14.6, type: 'money', total: 'sum', green: true },
  { key: 'excess', header: 'EXCESS AMOUNT CLAIMED', width: 9.1, type: 'money', total: 'sum' },
  { key: 'auditedOn', header: 'AUDIT ASSOCIATE VERIFICATION DATE', width: 11.1, type: 'date' },
  { key: 'auditRemarks', header: 'REMARKS', width: 30 },
  { key: 'hrRemarks', header: 'HR REMARKS', width: 24 },
];
const COL = Object.fromEntries(COLUMNS.map((c, i) => [c.key, i + 1]));
const letter = (key) => colLetter(COL[key]);

function colLetter(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function parseMonth(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  if (!m || +m[2] < 1 || +m[2] > 12) throw new Error(`Month must look like 2026-11, got "${month}"`);
  return { y: +m[1], m: +m[2] };
}

/** '2026-11' → "NOV'26" (title row 2). */
function monthTitle(month) {
  const { y, m } = parseMonth(month);
  return `${MON[m - 1].toUpperCase()}'${String(y).slice(2)}`;
}

/** File name the client uses: "Reimbursement Pre Audit-Nov'26 (HTC).xlsx". */
function preAuditFileName(month, unitCode) {
  const { y, m } = parseMonth(month);
  return `Reimbursement Pre Audit-${MON[m - 1]}'${String(y).slice(2)} (${unitCode || 'All units'}).xlsx`;
}

/** The policy holder's relation as the client writes it: Self, Spouse, Father, … */
function relationLabel(relation) {
  const r = String(relation || '').toUpperCase();
  if (!r || r === 'SELF') return 'Self';
  if (r === 'SPOUSE') return 'Spouse';
  if (r === 'CHILD') return 'Child';
  return r.charAt(0) + r.slice(1).toLowerCase();
}

const utcDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`) : null);
const money = (v) => (v === null || v === undefined || v === '' ? null : Q.from(v));
/** Exact amount as formula text: '42345.00' → '42345', '42345.50' → '42345.5'. */
const plain = (q) => q.toFixed(2).replace(/\.?0+$/, '');

const THIN = { style: 'thin' };
const BOX = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const FONT = { name: 'Calibri', size: 11 };

function cellValue(col, row, r, i) {
  switch (col.key) {
    case 'sno':
      return { formula: `ROW()-${HEADER_ROW}`, result: i + 1 };
    case 'premium': {
      const parts = (row.premiums || []).map(money).filter(Boolean);
      if (!parts.length) return null;
      const sum = parts.reduce((a, b) => a.add(b), Q.zero());
      // Two policies on one claim: the client writes "=42345+36198" so Audit sees both.
      return parts.length > 1 ? { formula: parts.map(plain).join('+'), result: sum.toNumber() } : sum.toNumber();
    }
    case 'excess': {
      const hr = money(row.hrAmount);
      const audit = money(row.auditAmount);
      const f = `IF(${letter('auditAmount')}${r}="","",${letter('hrAmount')}${r}-${letter('auditAmount')}${r})`;
      return hr && audit ? { formula: f, result: hr.sub(audit).toNumber() } : { formula: f };
    }
    case 'period':
      return row.period ? safe(row.period) : '-'; // the client writes "-" when there is no period
    default: {
      const v = row[col.key];
      if (v === null || v === undefined || v === '') return null;
      if (col.type === 'money') return money(v).toNumber();
      if (col.type === 'date' || col.type === 'month') return utcDate(v);
      if (col.type === 'number') return Number(v);
      return safe(String(v));
    }
  }
}

function totalValue(col, rows) {
  if (col.total === 'count') return rows.filter((x) => x[col.key]).length;
  const sum = (get) => rows.reduce((a, x) => { const q = get(x); return q ? a.add(q) : a; }, Q.zero()).toNumber();
  if (col.key === 'premium') return sum((x) => (x.premiums || []).map(money).filter(Boolean).reduce((a, b) => a.add(b), Q.zero()));
  if (col.key === 'excess') return sum((x) => (money(x.hrAmount) && money(x.auditAmount) ? money(x.hrAmount).sub(money(x.auditAmount)) : null));
  return sum((x) => money(x[col.key]));
}

/**
 * Adds one "Audit" sheet.
 * rows: [{ location, employeeId, name, designation, department, doj, holder, relation, period,
 *          policyNumbers, insurers, coverage, premiums: [], plan, age, hrAmount, auditAmount,
 *          auditedOn, auditRemarks, hrRemarks }] — dates as 'YYYY-MM-DD', money as decimal text.
 */
function addAuditSheet(wb, { sheetName = 'Audit', orgName, unitName, month, rows }) {
  const { y, m } = parseMonth(month);
  const ws = wb.addWorksheet(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), {
    views: [{ state: 'frozen', xSplit: 8, ySplit: HEADER_ROW, zoomScale: 90 }],
    pageSetup: { paperSize: 9, orientation: 'portrait' },
  });
  COLUMNS.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });
  const last = FIRST + Math.max(rows.length, 1) - 1;

  // Rows 1–2: the two title bands.
  const band = (r, text, argb) => {
    ws.mergeCells(r, 1, r, TITLE_SPAN);
    for (let c = 1; c <= TITLE_SPAN; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { ...FONT, size: 12, bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
      cell.border = BOX;
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
    ws.getCell(r, 1).value = text;
    ws.getRow(r).height = 15.75;
  };
  band(1, safe(`${orgName} - ${unitName}`.toUpperCase()), 'FFDDEBF7');
  band(2, `REIMBURSEMENT DETAILS - ${monthTitle(month)}`, 'FFFFF2CC');

  // Row 3: count and sums that follow the filter (SUBTOTAL), as in the client's sheet.
  const sub = ws.getRow(3);
  sub.getCell(1).value = { formula: `SUBTOTAL(3,A${FIRST}:A${last})`, result: rows.length };
  COLUMNS.forEach((c, i) => {
    if (!c.total) return;
    const L = colLetter(i + 1);
    sub.getCell(i + 1).value = { formula: `SUBTOTAL(${c.total === 'sum' ? 9 : 3},${L}${FIRST}:${L}${last})`, result: totalValue(c, rows) };
  });
  COLUMNS.forEach((c, i) => {
    const cell = sub.getCell(i + 1);
    cell.font = { ...FONT, size: 12, bold: true };
    cell.border = BOX;
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.numFmt = c.type === 'money' ? ACCOUNTING : '#,##0';
  });
  sub.height = 15.75;

  // Row 4: headers.
  const head = ws.getRow(HEADER_ROW);
  COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = { ...FONT, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.green ? 'FF92D050' : 'FFCCFFFF' } };
    cell.border = BOX;
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  head.height = 60;

  // Rows 5+: one row per claim.
  const monthIso = `${y}-${String(m).padStart(2, '0')}-01`;
  rows.forEach((row, i) => {
    const r = FIRST + i;
    const line = ws.getRow(r);
    COLUMNS.forEach((c, k) => {
      const cell = line.getCell(k + 1);
      cell.value = c.key === 'month' ? utcDate(monthIso) : cellValue(c, row, r, i);
      cell.font = FONT;
      cell.border = BOX;
      const horizontal = c.align || (c.type === 'money' ? 'right' : c.type ? null : 'left');
      cell.alignment = horizontal ? { vertical: 'middle', horizontal } : { vertical: 'middle' };
      if (c.type === 'money') cell.numFmt = ACCOUNTING;
      if (c.type === 'date') cell.numFmt = DATE_FMT;
      if (c.type === 'month') cell.numFmt = 'mmm/yy';
    });
    line.height = 18;
  });

  // Same ID twice is shown in red, as the client's sheet does (a person with two claims, or a slip).
  if (rows.length) {
    const D = letter('employeeId');
    ws.addConditionalFormatting({
      ref: `${D}${FIRST}:${D}${last}`,
      rules: [{
        type: 'expression', priority: 1,
        formulae: [`COUNTIF($${D}$${FIRST}:$${D}$${last},${D}${FIRST})>1`],
        style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } }, font: { color: { argb: 'FF9C0006' } } },
      }],
    });
  }
  ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: last, column: COLUMNS.length } };
  return ws;
}

// ------------------------------------------------------------------------------------------------
// Sheet "HR": the Darwinbox claim export as the employee typed it, plus HR's working columns
// (half premium, premium by policy copy, company share, per month, prorata share, plan, age, master
// status, "To Pay" / "Call and Check"). Copied from the client's sheet "HR": headers exactly as
// written there (tabs, "Pilicy", the 0.5 shown as 50%), blue Darwinbox headers, yellow/green HR ones.
// ------------------------------------------------------------------------------------------------
const BLUE = { theme: 4 };
const YELLOW = { argb: 'FFFFFF00' };
const GREEN = { argb: 'FF00B050' };
const HR_DATE = 'dd/mmm/yyyy';
const HR_MONEY = '#,##0';

const HR_COLUMNS = [
  { key: 'employeeId', header: 'Employee Id', width: 9.86, fill: BLUE },
  { key: 'fullName', header: 'Employee Name', width: 18.43, fill: BLUE },
  { key: 'eventDate', header: 'Event Date', width: 12.71, fill: BLUE, type: 'date' },
  { key: 'doj', header: 'Date Of Joining', width: 12.86, type: 'date' },
  { key: 'category', header: 'Category', width: 9.57, fill: BLUE, numFmt: '@' },
  { key: 'department', header: 'Current Department', width: 14, fill: BLUE },
  { key: 'designation', header: 'Current Designation', width: 18.14, fill: BLUE },
  { key: 'insurer', header: '1. Name Of The Insurance Company', width: 14.43, fill: BLUE },
  { key: 'policyNumber', header: '2.\tPolicy Number', width: 30.14, fill: BLUE },
  { key: 'policyPeriod', header: '3.\tPolicy Period', width: 12.86, fill: BLUE, type: 'date' },
  { key: 'policyEnd', header: 'Pilicy Ending Date', width: 12.86, fill: BLUE, type: 'date' },
  { key: 'premium', header: '4.\tTotal Premium Paid', width: 11.86, fill: BLUE, type: 'money' },
  { key: 'half', header: 0.5, headerFmt: '0%', width: 9.86, fill: BLUE, type: 'money' },
  { key: 'policyPremium', header: 'Actual Premium By Policy Copy', width: 11.86, fill: YELLOW, type: 'money' },
  { key: 'share', header: 'Company share', width: 12.14, fill: GREEN, type: 'money' },
  { key: 'perMonth', header: 'Per Month ', width: 12.14, fill: GREEN, type: 'money' },
  { key: 'prorata', header: 'Prorata Share ', width: 9.71, fill: YELLOW, type: 'money' },
  { key: 'plan', header: 'Plan ', width: 8.86, fill: YELLOW },
  { key: 'age', header: 'Age', width: 5.14, fill: YELLOW },
  { key: 'paymentDate', header: '5.\tDate Of Premium Payment', width: 12.86, fill: BLUE, type: 'date' },
  { key: 'coveredMembers', header: '6.\tCovered Members', width: 27.43, fill: BLUE },
  { key: 'dob', header: 'DOB', width: 12.86, fill: YELLOW, type: 'date' },
  { key: 'documents', header: '7. Documents Attached', width: 29.57, fill: BLUE },
  { key: 'signature', header: 'Signature Of Employee', width: 9.86, fill: BLUE },
  { key: 'eventType', header: 'Event Type', width: 18.14, fill: BLUE },
  { key: 'formName', header: 'Form Name', width: 49, fill: BLUE },
  { key: 'masterRemarks', header: 'Insurance Master Remarks', width: 19, fill: YELLOW, calibri: true },
  { key: 'masterStatus', header: 'Insurance Master Status', width: 14.86, fill: YELLOW, calibri: true },
  { key: 'masterSubStatus', header: 'Insurance Master Sub Status', width: 14.71, fill: YELLOW, calibri: true },
  { key: 'validation', header: 'Remarks for Validation', width: 19.29, fill: YELLOW, calibri: true },
  { key: 'remarks', header: 'Remarks', width: 23.29, fill: YELLOW, calibri: true },
];
const HR_COL = Object.fromEntries(HR_COLUMNS.map((c, i) => [c.key, colLetter(i + 1)]));

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A date column as typed: ISO → real date; anything else (two periods, "NA") stays text. */
const dateOrText = (v) => (v === null || v === undefined || v === '' ? null : ISO_DAY.test(String(v)) ? utcDate(v) : safe(String(v)));
/** One amount, or "=a+b" when a claim has two policies (as the client writes it). */
function amounts(list) {
  const parts = (list || []).map(money).filter(Boolean);
  if (!parts.length) return { value: null, sum: null };
  const sum = parts.reduce((a, b) => a.add(b), Q.zero());
  return { value: parts.length > 1 ? { formula: parts.map(plain).join('+'), result: sum.toNumber() } : sum.toNumber(), sum };
}
/** Whole years between a date of birth and today, as Excel's DATEDIF(…, TODAY(), "y") gives it. */
function ageToday(dobIso) {
  const [y, m, d] = String(dobIso).slice(0, 10).split('-').map(Number);
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

function hrCellValue(key, row, r) {
  switch (key) {
    case 'premium': return amounts(row.premiums).value;
    case 'half': {
      const { sum } = amounts(row.premiums);
      return { formula: `${HR_COL.premium}${r}/2`, result: sum ? sum.div(2).toNumber() : 0 };
    }
    case 'policyPremium':
      // As the client fills it (Nov'26 HR sheet: 47 of 49 filled rows): the yearly amount allowed on the policy copy,
      // i.e. half the premium up to the slab limit (the rules' annual share), not the premium itself (user, 10-Dec-2026).
      // Empty when the rules gave no share (not calculated / not eligible), as the client leaves it.
      return row.annualShare === null || row.annualShare === undefined ? null : money(row.annualShare).toNumber();
    case 'share': {
      // Company share for the year; a full year with an earlier payment shows "=share-paid", as the client writes it.
      // An amount HR changed by hand is the amount to pay: shown as it is (the reason is in Remarks).
      if (row.amountChanged) return money(row.hrAmount)?.toNumber() ?? 0;
      if (row.annualShare === null || row.annualShare === undefined) return money(row.hrAmount)?.toNumber() ?? 0;
      const share = money(row.annualShare);
      const paid = money(row.alreadyPaid) || Q.zero();
      const full = row.eligibleMonths === null || row.eligibleMonths === undefined || row.eligibleMonths >= 12;
      if (full && paid.gt(0)) return share.gt(paid) ? { formula: `${plain(share)}-${plain(paid)}`, result: share.sub(paid).toNumber() } : 0;
      return share.toNumber();
    }
    case 'perMonth': {
      if (!prorated(row)) return null;
      return { formula: `${HR_COL.share}${r}/12`, result: money(row.annualShare).div(12).toNumber() };
    }
    case 'prorata': {
      if (!prorated(row)) return null;
      const due = money(row.annualShare).mul(row.eligibleMonths).div(12);
      const paid = money(row.alreadyPaid) || Q.zero();
      const f = `${HR_COL.perMonth}${r}*${row.eligibleMonths}`;
      if (paid.isZero()) return { formula: f, result: due.toNumber() };
      return { formula: `MAX(0,${f}-${plain(paid)})`, result: Q.max(Q.zero(), due.sub(paid)).toNumber() };
    }
    case 'age':
      return row.dob && ISO_DAY.test(String(row.dob).slice(0, 10))
        ? { formula: `DATEDIF(${HR_COL.dob}${r},TODAY(),"y")`, result: ageToday(row.dob) } : null;
    case 'masterRemarks': {
      const v = row.masterRemarks;
      if (v === null || v === undefined || v === '') return null;
      return /^\d+(\.\d+)?$/.test(String(v)) ? Number(v) : safe(String(v));
    }
    default: {
      const col = HR_COLUMNS.find((c) => c.key === key);
      const v = row[key];
      if (col.type === 'date') return dateOrText(v);
      if (v === null || v === undefined || v === '') return null;
      return safe(String(v));
    }
  }
}
const prorated = (row) => !row.amountChanged && row.annualShare !== null && row.annualShare !== undefined
  && row.eligibleMonths !== null && row.eligibleMonths !== undefined && row.eligibleMonths < 12;

/**
 * Two total lines under the HR table, after one empty row (user, 10-Dec-2026: the sheet's Company share added up to
 * ₹26k while the dashboard said ₹20,070). "Company share" is the full year; new joiners are paid "Prorata Share":
 *   Total Company share (full year)  → under Company share: =SUM(…)
 *   Total to pay                     → under Prorata Share: "To Pay" rows, Prorata Share where filled, else Company share
 * Below the filter range, so sorting or filtering the table never moves them. Excel recalculates both on open; the
 * cached results are the sums of the cells' own results.
 */
function addHrTotals(ws, rows, last) {
  const { fullName: L, share: S, prorata: P, validation: V } = HR_COL;
  const result = (v) => (v === null || v === undefined ? null : typeof v === 'object' ? v.result : v);
  let full = Q.zero();
  let pay = Q.zero();
  rows.forEach((row, i) => {
    const r = 2 + i;
    const s = result(hrCellValue('share', row, r));
    const p = result(hrCellValue('prorata', row, r));
    const share = s === null ? Q.zero() : Q.from(String(s));
    full = full.add(share);
    if (row.validation === 'To Pay') pay = pay.add(p === null ? share : Q.from(String(p)));
  });
  const put = (r, labelText, col, formula, total) => {
    const label = ws.getCell(`${L}${r}`);
    label.value = labelText;
    label.font = { ...FONT, bold: true };
    label.alignment = { horizontal: 'left', vertical: 'middle' };
    const cell = ws.getCell(`${col}${r}`);
    cell.value = { formula, result: total.toNumber() };
    cell.font = { ...FONT, bold: true };
    cell.border = BOX;
    cell.numFmt = HR_MONEY;
    cell.alignment = { horizontal: 'right', vertical: 'middle' };
  };
  put(last + 2, 'Total Company share (full year)', S, `SUM(${S}2:${S}${last})`, full);
  put(last + 3, 'Total to pay ("To Pay" rows: Prorata Share where filled, else Company share)', P,
    `SUMPRODUCT((${V}2:${V}${last}="To Pay")*(${P}2:${P}${last}+(${P}2:${P}${last}="")*${S}2:${S}${last}))`, pay);
}

/**
 * Adds one "HR" sheet, rows in the same order as the Audit sheet.
 * rows: [{ employeeId, fullName, eventDate, doj, category, department, designation, insurer, policyNumber,
 *          policyPeriod, policyEnd, premiums: [], policyPremiums: [], annualShare, alreadyPaid, eligibleMonths,
 *          hrAmount, amountChanged (HR changed the amount by hand), plan, dob, paymentDate, coveredMembers, documents, signature, eventType, formName,
 *          masterRemarks, masterStatus, masterSubStatus, validation, remarks }]
 *   dates as 'YYYY-MM-DD' (or the text as typed), money as decimal text.
 */
function addHrSheet(wb, { sheetName = 'HR', rows }) {
  const ws = wb.addWorksheet(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }],
  });
  HR_COLUMNS.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });
  const last = 1 + Math.max(rows.length, 1);

  const head = ws.getRow(1);
  HR_COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    if (c.headerFmt) cell.numFmt = c.headerFmt;
    cell.font = c.calibri ? { name: 'Calibri', size: 11, bold: true } : { name: 'Arial', size: 10, bold: true };
    if (c.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: c.fill };
    cell.border = BOX;
    cell.alignment = c.calibri && c.key !== 'validation'
      ? { vertical: 'top', wrapText: true }
      : { horizontal: 'left', vertical: 'top', wrapText: true };
  });
  head.height = 45;

  rows.forEach((row, i) => {
    const r = 2 + i;
    const line = ws.getRow(r);
    HR_COLUMNS.forEach((c, k) => {
      const cell = line.getCell(k + 1);
      cell.value = hrCellValue(c.key, row, r);
      cell.font = FONT;
      cell.border = BOX;
      const text = typeof cell.value === 'string';
      cell.alignment = { horizontal: c.type === 'money' ? 'right' : 'left', vertical: 'middle', ...(text && c.type === 'date' ? { wrapText: true } : {}) };
      if (c.type === 'money') cell.numFmt = HR_MONEY;
      if (c.type === 'date') cell.numFmt = HR_DATE;
      if (c.numFmt) cell.numFmt = c.numFmt;
    });
  });

  if (rows.length) addHrTotals(ws, rows, last);

  // Same Employee Id twice in red, as in the client's sheet.
  if (rows.length) {
    const A = HR_COL.employeeId;
    ws.addConditionalFormatting({
      ref: `${A}2:${A}${last}`,
      rules: [{
        type: 'expression', priority: 1,
        formulae: [`COUNTIF($${A}$2:$${A}$${last},${A}2)>1`],
        style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } }, font: { color: { argb: 'FF9C0006' } } },
      }],
    });
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: HR_COLUMNS.length } };
  return ws;
}

/**
 * groups: [{ sheetName, unitName, rows, hrSheetName?, hrRows? }] — an Audit sheet each, followed by its
 * HR sheet when hrRows are given (the client's file: "Audit" then "HR").
 * auditSheet: false → HR sheets only (HR-only workflow: no Internal Audit step).
 * @returns {Promise<Buffer>}
 */
async function preAuditWorkbook({ orgName, month, groups, auditSheet = true }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MediClaim Reimburse';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true; // Excel recalculates the SUBTOTAL and excess formulas on open
  for (const g of groups) {
    if (auditSheet) addAuditSheet(wb, { ...g, orgName, month });
    if (g.hrRows) addHrSheet(wb, { sheetName: g.hrSheetName || 'HR', rows: g.hrRows });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = {
  COLUMNS, HR_COLUMNS, preAuditWorkbook, addAuditSheet, addHrSheet, monthTitle, preAuditFileName, relationLabel,
};
