import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

let nextId = 0;

/**
 * Round progress meter with a gradient arc: <app-progress-ring [value]="86" label="avg" />.
 * `value` is a percentage (0–100); the centre shows it unless `text` is given.
 */
@Component({
  selector: 'app-progress-ring',
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" [attr.viewBox]="'0 0 ' + size() + ' ' + size()" role="img"
         [attr.aria-label]="(label() || 'Progress') + ': ' + shown() + '%'">
      <defs>
        <linearGradient [attr.id]="id" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style="stop-color: var(--b-500)" />
          <stop offset="1" style="stop-color: var(--b2-bright)" />
        </linearGradient>
      </defs>
      <circle class="track" [attr.cx]="c()" [attr.cy]="c()" [attr.r]="r()" [attr.stroke-width]="stroke()" />
      <circle class="arc" [attr.cx]="c()" [attr.cy]="c()" [attr.r]="r()" [attr.stroke-width]="stroke()"
              [attr.stroke]="'url(#' + id + ')'" [attr.stroke-dasharray]="len()" [attr.stroke-dashoffset]="offset()"
              [attr.transform]="'rotate(-90 ' + c() + ' ' + c() + ')'" />
    </svg>
    <div class="mid">
      <b>{{ text() ?? shown() + '%' }}</b>
      @if (label()) { <small>{{ label() }}</small> }
    </div>
  `,
  styles: `
    :host { position: relative; display: inline-grid; place-items: center; }
    .track { fill: none; stroke: var(--surface-3); }
    .arc { fill: none; stroke-linecap: round; transition: stroke-dashoffset 1s var(--ease); filter: drop-shadow(0 0 6px color-mix(in srgb, var(--b2-bright) 55%, transparent)); }
    .mid { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; line-height: 1.1; }
    .mid b { font-family: var(--font-display); font-size: 20px; font-weight: 650; letter-spacing: -0.02em; }
    .mid small { color: var(--muted); font-size: 11px; font-weight: 600; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgressRingComponent {
  readonly value = input<number | null>(0);
  readonly size = input(112);
  readonly stroke = input(10);
  readonly label = input('');
  readonly text = input<string | null>(null);

  protected readonly id = `ring${nextId++}`;
  protected readonly c = computed(() => this.size() / 2);
  protected readonly r = computed(() => (this.size() - this.stroke()) / 2 - 2);
  protected readonly len = computed(() => 2 * Math.PI * this.r());
  protected readonly shown = computed(() => Math.max(0, Math.min(100, Math.round(this.value() ?? 0))));
  protected readonly offset = computed(() => this.len() * (1 - this.shown() / 100));
}
