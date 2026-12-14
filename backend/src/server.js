const config = require('./config'); // validates .env first; exits on bad settings
const os = require('os');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const db = require('./db');

const authRouter = require('./routes/auth.routes');
const unitsRouter = require('./routes/units.routes');
const usersRouter = require('./routes/users.routes');
const auditLogsRouter = require('./routes/audit-logs.routes');
const employeesRouter = require('./routes/employees.routes');
const rulesRouter = require('./routes/rules.routes');
const documentsRouter = require('./routes/documents.routes');
const claimsRouter = require('./routes/claims.routes');
const payoutsRouter = require('./routes/payouts.routes');
const recoveriesRouter = require('./routes/recoveries.routes');
const reportsRouter = require('./routes/reports.routes');
const todoRouter = require('./routes/todo.routes');
const { seedDefaultRuleSet, ruleSetFor } = require('./services/rules.service');
const { requeuePending } = require('./services/documents.service');
const { nextPayoutMonth, monthLabel } = require('./modules/workflow/calendar');
const { ocrAvailable } = require('./modules/documents/ocr');
const { requireAuthExcept, requirePasswordChanged } = require('./middleware/auth');

const app = express();

/** The URLs the API answers on: localhost, plus this PC's network IPs when bound to all addresses. */
function listenUrls() {
  const port = config.port;
  if (!['0.0.0.0', '::'].includes(config.host)) return [`http://${config.host}:${port}`];
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);
  return [`http://localhost:${port}`, ...ips.map((ip) => `http://${ip}:${port}`)];
}

app.disable('x-powered-by');
// Honour X-Forwarded-For only from Nginx, so req.ip (rate limiting, audit log) can't be forged.
app.set('trust proxy', config.trustProxy);

// Security headers. The API serves JSON only, so the strictest CSP applies.
app.use(
  helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  }),
);
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store'); // responses hold personal data: never cache
  next();
});

// CORS: in production only the configured origins (config.js refuses to start without them).
// In development the Angular dev server proxies /api, but the browser still sends an Origin
// header on POST (http://localhost:4700, http://<LAN-IP>:4700, ...), which the proxy passes on.
// With CORS_ORIGIN left empty in development, any origin is accepted; set CORS_ORIGIN to restrict it.
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true); // same-origin, curl, server-to-server
      if (config.corsOrigins.includes(origin)) return callback(null, true);
      if (!config.isProd && config.corsOrigins.length === 0) return callback(null, true);
      return callback(Object.assign(new Error('This origin is not allowed'), { status: 403 }));
    },
    credentials: false,
  }),
);

app.use(express.json({ limit: '1mb' }));

// Rate limits: tight on login (password guessing), looser for everything else.
app.use(
  '/api/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many sign-in attempts. Please wait 15 minutes.' } }),
);
app.use(
  '/api',
  rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down.' } }),
);

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// Every /api route needs a signed-in user — secure by default. Only the health
// probe and the login itself are public.
app.use('/api', requireAuthExcept(['/api/health', '/api/auth/login']));
// A fresh or reset account can do nothing but change its password.
app.use('/api', requirePasswordChanged(['/api/health', '/api/auth/login', '/api/auth/me', '/api/auth/change-password', '/api/auth/logout']));

app.use('/api/auth', authRouter);
app.use('/api/units', unitsRouter);
app.use('/api/users', usersRouter);
app.use('/api/audit-logs', auditLogsRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/rules', rulesRouter);
app.use('/api/documents', documentsRouter);
app.use('/api/claims', claimsRouter);
app.use('/api/payouts', payoutsRouter);
app.use('/api/recoveries', recoveriesRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/todo', todoRouter);

// GET /api/system — what this server can do, and the payout calendar from the active rule set.
app.get('/api/system', async (req, res, next) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const rules = await ruleSetFor(today);
    const nextPayout = nextPayoutMonth(today, rules.settings.payoutMonths);
    res.json({
      ocr: await ocrAvailable(),
      encryption: !!config.files.encryptionKey,
      payoutMonths: rules.settings.payoutMonths,
      workflow: config.workflow.mode, // HR_ONLY: no Audit step, no payout approval
      nextPayout,
      nextPayoutLabel: monthLabel(nextPayout),
    });
  } catch (err) {
    next(err);
  }
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Messages a route chose to send go to the caller. Anything unexpected is
// logged here and answered with a plain sentence: database and file-system
// errors name tables, columns and paths, which nobody outside needs to see.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // A download that fails half-way: the response has started, so Express just closes it.
  if (res.headersSent) return next(err);
  if (err.name === 'MulterError') return res.status(400).json({ error: err.message });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  // eslint-disable-next-line no-console
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server. Please try again.' : err.message });
});

async function start() {
  await db.ensureSchema();
  await seedDefaultRuleSet();
  // eslint-disable-next-line no-console
  console.log('Database schema ready.');
  const ocr = await ocrAvailable();
  if (!ocr.tesseract || !ocr.pdftoppm) {
    // eslint-disable-next-line no-console
    console.warn('OCR tools not found: photos and scanned PDFs will go to HR for manual entry. On Ubuntu: sudo apt install tesseract-ocr poppler-utils');
  }
  if (!config.files.encryptionKey) {
    // eslint-disable-next-line no-console
    console.warn('FILE_ENCRYPTION_KEY is not set: document upload is disabled until it is.');
  } else {
    const pending = await requeuePending();
    // eslint-disable-next-line no-console
    if (pending) console.log(`Reading ${pending} document(s) left unread when the server last stopped.`);
  }
  app.listen(config.port, config.host, () => {
    // eslint-disable-next-line no-console
    console.log(`Insurance Reimbursement API listening on:\n${listenUrls().map((u) => `  ${u}`).join('\n')}`);
  });
}

if (require.main === module) {
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
}

module.exports = app;
