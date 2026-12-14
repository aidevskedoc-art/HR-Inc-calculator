/**
 * Styled Excel output (exceljs). Every text cell is checked for formula
 * injection: a value starting with = + - @ (or tab / CR) is prefixed with an
 * apostrophe so Excel shows it as text instead of running it.
 */
const ExcelJS = require('exceljs');

const TEAL = 'FF0F766E';

function safe(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

/**
 * @param {Array<{ name: string, title?: string, columns: Array<{ header, key, width?, type? }>, rows: object[], totals?: string[] }>} sheets
 * @returns {Promise<Buffer>}
 */
async function workbook(sheets, { creator = 'MediClaim Reimburse' } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = creator;
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), { views: [{ state: 'frozen', ySplit: s.title ? 2 : 1 }] });
    let headerRow = 1;
    if (s.title) {
      ws.mergeCells(1, 1, 1, s.columns.length);
      const t = ws.getCell(1, 1);
      t.value = s.title;
      t.font = { bold: true, size: 13, color: { argb: TEAL } };
      headerRow = 2;
    }
    ws.getRow(headerRow).values = s.columns.map((c) => c.header);
    ws.getRow(headerRow).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TEAL } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    ws.getRow(headerRow).height = 30;
    s.columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width || 14; });

    for (const r of s.rows) {
      const row = ws.addRow(s.columns.map((c) => {
        const v = r[c.key];
        if (v === null || v === undefined) return null;
        if (c.type === 'money') return Number(v);
        if (c.type === 'date') return v ? new Date(`${v}T00:00:00Z`) : null;
        return safe(String(v));
      }));
      s.columns.forEach((c, i) => {
        if (c.type === 'money') row.getCell(i + 1).numFmt = '#,##,##0.00';
        if (c.type === 'date') row.getCell(i + 1).numFmt = 'dd-mmm-yy';
      });
    }
    if (s.totals?.length && s.rows.length) {
      const first = headerRow + 1;
      const last = headerRow + s.rows.length;
      const total = ws.addRow(s.columns.map((c, i) => {
        if (i === 0) return 'Total';
        if (!s.totals.includes(c.key)) return null;
        const col = ws.getColumn(i + 1).letter;
        return { formula: `SUM(${col}${first}:${col}${last})` };
      }));
      total.font = { bold: true };
      s.columns.forEach((c, i) => { if (c.type === 'money') total.getCell(i + 1).numFmt = '#,##,##0.00'; });
    }
    ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: s.columns.length } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function sendXlsx(res, fileName, buffer) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  // Spaces, ( ) and ' are kept: "Reimbursement Pre Audit-Nov'26 (HTC).xlsx" is the client's own naming.
  res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/[^A-Za-z0-9._\-' ()]/g, '_')}"`);
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
}

module.exports = { workbook, sendXlsx, safe };
