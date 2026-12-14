import { Injectable, computed, signal } from '@angular/core';

/** The colour scheme actually shown. */
export type Theme = 'light' | 'dark';
/** What the user picked: a fixed scheme, or follow Windows. */
export type ThemeMode = Theme | 'system';

/**
 * Everything the Appearance panel controls. Kept on this PC (localStorage), per browser.
 * Colours are fixed by the client's design prompt (src/tailwind.css); only these choices are personal.
 */
export interface Appearance {
  mode: ThemeMode;
  density: 'comfortable' | 'compact';
  /** Animations, including the 3D background. Windows' "reduce motion" also turns them off. */
  motion: 'on' | 'off';
  /** Sidebar on wide screens: full (icons, names, hints) or a 72px icon rail. */
  nav: 'full' | 'rail';
}

/** Dark is the default look (client prompt); light is designed to the same standard. */
export const DEFAULT_APPEARANCE: Appearance = {
  mode: 'dark',
  density: 'comfortable',
  motion: 'on',
  nav: 'full',
};

const STORAGE_KEY = 'mcr-appearance';
/** Older keys, read once so earlier choices are kept. */
const OLD_THEME_KEY = 'mcr-theme';
const OLD_RAIL_KEY = 'mcr-sidebar-collapsed';
/** Same values as --color-bg in src/tailwind.css (browser UI colour on phones). */
const PAGE_COLOUR: Record<Theme, string> = { dark: '#05060a', light: '#f4f6fb' };

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The saved appearance, with every unknown or missing value replaced by the default (old colour sets are ignored). */
export function storedAppearance(): Appearance {
  let saved: Partial<Appearance> = {};
  try {
    const raw = readKey(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw) ?? {};
  } catch {
    /* damaged value: use the defaults */
  }
  if (!saved.mode) {
    const old = readKey(OLD_THEME_KEY);
    if (old === 'light' || old === 'dark') saved.mode = old;
  }
  if (!saved.nav && readKey(OLD_RAIL_KEY) === '1') saved.nav = 'rail';
  const d = DEFAULT_APPEARANCE;
  return {
    mode: pick(saved.mode, ['dark', 'light', 'system'] as const, d.mode),
    density: pick(saved.density, ['comfortable', 'compact'] as const, d.density),
    motion: pick(saved.motion, ['on', 'off'] as const, d.motion),
    nav: pick(saved.nav, ['full', 'rail'] as const, d.nav),
  };
}

function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function resolve(mode: ThemeMode): Theme {
  return mode === 'system' ? systemTheme() : mode;
}

/** Puts the appearance on <html> (data-theme, data-density, data-motion, data-nav): the CSS follows these. */
function applyToDocument(a: Appearance): Theme {
  const theme = resolve(a.mode);
  const d = document.documentElement.dataset;
  d['theme'] = theme;
  d['density'] = a.density;
  d['motion'] = a.motion;
  d['nav'] = a.nav;
  delete d['palette'];
  delete d['corners'];
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', PAGE_COLOUR[theme]);
  return theme;
}

/** Called from main.ts before Angular starts, so the first paint already has the right look (no flash). */
export function applyStoredTheme(): void {
  applyToDocument(storedAppearance());
}

/** True when animations may run: the user's switch is on and Windows does not ask to reduce motion. */
export function motionAllowed(): boolean {
  if (document.documentElement.dataset['motion'] === 'off') return false;
  return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Light/dark, density, animations and the sidebar style. The Appearance panel (layout/appearance-panel)
 * and the quick sun/moon button change it; charts and the 3D background read it to follow the theme.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly _appearance = signal<Appearance>(storedAppearance());
  readonly appearance = this._appearance.asReadonly();

  /** Bumped when Windows switches light/dark or "reduce motion" while we follow it. */
  private readonly systemTick = signal(0);

  /** The scheme on screen now. */
  readonly theme = computed<Theme>(() => {
    this.systemTick();
    return resolve(this._appearance().mode);
  });

  /** Animations allowed now (user switch and Windows setting). */
  readonly motion = computed<boolean>(() => {
    this.systemTick();
    return this._appearance().motion === 'on' && !reducedMotion();
  });

  constructor() {
    try {
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (this._appearance().mode === 'system') applyToDocument(this._appearance());
        this.systemTick.update((n) => n + 1);
      });
      matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => this.systemTick.update((n) => n + 1));
    } catch {
      /* very old browser: read once at start */
    }
  }

  /** Quick switch: the opposite of what is on screen now. */
  toggle(): void {
    this.update({ mode: this.theme() === 'dark' ? 'light' : 'dark' });
  }

  set(theme: Theme): void {
    this.update({ mode: theme });
  }

  update(patch: Partial<Appearance>): void {
    const next = { ...this._appearance(), ...patch };
    applyToDocument(next);
    this._appearance.set(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* private mode: the choice just won't be remembered */
    }
  }

  reset(): void {
    this.update({ ...DEFAULT_APPEARANCE });
  }
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
