import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, debounceTime, of, switchMap } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { ToastService } from '../../core/services/toast.service';
import { apiError, idKey } from '../../core/utils/format';
import { AuthService } from '../../core/services/auth.service';
import { EmployeeItem, Paged } from '../../core/models/domain.model';
import { DayPipe, InrPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { HighlightComponent } from '../../shared/ui/highlight.component';

@Component({
  selector: 'app-employee-list',
  imports: [IconComponent, RouterLink, DayPipe, InrPipe, StatusBadgeComponent, HighlightComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>Employees</h1>
        <div class="sub">From the HR employee master · {{ page().total }} employees</div>
      </div>
      @if (auth.hasRole('ADMIN', 'HR')) {
        <div class="actions"><a class="btn primary" routerLink="/upload" [queryParams]="{ tab: 'master' }"><app-icon name="upload" /> Import employee master</a></div>
      }
    </div>

    <div class="toolbar">
      <input type="search" placeholder="Search by employee ID or name (Enter opens an exact ID)" aria-label="Search employees"
        (input)="search($any($event.target).value)" (keydown.enter)="openExact($any($event.target).value)" autofocus />
      <div class="seg">
        @for (f of filters; track f.value) {
          <button type="button" [class.on]="insurance() === f.value" (click)="setInsurance(f.value)">{{ f.label }}</button>
        }
      </div>
    </div>

    <div class="panel">
      <div class="tbl-wrap">
        <table class="tbl">
          <thead><tr><th>Emp ID</th><th>Name</th><th>Category</th><th class="c-dept">Department</th><th class="c-unit">Unit</th><th>Joined</th><th>Insurance</th><th class="r c-custom">Custom eligibility</th><th>Status</th></tr></thead>
          <tbody>
            @for (e of page().items; track e.id) {
              <tr class="clickable" (click)="open(e)">
                <td class="nowrap"><span class="eid"><app-hl [text]="e.employeeId" [q]="q()" /></span></td>
                <td class="col-name"><app-hl [text]="e.fullName" [q]="q()" /></td>
                <td>{{ e.category }}</td>
                <td>
                  <div class="dept">{{ e.department || '—' }}</div>
                  @if (e.designation) { <div class="sub">{{ e.designation }}</div> }
                </td>
                <td class="sub">{{ e.unit?.name || '—' }}</td>
                <td class="sub nowrap">{{ e.doj | day }}</td>
                <td class="sub">{{ e.insuranceStatus || '—' }}</td>
                <td class="r">{{ e.customEligibility ? (e.customEligibility.amount | inr) : '' }}</td>
                <td><app-status [status]="e.employmentStatus" /></td>
              </tr>
            } @empty {
              <tr><td colspan="9" class="muted center">{{ loading() ? 'Loading…' : 'No employees found. Import the employee master first.' }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      @if (page().total > page().size) {
        <div class="pager">
          <button type="button" class="btn" [disabled]="pageNo() <= 1" (click)="go(pageNo() - 1)"><app-icon name="chevron-left" /></button>
          <span>Page {{ pageNo() }} of {{ pages() }}</span>
          <button type="button" class="btn" [disabled]="pageNo() >= pages()" (click)="go(pageNo() + 1)"><app-icon name="chevron-right" /></button>
        </div>
      }
    </div>
  `,
  styles: `
    .pager { display: flex; gap: 10px; align-items: center; justify-content: flex-end; padding: 10px 14px; border-top: 1px solid var(--border); }
    .center { text-align: center; padding: 30px !important; }
    .actions a { text-decoration: none; }
    .dept { font-size: 13px; }
    /* Room for department and unit; the mostly empty "Custom eligibility" header may take two lines */
    .c-dept { min-width: 170px; }
    .c-unit { min-width: 90px; }
    .tbl th.c-custom { white-space: normal; width: 1%; min-width: 96px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmployeeListComponent {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(ToastService);

  protected readonly filters = [
    { value: '', label: 'All' },
    { value: 'self', label: 'Self insurance' },
    { value: 'company', label: 'Through company' },
    { value: 'not applicable', label: 'Not applicable' },
  ];
  protected readonly page = signal<Paged<EmployeeItem>>({ page: 1, size: 50, total: 0, items: [] });
  protected readonly pageNo = signal(1);
  protected readonly q = signal('');
  protected readonly insurance = signal('');
  protected readonly loading = signal(true);
  protected pages(): number {
    return Math.max(1, Math.ceil(this.page().total / this.page().size));
  }

  private readonly reload$ = new Subject<number>();

  constructor() {
    this.reload$
      .pipe(
        debounceTime(250),
        switchMap((p) => {
          this.loading.set(true);
          // A failed request is handled here, inside switchMap, so search and filters keep working afterwards.
          return this.api.employees({ q: this.q(), insurance: this.insurance(), page: p, size: 50 }).pipe(
            catchError((err) => {
              this.toast.error(apiError(err, 'Could not load employees'));
              return of(null);
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((r) => {
        if (r) { this.page.set(r); this.pageNo.set(r.page); }
        this.loading.set(false);
      });
    this.reload$.next(1);
  }

  protected search(v: string): void { this.q.set(v); this.reload$.next(1); }
  protected setInsurance(v: string): void { this.insurance.set(v); this.reload$.next(1); }
  protected go(p: number): void { this.reload$.next(p); }
  protected open(e: EmployeeItem): void { this.router.navigate(['/employees', e.id]); }

  /** Enter: an exact employee ID (case, spaces and dashes ignored) opens that employee at once. */
  protected openExact(v: string): void {
    const key = idKey(v);
    if (!key) return;
    this.api.employees({ q: v, size: 5 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => {
        const hit = r.items.find((e) => idKey(e.employeeId) === key);
        if (hit) this.open(hit);
      },
      error: (err) => this.toast.error(apiError(err, 'Could not search employees')),
    });
  }
}
