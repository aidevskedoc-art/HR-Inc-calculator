/**
 * Colours and fonts for chart.js, read from the live CSS tokens, so charts follow
 * light/dark and the colour set. Call again (and rebuild the chart data) after ThemeService changes.
 */
export interface ChartTheme {
  ink: string;
  muted: string;
  grid: string;
  surface: string;
  brand: string;
  brand2: string;
  b300: string;
  b400: string;
  b600: string;
  ok: string;
  warn: string;
  danger: string;
  info: string;
  audit: string;
  font: string;
  dark: boolean;
}

export function readChartTheme(): ChartTheme {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string) => s.getPropertyValue(name).trim();
  return {
    ink: v('--ink'),
    muted: v('--muted'),
    grid: v('--border'),
    surface: v('--surface'),
    brand: v('--b-500'),
    brand2: v('--b2-bright'),
    b300: v('--b-300'),
    b400: v('--b-400'),
    b600: v('--b-600'),
    ok: v('--ok'),
    warn: v('--warn'),
    danger: v('--danger'),
    info: v('--info'),
    audit: v('--audit'),
    font: v('--font') || 'sans-serif',
    dark: document.documentElement.dataset['theme'] !== 'light',
  };
}

/** Hex colour with alpha: alpha('#3b82f6', 0.3) → 'rgba(59,130,246,0.3)'. Other formats pass through. */
export function alpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Vertical gradient fill for line/bar charts (scriptable backgroundColor). */
export function verticalFill(top: string, bottom: string) {
  return (ctx: { chart: { ctx: CanvasRenderingContext2D; chartArea?: { top: number; bottom: number } } }) => {
    const area = ctx.chart.chartArea;
    if (!area) return top;
    const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    return g;
  };
}

/** Horizontal gradient (for bars and lines): brand → second colour. */
export function horizontalFill(from: string, to: string) {
  return (ctx: { chart: { ctx: CanvasRenderingContext2D; chartArea?: { left: number; right: number } } }) => {
    const area = ctx.chart.chartArea;
    if (!area) return from;
    const g = ctx.chart.ctx.createLinearGradient(area.left, 0, area.right, 0);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    return g;
  };
}

/** Options every chart shares: our font, muted ticks, faint grid, glass tooltip, gentle animation. */
export function baseChartOptions(t: ChartTheme, motion: boolean) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: motion ? { duration: 900, easing: 'easeOutQuart' as const } : false,
    font: { family: t.font },
    plugins: {
      legend: { display: false, labels: { color: t.muted, font: { family: t.font, size: 12 }, usePointStyle: true, boxWidth: 8 } },
      tooltip: {
        backgroundColor: t.surface,
        titleColor: t.ink,
        bodyColor: t.ink,
        borderColor: t.grid,
        borderWidth: 1,
        padding: 10,
        cornerRadius: 10,
        titleFont: { family: t.font, weight: 700 as const },
        bodyFont: { family: t.font },
        displayColors: true,
        boxPadding: 4,
      },
    },
  };
}
