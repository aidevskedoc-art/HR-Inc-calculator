/** Small helpers shared by every route: typed errors, body validation, async handlers, paging. */
const crypto = require('crypto');
const multer = require('multer');

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

/** Validates with a zod schema; a failure becomes a 400 with the first problem in plain words. */
function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue.path.length ? `${issue.path.join('.')}: ` : '';
  throw new HttpError(400, `${field}${issue.message}`);
}

/** Wraps an async route so thrown errors reach the error handler. */
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function paging(query, { defaultSize = 50, maxSize = 200 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const size = Math.min(maxSize, Math.max(1, Number.parseInt(query.size, 10) || defaultSize));
  return { page, size, offset: (page - 1) * size };
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/** Excel uploads: memory only (never written unencrypted), one file, 10 MB. */
const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(xlsx|xls)$/i.test(file.originalname);
    cb(ok ? null : new HttpError(400, 'Only .xlsx or .xls files are accepted'), ok);
  },
});

/** Excel files start with a ZIP header (xlsx) or the OLE2 header (xls). Checked on the bytes, not the name. */
function assertExcelBytes(buffer) {
  const zip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const ole = buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (!zip && !ole) throw new HttpError(400, 'The file is not a real Excel workbook');
}

/** Rejects non-numeric :id style parameters before they reach SQL. */
function numericParams(router, ...names) {
  for (const name of names) {
    router.param(name, (req, res, next, value) => (/^\d{1,9}$/.test(value) ? next() : next(new HttpError(400, `Invalid ${name}`))));
  }
}

module.exports = { HttpError, parse, route, paging, sha256, excelUpload, assertExcelBytes, numericParams };
