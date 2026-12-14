/**
 * Names for downloaded policy documents: "<EmpID>_<MonYY>.<ext>", e.g. "AD7234_Nov26.pdf",
 * the same convention HR uses for the Darwinbox files (client requirement, 09-Dec-2026).
 *
 * Employee ID: the employee the document is linked to; if it is not linked yet, the ID at the
 *   start of the original file name; otherwise "Unlinked-<document id>".
 * Month, first one found:
 *   1. the month in the original file name ("AD7234_Nov26.pdf" stays Nov26),
 *   2. the month of the Darwinbox claim date of the claim the document belongs to,
 *   3. the month the document was uploaded.
 * Several documents with the same name in one download get "_2", "_3"... in document order.
 */
const { idFromFileName } = require('./link-employee');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "_Nov26", "-nov-26", " November 2026", "_Nov'26" after the employee ID.
const NAME_MONTH = /(?:^|[_\-\s.])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_\-'’]*((?:20)?\d{2})(?=$|[_\-\s.()])/i;

/** 'YYYY-MM' or 'YYYY-MM-DD' -> 'Nov26'; null when not a date. */
function monthTag(isoDate) {
  const m = /^(\d{4})-(\d{2})/.exec(String(isoDate || ''));
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return `${MONTHS[month - 1]}${m[1].slice(2)}`;
}

/** The month written in a file name ("AD7234_Nov26.pdf" -> 'Nov26'), or null. */
function monthFromFileName(name) {
  const base = String(name || '').trim().replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const m = NAME_MONTH.exec(base);
  if (!m) return null;
  const mon = m[1].slice(0, 3).toLowerCase();
  return `${mon[0].toUpperCase()}${mon.slice(1)}${m[2].slice(-2)}`;
}

function extensionFor(mimeType, originalName) {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/jpeg') return 'jpg';
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(String(originalName || ''))?.[1];
  return ext ? ext.toLowerCase() : 'bin';
}

/** Letters, digits and "-" only: safe in a file name, a zip entry and a Content-Disposition header. */
function clean(part) {
  return String(part || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40);
}

/** The name without a "_2" suffix. */
function baseName(doc) {
  const empId = (clean(doc.employeeCode) || clean(idFromFileName(doc.originalName))).toUpperCase() || `Unlinked-${doc.id}`;
  const month = monthFromFileName(doc.originalName) || monthTag(doc.claimDate) || monthTag(doc.uploadedOn) || 'NoMonth';
  return `${empId}_${month}`;
}

/**
 * @param {{ id: number, employeeCode?: string|null, originalName: string, mimeType: string,
 *           claimDate?: string|null, uploadedOn?: string|null }[]} docs
 * @returns {Map<number, string>} document id -> file name, unique within the list
 */
function downloadNames(docs) {
  const groups = new Map();
  for (const d of [...docs].sort((a, b) => a.id - b.id)) {
    const base = baseName(d);
    const key = base.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ d, base });
  }
  const names = new Map();
  for (const list of groups.values()) {
    list.forEach(({ d, base }, i) => names.set(d.id, `${base}${i ? `_${i + 1}` : ''}.${extensionFor(d.mimeType, d.originalName)}`));
  }
  return names;
}

module.exports = { downloadNames, monthTag, monthFromFileName, extensionFor };
