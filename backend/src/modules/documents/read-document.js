/**
 * Reads one policy document:
 *   text PDF        → pdfjs text → insurer reader (19 formats) → else generic reader
 *   scan / photo    → local OCR  → insurer reader → else generic reader
 * Returns the parsed policy plus per-field confidence for the verify screen.
 */
const { extractPages } = require('../extraction/pdf-text');
const { parseByFormat, detectFormat } = require('../extraction/formats');
const { toExtractionResult } = require('../extraction/to-extraction-result');
const { readGeneric } = require('./generic-reader');
const { ocrBuffer } = require('./ocr');
const { reason, technical, pdfProblem, ocrProblem } = require('./problems');

const MIN_TEXT_CHARS = 200;

/**
 * @returns ok: true with the parsed policy, or ok: false when the fields could not be read.
 *   `notes` are plain-words messages for HR (what happened + what to do); `detail` is the
 *   technical cause for IT, when there was one.
 */
async function readDocument(buffer, mime) {
  const started = Date.now();
  let pageTexts = [];
  let pageItems = [];
  let pageCount = null;
  let textSource = 'NONE';
  const notes = [];
  const details = [];
  const failed = () => ({ ok: false, textSource, pageCount, notes, detail: details.join(' | ') || null, processingTimeMs: Date.now() - started });

  if (mime === 'application/pdf') {
    try {
      const pages = await extractPages(buffer);
      pageTexts = pages.pageTexts;
      pageItems = pages.pageItems;
      pageCount = pages.numPages;
      if (pages.fullText.replace(/\s/g, '').length >= MIN_TEXT_CHARS) textSource = 'TEXT_LAYER';
    } catch (err) {
      const code = pdfProblem(err);
      details.push(technical(err));
      // A password stops OCR too: say so straight away.
      if (code === 'PDF_PASSWORD') { notes.push(reason(code)); return failed(); }
      if (code === 'PDF_DAMAGED') notes.push(reason(code));
    }
  }

  if (textSource === 'NONE') {
    let ocr;
    try {
      ocr = await ocrBuffer(buffer, mime);
    } catch (err) {
      details.push(technical(err));
      const code = ocrProblem(err);
      if (!notes.includes(reason(code))) notes.push(reason(code));
      return failed();
    }
    if (ocr.ok && ocr.pageTexts.join('').replace(/\s/g, '').length >= 50) {
      pageTexts = ocr.pageTexts;
      pageItems = [];
      pageCount = pageCount ?? ocr.pageTexts.length;
      textSource = 'OCR';
      // A damaged PDF that OCR could still read is fine: drop the scary note.
      notes.length = 0;
    } else {
      if (!ocr.ok) details.push(ocr.reason);
      notes.push(reason(ocr.ok ? 'OCR_LITTLE_TEXT' : 'OCR_MISSING'));
      return failed();
    }
  }

  const fullText = pageTexts.join('\n');
  let parsed;
  let reader;
  const format = detectFormat(fullText, pageTexts);
  if (format) {
    try {
      parsed = parseByFormat({ fullText, pageTexts, pageItems });
      reader = format.id;
    } catch (err) {
      details.push(technical(err));
      notes.push(`The ${format.id} reader could not finish this file, so the general reader was used. Please check every field.`);
    }
  }
  if (!parsed) {
    parsed = readGeneric({ fullText });
    reader = 'GENERIC';
    if (!notes.length) notes.push('This insurer layout has no dedicated reader: the general reader found the values. Please check every field.');
  }
  parsed.members = parsed.members || [];

  const extraction = toExtractionResult(parsed, { pagesAnalyzed: pageCount, processingTimeMs: Date.now() - started });
  // General-reader and OCR values are never "high" confidence.
  if (reader === 'GENERIC' || textSource === 'OCR') {
    for (const f of extraction.fields) {
      if (f.confidence === 'high') { f.confidence = 'medium'; f.confidenceScore = Math.min(f.confidenceScore, 75); }
    }
  }
  return {
    ok: true,
    reader,
    textSource,
    pageCount,
    notes,
    detail: details.join(' | ') || null,
    parsed,
    extraction,
    // Kept in memory only, for employee-ID lookups in the address and page text.
    searchText: fullText.slice(0, 20000),
    processingTimeMs: Date.now() - started,
  };
}

module.exports = { readDocument };
