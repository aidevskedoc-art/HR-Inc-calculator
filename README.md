# MediClaim Reimburse

Hospital employee insurance-premium reimbursement: reads policy documents, links them to employees,
applies the hospital's Mediclaim policy in code, and runs HR → Audit → quarterly payout.

- **Plan and decisions:** [docs/PROJECT-PLAN.md](docs/PROJECT-PLAN.md)
- **UI concept (Clinical Teal):** open `docs/ui-mockup/index.html` in a browser

| Folder | What it is |
|---|---|
| `backend/` | Node.js 22+ / Express API, PostgreSQL |
| `frontend/` | Angular 21 + PrimeNG + Tailwind 4 |
| `docs/` | Plan, decisions, UI mockup |

Ports: API **4600**, web app **4700** (kept clear of the Insurance-Policy app on 4500/4400).

---

## First-time setup

### 1. Database (once, as the PostgreSQL superuser)

Open `backend/sql/00-create-database.sql`, replace `CHANGE-ME-STRONG-PASSWORD`, then run:

```
psql -U postgres -f backend/sql/00-create-database.sql
```

This creates a **limited login `reimb_app`** that owns only this database. The app never runs as `postgres`.

### 2. Backend

```
cd backend
copy .env.example .env          (Linux: cp .env.example .env)
```

Edit `.env`: set `PGPASSWORD` to the password you set in step 1. Then fill the two secrets
(`JWT_SECRET`, `FILE_ENCRYPTION_KEY`) with random values, written to the file only and never printed:

```
node scripts/fill-secrets.js
```

It never replaces a value that is already set. **Keep a secure backup of `FILE_ENCRYPTION_KEY`.**
Without it, stored documents can't be opened.

```
npm install
npm run create-admin -- <EmployeeId> <username> "<Full Name>"    (asks for the password)
npm start                                                        (http://127.0.0.1:4600/api/health)
```

### 3. Frontend

```
cd frontend
npm install
npm start                                                        (http://127.0.0.1:4700)
```

`npm start` answers on both `http://localhost:4700` and `http://<this-PC's-IP>:4700`, and prints both URLs.
Use `npm run start:local` to allow this PC only. Allow Node.js in Windows Firewall when asked.

The API does the same when `HOST=0.0.0.0` in `backend/.env` (it prints the localhost and IP URLs at start).
Set `HOST=127.0.0.1` to keep the API private to this PC; production always uses 127.0.0.1 behind Nginx.

Sign in with the admin account from step 2.

### 4. Tests

```
cd backend
npm test
```

Note: `backend/node_modules/` may already exist with a leftover `.package-lock.json` from development. `npm install` replaces it.

---

### 5. OCR for photos and scanned PDFs (Linux server)

```
sudo apt install tesseract-ocr poppler-utils
```

Without these, text PDFs are still read normally; photos and scans go to HR as "Enter by hand".
The upload screen shows whether OCR is available.

---

## How the workflow runs

1. **Employee master**: Upload → *Employee master* tab → choose the HR "Insurance Validation" Excel → check the preview → Save.
2. **Darwinbox claims**: Upload → *Darwinbox claims* → choose the claim export → Import.
3. **Policy documents**: Upload → *Policy documents* → drop the PDFs/photos (named `EmpID_...`). Each file is encrypted,
   read, linked to its employee and attached to the claim. Unlinked files get a "Choose employee" button.
4. **Verify and calculate** (HR): open the claim from the *Claims pipeline* → check the fields against the document → *Save & mark verified* → *Calculate* → *Send to Audit*.
5. **Audit**: *Audit review* → open a claim → *Approve* (or change the amount with a remark, or *Return to HR*). Several claims can be approved at HR's amount at once.
6. **Payout**: *Payout batches* → create the Jan / Apr / Jul / Oct batch → HR Head approves → *Payroll Excel* → *Mark as paid*.
7. **Reports**: Pre-Audit sheet (unit-wise), Insurance tracker, EMI deductions.

Other screens: *Employees* (Employee 360: custom eligibility, company policies and EMI plans, exit and recovery),
*Rule sets* (the policy as data, what-if calculator, new versions), *Users & access* (users, units, audit log).

## What is built

| Area | Backend | Screen |
|---|---|---|
| Sign-in, roles, units, audit log | `routes/auth, users, units, audit-logs` | Login, Users & access |
| Employee master import, Employee 360, custom eligibility | `routes/employees`, `modules/imports` | Upload, Employees |
| Rule sets (versioned), what-if calculator | `routes/rules`, `modules/engine/default-rules.js` | Rule sets |
| Calculation engine (exact money, all decisions D1–D8) | `modules/engine/calculate.js` | Claim workspace |
| Documents: encrypted storage, readers, OCR, linking | `routes/documents`, `modules/documents`, `services/documents.service.js` | Upload, Claim workspace |
| Claims: Darwinbox import, verify, calculate, HR → Audit | `routes/claims`, `services/claims.service.js` | Claims pipeline, Claim workspace, Audit review |
| Payouts (quarterly, exceptions, maker-checker) | `routes/payouts` | Payout batches |
| EMI plans and exit recovery | `routes/recoveries`, `modules/engine/recovery.js` | Employee 360, Reports |
| Excel reports (formula-injection safe) | `routes/reports`, `modules/reports/excel-out.js` | Reports |

Tests: `cd backend && npm test`. 35 tests, including every Audit-sheet case from the client's Nov-2026 HTC file.

---

## Security notes

- **Employee data never goes into Git.** `.gitignore` blocks `.env`, `storage/`, uploads and all Excel/CSV files.
  Test with anonymised fixtures only.
- **No external AI.** Documents are read by the built-in insurer readers and local OCR only (decision D12).
- **Every API needs sign-in and is role-checked on the server.** Hiding a screen in the UI is not the protection.
- **Accounts:** passwords of 10+ characters with mixed case, a number and a symbol; lockout after 5 failed attempts;
  forced change on first login; sign-out invalidates the token on the server.
- **Production (Linux):** run behind Nginx with HTTPS; set `NODE_ENV=production` and `CORS_ORIGIN`. The API refuses
  to start in production without `CORS_ORIGIN` and `FILE_ENCRYPTION_KEY`, or when run as a superuser login.

## What came from the Insurance-Policy app

Copied (not linked); the original app is unchanged:
- `backend/src/modules/extraction/`: PDF text reading and 19 insurer readers (the Gemini AI module was **not** copied)
- `backend/src/modules/validation/`: extraction checks
- `backend/src/modules/excel/`: Excel writer
- Login logic (lockout, audit log), rewritten with roles, units and token revocation
