import { Injectable, inject, signal } from '@angular/core';
import { Observable, of, shareReplay, tap } from 'rxjs';
import { ApiService, SystemInfo } from './api.service';

/**
 * Server facts shared by many screens (payout calendar, OCR, encryption, workflow), loaded once per session.
 * The payout months come from the active rule set, never from the browser.
 */
@Injectable({ providedIn: 'root' })
export class SystemService {
  private readonly api = inject(ApiService);
  private readonly state = signal<SystemInfo | null>(null);
  private request$: Observable<SystemInfo> | null = null;
  private loading = false;

  /** The info, or null until loaded. Reading it starts the load. */
  info(): SystemInfo | null {
    if (!this.state()) this.load();
    return this.state();
  }

  /** Loads once; later callers share the same answer (route guards wait for it). */
  ready(): Observable<SystemInfo> {
    const s = this.state();
    if (s) return of(s);
    this.request$ ??= this.api.system().pipe(
      tap({ next: (v) => this.state.set(v), error: () => { this.request$ = null; } }),
      shareReplay(1),
    );
    return this.request$;
  }

  load(): void {
    if (this.loading) return;
    this.loading = true;
    this.ready().subscribe({ next: () => { this.loading = false; }, error: () => { this.loading = false; } });
  }

  /**
   * True while the app is for the HR insurance team only: no Internal Audit step, no payout approval.
   * Also true until the server has answered, so audit screens never flash up.
   */
  hrOnly(): boolean {
    return (this.info()?.workflow ?? 'HR_ONLY') !== 'FULL';
  }

  /** True when payouts in this 'YYYY-MM' month need a CFO approval reference. */
  isExceptionMonth(yyyyMm: string): boolean {
    const months = this.state()?.payoutMonths ?? [1, 4, 7, 10];
    return !months.includes(Number((yyyyMm || '').slice(5, 7)));
  }
}
