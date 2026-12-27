import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule, DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import * as XLSX from 'xlsx';
import { catchError, debounceTime, filter, finalize, forkJoin, fromEvent, of, Subscription } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { Closing, DailyClosingTransaction, Page, Register, Session } from '../../models/operations.models';
import { formatFundLabel, formatInrMoney, getLocalDateString, hasCashDifference } from '../../models/operations.utils';

@Component({
  selector: 'app-daily-closing',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    DatePipe,
    RouterLink,
    AppFormValidationDirective,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './daily-closing.component.html',
  styleUrl: './daily-closing.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DailyClosingComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly saving = signal(false);
  readonly today = getLocalDateString();

  readonly rows = signal<Closing[]>([]);
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);

  readonly dailyTransactions = signal<DailyClosingTransaction[]>([]);
  readonly dailyTransactionsLoading = signal(false);
  readonly showDailyTransactions = signal(false);
  readonly dailyPreview = signal<any | null>(null);
  readonly openDailySessions = signal<Session[]>([]);
  readonly openDailySessionsLoading = signal(false);
  readonly openDailySessionsLoadError = signal(false);
  readonly previewLoading = signal(false);
  readonly previewError = signal<string | null>(null);
  readonly previewUpdatedAt = signal<Date | null>(null);
  readonly closingFromDate = signal('');
  readonly closingToDate = signal('');
  readonly selectedClosing = signal<Closing | null>(null);

  private dailyPreviewRequest: Subscription | null = null;
  private dailyPreviewSequence = 0;
  private previewKey = '';

  readonly dailyForm = this.fb.group({
    businessDate: [this.today, Validators.required],
    notes: ['', Validators.maxLength(1000)],
    accountActualBalance: [null as number | null, [Validators.min(0)]],
    accountReconciliationNotes: ['', Validators.maxLength(1000)]
  });

  readonly openSessionsForSelectedDate = computed(() => {
    const selectedDate = this.dailyForm?.controls?.businessDate?.value;
    const all = this.openDailySessions();
    if (!selectedDate) return all;
    return all.filter(s => !s.openedAt || s.openedAt.slice(0, 10) === selectedDate);
  });

  get canPerformClosing(): boolean { return this.auth.hasPermission('DAILY_CLOSING.PERFORM'); }

  ngOnInit(): void {
    this.loadClosings();
    this.loadOpenSessionsForDailyClosing();
    this.previewDailyClosing();

    // Debounce preview refreshes so typing does not trigger a request for every
    // character. Keep the current preview visible while the refreshed one loads.
    this.dailyForm.controls.businessDate.valueChanges
      .pipe(debounceTime(350), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.invalidateAndRefreshDailyPreview());
    this.dailyForm.controls.accountActualBalance.valueChanges
      .pipe(debounceTime(500), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.invalidateAndRefreshDailyPreview());
    this.dailyForm.controls.accountReconciliationNotes.valueChanges
      .pipe(debounceTime(500), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.invalidateAndRefreshDailyPreview());

    // Refresh the preview when the user returns to this tab.
    fromEvent(document, 'visibilitychange')
      .pipe(
        filter(() => document.visibilityState === 'visible'),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        this.loadOpenSessionsForDailyClosing();
        this.previewDailyClosing();
      });
  }

  printDailyClosing(): void {
    window.print();
  }

  loadDailyTransactions(): void {
    const businessDate = this.dailyForm.controls.businessDate.value;
    if (!businessDate) return;
    this.showDailyTransactions.set(true);
    this.dailyTransactionsLoading.set(true);
    this.http.get<DailyClosingTransaction[]>(`${this.base}/daily-closings/transactions`, {
      params: new HttpParams().set('businessDate', businessDate)
    }).pipe(finalize(() => this.dailyTransactionsLoading.set(false)))
      .subscribe({
        next: list => this.dailyTransactions.set(list ?? []),
        error: () => this.toast.error('Could not load transaction details for this business date.')
      });
  }

  loadOpenSessionsForDailyClosing(): void {
    this.openDailySessionsLoading.set(true);
    this.openDailySessionsLoadError.set(false);
    let loadFailed = false;
    forkJoin({
      registers: this.http.get<Register[]>(`${this.base}/cash-registers`).pipe(
        catchError(() => { loadFailed = true; return of([] as Register[]); })
      ),
      sessions: this.http.get<Page<Session>>(`${this.base}/cash-registers/sessions/paged`, {
        params: new HttpParams().set('status', 'OPEN').set('page', '0').set('size', '100')
      }).pipe(catchError(() => {
        loadFailed = true;
        return of({ content: [], page: 0, size: 100, totalElements: 0, totalPages: 0 } as Page<Session>);
      }))
    }).pipe(finalize(() => this.openDailySessionsLoading.set(false))).subscribe(({ sessions }) => {
      const open = sessions.content ?? [];
      this.openDailySessions.set(open);
      this.openDailySessionsLoadError.set(loadFailed);
    });
  }

  loadClosings(): void {
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.page())).set('size', '20').set('sortBy', 'businessDate').set('sortDir', 'desc');
    if (this.closingFromDate()) params = params.set('fromDate', this.closingFromDate());
    if (this.closingToDate()) params = params.set('toDate', this.closingToDate());
    this.http.get<Page<Closing>>(`${this.base}/daily-closings/paged`, { params })
      .pipe(finalize(() => { this.loading.set(false); this.hasLoadedOnce.set(true); }))
      .subscribe({
        next: r => {
          this.rows.set(r.content ?? []);
          this.totalPages.set(r.totalPages ?? 0);
          this.totalElements.set(r.totalElements ?? 0);
        },
        error: () => this.toast.error('Daily closing history could not be loaded.')
      });
  }

  invalidateAndRefreshDailyPreview(): void {
    ++this.dailyPreviewSequence;
    this.dailyPreviewRequest?.unsubscribe();
    this.dailyPreviewRequest = null;
    this.previewLoading.set(false);
    this.previewError.set(null);
    this.previewDailyClosing();
  }

  previewDailyClosing(): void {
    const date = this.dailyForm.controls.businessDate.value;
    if (!date) {
      this.dailyPreview.set(null);
      this.previewError.set('Select a business date before generating the preview.');
      return;
    }

    const accountActualBalance = this.dailyForm.controls.accountActualBalance.value;
    const accountReconciliationNotes = this.dailyForm.controls.accountReconciliationNotes.value?.trim() ?? '';
    const previewKey = `${date}|${accountActualBalance ?? ''}|${accountReconciliationNotes}`;
    this.previewKey = previewKey;
    const sequence = ++this.dailyPreviewSequence;
    this.dailyPreviewRequest?.unsubscribe();
    this.previewLoading.set(true);
    this.previewError.set(null);

    let params = new HttpParams().set('businessDate', date);
    if (accountActualBalance !== null && accountActualBalance !== undefined) {
      params = params.set('accountActualBalance', String(accountActualBalance));
    }
    if (accountReconciliationNotes) {
      params = params.set('accountReconciliationNotes', accountReconciliationNotes);
    }

    this.dailyPreviewRequest = this.http.get<any>(`${this.base}/daily-closings/preview`, { params })
      .pipe(finalize(() => {
        if (sequence === this.dailyPreviewSequence) {
          this.previewLoading.set(false);
        }
      }))
      .subscribe({
        next: preview => {
          if (sequence !== this.dailyPreviewSequence || this.previewKey !== previewKey) {
            return;
          }
          if (!preview || !preview.businessDate || !preview.summary) {
            this.previewError.set('The server returned an incomplete daily-closing preview. Please refresh and try again.');
            return;
          }
          // API LocalDate values are ISO yyyy-MM-dd; normalize defensively.
          const responseDate = String(preview.businessDate).slice(0, 10);
          if (responseDate !== date) {
            this.previewError.set(`Preview date mismatch. Requested ${date}, received ${responseDate}.`);
            return;
          }
          this.dailyPreview.set({ ...preview, businessDate: responseDate });
          this.previewUpdatedAt.set(new Date());
        },
        error: error => {
          this.dailyPreview.set(null);
          this.previewError.set(error?.error?.message || error?.error?.detail ||
            `Could not generate the preview for ${date}. Check DAILY_CLOSING.VIEW permission and backend logs.`);
          this.toast.error(this.previewError() || 'Daily-closing preview failed.');
        }
      });
  }

  performClosing(): void {
    if (this.dailyForm.invalid || this.saving()) { this.dailyForm.markAllAsTouched(); return; }
    const v = this.dailyForm.getRawValue();
    const preview = this.dailyPreview();
    const accountActualBalance = v.accountActualBalance ?? '';
    const accountNotes = v.accountReconciliationNotes?.trim() ?? '';
    const currentKey = `${v.businessDate}|${accountActualBalance}|${accountNotes}`;
    if (!preview
      || preview.businessDate !== v.businessDate
      || preview.canClose !== true
      || this.previewKey !== currentKey
      || preview.alreadyClosed) {
      this.toast.error('Load a valid closing preview and resolve all blocking issues before finalizing.');
      return;
    }

    const summary = preview.summary;
    const confirmed = window.confirm(
      `Finalize Business Day for ${v.businessDate}?\n\n`
      + `Sales: ${this.money(summary.salesTotal)}\n`
      + `Purchases: ${this.money(summary.purchaseTotal)}\n`
      + `Expenses: ${this.money(summary.expenseTotal)}\n`
      + `Cash difference: ${this.money(summary.cashDifferenceTotal)}\n`
      + `Petty cash difference: ${this.money(summary.pettyCashDifferenceTotal)}\n`
      + `Account difference: ${this.money(summary.accountDifferenceTotal)}`
    );
    if (!confirmed) return;

    this.saving.set(true);
    let params = new HttpParams().set('businessDate', v.businessDate!).set('notes', v.notes ?? '');
    if (v.accountActualBalance !== null && v.accountActualBalance !== undefined && String(v.accountActualBalance) !== '') {
      params = params.set('accountActualBalance', String(v.accountActualBalance));
    }
    if (v.accountReconciliationNotes?.trim()) {
      params = params.set('accountReconciliationNotes', v.accountReconciliationNotes.trim());
    }
    this.http.post<Closing>(`${this.base}/daily-closings`, null, { params }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: closing => {
          this.toast.success('Daily closing completed.');
          this.selectedClosing.set(closing);
          this.loadClosings();
          this.previewDailyClosing();
        },
        error: e => this.toast.error(e?.error?.message || 'Daily closing failed.')
      });
  }

  exportClosingExcel(c: Closing): void {
    const s = c.summary ?? {};
    const rows = [
      { Metric: 'Business Date', Value: c.businessDate },
      { Metric: 'Sales Count', Value: s.salesCount ?? 0 },
      { Metric: 'Sales Total', Value: s.salesTotal ?? 0 },
      { Metric: 'Sales Paid', Value: s.salesPaidTotal ?? 0 },
      { Metric: 'Sales Balance', Value: s.salesBalanceTotal ?? 0 },
      { Metric: 'Sales Cash', Value: s.salesCashTotal ?? 0 },
      { Metric: 'Sales UPI', Value: s.salesUpiTotal ?? 0 },
      { Metric: 'Sales Card', Value: s.salesCardTotal ?? 0 },
      { Metric: 'Sales Bank', Value: s.salesBankTotal ?? 0 },
      { Metric: 'Sales Returns', Value: s.salesReturnTotal ?? 0 },
      { Metric: 'Sales Refunds', Value: s.salesRefundTotal ?? 0 },
      { Metric: 'Purchases Total', Value: s.purchaseTotal ?? 0 },
      { Metric: 'Expenses Total', Value: s.expenseTotal ?? 0 },
      { Metric: 'Cash Expected', Value: s.cashExpectedTotal ?? 0 },
      { Metric: 'Cash Actual', Value: s.cashActualTotal ?? 0 },
      { Metric: 'Cash Difference', Value: s.cashDifferenceTotal ?? 0 }
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DailyClosing');
    XLSX.writeFile(wb, `daily-closing-${c.businessDate}.xlsx`);
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.loadClosings();
  }

  fundLabel(fundType: string | null | undefined): string {
    return formatFundLabel(fundType);
  }

  hasCashDifference(value: number | null | undefined): boolean {
    return hasCashDifference(value);
  }

  money(value: number | null | undefined): string {
    return formatInrMoney(value);
  }
}
