import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

let nextId = 0;

/**
 * Tiny trend line (no chart library): <app-sparkline [values]="[3, 5, 4, 8]" />.
 * Draws in the brand colours; the values only shape the line, nothing is shown as a number.
 */
@Component({
  selector: 'app-sparkline',
  template: `
    @if (path(); as p) {
      <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient [attr.id]="id + 'l'" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" style="stop-color: var(--b-500)" />
            <stop offset="1" style="stop-color: var(--b2-bright)" />
          </linearGradient>
          <linearGradient [attr.id]="id + 'a'" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style="stop-color: var(--b-500); stop-opacity: 0.35" />
            <stop offset="1" style="stop-color: var(--b-500); stop-opacity: 0" />
          </linearGradient>
        </defs>
        <path [attr.d]="p.area" [attr.fill]="'url(#' + id + 'a)'" />
        <path class="line" [attr.d]="p.line" fill="none" [attr.stroke]="'url(#' + id + 'l)'" stroke-width="2"
              stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" pathLength="1" />
        <circle [attr.cx]="p.lastX" [attr.cy]="p.lastY" r="2.6" class="dot" />
      </svg>
    }
  `,
  styles: `
    :host { display: block; height: 38px; }
    svg { width: 100%; height: 100%; overflow: visible; }
    .line { stroke-dasharray: 1; stroke-dashoffset: 1; animation: draw 1.1s var(--ease) 0.2s forwards; }
    .dot { fill: var(--b2-bright); filter: drop-shadow(0 0 4px var(--b2-bright)); }
    @keyframes draw { to { stroke-dashoffset: 0; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SparklineComponent {
  readonly values = input<number[]>([]);
  protected readonly id = `spk${nextId++}`;
  protected readonly w = 120;
  protected readonly h = 38;

  protected readonly path = computed(() => {
    const v = this.values().filter((n) => Number.isFinite(n));
    if (v.length < 2) return null;
    const min = Math.min(...v);
    const max = Math.max(...v);
    const span = max - min || 1;
    const pts = v.map((n, i) => [(i / (v.length - 1)) * this.w, this.h - 3 - ((n - min) / span) * (this.h - 8)] as const);
    // Smooth curve through the points (simple cubic segments)
    let line = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const cx = (x0 + x1) / 2;
      line += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
    }
    const area = `${line} L${this.w},${this.h} L0,${this.h} Z`;
    const [lastX, lastY] = pts[pts.length - 1];
    return { line, area, lastX, lastY };
  });
}
