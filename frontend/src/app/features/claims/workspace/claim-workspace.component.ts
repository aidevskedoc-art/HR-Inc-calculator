import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription } from 'rxjs';
import { ApiService, PolicyUpdate } from '../../../core/services/api.service';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../core/services/toast.service';
import { ConfirmService } from '../../../core/services/confirm.service';
import { TodoService } from '../../../core/services/todo.service';
import { SystemService } from '../../../core/services/system.service';
import { ClaimDetail, ClaimPolicy, Member } from '../../../core/models/domain.model';
import { apiError, inr, sumAmounts } from '../../../core/utils/format';
import { DateTimePipe, DayPipe, HumanisePipe, InrPipe } from '../../../shared/pipes';
import { StatusBadgeComponent } from '../../../shared/status-badge.component';
import { ClaimWhyComponent } from '../../../shared/claim-why.component';
import { IconComponent } from '../../../shared/ui/icon.component';

type Tab = 'calc' | 'policy' | 'checks' | 'history';
type DialogKind = 'reject' | 'return' | 'approve' | 'amount';

/** Fields worth a confidence hint on the form, keyed by the reader's field path. */
const FIELD_PATHS: Record<string, string> = {
  insurer: 'insuranceCompany',
  policyNumber: 'policyNumber',
  policyholderName: 'policyHolder.name',
  startDate: 'policyStartDate',
  endDate: 'policyEndDate',
  sumInsured: 'premium.sumInsured',
  gst: 'premium.gst',
  totalPremium: 'premium.totalPremium',
};

const RELATIONS = ['SELF', 'SPOUSE', 'CHILD', 'FATHER', 'MOTHER', 'FATHER-IN-LAW', 'MOTHER-IN-LAW'];

@Component({
  selector: 'app-claim-workspace',
  imports: [IconComponent, FormsModule, RouterLink, InrPipe, DayPipe, DateTimePipe, HumanisePipe, StatusBadgeComponent, ClaimWhyComponent],
  templateUrl: './claim-workspace.component.html',
  styleUrl: './claim-workspace.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClaimWorkspaceComponent {
  /** Route parameter :id (component input binding). */
  readonly id = input.required<string>();

  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly todo = inject(TodoService);
  private readonly router = inject(Router);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly system = inject(SystemService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly relations = RELATIONS;
  protected readonly claim = signal<ClaimDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly tab = signal<Tab>('calc');

  // Document viewer
  protected readonly activePolicy = signal(0);
  protected readonly docUrl = signal<SafeResourceUrl | null>(null);
  protected readonly docRawUrl = signal<string | null>(null);
  protected readonly docKind = signal<'pdf' | 'image' | null>(null);
  protected readonly docLoading = signal(false);

  // Policy form (one editable copy per policy)
  protected forms: PolicyUpdate[] = [];

  // Claim settings and dialogs
  protected alreadyPaid = '';
  protected policyYear = 1;
  protected readonly dialog = signal<DialogKind | null>(null);
  protected dialogText = '';
  protected auditAmount = '';
  /** "Change amount": the amount HR types (whole rupees). */
  protected newAmount = '';
  /** After a claim is done (confirmed, closed, paid): the next one waiting on the board, so HR goes straight on. */
  protected readonly nextClaim = signal<{ id: number; left: number } | null>(null);

  /** The app is for the HR insurance team only: HR confirms the amount, no Internal Audit step. */
  protected readonly hrOnly = computed(() => this.system.hrOnly());
  protected readonly isHr = computed(() => this.auth.hasRole('ADMIN', 'HR'));
  protected readonly isAuditor = computed(() => this.auth.hasRole('ADMIN', 'AUDITOR'));
  protected readonly editable = computed(() => this.isHr() && ['UPLOADED', 'VERIFY', 'CALCULATED'].includes(this.claim()?.status ?? ''));
  protected readonly canCalculate = computed(() => this.isHr() && ['VERIFY', 'CALCULATED'].includes(this.claim()?.status ?? '') && (this.claim()?.policies.length ?? 0) > 0);
  protected readonly allVerified = computed(() => (this.claim()?.policies ?? []).every((p) => !!p.verifiedAt));
  /** The latest calculation found nothing payable: HR closes the claim instead of sending it to Audit. */
  protected readonly notEligible = computed(() => this.claim()?.status === 'CALCULATED' && this.claim()?.calculation?.eligible === false
    && this.claim()?.calculation?.outcome !== 'INCOMPLETE');
  /** The latest calculation could not decide: details are missing (the claim stays "To check"). */
  protected readonly incomplete = computed(() => this.claim()?.calculation?.outcome === 'INCOMPLETE');
  /** "Name (ID)" for the copied explanation. */
  protected readonly employeeLabel = computed(() => {
    const e = this.claim()?.employee;
    return e ? `${e.fullName} (${e.employeeId})` : '';
  });
  protected readonly canSubmit = computed(() => {
    const s = this.claim()?.status;
    // HR-only: a claim sent to Audit before the switch is confirmed by HR as well.
    const ready = s === 'CALCULATED' || (this.hrOnly() && s === 'IN_AUDIT');
    return this.isHr() && ready && this.allVerified() && !this.notEligible();
  });
  protected readonly canCloseNotEligible = computed(() => this.isHr() && this.notEligible());
  /**
   * HR (any HR user or Admin) may change the rules' amount by hand, with a reason: only on a calculated,
   * eligible claim that is not yet confirmed. The server checks the same.
   */
  protected readonly canChangeAmount = computed(() =>
    this.isHr() && this.claim()?.status === 'CALCULATED' && this.claim()?.calculation?.eligible === true);
  /** Total premium of the claim's policies: the changed amount can never be more. Exact. */
  protected readonly premiumTotal = computed(() => {
    const ps = (this.claim()?.policies ?? []).map((p) => p.totalPremium).filter((v): v is string => !!v);
    return ps.length ? sumAmounts(ps) : null;
  });
  protected readonly canAudit = computed(() => this.isAuditor() && this.claim()?.status === 'IN_AUDIT');
  protected readonly canReject = computed(() => {
    const s = this.claim()?.status ?? '';
    return (this.isHr() && ['UPLOADED', 'VERIFY', 'CALCULATED'].includes(s)) || (this.isAuditor() && s === 'IN_AUDIT');
  });
  protected readonly excess = computed(() => {
    const c = this.claim();
    return c ? Number(c.hrAmount ?? 0) - Number(c.auditAmount ?? 0) : 0;
  });
  protected readonly checkCounts = computed(() => {
    const checks = this.claim()?.calculation?.checks ?? [];
    return { fail: checks.filter((c) => c.status === 'fail').length, warn: checks.filter((c) => c.status === 'warn').length };
  });
  protected readonly steps = computed(() => {
    const s = this.claim()?.status;
    const order = ['UPLOADED', 'VERIFY', 'CALCULATED', 'IN_AUDIT', 'APPROVED', 'PAID'];
    const idx = s === 'REJECTED' ? -1 : order.indexOf(s ?? '');
    return [
      { label: 'Documents', done: idx > 0 },
      { label: 'Fields verified', done: idx > 1 || (idx === 1 && this.allVerified()) },
      { label: 'Calculated', done: idx > 2, current: idx === 2 },
      // HR-only: HR confirms the amount; there is no Audit step.
      ...(this.hrOnly() ? [] : [{ label: 'Audit', done: idx > 3, current: idx === 3 }]),
      { label: 'Payout', done: idx > 4, current: idx === 4 },
    ];
  });

  constructor() {
    effect(() => {
      const id = Number(this.id());
      if (!id) return;
      // A different claim (e.g. "Next claim"): start on its Calculation tab and first policy.
      untracked(() => {
        this.tab.set('calc');
        this.activePolicy.set(0);
        this.nextClaim.set(null);
        this.dialog.set(null);
        this.load(id);
      });
    });
    this.destroyRef.onDestroy(() => this.releaseDoc());
  }

  protected load(id = Number(this.id())): void {
    this.loading.set(true);
    this.api.claim(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (c) => {
        this.claim.set(c);
        this.forms = c.policies.map((p) => this.toForm(p));
        this.alreadyPaid = c.alreadyPaid && Number(c.alreadyPaid) ? String(Number(c.alreadyPaid)) : '';
        this.policyYear = c.policyYear;
        this.auditAmount = c.hrAmount ? String(Number(c.hrAmount)) : '';
        this.loading.set(false);
        this.error.set(null);
        if (this.activePolicy() >= c.policies.length) this.activePolicy.set(0);
        this.showDocument(this.activePolicy(), true);
        if (!c.calculation && c.policies.length) this.tab.set('policy');
        // HR has finished this claim: offer the next one waiting, instead of going back to the board.
        const done = ['APPROVED', 'REJECTED', 'PAID', ...(this.hrOnly() ? [] : ['IN_AUDIT'])];
        if (this.isHr() && done.includes(c.status)) this.findNext(c.id);
        else this.nextClaim.set(null);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err, 'Could not open this claim.'));
      },
    });
  }

  // ---------------------------------------------------------------- document viewer
  /** Viewers may see the claim but not the policy files (the server refuses them), so no file is fetched. */
  protected readonly canSeeFiles = computed(() => this.auth.hasRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER'));
  private docRequest: Subscription | null = null;
  private shownDocId: number | null = null;

  /**
   * Shows the file of policy `index`. Only the latest click counts: a slow earlier file never replaces it.
   * `keepIfSame` (after a reload of the claim): the file already on screen stays, with its page and zoom.
   */
  protected showDocument(index: number, keepIfSame = false): void {
    this.activePolicy.set(index);
    const doc = this.claim()?.policies[index]?.document;
    if (keepIfSame && doc && doc.id === this.shownDocId && (this.docUrl() || this.docLoading())) return;
    this.docRequest?.unsubscribe();
    this.docRequest = null;
    this.releaseDoc();
    this.docLoading.set(false);
    if (!doc || !this.canSeeFiles()) return;
    this.shownDocId = doc.id;
    this.docLoading.set(true);
    this.docRequest = this.api.documentFile(doc.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        this.docRawUrl.set(url);
        this.docKind.set(doc.mimeType === 'application/pdf' ? 'pdf' : 'image');
        // Our own blob, created from the authenticated download: safe to show.
        this.docUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
        this.docLoading.set(false);
      },
      error: (err) => {
        this.docLoading.set(false);
        this.shownDocId = null;
        this.toast.error(apiError(err, 'Could not open the document.'));
      },
    });
  }

  /** Saves the document as "<EmpID>_<MonYY>.<ext>". */
  protected downloadDocument(id: number): void {
    this.api.downloadDocument(id).subscribe({ error: (err) => this.toast.error(apiError(err, 'Could not download the document.')) });
  }

  private releaseDoc(): void {
    const raw = this.docRawUrl();
    if (raw) URL.revokeObjectURL(raw);
    this.shownDocId = null;
    this.docRawUrl.set(null);
    this.docUrl.set(null);
    this.docKind.set(null);
  }

  // ---------------------------------------------------------------- policy form
  private toForm(p: ClaimPolicy): PolicyUpdate {
    // '12345.50' → '12345.5', '12345.00' → '12345': trailing zeros dropped as text, never through a float.
    const n = (v: string | null) => (v === null || v === undefined ? null : String(v).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));
    return {
      insurer: p.insurer,
      policyNumber: p.policyNumber,
      policyholderName: p.policyholderName,
      planName: p.planName,
      startDate: p.startDate ?? '',
      endDate: p.endDate ?? '',
      sumInsured: n(p.sumInsured),
      premiumBeforeGst: n(p.premiumBeforeGst),
      gst: n(p.gst),
      totalPremium: n(p.totalPremium) ?? '',
      members: p.members.length ? p.members.map((m) => ({ ...m })) : [{ name: this.claim()?.employee.fullName ?? '', relation: 'SELF', dob: null, age: null, gender: null }],
      verified: true,
    };
  }

  /** 'high' | 'medium' | 'low' for a form field, from what the reader reported. */
  protected confidence(policy: ClaimPolicy, field: string): { level: string; page: number | null } | null {
    const path = FIELD_PATHS[field];
    const f = policy.fields.find((x) => x.path === path);
    return f ? { level: f.confidence, page: f.sourcePage } : null;
  }

  protected getField(form: PolicyUpdate, key: string): string | null {
    return (form as unknown as Record<string, string | null>)[key] ?? null;
  }

  protected setField(form: PolicyUpdate, key: string, value: string): void {
    (form as unknown as Record<string, string | null>)[key] = value === '' ? null : value;
  }

  protected addMember(form: PolicyUpdate): void {
    form.members = [...form.members, { name: '', relation: 'SPOUSE', dob: null, age: null, gender: null }];
  }

  protected removeMember(form: PolicyUpdate, m: Member): void {
    form.members = form.members.filter((x) => x !== m);
  }

  protected savePolicy(index: number, verified: boolean): void {
    const c = this.claim();
    const form = this.forms[index];
    if (!c || !form) return;
    if (!form.startDate || !form.endDate || !form.totalPremium) {
      this.toast.error('Start date, end date and total premium are required.');
      return;
    }
    const body: PolicyUpdate = {
      ...form,
      verified,
      members: form.members
        .filter((m) => m.name?.trim())
        .map((m) => ({ ...m, age: m.age === null || (m.age as unknown) === '' ? null : Number(m.age), dob: m.dob || null })),
    };
    this.busy.set(true);
    this.api.updatePolicy(c.id, c.policies[index].id, body).subscribe({
      next: () => {
        this.busy.set(false);
        if (!verified) {
          this.toast.ok('Saved');
          this.load();
          return;
        }
        // Every policy verified now: calculate straight away and show the result, ready to confirm.
        if (this.othersVerified(index)) {
          this.runCalculation(true);
          return;
        }
        // More policies to check: show the next one.
        const next = c.policies.findIndex((p, j) => j !== index && !p.verifiedAt);
        this.toast.ok(`Policy ${index + 1} verified. Now check policy ${next + 1}.`);
        this.activePolicy.set(next);
        this.load();
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.error(apiError(err));
      },
    });
  }

  // ---------------------------------------------------------------- actions
  protected saveSettings(): void {
    const c = this.claim();
    if (!c) return;
    this.busy.set(true);
    this.api.updateClaim(c.id, { alreadyPaid: this.alreadyPaid || '0', policyYear: Number(this.policyYear) || 1 }).subscribe({
      next: () => { this.busy.set(false); this.toast.ok('Saved. Calculate again to apply.'); this.load(); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected async calculate(): Promise<void> {
    const c = this.claim();
    if (!c) return;
    if (c.amountChange) {
      const ok = await this.confirm.ask({
        title: 'Calculate again?',
        message: `The amount changed by hand (${inr(c.hrAmount)}) will be replaced by the rules' amount.\n`
          + 'The change and its reason stay in the History tab. You can change the amount again afterwards.',
        ok: 'Calculate again',
        icon: 'calculator',
      });
      if (!ok) return;
    }
    this.runCalculation(false);
  }

  /** True when every other policy of the claim is already verified (so verifying this one completes the claim). */
  protected othersVerified(index: number): boolean {
    return (this.claim()?.policies ?? []).every((p, j) => j === index || !!p.verifiedAt);
  }

  /**
   * Runs the rules and opens the Calculation tab with the result, where "Confirm amount" is.
   * afterVerify: called by "Verify & calculate" (the policy was just saved and verified).
   */
  private runCalculation(afterVerify: boolean): void {
    const c = this.claim();
    if (!c) return;
    // Verifying a changed policy (or calculating again) drops an amount HR changed by hand: say so.
    const dropped = c.amountChange ? " The amount changed by hand was replaced by the rules' amount." : '';
    const next = this.hrOnly() ? 'Confirm amount' : 'Send to Audit';
    this.busy.set(true);
    this.api.calculate(c.id).subscribe({
      next: (r) => {
        this.busy.set(false);
        const lead = afterVerify ? 'Verified and calculated' : 'Calculated';
        if (r.eligible) this.toast.ok(`${lead}: ${inr(r.amount)}. Check the steps, then press ${next}.${dropped}`);
        else if (r.outcome === 'INCOMPLETE') this.toast.info(`${afterVerify ? 'Verified, but cannot' : 'Cannot'} calculate yet: ${r.reason}. See what is missing on the Calculation tab.`);
        else this.toast.info(`${lead}: not eligible (${r.reason}). The reasons are on the Calculation tab.${dropped}`);
        this.tab.set('calc');
        this.load();
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.error(afterVerify ? `Policy verified, but the calculation failed: ${apiError(err)} Press Calculate to try again.` : apiError(err));
        this.load();
      },
    });
  }

  /** The next claim waiting for HR, in board order: "Verify fields" first, then "Calculated" (top to bottom). */
  private findNext(currentId: number): void {
    const open: string[] = this.hrOnly() ? ['VERIFY', 'CALCULATED', 'IN_AUDIT'] : ['VERIFY', 'CALCULATED'];
    this.api.claims({ status: open.join(',') }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list) => {
        const rank = (s: string) => (s === 'VERIFY' ? 0 : 1);
        const todo = list.filter((x) => x.id !== currentId).sort((a, b) => rank(a.status) - rank(b.status)); // stable: keeps board order
        // Only if the user is still on the same claim (they may have moved on meanwhile).
        if (this.claim()?.id === currentId) this.nextClaim.set(todo.length ? { id: todo[0].id, left: todo.length } : null);
      },
      error: () => this.nextClaim.set(null),
    });
  }

  protected goNext(id: number): void {
    this.router.navigate(['/claims', id]);
  }

  protected async submit(): Promise<void> {
    const c = this.claim();
    if (!c) return;
    const changed = c.amountChange ? ` (changed by hand; the rules gave ${inr(c.amountChange.rulesAmount)})` : '';
    const amount = (c.hrAmount ? inr(c.hrAmount) : 'the calculated amount') + changed;
    const hrOnly = this.hrOnly();
    const ok = await this.confirm.ask(hrOnly
      ? {
        title: 'Confirm this amount?',
        message: `Claim ${c.claimNo} for ${c.employee.fullName}, ${amount}. It becomes final and goes into the next payout batch.`,
        ok: 'Confirm amount',
        icon: 'check',
      }
      : {
        title: 'Send to Internal Audit?',
        message: `Claim ${c.claimNo} for ${c.employee.fullName}, ${amount}. You can't change it while Audit has it.`,
        ok: 'Send to Audit',
        icon: 'send',
      });
    if (!ok) return;
    this.busy.set(true);
    this.api.submit(c.id).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.ok(hrOnly ? 'Amount confirmed. It will go into the next payout batch.' : 'Sent to Internal Audit');
        this.todo.refresh();
        this.load();
      },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected async closeNotEligible(): Promise<void> {
    const c = this.claim();
    if (!c) return;
    const ok = await this.confirm.ask({
      title: 'Close as not eligible?',
      message: `Claim ${c.claimNo} will be closed with ₹0. Reason kept on the claim and in the Excel (HR sheet): ${c.calculation?.reason ?? 'no amount payable'}.`,
      ok: 'Close claim',
      danger: true,
    });
    if (!ok) return;
    this.busy.set(true);
    this.api.closeNotEligible(c.id).subscribe({
      next: () => { this.busy.set(false); this.toast.ok('Claim closed as not eligible'); this.todo.refresh(); this.load(); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected openDialog(kind: DialogKind): void {
    this.dialogText = '';
    if (kind === 'approve') this.auditAmount = this.claim()?.hrAmount ? String(Number(this.claim()!.hrAmount)) : '';
    if (kind === 'amount') {
      // Start from the amount now in force; when changing again, keep the earlier reason to edit.
      const c = this.claim();
      this.newAmount = c?.hrAmount ? String(Math.round(Number(c.hrAmount))) : '';
      this.dialogText = c?.amountChange?.reason ?? '';
    }
    this.dialog.set(kind);
  }

  /** Back to the rules' amount (the change stays in the history). */
  protected async resetAmount(): Promise<void> {
    const c = this.claim();
    if (!c?.amountChange) return;
    const ok = await this.confirm.ask({
      title: "Use the rules' amount?",
      message: `The amount goes back from ${inr(c.hrAmount)} to ${inr(c.amountChange.rulesAmount)}, as the rules calculated it.\n`
        + 'The change and its reason stay in the History tab.',
      ok: "Use the rules' amount",
      icon: 'rotate-ccw',
    });
    if (!ok) return;
    this.busy.set(true);
    this.api.resetClaimAmount(c.id).subscribe({
      next: (r) => { this.busy.set(false); this.toast.ok(`Back to the rules' amount: ${inr(r.amount)}`); this.load(); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected confirmDialog(): void {
    const c = this.claim();
    const kind = this.dialog();
    if (!c || !kind) return;
    let call: Observable<unknown>;
    if (kind === 'amount') {
      const amount = String(this.newAmount ?? '').replace(/[,\s₹]/g, '');
      if (!/^\d+$/.test(amount) || Number(amount) <= 0) return this.toast.error('Enter the amount in whole rupees, for example 12000.');
      if (this.dialogText.trim().length < 5) return this.toast.error('Give the reason (at least 5 characters).');
      this.busy.set(true);
      this.api.changeClaimAmount(c.id, amount, this.dialogText.trim()).subscribe({
        next: (r) => {
          this.busy.set(false);
          this.dialog.set(null);
          this.toast.ok(`Amount changed to ${inr(r.amount)}. Confirm it when ready.`);
          this.load();
        },
        error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
      });
      return;
    }
    if (kind === 'reject') {
      if (this.dialogText.trim().length < 5) return this.toast.error('Give the reason (at least 5 characters).');
      call = this.api.reject(c.id, this.dialogText.trim());
    } else if (kind === 'return') {
      if (!this.dialogText.trim()) return this.toast.error('Say what HR needs to fix.');
      call = this.api.audit(c.id, { decision: 'RETURN', remarks: this.dialogText.trim() });
    } else {
      const differs = Number(this.auditAmount) !== Number(c.hrAmount);
      if (differs && !this.dialogText.trim()) return this.toast.error('A remark is required when the audit amount differs from HR.');
      call = this.api.audit(c.id, { decision: 'APPROVE', auditAmount: String(this.auditAmount), remarks: this.dialogText.trim() || undefined });
    }
    this.busy.set(true);
    call.subscribe({
      next: () => {
        this.busy.set(false);
        this.dialog.set(null);
        this.toast.ok(kind === 'reject' ? 'Claim rejected' : kind === 'return' ? 'Returned to HR' : 'Approved for payout');
        this.todo.refresh();
        if (kind === 'approve' || kind === 'return') this.router.navigateByUrl('/audit');
        else this.load();
      },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected historyLabel(action: string): string {
    const labels: Record<string, string> = {
      CLAIM_CALCULATED: 'Calculated',
      CLAIM_SUBMITTED: 'Sent to Audit',
      CLAIM_CONFIRMED: 'Amount confirmed by HR',
      CLAIM_APPROVED: 'Approved by Audit',
      CLAIM_RETURNED: 'Returned to HR',
      CLAIM_REJECTED: 'Rejected',
      CLAIM_UPDATED: 'Claim settings changed',
      POLICY_VERIFIED: 'Policy verified',
      POLICY_EDITED: 'Policy edited',
      CLAIM_POLICY_ADDED: 'Policy added to claim',
      CLAIM_AMOUNT_CHANGED: 'Amount changed by hand',
      CLAIM_AMOUNT_RESET: "Back to the rules' amount",
      CLAIM_CLOSED_NOT_ELIGIBLE: 'Closed: not eligible',
      CLAIM_IMPORT_COMMITTED: 'Filled from the Darwinbox sheet',
    };
    return labels[action] ?? action;
  }

  protected detailText(d: Record<string, unknown> | null): string {
    if (!d) return '';
    const parts: string[] = [];
    // Paise shown when there are any ('5042.50' → ₹5,042.50), whole rupees otherwise.
    const rupee = (v: unknown) => inr(String(v), /\.\d*[1-9]/.test(String(v)) ? 2 : 0);
    // Amount changed by hand: "₹9,000 → ₹12,000"; reset: "₹12,000 → ₹9,000"; recalculated: the dropped amount.
    const before = d['from'] ?? d['previous'];
    if (before !== undefined && before !== null && d['amount'] !== undefined) parts.push(`${rupee(before)} → ${rupee(d['amount'])}`);
    else if (d['amount'] !== undefined) parts.push(rupee(d['amount']));
    if (d['changedAmountDropped'] !== undefined) parts.push(`replaces the amount changed by hand (${rupee(d['changedAmountDropped'])})`);
    if (d['auditAmount'] !== undefined) parts.push(`audit ${rupee(d['auditAmount'])}`);
    if (d['remarks']) parts.push(`“${d['remarks']}”`);
    if (d['reason']) parts.push(`“${d['reason']}”`);
    return parts.join(' · ');
  }
}
