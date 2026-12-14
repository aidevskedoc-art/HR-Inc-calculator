import { Directive, ElementRef, OnDestroy, effect, inject, input } from '@angular/core';
import { motionAllowed } from '../../core/services/theme.service';

/**
 * Counts a whole number up to its new value: <b [countUp]="claims"></b>.
 * Whole counts only — money is never animated through in-between values (amounts stay exact, D5).
 * Shows the final value straight away when motion is off (system setting or Appearance panel).
 */
@Directive({ selector: '[countUp]' })
export class CountUpDirective implements OnDestroy {
  readonly countUp = input<number | null | undefined>(null);
  /** Text shown while the value is unknown. */
  readonly countUpEmpty = input('—');

  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private shown = 0;
  private frame = 0;

  constructor() {
    effect(() => {
      const target = this.countUp();
      cancelAnimationFrame(this.frame);
      if (target === null || target === undefined || !Number.isFinite(target)) {
        this.el.nativeElement.textContent = this.countUpEmpty();
        return;
      }
      const to = Math.round(target);
      if (!motionAllowed() || to === this.shown) {
        this.show(to);
        return;
      }
      const from = this.shown;
      const start = performance.now();
      const ms = Math.min(1100, 450 + Math.abs(to - from) * 12);
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / ms);
        const eased = 1 - Math.pow(1 - t, 3);
        this.show(Math.round(from + (to - from) * eased));
        if (t < 1) this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    });
  }

  private show(n: number): void {
    this.shown = n;
    this.el.nativeElement.textContent = n.toLocaleString('en-IN');
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
  }
}

/** One rule for "may animate now" (Appearance switch and Windows setting): see theme.service.ts. */
export { motionAllowed };
