import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { LANDING_PATH } from '../../../core/guards/auth.guard';
import { LogoComponent } from '../../../shared/ui/logo.component';
import { IconComponent } from '../../../shared/ui/icon.component';

/** Same rules as backend/src/lib/password-policy.js (the server has the final say). */
const RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: 'At least 10 characters', test: (p) => p.length >= 10 },
  { label: 'A lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'An uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'A number', test: (p) => /[0-9]/.test(p) },
  { label: 'A symbol', test: (p) => /[^A-Za-z0-9]/.test(p) },
];

/** Set or change your password: the same centered glass card as Sign in (outside the shell, see app.routes.ts). */
@Component({
  selector: 'app-change-password',
  imports: [IconComponent, FormsModule, LogoComponent],
  template: `
    <main class="wrap">
      <form class="auth-card" (ngSubmit)="submit()" novalidate aria-labelledby="pw-title">
        <div class="auth-head">
          <app-logo [size]="60" />
          <b class="app-name">Yashoda Reimburse</b>
          <span class="auth-tag"><app-icon name="key-round" /> Account security</span>
        </div>
        <h1 id="pw-title">{{ forced() ? 'Set your password' : 'Change password' }}</h1>
        <p class="lead">
          {{ forced() ? 'Your account needs a new password before you continue.' : 'Signing in elsewhere will end after this change.' }}
        </p>

        @if (error()) { <div class="alert error" role="alert"><app-icon name="circle-alert" /> {{ error() }}</div> }

        <div class="field">
          <label for="cur">Current password</label>
          <div class="ctl">
            <app-icon name="lock" class="lead-ico" />
            <input id="cur" name="cur" type="password" [(ngModel)]="current" autocomplete="current-password" />
          </div>
        </div>
        <div class="field">
          <label for="new">New password</label>
          <div class="ctl">
            <app-icon name="key-round" class="lead-ico" />
            <input id="new" name="new" type="password" [ngModel]="next()" (ngModelChange)="next.set($event)" autocomplete="new-password"
                   aria-describedby="pw-rules" />
          </div>
        </div>
        <div class="meter" aria-hidden="true">
          @for (r of checks(); track r.label) { <i [class.on]="r.ok"></i> }
        </div>
        <ul class="rules" id="pw-rules">
          @for (r of checks(); track r.label) {
            <li [class.ok]="r.ok">
              @if (r.ok) { <app-icon name="circle-check" class="tick" /> } @else { <app-icon name="circle" /> }
              {{ r.label }}<span class="sr-only">{{ r.ok ? ': done' : ': not yet' }}</span>
            </li>
          }
        </ul>
        <div class="field">
          <label for="again">Repeat new password</label>
          <div class="ctl">
            <app-icon name="key-round" class="lead-ico" />
            <input id="again" name="again" type="password" [(ngModel)]="again" autocomplete="new-password" />
          </div>
        </div>

        <button type="submit" class="btn primary lg full" [disabled]="busy() || !allOk()">
          @if (busy()) { <app-icon name="loader" /> Saving… } @else { Save password }
        </button>
        @if (!forced()) {
          <button type="button" class="btn ghost full cancel" (click)="cancel()">Cancel</button>
        }

        <footer class="secure">
          <app-icon name="shield-check" class="ok-ico" />
          <span>Your password is never stored in readable form</span>
        </footer>
      </form>
    </main>
  `,
  styles: `
    .wrap { min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 32px 16px; }
    .meter { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; margin: -4px 0 10px; }
    .meter i { height: 4px; border-radius: 4px; background: var(--color-line-strong); transition: background var(--dur-2) var(--ease), box-shadow var(--dur-2); }
    .meter i.on { background: var(--color-accent); box-shadow: var(--glow-sm); }
    .rules { list-style: none; padding: 0; margin: 0 0 16px; display: grid; gap: 5px; font-size: 12.5px; color: var(--color-muted); }
    .rules li { display: flex; gap: 8px; align-items: center; margin: 0; transition: color var(--dur-1); }
    .rules li.ok { color: var(--color-ok); font-weight: 600; }
    .tick { animation: pop var(--dur-2) var(--ease) both; }
    .cancel { margin-top: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChangePasswordComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected current = '';
  protected again = '';
  protected readonly next = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly forced = computed(() => this.auth.mustChangePassword());
  protected readonly checks = computed(() => RULES.map((r) => ({ label: r.label, ok: r.test(this.next()) })));
  protected readonly allOk = computed(() => this.checks().every((c) => c.ok));

  protected submit(): void {
    if (!this.current) return this.error.set('Enter your current password.');
    if (this.next() !== this.again) return this.error.set('The new passwords do not match.');
    this.busy.set(true);
    this.error.set(null);
    this.auth.changePassword(this.current, this.next()).subscribe({
      next: () => this.router.navigateByUrl(LANDING_PATH),
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(err.error?.error ?? 'Could not change the password.');
      },
    });
  }

  protected cancel(): void {
    this.router.navigateByUrl(LANDING_PATH);
  }
}
