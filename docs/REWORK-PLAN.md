# Rework plan: simple flow, automatic work, application look

Approved 08-Dec-2026. This is the technical design behind the rework. The user-facing summary is in the
"Context" and "new flow" sections; the rest is for developers.

## Why

The app runs, but users and the client found it hard to follow:

- **Every claim needs manual clicks.** HR has to click verify, calculate and submit on each claim, even when the document was read at 97% confidence.
- **Work gets stuck depending on order:**
  - documents uploaded before the employee master never link to an employee;
  - claims that exist only in Darwinbox stay in UPLOADED;
  - not-eligible ₹0 claims stay in APPROVED;
  - the reading queue is lost when the backend restarts.
- **No guidance.** There are three separate upload tabs, and nothing tells the user what to do next.
- **It looks unfinished.** The sidebar shows icons only, tables are hand-built, there are no charts, and the Tailwind reset strips heading and list styling.

**Decisions:**
- labelled sidebar and a dashboard;
- the app fills in and calculates everything, and HR confirms (one claim or select-all);
- keep HR → Audit → Approver;
- one guided "New cycle" wizard.

**Unchanged:** the calculation engine and its tests, the insurer readers, OCR, auth, encryption.

## New flow

```
1. New cycle → 2. App works → 3. HR confirms → 4. Audit → 5. Payout → 6. Reports
```

Status words on screen: **Missing documents · Reading · To check · Ready · With Audit · Approved · Paid · Rejected**.
"Not eligible" is shown as a reason; such a claim is closed as Rejected with that reason.

## Phases (each one can be shipped on its own)

| Phase | Scope |
|---|---|
| 1. Base fixes | Unit-scope gaps; dead code; payout months from the rule set; re-queue unread documents at startup; re-link documents after an employee import; move a policy between claims cleanly; block re-read on locked claims; clear "Enter by hand" after HR saves the fields; no approval at ₹0, plus a "Close as not eligible" action; fix the Tailwind reset; fix the employee list stream; remove coming-soon |
| 2. Shell and design system | Labelled sidebar with groups and badges; top bar (search, bell, help, user menu); PrimeNG components; Inter font from a local package; spacing and type scale; shared UI kit (page-header, kpi-card, empty-state, status-tag, flag-chips, skeleton, confirm helpers, employee-picker); one status-word map |
| 3. Automatic processing | Job queue saved in the database (`jobs` table); `refreshClaim` (works out the year, recalculates when inputs change, sorts the claim); problem flags; new status model; `POST /claims/:id/confirm`; simpler claim screen |
| 4. Matching | `darwinbox_rows` with a stable reference; scored claim matching (`modules/workflow/match.js`); job after an employee import (re-link, waiting Darwinbox rows, EMI schedules); company-share engine path (R13: company claims → EMI plan, not payout); `alreadyPaidFor` when periods overlap |
| 5. Cycle wizard | `cycles` table plus `cycle_id` on claims, documents, imports and batches; `routes/cycles.routes.js`; zip upload (jszip); `p-stepper` wizard: master → Darwinbox → files → processing → summary |
| 6. To-do lists | `GET /api/todo`; bulk confirm, bulk audit and bulk close-not-eligible; paged claim lists; to-do screen per role; payout from the cycle; documents screen |
| 7. Dashboard and help | `GET /api/dashboard` with `nextStep`; notifications; server search; home page with charts; help drawer; empty states with a next-step button; rest of the screens moved to PrimeNG; `docs/HOW-IT-WORKS.md` |
| 8. Full check | Tests; `ng build`; end-to-end run with the real files (counts only); check against the Audit sheet |

## Key designs

### Job queue (Phase 3)

```sql
jobs(id, kind READ_DOCUMENT|REFRESH_CLAIM|AFTER_EMPLOYEE_IMPORT|AFTER_DARWINBOX_IMPORT, ref_id, priority,
     status QUEUED|RUNNING|DONE|FAILED, attempts, run_after, last_error, created_by, created_at, started_at, finished_at)
UNIQUE (kind, ref_id) WHERE status='QUEUED'
```

- **Picking a job:** `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`.
- **Retries:** 3 attempts, with a 30 s × attempt delay.
- **At startup:** jobs left RUNNING go back to QUEUED, and every UPLOADED document is queued.
- **Setting:** `JOBS_WORKER=off` switches the worker off.

### Sorting claims (Phase 3): `modules/workflow/triage.js` (pure, tested)

**Flags:**
- NO_DOCUMENT, READING, ENTER_BY_HAND, LOW_CONFIDENCE (below 80; OCR below 90)
- MISSING_FIELDS, NOT_ELIGIBLE, ENGINE_WARNING
- PREMIUM_MISMATCH (more than ₹1, exact money), POLICY_NO_MISMATCH, PARENTS_MISSING
- MULTI_YEAR, DUPLICATE, RETURNED, COMPANY_SHARE_MISMATCH

**Result:** Ready means no flags. Blocking flags (HR can't confirm): NO_DOCUMENT, READING, ENTER_BY_HAND, MISSING_FIELDS,
NOT_ELIGIBLE, DUPLICATE. HR may confirm with other flags if they acknowledge them.

### Claim matching (Phase 4): `pickClaim` scores

| Evidence | Score |
|---|---|
| Same policy number | 100 |
| File name listed in Darwinbox `documentNames` | 80 |
| Same insurer and start date | 60 |
| The only Darwinbox claim with no policy | 40 |
| A self policy and a parents policy that belong together | merge into one claim (R4) |

Below 40, a new claim is opened.

Stable Darwinbox reference: `DB-<empId>-<sha256(policyNo|premium|start|eventDate|insurer)[0:12]>`.

### Company policies (Phase 4)

- **Engine:** when every policy in the claim is COMPANY, it adds steps for the company share and the employee share, and returns `payout:'NONE'`. A claim that mixes COMPANY and SELF policies fails.
- **On approval:** an EMI schedule is created. Payout batches take SELF claims only.

### Cycle (Phase 5)

```sql
cycles(id, name, payout_month UNIQUE, status OPEN|PAYOUT|CLOSED, employee_import_id, master_skipped,
       darwinbox_import_id, created_by, created_at, closed_at)
```

- There is one cycle at a time for all units (D11). Counts are filtered to the user's units.
- Imports and uploads without a cycle go to the current open cycle.
- Closing a cycle carries its open claims over to the next one.

### Next step (Phase 7): `modules/workflow/next-step.js`, rules checked in this order

1. no cycle
2. no Darwinbox import
3. files still reading
3. claims ready to confirm
4. claims to check
5. claims waiting for Audit
6. payout month near
7. batch approved: mark it paid
8. lines for the Auditor and Approver roles

## Notes

- The job worker assumes one backend process, which is true today.
- Year 2 and 3 of multi-year policies (D7 auto-create) wait for client question 6.
- New dependencies, both local with no external service:
  - `jszip` in the backend (already installed through exceljs);
  - `@fontsource-variable/inter` in the frontend.
- Acceptance checks with real files report counts only.
