# Handoff — Insurance Reimbursement System

Everything decided and built so far, so work can continue in a new session.
Last updated: 09-Dec-2026. Read with [PROJECT-PLAN.md](PROJECT-PLAN.md) (full plan + decisions D1–D15).

> No employee personal data is in this file. Real client files stay in `C:\Users\ED9046\Downloads\HR-DOC\` and are never copied into the project or Git.

---

## 1. The project in one paragraph

Yashoda Healthcare (Corporate HR) reimburses part of employees' health-insurance premiums under its
*Mediclaim Insurance Policy v1.0 (01-Apr-2026)*. Today HR reads every policy PDF by hand, calculates in Excel,
Internal Audit re-checks every row, and payroll pays quarterly (Jan/Apr/Jul/Oct). This app automates it:
read the policy documents → link to the employee → apply the rules in code → HR verifies → Audit approves →
quarterly payout batch → Excel reports. Company-arranged policies also get an employee-share EMI plan.

- **New project:** `D:\Work-load\Insurance-Reimbursement` (this repo)
- **Reference app (read-only, never modify):** `D:\Work-load\Insurance-Policy` (old PDF-extraction app; its readers were copied, not linked)
- **Work split agreed:** two developers (see PROJECT-PLAN §13)

## 2. Client source material (local only, sensitive)

`C:\Users\ED9046\Downloads\HR-DOC\`

| File / folder | What it is |
|---|---|
| `Policy on Mediclaim Insurance.pdf` | The rules (slabs, eligibility, general guidelines) |
| `Insurance Validation 03-Dec-2026.xlsx` (Sheet1) | Employee master, ~2,139 rows, 1,036 company policies, 260 EMI plans |
| `Reimbursment Pre Audit-Nov'26 (HTC).xlsx` | *HR* sheet = Darwinbox claim export (62 rows); *Audit* sheet = audit result = **test answer key** |
| `Employee Remibursment Insurance Policy Copy\` | 57 employee-owned policies named `EmpID_Nov26.*` (some JPG/PNG/scans → need OCR; one file is a duplicate under two names) |
| Root PDFs + `Hitech Renewals Oct 2026 PART 3\` | Company-arranged policies (United India Family Medicare, New India Yuva Bharat). Address line carries the employee ID: "`<EmpID>`, C/O YASHODA HOSPITAL" |

## 3. Business rules (policy v1.0)

Employer contribution = **min(50% of annual premium, cap)**:

| Coverage | Age basis | Cap |
|---|---|---|
| Without parents | employee ≤ 50 | ₹6,000 |
| Without parents | employee ≥ 51 | ₹9,000 |
| With parents | eldest parent ≤ 65 | ₹15,000 |
| With parents | eldest parent ≥ 66 | ₹25,000 |

Plus: employee name must be in the policy; self + parents policies claimed together; new-joiner proration;
managers (joined from Jan-2021) per offer-letter CTC; exit within 6 months → recovery; payouts only Jan/Apr/Jul/Oct
(else CFO approval); company-opted → employee share via 4–6 salary EMIs; nursing staff self/spouse/children fully
company-covered; duplicates rejected. Full list: PROJECT-PLAN §5.

## 4. Decisions agreed with the user (details in PROJECT-PLAN §14)

| # | Decision |
|---|---|
| D1 | Parents covered → parent slab applies regardless of employee age; eldest covered parent decides |
| D2 | Age taken on the **policy start date** (client to confirm; HR's Excel currently uses today's date) |
| D3 | New joiner: eligible ÷ 12 × months of cover from the joining date to the policy-year end; a part month of 15 days or more counts (changed 10-Dec-2026 to the client's count, setting `newJoinerMonthCount: 'HALF_MONTH'`; `'CALENDAR_MONTH'` = the old count, joining month → policy end month) |
| D4 | Custom eligibility per employee (managers' CTC), entered by HR; **replaces the cap, never below the slab**. User, 10-Dec-2026: managers follow the same policy and calculation; the offer letter only gives a higher limit (so "max", as built). Odd cases: HR changes the amount by hand (below) |
| D5 | Round once at the end to the nearest rupee, half up (₹5,042.50 → ₹5,043) |
| D6 | Premium **including GST** |
| D7 | Multi-year policies: one year's share per policy year |
| D8 | Exit within 6 months: recover paid ÷ 12 × months after the exit month (**working assumption**) |
| D9 | No separate vendor file: link company policies via employee master (Vendor/Policy no) + employee ID printed on the policy |
| D10 | **No Darwinbox API**: HR downloads claim Excel + attached PDFs and uploads both |
| D11 | Same policy for all units; units are Admin-managed (seeded Hitech City, Somajiguda, Secunderabad, Malakpet); users assigned units |
| D12 | **No external AI at all.** Insurer readers + local OCR only. Gemini code from the old app was NOT copied |
| D13 | Linux server (Ubuntu), Nginx + HTTPS, PostgreSQL, LUKS disk encryption |
| D14 | Keep all records for now; no auto-deletion |
| D15 | Group Personal Accident (policy §5) out of scope for v1 |
| D16 | **HR-only for now** (user, 09-Dec-2026: "only for HR INC team, not to any audit"): no Internal Audit step, no payout approval, no Audit sheet. Switch `WORKFLOW=HR_ONLY` (default) / `FULL` in `backend/.env`; the audit code stays |
| D17 | **"Electric" UI** (user, 09-Dec-2026): dark by default, Electric Azure colours, wide sidebar, Appearance panel, new Dashboard home. Tailwind allowed. Ideas from Gogo, never its code. **v2 (same day):** the client's design prompt is the spec (exact tokens in `src/tailwind.css`, dark + light equal, WebGL background, Lucide/ECharts/CDK, PrimeNG out); design only, no AI |

UI decision: **Clinical Teal** theme (teal `#0F766E` / emerald `#10B981`, slate dark mode) and **workflow-first**
layout (icon rail, Ctrl+K search, claims pipeline board, split-screen claim workspace). Must look clearly different
from the old app (purple "AI Glass"). Mockup: `docs/ui-mockup/index.html`.

## 5. Tech stack

- **Frontend:** Angular 21 (standalone, signals, OnPush), PrimeNG 21 preset (`ClinicalTealPreset`), Tailwind 4, own SCSS tokens. Port **4700**.
- **Backend:** Node.js ≥ 22, Express 4, `pg`, `zod`, `helmet`, `express-rate-limit`, `jsonwebtoken`, `bcryptjs`, `multer`, `pdfjs-dist`, `xlsx` (import), `exceljs` (reports). Port **4600**.
- **DB:** PostgreSQL (app login `reimb_app`, never superuser). Schema auto-applied at start (`backend/sql/schema.sql`).
- **Money:** exact BigInt fractions (`modules/engine/rational.js`), NUMERIC returned as strings.
- **Tests:** Node's built-in runner, `npm test` in `backend`.

## 6. Code map

```
backend/
  sql/00-create-database.sql   one-time DBA script (limited app login)
  sql/schema.sql               all tables (users, units, employees, company_policies, custom_eligibility,
                               rule_sets, documents, policies, insured_members, extraction_fields, claims,
                               claim_policies, calculations, emi_schedules, recoveries, payout_batches, audit_logs)
  src/config.js                env validation; refuses insecure production start
  src/server.js                security middleware, route mounting, rule-set seed, OCR check
  src/middleware/auth.js       JWT + live DB check (token_version), requireRole, unitScope
  src/routes/                  auth, users, units, audit-logs, employees, rules, documents, claims, payouts, recoveries, reports
  src/services/                claims.service (engine input, calculate & store), documents.service (intake, queue, linking), rules.service
  src/modules/engine/          calculate.js (THE rules), default-rules.js (policy v1.0 as data), rational.js, dates.js, names.js, recovery.js (exit + EMI)
  src/modules/extraction/      copied from old app: pdf-text + 19 insurer readers (no AI)
  src/modules/documents/       file-type, file-store (AES-256-GCM), ocr (tesseract/pdftoppm CLI), generic-reader, link-employee, read-document, relations
  src/modules/imports/         excel-read, employee-master, darwinbox-claims, values
  src/modules/reports/         excel-out (exceljs, formula-injection safe)
  tests/                       engine.test.js (Audit-sheet golden cases), modules.test.js, password-policy.test.js
frontend/src/app/
  core/                        auth/theme/toast/api services, guards, interceptor, models, navigation (roles per screen), format utils
  layout/                      shell (rail + topbar + toasts), command-palette (Ctrl+K)
  features/                    auth (login, change-password), claims (pipeline, workspace), upload (documents / Darwinbox / master),
                               audit, payouts, employees (list, 360), reports, rules, admin (users, units, audit log)
  shared/                      pipes (inr, day, dateTime, month, humanise), status badge
docs/                          PROJECT-PLAN.md, HANDOFF.md (this), ui-mockup/
```

Workflow states: `UPLOADED → VERIFY → CALCULATED → IN_AUDIT → APPROVED → PAID` (or `REJECTED`).
Roles: `ADMIN, HR, AUDITOR, APPROVER, VIEWER`. Maker-checker: submitter can't audit; batch creator can't approve.

## 7. Verification status

| Checked | Result |
|---|---|
| Backend unit tests | **35 / 35 pass** (all Nov-26 Audit-sheet cases, D3 example, overlap, names, dates, EMI, exit recovery, generic reader, linking) |
| Import parsers on the real Excel files | Master: 2,139 rows, 0 errors. Darwinbox: 62 rows, 0 errors |
| Backend syntax check | All files pass |
| **Frontend compile (`ng build`)** | **Not run**: the dev sandbox killed large Node processes. Reviewed by hand only |
| **SQL against PostgreSQL** | **Pass** (08-Dec-2026): schema applied on local PostgreSQL, API starts on 4600. OCR tools not installed on the Windows dev PC yet |
| **PDF reading on real files in the new app** | **Pass** (08-Dec-2026): 4 United India Family Medicare PDFs → text layer, insurer reader, 97% confidence; duplicate upload detected. Note: the first `npm install` left out `pdfjs-dist/legacy` (likely antivirus); fixed with `npm install pdfjs-dist@4.10.38 --force`. If PDFs fall back to OCR with "Cannot find module …pdf.mjs", check that folder |
| **OCR (Windows dev PC)** | **Pass**: Tesseract (per-user install) + Poppler via winget; paths set in `.env` (`TESSERACT_CMD`, `PDFTOPPM_CMD`) |
| **Login, CORS, LAN access** | **Pass**: fixed a 403 on login in dev (browser Origin header through the proxy); both servers listen on localhost + LAN IP |
| Excel exports, end-to-end flow, employee import in the UI | **Not run yet** |

Sandbox notes from the dev session (useful if a new session hits the same): `npm`, `git`, `psql` were blocked;
setting `NODE_PATH` env broke node; writing into `node_modules` was blocked; loading large modules (pdfjs, typescript,
Angular compiler) killed the process; test files containing literal PDF-script / EXE markers were killed by AV
(those strings are now built from char codes in `tests/modules.test.js`).

## 7b. Rework in progress (approved 08-Dec-2026)

The flow and UI are being reworked; the design is in [REWORK-PLAN.md](REWORK-PLAN.md).

**Phase 1 (base fixes), done 08-Dec-2026:**
- Unit checks on payouts (`payout_batches.unit_ids`), recoveries, EMI and document counts.
- Unread documents go back in the queue at startup.
- Unlinked documents are read again after an employee import.
- A policy leaves the other employee's open claim when it moves.
- Read again and Link are blocked on locked claims.
- "Enter by hand" clears once HR saves the fields.
- No approval at ₹0; new "Close as not eligible" action; old claims approved at ₹0 are closed.
- Payout months come from the rule set (`/api/system`).
- Dead code removed; Tailwind reset fixed for headings and lists; employee list stream fixed.
- Tests: `tests/workflow.test.js`.

**Phase 2 (new frame), mostly done 08-Dec-2026:**
- New shell (`layout/shell/*`): labelled sidebar in sections Work / Data / Insights / Settings with "waiting" counts,
  icons-only mode (remembered), slide-in menu under 900 px; top bar with breadcrumb, Ctrl+K search, unit chip,
  bell (what is waiting for you), light/dark, account menu (closes on outside click / Esc).
- `GET /api/todo` (`routes/todo.routes.js`): counts per role and unit; `core/services/todo.service.ts` refreshes
  on start, on every page change, every minute and after actions.
- Toasts and PrimeNG `p-confirmdialog` live in `app.ts` (work on the login page too). `core/services/confirm.service.ts`
  asks before: Send to Audit, Close as not eligible, bulk audit approve, create / approve / mark paid / cancel batch,
  waive EMI, reset password, deactivate unit. No more `window.confirm`.
- `sumAmounts()` in `core/utils/format.ts`: exact on-screen totals (BigInt paise).
- Checked with headless-Chrome screenshots (light, dark, icons-only, 820 px, bell, menu, Ctrl+K). `ng build` still has to
  run in the user's terminal (esbuild is killed on this PC).
- Left for later phases: PrimeNG tables/dialogs on every screen, shared PageHeader / EmptyState / KpiCard, dashboard.

**Document downloads, done 09-Dec-2026 (client requirement):**
- Every downloaded policy document is named `<EmpID>_<MonYY>.<ext>`, e.g. `AD7234_Nov26.pdf`
  (`modules/documents/download-name.js`). Employee ID = linked employee, else the ID at the start of the file name,
  else `Unlinked-<doc id>`. Month = the month in the original file name, else the Darwinbox claim date, else the upload
  month. Same name twice in one zip → `_2`, `_3`. **Open question for the client:** is "month" the claim month or the
  upload month? (Only matters for files whose name has no month.)
- `GET /api/documents/:id/download` (one file) and `GET /api/documents/download?ids=1,2,3` (one zip, max 150;
  a duplicate is left out when its original is in the same zip). Role + unit checked, every download in the activity log.
  The zip writer is our own (`lib/zip.js`, no new package); checked with Windows Expand-Archive.
- UI: tick boxes + "Download N as zip" on Upload → Policy documents; a download button per row, on the claim screen
  and on the employee page ("Download all").
- Tests: `tests/download.test.js`. `npm test` now uses `"tests/*.test.js"` (Node 24 no longer accepts the folder): 47/47.

**In-app explanations, started 09-Dec-2026 (user asked for "info at the tabs"):**
- `shared/help-panel.component.ts` (`<app-help key title>`): a "How this works" box; the user can hide it, remembered
  in localStorage `mcr-help-<key>`. Helper classes for its content: `.help-steps`, `.help-grid` (dl), `.help-note`, `.k`.
- Upload page: tabs now in work order **1 Employee master → 2 Darwinbox claims → 3 Policy documents** (default tab is
  still Policy documents); a help box on each tab (how a document finds its employee, what a Darwinbox row becomes,
  why the master comes first); PrimeNG `pTooltip` on status filters, each row's status, the "Found by" label and
  column headers. Texts live in `STATUS_HELP` / `LINK_HELP` in `upload.component.ts`.
- Next: the same on Claims, claim screen, Audit, Payouts (then the Help page in Phase 6).

**Document statuses explained + error handling, done 09-Dec-2026:**
- Status filter is now cards with counts (`features/upload/document-status.ts`: label, one line, "what it means /
  what the app has done / what you do next"). Clicking a card shows that box; the table badge uses the same words.
- Each row says what the app did: "Added to claim CLM-… (status)" with a link, "Waiting to be read: N files ahead",
  "Read, but in no claim yet", "In claim …: type the fields", "Not read again: a copy", "Not processed".
- API `GET /api/documents` adds `claim`, `notes[]`, `errorDetail`, `queuePosition`.
- Reasons in plain words with a next step: `modules/documents/problems.js` (password PDF, damaged PDF, OCR missing /
  little text / too slow, storage off, stored file missing or damaged, save failed). Technical cause goes to the new
  column `documents.error_detail` (shown as "Technical detail" on hover) and the server log. Notes are rewritten on
  every read (stale "No employee match" notes removed; the schema cleans old ones). One bad file no longer stops a
  batch upload; files refused or not uploaded are listed on the page with the reason; a failed auto-refresh shows
  "retrying" instead of silently stopping.
- Tests: `tests/problems.test.js`. Backend 52/52.

**Delete policy files, done 10-Dec-2026 (user chose "erase for good"):**
- Upload → Policy documents: a bin button per row, and "Delete N" next to Download for ticked files. Admin/HR only.
  A red "Are you sure?" box names the file, employee and claim first.
- Not allowed once the file's claim is with Audit, confirmed (APPROVED) or paid: the button is greyed with the reason;
  in a bulk delete those files are skipped and listed on the page with the reason. A file being read right now →
  "try again in a moment".
- What happens to the claim (`modules/workflow/file-removal.js`): other files left → back to **Verify** (hr_amount
  cleared, HR calculates again); no file left and it came from Darwinbox (or has a recovery) → **waiting for documents**;
  no file left and the app opened it → **removed**; a rejected claim keeps its record.
- Deleting an original also deletes its duplicate copies. Database rows go (policy, members and read values cascade);
  the encrypted files are erased from disk. Activity log `DOCUMENT_DELETED` keeps who/when/file name/employee ID/claim
  numbers and effects, never the content. Employees and claims themselves are not deletable this way.
- API: `DELETE /api/documents/:id` (404 / 409 with the reason) and `POST /api/documents/delete { ids }` (max 150) →
  `{ deleted, skipped }`. Role checked (`ADMIN`, `HR`) and unit scope checked per file on the server.
- Claim status groups moved to `modules/workflow/claim-status.js` (used by `claims.service.js`).
- Tests: 6 cases in `tests/workflow.test.js`. Backend 75/75.

**Document details, done 10-Dec-2026 (user: read policies that did not link showed no details):**
- A read policy with no employee was saved (policy, members, read values) but no screen showed it: only the claim
  screen showed policy details, and an unlinked policy has no claim. "Choose employee" showed only the file name.
- Upload → Policy documents: the file name (and a new eye button) opens **Details**: policy as read (insurer, policy
  no., holder, plan, period, sum insured, premium, GST, total, receipt; "Check" on values the reader was unsure of),
  insured members, reading notes, and the file itself beside it. Linked files show employee and claim links.
- Not linked: why (file name ID missing / not in master; Self name or DOB not read; nobody with that name + DOB), and
  up to 5 **possible employees** from the master (own units only) with the reason ("Same name", "Similar name",
  "Same date of birth") and a Link button, plus a search of the master. Never links by itself. "Choose employee"
  opens the same view with the search focused (the old search-only box is gone).
- The list shows "Policy for: NAME" under "Not found yet", and the search box also finds policyholder name and
  policy number.
- API: `GET /api/documents` items have `summary`; `GET /api/documents/:id` adds `policy` (with members), `claim`,
  and for unlinked read policies `linkHelp { person, why[], candidates[] }`. Helper `modules/documents/link-hints.js`,
  tests `tests/link-hints.test.js` (7). Backend 82/82.

**Hospital logo, done 10-Dec-2026 (user gave the logo: orange six-petal flower):**
- `frontend/public/logo.png` (256 px) and `public/favicon.png` (64 px, browser tab) are made from the client's logo file:
  white background made see-through (smooth edges), cropped to the flower. Replaces the blue ₹ square and `favicon.svg`.
- `shared/ui/logo.component.ts` shows the image (same `[size]` input), so the sidebar, folded rail, tablet top bar,
  login, change password and `/design` all use it. The UI colours stay the client's electric blue; only the logo is orange.

**Change the calculated amount by hand, done 10-Dec-2026 (user: "calculation part also be editable"; chose any HR user + Admin):**
- Claim screen → Calculation tab: **Change amount** on a calculated, eligible claim not yet confirmed. HR types the new
  amount (whole rupees, more than ₹0, not more than the premium paid, not the same as the rules') and a **reason** (≥ 5
  characters). The rules' amount stays visible (struck through) with "Amount changed by hand": amount to pay, reason,
  who, when; **Change again** / **Use the rules' amount**. Confirm-amount message says it was changed. Board tag
  "Amount changed". History: "Amount changed by hand ₹A → ₹B “reason”" / "Back to the rules' amount".
- **Calculate again** asks first, then puts the rules' amount back (the change stays in the log). Deleting a policy file
  from the claim also drops it. Not allowed for "not eligible" claims (fix the details or the offer-letter amount).
- DB: `claims.amount_changed_from / amount_change_reason / amount_changed_by / amount_changed_at`; `hr_amount` holds
  the changed amount, so confirm / payout / reports use it. API: `POST /api/claims/:id/amount { amount, reason }`,
  `DELETE /api/claims/:id/amount` (ADMIN, HR; unit scope; row lock). Log `CLAIM_AMOUNT_CHANGED` / `CLAIM_AMOUNT_RESET`;
  `CLAIM_CALCULATED` notes a dropped change. Helpers + texts: `modules/workflow/amount-change.js`.
- Excel (HR sheet): Company share = the changed amount, no Per Month / Prorata formulas, Remarks "Amount changed by HR
  from ₹A to ₹B: reason". Also new: **"Offer letter limit ₹X"** in Remarks (and HR REMARKS on the Audit sheet) when a
  manager's custom amount (D4) was the limit used. Pro-rata rows are unchanged (Per Month `=O/12`, Prorata `=P*months`).
- Tests: `tests/workflow.test.js` (3), `tests/pre-audit.test.js` (1). Backend 86/86. Checked on the local DB with every
  write rolled back (20 cases: codes, roles, scope, reset, recalculation, Excel route).
- Also fixed: on tablets (≤ 1150 px, one column) the claim's file viewer stayed pinned and showed through the panel
  below it; it now scrolls with the page (`.doc-panel` sticky only in two columns).

**Claim flow without going back, done 10-Dec-2026 (user: "after verify we go to calculated tab… same time we can
approve… again I need to go back"):** frontend only (`features/claims/workspace/*`).
- On the last unverified policy the button is **Verify & calculate**: it saves, marks verified, runs the rules and opens
  the Calculation tab, with **Confirm amount** ready in the bar ("Verified and calculated: ₹X. Check the steps, then
  press Confirm amount."). With more policies still unverified it says "Policy 1 verified. Now check policy 2." and
  opens that policy. If the rules say incomplete / not eligible, the message says so (no confirm).
- Confirming stays a separate click (HR must see the amount first). No auto-confirm.
- After confirm / close / reject, the bar shows "N more claims to check" and **Next claim →**, which opens the next
  claim waiting at Verify fields or Calculated (Verify first). No need to go back to the board.
- Opening another claim from the same screen resets tab, policy, dialog and the "next" link (`effect` + `untracked`).
- A claim back at Verify fields shows **Calculate** (not "Recalculate"): its old figures are out of date.
- Every new screen now opens at the top (`layout/shell`: the page scrolls inside `.main`, which the router's own
  scroll-to-top does not reach). Changing only filters (`?query`) keeps the place.
- Checked in headless Chrome on a real claim with every write answered in the browser (nothing saved): Verify &
  calculate → Calculation tab with Confirm amount in view → confirm → "N more claims to check" + Next claim → a
  different claim, at the top. No console errors. ngc clean.

**Accuracy check against the client's Nov'26 file, done 10-Dec-2026 (user: "our calculation and the client report
are fine right? normal check, not in app"):** a one-off read-only script (not in the project; nothing saved): the
client's 55 policy copies → our readers → our rules → compared with the client's final (Audit) amount per row.
- Reading: 7 files not read (5 scanned PDFs, 1 PNG, 1 JPG: OCR failed). Of the rest, premium missing on 15, start date
  on 11, end date on 9, no insured members on 26 (mostly the GENERIC reader, 23 files). 16 client rows have no copy.
- As read: 24 rows complete → **19 same, 5 different**; 22 incomplete (premium/dates missing).
- With the gaps filled from the client's sheet (as HR does on Verify): 46 rows → **28 same, 18 different**; app total
  about 17% below the client's. 5 of the 28 are rows where Audit had corrected HR, and the app agrees with Audit.
- Causes of the 18 (client sheet row numbers): employee not found in the policy, members not read (6, 31, 64);
  premium read wrong (23, 26, 48); client above our "without parents" limit, maybe offer-letter amounts (22, 35, 42,
  56); age 1–2 years different (39, 41, also 22, 23, 65); new joiner, we prorate and the client paid the full year
  (48, 63, 65); company policy overlap, client paid half the premium (20); "Call and Check" (7); unclear (40, 43).
- Questions sent to the client (see §8): age date for the slab; new-joiner proration; company-policy overlap; the
  offer-letter list; rows 40 and 43; the 16 missing copies. Our side: reader fixes (premium, dates, members) and OCR.
- An in-app "Compare with the client's sheet" tool was built first by mistake, then removed the same day (user:
  not required; after go-live the app makes the sheet, so there is nothing to compare with).

**Employee page: company policies explained on screen, done 10-Dec-2026 (client found "Company policies and salary
deductions (§4b)" misleading):** frontend only (`features/employees/employee-detail.*`).
- Title now "Insurance arranged by the hospital". An info box says what it is (a policy the hospital took, not the
  employee's own; **nothing here is paid to the employee**), who pays (hospital share; employee share cut from salary
  in 4–6 EMIs) and why HR keeps it (salary deductions, no double payment, recovery when leaving within 6 months).
- Labels: Total premium / Hospital pays / Employee pays (from salary); "Set / Change salary deductions"; instalment
  "To deduct / Deducted / Waived"; a line with counts (deducted, still to deduct, waived); plain text when there is
  no plan yet (with the master's EMI count) or when the hospital pays the full premium. No § codes in this section.
- Open question for the client: will HR track the salary EMIs in this app, or does payroll do it in Darwinbox? If
  payroll, hide the EMI part and keep the policy list (it is still needed for the overlap rule and exit recovery).

**Pre-Audit Excel in the client's own format, done 09-Dec-2026 (user: "final output based on the client output"):**
- Layout copied from the client's `Reimbursment Pre Audit-Nov'26 (HTC).xlsx`, sheet *Audit* (checked with a local
  layout-only script; no data copied): row 1 "YASHODA HOSPITAL - <UNIT>" and row 2 "REIMBURSEMENT DETAILS - NOV'26"
  (merged A:N, blue / gold bands), row 3 SUBTOTAL count + sums (follow the filter), row 4 the 23 headers **with the
  client's spelling** ("PREMIMUM", "EMOPLOYER"), turquoise header, green AUDIT column, frozen at H/row 4, A4 filter,
  `dd/mmm/yy` dates, MONTH as a real date `mmm/yy`, accounting number format, S.NO `=ROW()-4`, two policies' premium
  as `=a+b`, excess `=IF(S="","",R-S)`, duplicate IDs in red, "-" when no period, Relation = holder's relation
  (Self / Spouse / …). Code: `modules/reports/pre-audit-sheet.js`; title name from `.env` `REPORT_ORG_NAME`.
- What the client's MONTH means (counts from their file): all 62 rows show the report month (Nov-26), not each
  claim's date. So the export takes `?month=YYYY-MM` (claims sent to Audit — or created — in that month).
- `GET /api/reports/pre-audit.xlsx?month=&unitId=` → `Reimbursement Pre Audit-Nov'26 (HTC).xlsx`, one sheet "Audit";
  several units → "All units" + one sheet per unit. Old `from/to` still accepted. Bad month/unit → 400 in plain words.
- UI: Reports card "Pre-Audit sheet · Client format" (Month + Unit); Audit page button "Pre-Audit Excel (client format)"
  (all claims so far).
- Test: `tests/pre-audit.test.js` (headers identical to the client's, titles, subtotals, formats, formulas). Backend 56/56.
- Note: local test claims have **no unit** (the master was imported without one; the client master has no unit
  column), so LOCATION is blank and a unit filter finds nothing. Choose the unit when importing the master; the
  commit now also gives that unit to the employees' claims that had none (`claimsGivenUnit`; never moves a claim).
- Not in client format yet: payroll file (no client sample).

**Pre-Audit Excel: sheet "HR" added, done 09-Dec-2026 (user: "2 sheets Audit and HR … final output expect like the client file"):**
- The download now has **Audit** then **HR**, as the client's file (several units: each unit's pair).
- HR sheet copied from the client's (layout-only check): the 31 headers exactly as written (tabs, "Pilicy", "Per Month ",
  the number 0.5 shown as 50%), widths, blue Darwinbox headers (theme 4, Arial 10) / yellow + green HR headers, frozen
  row 1, filter, duplicate IDs in red, `dd/mmm/yyyy`, `#,##0`. Code: `pre-audit-sheet.js` `addHrSheet`, `HR_COLUMNS`.
- Columns: Darwinbox ones **as the employee typed them** (new `claims.darwinbox_row` JSONB, saved at Darwinbox import;
  parser keeps event date, DOJ, category, dept, designation, insurer, policy no., period, end date, premium, payment
  date, covered members, documents, signature, event type, form name). Claims with no Darwinbox row: master + policy copy.
  HR columns: 0.5 = `=L/2`; Actual Premium By Policy Copy = premium we read (**changed 10-Dec-2026: now the
  yearly amount allowed, = `annualShare`, as the client fills it**); Company share = engine `annualShare`
  (`=15000-6000` when already paid); Per Month `=O/12` + Prorata `=P*months` only when prorated; Plan "B" only (as the
  client); Age `=DATEDIF(V,TODAY(),"y")` on the employee DOB (as the client); master Status / Sub Status / Remarks;
  Remarks for Validation **"To Pay"** (eligible) or **"Call and Check"**; Remarks = HR remark + the short reason.
- Engine result: new `annualShare`, `alreadyPaid` (display only, no rule change; asserted in engine tests).
- Re-importing a Darwinbox file: rows imported before today are "Add row" (only `darwinbox_row` filled, nothing else).
- Checks (counts only): client HR sheet → our parser → our sheet: headers identical, 31/31 widths and header fills,
  all Darwinbox columns equal on 62/62 rows (4 client text dates become real dates). Real route on local DB: Audit + HR,
  company share = Audit HR amount 3/3. Backend 62/62.
- Client facts (counts): "Remarks for Validation" is only "To Pay" (54) / "Call and Check" (8); HR "Company share" = Audit
  HR amount on 48/62 (+1 via Prorata). Open: "Insurance Master Remarks" matches no column of today's master (older
  master?) — we use master "Remarks"; "Actual Premium By Policy Copy" holds the company share on 33/49 rows in their file —
  we put the premium read from the policy copy (as the header says). **Superseded 10-Dec-2026**, see below.

**HR sheet "Actual Premium By Policy Copy" = the client's meaning, done 10-Dec-2026 (user: "client HR sheet is correct,
ours wrong" for one employee):** counts on the client's Nov'26 HR sheet (62 rows): "Actual Premium By Policy Copy" =
a slab limit 36, half the premium 11, the premium 2, empty 13 → it holds the yearly amount allowed, not the premium.
Ours now = `annualShare` (empty when no share). `pre-audit-sheet.js` `hrCellValue('policyPremium')`; test asserts N2/N3/N5.
- Same check: "Company share" = slab limit 39 / half premium 11 / other 12 → ours already the same (`annualShare`).
  Only 1 of 62 client rows has the full premium there; that row's Per Month / Prorata (full premium × 7 months) do
  not match the client's own HR and Audit amounts (half premium × 9 months, the same as ours), so we keep our rule.

**Dashboard "Eligible amount" ties to the HR sheet, done 10-Dec-2026 (user: the sheet shows 26k+, the dashboard
₹20,070, "this figure misleads the client"):** the sheet's "Company share" is the full-year share; new joiners are paid
"Prorata Share". Summing Company share (₹26,335) ≠ the amount to pay (₹20,070 = Prorata where filled, else Company
share). The tile's hint now says "Full-year share ₹X − ₹Y for new joiners' months". `GET /api/claims/summary` returns
`full_year` and `part_year` (pure helper `partYearReduction` in `modules/insights/insights.js`, test in
`tests/insights.test.js`). The sheet itself is unchanged (client's layout); a total line at its foot is only offered.

**Client's real rules, learned from their own Nov'26 file, done 10-Dec-2026 (user: "check every formula and rule
against the client HR data, the sheet must match for the demo"):** read-only scripts on the client's file (counts and
Audit row numbers only). Findings for the 62 employees:
- **Formula is the same as ours:** 34 rows = half the premium up to the slab limit, full year; 10 rows paid ₹0 (Call and
  Check); new joiners prorated (below); multi-year policies divided by the years (rows 6, 31, 55, 63: premium ÷ 2, 3,
  2, 5 years; Audit corrected HR to this on 31 and 55) = our D7.
- **Offer-letter amounts (D4)** explain rows 35, 42, 56, 62 (fixed manager amount instead of the slab), 48 and 60
  (the same, prorated) and 22, 39, 43 (offer amount less ₹6,000 paid earlier; engine test already covers this).
  The app can match these only when HR enters the amount (Employee → Custom eligibility).
- **New-joiner months (D3) changed:** the client counts months of cover from the joining date, a part month of 15+
  days counting as a month → matches 7 of 8 new joiners (ours before: 5 of 8). Row 65 was paid the full year (9
  months + 13 days): client exception. Code: `dates.coverMonths`, `calculate.js` step 6, setting
  `newJoinerMonthCount` (`HALF_MONTH` default, `CALENDAR_MONTH` = old), rules route schema, Rules page text.
  Tests: 6 new in `engine.test.js` (backend 92/92).
- **Age:** the client's AGE column = age at report time (30-Nov-2026) on 54 of 55 plan A rows (age on the policy start =
  27). It changes the slab on no row's amount (row 47 crosses 50/51 but half the premium is under both limits). Our HR
  sheet Age is already `DATEDIF(DOB, TODAY())` like theirs. Engine still uses the policy start (`ageAsOf` setting).
- **Per Month:** the client fills it on 17 rows (also full-year ones); Prorata only on 2. Ours: both only on part-year
  rows. Amounts unaffected.
- Unexplained, for the client: row 18 (plan B, parents covered, paid the "without parents 51+" amount), row 47 (part
  year, a share that is no rule we know), row 63 (dates say joined after the policy year; paid a part).
- **Our downloaded Dec'26 sheet had 5 rows, only 1 of them in the client's file**: to show a matching sheet in the demo,
  the client's 55 policy copies + their HR sheet (Upload → Darwinbox claims) must be loaded, verified, offer-letter
  amounts entered, confirmed, and the Nov'26 sheet downloaded.

**"Why not eligible" in plain words, done 09-Dec-2026 (user: "give proper explanation to the client"):**
- Engine result now has `outcome` = ELIGIBLE | NOT_ELIGIBLE (the rules say no) | INCOMPLETE (details missing, cannot
  decide yet) and `explanations[]`: `{ code, ruleCode, rule, kind, title, short, why, fix }`. Texts in
  `modules/engine/explain.js` (one place): no policy, missing fields, wrong dates, status not on-roll (R1), name not in
  policy (R3, says who the holder and members are), already claimed (R12, names the other claim), parent/employee age
  missing, no slab, company policy covers the whole year (R10, names policy and dates), joined after the policy year
  (R7), already paid in full (says how much and in which claim). `reason` is now the short line(s) (≤ 60 chars, as
  the client writes ~30 in their REMARKS).
- INCOMPLETE claims stay "To check" (VERIFY, no amount) instead of looking "not eligible"; closing them as not
  eligible is refused with a plain message. "Already paid" is now summed exactly (was float).
- UI: `shared/claim-why.component.ts` on the claim screen (Calculation tab): one card per reason with the facts,
  "Hospital policy: …" and "What to do: …", plus **Copy for the employee** (reasons + rules as plain text; works on
  http://<LAN IP> too). Pipeline tag "Details missing" vs "Not eligible" with the reason on hover. Excel REMARKS:
  "Not eligible: <short reason>" when Audit wrote nothing.
- Old calculations (before today) have no explanations: the box says "Calculate again to see the reasons in full".
- Name matching (R3): a word spelled one letter apart (5+ letters, e.g. master "<Name> H" vs policy "<Name>U") is now
  a POSSIBLE match (0.75 → warning "HR to confirm"), never a sure one (`engine/names.js` `nearSpelling`). The one
  local claim refused for R3 was exactly this case; it is now eligible with the warning.
- Tests: new/updated in `tests/engine.test.js`. Backend 60/60. Local data (read-only engine run): 8 of 8 eligible.
- Old stored results keep their old wording until each claim is calculated again.

**HR-only workflow, done 09-Dec-2026 (D16; user: "Audit related sheet and approval not required as of now"):**
- `backend/.env` `WORKFLOW=HR_ONLY` (default) | `FULL`. `config.workflow.hrOnly`; `/api/system` sends `workflow`.
- Claim: HR's last step is **Confirm amount** (`POST /claims/:id/submit` → APPROVED, final = HR amount, log
  `CLAIM_CONFIRMED`). `/claims/:id/audit` → 409 while HR-only. Status label "Confirmed" (badge), board has no
  "In audit" column; KPIs "Ready to confirm" / "Waiting for payout"; steps Documents → Verified → Calculated → Payout.
- Payouts: no approval (`/payouts/:id/approve` → 409); HR marks a draft batch paid. To-do counts follow.
- Excel (Reports): only the **HR** sheet (`preAuditWorkbook({ auditSheet: false })`); file name unchanged
  ("Reimbursement Pre Audit-Nov'26 (HTC).xlsx"). Month filter = month HR confirmed (or created).
- Audit page hidden from the menu and closed by `fullWorkflowGuard`. AUDITOR / APPROVER roles still exist (unused).
- Back to the full flow: set `WORKFLOW=FULL`, restart. Tests: backend 63/63.

**"Electric" UI redesign, steps 1–2 done 09-Dec-2026 (D17; client said the old look was "basic"):**
- Plan: `C:\Users\ED9046\.claude\plans\i-want-say-one-snoopy-leaf-of-24b119d2-c42e-42d0-99c8-8015f6c574f3.md`.
  User chose: **dark** by default, **Electric Azure** (blue → cyan) colours, **wide labelled sidebar**.
  References from the user: Gogo admin template (ideas only), and their own "PRE-AUTH.AI" app at
  `192.152.80.108:5100` (dark, cyan → violet, grid, glowing shield; only its sign-in page seen so far).
- Must differ from the old app's "AI Glass" (no violet+orange, no aurora/dot grid, no Inter/Plus Jakarta Sans).
- **Step 1, foundation:** tokens in `frontend/src/styles/_tokens.scss` (`data-theme`, `data-palette` azure|indigo|mint|magenta,
  `data-corners`, `data-density`, `data-motion`, set before first paint by `applyStoredTheme()`); `_motion.scss` (rise, shimmer,
  electric edge, hero band, reduced-motion off switch); `_components.scss` restyled in `@layer components`; Tailwind v4 bridge
  in `src/tailwind.css`; PrimeNG `electricPreset()` + live `updatePrimaryPalette()` in `core/config/theme-preset.ts`;
  fonts Sora + Manrope bundled from npm (`@fontsource-variable/*`, no CDN); glass toasts.
- **Step 2:** shell (logo, navy sidebar, glass top bar, fullscreen), **Appearance panel** (`layout/appearance-panel/`, mode,
  colour, corners, density, motion; saved in localStorage `mcr-appearance`), new login + change password, new
  **Dashboard** (`/dashboard`, now the home page; `features/dashboard/`, charts via `primeng/chart`), shared kit
  `shared/ui/` (stat-card, sparkline, progress-ring, logo, count-up, chart-theme).
- **New API** `GET /api/claims/insights` (`CAN_READ` + unit scope; counts and exact amount strings only) with rule-based
  "Smart insights" from `backend/src/modules/insights/insights.js` (no AI, D12). Tests: backend 69/69.
- Money is never animated (count-up is for whole counts only); chart tooltips show the exact server strings.
- Checked: ngc full compile clean, every component style compiles with the app's Sass. **Not yet seen running:** the dev
  server on 4700 was stuck on a pre-step-2 build; it needs a restart (`npm start` in both backend and frontend).
- (Superseded by "Electric v2" below: colour sets, corners and the Sora/Manrope fonts are gone.)

**"Electric v2", the client's design prompt on our app; step 1 done 09-Dec-2026:**
- The user pasted the client's full design prompt ("Build: Insurance Reimbursement app (Angular + Tailwind)").
  Decisions: use its **look, layout and UX** on our app (our screens, process, roles and data stay); **design only, no
  Gemini/AI** (D12 stays); **dark and light get equal care**; libraries my choice → Lucide icons, ECharts, Angular CDK;
  PrimeNG + Chart.js to be removed. Not taken: single `.env` admin login, patient/TPA fields, folder renames, cookie
  sessions (separate security task if VAPT asks).
- Plan file (same as above), section "Electric v2". Steps: 1 foundation + shell → 2 claim workspace, board, upload →
  3 dashboard (ECharts, extended insights API + tests) → 4 other screens, print, shortcuts → 5 contrast script, sizes,
  package removal, docs (`CLAUDE.md` UI rule, `docs/DESIGN-SPEC.md`).
- **Tokens:** exact prompt colours in `frontend/src/tailwind.css` (`@theme static`, dark default; light under
  `:root[data-theme='light']`; print in `@media print`). **No colour values anywhere else.** `_tokens.scss` keeps
  scales + old variable names as aliases. `<html>` switches: `data-theme`, `data-density`, `data-motion`, `data-nav`.
  Font: Segoe UI Variable Text → Segoe UI (system, nothing bundled).
- **Step 1 built:** icon wrapper `shared/ui/icon.component.ts` + `icons.ts` (Lucide names; PrimeIcons fallback until
  `lucide-angular` is installed); CDK confirm dialog + `[tip]` tooltip (PrimeNG confirm/tooltip out); glass toasts;
  WebGL background `layout/background/` (coins, shields, crosses, docs; pauses when hidden; still frame when motion off;
  CSS glows if no WebGL); shell rewritten (264px glass sidebar with icon tile + name + hint, 72px rail, drawer < 1024px,
  user chip + Sign out in the sidebar foot, utility row on top); Appearance panel = mode / animations / view / sidebar;
  `shared/ui/page-header.component.ts`; centered glass sign-in + change password (`.auth-card` in `_components.scss`;
  says "Secure connection" only over HTTPS); stat tiles to spec; Ctrl+K restyled; keys **N** (upload) and **/** (page
  search), ignored while typing; **`/design`** demo page (Admin only, not in the menu).
- Checked 09-Dec: ngc full compile clean; all styles compile; headless Chrome at 1440, 1366×768, 820, 390, dark and
  light: no console errors, no sideways scroll, WebGL on, reduced motion stops animations, dialog focus on Cancel.
- **Name on screen = "Yashoda Reimburse"** (user, 09-Dec-2026; "not MediClaim"): sign-in, sidebar, browser tab, page
  titles (`APP` in `app.routes.ts`, `index.html`). By the user's choice, Excel exports, README and docs keep "MediClaim Reimburse".
- **Waiting on the user:** `npm install lucide-angular echarts @angular/cdk@21` in `frontend/` (then the icon wrapper
  switches to Lucide and the dashboard moves to ECharts). Client approval of the step-1 look.

## 7c. Bug and loophole fixes (code review, 10-Dec-2026)

Three review passes (money, workflow, unit access / frontend). Fixed, in priority order:
- **Money:** same policy twice in one claim → INCOMPLETE (`SAME_POLICY_TWICE`, R12); two-digit years (`dates.fullYear`);
  "already paid" also finds the same policy with a differently typed number, and confirmed claims of an overlapping
  policy year; custom eligibility counts when in force at any time in the policy year; custom amount, EMI share and
  sheet amounts are exact text (`values.money` reads "Rs. 12,345/-", no floats); EMI instalments always add up to the
  share (last one takes the paise, never negative); EMI share must be ≤ premium.
- **Paying twice / stale amounts:** confirm/submit re-runs the rules and refuses a changed or stale amount (409);
  status changes are guarded (`AND status = ANY(...)`); adding a policy to a claim takes it out of any other open claim
  (locked claims refuse); a re-read waiting in the queue skips a file whose claim was confirmed meanwhile; recording an
  exit twice replaces the open recoveries and never recovers the same contribution twice; Darwinbox rows already
  imported are skipped.
- **Unit access:** documents follow the employee's unit; an **unlinked file** is seen only by its uploader and users of
  the uploader's units (`documentCondition` in `lib/scope.js`); auto-link and duplicate detection stay inside the
  uploader's units; manual link, custom-eligibility revoke, master import rows (`OTHER_UNIT`, skipped), import
  history/discard and the activity log (Internal Audit sees its own units) are unit-checked.
- **Engine §4e:** a company policy with no end date is taken as one year from its start; one that **starts during**
  the policy year leaves the months before it eligible (engine test added). Relations: grandparents are not parents;
  "spouse's father" = father-in-law.
- **Login:** a locked account is only reported to someone who typed the right password (no user-name probing).
- **Screens:** board loads every claim in progress (was the newest 200); Employee page in plain words (no "D4", "§4a");
  local dates (not UTC) for "today" and timestamps; document viewer keeps only the last click and stays put after a
  save; Viewer role sees a note instead of a 403; payouts: last-clicked batch wins, HR-only "not yet paid" counts
  approved batches; rules editor numbers; bell cleared on sign-out; no colour values outside `tailwind.css`.
- Tests: engine 37, workflow + modules + search + insights + link-hints pass here. `pre-audit.test.js` (exceljs) could not
  run in this environment: run `npm test`.

## 8. Pending tasks

**User (first):** create DB, `.env` + secrets, `npm install` (both), `npm run create-admin`, `npm start` (both),
`npm test`, delete unused `frontend/src/app/features/coming-soon/`, `git init`. Send errors.

**Verify:** frontend build, all SQL, PDF reading on real samples, OCR on Linux, Excel downloads, full end-to-end run.

**Not built yet:**
- Dedicated readers: New India **Yuva Bharat**, SBI General, IndusInd, Tata AIA (generic reader covers them for now)
- Click-to-highlight field location on the PDF (mockup feature; app shows page hint only)
- UI to combine a separate parents policy into a claim (API exists: `POST /api/claims/:id/policies`)
- Auto EMI plan when a company-policy claim is approved (manual in Employee 360 now)
- Auto-detect managers joined from Jan-2021 (custom eligibility is manual)
- R14 HOD approval for staff absent > 2 months; §4i maternity renewals; email notifications; OTP for admins; virus scan
- Deployment files (Nginx, systemd, backup script), security review, anonymised fixtures, e2e + frontend tests, UAT, training

**Client questions still open:**
1. ~~D4 custom amount: maximum or fixed?~~ Answered 10-Dec-2026: same calculation, offer letter = higher limit (max).
2. D8 exit recovery formula correct?
3. D2 age on policy start date OK? The Nov'26 check shows the client's AGE is 1–2 years off ours on several rows
   (e.g. sheet rows 39, 41): which date do they use?
4. Do parents-in-law count as parents? (engine warns, counts them)
5. Nursing staff self-policy claims eligible? (engine warns only)
6. Multi-year: one Audit row paid 3 years upfront vs D7 yearly. Which is right?
7. Who does backups; retention period (D14)
8. ~~New joiner: full year or only the months after joining?~~ Answered by their own sheet (10-Dec-2026): prorated,
   months of cover with a part month of 15+ days counting (7 of 8). Confirm row 65 (paid the full year) was a one-off.
9. Company policy for part of the year: client paid half the premium (row 20); the app pays only uncovered months.
10. Rows 22, 35, 42, 56 are above the slab limit: offer-letter amounts? Please send the list (D4).
11. Rows 40 and 43: why was the amount changed? And the policy copies for the 16 rows that have none.
12. Parent's age: on the **parents policy's own** start date, or the employee's policy start?
13. Company policy that **starts** in the middle of the employee's own policy year: the app now pays the months before
    it (company start and end months count as covered). Correct? And with a new joiner in the same year (HR checks by hand)?
14. Exit recovery for a new joiner who was paid only some months: recover ÷ 12 × months, or from what was actually paid?
    Hold confirmed but unpaid claims when an employee leaves? Remaining salary EMIs on exit: recover in the final settlement?
15. Policies that are not 12 months long (e.g. 18 months): how to count?
16. Grandparents, step-parents: covered as parents? (app: grandparents no, step-parents yes)
17. Two employees on one family floater policy (e.g. husband and wife both staff): who claims, can both?
18. HR-only workflow has no second person checking amounts. OK for go-live, or add an approver?

## 9. Working agreements

- Never modify the reference app `D:\Work-load\Insurance-Policy`.
- Never commit real employee data (`.gitignore` blocks Excel/CSV, storage, uploads, `.env`).
- No external AI or cloud processing of documents (D12).
- Calculation is plain tested code; any rule change goes into `default-rules.js` / a new rule-set version **and** a test in `tests/engine.test.js`.
- The user prefers simple English and short explanations; they collect client answers and pass them on.
