-- Insurance Reimbursement — database schema.
-- Applied at every backend start (src/db.js ensureSchema), so every statement
-- is safe to repeat: CREATE ... IF NOT EXISTS, ADD COLUMN IF NOT EXISTS.
--
-- Phase 0: units, users, roles, unit access and the audit trail.
-- Later phases add employees, rule sets, documents, policies, claims,
-- calculations, audit reviews, payouts and EMI schedules (PROJECT-PLAN §10).

-- ---------------------------------------------------------------------------
-- Units (hospital locations). The same reimbursement policy applies to all
-- units (D11). Admin maintains the list; users are granted the units they handle.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS units (
  id          SERIAL PRIMARY KEY,
  code        VARCHAR(16) NOT NULL,
  name        VARCHAR(64) NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS units_code_key ON units(LOWER(code));
CREATE UNIQUE INDEX IF NOT EXISTS units_name_key ON units(LOWER(name));

INSERT INTO units (code, name) VALUES
  ('HTC', 'Hitech City'),
  ('SMJ', 'Somajiguda'),
  ('SEC', 'Secunderabad'),
  ('MLK', 'Malakpet')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Users. Roles (PROJECT-PLAN §3):
--   ADMIN    users, rule sets, master imports
--   HR       upload, verify, calculate, submit to Audit
--   AUDITOR  review, adjust with remark, approve / send back
--   APPROVER approve quarterly payouts and exceptions
--   VIEWER   read-only reports
-- token_version is bumped on logout, password change, role change or
-- deactivation, which invalidates every token issued before it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                     SERIAL PRIMARY KEY,
  employee_id            VARCHAR(20)  NOT NULL,
  username               VARCHAR(50)  NOT NULL,
  password_hash          TEXT         NOT NULL,
  full_name              VARCHAR(150) NOT NULL,
  role                   VARCHAR(16)  NOT NULL DEFAULT 'VIEWER',
  email                  VARCHAR(150),
  is_active              BOOLEAN      NOT NULL DEFAULT true,
  must_change_password   BOOLEAN      NOT NULL DEFAULT true,
  failed_login_attempts  INTEGER      NOT NULL DEFAULT 0,
  locked_until           TIMESTAMPTZ,
  last_login_at          TIMESTAMPTZ,
  password_changed_at    TIMESTAMPTZ,
  token_version          INTEGER      NOT NULL DEFAULT 0,
  created_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_key    ON users(LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS users_employee_id_key ON users(LOWER(employee_id));

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_chk;
ALTER TABLE users ADD CONSTRAINT users_role_chk
  CHECK (role IN ('ADMIN', 'HR', 'AUDITOR', 'APPROVER', 'VIEWER'));

CREATE TABLE IF NOT EXISTS user_units (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  unit_id     INTEGER NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  granted_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, unit_id)
);

-- ---------------------------------------------------------------------------
-- Audit trail: who did what, to what, from where. Includes views and
-- downloads of documents (PROJECT-PLAN §12). Rows are never updated or deleted
-- by the application.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id              BIGSERIAL PRIMARY KEY,
  actor_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  entity_type     VARCHAR(50),
  entity_id       VARCHAR(50),
  action          VARCHAR(50) NOT NULL,
  details         JSONB,
  ip_address      VARCHAR(45),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx   ON audit_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS audit_logs_target_idx  ON audit_logs(target_user_id);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx  ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);

-- ===========================================================================
-- Phase 1 — employees, company policies, custom eligibility, rule sets, imports
-- ===========================================================================

-- Every Excel import is staged first (preview), then committed. The staged
-- rows are kept for traceability and cleared of personal data after commit.
CREATE TABLE IF NOT EXISTS import_batches (
  id            SERIAL PRIMARY KEY,
  kind          VARCHAR(32) NOT NULL,          -- EMPLOYEE_MASTER | DARWINBOX_CLAIMS
  file_name     VARCHAR(255) NOT NULL,
  file_hash     VARCHAR(64) NOT NULL,
  unit_id       INTEGER REFERENCES units(id),
  status        VARCHAR(16) NOT NULL DEFAULT 'PREVIEW',  -- PREVIEW | COMMITTED | DISCARDED
  summary       JSONB,
  rows          JSONB,
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  committed_at  TIMESTAMPTZ
);

-- Employee master. Only the columns the rules need (data minimisation:
-- personal mobile numbers are not imported).
CREATE TABLE IF NOT EXISTS employees (
  id                    SERIAL PRIMARY KEY,
  employee_id           VARCHAR(20)  NOT NULL,
  full_name             VARCHAR(150) NOT NULL,
  doj                   DATE,
  dob                   DATE,
  gender                VARCHAR(16),
  category              VARCHAR(32),              -- General | Nursing | Technical | Medical | ...
  department            VARCHAR(100),
  designation           VARCHAR(100),
  unit_id               INTEGER REFERENCES units(id),
  employment_status     VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',   -- ACTIVE | RESIGNED | ABSCONDED | INACTIVE
  insurance_status      VARCHAR(64),              -- "Self Insurance", "Active - Through Company", ...
  insurance_sub_status  VARCHAR(64),
  hr_remarks            TEXT,
  last_import_id        INTEGER REFERENCES import_batches(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS employees_employee_id_key ON employees(UPPER(employee_id));
CREATE INDEX IF NOT EXISTS employees_name_idx ON employees(LOWER(full_name));
CREATE INDEX IF NOT EXISTS employees_unit_idx ON employees(unit_id);

-- Company-arranged policies (from the master's Vendor / Policy no / EMI columns).
CREATE TABLE IF NOT EXISTS company_policies (
  id                      SERIAL PRIMARY KEY,
  employee_ref            INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  vendor                  VARCHAR(150),
  policy_number           VARCHAR(64),
  plan                    VARCHAR(16),
  sum_insured             NUMERIC(14,2),
  start_date              DATE,
  end_date                DATE,
  premium                 NUMERIC(14,2),
  company_contribution    NUMERIC(14,2),
  employee_contribution   NUMERIC(14,2),
  emi_count               INTEGER,
  emi_start               DATE,
  emi_end                 DATE,
  source_import_id        INTEGER REFERENCES import_batches(id),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS company_policies_key ON company_policies(employee_ref, COALESCE(policy_number, ''), COALESCE(start_date, DATE '1900-01-01'));
CREATE INDEX IF NOT EXISTS company_policies_policy_no_idx ON company_policies(UPPER(policy_number));

-- D4: HR-entered custom eligibility (e.g. managers' CTC amount). Never deleted; revoked instead.
CREATE TABLE IF NOT EXISTS custom_eligibility (
  id              SERIAL PRIMARY KEY,
  employee_ref    INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reason          TEXT NOT NULL,
  reference       VARCHAR(150),                 -- offer / appointment letter reference
  effective_from  DATE NOT NULL,
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ,
  revoked_by      INTEGER REFERENCES users(id),
  revoke_reason   TEXT
);
CREATE INDEX IF NOT EXISTS custom_eligibility_emp_idx ON custom_eligibility(employee_ref) WHERE revoked_at IS NULL;

-- Versioned rule sets (§6). A claim uses the version in force on its policy start date.
CREATE TABLE IF NOT EXISTS rule_sets (
  id              SERIAL PRIMARY KEY,
  code            VARCHAR(32) NOT NULL,
  name            VARCHAR(150) NOT NULL,
  effective_from  DATE NOT NULL,
  effective_to    DATE,
  settings        JSONB NOT NULL,
  slabs           JSONB NOT NULL,
  status          VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',   -- DRAFT | ACTIVE | RETIRED
  notes           TEXT,
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS rule_sets_code_key ON rule_sets(code);

-- ===========================================================================
-- Phase 3 — documents and what was read from them
-- ===========================================================================
CREATE TABLE IF NOT EXISTS documents (
  id                SERIAL PRIMARY KEY,
  original_name     VARCHAR(255) NOT NULL,
  mime_type         VARCHAR(64)  NOT NULL,
  size_bytes        INTEGER      NOT NULL,
  sha256            VARCHAR(64)  NOT NULL,
  storage_key       VARCHAR(80)  NOT NULL,      -- random name of the encrypted file
  enc_iv            VARCHAR(32)  NOT NULL,
  enc_tag           VARCHAR(32)  NOT NULL,
  page_count        INTEGER,
  text_source       VARCHAR(16),                -- TEXT_LAYER | OCR | NONE
  status            VARCHAR(24)  NOT NULL DEFAULT 'UPLOADED',
                    -- UPLOADED | READ | NEEDS_MANUAL | LINKED | DUPLICATE | FAILED
  source_format     VARCHAR(64),
  confidence        INTEGER,
  employee_ref      INTEGER REFERENCES employees(id),
  link_method       VARCHAR(24),                -- FILE_NAME | ADDRESS_ID | POLICY_NO | NAME_DOB | MANUAL
  duplicate_of      INTEGER REFERENCES documents(id),
  error_message     TEXT,
  uploaded_by       INTEGER REFERENCES users(id),
  uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at           TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS documents_sha_idx ON documents(sha256);
CREATE INDEX IF NOT EXISTS documents_employee_idx ON documents(employee_ref);
-- error_message: plain words for HR (what happened + what to do). error_detail: the technical cause, for IT.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS error_detail TEXT;
-- "Not linked" is explained by the screen itself now; old stored link notes went stale once a document linked.
UPDATE documents SET error_message = NULL WHERE error_message LIKE 'No employee match%';

-- A policy as read from a document and verified by HR.
CREATE TABLE IF NOT EXISTS policies (
  id                  SERIAL PRIMARY KEY,
  document_id         INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  employee_ref        INTEGER REFERENCES employees(id),
  source              VARCHAR(16) NOT NULL DEFAULT 'SELF',     -- SELF | COMPANY
  insurer             VARCHAR(255),
  policy_number       VARCHAR(128),
  policyholder_name   VARCHAR(255),
  plan_name           VARCHAR(255),
  start_date          DATE,
  end_date            DATE,
  sum_insured         NUMERIC(14,2),
  premium_before_gst  NUMERIC(14,2),
  gst                 NUMERIC(14,2),
  total_premium       NUMERIC(14,2),
  receipt_number      VARCHAR(64),
  verified_by         INTEGER REFERENCES users(id),
  verified_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS policies_document_key ON policies(document_id);
CREATE INDEX IF NOT EXISTS policies_number_idx ON policies(UPPER(policy_number));

CREATE TABLE IF NOT EXISTS insured_members (
  id          SERIAL PRIMARY KEY,
  policy_id   INTEGER NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  name        VARCHAR(255) NOT NULL,
  relation    VARCHAR(32),
  dob         DATE,
  age         INTEGER,
  gender      VARCHAR(16),
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS insured_members_policy_idx ON insured_members(policy_id);

CREATE TABLE IF NOT EXISTS extraction_fields (
  id                SERIAL PRIMARY KEY,
  document_id       INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  path              VARCHAR(128) NOT NULL,
  label             VARCHAR(255) NOT NULL,
  value_text        TEXT,
  confidence        VARCHAR(16),
  confidence_score  INTEGER,
  source_page       INTEGER,
  verified          BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS extraction_fields_key ON extraction_fields(document_id, path);

-- ===========================================================================
-- Phase 4 — claims, calculations, audit
-- ===========================================================================
CREATE TABLE IF NOT EXISTS claims (
  id                  SERIAL PRIMARY KEY,
  claim_no            VARCHAR(24) NOT NULL,
  employee_ref        INTEGER NOT NULL REFERENCES employees(id),
  unit_id             INTEGER REFERENCES units(id),
  source              VARCHAR(16) NOT NULL DEFAULT 'SELF',     -- SELF | COMPANY
  policy_year         INTEGER NOT NULL DEFAULT 1,
  status              VARCHAR(16) NOT NULL DEFAULT 'UPLOADED',
                      -- UPLOADED | VERIFY | CALCULATED | IN_AUDIT | APPROVED | REJECTED | PAID
  darwinbox_ref       VARCHAR(64),
  claimed_premium     NUMERIC(14,2),            -- as typed by the employee in Darwinbox
  claim_date          DATE,
  already_paid        NUMERIC(12,2) NOT NULL DEFAULT 0,
  hr_amount           NUMERIC(12,2),
  audit_amount        NUMERIC(12,2),
  final_amount        NUMERIC(12,2),
  rejection_reason    TEXT,
  hr_remarks          TEXT,
  audit_remarks       TEXT,
  submitted_by        INTEGER REFERENCES users(id),
  submitted_at        TIMESTAMPTZ,
  audited_by          INTEGER REFERENCES users(id),
  audited_at          TIMESTAMPTZ,
  payout_batch_id     INTEGER,
  created_by          INTEGER REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS claims_no_key ON claims(claim_no);
CREATE INDEX IF NOT EXISTS claims_status_idx ON claims(status);
CREATE INDEX IF NOT EXISTS claims_employee_idx ON claims(employee_ref);
CREATE SEQUENCE IF NOT EXISTS claim_no_seq START 1;
-- The claim's own Darwinbox row as the employee typed it (insurer, policy no., period, premium, covered members,
-- documents, event type, form name …). Written back as the "HR" sheet of the Pre-Audit Excel, as the client keeps it.
ALTER TABLE claims ADD COLUMN IF NOT EXISTS darwinbox_row JSONB;
-- HR changed the calculated amount by hand (user, 10-Dec-2026: any HR user or Admin, reason required).
-- hr_amount then holds the changed amount; the rules' amount stays here and in calculations.
-- Calculating again puts the rules' amount back and clears these four.
ALTER TABLE claims ADD COLUMN IF NOT EXISTS amount_changed_from NUMERIC(12,2);
ALTER TABLE claims ADD COLUMN IF NOT EXISTS amount_change_reason TEXT;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS amount_changed_by INTEGER REFERENCES users(id);
ALTER TABLE claims ADD COLUMN IF NOT EXISTS amount_changed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS claim_policies (
  claim_id   INTEGER NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  policy_id  INTEGER NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  PRIMARY KEY (claim_id, policy_id)
);

-- Every calculation is kept: input snapshot, rule version, steps, result.
CREATE TABLE IF NOT EXISTS calculations (
  id              SERIAL PRIMARY KEY,
  claim_id        INTEGER NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  rule_set_id     INTEGER NOT NULL REFERENCES rule_sets(id),
  input_snapshot  JSONB NOT NULL,
  result          JSONB NOT NULL,
  amount          NUMERIC(12,2) NOT NULL,
  eligible        BOOLEAN NOT NULL,
  calculated_by   INTEGER REFERENCES users(id),
  calculated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calculations_claim_idx ON calculations(claim_id, calculated_at DESC);

-- ===========================================================================
-- Phase 5 / 6 — EMI recovery, recoveries, payouts
-- ===========================================================================
CREATE TABLE IF NOT EXISTS emi_schedules (
  id                  SERIAL PRIMARY KEY,
  company_policy_id   INTEGER NOT NULL REFERENCES company_policies(id) ON DELETE CASCADE,
  instalment_no       INTEGER NOT NULL,
  due_month           DATE NOT NULL,           -- first day of the payroll month
  amount              NUMERIC(12,2) NOT NULL,
  status              VARCHAR(16) NOT NULL DEFAULT 'DUE',   -- DUE | DEDUCTED | WAIVED
  UNIQUE (company_policy_id, instalment_no)
);

CREATE TABLE IF NOT EXISTS recoveries (
  id              SERIAL PRIMARY KEY,
  employee_ref    INTEGER NOT NULL REFERENCES employees(id),
  claim_id        INTEGER REFERENCES claims(id),
  reason          VARCHAR(32) NOT NULL,         -- EXIT_WITHIN_6_MONTHS | MOVE_OUT | DUPLICATE | OTHER
  exit_date       DATE,
  amount          NUMERIC(12,2) NOT NULL,
  calculation     JSONB,
  status          VARCHAR(16) NOT NULL DEFAULT 'OPEN',   -- OPEN | RECOVERED | WAIVED
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payout_batches (
  id                  SERIAL PRIMARY KEY,
  payout_month        DATE NOT NULL,            -- first day of Jan / Apr / Jul / Oct (or exception)
  is_exception        BOOLEAN NOT NULL DEFAULT false,
  exception_ref       VARCHAR(150),             -- CFO approval reference (§4g)
  status              VARCHAR(16) NOT NULL DEFAULT 'DRAFT',   -- DRAFT | APPROVED | PAID
  total_amount        NUMERIC(14,2) NOT NULL DEFAULT 0,
  claim_count         INTEGER NOT NULL DEFAULT 0,
  created_by          INTEGER REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by         INTEGER REFERENCES users(id),
  approved_at         TIMESTAMPTZ,
  paid_at             TIMESTAMPTZ
);
-- Units the batch's claims belong to, so a user only sees batches of their own units.
ALTER TABLE payout_batches ADD COLUMN IF NOT EXISTS unit_ids INTEGER[];
UPDATE payout_batches b
   SET unit_ids = (SELECT array_agg(DISTINCT c.unit_id) FROM claims c WHERE c.payout_batch_id = b.id AND c.unit_id IS NOT NULL)
 WHERE b.unit_ids IS NULL;

-- Claims approved at ₹0 could never be paid (payouts take amounts above zero): close them as not eligible.
UPDATE claims SET status = 'REJECTED', rejection_reason = COALESCE(rejection_reason, 'Not eligible: approved amount was ₹0'), updated_at = now()
 WHERE status = 'APPROVED' AND COALESCE(final_amount, 0) = 0 AND payout_batch_id IS NULL;

ALTER TABLE claims DROP CONSTRAINT IF EXISTS claims_payout_batch_fk;
ALTER TABLE claims ADD CONSTRAINT claims_payout_batch_fk
  FOREIGN KEY (payout_batch_id) REFERENCES payout_batches(id) ON DELETE SET NULL;
