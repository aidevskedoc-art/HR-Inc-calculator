/**
 * Document intake and reading. Uploads are stored encrypted straight away;
 * reading (text / OCR / readers / employee linking) runs in a one-at-a-time
 * background queue so a batch upload returns immediately.
 */
const db = require('../db');
const { logAction } = require('../audit-log');
const { sha256 } = require('../lib/http');
const { detectFileType, pdfHasActiveContent } = require('../modules/documents/file-type');
const { saveEncrypted, readDecrypted, removeStored } = require('../modules/documents/file-store');
const { readDocument } = require('../modules/documents/read-document');
const { linkEmployee } = require('../modules/documents/link-employee');
const { attachPolicyToClaim, lockedClaimForDocument, CLEAR_AMOUNT_CHANGE, LOCKED_STATUSES } = require('./claims.service');
const values = require('../modules/imports/values');
const { normaliseRelation } = require('../modules/documents/relations');
const { reason, technical, failureProblem } = require('../modules/documents/problems');
const { claimAfterFileRemoved, lockedMessage, claimEffectText } = require('../modules/workflow/file-removal');
const { canSeeUnit, documentCondition, linkUnitsFor } = require('../lib/scope');

const ACTIVE_CONTENT_NOTE = 'This PDF contains scripts or embedded files. They are never run, but check that the document is genuine.';

// ------------------------------------------------------------------ intake
async function ingestFile(file, user) {
  if (!file.size) return { name: file.originalname, ok: false, error: 'The file is empty (0 bytes). Check the original and upload it again.' };
  const type = detectFileType(file.buffer);
  if (!type) {
    return { name: file.originalname, ok: false,
      error: 'The name says PDF/JPG/PNG but the content is not. Open the file and save (or print) it again as PDF, then upload that.' };
  }
  const hash = sha256(file.buffer);

  // Only a copy the uploader can see counts as a duplicate: a file held by another unit is never named here.
  const dupParams = [hash];
  const dupScope = documentCondition(user, dupParams);
  const { rows: dup } = await db.query(
    `SELECT d.id, d.original_name FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref
      WHERE d.sha256 = $1 AND d.status <> 'DUPLICATE' AND ${dupScope} ORDER BY d.id LIMIT 1`, dupParams);
  const stored = await saveEncrypted(file.buffer);
  const flags = type.mime === 'application/pdf' && pdfHasActiveContent(file.buffer) ? ACTIVE_CONTENT_NOTE : null;

  const { rows } = await db.query(
    `INSERT INTO documents (original_name, mime_type, size_bytes, sha256, storage_key, enc_iv, enc_tag, status, duplicate_of, error_message, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [
      file.originalname.slice(0, 255), type.mime, file.size, hash, stored.storageKey, stored.iv, stored.tag,
      dup[0] ? 'DUPLICATE' : 'UPLOADED', dup[0]?.id ?? null,
      dup[0] ? `Same file as document #${dup[0].id} (${dup[0].original_name}). Nothing to do: that first copy is used.` : flags,
      user.id,
    ],
  );
  const id = rows[0].id;
  if (!dup[0]) enqueue(id, user.id);
  return { id, name: file.originalname, ok: true, duplicateOf: dup[0]?.id ?? null };
}

// ------------------------------------------------------------------ reading queue
const queue = [];
let running = false;
let current = null; // document being read right now

function enqueue(documentId, userId) {
  if (current === documentId || queue.some((j) => j.documentId === documentId)) return; // already waiting
  queue.push({ documentId, userId });
  if (!running) drain();
}

async function drain() {
  running = true;
  while (queue.length) {
    const job = queue.shift();
    current = job.documentId;
    try {
      await processDocument(job.documentId, job.userId);
    } catch (err) {
      // The cause in plain words for HR, the technical message for IT (and the server log).
      // eslint-disable-next-line no-console
      console.error(`Document ${job.documentId} failed:`, technical(err));
      await db.query(`UPDATE documents SET status = 'FAILED', error_message = $2, error_detail = $3, read_at = now() WHERE id = $1`,
        [job.documentId, reason(failureProblem(err)), technical(err)]).catch(() => {});
    }
  }
  current = null;
  running = false;
}

function queueLength() {
  return queue.length + (running ? 1 : 0);
}

/** Where a document is in the reading queue: 0 = being read now, 1 = next, ...; null = not queued. */
function queuePosition(documentId) {
  if (current === documentId) return 0;
  const i = queue.findIndex((j) => j.documentId === documentId);
  return i === -1 ? null : i + 1;
}

/**
 * A file waited in the queue while its claim went to Audit / was confirmed / paid: it is not read again, so the
 * confirmed values stay exactly as they were. The file goes back to its earlier state with a note.
 */
async function skipLocked(q, documentId, claim) {
  await q.query(
    `UPDATE documents SET status = CASE WHEN employee_ref IS NOT NULL THEN 'LINKED' ELSE 'READ' END,
            error_message = $2, error_detail = NULL WHERE id = $1`,
    [documentId, `Not read again: claim ${claim.claim_no} was confirmed while this file waited. The confirmed values are kept.`]);
}

async function processDocument(documentId, userId) {
  const { rows } = await db.query(`SELECT * FROM documents WHERE id = $1`, [documentId]);
  const doc = rows[0];
  if (!doc) return;
  const locked = await lockedClaimForDocument(db, documentId);
  if (locked) { await skipLocked(db, documentId, locked); return; }
  // Links only to employees of the uploader's units (also when a master import reads it again).
  const unitIds = await linkUnitsFor(db, doc.uploaded_by);
  const buffer = await readDecrypted({ storageKey: doc.storage_key, iv: doc.enc_iv, tag: doc.enc_tag });
  const read = await readDocument(buffer, doc.mime_type);
  // Every read writes fresh notes, so a note never outlives what it described.
  if (doc.mime_type === 'application/pdf' && pdfHasActiveContent(buffer)) read.notes.unshift(ACTIVE_CONTENT_NOTE);

  if (!read.ok) {
    await db.query(
      `UPDATE documents SET status = 'NEEDS_MANUAL', text_source = $2, page_count = $3, error_message = $4, error_detail = $5, read_at = now() WHERE id = $1`,
      [documentId, read.textSource, read.pageCount, read.notes.join(' · ').slice(0, 1000) || null, read.detail ?? null]);
    // Still link by file name, so HR finds it under the right employee.
    const link = await linkEmployee(db, { originalName: doc.original_name, parsed: null, searchText: '', unitIds });
    if (link.employee) await savePolicy(documentId, doc, null, link, userId, read);
    return;
  }

  let link = await linkEmployee(db, { originalName: doc.original_name, parsed: read.parsed, searchText: read.searchText, unitIds });
  // A re-read that finds no employee keeps the employee HR (or an earlier read) already linked.
  if (!link.employee && doc.employee_ref) {
    const { rows: emp } = await db.query(`SELECT id, employee_id, full_name, unit_id FROM employees WHERE id = $1`, [doc.employee_ref]);
    if (emp[0]) link = { employee: emp[0], method: doc.link_method || 'MANUAL', note: null };
  }
  await savePolicy(documentId, doc, read.parsed, link, userId, read);
}

/** At start-up: files that were uploaded but not read yet (e.g. the server stopped) go back in the queue. */
async function requeuePending() {
  const { rows } = await db.query(`SELECT id, uploaded_by FROM documents WHERE status = 'UPLOADED' ORDER BY id`);
  for (const r of rows) enqueue(r.id, r.uploaded_by);
  return rows.length;
}

/**
 * After an employee master import: documents that could not be matched to an employee are read
 * again, so the ones whose employee now exists link (and open their claim) by themselves.
 */
async function relinkUnmatched(userId) {
  const { rows } = await db.query(
    `SELECT id FROM documents WHERE employee_ref IS NULL AND status IN ('READ', 'NEEDS_MANUAL', 'FAILED') ORDER BY id`);
  for (const r of rows) {
    await db.query(`UPDATE documents SET status = 'UPLOADED' WHERE id = $1`, [r.id]);
    enqueue(r.id, userId);
  }
  return rows.length;
}

/** The locked claim (with Audit / approved / paid) a document belongs to, if any. */
function lockedClaimFor(documentId) {
  return lockedClaimForDocument(db, documentId);
}

async function savePolicy(documentId, doc, parsed, link, userId, read) {
  const skipped = await db.withTransaction(async (client) => {
    // Checked again under a lock: a claim confirmed while this file was being read keeps its values.
    const { rows: claims } = await client.query(
      `SELECT c.claim_no, c.status FROM claims c
         JOIN claim_policies cp ON cp.claim_id = c.id JOIN policies p ON p.id = cp.policy_id
        WHERE p.document_id = $1 ORDER BY c.id FOR UPDATE OF c`, [documentId]);
    const locked = claims.find((c) => LOCKED_STATUSES.includes(c.status));
    if (locked) { await skipLocked(client, documentId, locked); return true; }

    const p = parsed || {};
    let source = 'SELF';
    if (link.employee && p.policyNumber) {
      const digits = String(p.policyNumber).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const { rows: cp } = await client.query(
        `SELECT 1 FROM company_policies WHERE employee_ref = $1 AND regexp_replace(UPPER(policy_number), '[^A-Z0-9]', '', 'g') = $2`,
        [link.employee.id, digits]);
      if (cp.length || link.method === 'ADDRESS_ID') source = 'COMPANY';
    }

    const money = (x) => values.money(x);
    const { rows: pol } = await client.query(
      `INSERT INTO policies (document_id, employee_ref, source, insurer, policy_number, policyholder_name, plan_name,
                             start_date, end_date, sum_insured, premium_before_gst, gst, total_premium, receipt_number)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (document_id) DO UPDATE SET
         employee_ref = EXCLUDED.employee_ref, source = EXCLUDED.source, insurer = EXCLUDED.insurer,
         policy_number = EXCLUDED.policy_number, policyholder_name = EXCLUDED.policyholder_name, plan_name = EXCLUDED.plan_name,
         start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, sum_insured = EXCLUDED.sum_insured,
         premium_before_gst = EXCLUDED.premium_before_gst, gst = EXCLUDED.gst, total_premium = EXCLUDED.total_premium,
         receipt_number = EXCLUDED.receipt_number, verified_by = NULL, verified_at = NULL, updated_at = now()
       RETURNING id`,
      [documentId, link.employee?.id ?? null, source, values.text(p.insuranceCompany, 255), values.policyNo(p.policyNumber),
        values.text(p.policyholderName, 255), values.text(p.planChosen, 255), values.date(p.policyStartDate), values.date(p.policyEndDate),
        money(p.sumInsured), money(p.premium), money(p.gst), money(p.totalPremium), values.text(p.receiptNumber, 64)],
    );
    const policyId = pol[0].id;

    await client.query(`DELETE FROM insured_members WHERE policy_id = $1`, [policyId]);
    for (const [i, m] of (p.members || []).entries()) {
      if (!m?.name) continue;
      await client.query(
        `INSERT INTO insured_members (policy_id, name, relation, dob, age, gender, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [policyId, values.text(m.name, 255), normaliseRelation(m.relationWithPolicyHolder), values.date(m.dateOfBirth),
          Number.isFinite(Number(m.age)) && m.age !== null && m.age !== '' ? Number(m.age) : null, values.text(m.gender, 16), i],
      );
    }

    await client.query(`DELETE FROM extraction_fields WHERE document_id = $1`, [documentId]);
    for (const f of read?.extraction?.fields || []) {
      await client.query(
        `INSERT INTO extraction_fields (document_id, path, label, value_text, confidence, confidence_score, source_page, verified)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [documentId, f.path.slice(0, 128), String(f.label).slice(0, 255), f.value === '' ? null : String(f.value),
          f.confidence, f.confidenceScore, f.sourcePage, f.verified],
      );
    }

    let status = read?.ok ? 'READ' : 'NEEDS_MANUAL';
    if (link.employee) {
      await attachPolicyToClaim(client, { policyId, employee: link.employee, source, createdBy: userId });
      if (read?.ok) status = 'LINKED';
    }
    // Only reading notes are stored; "not linked" is explained by the screen from the status.
    const notes = read?.notes || [];
    await client.query(
      `UPDATE documents SET status = $2, text_source = $3, page_count = $4, source_format = $5, confidence = $6,
              employee_ref = $7, link_method = $8, error_message = $9, error_detail = $10, read_at = now()
        WHERE id = $1`,
      [documentId, status, read?.textSource ?? null, read?.pageCount ?? null, read?.reader ?? null,
        read?.extraction?.metadata?.overallConfidenceScore ?? null, link.employee?.id ?? null, link.method,
        notes.length ? notes.join(' · ').slice(0, 1000) : null, read?.detail ?? null],
    );
    return false;
  });
  if (skipped) return;
  await logAction({ actorUserId: userId, action: 'DOCUMENT_READ', entityType: 'document', entityId: documentId,
    details: { reader: read?.reader ?? null, linkedBy: link.method, textSource: read?.textSource ?? null } });
}

/** HR picks the employee for a document the system could not link: only an employee of their own units. */
async function linkManually(documentId, employeeRef, user) {
  const userId = user.id;
  const { rows } = await db.query(`SELECT id, employee_id, full_name, unit_id FROM employees WHERE id = $1`, [employeeRef]);
  if (!rows[0] || !canSeeUnit(user, rows[0].unit_id)) throw Object.assign(new Error('Employee not found'), { status: 404 });
  const employee = rows[0];
  await db.withTransaction(async (client) => {
    const { rows: pol } = await client.query(`SELECT id, source FROM policies WHERE document_id = $1`, [documentId]);
    let policyId = pol[0]?.id;
    if (!policyId) {
      const { rows: created } = await client.query(
        `INSERT INTO policies (document_id, employee_ref, source) VALUES ($1, $2, 'SELF') RETURNING id`, [documentId, employee.id]);
      policyId = created[0].id;
    } else {
      await client.query(`UPDATE policies SET employee_ref = $2, updated_at = now() WHERE id = $1`, [policyId, employee.id]);
    }
    await client.query(
      `UPDATE documents SET employee_ref = $2, link_method = 'MANUAL',
              status = CASE WHEN status = 'NEEDS_MANUAL' THEN status ELSE 'LINKED' END WHERE id = $1`,
      [documentId, employee.id]);
    await attachPolicyToClaim(client, { policyId, employee, source: pol[0]?.source || 'SELF', createdBy: userId });
  });
}

// ------------------------------------------------------------------ delete
/**
 * Deletes an uploaded policy file for good: the database rows (policy, read values, members go with it),
 * its duplicate copies, and the encrypted files on disk. Rules: modules/workflow/file-removal.js.
 * Returns { ok: true, … } or { ok: false, status, reason } so a bulk delete can skip a file and say why.
 */
async function deleteDocument(documentId, user, req) {
  if (current === documentId) return { ok: false, status: 409, reason: 'This file is being read right now. Try again in a moment.' };

  const done = await db.withTransaction(async (client) => {
    const params = [documentId];
    const scope = documentCondition(user, params);
    const { rows } = await client.query(
      `SELECT d.id, d.original_name, d.storage_key, e.employee_id AS emp_code, e.unit_id
         FROM documents d LEFT JOIN employees e ON e.id = d.employee_ref
        WHERE d.id = $1 AND ${scope} FOR UPDATE OF d`, params);
    const d = rows[0];
    if (!d) return { ok: false, status: 404, reason: 'File not found.' };

    // The claims this file is in, locked so their status cannot change while we work.
    const { rows: claims } = await client.query(
      `SELECT c.id, c.claim_no, c.status, c.darwinbox_ref, cp.policy_id
         FROM policies p JOIN claim_policies cp ON cp.policy_id = p.id JOIN claims c ON c.id = cp.claim_id
        WHERE p.document_id = $1 ORDER BY c.id FOR UPDATE OF c`, [documentId]);
    const locked = claims.find((c) => claimAfterFileRemoved({ status: c.status }) === 'LOCKED');
    if (locked) return { ok: false, status: 409, reason: lockedMessage(locked.claim_no, locked.status) };

    const effects = [];
    for (const c of claims) {
      await client.query(`DELETE FROM claim_policies WHERE claim_id = $1 AND policy_id = $2`, [c.id, c.policy_id]);
      const { rows: left } = await client.query(`SELECT count(*)::int AS n FROM claim_policies WHERE claim_id = $1`, [c.id]);
      const { rows: rec } = await client.query(`SELECT 1 FROM recoveries WHERE claim_id = $1 LIMIT 1`, [c.id]);
      const effect = claimAfterFileRemoved({
        status: c.status, darwinboxRef: c.darwinbox_ref, policiesLeft: left[0].n, hasRecoveries: rec.length > 0 });
      // The old amount (and any amount HR changed by hand) was worked out with this file in it, so it no longer stands.
      if (effect === 'VERIFY') {
        await client.query(`UPDATE claims SET status = 'VERIFY', hr_amount = NULL, ${CLEAR_AMOUNT_CHANGE}, updated_at = now() WHERE id = $1`, [c.id]);
      } else if (effect === 'WAITING') {
        await client.query(`UPDATE claims SET status = 'UPLOADED', hr_amount = NULL, ${CLEAR_AMOUNT_CHANGE}, updated_at = now() WHERE id = $1`, [c.id]);
      } else if (effect === 'REMOVE') {
        await client.query(`DELETE FROM claims WHERE id = $1`, [c.id]);
      }
      if (effect !== 'KEEP') effects.push({ claimNo: c.claim_no, effect, text: claimEffectText({ claimNo: c.claim_no, effect }) });
    }

    // Copies point at this file, so they go first. A copy has no policy or claim of its own.
    const { rows: copies } = await client.query(
      `DELETE FROM documents WHERE duplicate_of = $1 RETURNING id, storage_key`, [documentId]);
    // The policy, its members and the read values go with the document (ON DELETE CASCADE).
    await client.query(`DELETE FROM documents WHERE id = $1`, [documentId]);
    return { ok: true, doc: d, copies, effects };
  });
  if (!done.ok) return done;

  // Nothing left to read for these files.
  const gone = new Set([documentId, ...done.copies.map((c) => c.id)]);
  for (let i = queue.length - 1; i >= 0; i--) if (gone.has(queue[i].documentId)) queue.splice(i, 1);

  // Erase the encrypted files. The rows are already gone, so a file that cannot be erased is
  // unreachable; it is counted in the log for IT to clean up.
  let notErased = 0;
  for (const key of [done.doc.storage_key, ...done.copies.map((c) => c.storage_key)]) {
    try {
      await removeStored(key);
    } catch (err) {
      notErased += 1;
      // eslint-disable-next-line no-console
      console.error(`Could not erase a stored file of deleted document ${documentId}: ${err.code || err.message}`);
    }
  }

  // Who deleted what: never the file content.
  await logAction({ actorUserId: user.id, action: 'DOCUMENT_DELETED', entityType: 'document', entityId: documentId, req,
    details: { name: done.doc.original_name, employeeId: done.doc.emp_code ?? null, copies: done.copies.length,
      claims: done.effects.map((e) => ({ claimNo: e.claimNo, effect: e.effect })), filesNotErased: notErased } });

  return { ok: true, id: documentId, name: done.doc.original_name, copies: done.copies.length,
    copyIds: done.copies.map((c) => c.id), claims: done.effects.map((e) => ({ claimNo: e.claimNo, effect: e.effect, text: e.text })) };
}

module.exports = {
  ingestFile, enqueue, queueLength, queuePosition, processDocument, linkManually, normaliseRelation,
  requeuePending, relinkUnmatched, lockedClaimFor, deleteDocument,
};
