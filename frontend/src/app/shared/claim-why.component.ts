import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CalcExplanation, CalculationResult } from '../core/models/domain.model';
import { ToastService } from '../core/services/toast.service';
import { IconComponent } from './ui/icon.component';

/**
 * "Why is this claim not eligible?" in plain words: one block per reason with the facts of the claim,
 * the hospital policy rule, and what HR can do. "Copy for the employee" copies a ready message
 * (reasons and rules only; HR's next steps stay in the app).
 * Also used for INCOMPLETE results: details missing, so the claim cannot be calculated yet.
 */
@Component({
  selector: 'app-claim-why',
  imports: [IconComponent],
  template: `
    @if (calc(); as c) {
      <section class="why" [class.incomplete]="incomplete()" [attr.aria-label]="heading()">
        <div class="why-h">
          <app-icon class="hi" [name]="incomplete() ? 'circle-alert' : 'ban'" />
          <div class="grow">
            <b>{{ heading() }}</b>
            <span class="sub">{{ incomplete()
              ? 'Some details are missing, so the rules could not decide yet. Nothing has been refused.'
              : 'The hospital rules give no amount for this claim. Each reason below can be shared with the employee.' }}</span>
          </div>
          <button type="button" class="btn sm" (click)="copy()" title="Copies the reasons and the policy rules as plain text, to paste in a mail or chat">
            <app-icon name="copy" /> Copy for the employee
          </button>
        </div>

        @for (e of items(); track $index; let i = $index) {
          <div class="item">
            <div class="t"><span class="n">{{ i + 1 }}</span>{{ e.title }}</div>
            @if (e.why) { <p class="w">{{ e.why }}</p> }
            @if (e.rule) { <div class="rule"><app-icon name="book-open" /><span><b>Hospital policy:</b> {{ e.rule }}</span></div> }
            @if (e.fix) { <div class="fix"><app-icon name="arrow-right" /><span><b>What to do:</b> {{ e.fix }}</span></div> }
          </div>
        }
        @if (!c.explanations?.length) {
          <p class="old">This was calculated before full explanations were added. Calculate again to see the reasons in full.</p>
        }
      </section>
    }
  `,
  styles: `
    .why {
      --tone: var(--color-issue);
      position: relative; overflow: hidden;
      border: 1px solid color-mix(in srgb, var(--tone) 30%, transparent);
      background: color-mix(in srgb, var(--tone) 7%, var(--glass));
      border-radius: var(--radius); padding: 15px 16px 14px; margin-bottom: 14px;
    }
    .why::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 3px; background: var(--tone); box-shadow: 0 0 14px var(--tone); }
    .why.incomplete { --tone: var(--color-warn); }
    .why-h { display: flex; gap: 10px; align-items: flex-start; }
    .why-h > .hi { font-size: 18px; margin-top: 2px; color: var(--tone); }
    .why-h .grow { flex: 1; display: grid; gap: 2px; }
    .why-h b { font-size: 14.5px; color: var(--ink-strong); }
    .why-h .sub { font-size: 13px; color: var(--ink-2); }
    .item { margin-top: 10px; padding: 11px 12px; background: var(--color-surface); border: 1px solid var(--border); border-radius: 10px; display: grid; gap: 8px; }
    .t { font-weight: 650; font-size: 14px; color: var(--ink-strong); display: flex; align-items: center; gap: 8px; }
    .n { width: 20px; height: 20px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 11px; font-weight: 700; background: var(--tone); color: var(--color-bg); flex: none; }
    .w { margin: 0; font-size: 13.5px; line-height: 1.55; color: var(--ink); }
    .rule, .fix { display: flex; gap: 8px; font-size: 13px; line-height: 1.5; color: var(--ink-2); }
    .rule app-icon, .fix app-icon { margin-top: 3px; font-size: 13px; color: var(--muted); }
    .fix app-icon { color: var(--color-ok); }
    .old { margin: 8px 0 0; font-size: 12.5px; color: var(--muted); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClaimWhyComponent {
  private readonly toast = inject(ToastService);

  readonly calc = input.required<CalculationResult>();
  readonly claimNo = input('');
  readonly employee = input('');

  protected readonly incomplete = computed(() => this.calc().outcome === 'INCOMPLETE');
  protected readonly heading = computed(() => (this.incomplete() ? 'Cannot calculate yet: details missing' : 'Why this claim is not eligible'));

  /** The engine's explanations, or (older calculations) the short reason split into lines. */
  protected readonly items = computed<Partial<CalcExplanation>[]>(() => {
    const c = this.calc();
    if (c.explanations?.length) return c.explanations;
    return (c.reason || 'No amount payable').split('; ').map((title) => ({ title }));
  });

  protected copy(): void {
    const c = this.calc();
    const lines = [
      `Insurance premium reimbursement${this.claimNo() ? ` — claim ${this.claimNo()}` : ''}`,
      ...(this.employee() ? [`Employee: ${this.employee()}`] : []),
      this.incomplete() ? 'Result: cannot be calculated yet, some details are missing.' : 'Result: not eligible, no amount is payable.',
      '',
    ];
    this.items().forEach((e, i) => {
      lines.push(`${this.items().length > 1 ? `${i + 1}. ` : 'Reason: '}${e.title}`);
      if (e.why) lines.push(e.why);
      if (e.rule) lines.push(`Hospital policy: ${e.rule}`);
      lines.push('');
    });
    if (!c.explanations?.length && c.reason) lines.push(`(${c.reason})`);
    copyText(lines.join('\n').trim()).then(
      () => this.toast.ok('Explanation copied. Paste it in a mail or chat.'),
      () => this.toast.error('Could not copy. Select the text on the screen and copy it by hand.'),
    );
  }
}

/**
 * Clipboard API needs https or localhost, and the browser may still refuse it; on http://<LAN IP>
 * or after a refusal, fall back to a hidden text box and the older copy command.
 */
function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).catch(() => copyWithTextBox(text));
  }
  return copyWithTextBox(text);
}

function copyWithTextBox(text: string): Promise<void> {
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.appendChild(box);
  box.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  box.remove();
  return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}
