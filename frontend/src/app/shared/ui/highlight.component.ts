import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

interface Part { t: string; hit: boolean }

/**
 * Shows `text` with the part that matches the search box marked:
 *   <app-hl [text]="e.fullName" [q]="q()" />
 * Case is ignored. When the typed text is not found as it is, the match is tried on letters and digits only,
 * as employee IDs are searched ('ga 9560' marks 'GA9560'). No HTML is built from the text (plain text nodes only).
 */
@Component({
  selector: 'app-hl',
  template: `@for (p of parts(); track $index) {@if (p.hit) {<mark>{{ p.t }}</mark>} @else {<span>{{ p.t }}</span>}}`,
  styles: `
    :host { display: inline; }
    mark {
      color: inherit; border-radius: 3px; padding: 0 1px;
      background: color-mix(in srgb, var(--color-accent) 30%, transparent);
      box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-accent) 40%, transparent);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HighlightComponent {
  readonly text = input<string | null | undefined>('');
  readonly q = input<string | null | undefined>('');

  protected readonly parts = computed<Part[]>(() => {
    const text = this.text() ?? '';
    const q = (this.q() ?? '').trim();
    if (!text || !q) return [{ t: text, hit: false }];
    // 1. as typed, case ignored
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i >= 0) return split(text, i, i + q.length);
    // 2. letters and digits only (employee IDs): map the match back to the original characters
    const key = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!key) return [{ t: text, hit: false }];
    const pos: number[] = [];
    let flat = '';
    for (let k = 0; k < text.length; k++) {
      const ch = text[k].toUpperCase();
      if (/[A-Z0-9]/.test(ch)) { flat += ch; pos.push(k); }
    }
    const j = flat.indexOf(key);
    if (j < 0) return [{ t: text, hit: false }];
    return split(text, pos[j], pos[j + key.length - 1] + 1);
  });
}

function split(text: string, from: number, to: number): Part[] {
  return [
    { t: text.slice(0, from), hit: false },
    { t: text.slice(from, to), hit: true },
    { t: text.slice(to), hit: false },
  ].filter((p) => p.t !== '');
}
