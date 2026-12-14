import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { ApiService, ExitResult } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { CompanyPolicy, Employee360 } from '../../core/models/domain.model';
import { apiError, localToday } from '../../core/utils/format';
import { DateTimePipe, DayPipe, HumanisePipe, InrPipe, MonthPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'app-employee-detail',
  imports: [IconComponent, FormsModule, RouterLink, InrPipe, DayPipe, DateTimePipe, MonthPipe, HumanisePipe, StatusBadgeComponent],
  templateUrl: './employee-detail.component.html',
  styleUrl: './employee-detail.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmployeeDetailComponent {
  readonly id = input.required<string>();

  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly data = signal<Employee360 | null>(null);
  protected readonly busy = signal(false);
  protected readonly canEdit = computed(() => this.auth.hasRole('ADMIN', 'HR'));
  protected readonly activeCustom = computed(() => this.data()?.customEligibility.find((c) => !c.revokedAt) ?? null);

  protected readonly dialog = signal<'custom' | 'revoke' | 'emi' | 'exit' | null>(null);
  protected custom = { amount: '', reason: '', reference: '', effectiveFrom: localToday() };
  protected revokeReason = '';
  protected emi = { policyId: 0, count: 4, firstMonth: '', employeeShare: '' };
  protected exit = { exitDate: localToday(), status: 'RESIGNED' as 'RESIGNED' | 'ABSCONDED' | 'INACTIVE', involuntary: false };
  protected readonly exitResult = signal<ExitResult | null>(null);

  constructor() {
    effect(() => {
      const id = Number(this.id());
      if (id) this.load(id);
    });
  }

  protected load(id = Number(this.id())): void {
    this.api.employee(id).subscribe({
      next: (d) => this.data.set(d),
      error: (err) => this.toast.error(apiError(err, 'Could not open this employee.')),
    });
  }

  protected openEmi(p: CompanyPolicy): void {
    // The share as stored (exact). Left empty otherwise: the server works it out exactly from premium − hospital's part.
    const share = p.employeeContribution ?? '';
    const now = new Date();
    this.emi = { policyId: p.id, count: p.emiCount || 4, firstMonth: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`, employeeShare: share };
    this.dialog.set('emi');
  }

  protected save(): void {
    const kind = this.dialog();
    const d = this.data();
    if (!kind || !d) return;
    const id = d.employee.id;
    let call: Observable<unknown>;
    if (kind === 'custom') {
      const amount = String(this.custom.amount ?? '').replace(/[,\s₹]/g, '');
      if (!/^\d+(\.\d{1,2})?$/.test(amount) || /^0+(\.0+)?$/.test(amount) || this.custom.reason.trim().length < 5) {
        return this.toast.error('Enter the amount in rupees (e.g. 9580) and a reason (at least 5 characters).');
      }
      call = this.api.setCustomEligibility(id, { amount, reason: this.custom.reason.trim(), reference: this.custom.reference.trim() || undefined, effectiveFrom: this.custom.effectiveFrom });
    } else if (kind === 'revoke') {
      const ce = this.activeCustom();
      if (!ce || this.revokeReason.trim().length < 3) return this.toast.error('Give a reason.');
      call = this.api.revokeCustomEligibility(id, ce.id, this.revokeReason.trim());
    } else if (kind === 'emi') {
      call = this.api.scheduleEmi(this.emi.policyId, { count: Number(this.emi.count), firstMonth: this.emi.firstMonth, employeeShare: this.emi.employeeShare || undefined });
    } else {
      this.busy.set(true);
      this.api.recordExit(id, this.exit).subscribe({
        next: (r) => { this.busy.set(false); this.exitResult.set(r); this.load(); },
        error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
      });
      return;
    }
    this.busy.set(true);
    call.subscribe({
      next: () => { this.busy.set(false); this.dialog.set(null); this.toast.ok('Saved'); this.load(); },
      error: (err: unknown) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  /** How many of the policy's salary instalments are in a status (counts only; no money sums on screen). */
  protected countEmis(p: CompanyPolicy, status: 'DUE' | 'DEDUCTED' | 'WAIVED'): number {
    return p.emis.filter((e) => e.status === status).length;
  }

  /** "0" / "0.00": the hospital pays the whole premium, so nothing is cut from salary. */
  protected isZero(v: string | null): boolean {
    return v !== null && /^0+(\.0+)?$/.test(v);
  }

  protected async emiStatus(p: CompanyPolicy, no: number, status: 'DUE' | 'DEDUCTED' | 'WAIVED'): Promise<void> {
    if (status === 'WAIVED') {
      const ok = await this.confirm.ask({
        title: `Waive instalment ${no}?`,
        message: 'This instalment will not be cut from the employee\'s salary. This is recorded in the activity log.',
        ok: 'Waive instalment',
        danger: true,
      });
      if (!ok) return this.load(); // puts the dropdown back
    }
    // On failure the list is reloaded too, so the dropdown shows the status that is really stored.
    this.api.setEmiStatus(p.id, no, status).subscribe({ next: () => this.load(), error: (err) => { this.toast.error(apiError(err)); this.load(); } });
  }

  // ---------------------------------------------------------------- downloads ("AD7234_Nov26.pdf")
  protected readonly downloading = signal(false);

  protected downloadOne(id: number): void {
    this.api.downloadDocument(id).subscribe({ error: (err) => this.toast.error(apiError(err, 'Could not download the document.')) });
  }

  protected downloadAll(): void {
    const ids = (this.data()?.documents ?? []).map((d) => d.id);
    if (!ids.length) return;
    this.downloading.set(true);
    this.api.downloadDocuments(ids).subscribe({
      next: () => this.downloading.set(false),
      error: (err) => { this.downloading.set(false); this.toast.error(apiError(err, 'Could not download the documents.')); },
    });
  }

  protected closeDialog(): void {
    this.dialog.set(null);
    this.exitResult.set(null);
  }
}
