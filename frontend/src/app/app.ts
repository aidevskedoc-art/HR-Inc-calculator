import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastService } from './core/services/toast.service';
import { IconComponent } from './shared/ui/icon.component';
import { BackgroundComponent } from './layout/background/background.component';

/**
 * Root: the animated background, the routed page, and the corner messages (toasts, glass, top-right).
 * They live here so they also work on the sign-in page. "Are you sure?" dialogs open from ConfirmService.
 */
@Component({
  selector: 'app-root',
  imports: [IconComponent, RouterOutlet, BackgroundComponent],
  template: `
    <app-background />
    <router-outlet />

    <div class="toasts" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div [class]="'toast ' + t.kind" role="status" (click)="toast.dismiss(t.id)">
          <span class="ti">
            <app-icon [name]="t.kind === 'ok' ? 'circle-check' : t.kind === 'error' ? 'triangle-alert' : 'info'" />
          </span>
          <span class="tx">{{ t.text }}</span>
          <button type="button" class="x" aria-label="Dismiss"><app-icon name="x" /></button>
          <span class="bar" [style.animation-duration.ms]="t.ms" aria-hidden="true"></span>
        </div>
      }
    </div>
  `,
  styles: `
    .toasts { position: fixed; right: 20px; top: 20px; display: grid; gap: 10px; z-index: 1200; width: min(420px, calc(100vw - 32px)); }
    .toast {
      --tone: var(--color-cyan);
      position: relative; overflow: hidden;
      display: flex; align-items: center; gap: 12px;
      padding: 12px 12px 14px 12px; border-radius: var(--radius);
      background: linear-gradient(180deg, var(--glass-sheen), transparent 140px), var(--glass-strong);
      -webkit-backdrop-filter: blur(18px) saturate(150%); backdrop-filter: blur(18px) saturate(150%);
      border: 1px solid color-mix(in srgb, var(--tone) 30%, var(--glass-line));
      box-shadow: inset 0 1px 0 var(--glass-highlight), var(--shadow-lg), 0 0 26px -12px var(--tone);
      font-size: 14px; font-weight: 500; color: var(--ink); cursor: pointer;
      animation: toast-in 0.3s var(--ease) both;
    }
    .toast.ok { --tone: var(--color-ok); }
    .toast.error { --tone: var(--color-issue); }
    .ti {
      flex: none; width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; font-size: 16px;
      color: var(--tone); background: color-mix(in srgb, var(--tone) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--tone) 30%, transparent);
    }
    .tx { flex: 1; }
    .x { border: 0; background: transparent; color: var(--muted); padding: 5px; border-radius: 8px; display: grid; }
    .x:hover { background: var(--surface-3); color: var(--ink); }
    .bar {
      position: absolute; left: 0; bottom: 0; height: 2px; width: 100%; background: var(--tone);
      box-shadow: 0 0 8px var(--tone); transform-origin: left; animation: toast-time linear forwards;
    }
    @keyframes toast-in { from { opacity: 0; transform: translateX(24px); } to { opacity: 1; transform: none; } }
    @keyframes toast-time { from { transform: scaleX(1); } to { transform: scaleX(0); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly toast = inject(ToastService);
}
