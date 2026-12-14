/** Document problems are explained in plain words, with the technical cause kept apart for IT. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { REASONS, reason, technical, pdfProblem, ocrProblem, failureProblem } = require('../src/modules/documents/problems');
const { readDocument } = require('../src/modules/documents/read-document');

const err = (props) => Object.assign(new Error(props.message || 'x'), props);

test('problems: PDF errors', () => {
  assert.equal(pdfProblem(err({ name: 'PasswordException', message: 'No password given' })), 'PDF_PASSWORD');
  assert.equal(pdfProblem(err({ name: 'InvalidPDFException', message: 'Invalid PDF structure.' })), 'PDF_DAMAGED');
  assert.equal(pdfProblem(err({ name: 'UnknownErrorException', message: 'something else' })), 'PDF_NO_TEXT');
});

test('problems: OCR tool errors', () => {
  assert.equal(ocrProblem(err({ killed: true, signal: 'SIGTERM' })), 'OCR_TIMEOUT');
  assert.equal(ocrProblem(err({ message: 'Command failed', stderr: 'Command Line Error: Incorrect password' })), 'PDF_PASSWORD');
  assert.equal(ocrProblem(err({ message: 'Command failed', stderr: 'Syntax Warning: May not be a PDF file' })), 'PDF_DAMAGED');
  assert.equal(ocrProblem(err({ message: 'tesseract crashed' })), 'OCR_FAILED');
});

test('problems: processing failures', () => {
  assert.equal(failureProblem(err({ code: 'ENOENT', message: 'no such file' })), 'FILE_MISSING');
  assert.equal(failureProblem(err({ message: 'Unsupported state or unable to authenticate data' })), 'FILE_DAMAGED');
  assert.equal(failureProblem(err({ status: 503, message: 'FILE_ENCRYPTION_KEY is not set' })), 'STORAGE_OFF');
  assert.equal(failureProblem(err({ severity: 'ERROR', code: '23505', message: 'duplicate key' })), 'SAVE_FAILED');
  assert.equal(failureProblem(err({ code: 'EPIPE', message: 'broken pipe' })), 'UNEXPECTED');
});

test('problems: every reason says what to do, and the technical text stays out of it', () => {
  for (const [code, text] of Object.entries(REASONS)) {
    if (code === 'PDF_NO_TEXT') continue; // an intermediate note, followed by the OCR outcome
    assert.match(text, /upload|type the fields|read again|tell it|ask it|check/i, `${code} gives a next step`);
  }
  assert.equal(reason('NOT_A_CODE'), REASONS.UNEXPECTED);
  assert.equal(technical(err({ name: 'PasswordException', message: 'No password given' })), 'PasswordException: No password given');
});

test('reading: a damaged PDF is "Enter by hand" with a plain reason first', async () => {
  const r = await readDocument(Buffer.from('%PDF-1.4\nthis is not really a pdf\n%%EOF'), 'application/pdf');
  assert.equal(r.ok, false);
  assert.equal(r.notes[0], REASONS.PDF_DAMAGED);
  assert.ok(r.detail, 'technical detail kept for IT');
});
