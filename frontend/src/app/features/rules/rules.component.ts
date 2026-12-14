import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { CalculationResult, RuleSet, Slab } from '../../core/models/domain.model';
import { apiError } from '../../core/utils/format';
import { DayPipe, InrPipe } from '../../shared/pipes';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'app-rules',
  imports: [IconComponent, FormsModule, DayPipe, InrPipe],
  templateUrl: './rules.component.html',
  styleUrl: './rules.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RulesComponent {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  protected readonly ruleSets = signal<RuleSet[]>([]);
  protected readonly selectedId = signal<number | null>(null);
  protected readonly selected = computed(() => this.ruleSets().find((r) => r.id === this.selectedId()) ?? this.ruleSets()[0] ?? null);
  protected readonly isAdmin = computed(() => this.auth.hasRole('ADMIN'));

  // What-if calculator
  protected sim = { totalPremium: '20000', startDate: '', endDate: '', employeeAge: 35, parentAges: '', customEligibility: '', doj: '', alreadyPaid: '', category: 'General' };
  protected readonly simResult = signal<CalculationResult | null>(null);

  // New version editor
  protected readonly editing = signal<RuleSet | null>(null);
  protected readonly busy = signal(false);

  constructor() {
    const y = new Date().getFullYear();
    this.sim.startDate = `${y}-04-01`;
    this.sim.endDate = `${y + 1}-03-31`;
    this.load();
  }

  protected load(): void {
    this.api.rules().subscribe({ next: (r) => this.ruleSets.set(r), error: (err) => this.toast.error(apiError(err)) });
  }

  protected slabs(rs: RuleSet, coverage: Slab['coverage']): Slab[] {
    return rs.slabs.filter((s) => s.coverage === coverage).sort((a, b) => Number(a.minAge) - Number(b.minAge));
  }

  protected ageRange(s: Slab): string {
    const who = s.ageBasis === 'ELDEST_PARENT' ? 'Parent' : 'Employee';
    if (s.maxAge === null) return `${who} age ${s.minAge} & above`;
    return s.minAge === 0 ? `${who} age up to ${s.maxAge}` : `${who} age ${s.minAge}–${s.maxAge}`;
  }

  protected simulate(): void {
    const rs = this.selected();
    if (!rs) return;
    const parentAges = this.sim.parentAges.split(/[,\s]+/).map(Number).filter((n) => n > 0);
    const body: Record<string, unknown> = {
      totalPremium: this.sim.totalPremium,
      startDate: this.sim.startDate,
      endDate: this.sim.endDate,
      employeeAge: Number(this.sim.employeeAge) || undefined,
      parentAges,
      category: this.sim.category || undefined,
      customEligibility: this.sim.customEligibility || undefined,
      doj: this.sim.doj || undefined,
      alreadyPaid: this.sim.alreadyPaid || undefined,
    };
    this.api.simulate(rs.id, body).subscribe({
      next: (r) => this.simResult.set(r),
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  // ---------------------------------------------------------------- new version (ADMIN)
  protected startNewVersion(): void {
    const base = this.selected();
    if (!base) return;
    const copy: RuleSet = JSON.parse(JSON.stringify(base));
    const next = new Date();
    next.setMonth(next.getMonth() + 1, 1);
    copy.code = `${base.code.replace(/_V\d+$/, '')}_V${this.ruleSets().length + 1}`;
    copy.name = base.name.replace(/v[\d.]+/i, `v${this.ruleSets().length + 1}.0`);
    // The 1st of next month on the local calendar (toISOString() gives the UTC date, a day early before 05:30 IST).
    copy.effectiveFrom = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`;
    copy.notes = '';
    this.editing.set(copy);
  }

  protected addSlab(rs: RuleSet, coverage: Slab['coverage']): void {
    const list = this.slabs(rs, coverage);
    const last = list[list.length - 1];
    // Ages typed in a box are text ("40" + 10 would be "4010"), so they are read as numbers here.
    const split = last ? (Number(last.minAge) + 10) : 0;
    if (last) last.maxAge = split - 1;
    rs.slabs = [...rs.slabs, { coverage, ageBasis: coverage === 'WITH_PARENTS' ? 'ELDEST_PARENT' : 'EMPLOYEE', minAge: split, maxAge: null, cap: last?.cap ?? '0' }];
  }

  protected removeSlab(rs: RuleSet, s: Slab): void {
    rs.slabs = rs.slabs.filter((x) => x !== s);
  }

  protected payoutMonthsText(rs: RuleSet): string {
    return rs.settings.payoutMonths.join(', ');
  }

  protected setPayoutMonths(rs: RuleSet, text: string): void {
    rs.settings.payoutMonths = text.split(/[,\s]+/).map(Number).filter((n) => n >= 1 && n <= 12);
  }

  protected saveVersion(): void {
    const rs = this.editing();
    if (!rs) return;
    const body = {
      code: rs.code.trim().toUpperCase(),
      name: rs.name.trim(),
      effectiveFrom: rs.effectiveFrom,
      notes: rs.notes || undefined,
      // Text boxes give text: whole numbers go back as numbers, the percentage stays exact text.
      settings: { ...rs.settings, contributionPercent: String(rs.settings.contributionPercent),
        exitRecoveryWithinMonths: Number(rs.settings.exitRecoveryWithinMonths) },
      slabs: rs.slabs.map((s) => ({ ...s, minAge: Number(s.minAge), maxAge: s.maxAge === null || (s.maxAge as unknown) === '' ? null : Number(s.maxAge), cap: String(s.cap) })),
    };
    this.busy.set(true);
    this.api.createRuleSet(body as Omit<RuleSet, 'id' | 'status' | 'createdAt' | 'effectiveTo'>).subscribe({
      next: (created) => {
        this.busy.set(false);
        this.editing.set(null);
        this.toast.ok(`${created.name} saved. It applies to policies starting from ${created.effectiveFrom}.`);
        this.selectedId.set(created.id);
        this.load();
      },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }
}
