import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Top of every screen (client design prompt, "Page header"): eyebrow, gradient title, muted subtitle,
 * meta pills next to the title and buttons on the right.
 *
 *   <app-page-header eyebrow="Work" title="Claims" subtitle="Every claim from upload to payout">
 *     <span meta class="pill"><app-icon name="users" />HR only</span>
 *     <button actions class="btn primary">…</button>
 *   </app-page-header>
 */
@Component({
  selector: 'app-page-header',
  template: `
    <div class="ph-main">
      @if (eyebrow()) { <span class="eyebrow">{{ eyebrow() }}</span> }
      <div class="ph-title">
        <h1>{{ title() }}</h1>
        <ng-content select="[meta]" />
      </div>
      @if (subtitle()) { <p class="sub">{{ subtitle() }}</p> }
      <ng-content />
    </div>
    <div class="ph-actions"><ng-content select="[actions]" /></div>
  `,
  styles: `
    :host {
      display: flex; align-items: flex-end; flex-wrap: wrap; gap: 14px 20px; margin-bottom: 24px;
      animation: rise var(--dur-3) var(--ease) backwards;
    }
    .ph-main { flex: 1 1 360px; min-width: 0; display: grid; gap: 4px; }
    .ph-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
    h1 {
      margin: 0; font-size: 27px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2;
      background: var(--grad-text); -webkit-background-clip: text; background-clip: text; color: transparent;
    }
    .sub { margin: 0; max-width: 72ch; color: var(--color-muted); }
    .ph-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    .ph-actions:empty { display: none; }
    @media (max-width: 640px) {
      h1 { font-size: 23px; }
      .ph-actions { width: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly eyebrow = input<string>('');
  readonly subtitle = input<string>('');
}
