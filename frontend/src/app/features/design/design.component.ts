import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { ThemeService } from '../../core/services/theme.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { StatCardComponent } from '../../shared/ui/stat-card.component';
import { TooltipDirective } from '../../shared/ui/tooltip.directive';
import { LogoComponent } from '../../shared/ui/logo.component';

interface Swatch {
  token: string;
  label: string;
  value: string;
}

const SWATCHES: Omit<Swatch, 'value'>[] = [
  { token: '--color-bg', label: 'Page' },
  { token: '--color-surface', label: 'Surface' },
  { token: '--color-well', label: 'Well (inputs)' },
  { token: '--color-line', label: 'Line' },
  { token: '--color-line-strong', label: 'Line strong' },
  { token: '--color-ink-strong', label: 'Ink strong' },
  { token: '--color-ink', label: 'Ink' },
  { token: '--color-ink-2', label: 'Ink 2' },
  { token: '--color-muted', label: 'Muted' },
  { token: '--color-faint', label: 'Faint' },
  { token: '--color-accent', label: 'Accent' },
  { token: '--color-accent-strong', label: 'Accent strong' },
  { token: '--color-btn', label: 'Button' },
  { token: '--color-cyan', label: 'Cyan' },
  { token: '--color-ok', label: 'OK' },
  { token: '--color-warn', label: 'Warning' },
  { token: '--color-issue', label: 'Issue' },
  { token: '--color-na', label: 'Not applicable' },
];

/**
 * /design (Admin only, not in the menu): every building block of the "Electric" design in one page,
 * so the client can approve the look in dark and light. Sample values only; no real employee data.
 */
@Component({
  selector: 'app-design',
  imports: [IconComponent, PageHeaderComponent, StatCardComponent, TooltipDirective, LogoComponent],
  templateUrl: './design.component.html',
  styleUrl: './design.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DesignComponent {
  protected readonly theme = inject(ThemeService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  protected readonly swatches = signal<Swatch[]>([]);
  protected readonly tab = signal<'summary' | 'files' | 'history'>('summary');
  protected readonly view = signal<'board' | 'list'>('board');
  protected readonly busy = signal(false);
  protected readonly answer = signal<string | null>(null);

  /** Sample rows (made up). */
  protected readonly rows = [
    { id: 'EMP-0101', name: 'Sample Employee A', insurer: 'Insurer One', amount: '24,560.00', status: 'ok', label: 'Confirmed' },
    { id: 'EMP-0102', name: 'Sample Employee B', insurer: 'Insurer Two', amount: '18,200.00', status: 'warn', label: 'To check' },
    { id: 'EMP-0103', name: 'Sample Employee C', insurer: 'Insurer One', amount: '0.00', status: 'bad', label: 'Not eligible' },
    { id: 'EMP-0104', name: 'Sample Employee D', insurer: 'Insurer Three', amount: '31,075.50', status: 'info', label: 'Reading' },
  ];

  protected readonly shortcuts = [
    { keys: ['Ctrl', 'K'], text: 'Search screens, employees and claims' },
    { keys: ['N'], text: 'New upload' },
    { keys: ['/'], text: 'Search this page' },
    { keys: ['Esc'], text: 'Close a panel or pop-up' },
  ];

  constructor() {
    // Show the live value of each colour token; read again when light/dark changes.
    effect(() => {
      this.theme.theme();
      const s = getComputedStyle(document.documentElement);
      this.swatches.set(SWATCHES.map((w) => ({ ...w, value: s.getPropertyValue(w.token).trim() })));
    });
  }

  protected showToast(kind: 'ok' | 'error' | 'info'): void {
    if (kind === 'ok') this.toast.ok('Saved. The claim moved to Confirmed.');
    else if (kind === 'error') this.toast.error('Could not reach the server. Try again.');
    else this.toast.info('Reading 3 files. The list refreshes on its own.');
  }

  protected async ask(danger: boolean): Promise<void> {
    const yes = await this.confirm.ask(
      danger
        ? { title: 'Delete this file?', message: 'The file and what was read from it will be removed. This cannot be undone.', ok: 'Delete', danger: true }
        : { title: 'Confirm this claim?', message: 'The eligible amount goes into the next payout batch.', ok: 'Confirm' },
    );
    this.answer.set(yes ? 'You chose OK.' : 'You chose Cancel.');
  }

  protected fakeBusy(): void {
    this.busy.set(true);
    setTimeout(() => this.busy.set(false), 1600);
  }
}
