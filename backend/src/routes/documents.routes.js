const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { logAction } = require('../audit-log');
const { HttpError, parse, route, paging, numericParams } = require('../lib/http');
const { unitCondition, documentCondition } = require('../lib/scope');
const { searchCondition } = require('../lib/search');
const config = require('../config');
const { readDecrypted } = require('../modules/documents/file-store');
const { downloadNames } = require('../modules/documents/download-name');
const { idFromFileName } = require('../modules/documents/link-employee');
const { personOf, searchWords, rankCandidates, whyNotLinked } = require('../modules/documents/link-hints');
const { createZipWriter } = require('../lib/zip');
const documents = require('../services/documents.service');

const router = express.Router();
numericParams(router, 'id');
const CAN_READ = requireRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER');
const CAN_WRITE = requireRole('ADMIN', 'HR');

const upload = multer({
  storage: multer.memoryStorage(), // plain bytes never touch the disk
  limits: { fileSize: 25 * 1024 * 1024, files: 100, fields: 5 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(pdf|jpe?g|png)$/i.test(file.originalname);
    cb(ok ? null : new HttpError(400, `${file.originalname}: only PDF, JPG and PNG files are accepted`), ok);
  },
});

// POST /api/documents — bulk upload (files[]). Reading continues in the background.
router.post('/', CAN_WRITE, upload.array('files', 100), route(async (req, res) => {
  if (!req.files?.length) throw new HttpError(400, 'Choose at least one file');
  const results = [];
  for (const file of req.files) {
    try {
      results.push(await documents.ingestFile(file, req.user));
    } catch (err) {
      if (err.status === 503) throw err; // storage switched off: the same for every file, say it once
      // eslint-disable-next-line no-console
      console.error(`Upload of one file failed: ${err.message}`);
      results.push({ name: file.originalname, ok: false, error: 'The server could not store this file. Upload it again; if it happens again, tell IT.' });
    }
  }
  await logAction({ actorUserId: req.user.id, action: 'DOCUMENTS_UPLOADED', entityType: 'document', req,
    details: { count: results.length, stored: results.filter((r) => r.ok).length, duplicates: results.filter((r) => r.duplicateOf).length } });
  res.status(201).json({ results, queue: documents.queueLength() });
}));

function docToApi(d) {
  return {
    id: d.id, name: d.original_name, mimeType: d.mime_type, sizeBytes: d.size_bytes, pageCount: d.page_count,
    textSource: d.text_source, status: d.status, reader: d.source_format, confidence: d.confidence,
    linkMethod: d.link_method, duplicateOf: d.duplicate_of,
    // Plain-words messages for HR (what happened + what to do), and the technical cause for IT.
    note: d.error_message,
    notes: d.error_message ? d.error_message.split(' · ').filter(Boolean) : [],
    errorDetail: d.error_detail ?? null,
    uploadedAt: d.uploaded_at, readAt: d.read_at,
    employee: d.employee_ref ? { id: d.employee_ref, employeeId: d.emp_code, fullName: d.emp_name } : null,
    // The claim this document was added to (what the app did with it).
    claim: d.claim_id ? { id: d.claim_id, claimNo: d.claim_no, status: d.claim_status } : null,
    // A few read values, so HR can tell who an unlinked policy is for straight from the list.
    summary: d.pol_id ? { policyholderName: d.pol_holder, insurer: d.pol_insurer, policyNumber: d.pol_number, totalPremium: d.pol_total } : null,
    // While waiting to be read: 0 = being read now, 1 = next...
    queuePosition: d.status === 'UPLOADED' ? documents.queuePosition(d.id) : null,
    uploadedBy: d.uploaded_by_name ?? null,
  };
}

// GET /api/documents?status=&q=&page=
router.get('/', CAN_READ, route(async (req, res) => {
  const { page, size, offset } = paging(req.query);
  const params = [];
  const where = [documentCondition(req.user, params)];
  if (req.query.status) { params.push(String(req.query.status)); where.push(`d.status = $${params.length}`); }
  // Also finds unlinked policies by the name or policy number read from them. Employee ID with case, spaces and
  // dashes ignored; exact ID first.
  const search = searchCondition(req.query.q, {
    idCol: 'e.employee_id', textCols: ['d.original_name', 'e.full_name', 'pol.policyholder_name', 'pol.policy_number'],
  }, params);
  if (search) where.push(search.where);
  const whereSql = where.join(' AND ');
  const { rows } = await db.query(
    `SELECT d.*, e.employee_id AS emp_code, e.full_name AS emp_name, u.full_name AS uploaded_by_name,
            cl.id AS claim_id, cl.claim_no, cl.status AS claim_status,
            pol.id AS pol_id, pol.policyholder_name AS pol_holder, pol.insurer AS pol_insurer,
            pol.policy_number AS pol_number, pol.total_premium AS pol_total
       FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref LEFT JOIN users u ON u.id = d.uploaded_by
       LEFT JOIN policies pol ON pol.document_id = d.id
       LEFT JOIN LATERAL (
         SELECT c.id, c.claim_no, c.status FROM policies p
           JOIN claim_policies cp ON cp.policy_id = p.id JOIN claims c ON c.id = cp.claim_id
          WHERE p.document_id = d.id ORDER BY c.id DESC LIMIT 1) cl ON TRUE
      WHERE ${whereSql} ORDER BY ${search?.exactFirst ? `${search.exactFirst}, ` : ''}d.uploaded_at DESC LIMIT ${size} OFFSET ${offset}`, params);
  const { rows: count } = await db.query(
    `SELECT count(*)::int AS n FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref
       LEFT JOIN policies pol ON pol.document_id = d.id WHERE ${whereSql}`, params);
  const countParams = [];
  const countScope = documentCondition(req.user, countParams);
  const { rows: byStatus } = await db.query(
    `SELECT d.status, count(*)::int AS n FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref
      WHERE ${countScope} GROUP BY d.status`, countParams);
  res.json({ page, size, total: count[0].n, queue: documents.queueLength(),
    statusCounts: Object.fromEntries(byStatus.map((r) => [r.status, r.n])), items: rows.map(docToApi) });
}));

// ------------------------------------------------------------------ downloads
const MAX_ZIP_FILES = 150; // 150 x 25 MB stays under the 4 GB zip limit

/** The documents with everything their download name needs; every one must be visible to the user. */
async function loadForDownload(req, ids) {
  const params = [ids];
  const scope = documentCondition(req.user, params);
  const { rows: visible } = await db.query(
    `SELECT d.id, d.original_name, d.mime_type, d.status, d.duplicate_of, d.storage_key, d.enc_iv, d.enc_tag, d.uploaded_at,
            to_char(d.uploaded_at, 'YYYY-MM-DD') AS uploaded_on, e.employee_id AS emp_code, e.unit_id,
            (SELECT to_char(c.claim_date, 'YYYY-MM-DD')
               FROM policies p JOIN claim_policies cp ON cp.policy_id = p.id JOIN claims c ON c.id = cp.claim_id
              WHERE p.document_id = d.id AND c.claim_date IS NOT NULL
              ORDER BY c.id DESC LIMIT 1) AS claim_date
       FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref
      WHERE d.id = ANY($1::int[]) AND ${scope}
      ORDER BY d.id`, params);
  if (visible.length !== ids.length) {
    throw new HttpError(404, ids.length === 1 ? 'Document not found' : `${ids.length - visible.length} of the chosen documents were not found`);
  }
  return visible;
}

/** Adds `downloadName` ("AD7234_Nov26.pdf"), unique within the list. */
function withNames(docs) {
  const names = downloadNames(docs.map((d) => ({
    id: d.id, employeeCode: d.emp_code, originalName: d.original_name, mimeType: d.mime_type,
    claimDate: d.claim_date, uploadedOn: d.uploaded_on,
  })));
  return docs.map((d) => ({ ...d, downloadName: names.get(d.id) }));
}

function attachment(res, fileName, contentType) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
}

// GET /api/documents/download?ids=3,7,9 — the chosen documents in one zip, each named "<EmpID>_<MonYY>".
router.get('/download', CAN_READ, route(async (req, res) => {
  const raw = [...new Set(String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (!raw.length) throw new HttpError(400, 'Choose at least one document');
  if (raw.some((s) => !/^\d{1,9}$/.test(s))) throw new HttpError(400, 'Invalid document list');
  if (raw.length > MAX_ZIP_FILES) throw new HttpError(400, `Choose at most ${MAX_ZIP_FILES} documents at a time`);
  if (!config.files.encryptionKey) throw new HttpError(503, 'Document storage is switched off: FILE_ENCRYPTION_KEY is not set');

  const chosen = await loadForDownload(req, raw.map(Number));
  // A duplicate whose original is in the same zip would only add the same file twice.
  const ids = new Set(chosen.map((d) => d.id));
  const docs = withNames(chosen.filter((d) => !(d.status === 'DUPLICATE' && ids.has(d.duplicate_of))));

  const months = new Set(docs.map((d) => /_([A-Z][a-z]{2}\d{2})(?:_\d+)?\.[a-z]+$/.exec(d.downloadName)?.[1]));
  const label = months.size === 1 && [...months][0] ? [...months][0] : new Date().toISOString().slice(0, 10);
  await logAction({ actorUserId: req.user.id, action: 'DOCUMENTS_DOWNLOADED', entityType: 'document', req,
    details: { count: docs.length, ids: docs.map((d) => d.id) } });

  attachment(res, `Policy-documents_${label}.zip`, 'application/zip');
  const zip = createZipWriter(res);
  const missing = [];
  for (const d of docs) {
    let buffer;
    try {
      buffer = await readDecrypted({ storageKey: d.storage_key, iv: d.enc_iv, tag: d.enc_tag });
    } catch {
      missing.push(`${d.downloadName} (document #${d.id})`);
      continue;
    }
    await zip.add(d.downloadName, buffer, d.uploaded_at);
  }
  if (missing.length) {
    const note = ['These documents could not be read from storage (file missing or damaged).',
      'Open them in the app, or upload them again:', '', ...missing.map((m) => `- ${m}`), ''].join('\r\n');
    await zip.add('NOT-INCLUDED.txt', Buffer.from(note, 'utf8'));
  }
  await zip.finish();
}));

async function loadVisibleDoc(req) {
  const params = [Number(req.params.id)];
  const scope = documentCondition(req.user, params);
  const { rows } = await db.query(
    `SELECT d.*, e.employee_id AS emp_code, e.full_name AS emp_name, e.unit_id, u.full_name AS uploaded_by_name,
            cl.id AS claim_id, cl.claim_no, cl.status AS claim_status
       FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref LEFT JOIN users u ON u.id = d.uploaded_by
       LEFT JOIN LATERAL (
         SELECT c.id, c.claim_no, c.status FROM policies p
           JOIN claim_policies cp ON cp.policy_id = p.id JOIN claims c ON c.id = cp.claim_id
          WHERE p.document_id = d.id ORDER BY c.id DESC LIMIT 1) cl ON TRUE
      WHERE d.id = $1 AND ${scope}`, params);
  const d = rows[0];
  if (!d) throw new HttpError(404, 'Document not found');
  return d;
}

/**
 * For a read policy with no employee: why it did not link, and possible employees from the master
 * (only the user's units). Never links by itself.
 */
async function linkHelpFor(req, d, policy) {
  const person = personOf(policy);
  const fileId = idFromFileName(d.original_name);
  let fileIdInMaster = false;
  if (fileId) {
    const params = [fileId];
    const scope = unitCondition(req.user, 'unit_id', params);
    const { rows } = await db.query(`SELECT 1 FROM employees WHERE UPPER(employee_id) = $1 AND ${scope} LIMIT 1`, params);
    fileIdInMaster = rows.length > 0;
  }
  const words = searchWords(...person.names);
  let candidates = [];
  if (words.length || person.dob) {
    const params = [person.dob, words.map((w) => `%${w.toLowerCase()}%`)];
    const scope = unitCondition(req.user, 'e.unit_id', params);
    const { rows } = await db.query(
      `SELECT e.id, e.employee_id, e.full_name, e.dob, e.designation, e.department, e.employment_status, un.name AS unit_name
         FROM employees e LEFT JOIN units un ON un.id = e.unit_id
        WHERE ${scope} AND (e.dob = $1 OR LOWER(e.full_name) LIKE ANY($2::text[]))
        LIMIT 500`, params);
    candidates = rankCandidates(rows, person);
  }
  return {
    person: { name: person.name, dob: person.dob },
    why: whyNotLinked({ fileId, fileIdInMaster, personName: person.name, dob: person.dob,
      exactMatches: candidates.filter((c) => c.score >= 1 && c.sameDob).length }),
    candidates: candidates.map((c) => ({
      id: c.employee.id, employeeId: c.employee.employee_id, fullName: c.employee.full_name, dob: c.employee.dob,
      designation: c.employee.designation, department: c.employee.department, unit: c.employee.unit_name,
      employmentStatus: c.employee.employment_status, reasons: c.reasons,
    })),
  };
}

// GET /api/documents/:id — metadata, the policy as read (with members), read values and confidence;
// for a read policy with no employee also why it did not link and possible employees.
router.get('/:id', CAN_READ, route(async (req, res) => {
  const d = await loadVisibleDoc(req);
  const { rows: fields } = await db.query(
    `SELECT path, label, value_text, confidence, confidence_score, source_page, verified FROM extraction_fields WHERE document_id = $1 ORDER BY id`, [d.id]);
  const { rows: pol } = await db.query(`SELECT * FROM policies WHERE document_id = $1`, [d.id]);
  let policy = null;
  if (pol[0]) {
    const p = pol[0];
    const { rows: members } = await db.query(
      `SELECT name, relation, dob, age, gender FROM insured_members WHERE policy_id = $1 ORDER BY sort_order, id`, [p.id]);
    policy = {
      source: p.source, insurer: p.insurer, policyNumber: p.policy_number, policyholderName: p.policyholder_name,
      planName: p.plan_name, startDate: p.start_date, endDate: p.end_date, sumInsured: p.sum_insured,
      premiumBeforeGst: p.premium_before_gst, gst: p.gst, totalPremium: p.total_premium, receiptNumber: p.receipt_number,
      verifiedAt: p.verified_at, members,
    };
  }
  const linkHelp = policy && !d.employee_ref && d.status !== 'DUPLICATE' ? await linkHelpFor(req, d, policy) : null;
  res.json({ ...docToApi(d), policy, linkHelp,
    fields: fields.map((f) => ({ path: f.path, label: f.label, value: f.value_text, confidence: f.confidence,
      confidenceScore: f.confidence_score, sourcePage: f.source_page, verified: f.verified })) });
}));

// GET /api/documents/:id/file — the decrypted file, for the viewer. Every view is logged.
router.get('/:id/file', CAN_READ, route(async (req, res) => {
  const d = await loadVisibleDoc(req);
  const buffer = await readDecrypted({ storageKey: d.storage_key, iv: d.enc_iv, tag: d.enc_tag });
  await logAction({ actorUserId: req.user.id, action: 'DOCUMENT_VIEWED', entityType: 'document', entityId: d.id, req });
  res.setHeader('Content-Type', d.mime_type);
  res.setHeader('Content-Length', buffer.length);
  res.setHeader('Content-Disposition', `inline; filename="document-${d.id}.${d.mime_type === 'application/pdf' ? 'pdf' : d.mime_type === 'image/png' ? 'png' : 'jpg'}"`);
  // The file is shown, never run: no scripts, no plugins, no navigation.
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; plugin-types application/pdf");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(buffer);
}));

// GET /api/documents/:id/download — the file as an attachment named "<EmpID>_<MonYY>.<ext>".
router.get('/:id/download', CAN_READ, route(async (req, res) => {
  const [d] = withNames(await loadForDownload(req, [Number(req.params.id)]));
  const buffer = await readDecrypted({ storageKey: d.storage_key, iv: d.enc_iv, tag: d.enc_tag });
  await logAction({ actorUserId: req.user.id, action: 'DOCUMENT_DOWNLOADED', entityType: 'document', entityId: d.id, req,
    details: { as: d.downloadName } });
  attachment(res, d.downloadName, d.mime_type);
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
}));

/** A document whose claim is with Audit, approved or paid can no longer be re-read or moved. */
async function refuseIfLocked(documentId) {
  const claim = await documents.lockedClaimFor(documentId);
  if (claim) {
    throw new HttpError(409, `This document belongs to claim ${claim.claim_no}, which is already ${claim.status === 'IN_AUDIT' ? 'with Audit' : claim.status.toLowerCase()}. Ask Audit to return it first.`);
  }
}

// POST /api/documents/:id/reread
router.post('/:id/reread', CAN_WRITE, route(async (req, res) => {
  const d = await loadVisibleDoc(req);
  if (d.status === 'DUPLICATE') throw new HttpError(409, 'This file is a duplicate of another document');
  await refuseIfLocked(d.id);
  await db.query(`UPDATE documents SET status = 'UPLOADED', error_message = NULL, error_detail = NULL WHERE id = $1`, [d.id]);
  documents.enqueue(d.id, req.user.id);
  await logAction({ actorUserId: req.user.id, action: 'DOCUMENT_REREAD', entityType: 'document', entityId: d.id, req });
  res.json({ ok: true, queue: documents.queueLength() });
}));

// PUT /api/documents/:id/link { employeeRef }
router.put('/:id/link', CAN_WRITE, route(async (req, res) => {
  const d = await loadVisibleDoc(req);
  const { employeeRef } = parse(z.object({ employeeRef: z.number().int().positive() }), req.body);
  if (d.status === 'DUPLICATE') throw new HttpError(409, 'This file is a duplicate of another document');
  await refuseIfLocked(d.id);
  await documents.linkManually(d.id, employeeRef, req.user);
  await logAction({ actorUserId: req.user.id, action: 'DOCUMENT_LINKED', entityType: 'document', entityId: d.id, details: { employeeRef }, req });
  res.json({ ok: true });
}));

// ------------------------------------------------------------------ delete
// Erases policy files for good (Admin/HR, own units only). Not allowed once the file's claim is with
// Audit, confirmed or paid. Rules and what happens to the claim: modules/workflow/file-removal.js.

// DELETE /api/documents/:id
router.delete('/:id', CAN_WRITE, route(async (req, res) => {
  const r = await documents.deleteDocument(Number(req.params.id), req.user, req);
  if (!r.ok) throw new HttpError(r.status, r.reason);
  res.json(r);
}));

// POST /api/documents/delete { ids } — the ticked files. A file that cannot be deleted is skipped and listed.
router.post('/delete', CAN_WRITE, route(async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.number().int().positive()).min(1).max(MAX_ZIP_FILES) }), req.body);
  const deleted = [];
  const skipped = [];
  const gone = new Set(); // ids already deleted, also as copies of a file deleted before them
  for (const id of new Set(ids)) {
    if (gone.has(id)) continue;
    const r = await documents.deleteDocument(id, req.user, req);
    if (r.ok) {
      deleted.push(r);
      gone.add(id);
      r.copyIds.forEach((c) => gone.add(c));
    } else {
      skipped.push({ id, reason: r.reason });
    }
  }
  res.json({ deleted, skipped });
}));

module.exports = router;
