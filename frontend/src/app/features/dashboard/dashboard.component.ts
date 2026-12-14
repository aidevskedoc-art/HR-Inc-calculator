import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { UIChart } from 'primeng/chart';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { SystemService } from '../../core/services/system.service';
import { ThemeService } from '../../core/services/theme.service';
import { TodoService } from '../../core/services/todo.service';
import { ClaimInsights, ClaimListItem, ClaimSummary } from '../../core/models/domain.model';
import { ROLE_LABELS } from '../../core/models/user.model';
import { apiError, eligibleHint, inr, readyToConfirm } from '../../core/utils/format';
import { InrPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { StatCardComponent } from '../../shared/ui/stat-card.component';
import { ProgressRingComponent } from '../../shared/ui/progress-ring.component';
import { CountUpDirective, motionAllowed } from '../../shared/ui/count-up.directive';
import { alpha, baseChartOptions, horizontalFill, readChartTheme, verticalFill } from '../../shared/ui/chart-theme';
import { IconComponent } from '../../shared/ui/icon.component';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Axis labels only (never a shown amount): 450000 → '₹4.5L'. */
function compactInr(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${+(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `₹${+(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `₹${+(n / 1e3).toFixed(0)}K`;
  return `₹${n}`;
}

/** Plotting needs numbers; what the user reads (tooltips, cards) still comes from the exact strings. */
const plot = (s: string | null | undefined) => Number(s ?? 0) || 0;

/**
 * Home: today at a glance. Hero with the next payout, KPI cards with trend lines, the role's next step,
 * charts (amount by month, claims by stage, amount by unit), top insurers, reading quality,
 * rule-based "smart insights" and the latest claim activity. Everything is scoped to the user's units by the API.
 */
@Component({
  selector: 'app-dashboard',
  imports: [IconComponent, RouterLink, UIChart, InrPipe, StatusBadgeComponent, StatCardComponent, ProgressRingComponent, CountUpDirective],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly system = inject(SystemService);
  private readonly theme = inject(ThemeService);
  private readonly todo = inject(TodoService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly summary = signal<ClaimSummary | null>(null);
  protected readonly insights = signal<ClaimInsights | null>(null);
  protected readonly recent = signal<ClaimListItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly hrOnly = computed(() => this.system.hrOnly());
  protected readonly canUpload = computed(() => this.auth.hasRole('ADMIN', 'HR'));
  protected readonly roleLabel = computed(() => {
    const r = this.auth.role();
    return r ? ROLE_LABELS[r] : '';
  });
  protected readonly firstName = computed(() => (this.auth.user()?.fullName ?? '').split(' ')[0]);
  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  });
  protected readonly today = (() => {
    const d = new Date();
    return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  })();
  protected readonly nextPayout = computed(() => this.system.info()?.nextPayoutLabel ?? '…');
  protected readonly payoutDays = computed(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(this.system.info()?.nextPayout ?? '');
    if (!m) return null;
    const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    const n = new Date();
    const days = Math.round((t - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86_400_000);
    return days > 0 ? days : null;
  });

  /** The role's to-do list (same as the bell): the first line is "your next step". */
  protected readonly nextSteps = computed(() => this.todo.lines().filter((l) => l.tone !== 'ok'));

  // ───── KPI cards ─────
  protected readonly by = computed(() => this.summary()?.byStatus ?? {});
  protected readonly readyCount = computed(() => readyToConfirm(this.summary(), this.hrOnly()));
  /** Ties the tile to the HR sheet (full-year "Company share" − new joiners' months). */
  protected readonly eligibleHint = computed(() => eligibleHint(this.summary()));
  protected readonly sparkClaims = computed(() => (this.insights()?.byMonth ?? []).slice(-6).map((m) => m.claims));
  protected readonly sparkAmount = computed(() => (this.insights()?.byMonth ?? []).slice(-6).map((m) => plot(m.eligible)));

  // ───── Charts (rebuilt when the data, light/dark or the colour set changes) ─────
  private readonly chartTheme = computed(() => {
    this.theme.appearance();
    this.theme.theme();
    return { t: readChartTheme(), motion: motionAllowed() };
  });

  protected readonly monthly = computed(() => {
    const ins = this.insights();
    if (!ins) return null;
    const { t, motion } = this.chartTheme();
    const months = ins.byMonth;
    const base = baseChartOptions(t, motion);
    return {
      data: {
        labels: months.map((m) => `${MONTHS[Number(m.month.slice(5, 7)) - 1]} ${m.month.slice(2, 4)}`),
        datasets: [
          {
            type: 'line',
            label: 'Eligible amount',
            data: months.map((m) => plot(m.eligible)),
            yAxisID: 'y',
            borderColor: horizontalFill(t.brand, t.brand2),
            backgroundColor: verticalFill(alpha(t.brand, 0.38), alpha(t.brand, 0)),
            fill: true,
            tension: 0.42,
            borderWidth: 2.5,
            pointRadius: 0,
            pointHoverRadius: 5,
            pointBackgroundColor: t.brand2,
            pointBorderColor: t.surface,
            order: 1,
          },
          {
            type: 'bar',
            label: 'Claims',
            data: months.map((m) => m.claims),
            yAxisID: 'y1',
            backgroundColor: alpha(t.b400, t.dark ? 0.22 : 0.28),
            hoverBackgroundColor: alpha(t.b400, 0.45),
            borderRadius: 6,
            barPercentage: 0.55,
            order: 2,
          },
        ],
      },
      options: {
        ...base,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          ...base.plugins,
          legend: { ...base.plugins.legend, display: true, position: 'top', align: 'end' },
          tooltip: {
            ...base.plugins.tooltip,
            callbacks: {
              // Exact amount from the API string, not the plotted number
              label: (c: { datasetIndex: number; dataIndex: number }) =>
                c.datasetIndex === 0 ? ` Eligible ${inr(months[c.dataIndex].eligible)}` : ` Claims ${months[c.dataIndex].claims}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: t.muted, font: { family: t.font, size: 11 } } },
          y: {
            position: 'left',
            beginAtZero: true,
            grid: { color: alpha(t.muted, 0.12) },
            border: { display: false },
            ticks: { color: t.muted, font: { family: t.font, size: 11 }, maxTicksLimit: 5, callback: (v: number | string) => compactInr(Number(v)) },
          },
          y1: {
            position: 'right',
            beginAtZero: true,
            grid: { display: false },
            border: { display: false },
            ticks: { color: t.muted, font: { family: t.font, size: 11 }, precision: 0, maxTicksLimit: 5 },
          },
        },
      },
    };
  });

  /** Claims by stage (doughnut). */
  protected readonly stages = computed(() => {
    const by = this.by();
    const hrOnly = this.hrOnly();
    const rows = [
      { label: 'Waiting for documents', n: by.UPLOADED ?? 0, key: 'info' as const },
      { label: 'Verify fields', n: by.VERIFY ?? 0, key: 'warn' as const },
      { label: hrOnly ? 'Ready to confirm' : 'Calculated', n: (by.CALCULATED ?? 0) + (hrOnly ? by.IN_AUDIT ?? 0 : 0), key: 'brand' as const },
      ...(hrOnly ? [] : [{ label: 'In audit', n: by.IN_AUDIT ?? 0, key: 'audit' as const }]),
      { label: hrOnly ? 'Confirmed' : 'Approved', n: by.APPROVED ?? 0, key: 'ok' as const },
      { label: 'Paid', n: by.PAID ?? 0, key: 'brand2' as const },
    ];
    return { rows, total: rows.reduce((s, r) => s + r.n, 0) };
  });

  protected readonly stageChart = computed(() => {
    const s = this.stages();
    if (!this.summary()) return null;
    const { t, motion } = this.chartTheme();
    const colour = { info: t.info, warn: t.warn, brand: t.brand, audit: t.audit, ok: t.ok, brand2: t.brand2 };
    const base = baseChartOptions(t, motion);
    const empty = s.total === 0;
    return {
      colours: s.rows.map((r) => colour[r.key]),
      data: {
        labels: empty ? ['No claims yet'] : s.rows.map((r) => r.label),
        datasets: [{
          data: empty ? [1] : s.rows.map((r) => r.n),
          backgroundColor: empty ? [alpha(t.muted, 0.15)] : s.rows.map((r) => colour[r.key]),
          borderColor: t.surface,
          borderWidth: 3,
          hoverOffset: 6,
          borderRadius: 6,
          spacing: 2,
        }],
      },
      options: { ...base, cutout: '74%', plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, enabled: !empty } } },
    };
  });

  /** Eligible amount by unit (horizontal bars). */
  protected readonly unitChart = computed(() => {
    const ins = this.insights();
    if (!ins || ins.byUnit.length === 0) return null;
    const { t, motion } = this.chartTheme();
    const units = ins.byUnit;
    const base = baseChartOptions(t, motion);
    return {
      height: Math.max(150, units.length * 44 + 30),
      data: {
        labels: units.map((u) => u.unit),
        datasets: [{
          label: 'Eligible amount',
          data: units.map((u) => plot(u.eligible)),
          backgroundColor: horizontalFill(alpha(t.brand, 0.85), t.brand2),
          borderRadius: 8,
          borderSkipped: false,
          barThickness: 18,
        }],
      },
      options: {
        ...base,
        indexAxis: 'y',
        plugins: {
          ...base.plugins,
          tooltip: {
            ...base.plugins.tooltip,
            callbacks: { label: (c: { dataIndex: number }) => ` ${inr(units[c.dataIndex].eligible)} · ${units[c.dataIndex].claims} claims` },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: alpha(t.muted, 0.12) },
            border: { display: false },
            ticks: { color: t.muted, font: { family: t.font, size: 11 }, maxTicksLimit: 5, callback: (v: number | string) => compactInr(Number(v)) },
          },
          y: { grid: { display: false }, border: { display: false }, ticks: { color: t.ink, font: { family: t.font, size: 12, weight: 600 } } },
        },
      },
    };
  });

  /** Top insurers with a bar for their share of policies. */
  protected readonly insurers = computed(() => {
    const list = this.insights()?.topInsurers ?? [];
    const max = Math.max(1, ...list.map((i) => i.policies));
    return list.map((i) => ({ ...i, pct: Math.round((i.policies / max) * 100) }));
  });

  protected readonly reading = computed(() => this.insights()?.reading ?? null);
  protected readonly ocrShare = computed(() => {
    const r = this.reading();
    return r && r.documents ? Math.round((r.ocr / r.documents) * 100) : 0;
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    forkJoin({ summary: this.api.claimSummary(), insights: this.api.claimInsights(), claims: this.api.claims({ size: 8 }) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ summary, insights, claims }) => {
          this.summary.set(summary);
          this.insights.set(insights);
          this.recent.set(claims.slice(0, 8));
          this.loading.set(false);
          this.error.set(null);
        },
        error: (err) => {
          this.loading.set(false);
          this.error.set(apiError(err));
        },
      });
    this.todo.refresh();
  }

  protected initials(name: string): string {
    const p = name.trim().split(/\s+/).filter(Boolean);
    return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?';
  }

  /** '2026-12-09T10:20:00Z' → '3h ago' / '2d ago' / '09-Dec'. */
  protected ago(iso: string): string {
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return '';
    const mins = Math.max(0, Math.round((Date.now() - t) / 60_000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const h = Math.round(mins / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.round(h / 24);
    if (d < 7) return `${d}d ago`;
    const dt = new Date(t);
    return `${String(dt.getDate()).padStart(2, '0')}-${MONTHS[dt.getMonth()]}`;
  }
}
