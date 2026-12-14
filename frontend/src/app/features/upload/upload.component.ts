import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpEventType } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Subject, catchError, debounceTime, interval, switchMap } from 'rxjs';
import { ApiService, ClaimImportPreview, DocumentDeleted, EmployeeImportPreview } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../core/services/confirm.service';
import { DocumentItem } from '../../core/models/domain.model';
import { Dialog } from '@angular/cdk/dialog';
import { DocumentDetailsComponent, DocumentDetailsData, DocumentDetailsResult } from './document-details.component';
import { Unit } from '../../core/models/user.model';
import { apiError } from '../../core/utils/format';
import { TooltipDirective } from '../../shared/ui/tooltip.directive';
import { DateTimePipe, DayPipe, HumanisePipe, InrPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { HelpPanelComponent } from '../../shared/help-panel.component';
import { ALL_DOCS, DOC_STATUSES, docStatusInfo } from './document-status';
import { IconComponent } from '../../shared/ui/icon.component';

type Tab = 'documents' | 'claims' | 'master';

/** Tooltip on each row's status: what it means and what to do. */
const STATUS_HELP: Record<string, string> = Object.fromEntries(
  DOC_STATUSES.map((s) => [s.key, `${s.label}: ${s.meaning} Next: ${s.next}`]),
);

/** A file whose claim is with Audit, confirmed or paid can no longer be deleted (checked again on the server). */
const LOCKED_CLAIM = ['IN_AUDIT', 'APPROVED', 'PAID'];

/** What happens to the claim a deleted file was in (the rules are in the server). */
const CLAIM_EFFECT = 'A claim with other files goes back to Verify. A claim left with no file waits for documents again if it came from Darwinbox; otherwise it is removed.';

/** The toast after a delete: what went, and what happened to the claims. */
function deletedText(deleted: DocumentDeleted[]): string {
  const copies = deleted.reduce((n, r) => n + r.copies, 0);
  const head = deleted.length === 1 ? `Deleted ${deleted[0].name}.` : `Deleted ${deleted.length} files.`;
  const parts = [head];
  if (copies) parts.push(copies === 1 ? '1 duplicate copy deleted too.' : `${copies} duplicate copies deleted too.`);
  const claims = deleted.flatMap((r) => r.claims.map((c) => c.text));
  if (claims.length <= 3) parts.push(...claims);
  else parts.push(`${claims.length} claims changed: open Claims to check them.`);
  return parts.join(' ');
}

/** How a document found its employee: shown under the employee's name. */
const LINK_HELP: Record<string, { label: string; help: string }> = {
  FILE_NAME: { label: 'File name', help: 'The file name starts with this employee ID (e.g. AD7234_Nov26.pdf).' },
  ADDRESS_ID: { label: 'ID on policy', help: 'The policy prints this employee ID in the address, e.g. "N66882, C/O Yashoda Hospital" (company policies).' },
  POLICY_NO: { label: 'Policy no.', help: 'The policy number on the document is the same as the "Policy no" of this employee in the master (company policy).' },
  NAME_DOB: { label: 'Name + DOB', help: 'The "Self" person on the policy has this employee\'s name and exact date of birth from the master.' },
  MANUAL: { label: 'Chosen by HR', help: 'HR picked this employee with "Choose employee".' },
};

@Component({
  selector: 'app-upload',
  imports: [IconComponent, FormsModule, RouterLink, TooltipDirective,DateTimePipe, DayPipe, HumanisePipe, InrPipe, StatusBadgeComponent, HelpPanelComponent],
  templateUrl: './upload.component.html',
  styleUrl: './upload.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UploadComponent implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly dialog = inject(Dialog);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly tab = signal<Tab>('documents');
  protected readonly system = signal<{ ocr: { tesseract: boolean; pdftoppm: boolean }; encryption: boolean } | null>(null);

  // ---------------------------------------------------------------- documents
  protected readonly dragging = signal(false);
  protected readonly uploading = signal(false);
  protected readonly progress = signal(0);
  protected readonly docs = signal<DocumentItem[]>([]);
  protected readonly docTotal = signal(0);
  protected readonly queue = signal(0);
  protected readonly statusCounts = signal<Record<string, number>>({});
  protected readonly docFilter = signal('');
  protected readonly docQuery = signal('');
  private readonly docSearch$ = new Subject<void>();

  // Status cards and the "what it means / what was done / what next" box
  protected readonly statusCards = [ALL_DOCS, ...DOC_STATUSES];
  protected readonly filterInfo = computed(() => docStatusInfo(this.docFilter()));
  protected readonly allCount = computed(() => Object.values(this.statusCounts()).reduce((a, b) => a + b, 0));

  // Problems shown on the page (not only as toasts that disappear)
  protected readonly loadError = signal<string | null>(null);
  protected readonly refreshProblem = signal(false);
  protected readonly uploadProblems = signal<{ name: string; error: string }[]>([]);

  // Download: one file, or the ticked ones as a zip. Names come from the server: "AD7234_Nov26.pdf".
  protected readonly maxZip = 150;
  protected readonly selected = signal(new Set<number>());
  /** Ticked documents that are still in the list (filters and refreshes can drop some). */
  protected readonly selectedDocs = computed(() => this.docs().filter((d) => this.selected().has(d.id)));
  protected readonly allSelected = computed(() => this.docs().length > 0 && this.selectedDocs().length === this.docs().length);
  protected readonly downloading = signal(false);

  // Delete (Admin/HR): erased for good. Files that could not be deleted are listed on the page.
  protected readonly deleting = signal(false);
  protected readonly deleteProblems = signal<{ name: string; error: string }[]>([]);
  protected readonly lockedSelected = computed(() => this.selectedDocs().filter((d) => this.isLocked(d)));


  // ---------------------------------------------------------------- Excel imports
  protected readonly units = signal<Unit[]>([]);
  protected masterUnit: number | null = null;
  protected readonly busy = signal(false);
  protected readonly claimPreview = signal<ClaimImportPreview | null>(null);
  protected readonly masterPreview = signal<EmployeeImportPreview | null>(null);
  protected readonly masterFilter = signal<'' | 'NEW' | 'UPDATE' | 'SAME'>('');
  protected readonly masterRows = computed(() => {
    const p = this.masterPreview();
    if (!p) return [];
    const f = this.masterFilter();
    return (f ? p.preview.filter((r) => r.change === f) : p.preview).slice(0, 300);
  });

  ngOnInit(): void {
    const t = this.route.snapshot.queryParamMap.get('tab');
    if (t === 'claims' || t === 'master') this.tab.set(t);
    this.api.system().subscribe({ next: (s) => this.system.set(s), error: () => undefined });
    this.api.units().subscribe({ next: (u) => this.units.set(u), error: () => undefined });
    this.loadDocs();
    this.docSearch$.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadDocs());
    // While documents are being read, refresh the list every 4 seconds.
    // A failed refresh is shown on the page and the next tick tries again (the timer never stops).
    interval(4000)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        switchMap(() => (this.queue() > 0 && this.tab() === 'documents'
          ? this.api.documents(this.docParams()).pipe(catchError(() => { this.refreshProblem.set(true); return EMPTY; }))
          : EMPTY)),
      )
      .subscribe((r) => this.applyDocs(r));
  }

  // ---------------------------------------------------------------- documents
  private docParams() {
    return { status: this.docFilter(), q: this.docQuery(), size: 100 };
  }

  protected loadDocs(): void {
    this.api.documents(this.docParams()).subscribe({
      next: (r) => this.applyDocs(r),
      error: (err) => this.loadError.set(apiError(err, 'The document list could not be loaded.')),
    });
  }

  private applyDocs(r: { items: DocumentItem[]; total: number; queue: number; statusCounts: Record<string, number> }): void {
    this.docs.set(r.items);
    this.docTotal.set(r.total);
    this.queue.set(r.queue);
    this.statusCounts.set(r.statusCounts);
    this.loadError.set(null);
    this.refreshProblem.set(false);
  }

  /** "Being read now" / "Waiting: 3 ahead" for a document in the reading queue. */
  protected queueText(d: DocumentItem): string {
    if (d.queuePosition === 0) return 'Being read now…';
    if (d.queuePosition) return `Waiting to be read: ${d.queuePosition} ${d.queuePosition === 1 ? 'file' : 'files'} ahead`;
    return 'Waiting to be read';
  }

  /** Plain-words reasons for this document (older servers send one joined `note`). */
  protected notesOf(d: DocumentItem): string[] {
    return d.notes ?? (d.note ? d.note.split(' · ') : []);
  }

  /** Tone of a document status; the same word is also a `.tag` class (ok, warn, bad, info, muted). */
  protected toneOf(status: string): string {
    return docStatusInfo(status)?.tone ?? 'muted';
  }

  /** Document status in the same words as the cards ("Not linked", "Enter by hand"...). */
  protected labelOf(status: string): string {
    return docStatusInfo(status)?.label ?? status;
  }

  protected setDocFilter(status: string): void {
    this.docFilter.set(status);
    this.loadDocs();
  }

  protected onDocSearch(value: string): void {
    this.docQuery.set(value);
    this.docSearch$.next();
  }

  protected onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragging.set(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    this.upload(files);
  }

  protected onPick(e: Event): void {
    const input = e.target as HTMLInputElement;
    this.upload(Array.from(input.files ?? []));
    input.value = '';
  }

  private upload(all: File[]): void {
    // Files we can already tell are wrong are listed with the reason, and the rest still go up.
    const problems: { name: string; error: string }[] = [];
    const files: File[] = [];
    for (const f of all) {
      if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) problems.push({ name: f.name, error: 'Only PDF, JPG and PNG files are accepted. Save it as PDF and upload that.' });
      else if (f.size > 25 * 1024 * 1024) problems.push({ name: f.name, error: 'Larger than 25 MB. Upload a smaller copy (for example only the policy schedule pages).' });
      else if (f.size === 0) problems.push({ name: f.name, error: 'The file is empty (0 bytes). Check the original and upload it again.' });
      else files.push(f);
    }
    this.uploadProblems.set(problems);
    if (!files.length) {
      if (problems.length) this.toast.error('No file was uploaded: see the list of problems on the page.');
      return;
    }
    // Upload in chunks of 25 files so one request never gets too large.
    const chunks: File[][] = [];
    for (let i = 0; i < files.length; i += 25) chunks.push(files.slice(i, i + 25));
    this.uploading.set(true);
    this.progress.set(0);
    let done = 0;
    let stored = 0;
    let dups = 0;
    const finish = () => {
      this.uploading.set(false);
      this.uploadProblems.set([...problems]);
      const parts = [`${stored} document(s) uploaded`];
      if (dups) parts.push(`${dups} duplicate(s) found`);
      if (problems.length) parts.push(`${problems.length} not uploaded (see the list)`);
      const message = `${parts.join(', ')}.${stored ? ' Reading has started.' : ''}`;
      if (problems.length) this.toast.info(message);
      else this.toast.ok(message);
      this.loadDocs();
    };
    const next = () => {
      const chunk = chunks.shift();
      if (!chunk) return finish();
      this.api.uploadDocuments(chunk).subscribe({
        next: (ev) => {
          if (ev.type === HttpEventType.UploadProgress && ev.total) {
            this.progress.set(Math.round(((done + (ev.loaded / ev.total) * chunk.length) / files.length) * 100));
          } else if (ev.type === HttpEventType.Response && ev.body) {
            done += chunk.length;
            stored += ev.body.results.filter((r) => r.ok && !r.duplicateOf).length;
            dups += ev.body.results.filter((r) => r.duplicateOf).length;
            for (const r of ev.body.results.filter((x) => !x.ok)) problems.push({ name: r.name, error: r.error ?? 'Not uploaded.' });
            this.queue.set(ev.body.queue);
            next();
          }
        },
        error: (err) => {
          // This batch and the ones after it did not go up: list them so nothing is silently lost.
          const reason = apiError(err, 'The upload stopped (connection or server problem).');
          for (const f of [chunk, ...chunks].flat()) problems.push({ name: f.name, error: `${reason} Upload this file again.` });
          chunks.length = 0;
          finish();
        },
      });
    };
    next();
  }

  protected clearUploadProblems(): void {
    this.uploadProblems.set([]);
  }

  protected toggleDoc(id: number): void {
    const s = new Set(this.selected());
    if (s.has(id)) s.delete(id); else s.add(id);
    this.selected.set(s);
  }

  protected toggleAllDocs(): void {
    this.selected.set(this.allSelected() ? new Set() : new Set(this.docs().map((d) => d.id)));
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected downloadOne(d: DocumentItem): void {
    this.api.downloadDocument(d.id).subscribe({ error: (err) => this.toast.error(apiError(err, 'Could not download the document.')) });
  }

  protected downloadSelected(): void {
    const ids = this.selectedDocs().map((d) => d.id);
    if (!ids.length) return;
    if (ids.length > this.maxZip) {
      this.toast.error(`Choose at most ${this.maxZip} documents at a time.`);
      return;
    }
    // One file needs no zip.
    const req = ids.length === 1 ? this.api.downloadDocument(ids[0]) : this.api.downloadDocuments(ids);
    this.downloading.set(true);
    req.subscribe({
      next: () => {
        this.downloading.set(false);
        this.toast.ok(ids.length === 1 ? 'Document downloaded.' : `${ids.length} documents downloaded as one zip.`);
      },
      error: (err) => { this.downloading.set(false); this.toast.error(apiError(err, 'Could not download the documents.')); },
    });
  }

  protected reread(d: DocumentItem): void {
    this.api.rereadDocument(d.id).subscribe({
      next: () => { this.toast.info('Reading again…'); this.queue.set(this.queue() + 1); this.loadDocs(); },
      error: (err) => this.toast.error(apiError(err)),
    });
  }

  // ---------------------------------------------------------------- delete
  protected isLocked(d: DocumentItem): boolean {
    return !!d.claim && LOCKED_CLAIM.includes(d.claim.status);
  }

  protected lockedTip(d: DocumentItem): string {
    const where = d.claim?.status === 'IN_AUDIT' ? 'with Audit' : d.claim?.status === 'APPROVED' ? 'confirmed' : 'paid';
    return `Cannot delete: claim ${d.claim?.claimNo} is already ${where}.`;
  }

  protected async deleteOne(d: DocumentItem): Promise<void> {
    if (this.isLocked(d) || this.deleting()) return;
    const lines = [
      `File: ${d.name}`,
      `Employee: ${d.employee ? `${d.employee.employeeId} · ${d.employee.fullName}` : 'not linked yet'}`,
      `Claim: ${d.claim ? d.claim.claimNo : 'none'}`,
      '',
      'The file is erased for good, with any duplicate copies of it. This cannot be undone.',
    ];
    if (d.claim) lines.push(CLAIM_EFFECT);
    const ok = await this.confirm.ask({ title: 'Delete this file?', message: lines.join('\n'), ok: 'Delete for good', danger: true });
    if (!ok) return;
    this.deleting.set(true);
    this.api.deleteDocument(d.id).subscribe({
      next: (r) => {
        this.deleting.set(false);
        this.toast.ok(deletedText([r]));
        this.afterDelete([r]);
      },
      error: (err) => {
        this.deleting.set(false);
        this.toast.error(apiError(err, 'Could not delete the file.'));
        this.loadDocs();
      },
    });
  }

  protected async deleteSelected(): Promise<void> {
    if (this.deleting()) return;
    const locked = this.lockedSelected();
    const go = this.selectedDocs().filter((d) => !this.isLocked(d));
    if (!go.length) {
      this.toast.error('None of the ticked files can be deleted: their claims are already with Audit, confirmed or paid.');
      return;
    }
    if (go.length > this.maxZip) {
      this.toast.error(`Choose at most ${this.maxZip} files at a time.`);
      return;
    }
    const claims = new Set(go.filter((d) => d.claim).map((d) => d.claim!.claimNo)).size;
    const lines = [
      `${go.length === 1 ? '1 file is' : `${go.length} files are`} erased for good, with any duplicate copies. This cannot be undone.`,
      claims ? `${claims === 1 ? '1 claim is' : `${claims} claims are`} affected. ${CLAIM_EFFECT}` : 'None of these files is in a claim.',
    ];
    if (locked.length) {
      lines.push(`${locked.length === 1 ? '1 ticked file is' : `${locked.length} ticked files are`} skipped: the claim is already with Audit, confirmed or paid.`);
    }
    const ok = await this.confirm.ask({
      title: go.length === 1 ? 'Delete 1 file?' : `Delete ${go.length} files?`,
      message: lines.join('\n\n'),
      ok: go.length === 1 ? 'Delete for good' : `Delete ${go.length} for good`,
      danger: true,
    });
    if (!ok) return;
    this.deleting.set(true);
    const names = new Map(this.docs().map((d) => [d.id, d.name]));
    this.api.deleteDocuments(go.map((d) => d.id)).subscribe({
      next: (r) => {
        this.deleting.set(false);
        const problems = [
          ...locked.map((d) => ({ name: d.name, error: this.lockedTip(d) })),
          ...r.skipped.map((s) => ({ name: names.get(s.id) ?? `File #${s.id}`, error: s.reason })),
        ];
        this.deleteProblems.set(problems);
        const text = r.deleted.length ? deletedText(r.deleted) : 'No file was deleted.';
        if (problems.length) this.toast.info(`${text} ${problems.length} not deleted (see the list).`);
        else this.toast.ok(text);
        this.afterDelete(r.deleted);
      },
      error: (err) => {
        this.deleting.set(false);
        this.toast.error(apiError(err, 'Could not delete the files.'));
        this.loadDocs();
      },
    });
  }

  protected clearDeleteProblems(): void {
    this.deleteProblems.set([]);
  }

  /** Untick what is gone and reload the list (counts and claims changed too). */
  private afterDelete(deleted: DocumentDeleted[]): void {
    const gone = new Set(deleted.flatMap((r) => [r.id, ...r.copyIds]));
    this.selected.set(new Set([...this.selected()].filter((id) => !gone.has(id))));
    this.loadDocs();
  }

  /**
   * What was read from a file, next to the file itself. For an unlinked policy also why it did not link
   * and possible employees; "Choose employee" opens it with the search ready.
   */
  protected openDetails(d: DocumentItem, focus?: 'link'): void {
    const ref = this.dialog.open<DocumentDetailsResult, DocumentDetailsData>(DocumentDetailsComponent, {
      data: { id: d.id, canLink: this.auth.hasRole('ADMIN', 'HR'), focus },
      width: '1240px',
      maxWidth: '96vw',
      ariaLabelledBy: 'dd-title',
      backdropClass: 'app-dialog-backdrop',
      panelClass: 'app-dialog-panel',
      autoFocus: 'dialog',
      restoreFocus: true,
    });
    ref.closed.subscribe((r) => { if (r === 'linked') this.loadDocs(); });
  }

  protected readonly statusHelp = STATUS_HELP;

  protected linkLabel(method: string | null): string {
    return LINK_HELP[method ?? '']?.label ?? '';
  }

  protected linkHelp(method: string | null): string {
    return LINK_HELP[method ?? '']?.help ?? '';
  }

  // ---------------------------------------------------------------- Darwinbox claims
  protected previewClaims(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.busy.set(true);
    this.api.previewClaimImport(file).subscribe({
      next: (p) => { this.busy.set(false); this.claimPreview.set(p); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected commitClaims(): void {
    const p = this.claimPreview();
    if (!p) return;
    this.busy.set(true);
    this.api.commitClaimImport(p.batchId).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.claimPreview.set(null);
        const added = r.filled ? ` Darwinbox rows added to ${r.filled} earlier claim(s) for the HR sheet (Reports).` : '';
        this.toast.ok(r.claims ? `${r.claims} claim(s) imported. Upload their policy documents next.${added}` : `Nothing new to import.${added}`);
      },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  // ---------------------------------------------------------------- employee master
  protected previewMaster(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.busy.set(true);
    this.api.previewEmployeeImport(file, this.masterUnit).subscribe({
      next: (p) => { this.busy.set(false); this.masterPreview.set(p); this.masterFilter.set(''); },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected commitMaster(): void {
    const p = this.masterPreview();
    if (!p) return;
    this.busy.set(true);
    this.api.commitEmployeeImport(p.batchId).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.masterPreview.set(null);
        const skipped = r.otherUnit ? ` ${r.otherUnit} rows of another unit were skipped.` : '';
        this.toast.ok(`${r.employees} employees and ${r.companyPolicies} company policies saved.${skipped}`);
      },
      error: (err) => { this.busy.set(false); this.toast.error(apiError(err)); },
    });
  }

  protected discard(kind: 'claims' | 'master'): void {
    const p = kind === 'claims' ? this.claimPreview() : this.masterPreview();
    if (!p) return;
    this.api.discardImport(p.batchId).subscribe({ next: () => undefined, error: () => undefined });
    if (kind === 'claims') this.claimPreview.set(null);
    else this.masterPreview.set(null);
  }
}
