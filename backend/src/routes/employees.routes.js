const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, paging, sha256, excelUpload, assertExcelBytes, numericParams } = require('../lib/http');
const { unitCondition, canSeeUnit } = require('../lib/scope');
const { searchCondition } = require('../lib/search');
const { Q } = require('../modules/engine/rational');
const { readWorkbook } = require('../modules/imports/excel-read');
const { parseEmployeeMaster } = require('../modules/imports/employee-master');
const { relinkUnmatched } = require('../services/documents.service');

const router = express.Router();
numericParams(router, 'id', 'ceId', 'batchId');
const CAN_READ = requireRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER');
const CAN_WRITE = requireRole('ADMIN', 'HR');

function employeeToApi(r) {
  return {
    id: r.id,
    employeeId: r.employee_id,
    fullName: r.full_name,
    doj: r.doj,
    dob: r.dob,
    gender: r.gender,
    category: r.category,
    department: r.department,
    designation: r.designation,
    unit: r.unit_id ? { id: r.unit_id, name: r.unit_name } : null,
    employmentStatus: r.employment_status,
    insuranceStatus: r.insurance_status,
    insuranceSubStatus: r.insurance_sub_status,
    hrRemarks: r.hr_remarks,
    customEligibility: r.custom_amount ? { amount: r.custom_amount } : null,
    updatedAt: r.updated_at,
  };
}

// GET /api/employees?q=&unitId=&status=&insurance=&page=&size=
router.get('/', CAN_READ, route(async (req, res) => {
  const { page, size, offset } = paging(req.query);
  const params = [];
  const where = [unitCondition(req.user, 'e.unit_id', params)];
  // Name as typed; employee ID with case, spaces and dashes ignored; exact ID first.
  const search = searchCondition(req.query.q, { idCol: 'e.employee_id', textCols: ['e.full_name'] }, params);
  if (search) where.push(search.where);
  if (req.query.unitId) { params.push(Number(req.query.unitId)); where.push(`e.unit_id = $${params.length}`); }
  if (req.query.status) { params.push(String(req.query.status)); where.push(`e.employment_status = $${params.length}`); }
  if (req.query.insurance) { params.push(`%${String(req.query.insurance).toLowerCase()}%`); where.push(`LOWER(e.insurance_status) LIKE $${params.length}`); }
  const whereSql = where.join(' AND ');

  const { rows } = await db.query(
    `SELECT e.*, u.name AS unit_name,
            (SELECT ce.amount FROM custom_eligibility ce WHERE ce.employee_ref = e.id AND ce.revoked_at IS NULL
              ORDER BY ce.effective_from DESC LIMIT 1) AS custom_amount
       FROM employees e LEFT JOIN units u ON u.id = e.unit_id
      WHERE ${whereSql}
      ORDER BY ${search?.exactFirst ? `${search.exactFirst}, ` : ''}e.full_name LIMIT ${size} OFFSET ${offset}`,
    params,
  );
  const { rows: count } = await db.query(`SELECT count(*)::int AS n FROM employees e WHERE ${whereSql}`, params);
  // List view hides date of birth (data minimisation); the detail view shows it.
  res.json({ page, size, total: count[0].n, items: rows.map((r) => ({ ...employeeToApi(r), dob: undefined })) });
}));

// GET /api/employees/:id — Employee 360
router.get('/:id', CAN_READ, route(async (req, res) => {
  const id = Number(req.params.id);
  const { rows } = await db.query(
    `SELECT e.*, u.name AS unit_name FROM employees e LEFT JOIN units u ON u.id = e.unit_id WHERE e.id = $1`, [id],
  );
  const e = rows[0];
  if (!e || !canSeeUnit(req.user, e.unit_id)) throw new HttpError(404, 'Employee not found');

  const [policies, custom, claims, docs, recoveries] = await Promise.all([
    db.query(`SELECT * FROM company_policies WHERE employee_ref = $1 ORDER BY start_date DESC NULLS LAST`, [id]),
    db.query(
      `SELECT ce.*, cu.full_name AS created_by_name, ru.full_name AS revoked_by_name
         FROM custom_eligibility ce LEFT JOIN users cu ON cu.id = ce.created_by LEFT JOIN users ru ON ru.id = ce.revoked_by
        WHERE ce.employee_ref = $1 ORDER BY ce.created_at DESC`, [id]),
    db.query(
      `SELECT id, claim_no, status, source, final_amount, hr_amount, audit_amount, claim_date, created_at
         FROM claims WHERE employee_ref = $1 ORDER BY created_at DESC`, [id]),
    db.query(`SELECT id, original_name, status, source_format, uploaded_at FROM documents WHERE employee_ref = $1 ORDER BY uploaded_at DESC`, [id]),
    db.query(`SELECT id, reason, amount, status, exit_date, created_at FROM recoveries WHERE employee_ref = $1 ORDER BY created_at DESC`, [id]),
  ]);
  const emis = policies.rows.length
    ? (await db.query(
      `SELECT * FROM emi_schedules WHERE company_policy_id = ANY($1::int[]) ORDER BY company_policy_id, instalment_no`,
      [policies.rows.map((p) => p.id)],
    )).rows
    : [];

  await logAction({ actorUserId: req.user.id, action: 'EMPLOYEE_VIEWED', entityType: 'employee', entityId: e.employee_id, req });
  res.json({
    employee: employeeToApi(e),
    companyPolicies: policies.rows.map((p) => ({
      id: p.id, vendor: p.vendor, policyNumber: p.policy_number, plan: p.plan, sumInsured: p.sum_insured,
      startDate: p.start_date, endDate: p.end_date, premium: p.premium, companyContribution: p.company_contribution,
      employeeContribution: p.employee_contribution, emiCount: p.emi_count, emiStart: p.emi_start, emiEnd: p.emi_end,
      emis: emis.filter((x) => x.company_policy_id === p.id).map((x) => ({
        no: x.instalment_no, month: x.due_month, amount: x.amount, status: x.status,
      })),
    })),
    customEligibility: custom.rows.map((c) => ({
      id: c.id, amount: c.amount, reason: c.reason, reference: c.reference, effectiveFrom: c.effective_from,
      createdBy: c.created_by_name, createdAt: c.created_at,
      revokedAt: c.revoked_at, revokedBy: c.revoked_by_name, revokeReason: c.revoke_reason,
    })),
    claims: claims.rows.map((c) => ({
      id: c.id, claimNo: c.claim_no, status: c.status, source: c.source, claimDate: c.claim_date,
      hrAmount: c.hr_amount, auditAmount: c.audit_amount, finalAmount: c.final_amount, createdAt: c.created_at,
    })),
    documents: docs.rows.map((d) => ({ id: d.id, name: d.original_name, status: d.status, format: d.source_format, uploadedAt: d.uploaded_at })),
    recoveries: recoveries.rows.map((r) => ({ id: r.id, reason: r.reason, amount: r.amount, status: r.status, exitDate: r.exit_date, createdAt: r.created_at })),
  });
}));

// ------------------------------------------------------------------ custom eligibility (D4)
// Exact money (D5): the amount stays decimal text, never a float.
const exactAmount = z.union([z.string(), z.number()])
  .transform((v) => String(v).replace(/[,\s₹]/g, ''))
  .refine((s) => /^\d+(\.\d{1,2})?$/.test(s) && Q.from(s).gt(0) && !Q.from(s).gt(500000), 'must be an amount above ₹0 and up to ₹5,00,000');
const customBody = z.object({
  amount: exactAmount,
  reason: z.string().trim().min(5).max(500),
  reference: z.string().trim().max(150).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

router.post('/:id/custom-eligibility', CAN_WRITE, route(async (req, res) => {
  const id = Number(req.params.id);
  const body = parse(customBody, req.body);
  const { rows: emp } = await db.query(`SELECT id, employee_id, unit_id FROM employees WHERE id = $1`, [id]);
  if (!emp[0] || !canSeeUnit(req.user, emp[0].unit_id)) throw new HttpError(404, 'Employee not found');
  const created = await db.withTransaction(async (client) => {
    // Only one active amount at a time: the new one replaces the old.
    await client.query(
      `UPDATE custom_eligibility SET revoked_at = now(), revoked_by = $2, revoke_reason = 'Replaced by a new amount'
        WHERE employee_ref = $1 AND revoked_at IS NULL`, [id, req.user.id]);
    const { rows } = await client.query(
      `INSERT INTO custom_eligibility (employee_ref, amount, reason, reference, effective_from, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [id, Q.from(body.amount).toFixed(2), body.reason, body.reference || null, body.effectiveFrom, req.user.id],
    );
    return rows[0];
  });
  await logAction({ actorUserId: req.user.id, action: 'CUSTOM_ELIGIBILITY_SET', entityType: 'employee', entityId: emp[0].employee_id, details: body, req });
  res.status(201).json({ id: created.id });
}));

router.post('/:id/custom-eligibility/:ceId/revoke', CAN_WRITE, route(async (req, res) => {
  const reason = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body).reason;
  const { rows: emp } = await db.query(`SELECT unit_id FROM employees WHERE id = $1`, [Number(req.params.id)]);
  if (!emp[0] || !canSeeUnit(req.user, emp[0].unit_id)) throw new HttpError(404, 'Employee not found');
  const { rowCount } = await db.query(
    `UPDATE custom_eligibility SET revoked_at = now(), revoked_by = $3, revoke_reason = $4
      WHERE id = $2 AND employee_ref = $1 AND revoked_at IS NULL`,
    [Number(req.params.id), Number(req.params.ceId), req.user.id, reason],
  );
  if (!rowCount) throw new HttpError(404, 'Active custom eligibility not found');
  await logAction({ actorUserId: req.user.id, action: 'CUSTOM_ELIGIBILITY_REVOKED', entityType: 'employee', entityId: req.params.id, details: { reason }, req });
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ master import (preview → commit)
/**
 * True when this user may not import the row: the employee is already in a unit they do not handle, or the row
 * would put them in such a unit (the unit named in the file, else — for a new employee — the unit chosen on screen).
 */
function masterRowBlocked(user, row, existing, chosenUnitId) {
  if (user.role === 'ADMIN') return false;
  if (existing && existing.unit_id !== null && !canSeeUnit(user, existing.unit_id)) return true;
  const target = row.unitId ?? (existing ? null : chosenUnitId);
  return target !== null && target !== undefined && !canSeeUnit(user, target);
}

router.post('/import/preview', CAN_WRITE, excelUpload.single('file'), route(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose the employee master Excel file');
  assertExcelBytes(req.file.buffer);
  const unitId = req.body.unitId ? Number(req.body.unitId) : null;
  if (unitId && !canSeeUnit(req.user, unitId)) throw new HttpError(403, 'You do not have access to that unit');

  const { rows: units } = await db.query(`SELECT id, code, name FROM units`);
  const unitsByName = new Map();
  for (const u of units) { unitsByName.set(u.name.toLowerCase(), u.id); unitsByName.set(u.code.toLowerCase(), u.id); }

  const parsed = parseEmployeeMaster(readWorkbook(req.file.buffer), unitsByName);
  if (!parsed.ok) throw new HttpError(400, parsed.error);

  // Compare with what is stored to show new / changed / unchanged.
  const ids = parsed.records.map((r) => r.employeeId);
  const { rows: existing } = await db.query(
    `SELECT UPPER(employee_id) AS eid, full_name, category, designation, employment_status, insurance_status, unit_id
       FROM employees WHERE UPPER(employee_id) = ANY($1::text[])`, [ids]);
  const byId = new Map(existing.map((e) => [e.eid, e]));
  let created = 0; let changed = 0; let same = 0; let otherUnit = 0;
  const preview = parsed.records.map((r) => {
    const e = byId.get(r.employeeId);
    let change = 'NEW';
    if (masterRowBlocked(req.user, r, e, unitId)) change = 'OTHER_UNIT';
    else if (e) {
      const diff = e.full_name !== r.fullName || e.category !== r.category || e.designation !== r.designation
        || e.employment_status !== r.employmentStatus || e.insurance_status !== r.insuranceStatus;
      change = diff ? 'UPDATE' : 'SAME';
    }
    if (change === 'NEW') created++; else if (change === 'UPDATE') changed++; else if (change === 'OTHER_UNIT') otherUnit++; else same++;
    return { row: r.row, employeeId: r.employeeId, fullName: r.fullName, category: r.category, designation: r.designation,
      employmentStatus: r.employmentStatus, insuranceStatus: r.insuranceStatus, hasCompanyPolicy: !!r.companyPolicy, change };
  });

  const summary = { ...parsed.stats, created, changed, unchanged: same, otherUnit, sheet: parsed.sheet };
  const { rows: batch } = await db.query(
    `INSERT INTO import_batches (kind, file_name, file_hash, unit_id, status, summary, rows, created_by)
     VALUES ('EMPLOYEE_MASTER', $1, $2, $3, 'PREVIEW', $4::jsonb, $5::jsonb, $6) RETURNING id`,
    [req.file.originalname.slice(0, 255), sha256(req.file.buffer), unitId, JSON.stringify(summary), JSON.stringify(parsed.records), req.user.id],
  );
  await logAction({ actorUserId: req.user.id, action: 'EMPLOYEE_IMPORT_PREVIEWED', entityType: 'import', entityId: batch[0].id, details: summary, req });
  res.json({ batchId: batch[0].id, summary, errors: parsed.errors.slice(0, 500), preview: preview.slice(0, 1000) });
}));

router.post('/import/:batchId/commit', CAN_WRITE, route(async (req, res) => {
  const batchId = Number(req.params.batchId);
  const result = await db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM import_batches WHERE id = $1 AND kind = 'EMPLOYEE_MASTER' FOR UPDATE`, [batchId]);
    const batch = rows[0];
    if (!batch) throw new HttpError(404, 'Import not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, `This import is already ${batch.status.toLowerCase()}`);
    if (batch.created_by !== req.user.id && req.user.role !== 'ADMIN') throw new HttpError(403, 'Only the person who previewed this import can commit it');

    let employees = 0; let policies = 0; let otherUnit = 0;
    const { rows: known } = await client.query(
      `SELECT UPPER(employee_id) AS eid, unit_id FROM employees WHERE UPPER(employee_id) = ANY($1::text[])`,
      [batch.rows.map((r) => r.employeeId)]);
    const knownById = new Map(known.map((e) => [e.eid, e]));
    for (const r of batch.rows) {
      const e = knownById.get(String(r.employeeId).toUpperCase());
      // Rows for another unit's employees are left alone (audit 10-Dec-2026: an HR user's import could move them
      // into their own unit and overwrite their DOB, joining date and status).
      if (masterRowBlocked(req.user, r, e, batch.unit_id)) { otherUnit++; continue; }
      // The unit chosen on the import screen is only for NEW employees with no unit in the file;
      // an existing employee keeps their unit unless the file names one.
      const unitForRow = r.unitId ?? (e ? null : batch.unit_id);
      const { rows: emp } = await client.query(
        `INSERT INTO employees (employee_id, full_name, doj, dob, gender, category, department, designation, unit_id,
                                employment_status, insurance_status, insurance_sub_status, hr_remarks, last_import_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (UPPER(employee_id)) DO UPDATE SET
           full_name = EXCLUDED.full_name, doj = EXCLUDED.doj, dob = EXCLUDED.dob, gender = EXCLUDED.gender,
           category = EXCLUDED.category, department = EXCLUDED.department, designation = EXCLUDED.designation,
           unit_id = COALESCE(EXCLUDED.unit_id, employees.unit_id),
           employment_status = EXCLUDED.employment_status, insurance_status = EXCLUDED.insurance_status,
           insurance_sub_status = EXCLUDED.insurance_sub_status, hr_remarks = EXCLUDED.hr_remarks,
           last_import_id = EXCLUDED.last_import_id, updated_at = now()
         RETURNING id`,
        [r.employeeId, r.fullName, r.doj, r.dob, r.gender, r.category, r.department, r.designation,
          unitForRow, r.employmentStatus, r.insuranceStatus, r.insuranceSubStatus, r.hrRemarks, batchId],
      );
      employees++;
      const p = r.companyPolicy;
      if (p) {
        await client.query(
          `INSERT INTO company_policies (employee_ref, vendor, policy_number, plan, sum_insured, start_date, end_date, premium,
                                         company_contribution, employee_contribution, emi_count, emi_start, emi_end, source_import_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
           ON CONFLICT (employee_ref, COALESCE(policy_number, ''), COALESCE(start_date, DATE '1900-01-01')) DO UPDATE SET
             vendor = EXCLUDED.vendor, plan = EXCLUDED.plan, sum_insured = EXCLUDED.sum_insured, end_date = EXCLUDED.end_date,
             premium = EXCLUDED.premium, company_contribution = EXCLUDED.company_contribution,
             employee_contribution = EXCLUDED.employee_contribution, emi_count = EXCLUDED.emi_count,
             emi_start = EXCLUDED.emi_start, emi_end = EXCLUDED.emi_end, source_import_id = EXCLUDED.source_import_id,
             updated_at = now()`,
          [emp[0].id, p.vendor, p.policyNumber, p.plan, p.sumInsured, p.startDate, p.endDate, p.premium,
            p.companyContribution, p.employeeContribution, p.emiCount, p.emiStart, p.emiEnd, batchId],
        );
        policies++;
      }
    }
    // Claims made while their employee had no unit get it now (reports and unit filters need it).
    // A claim that already has a unit is never moved.
    const { rowCount: claimsGivenUnit } = await client.query(
      `UPDATE claims c SET unit_id = e.unit_id, updated_at = now()
         FROM employees e
        WHERE c.employee_ref = e.id AND c.unit_id IS NULL AND e.unit_id IS NOT NULL AND e.last_import_id = $1`, [batchId]);
    // Staged personal data is not kept once committed; the summary stays for the record.
    await client.query(
      `UPDATE import_batches SET status = 'COMMITTED', committed_at = now(), rows = NULL WHERE id = $1`, [batchId]);
    return { employees, companyPolicies: policies, claimsGivenUnit, otherUnit };
  });
  // Documents uploaded before their employee existed are read again and link by themselves.
  result.documentsRelinking = await relinkUnmatched(req.user.id);
  await logAction({ actorUserId: req.user.id, action: 'EMPLOYEE_IMPORT_COMMITTED', entityType: 'import', entityId: batchId, details: result, req });
  res.json(result);
}));

// Discards an open preview (employee master or Darwinbox sheet): only the person who previewed it, or Admin.
router.post('/import/:batchId/discard', CAN_WRITE, route(async (req, res) => {
  const { rowCount } = await db.query(
    `UPDATE import_batches SET status = 'DISCARDED', rows = NULL
      WHERE id = $1 AND status = 'PREVIEW' AND (created_by = $2 OR $3::boolean)`,
    [Number(req.params.batchId), req.user.id, req.user.role === 'ADMIN']);
  if (!rowCount) throw new HttpError(404, 'No open import of yours to discard');
  await logAction({ actorUserId: req.user.id, action: 'IMPORT_DISCARDED', entityType: 'import', entityId: req.params.batchId, req });
  res.json({ ok: true });
}));

// GET /api/employees/import/history
router.get('/import/history', CAN_WRITE, route(async (req, res) => {
  // Imports of the user's own units (and their own uploads); Admin sees all.
  const params = [req.user.id];
  const scope = unitCondition(req.user, 'b.unit_id', params);
  const { rows } = await db.query(
    `SELECT b.id, b.kind, b.file_name, b.status, b.summary, b.created_at, b.committed_at, u.full_name AS by_name
       FROM import_batches b LEFT JOIN users u ON u.id = b.created_by
      WHERE b.created_by = $1 OR ${scope}
      ORDER BY b.created_at DESC LIMIT 50`, params);
  res.json(rows.map((r) => ({ id: r.id, kind: r.kind, fileName: r.file_name, status: r.status, summary: r.summary,
    createdAt: r.created_at, committedAt: r.committed_at, by: r.by_name })));
}));

module.exports = router;
