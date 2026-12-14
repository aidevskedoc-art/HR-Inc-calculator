import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { AuditLogItem, ManagedUser } from '../../core/models/domain.model';
import { ROLE_LABELS, Role, Unit } from '../../core/models/user.model';
import { apiError, searchRank } from '../../core/utils/format';
import { DateTimePipe, HumanisePipe } from '../../shared/pipes';
import { IconComponent } from '../../shared/ui/icon.component';

interface UserForm {
  id: number | null;
  employeeId: string;
  username: string;
  fullName: string;
  email: string;
  role: Role;
  unitIds: number[];
  isActive: boolean;
}

@Component({
  selector: 'app-users',
  imports: [IconComponent, FormsModule, DateTimePipe, HumanisePipe],
  templateUrl: './users.component.html',
  styleUrl: './users.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersComponent {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly roles = Object.entries(ROLE_LABELS) as [Role, string][];
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly tab = signal<'users' | 'units' | 'log'>('users');
  protected readonly users = signal<ManagedUser[]>([]);
  protected readonly units = signal<(Unit & { active: boolean })[]>([]);
  protected readonly q = signal('');
  /** Same search rule as everywhere: employee ID with case, spaces and dashes ignored. */
  protected readonly filtered = computed(() => {
    const q = this.q();
    return this.users().filter((u) => searchRank(q, u.employeeId, [u.fullName, u.username]) > 0);
  });

  protected readonly form = signal<UserForm | null>(null);
  protected readonly secret = signal<{ name: string; password: string } | null>(null);
  protected readonly busy = signal(false);
  protected newUnit = { code: '', name: '' };

  // Audit log
  protected readonly log = signal<AuditLogItem[]>([]);
  protected readonly logTotal = signal(0);
  protected readonly actions = signal<string[]>([]);
  protected logFilter = { action: '', from: '', to: '' };
  protected logPage = 1;

  constructor() {
    this.loadUsers();
    this.loadUnits();
  }

  protected loadUsers(): void {
    this.api.users().subscribe({ next: (u) => this.users.set(u), error: (err) => this.toast.error(apiError(err)) });
  }

  protected loadUnits(): void {
    this.api.units(true).subscribe({ next: (u) => this.units.set(u), error: () => undefined });
  }

  protected openTab(t: 'users' | 'units' | 'log'): void {
    this.tab.set(t);
    if (t === 'log' && !this.log().length) {
      this.loadLog();
      this.api.auditActions().subscribe({ next: (a) => this.actions.set(a), error: () => undefined });
    }
  }

  // ---------------------------------------------------------------- users
  protected newUser(): void {
    this.form.set({ id: null, employeeId: '', username: '', fullName: '', email: '', role: 'HR', unitIds: [], isActive: true });
  }

  protected edit(u: ManagedUser): void {
    this.form.set({ id: u.id, employeeId: u.employeeId, username: u.username, fullName: u.fullName, email: u.email ?? '', role: u.role, unitIds: u.units.map((x) => x.id), isActive: u.isActive });
  }

  protected unitNames(u: ManagedUser): string {
    if (u.role === 'ADMIN') return 'All units';
    return u.units.length ? u.units.map((x) => x.name).join(', ') : 'None';
  }

  protected toggleUnit(f: UserForm, id: number): void {
    f.unitIds = f.unitIds.includes(id) ? f.unitIds.filter((x) => x !== id) : [...f.unitIds, id];
  }

  protected save(): void {
    const f = this.form();
    if (!f) return;
    this.busy.set(true);
    if (f.id === null) {
      this.api.createUser({ employeeId: f.employeeId, username: f.username, fullName: f.fullName, email: f.email || undefined, role: f.role, unitIds: f.unitIds }).subscribe({
        next: (r) => {
          this.busy.set(false);
          this.form.set(null);
          this.secret.set({ name: r.user.fullName, password: r.temporaryPassword });
          this.loadUsers();
        },
        error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
      });
    } else {
      this.api.updateUser(f.id, { fullName: f.fullName, email: f.email, role: f.role, unitIds: f.unitIds, isActive: f.isActive }).subscribe({
        next: () => { this.busy.set(false); this.form.set(null); this.toast.ok('Saved. Role or status changes sign the user out.'); this.loadUsers(); },
        error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
      });
    }
  }

  protected async reset(u: ManagedUser): Promise<void> {
    const ok = await this.confirm.ask({
      title: `Reset password for ${u.fullName}?`,
      message: 'Their current password stops working and they are signed out. You will see a temporary password to give them; they must change it at the next sign-in.',
      ok: 'Reset password',
      danger: true,
      icon: 'key-round',
    });
    if (!ok) return;
    this.api.resetPassword(u.id).subscribe({
      next: (r) => { this.secret.set({ name: u.fullName, password: r.temporaryPassword }); this.loadUsers(); },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  protected unlock(u: ManagedUser): void {
    this.api.unlockUser(u.id).subscribe({ next: () => { this.toast.ok('Unlocked'); this.loadUsers(); }, error: (err) => this.toast.error(apiError(err)) });
  }

  protected copySecret(): void {
    const s = this.secret();
    if (s) navigator.clipboard?.writeText(s.password).then(() => this.toast.ok('Copied'), () => undefined);
  }

  // ---------------------------------------------------------------- units
  protected addUnit(): void {
    if (!this.newUnit.code.trim() || !this.newUnit.name.trim()) return;
    this.api.createUnit({ code: this.newUnit.code.trim(), name: this.newUnit.name.trim() }).subscribe({
      next: () => { this.newUnit = { code: '', name: '' }; this.toast.ok('Unit added'); this.loadUnits(); },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  protected async toggleActive(u: Unit & { active: boolean }): Promise<void> {
    if (u.active) {
      const ok = await this.confirm.ask({
        title: `Deactivate ${u.name}?`,
        message: 'It disappears from unit lists and can no longer be given to users. Its employees, claims and history are kept. You can activate it again later.',
        ok: 'Deactivate unit',
        danger: true,
      });
      if (!ok) return;
    }
    this.api.updateUnit(u.id, { active: !u.active }).subscribe({ next: () => this.loadUnits(), error: (err) => this.toast.error(apiError(err)) });
  }

  // ---------------------------------------------------------------- audit log
  protected loadLog(page = 1): void {
    this.logPage = page;
    this.api.auditLogs({ ...this.logFilter, page, size: 100 }).subscribe({
      next: (r) => { this.log.set(r.items); this.logTotal.set(r.total); },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  protected detailText(d: Record<string, unknown> | null): string {
    if (!d) return '';
    return Object.entries(d)
      .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ')
      .slice(0, 160);
  }
}
