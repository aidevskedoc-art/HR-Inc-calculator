import { Injectable, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom, map } from 'rxjs';
import { ConfirmDialogComponent, ConfirmOptions } from '../../shared/ui/confirm-dialog.component';

export type { ConfirmOptions } from '../../shared/ui/confirm-dialog.component';

/**
 * One way to ask "are you sure?" everywhere (our glass dialog on Angular CDK).
 *   if (await this.confirm.ask({ title: 'Approve batch', message: '…', ok: 'Approve' })) { … }
 * Esc, the backdrop and Cancel all answer "no".
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly dialog = inject(Dialog);

  ask(o: ConfirmOptions): Promise<boolean> {
    const ref = this.dialog.open<boolean, ConfirmOptions>(ConfirmDialogComponent, {
      data: o,
      width: '460px',
      maxWidth: '92vw',
      ariaLabelledBy: 'confirm-title',
      ariaDescribedBy: 'confirm-text',
      role: o.danger ? 'alertdialog' : 'dialog',
      backdropClass: 'app-dialog-backdrop',
      panelClass: 'app-dialog-panel',
      restoreFocus: true,
    });
    return firstValueFrom(ref.closed.pipe(map((v) => v === true)));
  }
}
