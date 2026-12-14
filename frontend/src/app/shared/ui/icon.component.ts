import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ICONS, isIconName } from './icons';

/**
 * One icon, by Lucide name: <app-icon name="wallet" />. It is 1em square and takes the text colour,
 * so size and colour come from the surrounding font-size and color. "loader" spins on its own.
 * Decorative only (aria-hidden): put the meaning in the button's text or aria-label.
 */
@Component({
  selector: 'app-icon',
  template: `<i [class]="'pi ' + cls()"></i>`,
  styles: `
    :host { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 1em; height: 1em; line-height: 1; vertical-align: -0.125em; }
    i { font-size: 1em; line-height: 1; }
  `,
  host: { 'aria-hidden': 'true', '[class.spin]': "name() === 'loader'" },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IconComponent {
  readonly name = input.required<string>();
  protected readonly cls = computed(() => {
    const n = this.name();
    return isIconName(n) ? ICONS[n] : 'pi-circle';
  });
}
