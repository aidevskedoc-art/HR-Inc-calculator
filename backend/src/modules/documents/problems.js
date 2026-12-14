/**
 * Plain-words reasons for document problems. Each one says what happened AND what HR should do.
 * The technical message (for IT) is kept apart: documents.error_detail, and the server log.
 *
 * Where they appear:
 *   NEEDS_MANUAL ("Enter by hand"): the file is stored but its fields could not be read.
 *   FAILED: something outside the reading itself stopped the work (storage, database, a crash).
 */

const REASONS = {
  PDF_PASSWORD: 'The PDF is password-protected, so the app cannot read it. Open it with the password, save a copy without the password, and upload that copy (or type the fields by hand).',
  PDF_DAMAGED: 'The PDF is damaged and could not be opened. Download it again from Darwinbox or the insurer and upload the new copy.',
  PDF_NO_TEXT: 'The text inside the PDF could not be read, so the app tried OCR instead.',
  OCR_MISSING: 'This is a photo or scanned PDF, and OCR (the tool that reads text from images) is not installed on the server. Type the fields by hand, or ask IT to install OCR and press "Read again".',
  OCR_LITTLE_TEXT: 'OCR found almost no text: the photo or scan may be blurred, dark, tilted or upside down. Upload a clearer copy, or type the fields by hand.',
  OCR_TIMEOUT: 'Reading the scan took too long (very large or many pages). Upload a smaller copy with only the policy schedule pages, or type the fields by hand.',
  OCR_FAILED: 'OCR could not read this file. Upload a clearer copy, or type the fields by hand.',
  STORAGE_OFF: 'Document storage is switched off on the server (FILE_ENCRYPTION_KEY is not set). Ask IT to fix it, then press "Read again".',
  FILE_MISSING: 'The stored copy of this file is missing on the server. Upload the document again.',
  FILE_DAMAGED: 'The stored copy of this file failed its security check (damaged or changed). Upload the document again.',
  SAVE_FAILED: 'The server could not save what it read. Press "Read again"; if it happens again, tell IT.',
  UNEXPECTED: 'Reading stopped unexpectedly. Press "Read again"; if it fails again, upload a new copy or type the fields by hand.',
};

/** "PasswordException: No password given" style text for IT; never shown as the main message. */
function technical(err) {
  if (!err) return null;
  const name = err.name && err.name !== 'Error' ? `${err.name}: ` : '';
  const stderr = err.stderr ? ` | ${String(err.stderr).trim().slice(0, 200)}` : '';
  return `${name}${String(err.message || err)}${stderr}`.slice(0, 500);
}

/** A pdf.js failure while extracting text. */
function pdfProblem(err) {
  const name = err?.name || '';
  const msg = String(err?.message || '');
  if (name === 'PasswordException' || /password/i.test(msg)) return 'PDF_PASSWORD';
  if (name === 'InvalidPDFException' || name === 'FormatError' || /invalid pdf|xref|corrupt|damaged|bad .*structure/i.test(msg)) return 'PDF_DAMAGED';
  return 'PDF_NO_TEXT';
}

/** A failure of the OCR tools (pdftoppm / tesseract). */
function ocrProblem(err) {
  const text = `${err?.message || ''} ${err?.stderr || ''}`;
  if (/password/i.test(text)) return 'PDF_PASSWORD';
  if (err?.killed || err?.signal === 'SIGTERM' || /timed? ?out/i.test(text)) return 'OCR_TIMEOUT';
  if (/syntax error|couldn't read xref|may not be a pdf|damaged/i.test(text)) return 'PDF_DAMAGED';
  return 'OCR_FAILED';
}

/** Anything that made processing a document throw (status FAILED). */
function failureProblem(err) {
  const msg = String(err?.message || '');
  if (err?.status === 503 || /FILE_ENCRYPTION_KEY/.test(msg)) return 'STORAGE_OFF';
  if (err?.code === 'ENOENT') return 'FILE_MISSING';
  if (/unable to authenticate data|unsupported state/i.test(msg) || /bad storage key/i.test(msg)) return 'FILE_DAMAGED';
  // PostgreSQL errors carry a severity and a SQLSTATE code; ECONNREFUSED = database not reachable.
  if (err?.severity || err?.code === 'ECONNREFUSED') return 'SAVE_FAILED';
  return 'UNEXPECTED';
}

const reason = (code) => REASONS[code] || REASONS.UNEXPECTED;

module.exports = { REASONS, reason, technical, pdfProblem, ocrProblem, failureProblem };
