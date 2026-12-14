import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { TodoService } from '../../core/services/todo.service';
import { ClaimListItem } from '../../core/models/domain.model';
import { apiError, inr, searchRank, sumAmounts } from '../../core/utils/format';
import { InrPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';

interface UnitProgress {
  name: string;
  total: number;
  audited: number;
}

@Component({
  selector: 'app-audit-review',
  imports: [IconComponent, InrPipe, StatusBadgeComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Audit review</h1>
        <div class="sub">Pre-audit: compare HR's amount with the audit amount, then approve or return</div>
      </div>
      <div class="actions">
        <button type="button" class="btn" (click)="export()" [disabled]="exporting()"
          title="The client's own Pre-Audit Excel: sheets &quot;Audit&quot; and &quot;HR&quot;, same columns, title rows and subtotals. Has every claim sent to Audit so far. For one month or one unit, use Reports.">
          <app-icon name="file-spreadsheet" /> Pre-Audit Excel (client format)
        </button>
        @if (canAudit()) {
          <button type="button" class="btn primary" (click)="approveSelected()" [disabled]="!selected().size || busy()">
            <app-icon name="check" /> Approve selected ({{ selected().size }})
          </button>
        }
      </div>
    </div>

    <div class="unitbar">
      @for (u of units(); track u.name) {
        <div class="unit">
          <div class="n">{{ u.name }}</div>
          <div class="s">{{ u.total }} claims · {{ u.audited }} audited</div>
          <div class="p"><i [style.width.%]="u.total ? (u.audited / u.total) * 100 : 0"></i></div>
        </div>
      }
    </div>

    <div class="toolbar">
      <div class="seg">
        <button type="button" [class.on]="view() === 'queue'" (click)="view.set('queue')">Waiting for audit ({{ queue().length }})</button>
        <button type="button" [class.on]="view() === 'done'" (click)="view.set('done')">Audited</button>
      </div>
      <span class="grow"></span>
      <input type="search" placeholder="Search" [value]="q()" (input)="q.set($any($event.target).value)" />
    </div>

    <div class="panel">
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              @if (view() === 'queue' && canAudit()) {
                <th><input type="checkbox" aria-label="Select all" [checked]="allSelected()" (change)="toggleAll()" /></th>
              }
              <th>Employee</th><th>Unit</th><th>Insurer</th><th>Plan</th><th class="r">Premium</th>
              <th class="r">As per HR</th><th class="r">As per Audit</th><th class="r">Excess</th><th>Status</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (c of rows(); track c.id) {
              <tr>
                @if (view() === 'queue' && canAudit()) {
                  <td><input type="checkbox" [checked]="selected().has(c.id)" (change)="toggle(c.id)" [attr.aria-label]="'Select ' + c.employee.fullName" /></td>
                }
                <td><div class="strong">{{ c.employee.fullName }}</div><span class="eid">{{ c.employee.employeeId }}</span> <span class="sub">{{ c.claimNo }}</span></td>
                <td class="sub">{{ c.unit || '—' }}</td>
                <td class="sub">{{ c.insurers }}</td>
                <td><span class="tag" [class]="c.hasParents ? 'tag info' : 'tag teal'">{{ c.hasParents ? 'B · parents' : 'A · family' }}</span></td>
                <td class="r">{{ c.premium | inr }}</td>
                <td class="r strong">{{ c.hrAmount | inr }}</td>
                <td class="r">{{ c.auditAmount | inr }}</td>
                <td class="r"><span [class.diff]="excess(c) > 0">{{ excess(c) ? (excess(c) | inr) : '—' }}</span></td>
                <td><app-status [status]="c.status" /></td>
                <td class="r"><button type="button" class="btn sm" (click)="open(c)">Open</button></td>
              </tr>
            } @empty {
              <tr><td colspan="11" class="muted center">{{ loading() ? 'Loading…' : view() === 'queue' ? 'Nothing waiting for audit.' : 'No audited claims yet.' }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .unitbar { display: flex; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
    .unit { flex: 1; min-width: 170px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; box-shadow: var(--shadow); }
    .unit .n { font-weight: 600; }
    .unit .s { color: var(--muted); font-size: 12px; margin-top: 2px; }
    .unit .p { height: 6px; border-radius: 6px; background: var(--bg-soft); margin-top: 9px; overflow: hidden; }
    .unit .p i { display: block; height: 100%; background: var(--primary); }
    .strong { font-weight: 600; }
    .diff { color: var(--danger); font-weight: 700; }
    .btn.sm { height: 28px; padding: 0 10px; font-size: 12px; }
    .center { text-align: center; padding: 30px !important; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuditReviewComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly todo = inject(TodoService);
  private readonly router = inject(Router);

  protected readonly canAudit = computed(() => this.auth.hasRole('ADMIN', 'AUDITOR'));
  protected readonly view = signal<'queue' | 'done'>('queue');
  protected readonly q = signal('');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly exporting = signal(false);
  protected readonly queue = signal<ClaimListItem[]>([]);
  protected readonly done = signal<ClaimListItem[]>([]);
  protected readonly selected = signal(new Set<number>());

  protected readonly rows = computed(() => {
    const list = this.view() === 'queue' ? this.queue() : this.done();
    const q = this.q();
    return list.filter((c) => searchRank(q, c.employee.employeeId, [c.employee.fullName, c.claimNo, c.insurers]) > 0);
  });

  protected readonly units = computed<UnitProgress[]>(() => {
    const map = new Map<string, UnitProgress>();
    for (const c of [...this.queue(), ...this.done()]) {
      const name = c.unit || 'Unassigned';
      const u = map.get(name) ?? { name, total: 0, audited: 0 };
      u.total++;
      if (c.status !== 'IN_AUDIT') u.audited++;
      map.set(name, u);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly allSelected = computed(() => this.queue().length > 0 && this.selected().size === this.queue().length);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    forkJoin({ queue: this.api.claims({ status: 'IN_AUDIT' }), done: this.api.claims({ status: 'APPROVED,PAID,REJECTED' }) }).subscribe({
      next: ({ queue, done }) => {
        this.queue.set(queue);
        this.done.set(done.filter((c) => c.auditAmount !== null || c.status === 'REJECTED'));
        this.selected.set(new Set());
        this.loading.set(false);
      },
      error: (err) => { this.loading.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected excess(c: ClaimListItem): number {
    if (c.auditAmount === null || c.hrAmount === null) return 0;
    return Number(c.hrAmount) - Number(c.auditAmount);
  }

  protected toggle(id: number): void {
    const s = new Set(this.selected());
    if (s.has(id)) s.delete(id); else s.add(id);
    this.selected.set(s);
  }

  protected toggleAll(): void {
    this.selected.set(this.allSelected() ? new Set() : new Set(this.queue().map((c) => c.id)));
  }

  /** Approves the selected claims at HR's amount. Claims needing a different amount are opened one by one. */
  protected async approveSelected(): Promise<void> {
    const ids = [...this.selected()];
    if (!ids.length) return;
    const total = sumAmounts(this.queue().filter((c) => this.selected().has(c.id)).map((c) => c.hrAmount));
    const ok = await this.confirm.ask({
      title: `Approve ${ids.length} claim(s)?`,
      message: `They will be approved at HR's amount (${inr(total)} in total) and become ready for the payout batch. To change an amount, open that claim instead.`,
      ok: `Approve ${ids.length}`,
      icon: 'badge-check',
    });
    if (!ok) return;
    this.busy.set(true);
    forkJoin(ids.map((id) => this.api.audit(id, { decision: 'APPROVE' }))).subscribe({
      next: () => { this.busy.set(false); this.toast.ok(`${ids.length} claim(s) approved at HR's amount`); this.todo.refresh(); this.load(); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); this.todo.refresh(); this.load(); },
    });
  }

  protected open(c: ClaimListItem): void {
    this.router.navigate(['/claims', c.id]);
  }

  protected export(): void {
    this.exporting.set(true);
    this.api.download('/reports/pre-audit.xlsx').subscribe({
      next: () => this.exporting.set(false),
      error: (err) => { this.exporting.set(false); this.toast.error(apiError(err)); },
    });
  }
}
