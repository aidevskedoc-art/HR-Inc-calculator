import { ClaimStatus, ClaimSummary } from '../models/domain.model';

/** 113781 → '₹1,13,781' ; with decimals: '₹1,13,781.00'. Exact for the string amounts the API sends. */
export function inr(value: string | number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n)) return '—';
  return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/**
 * Adds money strings exactly ('12345.50' + '100' → '12445.50'), counting in paise with BigInt,
 * so on-screen totals never pick up float errors. Values that aren't plain amounts are skipped.
 */
export function sumAmounts(values: (string | null | undefined)[]): string {
  let paise = 0n;
  for (const v of values) {
    const m = v ? /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(v.trim().replace(/,/g, '')) : null;
    if (!m) continue;
    const p = BigInt(m[2]) * 100n + BigInt((m[3] ?? '').padEnd(2, '0'));
    paise += m[1] ? -p : p;
  }
  const abs = paise < 0n ? -paise : paise;
  return `${paise < 0n ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-03-13' or ISO timestamp → '13-Mar-2026'. A timestamp shows its local date (02:00 IST is still that day). */
export function day(value: string | null | undefined): string {
  if (!value) return '—';
  if (/T\d{2}:/.test(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  return `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}`;
}

/** ISO timestamp → '13-Mar-2026 14:05' in local time */
export function dateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Today as 'YYYY-MM-DD' on this computer's calendar (toISOString() would give the UTC date: yesterday before 05:30 IST). */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function monthLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})/.exec(value);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : value;
}

export const STATUS_LABELS: Record<ClaimStatus, string> = {
  UPLOADED: 'Waiting for documents',
  VERIFY: 'Verify fields',
  CALCULATED: 'Calculated',
  IN_AUDIT: 'In audit',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PAID: 'Paid',
};

export const STATUS_TONE: Record<string, string> = {
  UPLOADED: 'info',
  VERIFY: 'warn',
  CALCULATED: 'teal',
  IN_AUDIT: 'audit',
  APPROVED: 'ok',
  PAID: 'ok',
  REJECTED: 'bad',
  READ: 'teal',
  LINKED: 'ok',
  NEEDS_MANUAL: 'warn',
  DUPLICATE: 'bad',
  FAILED: 'bad',
  DRAFT: 'warn',
  OPEN: 'warn',
  RECOVERED: 'ok',
  WAIVED: 'info',
  DUE: 'info',
  DEDUCTED: 'ok',
  ACTIVE: 'ok',
  RESIGNED: 'bad',
  ABSCONDED: 'bad',
  INACTIVE: 'bad',
};

export function humanise(code: string | null | undefined): string {
  if (!code) return '—';
  return code.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * The "Eligible amount" tile's hint (Dashboard and Claims): ties the total to the HR sheet, whose "Company share"
 * column is the full year while new joiners are paid only their months ("Prorata Share").
 */
export function eligibleHint(s: ClaimSummary | null | undefined): string {
  const less = s?.part_year;
  if (!s || !less || !s.full_year || !/[1-9]/.test(less)) return 'Worked out by the policy rules';
  return `Full-year share ${inr(s.full_year)} − ${inr(less)} for new joiners' months`;
}

/** Claims HR can confirm now: calculated, plus (HR-only) any sent to Audit before the Audit step was switched off. */
export function readyToConfirm(s: ClaimSummary | null | undefined, hrOnly: boolean): number {
  const by = s?.byStatus ?? {};
  return (by.CALCULATED ?? 0) + (hrOnly ? by.IN_AUDIT ?? 0 : 0);
}

/**
 * Search rule shared with the server (backend/src/lib/search.js): an employee ID matches with case, spaces, dashes
 * and dots ignored — 'ga 9560' → 'GA9560'.
 */
export function idKey(value: string | null | undefined): string {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Does a row match the search box? Text as typed (case ignored) in any of `texts`, or the employee ID as a key.
 * `0` = no match, `2` = exact employee ID (list it first), `1` = other match.
 */
export function searchRank(q: string, employeeId: string | null | undefined, texts: (string | null | undefined)[]): 0 | 1 | 2 {
  const t = q.trim().toLowerCase();
  if (!t) return 1;
  const key = idKey(t);
  const id = idKey(employeeId);
  if (key && id && id === key) return 2;
  if (key && id.includes(key)) return 1;
  return [employeeId, ...texts].some((x) => (x ?? '').toLowerCase().includes(t)) ? 1 : 0;
}

/** Message from an API error response, in plain words. */
export function apiError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const e = err as { status?: number; error?: { error?: string } };
  if (e?.status === 0) return 'Cannot reach the server. Check your network connection.';
  return e?.error?.error || fallback;
}
