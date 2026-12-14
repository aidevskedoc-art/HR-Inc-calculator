/**
 * Local OCR for photos and scanned PDFs, using the server's own tools:
 *   - poppler `pdftoppm` to turn PDF pages into images
 *   - `tesseract` to read the text
 * On Ubuntu: sudo apt install tesseract-ocr poppler-utils
 *
 * Nothing leaves the server (decision D12). Temporary page images are written
 * to a private temp folder and deleted straight after, even on failure.
 * When the tools are not installed, OCR reports "unavailable" and the
 * document goes to HR for manual entry instead of failing.
 */
const { execFile } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const config = require('../../config');

const TESSERACT = config.ocr.tesseract;
const PDFTOPPM = config.ocr.pdftoppm;
const MAX_OCR_PAGES = 6;
const TIMEOUT_MS = 90_000;

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: TIMEOUT_MS, maxBuffer: 20 * 1024 * 1024, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; reject(err); } else resolve(stdout);
    });
  });
}

let availability = null;
async function ocrAvailable() {
  if (availability === null) {
    availability = await Promise.all([
      run(TESSERACT, ['--version']).then(() => true, () => false),
      run(PDFTOPPM, ['-v']).then(() => true, () => false),
    ]).then(([tesseract, pdftoppm]) => ({ tesseract, pdftoppm }));
  }
  return availability;
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ocr-'));
  try {
    await fs.chmod(dir, 0o700).catch(() => {});
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function ocrImageFile(file) {
  // --psm 6: a uniform block of text suits schedule tables better than the default.
  return run(TESSERACT, [file, 'stdout', '-l', 'eng', '--psm', '6']);
}

/**
 * @returns {Promise<{ ok: boolean, reason?: string, pageTexts?: string[] }>}
 */
async function ocrBuffer(buffer, mime) {
  const tools = await ocrAvailable();
  if (!tools.tesseract) return { ok: false, reason: 'OCR is not installed on the server (tesseract-ocr)' };
  if (mime === 'application/pdf' && !tools.pdftoppm) return { ok: false, reason: 'PDF rendering is not installed on the server (poppler-utils)' };

  return withTempDir(async (dir) => {
    if (mime === 'application/pdf') {
      const src = path.join(dir, 'in.pdf');
      await fs.writeFile(src, buffer, { mode: 0o600 });
      await run(PDFTOPPM, ['-r', '300', '-gray', '-png', '-f', '1', '-l', String(MAX_OCR_PAGES), src, path.join(dir, 'page')]);
      const pages = (await fs.readdir(dir)).filter((f) => f.startsWith('page') && f.endsWith('.png')).sort();
      const pageTexts = [];
      for (const p of pages) pageTexts.push(await ocrImageFile(path.join(dir, p)));
      return { ok: true, pageTexts };
    }
    const src = path.join(dir, mime === 'image/png' ? 'in.png' : 'in.jpg');
    await fs.writeFile(src, buffer, { mode: 0o600 });
    return { ok: true, pageTexts: [await ocrImageFile(src)] };
  });
}

module.exports = { ocrBuffer, ocrAvailable };
