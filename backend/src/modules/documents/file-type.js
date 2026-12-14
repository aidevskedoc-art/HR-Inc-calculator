/**
 * Decides the real file type from its first bytes. The file name and the
 * browser's MIME type are never trusted: a renamed .exe must not pass as a PDF.
 */
const SIGNATURES = [
  { mime: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
];

function detectFileType(buffer) {
  if (!buffer || buffer.length < 8) return null;
  // Some PDF writers put a few bytes of junk before %PDF-; allow up to 1 KB.
  const sig = SIGNATURES.find((s) => s.test(buffer));
  if (sig) return { mime: sig.mime, ext: sig.ext };
  const head = buffer.subarray(0, 1024).toString('latin1');
  if (head.includes('%PDF-')) return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

/** Refuses PDFs with embedded JavaScript or auto-run actions: policy schedules never need them. */
function pdfHasActiveContent(buffer) {
  const text = buffer.toString('latin1');
  return /\/JavaScript\b|\/JS\s*[(<]|\/Launch\b|\/EmbeddedFile\b/.test(text);
}

module.exports = { detectFileType, pdfHasActiveContent };
