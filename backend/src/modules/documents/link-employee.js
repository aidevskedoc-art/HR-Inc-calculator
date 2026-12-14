/**
 * Finds which employee a document belongs to (PROJECT-PLAN §7), in order:
 *   1. FILE_NAME   "AD7234_Nov26.pdf" (the Darwinbox download convention)
 *   2. ADDRESS_ID  "N66882, C/O. YASHODA HOSPITAL" printed on company policies
 *   3. POLICY_NO   the policy number is in the employee master
 *   4. NAME_DOB    policyholder / self member name + date of birth
 * Anything else is left for HR to pick (MANUAL).
 */
const { nameMatchScore } = require('../engine/names');

const EMP_ID = /^([A-Za-z]{1,3}\d{3,6})(?=[_\-\s.(]|$)/;

function idFromFileName(name) {
  const m = EMP_ID.exec(String(name || '').trim());
  return m ? m[1].toUpperCase() : null;
}

function idsNearHospital(text) {
  const ids = new Set();
  const re = /\b([A-Z]{1,3}\d{4,6})\b\s*,?\s*(?:C\/O\.?|CARE OF)?\s*(?:YASHODA|HOSPITAL)/gi;
  let m;
  while ((m = re.exec(text))) ids.add(m[1].toUpperCase());
  return [...ids];
}

/**
 * @param {object} db         query interface
 * @param {object} doc        { originalName, parsed, searchText, unitIds }
 *                            unitIds: only employees of these units (or with no unit) are linked; null = every unit.
 *                            A file uploaded by one unit's HR never links to another unit's employee.
 * @returns {Promise<{ employee: object|null, method: string|null, note?: string }>}
 */
async function linkEmployee(db, { originalName, parsed, searchText, unitIds = null }) {
  const holder = parsed?.policyholderName || '';
  const self = (parsed?.members || []).find((m) => /^self$/i.test(m.relationWithPolicyHolder || ''));
  const personName = self?.name || holder;

  const inScope = (params, col) => {
    if (unitIds === null) return 'TRUE';
    params.push(unitIds);
    return `(${col} IS NULL OR ${col} = ANY($${params.length}::int[]))`;
  };

  const byIds = async (ids) => {
    if (!ids.length) return [];
    const params = [ids];
    const { rows } = await db.query(
      `SELECT id, employee_id, full_name, dob, unit_id FROM employees
        WHERE UPPER(employee_id) = ANY($1::text[]) AND ${inScope(params, 'unit_id')}`, params);
    return rows;
  };

  // 1. File name
  const fileId = idFromFileName(originalName);
  if (fileId) {
    const [e] = await byIds([fileId]);
    if (e) return { employee: e, method: 'FILE_NAME' };
  }

  // 2. Employee ID printed next to the hospital address
  const addressText = `${parsed?.policyholderAddress || ''}\n${searchText || ''}`;
  const near = await byIds(idsNearHospital(addressText));
  if (near.length === 1) return { employee: near[0], method: 'ADDRESS_ID' };
  if (near.length > 1 && personName) {
    const best = near.find((e) => nameMatchScore(e.full_name, personName) >= 0.5);
    if (best) return { employee: best, method: 'ADDRESS_ID' };
  }

  // 3. Policy number in the employee master (company policies)
  if (parsed?.policyNumber) {
    const digits = String(parsed.policyNumber).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const params = [digits];
    const { rows } = await db.query(
      `SELECT e.id, e.employee_id, e.full_name, e.dob, e.unit_id
         FROM company_policies cp JOIN employees e ON e.id = cp.employee_ref
        WHERE regexp_replace(UPPER(cp.policy_number), '[^A-Z0-9]', '', 'g') = $1 AND ${inScope(params, 'e.unit_id')}
        LIMIT 2`, params);
    if (rows.length === 1) return { employee: rows[0], method: 'POLICY_NO' };
  }

  // 4. Name + date of birth
  const dob = self?.dateOfBirth;
  if (personName && dob) {
    const params = [dob];
    const { rows } = await db.query(
      `SELECT id, employee_id, full_name, dob, unit_id FROM employees WHERE dob = $1 AND ${inScope(params, 'unit_id')}`, params);
    const matches = rows.filter((e) => nameMatchScore(e.full_name, personName) >= 1);
    if (matches.length === 1) return { employee: matches[0], method: 'NAME_DOB' };
  }

  return { employee: null, method: null, note: 'No employee match yet: it links by itself when the employee is in the master, or use "Choose employee"' };
}

module.exports = { linkEmployee, idFromFileName, idsNearHospital };
