import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { EMPTY, Subject, catchError, debounceTime, switchMap } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { ToastService } from '../../core/services/toast.service';
import { DocumentDetail, EmployeeItem } from '../../core/models/domain.model';
import { apiError, day } from '../../core/utils/format';
import { DayPipe, HumanisePipe, InrPipe } from '../../shared/pipes';
import { StatusBadgeComponent } from '../../shared/status-badge.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { docStatusInfo } from './document-status';

export interface DocumentDetailsData {
  id: number;
  /** Admin/HR: may link the document to an employee. */
  canLink: boolean;
  /** Open with the "Who is this?" search focused (the row's "Choose employee" button). */
  focus?: 'link';
}

/** 'linked' tells the list to reload. */
export type DocumentDetailsResult = 'linked' | undefined;

/** The reader's field path for each policy value, to flag values it was unsure of. */
const FIELD_PATHS: Record<string, string> = {
  insurer: 'insuranceCompany',
  policyNumber: 'policyNumber',
  policyholderName: 'policyHolder.name',
  startDate: 'policyStartDate',
  endDate: 'policyEndDate',
  sumInsured: 'premium.sumInsured',
  gst: 'premium.gst',
  totalPremium: 'premium.totalPremium',
};

/**
 * One uploaded policy file, opened from Upload → Policy documents: everything the app read from it
 * (policy, members), the file itself, and, when no employee was found, why and who it might be,
 * so HR can link it with the policy in front of them.
 */
@Component({
  selector: 'app-document-details',
  imports: [IconComponent, FormsModule, RouterLink, DayPipe, HumanisePipe, InrPipe, StatusBadgeComponent],
  templateUrl: './document-details.component.html',
  styleUrl: './document-details.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentDetailsComponent {
  protected readonly ref = inject<DialogRef<DocumentDetailsResult>>(DialogRef);
  protected readonly data = inject<DocumentDetailsData>(DIALOG_DATA);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly doc = signal<DocumentDetail | null>(null);
  protected readonly error = signal<string | null>(null);

  // The file itself
  protected readonly fileUrl = signal<SafeResourceUrl | null>(null);
  private rawUrl: string | null = null;
  protected readonly fileKind = signal<'pdf' | 'image' | null>(null);
  protected readonly fileLoading = signal(true);
  protected readonly fileError = signal<string | null>(null);

  // Choosing the employee
  protected query = '';
  private readonly search$ = new Subject<string>();
  protected readonly results = signal<EmployeeItem[] | null>(null);
  protected readonly linking = signal<number | null>(null);
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  protected readonly info = computed(() => docStatusInfo(this.doc()?.status ?? ''));
  protected readonly unlinked = computed(() => {
    const d = this.doc();
    return !!d && !d.employee && d.status !== 'DUPLICATE' && d.status !== 'UPLOADED';
  });
  /** Policy values the reader was not sure of: "check" next to them. */
  private readonly unsure = computed(() => {
    const low = new Set((this.doc()?.fields ?? []).filter((f) => f.confidence === 'low' || f.confidence === 'medium').map((f) => f.path));
    return new Set(Object.entries(FIELD_PATHS).filter(([, path]) => low.has(path)).map(([key]) => key));
  });
  protected readonly policyRows = computed(() => {
    const p = this.doc()?.policy;
    if (!p) return [];
    const u = this.unsure();
    return [
      { key: 'insurer', label: 'Insurer', text: p.insurer },
      { key: 'policyNumber', label: 'Policy no.', text: p.policyNumber, mono: true },
      { key: 'policyholderName', label: 'Policyholder', text: p.policyholderName },
      { key: 'planName', label: 'Plan', text: p.planName },
      { key: 'startDate', label: 'Policy start', date: p.startDate },
      { key: 'endDate', label: 'Policy end', date: p.endDate },
      { key: 'sumInsured', label: 'Sum insured', money: p.sumInsured },
      { key: 'premiumBeforeGst', label: 'Premium before GST', money: p.premiumBeforeGst, decimals: 2 },
      { key: 'gst', label: 'GST', money: p.gst, decimals: 2 },
      { key: 'totalPremium', label: 'Total premium', money: p.totalPremium, decimals: 2, strong: true },
      { key: 'receiptNumber', label: 'Receipt no.', text: p.receiptNumber, mono: true },
    ].map((r) => ({ ...r, check: u.has(r.key), empty: !(r.text ?? r.date ?? r.money) }));
  });

  constructor() {
    this.api.document(this.data.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => {
        this.doc.set(d);
        if (this.data.focus === 'link') setTimeout(() => this.searchBox()?.nativeElement.focus());
      },
      error: (err) => this.error.set(apiError(err, 'Could not open this document.')),
    });
    this.api.documentFile(this.data.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        this.rawUrl = URL.createObjectURL(blob);
        this.fileKind.set(blob.type === 'application/pdf' ? 'pdf' : 'image');
        // Our own blob, made from the signed-in download: safe to show.
        this.fileUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.rawUrl));
        this.fileLoading.set(false);
      },
      error: (err) => { this.fileLoading.set(false); this.fileError.set(apiError(err, 'The file could not be shown.')); },
    });
    // A failed search is reported and the next keystroke searches again.
    this.search$.pipe(
      debounceTime(250),
      switchMap((q) => this.api.employees({ q, size: 8 }).pipe(
        catchError((err) => { this.toast.error(apiError(err, 'Employee search failed. Try again.')); return EMPTY; }))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((r) => this.results.set(r.items));
    this.destroyRef.onDestroy(() => { if (this.rawUrl) URL.revokeObjectURL(this.rawUrl); });
  }

  protected onSearch(): void {
    const q = this.query.trim();
    if (q.length < 2) { this.results.set(null); return; }
    this.search$.next(q);
  }

  protected link(e: { id: number; fullName: string; employeeId: string }): void {
    if (this.linking()) return;
    this.linking.set(e.id);
    this.api.linkDocument(this.data.id, e.id).subscribe({
      next: () => {
        this.toast.ok(`Linked to ${e.employeeId} ${e.fullName}. A claim is open for verification.`);
        this.ref.close('linked');
      },
      error: (err) => { this.linking.set(null); this.toast.error(apiError(err)); },
    });
  }

  /** "Staff Nurse · Nursing · Secunderabad" (empty parts left out). */
  protected metaOf(...parts: (string | null | undefined)[]): string {
    return parts.filter((p) => !!p).join(' · ');
  }

  /** " · born 12-Apr-1980", or nothing when the date is not known. */
  protected bornText(dob: string | null | undefined, lead = ' · born '): string {
    return dob ? `${lead}${day(dob)}` : '';
  }

  protected download(): void {
    this.api.downloadDocument(this.data.id).subscribe({ error: (err) => this.toast.error(apiError(err, 'Could not download the document.')) });
  }
}
