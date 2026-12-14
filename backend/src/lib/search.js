/**
 * One search rule for the search boxes (claims, employees, documents):
 * - names and other text: case ignored; % and _ typed by the user are taken literally;
 * - employee IDs: case, spaces, dashes and dots ignored ("ga 9560", "GA-9560" find GA9560);
 * - an exact employee ID match is listed first.
 */

/** 'ga 9560' → 'GA9560': only letters and digits, upper case. */
function idKey(q) {
  return String(q ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** The SQL form of idKey() for a column. */
const idSql = (col) => `regexp_replace(upper(COALESCE(${col}, '')), '[^A-Z0-9]', '', 'g')`;

const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * WHERE part for a search box, or null when the box is empty.
 * @param {string} q        what the user typed
 * @param {{ idCol?: string, textCols?: string[] }} cols  idCol: the employee ID column; textCols: matched as typed
 * @param {any[]} params    query parameters (the search values are pushed here)
 * @returns {{ where: string, exactFirst: string | null } | null}
 *   exactFirst: an ORDER BY term that puts an exact ID match first. It holds no parameter (the key is only
 *   A–Z and 0–9), so it can be used in a query whose count query shares `params`.
 */
function searchCondition(q, { idCol, textCols = [] }, params) {
  const text = String(q ?? '').trim().toLowerCase();
  if (!text) return null;
  const parts = [];
  if (textCols.length) {
    params.push(`%${likeEscape(text)}%`);
    const p = `$${params.length}`;
    for (const c of textCols) parts.push(`LOWER(${c}) LIKE ${p}`);
  }
  const key = idKey(text);
  let exactFirst = null;
  if (idCol && key) {
    params.push(`%${key}%`);
    parts.push(`${idSql(idCol)} LIKE $${params.length}`);
    if (!/^[A-Z0-9]+$/.test(key)) throw new Error('idKey must be letters and digits only');
    exactFirst = `(${idSql(idCol)} = '${key}') DESC`;
  }
  if (!parts.length) return null;
  return { where: `(${parts.join(' OR ')})`, exactFirst };
}

module.exports = { idKey, searchCondition };
