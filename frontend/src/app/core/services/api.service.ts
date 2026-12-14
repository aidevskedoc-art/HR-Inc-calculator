import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, from, map, switchMap, throwError } from 'rxjs';
import { API_BASE_URL } from '../config/api.config';
import {
  AuditLogItem, CalculationResult, ClaimDetail, ClaimInsights, ClaimListItem, ClaimSummary, DocumentDetail, DocumentItem, Employee360, EmployeeItem,
  ImportError, ManagedUser, Member, Paged, PayoutBatch, Recovery, RuleSet,
} from '../models/domain.model';
import { Role, Unit } from '../models/user.model';

type Query = Record<string, string | number | boolean | null | undefined>;

function params(q: Query = {}): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(q)) if (v !== null && v !== undefined && v !== '') p = p.set(k, String(v));
  return p;
}

/** GET /api/system: server abilities and the payout calendar from the active rule set. */
export interface SystemInfo {
  ocr: { tesseract: boolean; pdftoppm: boolean };
  encryption: boolean;
  payoutMonths: number[];
  /** HR_ONLY: no Internal Audit step and no payout approval (client, 09-Dec-2026). FULL: HR → Audit → Approver. */
  workflow?: 'HR_ONLY' | 'FULL';
  /** 'YYYY-MM-01' */
  nextPayout: string;
  /** e.g. 'Jan 2027' */
  nextPayoutLabel: string;
}

/** What recording an exit worked out. `replaced`: open items from an earlier record of the same exit. */
export interface ExitResult {
  recoveries: { id: number; source: string; amount: string; explanation: string }[];
  replaced?: number;
  alreadySettled?: number;
}

export interface EmployeeImportPreview {
  batchId: number;
  summary: { rows: number; created: number; changed: number; unchanged: number; otherUnit?: number; withCompanyPolicy: number; errors: number; warnings: number; sheet: string };
  errors: ImportError[];
  preview: { row: number; employeeId: string; fullName: string; category: string | null; designation: string | null; employmentStatus: string; insuranceStatus: string | null; hasCompanyPolicy: boolean; change: 'NEW' | 'UPDATE' | 'SAME' | 'OTHER_UNIT' }[];
}

export interface ClaimImportPreview {
  batchId: number;
  summary: { rows: number; toCreate: number; toFill?: number; skipped: number; withParents: number; sheet: string };
  errors: ImportError[];
  /** FILL: already imported before the typed row was kept; only that row is added (for the Pre-Audit HR sheet). */
  rows: { row: number; employeeId: string; fullName: string | null; insurer: string | null; claimedPremium: string | null; claimDate: string | null; includesParents: boolean; action: 'CREATE' | 'FILL' | 'SKIP'; problem: string | null }[];
}

/** A deleted policy file, and what happened to the claims it was in. */
export interface DocumentDeleted {
  id: number;
  name: string;
  /** Duplicate copies deleted with it. */
  copies: number;
  copyIds: number[];
  /** e.g. { claimNo: 'CLM-2026-00012', effect: 'VERIFY', text: 'CLM-2026-00012 went back to Verify.' } */
  claims: { claimNo: string; effect: 'VERIFY' | 'WAITING' | 'REMOVE'; text: string }[];
}

export interface PolicyUpdate {
  insurer: string | null;
  policyNumber: string | null;
  policyholderName: string | null;
  planName: string | null;
  startDate: string;
  endDate: string;
  sumInsured: string | null;
  premiumBeforeGst: string | null;
  gst: string | null;
  totalPremium: string;
  members: Member[];
  verified: boolean;
}

/** One typed client for the whole API. Every call goes through the auth interceptor. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = API_BASE_URL;

  // ---------------------------------------------------------------- system & units
  system() { return this.http.get<SystemInfo>(`${this.base}/system`); }
  units(all = false) { return this.http.get<(Unit & { active: boolean })[]>(`${this.base}/units`, { params: params({ all: all ? 1 : null }) }); }
  createUnit(body: { code: string; name: string }) { return this.http.post<Unit>(`${this.base}/units`, body); }
  updateUnit(id: number, body: Partial<{ code: string; name: string; active: boolean }>) { return this.http.put<Unit>(`${this.base}/units/${id}`, body); }

  // ---------------------------------------------------------------- claims
  claims(q: Query = {}) { return this.http.get<ClaimListItem[]>(`${this.base}/claims`, { params: params(q) }); }
  claimSummary() { return this.http.get<ClaimSummary>(`${this.base}/claims/summary`); }
  claimInsights() { return this.http.get<ClaimInsights>(`${this.base}/claims/insights`); }
  claim(id: number) { return this.http.get<ClaimDetail>(`${this.base}/claims/${id}`); }
  updateClaim(id: number, body: { alreadyPaid?: string; policyYear?: number; hrRemarks?: string; source?: 'SELF' | 'COMPANY' }) {
    return this.http.put<{ ok: true }>(`${this.base}/claims/${id}`, body);
  }
  updatePolicy(claimId: number, policyId: number, body: PolicyUpdate) {
    return this.http.put<{ ok: true }>(`${this.base}/claims/${claimId}/policies/${policyId}`, body);
  }
  addPolicyToClaim(claimId: number, policyId: number) { return this.http.post<{ ok: true }>(`${this.base}/claims/${claimId}/policies`, { policyId }); }
  calculate(id: number) { return this.http.post<CalculationResult>(`${this.base}/claims/${id}/calculate`, {}); }
  submit(id: number, remarks?: string) { return this.http.post<{ ok: true }>(`${this.base}/claims/${id}/submit`, { remarks }); }
  audit(id: number, body: { decision: 'APPROVE' | 'RETURN'; auditAmount?: string; remarks?: string }) {
    return this.http.post<{ ok: true }>(`${this.base}/claims/${id}/audit`, body);
  }
  closeNotEligible(id: number, note?: string) { return this.http.post<{ ok: true; reason: string }>(`${this.base}/claims/${id}/close-not-eligible`, { note }); }
  /** HR changes the calculated amount by hand (whole rupees, reason required). */
  changeClaimAmount(id: number, amount: string, reason: string) {
    return this.http.post<{ ok: true; amount: string; rulesAmount: string }>(`${this.base}/claims/${id}/amount`, { amount, reason });
  }
  /** Back to the rules' amount. */
  resetClaimAmount(id: number) { return this.http.delete<{ ok: true; amount: string }>(`${this.base}/claims/${id}/amount`); }
  reject(id: number, reason: string) { return this.http.post<{ ok: true }>(`${this.base}/claims/${id}/reject`, { reason }); }
  previewClaimImport(file: File) { return this.http.post<ClaimImportPreview>(`${this.base}/claims/import/preview`, form({ file })); }
  commitClaimImport(batchId: number) { return this.http.post<{ claims: number; filled?: number }>(`${this.base}/claims/import/${batchId}/commit`, {}); }

  // ---------------------------------------------------------------- documents
  uploadDocuments(files: File[]) {
    const fd = new FormData();
    for (const f of files) fd.append('files', f, f.name);
    return this.http.post<{ results: { id?: number; name: string; ok: boolean; error?: string; duplicateOf?: number | null }[]; queue: number }>(
      `${this.base}/documents`, fd, { reportProgress: true, observe: 'events' });
  }
  documents(q: Query = {}) {
    return this.http.get<Paged<DocumentItem> & { queue: number; statusCounts: Record<string, number> }>(`${this.base}/documents`, { params: params(q) });
  }
  /** One document: the policy as read, members, read values; for an unlinked one also why and possible employees. */
  document(id: number) { return this.http.get<DocumentDetail>(`${this.base}/documents/${id}`); }
  documentFile(id: number): Observable<Blob> { return this.http.get(`${this.base}/documents/${id}/file`, { responseType: 'blob' }); }
  /** Saves one document as "<EmpID>_<MonYY>.<ext>" (name set by the server). */
  downloadDocument(id: number) { return this.download(`/documents/${id}/download`, {}, `document-${id}`); }
  /** Saves several documents as one zip, each named "<EmpID>_<MonYY>.<ext>". */
  downloadDocuments(ids: number[]) { return this.download('/documents/download', { ids: ids.join(',') }, 'Policy-documents.zip'); }
  rereadDocument(id: number) { return this.http.post<{ ok: true }>(`${this.base}/documents/${id}/reread`, {}); }
  linkDocument(id: number, employeeRef: number) { return this.http.put<{ ok: true }>(`${this.base}/documents/${id}/link`, { employeeRef }); }
  /** Erases a policy file for good (and its duplicate copies). Refused once its claim is with Audit, confirmed or paid. */
  deleteDocument(id: number) { return this.http.delete<DocumentDeleted>(`${this.base}/documents/${id}`); }
  /** Erases the ticked files; the ones that cannot be deleted are skipped and listed with the reason. */
  deleteDocuments(ids: number[]) {
    return this.http.post<{ deleted: DocumentDeleted[]; skipped: { id: number; reason: string }[] }>(`${this.base}/documents/delete`, { ids });
  }

  // ---------------------------------------------------------------- employees
  employees(q: Query = {}) { return this.http.get<Paged<EmployeeItem>>(`${this.base}/employees`, { params: params(q) }); }
  employee(id: number) { return this.http.get<Employee360>(`${this.base}/employees/${id}`); }
  previewEmployeeImport(file: File, unitId: number | null) {
    return this.http.post<EmployeeImportPreview>(`${this.base}/employees/import/preview`, form({ file, unitId }));
  }
  commitEmployeeImport(batchId: number) { return this.http.post<{ employees: number; companyPolicies: number; otherUnit?: number }>(`${this.base}/employees/import/${batchId}/commit`, {}); }
  discardImport(batchId: number) { return this.http.post<{ ok: true }>(`${this.base}/employees/import/${batchId}/discard`, {}); }
  importHistory() {
    return this.http.get<{ id: number; kind: string; fileName: string; status: string; summary: Record<string, number>; createdAt: string; committedAt: string | null; by: string | null }[]>(`${this.base}/employees/import/history`);
  }
  setCustomEligibility(id: number, body: { amount: string; reason: string; reference?: string; effectiveFrom: string }) {
    return this.http.post<{ id: number }>(`${this.base}/employees/${id}/custom-eligibility`, body);
  }
  revokeCustomEligibility(id: number, ceId: number, reason: string) {
    return this.http.post<{ ok: true }>(`${this.base}/employees/${id}/custom-eligibility/${ceId}/revoke`, { reason });
  }
  scheduleEmi(companyPolicyId: number, body: { count: number; firstMonth: string; employeeShare?: string }) {
    return this.http.post<{ employeeShare: string; plan: { no: number; month: string; amount: string }[] }>(`${this.base}/recoveries/company-policies/${companyPolicyId}/emi`, body);
  }
  setEmiStatus(companyPolicyId: number, no: number, status: 'DUE' | 'DEDUCTED' | 'WAIVED') {
    return this.http.put<{ ok: true }>(`${this.base}/recoveries/company-policies/${companyPolicyId}/emi/${no}`, { status });
  }
  recordExit(employeeRef: number, body: { exitDate: string; status: 'RESIGNED' | 'ABSCONDED' | 'INACTIVE'; involuntary: boolean }) {
    return this.http.post<ExitResult>(`${this.base}/recoveries/employees/${employeeRef}/exit`, body);
  }
  recoveries(status?: string) { return this.http.get<Recovery[]>(`${this.base}/recoveries`, { params: params({ status }) }); }
  setRecoveryStatus(id: number, status: 'OPEN' | 'RECOVERED' | 'WAIVED') { return this.http.put<{ ok: true }>(`${this.base}/recoveries/${id}`, { status }); }

  // ---------------------------------------------------------------- rules
  rules() { return this.http.get<RuleSet[]>(`${this.base}/rules`); }
  createRuleSet(body: Omit<RuleSet, 'id' | 'status' | 'createdAt' | 'effectiveTo'>) { return this.http.post<RuleSet>(`${this.base}/rules`, body); }
  simulate(ruleSetId: number, body: Record<string, unknown>) { return this.http.post<CalculationResult>(`${this.base}/rules/${ruleSetId}/simulate`, body); }

  // ---------------------------------------------------------------- payouts
  payouts() { return this.http.get<{ ready: { n: number; total: string }; batches: PayoutBatch[] }>(`${this.base}/payouts`); }
  payout(id: number) { return this.http.get<PayoutBatch>(`${this.base}/payouts/${id}`); }
  createPayout(body: { payoutMonth: string; exceptionRef?: string }) { return this.http.post<{ id: number }>(`${this.base}/payouts`, body); }
  approvePayout(id: number) { return this.http.post<{ ok: true }>(`${this.base}/payouts/${id}/approve`, {}); }
  markPayoutPaid(id: number) { return this.http.post<{ ok: true }>(`${this.base}/payouts/${id}/paid`, {}); }
  cancelPayout(id: number) { return this.http.delete<{ ok: true }>(`${this.base}/payouts/${id}`); }

  // ---------------------------------------------------------------- users & audit log
  users() { return this.http.get<ManagedUser[]>(`${this.base}/users`); }
  createUser(body: { employeeId: string; username: string; fullName: string; email?: string; role: Role; unitIds: number[] }) {
    return this.http.post<{ user: ManagedUser; temporaryPassword: string }>(`${this.base}/users`, body);
  }
  updateUser(id: number, body: Partial<{ fullName: string; email: string; role: Role; unitIds: number[]; isActive: boolean }>) {
    return this.http.put<ManagedUser>(`${this.base}/users/${id}`, body);
  }
  resetPassword(id: number) { return this.http.post<{ temporaryPassword: string }>(`${this.base}/users/${id}/reset-password`, {}); }
  unlockUser(id: number) { return this.http.post<ManagedUser>(`${this.base}/users/${id}/unlock`, {}); }
  auditLogs(q: Query = {}) { return this.http.get<Paged<AuditLogItem>>(`${this.base}/audit-logs`, { params: params(q) }); }
  auditActions() { return this.http.get<string[]>(`${this.base}/audit-logs/actions`); }

  // ---------------------------------------------------------------- files
  /** Downloads a file and saves it with the server's file name. */
  download(path: string, q: Query = {}, fallbackName = 'export.xlsx'): Observable<void> {
    return this.http.get(`${this.base}${path}`, { params: params(q), responseType: 'blob', observe: 'response' }).pipe(
      map((res) => saveBlob(res.body!, fileNameOf(res.headers.get('Content-Disposition'), fallbackName))),
      catchError((err: unknown) => from(readBlobError(err)).pipe(switchMap((e) => throwError(() => e)))),
    );
  }
}

/** The file name the server set (Content-Disposition), or the fallback. */
function fileNameOf(contentDisposition: string | null, fallbackName: string): string {
  return /filename="?([^"]+)"?/.exec(contentDisposition || '')?.[1] || fallbackName;
}

/** A failed blob request carries its JSON error as a Blob: turn it back into `{ error }` so apiError() can show it. */
async function readBlobError(err: unknown): Promise<unknown> {
  if (!(err instanceof HttpErrorResponse) || !(err.error instanceof Blob)) return err;
  try {
    const body = JSON.parse(await err.error.text());
    return new HttpErrorResponse({ error: body, status: err.status, statusText: err.statusText, headers: err.headers, url: err.url ?? undefined });
  } catch {
    return err;
  }
}

function form(fields: Record<string, File | string | number | null | undefined>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === undefined) continue;
    if (v instanceof File) fd.append(k, v, v.name);
    else fd.append(k, String(v));
  }
  return fd;
}

export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
