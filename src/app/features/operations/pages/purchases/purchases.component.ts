import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule, DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, debounceTime, distinctUntilChanged, finalize, of, Subject, Subscription } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { PurchaseDetailsDialogComponent } from '../../components/purchase-details-dialog/purchase-details-dialog.component';
import { FundType, Page, Product, Purchase, Session } from '../../models/operations.models';
import { formatFundLabel, formatInrMoney } from '../../models/operations.utils';

@Component({
  selector: 'app-purchases',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    DatePipe,
    PurchaseDetailsDialogComponent,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './purchases.component.html',
  styleUrl: './purchases.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PurchasesComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly saving = signal(false);
  private readonly searchInput$ = new Subject<string>();
  private activeListSub?: Subscription;

  readonly rows = signal<Purchase[]>([]);
  readonly products = signal<Product[]>([]);
  readonly selected = signal<Purchase | null>(null);
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);
  readonly search = signal('');

  readonly purchaseStatusFilter = signal('');
  readonly purchasePaymentFilter = signal('');
  readonly purchaseFromDate = signal('');
  readonly purchaseToDate = signal('');
  readonly purchasePaymentSummary = signal<any | null>(null);
  readonly purchaseReturnsForSelected = signal<any[]>([]);
  readonly activeFundSessions = signal<{ PETTY_CASH: Session | null; ACCOUNT: Session | null }>({ PETTY_CASH: null, ACCOUNT: null });

  readonly paymentForm = this.fb.group({
    paymentMethod: ['CASH', Validators.required],
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: [''],
    notes: ['']
  });

  get canCreatePurchase(): boolean { return this.auth.hasPermission('PURCHASES.CREATE'); }
  get canUpdatePurchase(): boolean { return this.auth.hasPermission('PURCHASES.UPDATE'); }
  get canCancelPurchase(): boolean { return this.auth.hasPermission('PURCHASES.CANCEL'); }
  get canReceivePurchase(): boolean { return this.auth.hasPermission('PURCHASES.RECEIVE'); }
  get canRecordPurchasePayment(): boolean { return this.auth.hasPermission('PURCHASES.PAYMENT_RECORD'); }

  ngOnInit(): void {
    this.searchInput$
      .pipe(debounceTime(260), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        this.loadPurchases();
      });

    this.loadMyActiveCashSession();
    this.loadProductLookup();
    this.loadPurchases();
  }

  private loadProductLookup(): void {
    this.http.get<Page<Product>>(`${this.base}/products/paged`, {
      params: new HttpParams().set('page', '0').set('size', '500').set('sortBy', 'name').set('sortDir', 'asc')
    }).subscribe({
      next: r => this.products.set((r.content ?? []).filter(x => x.active)),
      error: () => this.toast.error('Product list could not be loaded.')
    });
  }

  loadMyActiveCashSession(): void {
    this.http.get<Session[]>(`${this.base}/cash-registers/sessions/active`)
      .pipe(catchError(() => of([] as Session[])))
      .subscribe(list => {
        const petty = (list ?? []).find(s => (s.fundType ?? 'PETTY_CASH') === 'PETTY_CASH') ?? null;
        const account = (list ?? []).find(s => s.fundType === 'ACCOUNT') ?? null;
        this.activeFundSessions.set({ PETTY_CASH: petty, ACCOUNT: account });
      });
  }

  loadPurchases(): void {
    this.activeListSub?.unsubscribe();
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.page())).set('size', '20').set('sortBy', 'id').set('sortDir', 'desc');
    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.purchaseStatusFilter()) params = params.set('status', this.purchaseStatusFilter());
    if (this.purchasePaymentFilter()) params = params.set('paymentStatus', this.purchasePaymentFilter());
    if (this.purchaseFromDate()) params = params.set('fromDate', this.purchaseFromDate());
    if (this.purchaseToDate()) params = params.set('toDate', this.purchaseToDate());
    this.activeListSub = this.http.get<Page<Purchase>>(`${this.base}/purchases/paged`, { params })
      .pipe(finalize(() => { this.loading.set(false); this.hasLoadedOnce.set(true); }))
      .subscribe({
        next: r => {
          this.rows.set(r.content ?? []);
          this.totalPages.set(r.totalPages ?? 0);
          this.totalElements.set(r.totalElements ?? 0);
        },
        error: () => this.toast.error('Purchases could not be loaded.')
      });
  }

  goToPurchaseEntry(): void {
    this.router.navigate(['/operations/purchases/new']);
  }

  editPurchaseDraft(p: Purchase): void {
    if (p.status !== 'DRAFT' || !this.canUpdatePurchase) return;
    this.selected.set(null);
    this.router.navigate(['/operations/purchases/new'], { queryParams: { edit: p.uuid } });
  }

  cancelPurchaseDraft(p: Purchase): void {
    if (!this.canCancelPurchase || p.status !== 'DRAFT' || this.saving()) return;
    this.saving.set(true);
    this.http.post<Purchase>(`${this.base}/purchases/${p.uuid}/cancel`, { reason: 'Draft cancelled by user' })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.selected.set(null);
          this.toast.success(`Purchase ${p.purchaseNumber} cancelled.`);
          this.loadPurchases();
        },
        error: e => this.toast.error(e?.error?.message || 'Could not cancel purchase draft.')
      });
  }

  receivePurchase(p: Purchase): void {
    if (!this.canReceivePurchase || p.status !== 'DRAFT' || this.saving()) return;
    this.saving.set(true);
    this.http.post<Purchase>(`${this.base}/purchases/${p.uuid}/receive`, {})
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: updated => {
          this.selected.set(updated);
          this.loadPurchasePaymentSummary(updated.uuid);
          this.toast.success(`Purchase ${p.purchaseNumber} received and stock updated.`);
          this.loadPurchases();
        },
        error: e => this.toast.error(e?.error?.message || 'Purchase receiving failed.')
      });
  }

  openPurchaseDetails(p: Purchase): void {
    this.purchasePaymentSummary.set(null);
    this.purchaseReturnsForSelected.set([]);
    this.http.get<Purchase>(`${this.base}/purchases/${p.uuid}`).subscribe({
      next: r => {
        this.selected.set(r);
        if (r.status === 'RECEIVED') {
          this.loadPurchasePaymentSummary(r.uuid);
          this.loadPurchaseReturnsForSelected(r.uuid);
        }
      },
      error: () => this.toast.error('Purchase details could not be loaded.')
    });
  }

  private loadPurchasePaymentSummary(purchaseUuid: string): void {
    this.http.get<any>(`${this.base}/purchases/${purchaseUuid}/payments`)
      .pipe(catchError(() => of(null)))
      .subscribe(summary => this.purchasePaymentSummary.set(summary));
  }

  private loadPurchaseReturnsForSelected(purchaseUuid: string): void {
    this.http.get<any[]>(`${this.base}/purchases/${purchaseUuid}/returns`)
      .pipe(catchError(() => of([])))
      .subscribe(returns => this.purchaseReturnsForSelected.set(returns ?? []));
  }

  formatPurchaseReturnStatus(status?: string | null): string {
    switch (status) {
      case 'PARTIALLY_RETURNED': return 'Partially Returned';
      case 'FULLY_RETURNED': return 'Fully Returned';
      default: return 'No Return';
    }
  }

  openPurchaseReturnsPage(): void {
    this.selected.set(null);
    this.router.navigate(['/finance/purchase-returns']);
  }

  openPurchasePayment(p: Purchase): void {
    this.openPurchaseDetails(p);
    this.paymentForm.reset({ paymentMethod: 'CASH', fundType: 'PETTY_CASH', amount: null, referenceNumber: '', notes: '' });
  }

  onPurchasePaymentMethodChange(): void {
    const method = this.paymentForm.controls.paymentMethod.value;
    this.paymentForm.controls.fundType.setValue(method === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT');
  }

  hasOpenSessionForFund(fundType: FundType | null | undefined): boolean {
    const f = fundType ?? 'PETTY_CASH';
    return Boolean(this.activeFundSessions()[f]);
  }

  fundLabel(fundType: string | null | undefined): string {
    return formatFundLabel(fundType);
  }

  recordPurchasePayment(): void {
    const p = this.selected();
    if (!p || this.paymentForm.invalid || this.saving()) {
      this.paymentForm.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    const v = this.paymentForm.getRawValue();
    this.http.post(`${this.base}/purchases/${p.uuid}/payments`, {
      paymentMethod: v.paymentMethod,
      fundType: v.fundType,
      amount: Number(v.amount),
      referenceNumber: v.referenceNumber || undefined,
      notes: v.notes || undefined
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.paymentForm.reset({ paymentMethod: 'CASH', fundType: 'PETTY_CASH', amount: null, referenceNumber: '', notes: '' });
          this.toast.success('Supplier payment recorded.');
          this.loadPurchasePaymentSummary(p.uuid);
          this.loadPurchases();
          this.loadMyActiveCashSession();
        },
        error: e => this.toast.error(e?.error?.message || 'Supplier payment could not be recorded.')
      });
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.loadPurchases();
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.searchInput$.next(value);
  }

  money(value: number | null | undefined): string {
    return formatInrMoney(value);
  }

  purchaseLineMrp(line: { mrp?: number | null; productId?: number | null; productCode?: string | null; purchasePrice?: number | null; purchasePercentage?: number | null }): number {
    const directMrp = Number(line?.mrp ?? 0);
    if (directMrp > 0) return directMrp;
    const match = this.products().find(p =>
      (line?.productId != null && p.id === line.productId) ||
      (line?.productCode && p.productCode === line.productCode)
    );
    if (match && Number(match.sellingPrice ?? 0) > 0) return Number(match.sellingPrice);
    const price = Number(line?.purchasePrice ?? 0);
    const pct = Number(line?.purchasePercentage ?? 0);
    if (price > 0 && pct > 0 && pct < 100) {
      return Number((price / (1 - pct / 100)).toFixed(2));
    }
    return 0;
  }
}
