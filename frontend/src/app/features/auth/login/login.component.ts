import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { LANDING_PATH } from '../../../core/guards/auth.guard';
import { LogoComponent } from '../../../shared/ui/logo.component';
import { IconComponent } from '../../../shared/ui/icon.component';

/** Sign-in: one glass card in the middle of the screen, over the 3D background (app-background in app.ts). */
@Component({
  selector: 'app-login',
  imports: [IconComponent, FormsModule, LogoComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected username = '';
  protected password = '';
  protected readonly showPassword = signal(false);
  protected readonly capsLock = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The footer says "Secure connection" only over HTTPS. */
  protected readonly https = location.protocol === 'https:';

  protected checkCaps(e: KeyboardEvent): void {
    this.capsLock.set(typeof e.getModifierState === 'function' && e.getModifierState('CapsLock'));
  }

  protected submit(): void {
    if (this.busy()) return;
    if (!this.username.trim() || !this.password) {
      this.error.set('Enter your username and password.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.auth.login(this.username.trim(), this.password).subscribe((result) => {
      this.busy.set(false);
      this.password = '';
      if (!result.ok) {
        this.error.set(result.error ?? 'Sign-in failed.');
        return;
      }
      this.router.navigateByUrl(result.mustChangePassword ? '/change-password' : LANDING_PATH);
    });
  }
}
