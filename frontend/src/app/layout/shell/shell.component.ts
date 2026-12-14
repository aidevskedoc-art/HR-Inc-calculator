import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { ThemeService } from '../../core/services/theme.service';
import { NAV_GROUPS, NAV_ITEMS, NavItem } from '../../core/config/navigation';
import { ROLE_LABELS } from '../../core/models/user.model';
import { CommandPaletteComponent } from '../command-palette/command-palette.component';
import { AppearancePanelComponent } from '../appearance-panel/appearance-panel.component';
import { SystemService } from '../../core/services/system.service';
import { TodoService } from '../../core/services/todo.service';
import { LogoComponent } from '../../shared/ui/logo.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { TooltipDirective } from '../../shared/ui/tooltip.directive';

/** Name of a single record under a list screen, for the breadcrumb ("Claims › Claim"). */
const DETAIL_LABEL: Record<string, string> = { '/claims': 'Claim', '/employees': 'Employee' };

interface Crumb {
  label: string;
  link?: string;
}

/**
 * The frame around every signed-in screen (client design prompt, "Layout"):
 *  - left: a 264px glass sidebar: logo, sections (Work, Data, Insights, Settings), each screen with an icon tile,
 *    its name and a short hint, "waiting" counts; next payout, your account and Sign out at the bottom.
 *    It folds to a 72px icon rail (Appearance › Sidebar, remembered) and is a slide-in drawer below 1024px;
 *  - top: a thin utility row: where you are, search (Ctrl+K), your units, the bell (what is waiting for you),
 *    light/dark, Appearance and full screen.
 * Keys: Ctrl+K search · N new upload · / page search · Esc closes pop-ups (never while typing in a field).
 */
@Component({
  selector: 'app-shell',
  imports: [IconComponent, TooltipDirective, RouterOutlet, RouterLink, RouterLinkActive, CommandPaletteComponent, AppearancePanelComponent, LogoComponent],
  templateUrl: './shell.component.html',
  styleUrl: './shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  protected readonly todo = inject(TodoService);
  private readonly router = inject(Router);
  private readonly system = inject(SystemService);
  private readonly destroyRef = inject(DestroyRef);
  /** The page scrolls inside this box, not the window. */
  private readonly mainEl = viewChild<ElementRef<HTMLElement>>('mainEl');

  protected readonly paletteOpen = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly bellOpen = signal(false);
  protected readonly appearanceOpen = signal(false);
  protected readonly fullscreen = signal(!!document.fullscreenElement);
  /** Below 1024px: the sidebar slides in over the page. */
  protected readonly navOpen = signal(false);
  /** Wide screens: the sidebar is a 72px icon rail (Appearance › Sidebar). */
  protected readonly rail = computed(() => this.theme.appearance().nav === 'rail');

  /** Only the screens this role may open appear in the sidebar and the search (no Audit screen while HR-only). */
  protected readonly items = computed<NavItem[]>(() => NAV_ITEMS.filter((i) =>
    this.auth.hasRole(...i.roles) && !(i.fullWorkflowOnly && this.system.hrOnly())));
  protected readonly groups = computed(() =>
    NAV_GROUPS.map((name) => ({ name, items: this.items().filter((i) => i.group === name) })).filter((g) => g.items.length),
  );
  /** Count shown next to each screen: what is waiting for this user there. */
  protected readonly badges = computed(() => {
    const t = this.todo.todo();
    return new Map<string, number>(this.items().map((i): [string, number] => [i.path, i.badge?.(t) ?? 0]));
  });
  protected readonly todoLines = computed(() => this.todo.lines());
  protected readonly todoTotal = computed(() => this.todo.total());

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  private readonly path = computed(() => this.url().split(/[?#]/)[0]);
  protected readonly active = computed(() =>
    this.items().find((i) => this.path() === i.path || this.path().startsWith(i.path + '/')),
  );
  protected readonly crumbs = computed<Crumb[]>(() => {
    const a = this.active();
    if (!a) return [];
    if (this.path() === a.path) return [{ label: a.group }, { label: a.label }];
    return [{ label: a.group }, { label: a.label, link: a.path }, { label: DETAIL_LABEL[a.path] ?? 'Details' }];
  });

  protected readonly roleLabel = computed(() => {
    const r = this.auth.role();
    return r ? ROLE_LABELS[r] : '';
  });
  protected readonly unitLabel = computed(() => {
    const units = this.auth.user()?.units ?? [];
    if (this.auth.role() === 'ADMIN') return 'All units';
    if (units.length === 0) return 'No unit assigned';
    return units.length === 1 ? units[0].name : `${units.length} units`;
  });
  protected readonly unitNames = computed(() => (this.auth.user()?.units ?? []).map((u) => u.name).join(', '));
  /** Next payout month, from the active rule set's payout months (policy 4g). */
  protected readonly nextPayout = computed(() => this.system.info()?.nextPayoutLabel ?? '…');
  /** Days until the 1st of the next payout month (0 or unknown: not shown). */
  protected readonly payoutDays = computed(() => daysUntil(this.system.info()?.nextPayout));
  private readonly canUpload = computed(() => this.items().some((i) => i.path === '/upload'));

  constructor() {
    this.auth.refreshProfile();
    this.todo.start(this.router, this.destroyRef);
    // Moving to another screen closes anything that was open, and starts the new screen at the top
    // (the router's own scroll-to-top only moves the window; here the page scrolls inside .main).
    // A change of filters only (same path, new ?query) keeps the place.
    let lastPath = this.router.url.split(/[?#]/)[0];
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe((e) => {
        this.closeAll();
        const path = e.urlAfterRedirects.split(/[?#]/)[0];
        if (path !== lastPath) {
          this.mainEl()?.nativeElement.scrollTo({ top: 0 });
          window.scrollTo({ top: 0 });
        }
        lastPath = path;
      });
  }

  protected toggleRail(): void {
    this.theme.update({ nav: this.rail() ? 'full' : 'rail' });
  }

  protected openAppearance(): void {
    this.closeAll();
    this.appearanceOpen.set(true);
  }

  protected toggleFullscreen(): void {
    const done = () => this.fullscreen.set(!!document.fullscreenElement);
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    p.then(done, done);
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.fullscreen.set(!!document.fullscreenElement);
  }

  protected toggleBell(): void {
    this.menuOpen.set(false);
    this.bellOpen.update((v) => !v);
    if (this.bellOpen()) this.todo.refresh();
  }

  protected toggleMenu(): void {
    this.bellOpen.set(false);
    this.menuOpen.update((v) => !v);
  }

  protected signOut(): void {
    this.closeAll();
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }

  private closeAll(): void {
    this.menuOpen.set(false);
    this.bellOpen.set(false);
    this.navOpen.set(false);
    this.appearanceOpen.set(false);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.closeAll();
      this.paletteOpen.update((v) => !v);
      return;
    }
    if (e.key === 'Escape') {
      if (!this.paletteOpen()) this.closeAll();
      return;
    }
    // Single-key shortcuts: never while typing, never with Ctrl/Alt, never over an open dialog.
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || this.paletteOpen() || this.appearanceOpen() || document.querySelector('.cdk-dialog-container')) return;
    if (e.key === '/') {
      const search = document.querySelector<HTMLInputElement>('[data-page-search], .content .toolbar input[type="search"], .content .toolbar .search input');
      if (search) {
        e.preventDefault();
        search.focus();
        search.select();
      }
    } else if ((e.key === 'n' || e.key === 'N') && this.canUpload()) {
      e.preventDefault();
      this.router.navigateByUrl('/upload');
    }
  }

  /** A click anywhere outside an open pop-up closes it. */
  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    const target = e.target as HTMLElement | null;
    if (this.menuOpen() && !target?.closest('[data-pop="menu"]')) this.menuOpen.set(false);
    if (this.bellOpen() && !target?.closest('[data-pop="bell"]')) this.bellOpen.set(false);
  }
}

/** True when the key press is going into a field (shortcuts must not steal letters). */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

/** 'YYYY-MM-DD' → whole days from today (local time); null when unknown or not in the future. */
function daysUntil(isoDay: string | undefined): number | null {
  const m = isoDay ? /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay) : null;
  if (!m) return null;
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  return days > 0 ? days : null;
}
