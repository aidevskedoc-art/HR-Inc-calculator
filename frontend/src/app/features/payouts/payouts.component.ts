import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { SystemService } from '../../core/services/system.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { TodoService } from '../../core/services/todo.service';
import { PayoutBatch } from '../../core/models/domain.model';
import { apiError, inr, monthLabel, searchRank } from '../../core/utils/format';
import { DateTimePipe, InrPipe, MonthPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { HighlightComponent } from '../../shared/ui/highlight.component';

@Component({
  selector: 'app-payouts',
  imports: [IconComponent, FormsModule, RouterLink, InrPipe, MonthPipe, DateTimePipe, StatusBadgeComponent, HighlightComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Payout batches</h1>
        <div class="sub">{{ hrOnly() ? 'Confirmed' : 'Approved' }} claims are paid through payroll in the payout months set on the Rules screen</div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="label">Ready for payout</div><div class="value">{{ ready().n }}</div><div class="hint">{{ hrOnly() ? 'confirmed' : 'approved' }} claims not yet in a batch</div></div>
      <div class="kpi"><div class="label">Amount ready</div><div class="value">{{ ready().total | inr }}</div></div>
      <div class="kpi"><div class="label">Next payout month</div><div class="value">{{ nextMonth() | month }}</div></div>
      <div class="kpi"><div class="label">{{ hrOnly() ? 'Batches not yet paid' : 'Batches waiting for approval' }}</div><div class="value">{{ drafts() }}</div></div>
    </div>

    @if (canCreate()) {
      <form class="panel create" (ngSubmit)="create()">
        <div class="field">
          <label for="pm">Payout month</label>
          <input id="pm" name="pm" type="month" [ngModel]="month()" (ngModelChange)="month.set($event)" required />
        </div>
        @if (isException()) {
          <div class="field grow">
            <label for="ex">CFO approval reference (exception month)</label>
            <input id="ex" name="ex" [(ngModel)]="exceptionRef" placeholder="e.g. CFO mail dated …" />
          </div>
        } @else {
          <p class="muted grow">Collects every {{ hrOnly() ? 'confirmed' : 'approved' }} claim you can see into one batch for {{ month() | month }}.</p>
        }
        <button type="submit" class="btn primary" [disabled]="busy() || !ready().n">Create batch</button>
      </form>
    }

    <div class="split">
      <div class="panel">
        <table class="tbl">
          <thead><tr><th>Month</th><th>Claims</th><th class="r">Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            @for (b of batches(); track b.id) {
              <tr class="clickable" [class.sel]="detail()?.id === b.id" (click)="openBatch(b)">
                <td><b>{{ b.payoutMonth | month }}</b> @if (b.isException) { <span class="tag warn">Exception</span> }</td>
                <td>{{ b.claimCount }}</td>
                <td class="r">{{ b.totalAmount | inr }}</td>
                <td><app-status [status]="b.status" /></td>
                <td class="r"><app-icon name="chevron-right" /></td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="muted center">No batches yet.</td></tr>
            }
          </tbody>
        </table>
      </div>

      <div class="panel">
        @if (detail(); as b) {
          <div class="pad">
            <div class="head">
              <div>
                <h3>{{ b.payoutMonth | month }} payout</h3>
                <div class="muted">Created {{ b.createdAt | dateTime }} by {{ b.createdBy }}
                  @if (b.approvedBy) { · approved by {{ b.approvedBy }} }
                  @if (b.paidAt) { · paid {{ b.paidAt | dateTime }} }
                </div>
                @if (b.exceptionRef) { <div class="muted">Exception approval: {{ b.exceptionRef }}</div> }
              </div>
              <app-status [status]="b.status" />
            </div>
            <div class="btns">
              <button type="button" class="btn" (click)="export(b)"><app-icon name="file-spreadsheet" /> Payroll Excel</button>
              @if (b.status === 'DRAFT' && canApprove() && !hrOnly()) { <button type="button" class="btn primary" (click)="approve(b)" [disabled]="busy()"><app-icon name="check" /> Approve</button> }
              @if ((b.status === 'APPROVED' || (hrOnly() && b.status === 'DRAFT')) && canCreate()) { <button type="button" class="btn primary" (click)="paid(b)" [disabled]="busy()"><app-icon name="wallet" /> Mark as paid</button> }
              @if (b.status === 'DRAFT' && canCreate()) { <button type="button" class="btn" (click)="cancel(b)" [disabled]="busy()">Cancel batch</button> }
            </div>
            @if ((b.items?.length ?? 0) > 5) {
              <input type="search" class="find" placeholder="Find employee ID, name or claim no" aria-label="Find in this batch"
                [value]="bq()" (input)="bq.set($any($event.target).value)" />
            }
            <table class="tbl">
              <thead><tr><th>Emp ID</th><th>Name</th><th>Unit</th><th>Claim</th><th class="r">Amount</th></tr></thead>
              <tbody>
                @for (i of items(); track i.claimId) {
                  <tr>
                    <td class="nowrap"><span class="eid"><app-hl [text]="i.employeeId" [q]="bq()" /></span></td>
                    <td class="col-name"><app-hl [text]="i.fullName" [q]="bq()" /></td>
                    <td class="sub">{{ i.unit }}</td>
                    <td><a [routerLink]="['/claims', i.claimId]"><app-hl [text]="i.claimNo" [q]="bq()" /></a></td>
                    <td class="r">{{ i.amount | inr }}</td>
                  </tr>
                } @empty {
                  @if (bq()) { <tr><td colspan="5" class="muted center">No claim in this batch matches "{{ bq() }}".</td></tr> }
                }
              </tbody>
            </table>
          </div>
        } @else {
          <div class="empty"><div class="icon"><app-icon name="wallet" /></div><h2>Choose a batch</h2><p>Its claims and actions appear here.</p></div>
        }
      </div>
    </div>
  `,
  styles: `
    .create { display: flex; gap: 14px; align-items: flex-end; padding: 14px 16px; margin-bottom: 16px; flex-wrap: wrap; }
    .create .field { margin: 0; min-width: 200px; }
    .create .grow { flex: 1; margin: 0 0 10px; }
    .split { display: grid; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); gap: 16px; align-items: start; }
    @media (max-width: 1100px) { .split { grid-template-columns: 1fr; } }
    .head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
    h3 { margin: 0 0 4px; }
    .btns { display: flex; gap: 8px; margin: 14px 0; flex-wrap: wrap; }
    tr.sel td { background: var(--primary-50); }
    .center { text-align: center; padding: 30px !important; }
    td a { color: var(--primary); }
    .find { width: 100%; margin: 0 0 10px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PayoutsComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly system = inject(SystemService);
  private readonly confirm = inject(ConfirmService);
  private readonly todo = inject(TodoService);

  protected readonly canCreate = computed(() => this.auth.hasRole('ADMIN', 'HR'));
  protected readonly canApprove = computed(() => this.auth.hasRole('ADMIN', 'APPROVER'));
  /** HR-only: no batch approval; HR marks a batch paid once payroll has paid it. */
  protected readonly hrOnly = computed(() => this.system.hrOnly());
  protected readonly ready = signal<{ n: number; total: string }>({ n: 0, total: '0' });
  protected readonly batches = signal<PayoutBatch[]>([]);
  protected readonly detail = signal<PayoutBatch | null>(null);
  // HR-only: a batch approved before the switch is also still to be paid, so it counts here too.
  protected readonly drafts = computed(() => this.batches().filter((b) =>
    b.status === 'DRAFT' || (this.hrOnly() && b.status === 'APPROVED')).length);
  protected readonly busy = signal(false);
  /** Search inside the open batch (same rule as everywhere: employee ID with case and spaces ignored, exact first). */
  protected readonly bq = signal('');
  protected readonly items = computed(() => {
    const q = this.bq();
    return (this.detail()?.items ?? [])
      .map((i) => ({ i, rank: searchRank(q, i.employeeId, [i.fullName, i.claimNo]) }))
      .filter((r) => r.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .map((r) => r.i);
  });

  /** Next payout month ('YYYY-MM') from the active rule set. */
  protected readonly nextMonth = computed(() => this.system.info()?.nextPayout.slice(0, 7) ?? '');
  /** The month HR picks; starts at the next payout month and follows it until HR changes it. */
  protected readonly month = linkedSignal(() => this.nextMonth());
  protected exceptionRef = '';
  protected isException(): boolean {
    return this.system.isExceptionMonth(this.month());
  }

  constructor() {
    this.load();
  }

  protected load(): void {
    this.api.payouts().subscribe({
      next: (r) => {
        this.ready.set(r.ready);
        this.batches.set(r.batches);
        const current = this.detail();
        if (current) this.openBatch(current);
      },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  private wantedBatch: number | null = null;

  /** Opens a batch. Only the last one clicked is shown, even if an earlier, slower answer arrives after it. */
  protected openBatch(b: PayoutBatch): void {
    this.wantedBatch = b.id;
    this.api.payout(b.id).subscribe({
      next: (d) => { if (this.wantedBatch === b.id) this.detail.set(d); },
      error: (err) => { if (this.wantedBatch === b.id) this.toast.error(apiError(err)); },
    });
  }

  protected async create(): Promise<void> {
    const r = this.ready();
    const ok = await this.confirm.ask({
      title: `Create the ${monthLabel(this.month())} payout batch?`,
      message: this.hrOnly()
        ? `${r.n} confirmed claim(s), ${inr(r.total)} in total, go into one batch. Download the payroll Excel, then mark it paid once payroll has paid.`
        : `${r.n} approved claim(s), ${inr(r.total)} in total, go into one batch. The HR Head then approves it.`,
      ok: 'Create batch',
      icon: 'wallet',
    });
    if (!ok) return;
    this.busy.set(true);
    this.api.createPayout({ payoutMonth: this.month(), exceptionRef: this.isException() ? this.exceptionRef : undefined }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.toast.ok(this.hrOnly() ? 'Batch created. Download the payroll Excel.' : 'Batch created. It needs approval by the HR Head.');
        this.detail.set({ id: r.id } as PayoutBatch);
        this.todo.refresh();
        this.load();
      },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  private act(call: ReturnType<ApiService['approvePayout']>, message: string): void {
    this.busy.set(true);
    call.subscribe({
      next: () => { this.busy.set(false); this.toast.ok(message); this.todo.refresh(); this.load(); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  private describe(b: PayoutBatch): string {
    return `${monthLabel(b.payoutMonth)} batch: ${b.claimCount} claim(s), ${inr(b.totalAmount)}.`;
  }

  protected async approve(b: PayoutBatch): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Approve this payout batch?',
      message: `${this.describe(b)} After approval HR can download the payroll file.`,
      ok: 'Approve batch',
      icon: 'circle-check',
    });
    if (ok) this.act(this.api.approvePayout(b.id), 'Batch approved');
  }

  protected async paid(b: PayoutBatch): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Mark as paid?',
      message: `${this.describe(b)} Do this only after payroll has paid it. The claims close and can't be changed.`,
      ok: 'Mark paid',
      icon: 'circle-check',
    });
    if (ok) this.act(this.api.markPayoutPaid(b.id), 'Marked as paid. Claims are now closed.');
  }

  protected async cancel(b: PayoutBatch): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Cancel this batch?',
      message: `${this.describe(b)} The batch is removed and its claims go back to "${this.hrOnly() ? 'Confirmed' : 'Approved'}", ready for a new batch.`,
      ok: 'Cancel batch',
      cancel: 'Keep batch',
      danger: true,
    });
    if (!ok) return;
    this.detail.set(null);
    this.act(this.api.cancelPayout(b.id), 'Batch cancelled. Its claims are ready again.');
  }

  protected export(b: PayoutBatch): void {
    this.api.download(`/payouts/${b.id}/export.xlsx`).subscribe({ error: (err) => this.toast.error(apiError(err)) });
  }
}
