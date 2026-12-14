import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { IconComponent } from './icon.component';

export interface ConfirmOptions {
  title: string;
  message: string;
  /** Text of the confirm button, e.g. 'Approve 12 claims'. */
  ok?: string;
  cancel?: string;
  /** Red confirm button, for actions that remove or close something (Cancel then gets the focus). */
  danger?: boolean;
  /** Lucide icon name (shared/ui/icons.ts). */
  icon?: string;
}

/** "Are you sure?" glass dialog, opened by ConfirmService (Angular CDK: focus trap, Esc closes, focus returns). */
@Component({
  selector: 'app-confirm-dialog',
  imports: [IconComponent],
  template: `
    <div class="cd" [class.danger]="data.danger">
      <span class="icon-tile" [class.bad]="data.danger">
        <app-icon [name]="data.icon ?? (data.danger ? 'triangle-alert' : 'circle-help')" />
      </span>
      <div class="body">
        <h2 id="confirm-title">{{ data.title }}</h2>
        <p id="confirm-text">{{ data.message }}</p>
      </div>
      <div class="actions">
        <button type="button" class="btn" [attr.cdkFocusInitial]="data.danger ? '' : null" (click)="ref.close(false)">
          {{ data.cancel ?? 'Cancel' }}
        </button>
        <button type="button" class="btn" [class.primary]="!data.danger" [class.danger]="data.danger"
                [attr.cdkFocusInitial]="data.danger ? null : ''" (click)="ref.close(true)">
          {{ data.ok ?? 'Yes, continue' }}
        </button>
      </div>
    </div>
  `,
  styles: `
    .cd {
      display: grid; grid-template-columns: auto 1fr; gap: 14px 16px; padding: 22px 22px 18px;
      background: linear-gradient(180deg, var(--glass-sheen), transparent 140px), var(--glass-strong);
      -webkit-backdrop-filter: blur(22px) saturate(150%); backdrop-filter: blur(22px) saturate(150%);
      border: 1px solid var(--glass-line); border-radius: var(--radius-lg);
      box-shadow: inset 0 1px 0 var(--glass-highlight), var(--shadow-lg);
      animation: pop var(--dur-2) var(--ease) both;
    }
    h2 { font-size: 17px; margin: 2px 0 6px; }
    p { margin: 0; color: var(--ink-2); font-size: 14px; line-height: 1.55; white-space: pre-line; }
    .actions { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialogComponent {
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  protected readonly data = inject<ConfirmOptions>(DIALOG_DATA);
}
