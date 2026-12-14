/**
 * Reads and checks every setting once, at start-up. A missing or weak secret
 * stops the server with a clear message instead of running insecurely.
 */
require('dotenv').config();
const path = require('path');
const { z } = require('zod');

const isProd = process.env.NODE_ENV === 'production';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().positive().default(4600),
  TRUST_PROXY: z.string().default('loopback'),
  CORS_ORIGIN: z.string().optional().default(''),

  PGHOST: z.string().default('localhost'),
  PGPORT: z.coerce.number().int().positive().default(5432),
  PGDATABASE: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'letters, digits and underscore only'),
  PGUSER: z.string().min(1),
  PGPASSWORD: z.string().min(1),
  PGSSL: z.enum(['true', 'false']).default('false'),
  PG_POOL_MAX: z.coerce.number().int().positive().default(10),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 random characters'),
  JWT_EXPIRES_IN: z.string().default('2h'),

  FILE_ENCRYPTION_KEY: z
    .string()
    .optional()
    .refine((v) => !v || Buffer.from(v, 'base64').length === 32, 'FILE_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  STORAGE_DIR: z.string().default('./storage'),

  // OCR tools. Plain names work when they are on PATH (Ubuntu: apt install tesseract-ocr poppler-utils).
  // On Windows give the full path to the .exe files.
  TESSERACT_CMD: z.string().min(1).default('tesseract'),
  PDFTOPPM_CMD: z.string().min(1).default('pdftoppm'),

  // First title row of the client-format Excel reports: "<REPORT_ORG_NAME> - <UNIT>".
  REPORT_ORG_NAME: z.string().trim().min(1).max(80).default('YASHODA HOSPITAL'),

  // HR_ONLY (default, client 09-Dec-2026): the app is for the HR insurance team only. HR confirms each claim's
  // amount and marks payouts paid; no Internal Audit step, no payout approval, no Audit sheet in the Excel.
  // FULL: HR → Internal Audit → Approver, as first planned (all of it is still in the code).
  WORKFLOW: z.enum(['HR_ONLY', 'FULL']).default('HR_ONLY'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
  // eslint-disable-next-line no-console
  console.error(`Configuration error — fix backend/.env:\n${lines.join('\n')}`);
  process.exit(1);
}

const env = parsed.data;
const corsOrigins = env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);

if (isProd) {
  const problems = [];
  if (!corsOrigins.length) problems.push('CORS_ORIGIN must be set in production');
  if (!env.FILE_ENCRYPTION_KEY) problems.push('FILE_ENCRYPTION_KEY must be set in production');
  if (['postgres', 'root', 'admin'].includes(env.PGUSER.toLowerCase())) {
    problems.push('PGUSER must be the application login, not a superuser');
  }
  if (problems.length) {
    // eslint-disable-next-line no-console
    console.error(`Refusing to start in production:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
}

module.exports = {
  isProd,
  host: env.HOST,
  port: env.PORT,
  trustProxy: env.TRUST_PROXY,
  corsOrigins,
  db: {
    host: env.PGHOST,
    port: env.PGPORT,
    database: env.PGDATABASE,
    user: env.PGUSER,
    password: env.PGPASSWORD,
    ssl: env.PGSSL === 'true' ? { rejectUnauthorized: true } : false,
    max: env.PG_POOL_MAX,
  },
  jwt: { secret: env.JWT_SECRET, expiresIn: env.JWT_EXPIRES_IN },
  files: {
    encryptionKey: env.FILE_ENCRYPTION_KEY ? Buffer.from(env.FILE_ENCRYPTION_KEY, 'base64') : null,
    storageDir: path.resolve(__dirname, '..', env.STORAGE_DIR),
  },
  ocr: { tesseract: env.TESSERACT_CMD, pdftoppm: env.PDFTOPPM_CMD },
  reports: { orgName: env.REPORT_ORG_NAME },
  workflow: { mode: env.WORKFLOW, hrOnly: env.WORKFLOW === 'HR_ONLY' },
};
