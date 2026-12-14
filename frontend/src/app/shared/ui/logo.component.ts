import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * The hospital's logo: the orange six-petal flower, on a see-through background so it sits on dark and light alike.
 * File: public/logo.png (256px, made from the client's logo; the tab icon public/favicon.png is the same flower at 64px).
 * Decorative here (alt=""): the app name or the link's aria-label next to it says what it is.
 */
@Component({
  selector: 'app-logo',
  template: `<img class="mark" src="logo.png" alt="" [attr.width]="size()" [attr.height]="size()" draggable="false" />`,
  styles: `
    :host { display: inline-grid; flex: none; }
    .mark { display: block; user-select: none; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LogoComponent {
  readonly size = input(36);
}
