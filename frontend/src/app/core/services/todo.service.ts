import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { API_BASE_URL } from '../config/api.config';
import { SystemService } from './system.service';

/** What is waiting for the signed-in user (GET /api/todo). Fields depend on the role. */
export interface Todo {
  missingDocs?: number;
  toCheck?: number;
  returned?: number;
  ready?: number;
  approvedForPayout?: number;
  unlinkedFiles?: number;
  reading?: number;
  batchesToMarkPaid?: number;
  withAudit?: number;
  batchesToApprove?: number;
}

export interface TodoLine {
  count: number;
  text: string;
  link: string;
  icon: string;
  tone: 'warn' | 'info' | 'ok';
}

/**
 * Keeps the to-do counts fresh: on start, after every navigation and every minute.
 * Screens call refresh() after an action so badges update at once.
 */
@Injectable({ providedIn: 'root' })
export class TodoService {
  private readonly http = inject(HttpClient);
  private readonly system = inject(SystemService);
  readonly todo = signal<Todo>({});
  private timer: ReturnType<typeof setInterval> | null = null;

  start(router: Router, destroyRef: DestroyRef): void {
    // A fresh start (e.g. the next person signing in) never shows the previous user's counts.
    this.todo.set({});
    this.refresh();
    const sub = router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => this.refresh());
    this.timer = setInterval(() => this.refresh(), 60_000);
    destroyRef.onDestroy(() => {
      sub.unsubscribe();
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.todo.set({}); // signed out: nothing of this user stays in memory
    });
  }

  refresh(): void {
    this.http.get<Todo>(`${API_BASE_URL}/todo`).subscribe({ next: (t) => this.todo.set(t), error: () => {} });
  }

  /** The bell's list: only lines with something waiting, most urgent first. */
  lines(): TodoLine[] {
    const t = this.todo();
    // HR-only workflow: HR confirms the amount (no Audit step) and marks batches paid (no approval).
    const hrOnly = this.system.hrOnly();
    // "Returned" claims are also in "to check"; list them once, under "returned".
    const toCheck = (t.toCheck ?? 0) - (t.returned ?? 0);
    const all: (TodoLine | null)[] = [
      t.returned ? { count: t.returned, text: 'returned by Audit — fix and resend', link: '/claims', icon: 'rotate-ccw', tone: 'warn' } : null,
      t.withAudit ? { count: t.withAudit, text: 'waiting for your audit', link: '/audit', icon: 'badge-check', tone: 'warn' } : null,
      t.batchesToApprove ? { count: t.batchesToApprove, text: 'payout batch(es) to approve', link: '/payouts', icon: 'wallet', tone: 'warn' } : null,
      toCheck > 0 ? { count: toCheck, text: 'claim(s) to check', link: '/claims', icon: 'search', tone: 'warn' } : null,
      t.ready ? { count: t.ready, text: hrOnly ? 'claim(s) calculated — check and confirm the amount' : 'claim(s) calculated — send to Audit', link: '/claims', icon: hrOnly ? 'check' : 'send', tone: 'info' } : null,
      t.unlinkedFiles ? { count: t.unlinkedFiles, text: 'file(s) not matched to an employee', link: '/upload', icon: 'link', tone: 'warn' } : null,
      t.missingDocs ? { count: t.missingDocs, text: 'claim(s) waiting for the policy file', link: '/claims', icon: 'file', tone: 'info' } : null,
      t.approvedForPayout ? { count: t.approvedForPayout, text: `${hrOnly ? 'confirmed' : 'approved'} claim(s) ready for a payout batch`, link: '/payouts', icon: 'wallet', tone: 'info' } : null,
      t.batchesToMarkPaid ? { count: t.batchesToMarkPaid, text: `${hrOnly ? 'payout' : 'approved'} batch(es) — download payroll file, mark paid`, link: '/payouts', icon: 'circle-check', tone: 'info' } : null,
      t.reading ? { count: t.reading, text: 'file(s) still being read', link: '/upload', icon: 'loader', tone: 'ok' } : null,
    ];
    return all.filter((l): l is TodoLine => !!l);
  }

  /** Number on the bell: things that need someone to act (not "reading"). */
  total(): number {
    return this.lines().filter((l) => l.tone !== 'ok').reduce((n, l) => n + l.count, 0);
  }
}
