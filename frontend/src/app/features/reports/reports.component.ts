import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/services/api.service';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { SystemService } from '../../core/services/system.service';
import { Recovery } from '../../core/models/domain.model';
import { Unit } from '../../core/models/user.model';
import { apiError } from '../../core/utils/format';
import { DayPipe, HumanisePipe, InrPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';

function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

@Component({
  selector: 'app-reports',
  imports: [IconComponent, FormsModule, DayPipe, InrPipe, HumanisePipe, StatusBadgeComponent],
  template: `
    <div class="page-head">
      <div><h1>Reports</h1><div class="sub">Excel files in the layouts HR already uses. Every export is logged.</div></div>
    </div>

    <div class="cards">
      <section class="panel card">
        <div class="ic"><app-icon name="badge-check" /></div>
        @if (hrOnly()) {
          <h2>HR sheet <span class="tag teal">Client format</span></h2>
          <p class="muted">
            The <b>HR</b> sheet of the client's "Reimbursement Pre Audit" file: the Darwinbox rows as the employee typed
            them, plus half premium, premium by policy copy, company share, per month, prorata share,
            and "To Pay" / "Call and Check".
          </p>
        } @else {
          <h2>Pre-Audit sheet <span class="tag teal">Client format</span></h2>
          <p class="muted">
            The same Excel as the client's "Reimbursement Pre Audit" file, with both sheets:
            <b>Audit</b> (23 columns, title rows, subtotals; the green column is Audit's amount) and
            <b>HR</b> (the Darwinbox rows as the employee typed them, plus company share, per month, prorata share,
            and "To Pay" / "Call and Check").
          </p>
        }
        <div class="form-grid">
          <div class="field"><label for="pm">Month</label><input id="pm" name="pm" type="month" [(ngModel)]="auditMonth" />
            <span class="help">{{ hrOnly() ? 'Claims confirmed in this month (or created, if not confirmed yet)' : 'Claims sent to Audit in this month' }}</span></div>
          <div class="field"><label for="u">Unit</label>
            <select id="u" name="u" [(ngModel)]="unitId"><option [ngValue]="null">All my units</option>
              @for (u of units(); track u.id) { <option [ngValue]="u.id">{{ u.name }}</option> }</select>
            <span class="help">One unit gives one file, as the client keeps them</span></div>
        </div>
        <button type="button" class="btn primary" (click)="get('/reports/pre-audit.xlsx', { month: auditMonth, unitId: unitId })" [disabled]="busy() || !auditMonth"><app-icon name="download" /> Download</button>
      </section>

      <section class="panel card">
        <div class="ic"><app-icon name="table" /></div>
        <h2>Insurance tracker</h2>
        <p class="muted">Company and self insurance side by side, with days to renewal.</p>
        <button type="button" class="btn primary" (click)="get('/reports/tracker.xlsx')" [disabled]="busy()"><app-icon name="download" /> Download</button>
      </section>

      <section class="panel card">
        <div class="ic"><app-icon name="calendar" /></div>
        <h2>Salary deductions (EMI)</h2>
        <p class="muted">Employee shares of company policies to deduct in payroll.</p>
        <div class="field"><label for="m">Payroll month (empty = all)</label><input id="m" name="m" type="month" [(ngModel)]="month" /></div>
        <button type="button" class="btn primary" (click)="get('/reports/emi.xlsx', { month: month })" [disabled]="busy()"><app-icon name="download" /> Download</button>
      </section>
    </div>

    @if (auth.hasRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER')) {
      <div class="section-title">Open recoveries (exits within 6 months)</div>
      <div class="panel">
        <table class="tbl">
          <thead><tr><th>Emp ID</th><th>Name</th><th>Exit</th><th>Why</th><th class="r">Amount</th><th>Status</th></tr></thead>
          <tbody>
            @for (r of recoveries(); track r.id) {
              <tr>
                <td class="nowrap"><span class="eid">{{ r.employeeId }}</span></td>
                <td class="col-name">{{ r.fullName }}</td>
                <td class="sub nowrap">{{ r.exitDate | day }}</td>
                <td class="sub">{{ r.calculation?.explanation || (r.reason | humanise) }}</td>
                <td class="r"><b>{{ r.amount | inr }}</b></td>
                <td>
                  @if (auth.hasRole('ADMIN', 'HR')) {
                    <select [ngModel]="r.status" (ngModelChange)="setRecovery(r, $event)" aria-label="Recovery status">
                      <option value="OPEN">Open</option><option value="RECOVERED">Recovered</option><option value="WAIVED">Waived</option>
                    </select>
                  } @else { <app-status [status]="r.status" /> }
                </td>
              </tr>
            } @empty { <tr><td colspan="6" class="muted">No open recoveries.</td></tr> }
          </tbody>
        </table>
      </div>
    }
  `,
  styles: `
    .cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    @media (max-width: 1100px) { .cards { grid-template-columns: 1fr; } }
    .card { padding: 18px; display: flex; flex-direction: column; gap: 6px; }
    .card h2 { margin: 6px 0 0; font-size: 16px; }
    .card .btn { align-self: flex-start; margin-top: auto; }
    .ic { width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center; background: var(--primary-50); color: var(--primary); font-size: 18px; }
    select { height: 30px; border: 1px solid var(--border); border-radius: 7px; background: var(--surface); color: var(--ink); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportsComponent {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  protected readonly auth = inject(AuthService);
  private readonly system = inject(SystemService);
  /** HR-only workflow: the client-format Excel has only the HR sheet (no Audit sheet). */
  protected readonly hrOnly = computed(() => this.system.hrOnly());

  protected readonly units = signal<Unit[]>([]);
  protected readonly recoveries = signal<Recovery[]>([]);
  protected readonly busy = signal(false);
  protected auditMonth = thisMonth();
  protected unitId: number | null = null;
  protected month = '';

  constructor() {
    this.api.units().subscribe({ next: (u) => this.units.set(u), error: () => undefined });
    if (this.auth.hasRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER')) {
      this.api.recoveries('OPEN').subscribe({ next: (r) => this.recoveries.set(r), error: () => undefined });
    }
  }

  protected get(path: string, q: Record<string, string | number | null> = {}): void {
    this.busy.set(true);
    this.api.download(path, q).subscribe({
      next: () => this.busy.set(false),
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected setRecovery(r: Recovery, status: 'OPEN' | 'RECOVERED' | 'WAIVED'): void {
    this.api.setRecoveryStatus(r.id, status).subscribe({
      next: () => this.toast.ok('Updated'),
      error: (err) => this.toast.error(apiError(err)),
    });
  }
}
