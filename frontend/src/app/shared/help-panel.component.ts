import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, input, signal } from '@angular/core';
import { IconComponent } from './ui/icon.component';

/**
 * A "How this works" box shown on a screen, with the explanation as projected content.
 * The user can hide it; that choice is remembered per box (localStorage "mcr-help-<key>"),
 * and a small link brings it back.
 *
 * Content helpers (no encapsulation, so they style the projected content):
 *   .help-steps  numbered list of steps       .help-grid  two-column "term: meaning" list (dl > div > dt + dd)
 *   .help-note   one highlighted line          .k          a label exactly as it appears on screen
 */
@Component({
  selector: 'app-help',
  imports: [IconComponent],
  template: `
    <section class="help" [hidden]="!open()" [attr.aria-label]="title()">
      <div class="help-head">
        <app-icon name="info" />
        <b>{{ title() }}</b>
        <button type="button" class="help-hide" (click)="setOpen(false)" title="Hide this explanation (you can open it again)">
          <app-icon name="eye-off" /> Hide
        </button>
      </div>
      <div class="help-body"><ng-content /></div>
    </section>
    @if (!open()) {
      <button type="button" class="help-show" (click)="setOpen(true)"><app-icon name="circle-help" /> {{ title() }}</button>
    }
  `,
  styles: `
    app-help { display: block; margin-bottom: 14px; }
    app-help .help {
      border: 1px solid var(--border);
      border-left: 4px solid var(--primary);
      border-radius: 10px;
      background: var(--primary-50);
      padding: 12px 16px 14px;
      color: var(--ink-2);
      font-size: 13px;
      line-height: 1.6;
    }
    app-help .help[hidden] { display: none; }
    app-help .help-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; color: var(--ink); }
    app-help .help-head > app-icon { color: var(--primary); }
    app-help .help-hide {
      margin-left: auto; border: 0; background: transparent; color: var(--muted);
      font-size: 12px; padding: 2px 6px; border-radius: 6px;
    }
    app-help .help-hide:hover { color: var(--ink); background: var(--surface); }
    app-help .help-show {
      border: 0; background: transparent; color: var(--primary); font-size: 12.5px; font-weight: 600; padding: 2px 0;
    }
    app-help .help-show:hover { text-decoration: underline; }
    app-help .help-body p { margin: 0 0 6px; }
    app-help .help-steps { margin: 4px 0 6px; padding-left: 20px; }
    app-help .help-steps li + li { margin-top: 3px; }
    app-help .help-grid { display: grid; grid-template-columns: minmax(130px, max-content) 1fr; gap: 4px 14px; margin: 6px 0; }
    app-help .help-grid > div { display: contents; }
    app-help .help-grid dt { font-weight: 600; color: var(--ink); }
    app-help .help-grid dd { margin: 0; }
    app-help .help-note { margin-top: 6px; padding: 6px 10px; border-radius: 8px; background: var(--surface); }
    app-help .k {
      display: inline-block; padding: 0 6px; border-radius: 6px; background: var(--surface);
      border: 1px solid var(--border); font-size: 12px; font-weight: 600; color: var(--ink); white-space: nowrap;
    }
    @media (max-width: 640px) {
      app-help .help-grid { grid-template-columns: 1fr; }
      app-help .help-grid dd { margin-bottom: 6px; }
    }
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HelpPanelComponent {
  /** Remembers hide/show for this box. */
  readonly key = input.required<string>();
  readonly title = input('How this works');

  private readonly choice = signal<boolean | null>(null);
  protected readonly open = computed(() => this.choice() ?? readOpen(this.key()));

  protected setOpen(open: boolean): void {
    this.choice.set(open);
    try {
      if (open) localStorage.removeItem(`mcr-help-${this.key()}`);
      else localStorage.setItem(`mcr-help-${this.key()}`, 'hidden');
    } catch { /* private mode: just not remembered */ }
  }
}

function readOpen(key: string): boolean {
  try {
    return localStorage.getItem(`mcr-help-${key}`) !== 'hidden';
  } catch {
    return true;
  }
}
