import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
  /** How long it stays, in ms (drives the shrinking time bar). */
  ms: number;
}

/** Small notifications in the corner. Shown by the root component (app.ts), so they work on every page. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  readonly toasts = signal<Toast[]>([]);

  ok(text: string): void {
    this.push('ok', text);
  }
  error(text: string): void {
    this.push('error', text, 7000);
  }
  info(text: string): void {
    this.push('info', text);
  }
  dismiss(id: number): void {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  private push(kind: Toast['kind'], text: string, ms = 4000): void {
    const id = this.nextId++;
    this.toasts.update((list) => [...list.slice(-3), { id, kind, text, ms }]);
    setTimeout(() => this.dismiss(id), ms);
  }
}
