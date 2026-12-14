# MediClaim Reimburse — notes for Claude

Hospital employee insurance-premium reimbursement system (Angular 21 + Node/Express + PostgreSQL).

**Start here:** read `docs/HANDOFF.md` (full context, decisions, status, pending tasks), then `docs/PROJECT-PLAN.md` when detail is needed.

## Rules for this project

- Never modify the reference app at `D:\Work-load\Insurance-Policy` (read-only; code was copied from it).
- Never copy, commit or print real employee data. Client files live in `C:\Users\ED9046\Downloads\HR-DOC\` and stay there. Report on them with counts only.
- No external AI or cloud services for documents (decision D12). Reading = insurer readers + local OCR.
- Money is exact (`backend/src/modules/engine/rational.js`); never use floats for amounts. Round once at the end (D5).
- Any rule change: update `backend/src/modules/engine/default-rules.js` or add a rule-set version, and add a case to `backend/tests/engine.test.js`.
- Every API route must check the role on the server (`requireRole`) and scope data by unit (`lib/scope.js`).
- UI: "Electric v2" = the client's design prompt (dark default, light designed to the same standard), workflow-first layout. All colour values live only in `frontend/src/tailwind.css` (dark tokens, light overrides, print); `src/styles/_tokens.scss` has scales and old names as aliases; shared classes in `src/styles/_components.scss`. Icons via `<app-icon name="lucide-name">`; dialogs/tooltips via Angular CDK. Demo of every piece at `/design` (Admin). Must look different from the old app's "AI Glass" (no violet+orange, no aurora/dot grid, no Inter/Plus Jakarta Sans). Money on screen is never animated through in-between values.

## Commands

```
backend:  npm install · npm start (port 4600) · npm test · npm run create-admin -- <EmpId> <username> "<Name>"
frontend: npm install · npm start (port 4700)
```

## Talking to the user

Simple English, short sentences, practical. They relay questions to the client and bring answers back.
