/**
 * Reads an uploaded .xlsx/.xls into plain rows. Values are left raw (numbers,
 * strings); dates come back as Excel serials and are converted by dates.toIso.
 * Formulas are not evaluated or exported: only the cached values are read.
 */
const XLSX = require('xlsx');

const MAX_ROWS = 20000;

function readWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellFormula: false, cellHTML: false, cellDates: false, dense: true });
  return wb.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    return { name, rows: rows.slice(0, MAX_ROWS + 50) };
  });
}

/** 'Policy Start\n Date' → 'policystartdate'; '1. Name Of The Insurance Company' → 'nameoftheinsurancecompany'. */
function normHeader(h) {
  return String(h ?? '')
    .toLowerCase()
    .replace(/^\s*\d+\s*[.)]\s*/, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Finds the header row (the first row containing all `required` columns) in
 * any sheet and returns { sheet, headerIndex, columns: { field: colIndex } }.
 * @param {Array} sheets      from readWorkbook
 * @param {object} aliases    { field: ['normalised header', ...] }
 * @param {string[]} required fields that must be present
 */
function locateTable(sheets, aliases, required) {
  for (const sheet of sheets) {
    const limit = Math.min(sheet.rows.length, 15);
    for (let r = 0; r < limit; r++) {
      const norm = (sheet.rows[r] || []).map(normHeader);
      const columns = {};
      for (const [field, names] of Object.entries(aliases)) {
        const idx = norm.findIndex((h) => names.includes(h));
        if (idx >= 0) columns[field] = idx;
      }
      if (required.every((f) => f in columns)) return { sheet, headerIndex: r, columns };
    }
  }
  return null;
}

function cell(row, columns, field) {
  const i = columns[field];
  if (i === undefined) return null;
  const v = row[i];
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  return v;
}

module.exports = { readWorkbook, normHeader, locateTable, cell, MAX_ROWS };
