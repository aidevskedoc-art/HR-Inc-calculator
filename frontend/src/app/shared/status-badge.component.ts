import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { STATUS_LABELS, STATUS_TONE, humanise } from '../core/utils/format';
import { SystemService } from '../core/services/system.service';

@Component({
  selector: 'app-status',
  template: `<span class="tag" [class]="'tag ' + tone()">{{ label() }}</span>`,
  styles: `.tag.audit { background: color-mix(in srgb, var(--audit) 14%, transparent); color: var(--audit); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusBadgeComponent {
  private readonly system = inject(SystemService);
  readonly status = input.required<string>();
  protected readonly tone = computed(() => STATUS_TONE[this.status()] ?? 'info');
  protected readonly label = computed(() => {
    // HR-only workflow: HR confirms the amount, nobody "approves" it (batches go straight from draft to paid).
    if (this.status() === 'APPROVED' && this.system.hrOnly()) return 'Confirmed';
    return (STATUS_LABELS as Record<string, string>)[this.status()] ?? humanise(this.status());
  });
}
