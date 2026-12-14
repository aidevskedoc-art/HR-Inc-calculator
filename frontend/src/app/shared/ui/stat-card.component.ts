import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { InrPipe } from '../pipes';
import { CountUpDirective } from './count-up.directive';
import { SparklineComponent } from './sparkline.component';
import { IconComponent } from './icon.component';

export type StatTone = 'brand' | 'ok' | 'warn' | 'bad' | 'info';

/**
 * Stat tile (client design prompt): glass with a glow of its tone in the top-right corner, a 44px icon box,
 * the label (13px muted), the value (26px bold), a hint and an optional trend line.
 *   <app-stat-card label="Open claims" icon="inbox" [count]="62" hint="…" [spark]="[…]" [index]="0" />
 *   <app-stat-card label="Eligible amount" icon="indian-rupee" [amount]="'413000.00'" />
 * `count` counts up; `amount` is shown exact (₹, no in-between values). `link` makes the whole card clickable.
 */
@Component({
  selector: 'app-stat-card',
  imports: [IconComponent, RouterLink, NgTemplateOutlet, InrPipe, CountUpDirective, SparklineComponent],
  template: `
    <ng-template #body>
      <div class="top">
        <span class="icon-tile"><app-icon [name]="icon()" /></span>
        @if (link()) { <app-icon name="arrow-up-right" class="go" /> }
      </div>
      <span class="label">{{ label() }}</span>
      <div class="value num">
        @if (loading()) {
          <span class="skel" style="height: 30px; width: 58%"></span>
        } @else if (amount() !== undefined) {
          <span class="reveal" [style.--i]="index()">{{ amount() | inr }}</span>
        } @else {
          <span [countUp]="count()"></span>
        }
      </div>
      @if (hint()) { <div class="hint">{{ hint() }}</div> }
      @if (spark().length > 1) { <app-sparkline class="spark" [values]="spark()" /> }
    </ng-template>

    @if (link(); as l) {
      <a class="stat lift" [attr.data-tone]="tone()" [routerLink]="l" [queryParams]="queryParams()" [style.--i]="index()">
        <ng-container [ngTemplateOutlet]="body" />
      </a>
    } @else {
      <div class="stat" [attr.data-tone]="tone()" [style.--i]="index()"><ng-container [ngTemplateOutlet]="body" /></div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .stat {
      --tone: var(--color-accent);
      position: relative; display: flex; flex-direction: column; gap: 4px; height: 100%;
      padding: 18px 20px 16px; overflow: hidden; color: inherit; text-decoration: none;
      background:
        radial-gradient(220px 140px at 100% 0%, color-mix(in srgb, var(--tone) 16%, transparent), transparent 70%),
        linear-gradient(180deg, var(--glass-sheen), transparent 140px),
        var(--glass);
      -webkit-backdrop-filter: blur(18px) saturate(150%); backdrop-filter: blur(18px) saturate(150%);
      border: 1px solid var(--glass-line); border-radius: var(--radius); box-shadow: var(--shadow);
      animation: rise var(--dur-3) var(--ease) backwards; animation-delay: calc(var(--i, 0) * var(--stagger));
    }
    .stat[data-tone='ok'] { --tone: var(--color-ok); }
    .stat[data-tone='warn'] { --tone: var(--color-warn); }
    .stat[data-tone='bad'] { --tone: var(--color-issue); }
    .stat[data-tone='info'] { --tone: var(--color-cyan); }
    .top { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 10px; }
    .icon-tile { --tone: inherit; }
    .label { font-size: 13px; font-weight: 500; color: var(--color-muted); }
    .go { margin-left: auto; color: var(--color-muted); font-size: 15px; transition: transform var(--dur-1) var(--ease), color var(--dur-1); }
    a.stat:hover .go { color: var(--color-accent-strong); transform: translate(2px, -2px); }
    .value { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2; min-height: 31px; color: var(--color-ink-strong); }
    .hint { font-size: 12px; color: var(--color-muted); }
    .spark { margin: 6px -4px -4px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatCardComponent {
  readonly label = input.required<string>();
  readonly icon = input('chart-line');
  readonly tone = input<StatTone>('brand');
  /** A whole count (animated). */
  readonly count = input<number | null>(null);
  /** A money amount as the API sends it (shown exact). */
  readonly amount = input<string | number | null | undefined>(undefined);
  readonly hint = input('');
  readonly spark = input<number[]>([]);
  readonly loading = input(false);
  /** Position in a row, for the staggered entrance. */
  readonly index = input(0);
  readonly link = input<string | null>(null);
  readonly queryParams = input<Record<string, string> | null>(null);
}
