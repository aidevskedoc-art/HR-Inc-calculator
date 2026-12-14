import { ChangeDetectionStrategy, Component, Directive, ElementRef, OnDestroy, inject, input, signal } from '@angular/core';
import { ConnectedPosition, Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';

type Side = 'top' | 'bottom' | 'left' | 'right';

const POSITIONS: Record<Side, ConnectedPosition[]> = {
  top: [
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -8 },
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
  ],
  bottom: [
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -8 },
  ],
  left: [
    { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -8 },
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: 8 },
  ],
  right: [
    { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: 8 },
    { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -8 },
  ],
};

let nextId = 0;

@Component({
  selector: 'app-tip-bubble',
  template: `<div class="tip-bubble" role="tooltip" [id]="id()">{{ text() }}</div>`,
  styles: `
    .tip-bubble {
      max-width: 22rem; padding: 8px 11px; font-size: 12.5px; line-height: 1.5; color: var(--ink);
      background: var(--glass-strong); border: 1px solid var(--glass-line); border-radius: var(--radius-sm);
      box-shadow: var(--shadow-lg); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
      animation: fade-in var(--dur-1) var(--ease) both;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TipBubbleComponent {
  readonly text = signal('');
  readonly id = signal('');
}

/**
 * Hover/focus help text in a small glass bubble: <span tip="What this means" tipPosition="top">…</span>.
 * Shows after a short delay, hides on leave, blur or Esc. Empty text shows nothing.
 */
@Directive({
  selector: '[tip]',
  host: {
    '(mouseenter)': 'show()',
    '(mouseleave)': 'hide()',
    '(focusin)': 'show()',
    '(focusout)': 'hide()',
    '(keydown.escape)': 'hide()',
    '[attr.aria-describedby]': 'open() ? id : null',
  },
})
export class TooltipDirective implements OnDestroy {
  readonly tip = input<string | null | undefined>('');
  readonly tipPosition = input<Side>('top');
  readonly tipDelay = input(250);

  private readonly overlay = inject(Overlay);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private ref: OverlayRef | null = null;
  protected readonly open = signal(false);
  protected readonly id = `tip-${nextId++}`;
  private timer: ReturnType<typeof setTimeout> | null = null;

  protected show(): void {
    const text = (this.tip() ?? '').trim();
    if (!text || this.ref) return;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.ref = this.overlay.create({
        positionStrategy: this.overlay.position().flexibleConnectedTo(this.host).withPositions(POSITIONS[this.tipPosition()]).withPush(true),
        scrollStrategy: this.overlay.scrollStrategies.close(),
        panelClass: 'app-tip-panel',
      });
      const bubble = this.ref.attach(new ComponentPortal(TipBubbleComponent)).instance;
      bubble.text.set(text);
      bubble.id.set(this.id);
      this.open.set(true);
    }, this.tipDelay());
  }

  protected hide(): void {
    this.clearTimer();
    this.ref?.dispose();
    this.ref = null;
    this.open.set(false);
  }

  ngOnDestroy(): void {
    this.hide();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
