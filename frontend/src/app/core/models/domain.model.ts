/** Shapes returned by the API (backend/src/routes/*). Money is a string (exact), dates are 'YYYY-MM-DD'. */

export type ClaimStatus = 'UPLOADED' | 'VERIFY' | 'CALCULATED' | 'IN_AUDIT' | 'APPROVED' | 'REJECTED' | 'PAID';
export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface ClaimListItem {
  id: number;
  claimNo: string;
  status: ClaimStatus;
  source: 'SELF' | 'COMPANY';
  policyYear: number;
  employee: { id: number; employeeId: string; fullName: string; designation: string | null };
  unit: string | null;
  insurers: string | null;
  premium: string | null;
  hasParents: boolean;
  policyCount: number;
  unverifiedPolicies: number;
  minConfidence: number | null;
  usedOcr: boolean;
  needsManual: boolean;
  hrAmount: string | null;
  auditAmount: string | null;
  finalAmount: string | null;
  /** HR changed the rules' amount by hand (hrAmount is the changed one). */
  amountChanged?: boolean;
  eligible: boolean | null;
  reason: string | null;
  outcome?: CalcOutcome | null;
  rejectionReason: string | null;
  claimDate: string | null;
  updatedAt: string;
}

/** ELIGIBLE · NOT_ELIGIBLE (the rules say no) · INCOMPLETE (details missing, cannot calculate yet). */
export type CalcOutcome = 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'INCOMPLETE';

/** One plain-words reason why a claim is not eligible or cannot be calculated (backend engine/explain.js). */
export interface CalcExplanation {
  code: string;
  ruleCode: string | null;
  rule: string | null;
  kind: 'NOT_ELIGIBLE' | 'INCOMPLETE';
  title: string;
  short: string;
  why: string;
  fix: string;
}

export interface ClaimSummary {
  claims: number;
  pending_audit: number;
  eligible: string;
  /** How much less part-year cover (new joiners) pays than the full year; full_year = eligible + part_year. */
  part_year?: string;
  /** The HR sheet's "Company share" total: the year's share before part-year cover. */
  full_year?: string;
  excess: string;
  oldest_audit: string | null;
  byStatus: Partial<Record<ClaimStatus, number>>;
}

/** One rule-based line on the dashboard ("Smart insights"); counts only, never names. */
export interface InsightLine {
  tone: 'warn' | 'info' | 'ok';
  icon: string;
  text: string;
  link: string;
}

/** GET /api/claims/insights — dashboard charts. Amounts are exact strings. */
export interface ClaimInsights {
  /** Last 12 months, oldest first; month = 'YYYY-MM'. */
  byMonth: { month: string; claims: number; eligible: string }[];
  byOutcome: Partial<Record<CalcOutcome, number>>;
  byUnit: { unit: string; code: string | null; claims: number; eligible: string }[];
  topInsurers: { insurer: string; policies: number; premium: string }[];
  reading: { documents: number; avgConfidence: number | null; ocr: number; needsManual: number; lowConfidence: number };
  flags: {
    lowConfidence: number;
    needsManual: number;
    missingDocsOver14: number;
    premiumMismatch: number;
    notEligible: number;
    ready: number;
  };
  insights: InsightLine[];
}

export interface Member {
  id?: number;
  name: string;
  relation: string | null;
  dob: string | null;
  age: number | null;
  gender: string | null;
}

export interface ExtractedField {
  path: string;
  label: string;
  value: string | null;
  confidence: 'high' | 'medium' | 'low' | string;
  confidenceScore: number;
  sourcePage: number | null;
}

export interface ClaimPolicy {
  id: number;
  source: 'SELF' | 'COMPANY';
  insurer: string | null;
  policyNumber: string | null;
  policyholderName: string | null;
  planName: string | null;
  startDate: string | null;
  endDate: string | null;
  sumInsured: string | null;
  premiumBeforeGst: string | null;
  gst: string | null;
  totalPremium: string | null;
  verifiedAt: string | null;
  members: Member[];
  document: {
    id: number;
    name: string;
    mimeType: string;
    status: string;
    textSource: string | null;
    reader: string | null;
    confidence: number | null;
    pageCount: number | null;
    note: string | null;
    linkMethod: string | null;
  } | null;
  fields: ExtractedField[];
}

export interface CalcStep {
  key: string;
  label: string;
  detail: string;
  value: string;
}

export interface CalcCheck {
  key: string;
  status: CheckStatus;
  label: string;
  detail: string;
}

export interface CalculationResult {
  eligible: boolean;
  /** Missing on calculations stored before 09-Dec-2026: use `eligible` and `reason` then. */
  outcome?: CalcOutcome;
  explanations?: CalcExplanation[];
  amount: string;
  exactAmount: string;
  reason: string | null;
  coverage: 'WITH_PARENTS' | 'WITHOUT_PARENTS' | null;
  basisAge: number | null;
  eligibleMonths: number | null;
  annualPremium: string | null;
  cap: string | null;
  ruleSet: { code: string; name: string };
  checks: CalcCheck[];
  steps: CalcStep[];
  calculatedAt?: string;
  calculatedBy?: string;
  ruleSetName?: string;
}

/** An amount HR changed by hand: what the rules gave, why, who and when. */
export interface AmountChange {
  rulesAmount: string | null;
  reason: string;
  by: string | null;
  at: string;
}

export interface ClaimDetail {
  id: number;
  claimNo: string;
  status: ClaimStatus;
  source: 'SELF' | 'COMPANY';
  policyYear: number;
  darwinboxRef: string | null;
  claimedPremium: string | null;
  claimDate: string | null;
  alreadyPaid: string;
  hrAmount: string | null;
  auditAmount: string | null;
  finalAmount: string | null;
  /** Set when HR changed the rules' amount by hand: hrAmount is then the changed amount. */
  amountChange?: AmountChange | null;
  hrRemarks: string | null;
  auditRemarks: string | null;
  rejectionReason: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  auditedBy: string | null;
  auditedAt: string | null;
  unit: string | null;
  employee: {
    id: number;
    employeeId: string;
    fullName: string;
    designation: string | null;
    department: string | null;
    category: string | null;
    doj: string | null;
    dob: string | null;
    employmentStatus: string;
    insuranceStatus: string | null;
  };
  policies: ClaimPolicy[];
  calculation: CalculationResult | null;
  calculationHistory: { id: number; amount: string; eligible: boolean; at: string; by: string | null }[];
  history: { action: string; details: Record<string, unknown> | null; at: string; by: string | null }[];
}

export interface DocumentItem {
  id: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  textSource: string | null;
  status: 'UPLOADED' | 'READ' | 'NEEDS_MANUAL' | 'LINKED' | 'DUPLICATE' | 'FAILED';
  reader: string | null;
  confidence: number | null;
  linkMethod: string | null;
  duplicateOf: number | null;
  note: string | null;
  /** Plain-words messages for HR: what happened and what to do. */
  notes?: string[];
  /** Technical cause, for IT. */
  errorDetail?: string | null;
  uploadedAt: string;
  readAt: string | null;
  employee: { id: number; employeeId: string; fullName: string } | null;
  /** The claim this document was added to. */
  claim?: { id: number; claimNo: string; status: string } | null;
  /** While waiting to be read: 0 = being read now, 1 = next... */
  queuePosition?: number | null;
  uploadedBy: string | null;
  /** A few values read from the policy (present once a policy was read). */
  summary?: { policyholderName: string | null; insurer: string | null; policyNumber: string | null; totalPremium: string | null } | null;
}

/** One document with everything read from it: GET /api/documents/:id. */
export interface DocumentDetail extends DocumentItem {
  policy: {
    source: 'SELF' | 'COMPANY';
    insurer: string | null;
    policyNumber: string | null;
    policyholderName: string | null;
    planName: string | null;
    startDate: string | null;
    endDate: string | null;
    sumInsured: string | null;
    premiumBeforeGst: string | null;
    gst: string | null;
    totalPremium: string | null;
    receiptNumber: string | null;
    verifiedAt: string | null;
    members: Member[];
  } | null;
  /** Only for a read policy with no employee: why it did not link, and possible employees (never linked by itself). */
  linkHelp: {
    person: { name: string | null; dob: string | null };
    why: string[];
    candidates: LinkCandidate[];
  } | null;
  fields: (ExtractedField & { verified: boolean })[];
}

export interface LinkCandidate {
  id: number;
  employeeId: string;
  fullName: string;
  dob: string | null;
  designation: string | null;
  department: string | null;
  unit: string | null;
  employmentStatus: string;
  /** e.g. ['Same name', 'Same date of birth'] */
  reasons: string[];
}

export interface Paged<T> {
  page: number;
  size: number;
  total: number;
  items: T[];
}

export interface EmployeeItem {
  id: number;
  employeeId: string;
  fullName: string;
  doj: string | null;
  dob?: string | null;
  gender: string | null;
  category: string | null;
  department: string | null;
  designation: string | null;
  unit: { id: number; name: string } | null;
  employmentStatus: string;
  insuranceStatus: string | null;
  insuranceSubStatus: string | null;
  hrRemarks: string | null;
  customEligibility: { amount: string } | null;
}

export interface CompanyPolicy {
  id: number;
  vendor: string | null;
  policyNumber: string | null;
  plan: string | null;
  sumInsured: string | null;
  startDate: string | null;
  endDate: string | null;
  premium: string | null;
  companyContribution: string | null;
  employeeContribution: string | null;
  emiCount: number | null;
  emiStart: string | null;
  emiEnd: string | null;
  emis: { no: number; month: string; amount: string; status: string }[];
}

export interface Employee360 {
  employee: EmployeeItem;
  companyPolicies: CompanyPolicy[];
  customEligibility: {
    id: number;
    amount: string;
    reason: string;
    reference: string | null;
    effectiveFrom: string;
    createdBy: string | null;
    createdAt: string;
    revokedAt: string | null;
    revokedBy: string | null;
    revokeReason: string | null;
  }[];
  claims: { id: number; claimNo: string; status: ClaimStatus; source: string; claimDate: string | null; hrAmount: string | null; auditAmount: string | null; finalAmount: string | null; createdAt: string }[];
  documents: { id: number; name: string; status: string; format: string | null; uploadedAt: string }[];
  recoveries: { id: number; reason: string; amount: string; status: string; exitDate: string | null; createdAt: string }[];
}

export interface ImportError {
  row?: number;
  employeeId?: string;
  error: string;
  warning?: boolean;
}

export interface Slab {
  coverage: 'WITHOUT_PARENTS' | 'WITH_PARENTS';
  ageBasis: 'EMPLOYEE' | 'ELDEST_PARENT';
  minAge: number;
  maxAge: number | null;
  cap: string;
}

export interface RuleSet {
  id: number;
  code: string;
  name: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  notes: string | null;
  settings: {
    contributionPercent: string;
    ageAsOf: string;
    rounding: string;
    premiumBase: string;
    multiYear: string;
    newJoinerProration: boolean;
    /** D3 month count. Absent = HALF_MONTH (a part month of 15 days or more counts, as the client counts). */
    newJoinerMonthCount?: 'HALF_MONTH' | 'CALENDAR_MONTH';
    companyToSelfProration: boolean;
    customEligibility: string;
    nursingFullCover: boolean;
    exitRecoveryWithinMonths: number;
    payoutMonths: number[];
    parentRelations: string[];
  };
  slabs: Slab[];
  createdAt: string;
}

export interface PayoutBatch {
  id: number;
  payoutMonth: string;
  isException: boolean;
  exceptionRef: string | null;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
  totalAmount: string;
  claimCount: number;
  createdBy: string | null;
  createdAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  items?: { claimId: number; claimNo: string; amount: string; employeeId: string; fullName: string; designation: string | null; department: string | null; unit: string | null; source: string }[];
}

export interface Recovery {
  id: number;
  employeeRef: number;
  employeeId: string;
  fullName: string;
  reason: string;
  exitDate: string | null;
  amount: string;
  status: 'OPEN' | 'RECOVERED' | 'WAIVED';
  calculation: { explanation?: string; source?: string } | null;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  actor: string | null;
  target: string | null;
}

export interface ManagedUser {
  id: number;
  employeeId: string;
  username: string;
  fullName: string;
  role: import('./user.model').Role;
  email: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  isLocked: boolean;
  createdAt: string;
  units: import('./user.model').Unit[];
}
