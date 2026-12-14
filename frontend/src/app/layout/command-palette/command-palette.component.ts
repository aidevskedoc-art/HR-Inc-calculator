import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime, forkJoin, of, switchMap, catchError } from 'rxjs';
import { NavItem } from '../../core/config/navigation';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { IconComponent } from '../../shared/ui/icon.component';
import { HighlightComponent } from '../../shared/ui/highlight.component';
import { idKey } from '../../core/utils/format';

interface Result {
  kind: 'screen' | 'employee' | 'claim';
  label: string;
  hint: string;
  icon: string;
  url: string;
  /** Employee ID, shown as a tag (employees and claims). */
  code?: string;
  /** The employee ID is exactly what was typed (case, spaces and dashes ignored). */
  exact?: boolean;
}

/** Ctrl+K: jump to a screen, an employee or a claim. */
@Component({
  selector: 'app-command-palette',
  imports: [IconComponent, HighlightComponent],
  template: `
    <div class="overlay" (click)="closed.emit()" role="presentation">
      <div class="palette" role="dialog" aria-modal="true" aria-label="Search" (click)="$event.stopPropagation()">
        <div class="box">
          <app-icon name="search" class="bi" />
          <input
            #box
            type="text"
            placeholder="Screen, employee name or ID, claim number…"
            [value]="query()"
            (input)="onInput($event)"
            (keydown)="onKey($event)"
            aria-label="Search"
            autocomplete="off"
          />
          <kbd>Esc</kbd>
        </div>
        <div class="group">
          @for (r of results(); track r.url; let i = $index) {
            @if (i === 0 || results()[i - 1].kind !== r.kind) {
              <div class="gh">{{ r.kind === 'screen' ? 'Go to' : r.kind === 'employee' ? 'Employees' : 'Claims' }}</div>
            }
            <button type="button" class="row" [class.sel]="i === selected()" (click)="go(r)" (mouseenter)="selected.set(i)">
              <app-icon [name]="r.icon" />
              @if (r.code) { <span class="eid"><app-hl [text]="r.code" [q]="query()" /></span> }
              <app-hl [text]="r.label" [q]="query()" />
              <span class="path">{{ r.hint }}</span>
            </button>
          } @empty {
            <div class="none">{{ searching() ? 'Searching…' : 'Nothing found' }}</div>
          }
        </div>
        <div class="foot"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close</div>
      </div>
    </div>
  `,
  styles: `
    .overlay { position: fixed; inset: 0; z-index: 70; display: flex; align-items: flex-start; justify-content: center; padding-top: 12vh;
      background: var(--scrim); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); animation: fade-in var(--dur-1) var(--ease) both; }
    .palette {
      width: min(640px, 92vw); overflow: hidden; border-radius: var(--radius-lg);
      background: linear-gradient(180deg, var(--glass-sheen), transparent 140px), var(--glass-strong);
      -webkit-backdrop-filter: blur(22px) saturate(150%); backdrop-filter: blur(22px) saturate(150%);
      border: 1px solid var(--glass-line); box-shadow: inset 0 1px 0 var(--glass-highlight), var(--shadow-lg);
      animation: pop var(--dur-2) var(--ease) both;
    }
    .box { display: flex; align-items: center; gap: 12px; padding: 0 16px; border-bottom: 1px solid var(--color-line); }
    .bi { font-size: 17px; color: var(--color-accent-strong); }
    input { flex: 1; min-width: 0; border: 0; padding: 17px 0; font: inherit; font-size: 15.5px; background: transparent; color: var(--color-ink-strong); outline: none; }
    .group { padding: 8px; max-height: 55vh; overflow: auto; }
    .gh { padding: 8px 10px 4px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: var(--color-accent-strong); }
    .row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: 1px solid transparent; border-radius: var(--radius-sm);
      background: transparent; color: var(--color-ink); cursor: pointer; text-align: left; }
    .row.sel { background: color-mix(in srgb, var(--color-accent) 12%, transparent); border-color: color-mix(in srgb, var(--color-accent) 30%, transparent); }
    .row app-icon { color: var(--color-accent-strong); }
    .path { margin-left: auto; color: var(--color-muted); font-size: 12px; }
    .none { padding: 14px 10px; color: var(--color-muted); }
    .foot { border-top: 1px solid var(--color-line); padding: 9px 16px; font-size: 12px; color: var(--color-muted); }
    kbd { font-family: var(--mono); font-size: 11px; color: var(--color-ink-2); background: var(--color-well); border: 1px solid var(--color-line-strong); border-radius: 5px; padding: 1px 6px; margin-right: 3px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandPaletteComponent {
  readonly items = input.required<NavItem[]>();
  readonly closed = output<void>();

  private readonly router = inject(Router);
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');

  protected readonly query = signal('');
  protected readonly selected = signal(0);
  protected readonly searching = signal(false);
  private readonly found = signal<Result[]>([]);
  private readonly search$ = new Subject<string>();

  private readonly screens = computed<Result[]>(() => {
    const q = this.query().trim().toLowerCase();
    return this.items()
      .filter((i) => !q || `${i.label} ${i.hint} ${i.keywords ?? ''}`.toLowerCase().includes(q))
      .map((i) => ({ kind: 'screen' as const, label: i.label, hint: i.hint, icon: i.icon, url: i.path }));
  });

  /** An exact employee ID goes first, so Enter opens that employee; then screens, employees, claims. */
  protected readonly results = computed(() => {
    const found = this.found();
    const exact = found.filter((r) => r.exact && r.kind === 'employee');
    return [...exact, ...this.screens(), ...found.filter((r) => !exact.includes(r))];
  });
  /** Enter pressed before the search came back: open an exact employee ID when it arrives. */
  private enterPending = false;

  constructor() {
    afterNextRender(() => this.box().nativeElement.focus());
    const canEmployees = this.auth.hasRole('ADMIN', 'HR', 'AUDITOR', 'APPROVER');
    this.search$
      .pipe(
        debounceTime(220),
        switchMap((q) => {
          if (q.length < 2) return of({ employees: [] as Result[], claims: [] as Result[] });
          this.searching.set(true);
          return forkJoin({
            employees: canEmployees
              ? this.api.employees({ q, size: 6 }).pipe(catchError(() => of({ items: [] })))
              : of({ items: [] }),
            claims: this.api.claims({ q, size: 6 }).pipe(catchError(() => of([]))),
          }).pipe(
            switchMap(({ employees, claims }) => {
              const key = idKey(q);
              const people: Result[] = (employees.items as { id: number; employeeId: string; fullName: string; designation: string | null }[]).map((e) => ({
                kind: 'employee' as const, code: e.employeeId, label: e.fullName, hint: e.designation ?? '', icon: 'user',
                url: `/employees/${e.id}`, exact: !!key && idKey(e.employeeId) === key,
              }));
              const cases: Result[] = claims.slice(0, 6).map((c) => ({
                kind: 'claim' as const, code: c.employee.employeeId, label: `${c.claimNo} · ${c.employee.fullName}`,
                hint: c.status.toLowerCase().replace('_', ' '), icon: 'file', url: `/claims/${c.id}`,
              }));
              return of({ employees: people, claims: cases });
            }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ employees, claims }) => {
        this.searching.set(false);
        this.found.set([...employees, ...claims]);
        this.selected.set(0);
        if (this.enterPending) {
          this.enterPending = false;
          const exact = employees.find((e) => e.exact);
          if (exact) this.go(exact);
        }
      });
  }

  protected onInput(e: Event): void {
    const q = (e.target as HTMLInputElement).value;
    this.query.set(q);
    this.selected.set(0);
    this.enterPending = false;
    // The employee/claim results belong to the old text until the new search comes back.
    this.found.set([]);
    if (q.trim().length >= 2) this.searching.set(true);
    this.search$.next(q.trim());
  }

  protected onKey(e: KeyboardEvent): void {
    const n = this.results().length;
    if (e.key === 'Escape') this.closed.emit();
    else if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.selected.update((i) => (i + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.selected.update((i) => (i - 1 + n) % n); }
    else if (e.key === 'Enter') {
      // Typed an employee ID and pressed Enter at once: wait for the search, then open the exact match.
      if (this.searching() && idKey(this.query()) && !this.results().some((r) => r.kind === 'screen')) { this.enterPending = true; return; }
      if (n) this.go(this.results()[this.selected()]);
    }
  }

  protected go(r: Result): void {
    this.router.navigateByUrl(r.url);
    this.closed.emit();
  }
}
