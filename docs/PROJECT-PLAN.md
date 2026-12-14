# Insurance Reimbursement System — Project Plan

**Client:** Yashoda Healthcare Services Ltd — Corporate HR
**Version:** 0.1 (draft for internal review) · **Date:** 08-Dec-2026
**Reference app (read-only, not modified):** `D:\Work-load\Insurance-Policy`

> This document holds no employee personal data. Worked examples use amounts only.

---

## 1. What we are building

HR reimburses part of each employee's health-insurance premium, following the hospital's
*Mediclaim Insurance Policy v1.0 (01-Apr-2026)*. Today HR does it by hand:

1. Employees apply in **Darwinbox** and attach their policy copy (PDF, or a phone photo).
2. HR opens each document, reads premium, period, members and ages, and works out the amount in Excel.
3. **Internal Audit** re-checks every row ("as per HR" against "as per Audit", plus the "excess amount claimed").
4. Payment goes through payroll in **Jan / Apr / Jul / Oct**.

For employees who take insurance **through the company**, HR also works out the company's share and
recovers the employee's share through **4–6 salary EMIs**.

**Goal:** one secure internal application that reads the policy documents, links each one to the
employee, applies the hospital's rules in code, shows a transparent calculation breakdown, takes
HR and Audit sign-off, and produces the Excel reports HR and Audit already use.

---

## 2. Source material reviewed

| Input | What it is | How the app uses it |
|---|---|---|
| `Policy on Mediclaim Insurance.pdf` | The rules (eligibility, slabs, general guidelines) | Becomes a **versioned rule set** inside the app (Section 5) |
| `Insurance Validation 03-Dec-2026.xlsx` → *Sheet1* | **Employee master**, about 2,100 rows: ID, DOJ, category, department, designation, DOB, plan, vendor, policy no, dates, premium, company contribution, EMI, status | Imported as the employee and company-policy reference |
| `Reimbursment Pre Audit-Nov'26 (HTC).xlsx` → *HR* sheet | **Darwinbox claim export**: claims raised by employees | Imported as the list of claims to process |
| same file → *Audit* sheet | **Audit result**, unit-wise (HR amount, Audit amount, excess, remarks) | (a) The **report format** we must produce; (b) the **answer key** for testing our calculator |
| `Employee Remibursment Insurance Policy Copy/*` | 57 employee-owned policy copies, named `EmpID_MonYY` | Self-insurance claims. Includes JPG/PNG photos and large scans, so **OCR is required** |
| Root PDFs and `Hitech Renewals Oct 2026 PART 3/*` | Company-arranged policies (United India *Family Medicare*, New India *Yuva Bharat*). The address line carries the employee ID, e.g. "`<EmpID>`, C/O YASHODA HOSPITAL" | Company-policy flow: employee linking, company share, EMI recovery |

### What the reference app already gives us (copied, not linked)

- PDF text and table reading (`pdfjs-dist`)
- **19 insurer-specific readers**, including United India Family Medicare, Care, HDFC Ergo, Star, Niva Bupa, ICICI, Bajaj, Tata AIG, Galaxy, National, Acko and Aditya Birla
- Field confidence scores, an HR verify/edit screen and validation checks
- Excel writer, login, user management and audit log (Angular 21 + PrimeNG + Node/Express + PostgreSQL)

**Gaps found in the samples:** New India *Yuva Bharat*, SBI General, IndusInd General and Tata AIA need new
readers. Image files and scanned PDFs need OCR. The reference app has no OCR.

---

## 3. Users and roles

| Role | Can do |
|---|---|
| **Admin** | Users, roles, rule sets, master data imports |
| **HR Executive** | Upload and verify documents, run calculations, submit to Audit |
| **Internal Auditor** | Review, adjust with a mandatory remark, approve or send back |
| **HR Head / Approver** | Approve the quarterly payout and any exceptional (non-quarter) payment, which needs a CFO-approval reference |
| **Viewer** (optional) | Read-only reports |

Employees **do not log in**. They keep applying in Darwinbox, and HR imports the claims and documents.
This keeps the system internal and reduces the attack surface. An employee portal can be added later.

---

## 4. End-to-end flow

```
 ┌─────────────── Setup (Admin / HR) ───────────────┐
 │ Rule set v1.0   Employee master   Darwinbox claims │
 └───────────────────────┬────────────────────────────┘
                         ▼
 Upload policy docs (bulk: folder / zip; PDF, JPG, PNG)
                         ▼
 Read document ── text PDF → insurer reader
               └─ scan/photo → OCR → insurer reader / generic reader
                         ▼
 Link to employee  (file name EmpID_MonYY → address "EmpID, C/O Yashoda"
                    → policy no in master → name + DOB match → manual pick)
                         ▼
 Classify: Company policy | Self policy     Coverage: Self/Family | Parents | Both
                         ▼
 HR verifies extracted fields (side-by-side with the document)
                         ▼
 Eligibility gates  →  Calculation engine  →  Breakdown + reasons
                         ▼
 HR submits ─► Audit reviews (adjust / approve / send back)
                         ▼
 Approved ─► Quarterly payout batch (Jan/Apr/Jul/Oct) ─► Payroll export
           └► Company policy: company share + EMI recovery schedule
                         ▼
 Reports: Pre-Audit sheet (unit-wise) · Insurance Tracker · Payroll · EMI
```

---

## 5. Business rules (from Policy v1.0)

### 5.1 Contribution slabs (same for Company-opted and Self-insurance)

| Coverage | Age basis | Employer contribution |
|---|---|---|
| Family **without** parents | Employee age ≤ 50 | **min(50% of premium, ₹6,000)** |
| Family **without** parents | Employee age ≥ 51 | **min(50% of premium, ₹9,000)** |
| Family **with** parents | Parent(s) age ≤ 65 | **min(50% of premium, ₹15,000)** |
| Family **with** parents | Parent(s) age ≥ 66 | **min(50% of premium, ₹25,000)** |

### 5.2 Other rules the engine must apply

| # | Rule | Engine behaviour |
|---|---|---|
| R1 | Only full-time regular on-roll employees are eligible | Gate on employee status and category |
| R2 | Nursing staff: self, spouse and 2 children fully covered by employer (₹5L) | No self-reimbursement for that part; parents follow the slabs |
| R3 | Employee's name **must** appear in the policy | Gate: match the employee against the insured members |
| R4 | Self and parents policies must be submitted **together** | Gate: hold the claim until both are present, then calculate them as one claim |
| R5 | Separate self and parent policies: max sum assured considered ₹5L | Engine treats them as one claim under one slab |
| R6 | External policy: any sum insured, but reimbursement per slab only | Sum insured never affects the amount |
| R7 | **New joiners:** first year prorated from DOJ, based on claim month and policy date | Eligible ÷ 12 × months from the joining month to the policy end month, inclusive (decision D3) |
| R8 | **Managers & above who joined from Jan-2021:** amount per Offer/Appointment letter (CTC) | HR-entered custom eligibility per employee replaces the slab cap (decision D4) |
| R9 | Leaves within 6 months of policy start/renewal: proportionate recovery | Generates a recovery entry for the F&F settlement |
| R10 | Moved from company to self policy: eligible only after the company policy ends, prorated | Gate plus proration |
| R11 | Payment only in Jan/Apr/Jul/Oct; other months need CFO approval | Payout batch scheduler; exception flag with approval reference |
| R12 | Duplicate or false claims are rejected | Duplicate checks (Section 5.4) |
| R13 | Company-opted: hospital bears the slab amount, employee pays the rest in 4–6 EMIs | EMI schedule generation |
| R14 | Staff absent more than 2 months: renewal needs HOD written approval | Flag plus approval reference |
| R15 | Insurance tracker maintained for company and self insurance | Built-in tracker report |

### 5.3 Rules seen in the Audit sheet (to confirm with the client)

- **Multi-year policy:** premium is annualised first (a 2-year policy is premium ÷ 2, a 3-year policy is premium ÷ 3), then the slab is applied.
- **Already paid:** amounts reimbursed earlier for the same policy year are subtracted (e.g. eligibility ₹15,000 − ₹6,000 already paid = ₹9,000).
- **Active company policy:** an employee with an active company policy for the same period is not reimbursed for a self policy.
- **Excess = HR amount − Audit amount** is tracked per row.

### 5.4 Duplicate and fraud checks

- Same file uploaded twice: SHA-256 hash (the samples already contain one copy saved under two names)
- Same policy number and period claimed before, by any employee
- Policy period overlaps a reimbursed period for the same employee
- Policy period overlaps an active company policy

### 5.5 Worked examples (these become automated tests)

| Case | Input | Expected |
|---|---|---|
| A | Premium ₹11,856; no parents; employee age 28 | 50% = ₹5,928 < ₹6,000 → **₹5,928** |
| B | Premium ₹1,13,781; parents; eldest parent 68 | 50% = ₹56,890.50, capped → **₹25,000** |
| C | Premium ₹21,062 for **2 years**; employee 30 | ₹10,531/yr → 50% = **₹5,265.50** |
| D | Premium ₹25,665; parents; parent age 50 | 50% = **₹12,832.50** (< ₹15,000) |
| E | Premium ₹39,060; parents; slab ₹15,000; ₹6,000 already paid | **₹9,000** |
| F | Self policy while a company policy is active | **₹0**, reason "Active company policy until <date>" |

All 36 rows of the Nov-26 HTC Audit sheet will be run as a regression test. Our output must equal
the **"as per Audit"** column, or show a documented reason where it differs.

---

## 6. Calculation engine design

**Principle:** AI is used only to *read* documents. Eligibility and money are decided by plain,
tested code. The same inputs always give the same output.

Steps, each recorded in the breakdown shown to HR and Audit:

1. **Resolve employee**: ID, status, category, designation, DOJ, DOB, unit.
2. **Classify claim**: company or self policy; coverage (without or with parents).
3. **Eligibility gates** (R1, R3, R4, R10, R12, active-company-policy check). On failure → *Not eligible* plus the reason.
4. **Annual premium** = total premium paid ÷ policy tenure in years.
5. **Age basis**: employee age (without parents) or eldest covered parent's age (with parents), as on the policy start date (D1, D2).
6. **Slab amount** = min(50% × annual premium, cap from the rule set).
7. **Overrides**: Nursing (R2); custom per-employee eligibility (R8, D4).
8. **Proration**: new joiner (R7, D3: eligible ÷ 12 × eligible months), company-to-self move (R10).
9. **Less already paid** for the same policy year.
10. **Rounding**: nearest whole rupee, half up, applied once at the end (D5).
11. **Payout quarter** = next of Jan/Apr/Jul/Oct, or an exception with approval.

- Money is held as `NUMERIC(12,2)` in PostgreSQL and computed with `decimal.js`. No floating-point arithmetic.
- **Rule sets are versioned with effective dates.** A claim is always calculated with the rule set in force on its policy start date, so a future policy v2.0 won't change old results.
- Every calculation is saved as a snapshot (inputs, rule version, steps, result) for audit.

---

## 7. Document reading pipeline

1. **Intake:** PDF, JPG, PNG; type checked by file signature, not extension; size limit. Bulk upload by folder or zip.
2. **Text layer:** `pdfjs-dist` (from the reference app).
3. **OCR** for photos and scanned PDFs: **Tesseract, run locally on the server**. No document leaves the hospital network.
4. **Insurer detection**, then the specific reader (19 existing plus new: Yuva Bharat, SBI General, IndusInd, Tata AIA), or a generic label-based reader.
5. **Confidence score** per field. Low-confidence fields are highlighted for HR.
6. **No external AI (decision D12).** Unknown formats use a generic label-based reader, and HR verifies the fields.
7. HR verifies the fields side-by-side with the document before calculation.

**Employee linking order:** file name `EmpID_MonYY` → employee ID in the policy address → policy number in the master → name + DOB → manual selection.

---

## 8. UI direction (decided 08-Dec-2026)

The client has already seen the Insurance-Policy app (purple/indigo "AI Glass" theme, sidebar layout).
The new app must look clearly new, so both the theme and the layout change.

- **Theme: Clinical Teal.** Teal `#0F766E` and emerald `#10B981` on warm white `#F4F8F7`. Crisp cards, no glass blur.
  Dark mode is deep slate `#0A1214` with teal `#2DD4BF`. Implemented as a new PrimeNG preset plus CSS tokens.
- **Layout: workflow-first.** Slim icon rail, top bar with **Ctrl+K command search**, payout-quarter chip and unit filter.
- **Home is a claims pipeline board:** Uploaded → Verify fields → Calculated → In audit → Approved.
- **Claim workspace is a split screen:** the document on the left, with each extracted field linked to its spot on the page
  (click "p.2 ↗" to highlight it), and tabs on the right for the **calculation receipt**, extracted fields,
  eligibility checks and history.
- **Audit review** shows unit progress cards and an HR-vs-Audit table with the excess highlighted and an editable audit amount.
- Clickable concept: `docs/ui-mockup/index.html` (sample data only, open in a browser).

## 9. Screens

| # | Screen | Purpose |
|---|---|---|
| 1 | Login / change password | Lockout and password rules (from reference app) |
| 2 | Dashboard | Claims by status, by unit, pending audit, upcoming payout quarter, renewals due |
| 3 | Master data import | Employee master, Darwinbox claims; preview, errors, then commit |
| 4 | Rule sets | View slabs and rules; versioned edits (Admin only) |
| 5 | Document upload | Bulk upload, auto-link to employee, progress |
| 6 | Extraction workspace | Document viewer next to the extracted fields; verify and edit |
| 7 | Claim calculation | Eligibility result, step-by-step breakdown, reasons |
| 8 | Audit review | HR amount against Audit amount, adjust with remark, approve or return |
| 9 | Payout batches | Quarterly batches, exception approvals, payroll export |
| 10 | Company policies and EMI | Company share, employee share, EMI schedule, recoveries |
| 11 | Employee 360 | All policies, claims, payments and recoveries for one employee |
| 12 | Reports | Pre-Audit (unit-wise, same layout as today), Insurance Tracker, Payroll, EMI, Exceptions |
| 13 | Users and access | Roles, units (Hitech City, Somajiguda, Secunderabad, Malakpet, …) |
| 14 | Audit log | Who viewed, changed or approved what, and when |

---

## 10. Data model (main tables)

| Table | Key contents |
|---|---|
| `employees` | emp_id, name, DOJ, DOB, gender, category, department, designation, unit, status, ctc_mediclaim_amount |
| `employee_imports` | file, row counts, errors, imported_by, imported_at |
| `rule_sets` / `rule_slabs` / `rule_settings` | version, effective dates; slab rows; flags (nursing, CTC rule, quarters…) |
| `documents` | file hash, type, pages, OCR used, storage key (encrypted), status |
| `policies` | insurer, policy no, product, period, tenure, premium breakdown, sum insured, source = company/self |
| `insured_members` | name, relation, DOB, age, gender |
| `extraction_fields` | field, value, confidence, page, verified_by |
| `claims` | employee, policies (self + parents), claim month, status, Darwinbox reference |
| `calculations` | claim, rule_set version, input snapshot, steps JSON, eligible amount, reasons |
| `audit_reviews` | HR amount, audit amount, excess, remark, reviewer, date |
| `payout_batches` / `payout_items` | quarter, status, approved_by, exception approval reference |
| `emi_schedules` | company policy, employee share, no. of EMIs, start/end, instalments |
| `recoveries` | exit or move-out recovery amounts |
| `users`, `roles`, `user_units`, `audit_logs` | from the reference app, extended |

---

## 11. Technology

| Layer | Choice | Why |
|---|---|---|
| Frontend | **Angular 21 + PrimeNG 21 + Tailwind 4**, Chart.js | Same as the reference app, so screens and components carry over; strong for form-heavy enterprise UI |
| Backend | **Node.js 22 LTS + Express**, `zod` for input validation | Same as the reference app; one language across the stack |
| Database | **PostgreSQL** (16+; 18 is installed on the dev machine) | Exact `NUMERIC` money, JSONB for calculation snapshots, row-level filtering by unit |
| PDF reading | `pdfjs-dist` + insurer readers (from the reference app) | Already tested on real samples |
| OCR | **Tesseract** (local) | Photos and scans; keeps data on premises |
| Money | `decimal.js` | No floating-point errors |
| Excel | `exceljs` | Styled output matching HR and Audit sheets; master and Darwinbox import |
| Auth | JWT (short expiry) + refresh, `bcryptjs`, lockout | Carried over and hardened |
| Security middleware | `helmet`, `express-rate-limit`, strict CORS | Standard hardening |
| Logging | `pino` (no personal data in logs) | Traceability |
| Tests | Vitest (engine unit tests and Audit-sheet regression), Playwright (end to end) | Calculation correctness is the top risk |
| Deployment | Hospital on-prem **Linux** server (Ubuntu LTS), Nginx with HTTPS, systemd/PM2 | Data stays inside the hospital network (D13) |

---

## 12. Security and data protection

The documents contain **health and personal data** of employees and family members. Plan to the
**Digital Personal Data Protection Act, 2023** standard.

**Hosting and access**
- On-premises only, reachable from the hospital network or VPN. HTTPS with HSTS.
- Role-based access **enforced on the server for every API**. This was a known gap in the reference app.
- Unit-level data scoping: users see only the units they are granted.
- Short-lived sessions, lockout after 5 failed attempts, forced password change, optional OTP for Admin and Auditor.

**Data at rest**
- Uploaded documents **encrypted with AES-256-GCM**, stored outside the web root, and served only through an authorised API.
- Server disk encrypted (LUKS); backups encrypted, with a tested restore.
- **The app has its own least-privilege database login**, not the superuser. This was a gap in the reference app.
- Secrets in environment or vault, never in Git.

**Data minimisation**
- Import only the master columns the rules need. **Personal mobile numbers are not imported.**
- Mask DOB and policy numbers in list views; show them in full only on the detail screen.
- No AI or cloud processing by default (Section 7).
- Retention policy, for example 8 years for financial records (to confirm with the client), then secure deletion.

**Application security**
- Input validation on every endpoint (`zod`); parameterised SQL only.
- Upload checks: file signature, size limit, page limit, optional ClamAV scan.
- Excel export protected against formula injection (cells starting with `= + - @` are escaped).
- **Audit log** of every view, download, edit, approval and export.
- Dependency scanning (`npm audit`) and a security review before go-live.

**Development hygiene**
- **Real employee files are never committed.** Tests use anonymised fixtures; real samples stay on the dev machine only.
- Separate dev, UAT and prod databases. Production data is never copied to dev.

---

## 13. Delivery phases

Estimates assume 2 developers working together. They will be refined after the client answers the questions in Section 14.

| Phase | Scope | Est. |
|---|---|---|
| **0. Setup** | New repo, copy reusable modules, CI, environments, security baseline | 1 wk |
| **1. Foundation** | Auth and roles (server-enforced), employee master import, rule-set storage, audit log | 1.5 wks |
| **2. Calculation engine** | All rules R1–R15, versioned rule sets, Audit-sheet regression suite | 2 wks |
| **3. Document reading** | OCR, new insurer readers, employee linking, verify screen | 2 wks |
| **4. Claims workflow** | Darwinbox import, claim screen, breakdown, HR → Audit → Approve | 1.5 wks |
| **5. Company policy and EMI** | Company share, EMI schedule, recoveries (exit and move-out) | 1 wk |
| **6. Reports and payouts** | Pre-Audit (unit-wise), Tracker, Payroll export, quarterly batches | 1 wk |
| **7. Hardening and UAT** | Security review, performance (about 2,100 employees), UAT with HR and Audit, fixes | 1.5 wks |
| **8. Go-live** | On-prem deployment, user training, handover documents | 0.5 wk |

**About 12 weeks** in total. A useful **pilot** (self-insurance claims for one unit, from upload to the Audit report) is ready after Phase 4, at about 8 weeks.

### Suggested work split

| Developer A | Developer B |
|---|---|
| Angular screens (upload, verify, claim, audit, reports, dashboard) | Calculation engine and rule sets, with tests |
| Auth, roles, unit scoping, user management | Document reading: OCR, insurer readers, employee linking |
| Excel imports (master, Darwinbox) with validation preview | Excel outputs (Pre-Audit, Tracker, Payroll, EMI) |
| Client demos, UAT coordination | Database design, security hardening, deployment |

---

## 14. Questions for the client (needed before Phase 2)

### Decided (08-Dec-2026)

| # | Topic | Decision |
|---|---|---|
| D1 | Slab when parents are covered | Follow the policy document: **if parents are covered, the parent-age slab applies** (≤65 → ₹15,000, ≥66 → ₹25,000), whatever the employee's age. The **eldest covered parent's** age decides. Matches the Audit sheet (an employee aged 55 with parents covered got the ₹15,000 slab). |
| D2 | "Age as on" date | **Policy start date** (working assumption; the client to confirm). It matches the age printed on the policy and gives the same result whenever the claim is recalculated. Note: HR's current Excel uses *today's* date (`DATEDIF(DOB, TODAY())`), which can shift a slab over time. Kept as a rule setting. |
| D3 | New-joiner proration | **Changed 10-Dec-2026 to the client's own count (their Nov'26 HR sheet, 7 of 8 new joiners): months of cover from the joining date to the policy-year end, a part month of 15 days or more counting as a month** (setting `newJoinerMonthCount: 'HALF_MONTH'`; `'CALENDAR_MONTH'` keeps the first count below). First count: **Monthly share = annual eligible amount ÷ 12; months = from the later of the joining month and the policy start month, to the policy end month, both inclusive.** Based on policy dates and DOJ only; the submission month does not matter. Example: policy Feb-2026 → Jan-2027, joined May-2026 → 9 months (May…Jan). ₹6,000 ÷ 12 = ₹500 × 9 = **₹4,500**. Proration applies to the eligible amount after the cap, not to the premium. |
| D4 | Managers' CTC amount | **Custom eligibility per employee**, entered by HR (amount varies by employee; reason, offer-letter reference, entered by, date; audit-logged). The engine uses it **in place of the slab cap**: pay the lower of 50% of the premium and the custom amount, the same "whichever is less" rule as the policy slabs. *(Assumption; change to a fixed amount only if HR says so.)* |
| D5 | Rounding | **Round the final amount to the nearest whole rupee, half up**, as HR does (₹5,042.50 → ₹5,043). All steps are computed in full precision and rounded **once, at the end**. Note: the Audit sheet sometimes keeps paise, so the regression test compares against Audit values rounded the same way. |

| D6 | Premium base | **Total premium including GST.** Matches the Audit sheet's "total premium amount paid by employee". |
| D7 | Multi-year policies | **One year's share per policy year**: premium ÷ tenure years, then the slab. Matches the Audit sheet. The app creates the **next year's entry automatically** for years 2 and 3, so the employee doesn't re-submit. All payouts go out in the quarterly cycle (Jan/Apr/Jul/Oct). |
| D8 | Exit recovery | **Working assumption:** if the employee exits within 6 months of policy start, recovery = contribution paid ÷ 12 × months remaining after the exit month. This mirrors D3. It's a configurable setting, to be confirmed with HR before Phase 5. |
| D9 | Vendor data | No separate insurer file. Company policies are linked to employees using the **employee master** (Vendor and Policy no columns) plus the **employee ID printed in the policy address**. The unit-wise file shared ("Reimbursment Pre Audit") is HR's claim and audit sheet: it's used as the claim import format, the report format and the test answer key. A customer-ID import can be added later if the insurer ever sends one. |
| D10 | Darwinbox | **No Darwinbox API is available.** HR downloads the claim Excel **and the attached policy PDFs/images** from Darwinbox and uploads both into the app. The app matches documents to claims by employee ID (file name, then claim row). Bulk upload of a whole folder or zip is supported. |
| D11 | Units | The same policy applies to **every unit**. Units are an Admin-managed list (seeded: Hitech City, Somajiguda, Secunderabad, Malakpet). Each HR or Audit user is assigned the units they handle. |
| D12 | AI | **No external AI.** Documents are read only by the built-in insurer readers and local OCR. The reference app's Gemini code is **not** copied. |
| D13 | Hosting | **Linux server** (Ubuntu LTS): Nginx with HTTPS, Node under systemd/PM2, PostgreSQL, disk encryption (LUKS). Backups: hospital IT (to confirm). |
| D14 | Retention | **Keep everything for now**: no automatic deletion. Records are archived, never hard-deleted. A retention rule will be added when the client decides. |

| D15 | Group Personal Accident | **Out of scope for v1** (policy Section 5 is separate accident insurance, not a premium reimbursement). It may be added later as a "GPA eligible" badge on the employee profile. |

All questions are answered. D4 (custom amount works as a maximum) and D8 (exit recovery formula) are working assumptions, to be confirmed with HR during UAT.

---

## 15. Risks

| Risk | Mitigation |
|---|---|
| New insurer formats keep appearing | Generic reader, HR verify step, add a reader per format |
| Poor photos or scans | OCR confidence plus mandatory HR verification; option to request a better copy |
| Unclear rules give a different result from Audit | Regression against real Audit sheets; open questions answered before Phase 2 |
| Rules change (new policy version) | Versioned rule sets with effective dates |
| Data leak | Section 12 controls; on-prem only; no AI by default |
| Master data quality (mixed text like "Self Insurance" in number columns) | Import validation with an error preview; reject or clean before commit |
