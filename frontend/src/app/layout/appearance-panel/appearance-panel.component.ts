import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, output, viewChild } from '@angular/core';
import { Appearance, ThemeMode, ThemeService } from '../../core/services/theme.service';
import { IconComponent } from '../../shared/ui/icon.component';

interface Choice<T> {
  value: T;
  label: string;
  icon: string;
}

/**
 * Right-hand drawer for personal display choices: mode (dark, light or follow Windows), animations
 * (including the 3D background), compact view and the sidebar style. Colours are fixed by the client's
 * design (src/tailwind.css). Changes apply at once and are remembered on this PC (ThemeService).
 */
@Component({
  selector: 'app-appearance-panel',
  imports: [IconComponent],
  template: `
    <div class="scrim" (click)="closed.emit()" aria-hidden="true"></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="ap-title">
      <header>
        <span class="icon-tile sm"><app-icon name="sliders-horizontal" /></span>
        <div>
          <h2 id="ap-title">Appearance</h2>
          <small>Saved on this computer</small>
        </div>
        <button #closeBtn type="button" class="x" (click)="closed.emit()" aria-label="Close"><app-icon name="x" /></button>
      </header>

      <section>
        <h3 id="ap-mode">Mode</h3>
        <div class="modes" role="radiogroup" aria-labelledby="ap-mode">
          @for (m of modes; track m.value) {
            <button type="button" role="radio" class="mode" [class.on]="a().mode === m.value" [attr.aria-checked]="a().mode === m.value"
                    (click)="set({ mode: m.value })">
              <span class="preview" [attr.data-preview]="m.value" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="ml"><app-icon [name]="m.icon" />{{ m.label }}</span>
            </button>
          }
        </div>
        <p class="note">Dark is the main look. Windows follows your computer's light or dark setting.</p>
      </section>

      <section>
        <h3 id="ap-motion">Animations</h3>
        <div class="seg" role="radiogroup" aria-labelledby="ap-motion">
          @for (c of motions; track c.value) {
            <button type="button" role="radio" [class.on]="a().motion === c.value" [attr.aria-checked]="a().motion === c.value"
                    (click)="set({ motion: c.value })"><app-icon [name]="c.icon" />{{ c.label }}</button>
          }
        </div>
        <p class="note">
          Includes the moving 3D background. Turn off on slow computers.
          @if (a().motion === 'on' && !theme.motion()) { <b class="warn-note">Windows asks to reduce motion, so they are off now.</b> }
        </p>
      </section>

      <section>
        <h3 id="ap-density">View</h3>
        <div class="seg" role="radiogroup" aria-labelledby="ap-density">
          @for (c of densities; track c.value) {
            <button type="button" role="radio" [class.on]="a().density === c.value" [attr.aria-checked]="a().density === c.value"
                    (click)="set({ density: c.value })"><app-icon [name]="c.icon" />{{ c.label }}</button>
          }
        </div>
        <p class="note">Compact fits more rows in tables.</p>
      </section>

      <section>
        <h3 id="ap-nav">Sidebar</h3>
        <div class="seg" role="radiogroup" aria-labelledby="ap-nav">
          @for (c of navs; track c.value) {
            <button type="button" role="radio" [class.on]="a().nav === c.value" [attr.aria-checked]="a().nav === c.value"
                    (click)="set({ nav: c.value })"><app-icon [name]="c.icon" />{{ c.label }}</button>
          }
        </div>
        <p class="note">Icons only gives the page more room. On small screens the menu always slides in.</p>
      </section>

      <footer>
        <button type="button" class="btn ghost" (click)="theme.reset()"><app-icon name="rotate-ccw" />Back to default</button>
        <button type="button" class="btn primary" (click)="closed.emit()">Done</button>
      </footer>
    </aside>
  `,
  styles: `
    .scrim { position: fixed; inset: 0; z-index: 80; background: var(--scrim); -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px); animation: fade-in var(--dur-2) var(--ease) both; }
    .drawer {
      position: fixed; top: 0; right: 0; bottom: 0; z-index: 81; width: min(372px, 100vw);
      display: flex; flex-direction: column; overflow: auto;
      background: var(--glass-strong); -webkit-backdrop-filter: blur(24px) saturate(150%); backdrop-filter: blur(24px) saturate(150%);
      border-left: 1px solid var(--glass-line); box-shadow: inset 0 1px 0 var(--glass-highlight), var(--shadow-lg);
      animation: slide-in-right var(--dur-3) var(--ease) both;
    }
    header { display: flex; align-items: center; gap: 12px; padding: 18px 20px 16px; border-bottom: 1px solid var(--color-line); }
    header h2 { font-size: 17px; }
    header small { color: var(--color-muted); font-size: 12px; }
    .x { margin-left: auto; width: 34px; height: 34px; display: grid; place-items: center; border-radius: var(--radius-sm); border: 1px solid var(--color-line); background: var(--btn-secondary); color: var(--color-ink-2); }
    .x:hover { border-color: var(--color-line-hover); color: var(--color-ink-strong); }
    section { padding: 18px 20px 4px; }
    h3 { margin-bottom: 10px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: var(--color-accent-strong); }
    .modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .mode {
      display: grid; gap: 8px; padding: 7px; border-radius: var(--radius); border: 1px solid var(--color-line);
      background: color-mix(in srgb, var(--color-well) 80%, transparent); color: var(--color-ink-2); font-size: 12.5px; font-weight: 600;
      transition: border-color var(--dur-1) var(--ease), box-shadow var(--dur-1) var(--ease);
    }
    .mode:hover { border-color: var(--color-line-hover); }
    .mode.on { border-color: var(--color-accent); box-shadow: 0 0 0 3px var(--ring); color: var(--color-ink-strong); }
    .ml { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
    .preview { height: 48px; display: grid; grid-template-columns: 14px 1fr; grid-template-rows: 1fr 1fr; gap: 3px; padding: 4px; border-radius: var(--radius-sm); }
    .preview i { border-radius: 3px; }
    .preview i:first-child { grid-row: 1 / 3; }
    .preview[data-preview='dark'] { background: var(--preview-dark-bg); box-shadow: inset 0 0 0 1px var(--color-line); }
    .preview[data-preview='dark'] i { background: var(--preview-dark-card); }
    .preview[data-preview='light'] { background: var(--preview-light-bg); box-shadow: inset 0 0 0 1px var(--preview-light-line); }
    .preview[data-preview='light'] i { background: var(--preview-light-card); box-shadow: 0 0 0 1px var(--preview-light-line); }
    .preview[data-preview='system'] { background: linear-gradient(135deg, var(--preview-dark-bg) 50%, var(--preview-light-bg) 50%); box-shadow: inset 0 0 0 1px var(--color-line); }
    .preview[data-preview='system'] i { background: color-mix(in srgb, var(--preview-dark-card) 50%, var(--preview-light-card)); }
    .preview i:nth-child(2) { background: var(--grad-btn) !important; box-shadow: none !important; }
    .seg { display: flex; }
    .seg button { flex: 1; justify-content: center; }
    .note { margin: 8px 0 0; font-size: 12.5px; color: var(--color-muted); }
    .warn-note { display: block; margin-top: 4px; font-weight: 600; color: var(--color-warn); }
    footer { margin-top: auto; display: flex; justify-content: space-between; gap: 8px; padding: 16px 20px 20px; border-top: 1px solid var(--color-line); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppearancePanelComponent implements AfterViewInit {
  protected readonly theme = inject(ThemeService);
  readonly closed = output<void>();
  private readonly closeBtn = viewChild<ElementRef<HTMLButtonElement>>('closeBtn');

  protected readonly a = this.theme.appearance;
  protected readonly modes: Choice<ThemeMode>[] = [
    { value: 'dark', label: 'Dark', icon: 'moon' },
    { value: 'light', label: 'Light', icon: 'sun' },
    { value: 'system', label: 'Windows', icon: 'monitor' },
  ];
  protected readonly motions: Choice<Appearance['motion']>[] = [
    { value: 'on', label: 'On', icon: 'sparkles' },
    { value: 'off', label: 'Off', icon: 'ban' },
  ];
  protected readonly densities: Choice<Appearance['density']>[] = [
    { value: 'comfortable', label: 'Comfortable', icon: 'layout-grid' },
    { value: 'compact', label: 'Compact', icon: 'list' },
  ];
  protected readonly navs: Choice<Appearance['nav']>[] = [
    { value: 'full', label: 'Full', icon: 'panel-left' },
    { value: 'rail', label: 'Icons only', icon: 'chevrons-left' },
  ];

  ngAfterViewInit(): void {
    this.closeBtn()?.nativeElement.focus();
  }

  protected set(patch: Partial<Appearance>): void {
    this.theme.update(patch);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }
}
