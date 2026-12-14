import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { ApiService } from '../../../core/services/api.service';
import { SystemService } from '../../../core/services/system.service';
import { ClaimListItem, ClaimStatus, ClaimSummary } from '../../../core/models/domain.model';
import { InrPipe } from '../../../shared/pipes';
import { apiError, eligibleHint, readyToConfirm, searchRank } from '../../../core/utils/format';
import { IconComponent } from '../../../shared/ui/icon.component';
import { HighlightComponent } from '../../../shared/ui/highlight.component';

/** The most claims in progress loaded onto the board (the server's page limit). */
const OPEN_LIMIT = 500;

interface Column {
  status: ClaimStatus;
  title: string;
  color: string;
  hint: string;
}

/** Home screen: every claim as a card moving through the workflow. */
@Component({
  selector: 'app-pipeline',
  imports: [IconComponent, RouterLink, InrPipe, HighlightComponent],
  templateUrl: './pipeline.component.html',
  styleUrl: './pipeline.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PipelineComponent {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly system = inject(SystemService);

  protected readonly canUpload = computed(() => this.auth.hasRole('ADMIN', 'HR'));
  protected readonly firstName = computed(() => (this.auth.user()?.fullName ?? '').split(' ')[0]);

  /** HR-only (no Internal Audit step): HR confirms the amount; there is no "In audit" column. */
  protected readonly hrOnly = computed(() => this.system.hrOnly());
  protected readonly columns = computed<Column[]>(() => {
    const hrOnly = this.hrOnly();
    return [
      { status: 'UPLOADED', title: 'Waiting for documents', color: 'var(--info)', hint: 'Imported from Darwinbox' },
      { status: 'VERIFY', title: 'Verify fields', color: 'var(--warn)', hint: 'HR checks what was read' },
      { status: 'CALCULATED', title: 'Calculated', color: 'var(--primary)', hint: hrOnly ? 'Ready for HR to confirm' : 'Ready to send to Audit' },
      ...(hrOnly ? [] : [{ status: 'IN_AUDIT' as ClaimStatus, title: 'In audit', color: 'var(--audit)', hint: 'With Internal Audit' }]),
      { status: 'APPROVED', title: hrOnly ? 'Confirmed' : 'Approved', color: 'var(--accent)', hint: 'Waiting for the payout' },
    ];
  });

  protected readonly claims = signal<ClaimListItem[]>([]);
  protected readonly summary = signal<ClaimSummary | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly source = signal<'' | 'SELF' | 'COMPANY'>('');
  protected readonly coverage = signal<'' | 'parents' | 'no-parents'>('');
  protected readonly attention = signal(false);
  protected readonly q = signal('');

  /** Same search rule as the server: employee ID with case, spaces and dashes ignored; an exact ID first. */
  protected readonly filtered = computed(() => {
    const q = this.q();
    const rows: { c: ClaimListItem; rank: number }[] = [];
    for (const c of this.claims()) {
      if (this.source() && c.source !== this.source()) continue;
      if (this.coverage() === 'parents' && !c.hasParents) continue;
      if (this.coverage() === 'no-parents' && c.hasParents) continue;
      if (this.attention() && !this.needsAttention(c)) continue;
      const rank = searchRank(q, c.employee.employeeId, [c.employee.fullName, c.claimNo, c.insurers]);
      if (rank) rows.push({ c, rank });
    }
    // stable sort: exact ID matches first, the rest keep the server's order (latest change first)
    return rows.sort((a, b) => b.rank - a.rank).map((r) => r.c);
  });

  protected readonly readyCount = computed(() => readyToConfirm(this.summary(), this.hrOnly()));
  protected readonly eligibleHint = computed(() => eligibleHint(this.summary()));

  protected readonly byColumn = computed(() => {
    const map = new Map<ClaimStatus, ClaimListItem[]>();
    for (const col of this.columns()) map.set(col.status, []);
    // HR-only: a claim sent to Audit before the switch waits for HR's confirmation with the calculated ones.
    const columnOf = (s: ClaimStatus): ClaimStatus => (s === 'IN_AUDIT' && this.hrOnly() ? 'CALCULATED' : s);
    for (const c of this.filtered()) map.get(columnOf(c.status))?.push(c);
    return map;
  });

  protected readonly recentlyClosed = computed(() =>
    this.filtered().filter((c) => c.status === 'PAID' || c.status === 'REJECTED').slice(0, 8));

  constructor() {
    this.load();
  }

  /** True when there are more claims in progress than the board can show at once. */
  protected readonly capped = signal(false);

  protected load(): void {
    this.loading.set(true);
    // Every claim still in progress (up to 500), plus the latest closed ones for "Recently closed". One list of the
    // newest 200 claims would quietly drop older open claims from the board.
    forkJoin({
      open: this.api.claims({ status: 'UPLOADED,VERIFY,CALCULATED,IN_AUDIT,APPROVED', size: OPEN_LIMIT }),
      closed: this.api.claims({ status: 'PAID,REJECTED', size: 20 }),
      summary: this.api.claimSummary(),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ open, closed, summary }) => {
          this.claims.set([...open, ...closed]);
          this.capped.set(open.length >= OPEN_LIMIT);
          this.summary.set(summary);
          this.loading.set(false);
          this.error.set(null);
        },
        error: (err) => {
          this.loading.set(false);
          this.error.set(apiError(err));
        },
      });
  }

  protected needsAttention(c: ClaimListItem): boolean {
    return c.needsManual || (c.minConfidence !== null && c.minConfidence < 80) || c.eligible === false || c.unverifiedPolicies > 0 && c.status !== 'UPLOADED';
  }

  protected confidenceLevel(c: ClaimListItem): number {
    if (c.minConfidence === null) return 0;
    return c.minConfidence >= 90 ? 3 : c.minConfidence >= 70 ? 2 : 1;
  }

  protected open(c: ClaimListItem): void {
    this.router.navigate(['/claims', c.id]);
  }

  /**
   * Enter in the search box: open the claim when the search points at one — the only match, or the employee's
   * only claim still in progress (an exact employee ID). Otherwise the filtered board stays.
   */
  protected openExact(): void {
    const list = this.filtered();
    if (list.length === 1) { this.open(list[0]); return; }
    const exact = list.filter((c) => searchRank(this.q(), c.employee.employeeId, []) === 2);
    const live = exact.filter((c) => c.status !== 'PAID' && c.status !== 'REJECTED');
    if (live.length === 1) this.open(live[0]);
    else if (exact.length === 1) this.open(exact[0]);
  }
}
