import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, effect, inject, signal, viewChild } from '@angular/core';
import { ThemeService } from '../../core/services/theme.service';
import { Scene, createScene, readSceneColours } from './scene';

/**
 * Full-screen WebGL scene behind every page (see scene.ts). Fades in once the first frame is drawn;
 * without WebGL nothing shows and the CSS glows on <html> stay the background.
 * Animations off (Appearance panel or Windows "reduce motion"): one still frame.
 */
@Component({
  selector: 'app-background',
  template: `<canvas #canvas class="bg-canvas" [class.ready]="ready()" aria-hidden="true"></canvas>`,
  styles: `
    :host { display: contents; }
    .bg-canvas {
      position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: -1; pointer-events: none;
      opacity: 0; transition: opacity 1.2s ease;
    }
    .bg-canvas.ready { opacity: 1; }
    @media print { .bg-canvas { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BackgroundComponent {
  private readonly theme = inject(ThemeService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly ready = signal(false);
  private scene: Scene | null = null;

  constructor() {
    afterNextRender(() => {
      try {
        this.scene = createScene(this.canvas().nativeElement, readSceneColours());
      } catch {
        this.scene = null;
      }
      if (!this.scene) return;
      this.scene.onReady(() => this.ready.set(true));
      this.scene.setRunning(this.theme.motion());
    });

    // Follow light/dark and the animations switch.
    effect(() => {
      this.theme.theme();
      const motion = this.theme.motion();
      if (!this.scene) return;
      this.scene.setColours(readSceneColours());
      this.scene.setRunning(motion);
    });

    inject(DestroyRef).onDestroy(() => this.scene?.destroy());
  }
}
