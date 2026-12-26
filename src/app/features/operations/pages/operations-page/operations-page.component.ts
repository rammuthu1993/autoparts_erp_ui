import { ChangeDetectionStrategy, Component, computed, DestroyRef, HostListener, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CashRegisterDialogComponent } from '../../components/cash-register-dialog/cash-register-dialog.component';
import { CloseSessionDialogComponent } from '../../components/close-session-dialog/close-session-dialog.component';
import { OpenSessionDialogComponent } from '../../components/open-session-dialog/open-session-dialog.component';
import { PurchaseDetailsDialogComponent } from '../../components/purchase-details-dialog/purchase-details-dialog.component';
import { PurchaseDraftDialogComponent } from '../../components/purchase-draft-dialog/purchase-draft-dialog.component';
import { NeededProductsTabComponent, RequirementItemDraft } from '../../components/needed-products-tab/needed-products-tab.component';
import { MrpBatchesTabComponent, MrpBatchRow } from '../../components/mrp-batches-tab/mrp-batches-tab.component';
import { StockAdjustmentContext, StockAdjustmentTabComponent } from '../../components/stock-adjustment-tab/stock-adjustment-tab.component';
import { NewProductEnquiriesTabComponent } from '../../components/new-product-enquiries-tab/new-product-enquiries-tab.component';
import * as XLSX from 'xlsx';
import { CommonModule, DatePipe } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { catchError, debounceTime, distinctUntilChanged, finalize, forkJoin, fromEvent, of, Subject, Subscription, filter, map, switchMap, tap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { RemoteSearchService } from '../../../../core/services/remote-search.service';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { BillingFocusService } from '../../../../core/billing/billing-focus.service';
import { BillingFocusDeactivatable } from '../../../../core/billing/billing-focus-leave.guard';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { BillConfirmDialogComponent, BillConfirmSummary } from '../../../../shared/components/bill-confirm-dialog/bill-confirm-dialog.component';
import { MasterPageComponent } from '../../../masters/pages/master-page/master-page.component';
import { ProductCreatePageComponent } from '../../../masters/pages/product-create-page/product-create-page.component';

type OperationType = 'purchases' | 'inventory' | 'cash-register' | 'daily-closing';
export type FundType = 'PETTY_CASH' | 'ACCOUNT';
interface Page<T> { content: T[]; page: number; size: number; totalElements: number; totalPages: number; }
interface Product { id: number; uuid: string; productCode: string; name: string; partNo: string; barcode?: string | null; purchasePrice: number; sellingPrice: number; purchasePercentage?: number; salesPercentage?: number; minimumStock: number; qty?: number; unit: string; active: boolean; gstRate?: number | null; hsnCode?: string | null; }
interface Supplier { id: number; uuid: string; supplierName: string; active: boolean; }
interface Purchase { id: number; uuid: string; purchaseNumber: string; supplierId: number; supplierName: string; supplierInvoiceNo: string; purchaseDate: string; status: string; returnStatus?: string; grandTotal: number; paidAmount?: number; balanceAmount?: number; paymentStatus?: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID'; notes?: string; products: any[]; }
interface Stock { productUuid: string; productCode: string; partNo: string; productName: string; quantity: number; minimumStock: number; unit: string; lowStock: boolean; brandName?: string | null; categoryName?: string | null; activeMrpBatchCount?: number; }
interface Register { uuid: string; registerCode: string; name: string; description?: string; active: boolean; }
interface Session { uuid: string; registerUuid: string; registerName: string; fundType?: FundType; openingBalance: number; totalCashIn?: number; totalCashOut?: number; expectedClosingBalance: number; actualClosingBalance?: number; difference?: number; status: string; openedAt: string; closedAt?: string; openedByUsername?: string; closedByUsername?: string; openingNotes?: string; differenceReason?: string; lastTransactionAt?: string | null; }
interface Closing { uuid: string; businessDate: string; closedAt: string; notes?: string; summary: any; }
export interface DailyClosingTransaction {
  timestamp: string;
  transactionNumber: string;
  transactionType: string;
  referenceDocument?: string | null;
  paymentMethod: string;
  cashAccount: string;
  amount: number;
  username: string;
  status: string;
}
export interface PurchaseLineRateHint {
  loading: boolean;
  supplierUuid: string | null;
  supplierName: string | null;
  productUuid: string;
  hasHistory: boolean;
  lastRateExclTax: number | null;
  lastRateInclTax: number | null;
  lastPurchaseDate: string | null;
  lastReceivedAt: string | null;
  lastPurchaseNumber: string | null;
  lastInvoiceNo: string | null;
  weightedAvgExclTax: number | null;
  recentRates: { purchaseDate: string; purchaseNumber: string; supplierInvoiceNo: string; rateExclTax: number; rateInclTax: number; qty: number }[];
  otherSuppliers: { supplierUuid: string; supplierName: string; lastDate: string; lastRateExclTax: number; weightedAvgExclTax: number; lowest: boolean }[];
  manualOverride: boolean;
  expandedCompare: boolean;
}

@Component({
  selector: 'app-operations-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, DatePipe, RouterLink, CashRegisterDialogComponent, CloseSessionDialogComponent, OpenSessionDialogComponent, PurchaseDetailsDialogComponent, PurchaseDraftDialogComponent, NeededProductsTabComponent, NewProductEnquiriesTabComponent, MrpBatchesTabComponent, StockAdjustmentTabComponent, AppFormValidationDirective, SkeletonComponent, AppIconComponent, AppTooltipDirective, BillConfirmDialogComponent, MasterPageComponent, ProductCreatePageComponent],
  templateUrl: './operations-page.component.html',
  styleUrl: './operations-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class OperationsPageComponent implements OnInit, OnDestroy, BillingFocusDeactivatable {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly billingFocus = inject(BillingFocusService);
  private readonly remoteSearch = inject(RemoteSearchService);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly type = signal<OperationType>('purchases');
  readonly purchaseEntryPage = signal(false);
  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly saving = signal(false);
  private readonly searchInput$ = new Subject<string>();
  private activeListSub?: Subscription;
  readonly rows = signal<any[]>([]);
  readonly products = signal<Product[]>([]);
  readonly suppliers = signal<Supplier[]>([]);
  readonly registers = signal<Register[]>([]);
  readonly activeSessions = signal<Record<string, Session | null>>({});
  readonly selected = signal<any | null>(null);
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);
  readonly search = signal('');
  readonly showForm = signal(false);
  readonly showRegisterForm = signal(false);
  readonly showOpenSession = signal(false);
  readonly showCloseSession = signal(false);
  readonly selectedRegister = signal<Register | null>(null);
  readonly today = this.localDate();

  // Purchase filters & state
  readonly purchaseStatusFilter = signal('');
  readonly purchasePaymentFilter = signal('');
  readonly purchaseFromDate = signal('');
  readonly purchaseToDate = signal('');
  readonly editingPurchaseUuid = signal<string | null>(null);
  readonly pendingBillConfirm = signal<{ summary: BillConfirmSummary; onConfirm: () => void } | null>(null);
  readonly purchasePaymentSummary = signal<any | null>(null);
  readonly purchaseReturnsForSelected = signal<any[]>([]);
  readonly purchaseLineHints = signal<Record<number, PurchaseLineRateHint>>({});
  private readonly productProcurementCache = new Map<string, any>();

  // Inventory summary, movements & reconciliation
  readonly inventorySummary = signal<{ totalActiveProducts: number; inStockProducts: number; lowStockProducts: number; outOfStockProducts: number; totalPurchaseValue: number } | null>(null);
  readonly stockStatusFilter = signal('ALL');
  readonly inventoryTab = signal<'stock' | 'mrp-batches' | 'needed-products' | 'new-product-enquiries' | 'movements' | 'adjustment' | 'products' | 'add-product'>('stock');
  readonly mrpBatchInitialSearch = signal('');
  readonly stockAdjustmentContext = signal<StockAdjustmentContext | null>(null);
  readonly selectedStockUuids = signal<Record<string, boolean>>({});
  readonly pendingNeededItems = signal<RequirementItemDraft[]>([]);
  readonly movements = signal<any[]>([]);
  readonly movementTypeFilter = signal('');
  readonly movementFromDate = signal('');
  readonly movementToDate = signal('');
  readonly movementPage = signal(0);
  readonly movementTotalPages = signal(0);

  // Cash register active session, history & movements
  readonly cashTab = signal<'registers' | 'sessions' | 'movements'>('registers');
  readonly dailyTransactions = signal<DailyClosingTransaction[]>([]);
  readonly dailyTransactionsLoading = signal(false);
  readonly showDailyTransactions = signal(false);
  readonly myActiveCashSession = signal<Session | null>(null);
  readonly activeFundSessions = signal<{ PETTY_CASH: Session | null; ACCOUNT: Session | null }>({ PETTY_CASH: null, ACCOUNT: null });
  readonly registerFundSessions = signal<Record<string, { PETTY_CASH: Session | null; ACCOUNT: Session | null }>>({});
  readonly selectedClosingFund = signal<FundType>('PETTY_CASH');
  readonly showTransferModal = signal(false);
  readonly sessionHistoryFundFilter = signal<'' | FundType>('');
  readonly sessionHistoryFromDate = signal('');
  readonly sessionHistoryToDate = signal('');
  readonly sessionHistory = signal<Session[]>([]);
  readonly sessionHistoryPage = signal(0);
  readonly sessionHistoryTotalPages = signal(0);
  readonly activeMovementSessionUuid = signal<string>('');
  readonly sessionMovements = signal<any[]>([]);
  readonly sessionMovementPage = signal(0);
  readonly sessionMovementTotalPages = signal(0);
  readonly movementCategories = signal<any[]>([]);
  readonly movementLedgerTypeFilter = signal('');
  readonly movementCategoryFilter = signal('');
  readonly movementReferenceFilter = signal('');
  readonly movementReversalFilter = signal('');
  readonly openingPreview = signal<any | null>(null);
  readonly pendingOpeningReconciliations = signal<any[]>([]);
  readonly reversingMovement = signal<any | null>(null);
  readonly reverseMovementReason = signal('');

  // Daily closing preview & filters
  readonly dailyPreview = signal<any | null>(null);
  readonly openDailySessions = signal<Session[]>([]);
  readonly openSessionsForSelectedDate = computed(() => {
    const selectedDate = this.dailyForm?.controls?.businessDate?.value;
    const all = this.openDailySessions();
    if (!selectedDate) return all;
    return all.filter(s => !s.openedAt || s.openedAt.slice(0, 10) === selectedDate);
  });
  readonly openDailySessionsLoading = signal(false);
  readonly openDailySessionsLoadError = signal(false);
  readonly previewLoading = signal(false);
  readonly previewError = signal<string | null>(null);
  readonly previewUpdatedAt = signal<Date | null>(null);
  readonly closingFromDate = signal('');
  readonly closingToDate = signal('');
  readonly selectedClosing = signal<Closing | null>(null);
  readonly showDailyCloseConfirm = signal(false);
  private dailyPreviewRequest: Subscription | null = null;
  private dailyPreviewSequence = 0;
  private previewKey = '';

  readonly purchaseForm = this.fb.group({
    supplierId: [null as number | null, Validators.required],
    supplierInvoiceNo: ['', [Validators.required, Validators.maxLength(100)]],
    purchaseDate: [this.today, Validators.required],
    notes: [''],
    roundOffEnabled: [true],
    products: this.fb.array([this.purchaseLine()])
  });
  readonly registerForm = this.fb.group({
    registerCode: ['', [Validators.required, Validators.maxLength(30)]],
    name: ['', [Validators.required, Validators.maxLength(100)]],
    description: ['', Validators.maxLength(300)]
  });
  readonly paymentForm = this.fb.group({
    paymentMethod: ['CASH', Validators.required],
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: [''],
    notes: ['']
  });
  readonly openingForm = this.fb.group({
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    openingBalance: [0, [Validators.required, Validators.min(0)]],
    reasonCode: [''],
    explanation: ['', Validators.maxLength(500)],
    openingNotes: ['', Validators.maxLength(500)]
  });
  readonly closingForm = this.fb.group({
    actualClosingBalance: [0, [Validators.required, Validators.min(0)]],
    useDenominations: [false],
    denomination500: [0, [Validators.min(0)]],
    denomination200: [0, [Validators.min(0)]],
    denomination100: [0, [Validators.min(0)]],
    denomination50: [0, [Validators.min(0)]],
    denomination20: [0, [Validators.min(0)]],
    denomination10: [0, [Validators.min(0)]],
    coinsAmount: [0, [Validators.min(0)]],
    differenceReason: ['', Validators.maxLength(500)]
  });
  readonly manualMovementForm = this.fb.group({
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    movementType: ['IN', Validators.required],
    categoryId: [null as number | null],
    transactionDate: [this.today, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: ['', Validators.maxLength(100)],
    description: ['', [Validators.required, Validators.maxLength(300)]]
  });
  readonly transferForm = this.fb.group({
    fromFund: ['ACCOUNT' as FundType, Validators.required],
    toFund: ['PETTY_CASH' as FundType, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: ['', Validators.maxLength(100)],
    description: ['', [Validators.required, Validators.maxLength(300)]]
  });
  readonly dailyForm = this.fb.group({
    businessDate: [this.today, Validators.required],
    notes: ['', Validators.maxLength(1000)],
    accountActualBalance: [null as number | null, [Validators.min(0)]],
    accountReconciliationNotes: ['', Validators.maxLength(1000)]
  });

  get purchaseLines(): FormArray { return this.purchaseForm.controls.products as FormArray; }
  get canCreatePurchase(): boolean { return this.auth.hasPermission('PURCHASES.CREATE'); }
  get canUpdatePurchase(): boolean { return this.auth.hasPermission('PURCHASES.UPDATE'); }
  get canCancelPurchase(): boolean { return this.auth.hasPermission('PURCHASES.CANCEL'); }
  get canReceivePurchase(): boolean { return this.auth.hasPermission('PURCHASES.RECEIVE'); }
  get canRecordPurchasePayment(): boolean { return this.auth.hasPermission('PURCHASES.PAYMENT_RECORD'); }
  get canAdjustStock(): boolean { return this.auth.hasPermission('INVENTORY.ADJUST'); }
  get canReconcileStock(): boolean { return this.auth.hasPermission('INVENTORY.RECONCILE'); }
  get canViewProducts(): boolean { return this.auth.hasPermission('PRODUCTS.VIEW'); }
  get canCreateProducts(): boolean { return this.auth.hasPermission('PRODUCTS.CREATE'); }
  get canCreateRegister(): boolean { return this.auth.hasPermission('CASH_REGISTER.CREATE') && !this.registers().some(r => r.active); }
  get canOpenRegister(): boolean { return this.auth.hasPermission('CASH_REGISTER.OPEN'); }
  get canCloseRegister(): boolean { return this.auth.hasPermission('CASH_REGISTER.CLOSE'); }
  get canApproveCashVariance(): boolean { return this.auth.hasPermission('CASH_REGISTER.APPROVE_VARIANCE'); }
  get canPerformClosing(): boolean { return this.auth.hasPermission('DAILY_CLOSING.PERFORM'); }

  ngOnInit(): void {
    this.searchInput$
      .pipe(debounceTime(260), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        if (this.type() === 'purchases') this.loadPurchases();
        if (this.type() === 'inventory') {
          if (this.inventoryTab() === 'movements') {
            this.movementPage.set(0);
            this.loadMovements();
          } else {
            this.loadStock();
          }
        }
      });

    this.type.set(this.route.snapshot.data['operationType'] as OperationType);
    this.purchaseEntryPage.set(this.route.snapshot.data['purchaseEntry'] === true);
    this.loadMyActiveCashSession();
    if (this.type() === 'purchases') {
      this.loadPurchaseLookups();
      if (this.purchaseEntryPage()) {
        const editUuid = this.route.snapshot.queryParamMap.get('edit');
        if (editUuid) {
          if (this.canUpdatePurchase) {
            this.billingFocus.activate(true);
            this.loadPurchaseDraftForEdit(editUuid);
          } else {
            this.router.navigate(['/access-denied']);
          }
        } else if (this.canCreatePurchase) {
          this.billingFocus.activate(false);
          this.openPurchaseForm();
        } else {
          this.router.navigate(['/access-denied']);
        }
        this.purchaseForm.valueChanges
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(() => this.syncPurchaseDirtyState());
      } else {
        this.loadPurchases();
      }
    }
    if (this.type() === 'inventory') {
      const requestedTab = this.route.snapshot.queryParamMap.get('tab');
      if (requestedTab === 'movements') {
        this.inventoryTab.set('movements');
        this.loadMovements();
      } else if (requestedTab === 'mrp-batches') {
        this.inventoryTab.set('mrp-batches');
      } else if (requestedTab === 'needed-products') {
        this.inventoryTab.set('needed-products');
      } else if (requestedTab === 'new-product-enquiries') {
        this.inventoryTab.set('new-product-enquiries');
      } else if (requestedTab === 'products' && this.canViewProducts) {
        this.inventoryTab.set('products');
      } else if (requestedTab === 'add-product' && this.canCreateProducts) {
        this.inventoryTab.set('add-product');
      }
      this.loadInventorySummary();
      this.loadStock();
    }
    if (this.type() === 'cash-register') {
      this.loadRegisters();
      this.loadSessionHistory();
      this.loadMovementCategories();
      this.loadPendingOpeningReconciliations();
    }
    if (this.type() === 'daily-closing') {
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
  }

  private purchaseLine() {
    return this.fb.group({
      productId: [null as number | null],
      quantity: [1, [Validators.required, Validators.min(0.001)]],
      purchasePrice: [null as number | null, [Validators.min(0)]],
      mrp: [0, [Validators.min(0)]],
      purchasePercentage: [0, [Validators.min(0), Validators.max(100)]],
      salesPercentage: [0, [Validators.min(0), Validators.max(100)]],
      discountAmount: [0, [Validators.required, Validators.min(0)]],
      taxPercent: [0, [Validators.required, Validators.min(0), Validators.max(100)]]
    });
  }
  addPurchaseLine(count = 1): void {
    for (let i = 0; i < count; i++) this.purchaseLines.push(this.purchaseLine());
  }
  removePurchaseLine(i: number): void {
    if (this.purchaseLines.length <= 1) {
      this.purchaseLines.at(0).reset({ productId: null, quantity: 1, purchasePrice: null, discountAmount: 0, taxPercent: 0 });
      this.purchaseLineHints.set({});
      return;
    }
    this.purchaseLines.removeAt(i);
    const nextHints: Record<number, PurchaseLineRateHint> = {};
    for (const [k, v] of Object.entries(this.purchaseLineHints())) {
      const idx = Number(k);
      if (idx < i) nextHints[idx] = v;
      else if (idx > i) nextHints[idx - 1] = v;
    }
    this.purchaseLineHints.set(nextHints);
  }
  scanPurchaseProductBarcode(rawCode: string): void {
    const code = rawCode.trim();
    if (!code || this.saving()) return;

    this.http.get<Product>(`${this.base}/products/barcode/lookup`, {
      params: { code }
    }).subscribe({
      next: product => {
        if (!product?.active) {
          this.toast.error('This barcode belongs to an inactive product.');
          return;
        }

        const existingIndex = this.purchaseLines.controls.findIndex(
          line => Number(line.get('productId')?.value) === product.id
        );
        if (existingIndex >= 0) {
          const line = this.purchaseLines.at(existingIndex);
          line.get('quantity')?.setValue(Number(line.get('quantity')?.value ?? 0) + 1);
          this.toast.success(`${product.name}: quantity increased by 1.`);
          return;
        }

        this.products.update(items => items.some(item => item.id === product.id)
          ? items
          : [...items, product]);
        let targetIndex = this.purchaseLines.controls.findIndex(
          line => line.get('productId')?.value == null
        );
        if (targetIndex < 0) {
          this.addPurchaseLine(1);
          targetIndex = this.purchaseLines.length - 1;
        }

        this.purchaseLines.at(targetIndex).patchValue({
          productId: product.id,
          quantity: 1
        });
        this.onPurchaseProductSelected(targetIndex);
        this.toast.success(`${product.name} added from barcode.`);
      },
      error: error => this.toast.error(
        error?.status === 404
          ? `No active product found for barcode "${code}".`
          : error?.error?.message || 'Barcode lookup failed. Check the scanner input and try again.'
      )
    });
  }

  /** Server-side product autocomplete for Purchase Entry. Searches every page
   * returned for the typed query; it never loads the product catalogue upfront. */
  readonly remotePurchaseProductSearch = (query: string) => this.searchPurchaseProducts(query);
  readonly remotePurchaseSupplierSearch = (query: string) => this.searchPurchaseSuppliers(query);

  private searchPurchaseSuppliers(query: string) {
    return this.remoteSearch.searchSuppliers<Supplier>(query).pipe(
      tap(suppliers => {
        const byId = new Map(this.suppliers().map(s => [s.id, s]));
        suppliers.forEach(s => byId.set(s.id, s));
        this.suppliers.set([...byId.values()]);
      })
    );
  }

  private searchPurchaseProducts(query: string) {
    return this.remoteSearch.searchProducts<Product>(query).pipe(
      tap(products => {
        const byId = new Map(this.products().map(p => [p.id, p]));
        products.forEach(p => byId.set(p.id, p));
        this.products.set([...byId.values()]);
      })
    );
  }

  onPurchaseProductSelected(i: number): void {
    const line = this.purchaseLines.at(i);
    const productId = line.get('productId')?.value;
    const product = this.products().find(p => p.id === Number(productId));
    if (product) {
      const next = { ...this.purchaseLineHints() };
      delete next[i];
      this.purchaseLineHints.set(next);

      line.patchValue({
        purchasePrice: product.purchasePrice,
        mrp: product.sellingPrice ?? 0,
        purchasePercentage: Number(product.purchasePercentage ?? 0),
        salesPercentage: Number(product.salesPercentage ?? 0),
        taxPercent: product.gstRate ?? 0,
        discountAmount: 0
      });
      if (i === this.purchaseLines.length - 1) this.addPurchaseLine(1);
      this.fetchSupplierRateForLine(i, product);
    } else {
      const next = { ...this.purchaseLineHints() };
      delete next[i];
      this.purchaseLineHints.set(next);
    }
  }

  onPurchaseSupplierSelected(): void {
    this.purchaseLines.controls.forEach((ctrl, idx) => {
      const productId = ctrl.get('productId')?.value;
      if (productId == null) return;
      const product = this.products().find(p => p.id === Number(productId));
      if (product) {
        this.fetchSupplierRateForLine(idx, product);
      }
    });
  }

  recalculatePurchaseLinePercentages(i: number): void {
    const line = this.purchaseLines.at(i);
    if (!line) return;
    const purchase = Number(line.get('purchasePrice')?.value ?? 0);
    const mrp = Number(line.get('mrp')?.value ?? 0);
    const purchasePct = mrp > 0 ? ((mrp - purchase) / mrp) * 100 : 0;
    line.get('purchasePercentage')?.setValue(Number(purchasePct.toFixed(2)), { emitEvent: false });
    line.get('salesPercentage')?.setValue(Number((purchasePct / 2).toFixed(2)), { emitEvent: false });
  }

  onPurchasePriceEdited(i: number): void {
    this.recalculatePurchaseLinePercentages(i);
    const current = this.purchaseLineHints()[i];
    if (!current) return;
    this.purchaseLineHints.update(map => ({
      ...map,
      [i]: { ...current, manualOverride: true }
    }));
  }

  applySupplierHistoricalRate(i: number, rate: number): void {
    const line = this.purchaseLines.at(i);
    if (!line) return;
    line.patchValue({ purchasePrice: rate });
    this.recalculatePurchaseLinePercentages(i);
    const current = this.purchaseLineHints()[i];
    if (current) {
      this.purchaseLineHints.update(map => ({
        ...map,
        [i]: { ...current, manualOverride: false }
      }));
    }
  }

  toggleCompareSuppliers(i: number): void {
    const current = this.purchaseLineHints()[i];
    if (!current) return;
    this.purchaseLineHints.update(map => ({
      ...map,
      [i]: { ...current, expandedCompare: !current.expandedCompare }
    }));
  }

  private fetchSupplierRateForLine(index: number, product: Product): void {
    const supplierId = this.purchaseForm.controls.supplierId.value;
    const supplier = supplierId != null ? this.suppliers().find(s => s.id === Number(supplierId)) ?? null : null;
    const existing = this.purchaseLineHints()[index];
    const manualOverride = existing?.manualOverride === true;

    const cached = this.productProcurementCache.get(product.uuid);
    if (cached) {
      this.applyProcurementHint(index, product, supplier, cached, manualOverride);
      return;
    }

    this.purchaseLineHints.update(map => ({
      ...map,
      [index]: {
        loading: true,
        supplierUuid: supplier?.uuid ?? null,
        supplierName: supplier?.supplierName ?? null,
        productUuid: product.uuid,
        hasHistory: false,
        lastRateExclTax: null,
        lastRateInclTax: null,
        lastPurchaseDate: null,
        lastReceivedAt: null,
        lastPurchaseNumber: null,
        lastInvoiceNo: null,
        weightedAvgExclTax: null,
        recentRates: [],
        otherSuppliers: [],
        manualOverride,
        expandedCompare: false
      }
    }));

    const params = new HttpParams().set('page', '0').set('size', '20');
    this.http.get<any>(`${this.base}/inventory/velocity/${product.uuid}/procurement`, { params })
      .pipe(catchError(() => of(null)))
      .subscribe(res => {
        if (res) {
          this.productProcurementCache.set(product.uuid, res);
        }
        const currentSupplierId = this.purchaseForm.controls.supplierId.value;
        const currentSupplier = currentSupplierId != null ? this.suppliers().find(s => s.id === Number(currentSupplierId)) ?? null : null;
        const currentProductId = this.purchaseLines.at(index)?.get('productId')?.value;
        if (Number(currentProductId) !== product.id) return;
        this.applyProcurementHint(index, product, currentSupplier, res, this.purchaseLineHints()[index]?.manualOverride === true);
      });
  }

  private applyProcurementHint(
    index: number,
    product: Product,
    supplier: Supplier | null,
    proc: any,
    manualOverride: boolean
  ): void {
    const comparisons: any[] = proc?.supplierComparisons ?? [];
    const history: any[] = proc?.history ?? [];

    const supComp = supplier ? comparisons.find(c => c.supplierUuid === supplier.uuid) : null;
    const supHistory = supplier
      ? history.filter(h => h.supplierUuid === supplier.uuid && h.purchaseStatus === 'RECEIVED').slice(0, 4)
      : [];
    const latestHist = supHistory[0] ?? null;

    const otherSuppliers = comparisons
      .filter(c => !supplier || c.supplierUuid !== supplier.uuid)
      .map(c => ({
        supplierUuid: c.supplierUuid,
        supplierName: c.supplierName,
        lastDate: c.latestPurchaseDate,
        lastRateExclTax: Number(c.latestUnitRateExclTax ?? 0),
        weightedAvgExclTax: Number(c.weightedAverageRateExclTax ?? 0),
        lowest: !!c.lowestHistoricalRate
      }));

    const hasHistory = !!supComp;
    const lastRateExclTax = supComp ? Number(supComp.latestUnitRateExclTax ?? 0) : null;

    const line = this.purchaseLines.at(index);
    if (line && !manualOverride) {
      line.patchValue({
        purchasePrice: hasHistory && lastRateExclTax !== null ? lastRateExclTax : product.purchasePrice
      });
    }

    this.purchaseLineHints.update(map => ({
      ...map,
      [index]: {
        loading: false,
        supplierUuid: supplier?.uuid ?? null,
        supplierName: supplier?.supplierName ?? null,
        productUuid: product.uuid,
        hasHistory,
        lastRateExclTax,
        lastRateInclTax: supComp ? Number(supComp.latestUnitRateInclTax ?? 0) : null,
        lastPurchaseDate: supComp?.latestPurchaseDate ?? null,
        lastReceivedAt: latestHist?.receivedAt ?? null,
        lastPurchaseNumber: supComp?.lastPurchaseReference ?? latestHist?.purchaseNumber ?? null,
        lastInvoiceNo: latestHist?.supplierInvoiceNo ?? null,
        weightedAvgExclTax: supComp ? Number(supComp.weightedAverageRateExclTax ?? 0) : null,
        recentRates: supHistory.map(h => ({
          purchaseDate: h.purchaseDate,
          purchaseNumber: h.purchaseNumber,
          supplierInvoiceNo: h.supplierInvoiceNo ?? '',
          rateExclTax: Number(h.discountAdjustedUnitRate ?? 0),
          rateInclTax: Number(h.taxInclusiveUnitRate ?? 0),
          qty: Number(h.netReceivedQuantity ?? 0)
        })),
        otherSuppliers,
        manualOverride,
        expandedCompare: this.purchaseLineHints()[index]?.expandedCompare ?? false
      }
    }));
  }

  private roundPurchaseMoney(value: number): number {
    return Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100;
  }

  selectedPurchaseProduct(index: number): Product | undefined {
    const productId = this.purchaseLines.at(index)?.get('productId')?.value;
    if (productId == null) return undefined;
    return this.products().find(p => p.id === Number(productId));
  }

  purchaseLineTaxable(index: number): number {
    const line = this.purchaseLines.at(index);
    if (!line || line.get('productId')?.value == null) return 0;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitCost = this.roundPurchaseMoney(Math.max(0, Number(line.get('purchasePrice')?.value ?? 0)));
    const discount = this.roundPurchaseMoney(Math.max(0, Number(line.get('discountAmount')?.value ?? 0)));
    return this.roundPurchaseMoney(Math.max(0, this.roundPurchaseMoney(quantity * unitCost) - discount));
  }

  purchaseLineTax(index: number): number {
    const line = this.purchaseLines.at(index);
    if (!line || line.get('productId')?.value == null) return 0;
    const taxable = this.purchaseLineTaxable(index);
    if (taxable <= 0) return 0;
    const taxPercent = Math.max(0, Number(line.get('taxPercent')?.value ?? 0));
    return this.roundPurchaseMoney((taxable * taxPercent) / 100);
  }

  purchaseLineTotal(index: number): number {
    const line = this.purchaseLines.at(index);
    if (!line || line.get('productId')?.value == null) return 0;
    return this.roundPurchaseMoney(this.purchaseLineTaxable(index) + this.purchaseLineTax(index));
  }

  selectedPurchaseLinesCount(): number {
    return this.purchaseLines.controls.filter(line => line.get('productId')?.value != null).length;
  }

  totalPurchaseQuantity(): number {
    return this.purchaseLines.controls
      .filter(line => line.get('productId')?.value != null)
      .reduce((sum, line) => sum + Math.max(0, Number(line.get('quantity')?.value ?? 0)), 0);
  }
  private loadPurchaseLookups(): void {
    const qp = this.route.snapshot.queryParamMap;
    const prefillSupplierUuid = !qp.get('edit') ? qp.get('supplierUuid') : null;
    const prefillProductUuid = !qp.get('edit') ? qp.get('productUuid') : null;
    const prefillQty = Number(qp.get('qty') ?? 0);

    this.http.get<Page<Supplier>>(`${this.base}/suppliers/paged`, { params: new HttpParams().set('page', '0').set('size', '200').set('sortBy', 'supplierName').set('sortDir', 'asc') })
      .subscribe({
        next: r => {
          const active = (r.content ?? []).filter(x => x.active);
          this.suppliers.set(active);
          if (this.purchaseEntryPage() && prefillSupplierUuid && !this.purchaseForm.controls.supplierId.value) {
            const match = active.find(s => s.uuid === prefillSupplierUuid);
            if (match) {
              this.purchaseForm.controls.supplierId.setValue(match.id);
              this.onPurchaseSupplierSelected();
            }
          }
        },
        error: () => this.toast.error('Supplier list could not be loaded.')
      });
    // Purchase Entry uses remote, query-driven product lookup. Do not preload a
    // fixed sample of products when the page opens.
    if (!this.purchaseEntryPage()) {
      this.http.get<Page<Product>>(`${this.base}/products/paged`, { params: new HttpParams().set('page', '0').set('size', '500').set('sortBy', 'name').set('sortDir', 'asc') })
        .subscribe({
          next: r => this.products.set((r.content ?? []).filter(x => x.active)),
          error: () => this.toast.error('Product list could not be loaded.')
        });
    } else if (prefillProductUuid) {
      this.searchPurchaseProducts(prefillProductUuid).subscribe(products => {
        const prod = products.find(p => p.uuid === prefillProductUuid);
        if (!prod || this.purchaseLines.length === 0 || this.purchaseLines.at(0).get('productId')?.value) return;
        this.purchaseLines.at(0).patchValue({
          productId: prod.id,
          quantity: prefillQty > 0 ? prefillQty : 1,
          purchasePrice: prod.purchasePrice,
          taxPercent: prod.gstRate ?? 0,
          discountAmount: 0
        });
        this.addPurchaseLine(1);
        this.fetchSupplierRateForLine(0, prod);
      });
    }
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
      .subscribe({ next: r => this.setPage(r), error: () => this.toast.error('Purchases could not be loaded.') });
  }
  goToPurchaseEntry(): void { this.router.navigate(['/operations/purchases/new']); }

  openPurchaseForm(): void {
    this.editingPurchaseUuid.set(null);
    this.purchaseForm.reset({ supplierId: null, supplierInvoiceNo: '', purchaseDate: this.today, notes: '', roundOffEnabled: true });
    this.purchaseLines.clear();
    this.purchaseLineHints.set({});
    this.addPurchaseLine(1);
    this.purchaseForm.markAsPristine();
    this.purchaseForm.markAsUntouched();
    if (this.purchaseEntryPage()) {
      this.billingFocus.setEditingDraft(false);
      this.billingFocus.setDirty(false);
    }
    this.showForm.set(true);
  }
  closePurchaseForm(): void {
    if (this.saving()) return;
    if (this.purchaseEntryPage()) {
      this.router.navigate(['/operations/purchases']);
      return;
    }
    this.showForm.set(false);
    this.editingPurchaseUuid.set(null);
  }
  editPurchaseDraft(p: Purchase): void {
    if (p.status !== 'DRAFT' || !this.canUpdatePurchase) return;
    this.selected.set(null);
    this.router.navigate(['/operations/purchases/new'], { queryParams: { edit: p.uuid } });
  }

  private loadPurchaseDraftForEdit(uuid: string): void {
    this.http.get<Purchase>(`${this.base}/purchases/${uuid}`).subscribe({
      next: purchase => {
        if (purchase.status !== 'DRAFT') {
          this.toast.error('This purchase has already been received. Received purchases are locked because stock and supplier balances have been posted. Use a purchase return or an approved correction transaction.');
          if (this.purchaseEntryPage()) this.billingFocus.allowNextNavigation();
          this.router.navigate(['/operations/purchases']);
          return;
        }
        this.editingPurchaseUuid.set(purchase.uuid);
        if (purchase.supplierId && !this.suppliers().some(s => s.id === purchase.supplierId)) {
          this.suppliers.set([
            ...this.suppliers(),
            { id: purchase.supplierId, uuid: '', supplierName: purchase.supplierName || `Supplier #${purchase.supplierId}`, active: true }
          ]);
        }
        const seededProducts = new Map(this.products().map(p => [p.id, p]));
        for (const line of purchase.products ?? []) {
          if (line.productId && !seededProducts.has(line.productId)) {
            seededProducts.set(line.productId, {
              id: line.productId,
              uuid: line.uuid ?? '',
              productCode: line.productCode ?? '',
              name: line.productName ?? '',
              partNo: line.partNo ?? '',
              purchasePrice: Number(line.purchasePrice ?? 0),
              sellingPrice: Number(line.mrp ?? 0),
              purchasePercentage: Number(line.purchasePercentage ?? 0),
              salesPercentage: Number(line.salesPercentage ?? 0),
              minimumStock: 0,
              unit: 'PCS',
              active: true
            });
          }
        }
        this.products.set([...seededProducts.values()]);

        this.purchaseForm.reset({
          supplierId: purchase.supplierId,
          supplierInvoiceNo: purchase.supplierInvoiceNo,
          purchaseDate: purchase.purchaseDate,
          notes: purchase.notes ?? '',
          roundOffEnabled: Math.abs(Number((purchase as any).roundOffAmount ?? 0)) > 0.001
            || Number.isInteger(Number(purchase.grandTotal ?? 0))
        });
        this.purchaseLines.clear();
        for (const line of purchase.products ?? []) {
          const grp = this.purchaseLine();
          grp.patchValue({
            productId: line.productId,
            quantity: Number(line.quantity),
            purchasePrice: Number(line.purchasePrice),
            mrp: Number(line.mrp ?? 0),
            purchasePercentage: Number(line.purchasePercentage ?? 0),
            salesPercentage: Number(line.salesPercentage ?? 0),
            discountAmount: Number(line.discountAmount ?? 0),
            taxPercent: Number(line.taxPercent ?? 0)
          });
          this.purchaseLines.push(grp);
        }
        this.purchaseLines.push(this.purchaseLine());
        this.purchaseForm.markAsPristine();
        this.purchaseForm.markAsUntouched();
        if (this.purchaseEntryPage()) {
          this.billingFocus.setEditingDraft(true);
          this.billingFocus.setDirty(false);
        }
        this.showForm.set(true);
      },
      error: () => {
        this.toast.error('Purchase draft could not be loaded for editing.');
        if (this.purchaseEntryPage()) this.billingFocus.allowNextNavigation();
        this.router.navigate(['/operations/purchases']);
      }
    });
  }
  purchaseTotals(): { subtotal: number; discount: number; taxable: number; tax: number; roundOffAmount: number; grandTotal: number } {
    let subtotal = 0, discount = 0, taxable = 0, tax = 0;
    for (const line of this.purchaseLines.getRawValue()) {
      const gross = Math.round(((Number(line.quantity) || 0) * (Number(line.purchasePrice) || 0) + Number.EPSILON) * 100) / 100;
      const disc = Math.round(((Number(line.discountAmount) || 0) + Number.EPSILON) * 100) / 100;
      const txbl = Math.max(0, gross - disc);
      const tx = Math.round((txbl * (Number(line.taxPercent) || 0) / 100 + Number.EPSILON) * 100) / 100;
      subtotal += gross; discount += disc; taxable += txbl; tax += tx;
    }
    const exactGrandTotal = Math.round(((taxable + tax) + Number.EPSILON) * 100) / 100;
    const roundOffEnabled = Boolean(this.purchaseForm.controls.roundOffEnabled.value);
    const grandTotal = roundOffEnabled ? Math.round(exactGrandTotal) : exactGrandTotal;
    const roundOffAmount = Math.round(((grandTotal - exactGrandTotal) + Number.EPSILON) * 100) / 100;
    return { subtotal, discount, taxable, tax, roundOffAmount, grandTotal };
  }
  createPurchase(): void {
    if (this.saving()) return;
    if (this.purchaseForm.controls.supplierId.invalid) this.purchaseForm.controls.supplierId.markAsTouched();
    if (this.purchaseForm.controls.supplierInvoiceNo.invalid) this.purchaseForm.controls.supplierInvoiceNo.markAsTouched();
    if (this.purchaseForm.controls.purchaseDate.invalid) this.purchaseForm.controls.purchaseDate.markAsTouched();
    const touchedHeaderInvalid = this.purchaseForm.controls.supplierId.invalid
      || this.purchaseForm.controls.supplierInvoiceNo.invalid
      || this.purchaseForm.controls.purchaseDate.invalid;
    const v = this.purchaseForm.getRawValue();
    const selectedLines = (v.products ?? []).filter(p => p.productId != null);
    let hasStartedLine = false;
    for (const control of this.purchaseLines.controls) {
      const line = control as FormGroup;
      const productControl = line.get('productId');
      const priceControl = line.get('purchasePrice');
      const quantityControl = line.get('quantity');
      const discountControl = line.get('discountAmount');
      const taxControl = line.get('taxPercent');

      if (productControl?.touched || productControl?.dirty) {
        if (productControl.value == null) productControl.markAsTouched();
        hasStartedLine = true;
      }
      if (productControl?.value != null) {
        hasStartedLine = true;
        if (priceControl?.value == null) priceControl?.markAsTouched();
      }
      if (priceControl?.touched || priceControl?.dirty) {
        if (priceControl.value == null) priceControl.markAsTouched();
      }
      if (quantityControl?.touched || quantityControl?.dirty) {
        if (quantityControl.invalid) quantityControl.markAsTouched();
      }
      if (discountControl?.touched && discountControl.invalid) discountControl.markAsTouched();
      if (taxControl?.touched && taxControl.invalid) taxControl.markAsTouched();
    }
    if (!selectedLines.length && !hasStartedLine && this.purchaseLines.controls.length) {
      const firstLine = this.purchaseLines.at(0) as FormGroup;
      firstLine.get('productId')?.markAsTouched();
    }
    if (touchedHeaderInvalid) return;
    if (!selectedLines.length) {
      this.toast.error('Select at least one product before saving the purchase.');
      return;
    }
    const invalidLine = selectedLines.find(p => !Number.isFinite(Number(p.quantity)) || Number(p.quantity) <= 0 ||
      p.purchasePrice == null || !Number.isFinite(Number(p.purchasePrice)) || Number(p.purchasePrice) < 0 ||
      !Number.isFinite(Number(p.discountAmount)) || Number(p.discountAmount) < 0 ||
      !Number.isFinite(Number(p.taxPercent)) || Number(p.taxPercent) < 0 || Number(p.taxPercent) > 100);
    if (invalidLine) {
      this.toast.error('Check quantity, unit cost, discount and GST for each selected product.');
      return;
    }
    const productIds = selectedLines.map(p => Number(p.productId));
    if (new Set(productIds).size !== productIds.length) {
      this.toast.error('Duplicate products are not allowed in a single purchase.');
      return;
    }
    const payload = { supplierId: Number(v.supplierId), supplierInvoiceNo: v.supplierInvoiceNo, purchaseDate: v.purchaseDate,
      notes: v.notes || undefined, roundOffEnabled: Boolean(v.roundOffEnabled), products: selectedLines.map(p => ({ productId: Number(p.productId), quantity: Number(p.quantity),
        purchasePrice: Number(p.purchasePrice), mrp: Number(p.mrp),
        purchasePercentage: Number(p.purchasePercentage), salesPercentage: Number(p.salesPercentage),
        discountAmount: 0, taxPercent: Number(p.taxPercent) })) };
    const editUuid = this.editingPurchaseUuid();
    if (editUuid) {
      this.executeCreatePurchase(payload, editUuid);
      return;
    }
    const totals = this.purchaseTotals();
    const supplier = this.suppliers().find(s => Number(s.id) === Number(v.supplierId));
    const totalQty = selectedLines.reduce((sum, line) => sum + Number(line.quantity ?? 0), 0);

    const summary: BillConfirmSummary = {
      title: 'Review & Confirm Purchase Draft',
      subtitle: 'Verify supplier, invoice number, item costs, and GST before saving this purchase draft.',
      badgeText: 'Draft Only',
      badgeTone: 'draft',
      confirmLabel: 'Confirm & Save Draft',
      impactNote: 'Saving as a draft will not update inventory stock yet. Receive this purchase after verifying the physical supplier invoice.',
      fields: [
        { label: 'Supplier', value: supplier?.supplierName || 'Selected supplier' },
        { label: 'Supplier invoice #', value: v.supplierInvoiceNo || '—', emphasis: true },
        { label: 'Purchase date', value: v.purchaseDate || '—' },
        { label: 'Items & quantity', value: `${selectedLines.length} item(s) · ${Number(totalQty).toLocaleString('en-IN', { maximumFractionDigits: 3 })} qty` },
      ],
      subtotal: totals.subtotal,
      discount: totals.discount,
      taxableAmount: totals.taxable,
      gstAmount: totals.tax,
      grandTotal: totals.grandTotal,
    };

    this.pendingBillConfirm.set({
      summary,
      onConfirm: () => {
        this.pendingBillConfirm.set(null);
        this.executeCreatePurchase(payload, null);
      },
    });
  }

  confirmPendingBill(): void {
    const pending = this.pendingBillConfirm();
    if (!pending || this.saving()) return;
    pending.onConfirm();
  }

  cancelPendingBill(): void {
    if (this.saving()) return;
    this.pendingBillConfirm.set(null);
  }

  private executeCreatePurchase(payload: any, editUuid: string | null): void {
    this.saving.set(true);
    if (this.purchaseEntryPage()) this.billingFocus.setSaving(true);
    const req$ = editUuid
      ? this.http.put<Purchase>(`${this.base}/purchases/${editUuid}`, payload)
      : this.http.post<Purchase>(`${this.base}/purchases`, payload);
    req$.pipe(finalize(() => {
      this.saving.set(false);
      if (this.purchaseEntryPage()) this.billingFocus.setSaving(false);
    }))
      .subscribe({ next: () => {
          this.showForm.set(false);
          this.editingPurchaseUuid.set(null);
          this.toast.success(editUuid ? 'Purchase draft updated.' : 'Purchase draft created. Receive it after checking the supplier invoice.');
          if (this.purchaseEntryPage()) {
            this.billingFocus.setDirty(false);
            this.billingFocus.allowNextNavigation();
            this.router.navigate(['/operations/purchases']);
          } else {
            this.loadPurchases();
          }
        },
        error: e => this.toast.error(e?.error?.message || 'Purchase could not be saved.') });
  }

  ngOnDestroy(): void {
    if (this.purchaseEntryPage()) {
      this.billingFocus.deactivate();
    }
  }

  canDeactivateBilling(): boolean | Promise<boolean> {
    if (!this.purchaseEntryPage()) return true;
    this.syncPurchaseDirtyState();
    return this.billingFocus.requestLeave();
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.purchaseEntryPage() && this.billingFocus.hasUnsavedChanges() && !this.billingFocus.isSaving()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  private syncPurchaseDirtyState(): void {
    if (!this.purchaseEntryPage()) return;
    this.billingFocus.setDirty(this.hasUnsavedPurchaseData());
  }

  private hasUnsavedPurchaseData(): boolean {
    if (this.purchaseForm.dirty) return true;
    const raw = this.purchaseForm.getRawValue();
    const hasProduct = (raw.products ?? []).some(line => line.productId != null);
    const hasSupplier = raw.supplierId != null;
    const hasInvoiceNo = !!(raw.supplierInvoiceNo && String(raw.supplierInvoiceNo).trim());
    const hasNotes = !!(raw.notes && String(raw.notes).trim());
    return hasProduct || hasSupplier || hasInvoiceNo || hasNotes;
  }
  cancelPurchaseDraft(p: Purchase): void {
    if (!this.canCancelPurchase || p.status !== 'DRAFT' || this.saving()) return;
    this.saving.set(true);
    this.http.post<Purchase>(`${this.base}/purchases/${p.uuid}/cancel`, { reason: 'Draft cancelled by user' })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => { this.selected.set(null); this.toast.success(`Purchase ${p.purchaseNumber} cancelled.`); this.loadPurchases(); },
        error: e => this.toast.error(e?.error?.message || 'Could not cancel purchase draft.')
      });
  }
  receivePurchase(p: Purchase): void {
    if (!this.canReceivePurchase || p.status !== 'DRAFT' || this.saving()) return;
    this.executeReceivePurchase(p);
  }

  private executeReceivePurchase(p: Purchase): void {
    this.saving.set(true);
    this.http.post<Purchase>(`${this.base}/purchases/${p.uuid}/receive`, {}).pipe(finalize(() => this.saving.set(false))).subscribe({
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
    return fundType === 'ACCOUNT' ? 'Account' : (fundType === 'PETTY_CASH' ? 'Petty Cash' : '—');
  }
  recordPurchasePayment(): void {
    const p = this.selected() as Purchase | null;
    if (!p || this.paymentForm.invalid || this.saving()) { this.paymentForm.markAllAsTouched(); return; }
    this.saving.set(true); const v = this.paymentForm.getRawValue();
    this.http.post(`${this.base}/purchases/${p.uuid}/payments`, {
      paymentMethod: v.paymentMethod,
      fundType: v.fundType,
      amount: Number(v.amount),
      referenceNumber: v.referenceNumber || undefined,
      notes: v.notes || undefined
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({ next: () => {
          this.paymentForm.reset({ paymentMethod: 'CASH', fundType: 'PETTY_CASH', amount: null, referenceNumber: '', notes: '' });
          this.toast.success('Supplier payment recorded.');
          this.loadPurchasePaymentSummary(p.uuid);
          this.loadPurchases();
          this.loadMyActiveCashSession();
        },
        error: e => this.toast.error(e?.error?.message || 'Supplier payment could not be recorded.') });
  }

  loadInventorySummary(): void {
    this.http.get<any>(`${this.base}/inventory/summary`)
      .pipe(catchError(() => of(null)))
      .subscribe(s => this.inventorySummary.set(s));
  }

  readonly exportingStock = signal(false);

  loadStock(): void {
    this.activeListSub?.unsubscribe();
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.page())).set('size', '20').set('sortBy', 'productName').set('sortDir', 'asc');
    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.stockStatusFilter() && this.stockStatusFilter() !== 'ALL') params = params.set('stockStatus', this.stockStatusFilter());
    this.activeListSub = this.http.get<Page<Stock>>(`${this.base}/inventory/stock/paged`, { params })
      .pipe(finalize(() => { this.loading.set(false); this.hasLoadedOnce.set(true); }))
      .subscribe({ next: r => this.setPage(r), error: () => this.toast.error('Inventory stock could not be loaded.') });
  }

  loadMovements(): void {
    this.activeListSub?.unsubscribe();
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.movementPage())).set('size', '20');
    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.movementTypeFilter()) params = params.set('movementType', this.movementTypeFilter());
    if (this.movementFromDate()) params = params.set('fromDate', this.movementFromDate());
    if (this.movementToDate()) params = params.set('toDate', this.movementToDate());
    this.activeListSub = this.http.get<any>(`${this.base}/inventory/movements`, { params })
      .pipe(finalize(() => { this.loading.set(false); this.hasLoadedOnce.set(true); }))
      .subscribe({
        next: r => {
          this.movements.set(r.content ?? []);
          this.movementTotalPages.set(r.totalPages ?? 0);
        },
        error: () => this.toast.error('Inventory movements could not be loaded.')
      });
  }

  openReconcile(row: Stock): void {
    this.stockAdjustmentContext.set({ productUuid: row.productUuid, mode: 'RECONCILE_BATCH' });
    this.inventoryTab.set('adjustment');
  }

  onEmbeddedProductsSaved(): void {
    this.inventoryTab.set(this.canViewProducts ? 'products' : 'stock');
    this.loadInventorySummary();
    this.loadStock();
  }

  openNewStockAdjustment(): void {
    this.stockAdjustmentContext.set(null);
    this.inventoryTab.set('adjustment');
  }
  openAdjustment(row: Stock): void {
    this.stockAdjustmentContext.set({ productUuid: row.productUuid, mode: 'ADJUST' });
    this.inventoryTab.set('adjustment');
  }
  openProductMrpBatches(productCode: string): void {
    this.mrpBatchInitialSearch.set(productCode);
    this.inventoryTab.set('mrp-batches');
  }
  openMrpBatchAdjustment(batch: MrpBatchRow, mode: 'ADJUST' | 'RECONCILE_BATCH'): void {
    this.stockAdjustmentContext.set({
      productUuid: batch.productUuid,
      batchUuid: batch.uuid,
      mode
    });
    this.inventoryTab.set('adjustment');
  }

  loadRegisters(): void {
    this.loading.set(true);
    this.http.get<Register[]>(`${this.base}/cash-registers`).pipe(finalize(() => this.loading.set(false)))
      .subscribe({ next: rows => { this.rows.set(rows ?? []); this.registers.set(rows ?? []); for (const r of rows ?? []) this.loadLatestSession(r); },
        error: () => this.toast.error('Cash registers could not be loaded.') });
  }
  private loadLatestSession(r: Register): void {
    forkJoin({
      petty: this.http.get<Session>(`${this.base}/cash-registers/${r.uuid}/sessions/latest`, {
        params: new HttpParams().set('fundType', 'PETTY_CASH')
      }).pipe(catchError(() => of(null))),
      account: this.http.get<Session>(`${this.base}/cash-registers/${r.uuid}/sessions/latest`, {
        params: new HttpParams().set('fundType', 'ACCOUNT')
      }).pipe(catchError(() => of(null)))
    }).subscribe(({ petty, account }) => {
      this.registerFundSessions.update(curr => ({
        ...curr,
        [r.uuid]: { PETTY_CASH: petty, ACCOUNT: account }
      }));
      this.activeSessions.update(current => ({ ...current, [r.uuid]: petty ?? account }));
    });
  }
  createRegister(): void {
    if (this.registers().some(r => r.active)) { this.toast.error('This shop already has an active cash register. Reuse it for every shift.'); this.showRegisterForm.set(false); return; }
    if (this.registerForm.invalid || this.saving()) { this.registerForm.markAllAsTouched(); return; }
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers`, this.registerForm.getRawValue()).pipe(finalize(() => this.saving.set(false)))
      .subscribe({ next: () => { this.showRegisterForm.set(false); this.toast.success('Cash register created.'); this.loadRegisters(); },
        error: () => this.toast.error('Cash register could not be created.') });
  }
  loadMyActiveCashSession(): void {
    this.http.get<Session[]>(`${this.base}/cash-registers/sessions/active`)
      .pipe(catchError(() => of([] as Session[])))
      .subscribe(list => {
        const petty = (list ?? []).find(s => (s.fundType ?? 'PETTY_CASH') === 'PETTY_CASH') ?? null;
        const account = (list ?? []).find(s => s.fundType === 'ACCOUNT') ?? null;
        this.activeFundSessions.set({ PETTY_CASH: petty, ACCOUNT: account });
        this.myActiveCashSession.set(petty ?? account);
      });
  }

  loadSessionHistory(): void {
    let params = new HttpParams().set('page', String(this.sessionHistoryPage())).set('size', '20');
    if (this.sessionHistoryFundFilter()) {
      params = params.set('fundType', this.sessionHistoryFundFilter());
    }
    if (this.sessionHistoryFromDate()) {
      params = params.set('fromDate', this.sessionHistoryFromDate());
    }
    if (this.sessionHistoryToDate()) {
      params = params.set('toDate', this.sessionHistoryToDate());
    }
    this.http.get<Page<Session>>(`${this.base}/cash-registers/sessions/paged`, { params })
      .pipe(catchError(() => of({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 })))
      .subscribe(r => {
        this.sessionHistory.set(r.content ?? []);
        this.sessionHistoryTotalPages.set(r.totalPages ?? 0);
      });
  }

  openDefaultMovementsTab(): void {
    this.activeMovementSessionUuid.set('');
    this.movementFromDate.set(this.today);
    this.movementToDate.set(this.today);
    this.sessionMovementPage.set(0);
    this.cashTab.set('movements');
    this.loadSessionMovements('');
  }

  openMovementsTab(sessionUuid: string, fundType?: FundType): void {
    const session = [this.activeFundSessions().PETTY_CASH, this.activeFundSessions().ACCOUNT]
      .find(item => item?.uuid === sessionUuid);
    const selectedFund = fundType ?? session?.fundType ?? 'PETTY_CASH';
    this.manualMovementForm.controls.fundType.setValue(selectedFund);
    this.activeMovementSessionUuid.set(sessionUuid);
    this.cashTab.set('movements');
    this.loadSessionMovements(sessionUuid);
  }

  onExternalMovementFundChange(): void {
    // Typed reactive-form controls may expose a nullable value even though the
    // control has a default. Normalize it before using it as a keyed lookup.
    const fundType = (this.manualMovementForm.controls.fundType.value || 'PETTY_CASH') as FundType;
    const session = this.activeFundSessions()[fundType];
    if (!session?.uuid) {
      this.activeMovementSessionUuid.set('');
      this.sessionMovements.set([]);
      this.toast.error(`No active ${fundType === 'ACCOUNT' ? 'Account' : 'Petty Cash'} session is available.`);
      return;
    }
    this.activeMovementSessionUuid.set(session.uuid);
    this.loadSessionMovements(session.uuid);
  }

  loadMovementCategories(): void {
    this.http.get<any>(`${this.base}/cash-registers/movement-categories`)
      .pipe(catchError(() => of({ data: [] })))
      .subscribe(res => this.movementCategories.set(res?.data ?? []));
  }

  loadPendingOpeningReconciliations(): void {
    this.http.get<Page<any>>(`${this.base}/cash-registers/opening-reconciliations`, {
      params: new HttpParams().set('status', 'PENDING_APPROVAL').set('page', '0').set('size', '20')
    }).pipe(catchError(() => of({ content: [] } as any)))
      .subscribe(res => this.pendingOpeningReconciliations.set(res?.content ?? []));
  }

  approveOpeningReconciliation(uuid: string): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/opening-reconciliations/${uuid}/approve`, {})
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Opening reconciliation approved and session opened.');
          this.loadPendingOpeningReconciliations();
          this.loadRegisters();
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to approve reconciliation.')
      });
  }

  rejectOpeningReconciliation(uuid: string): void {
    const reason = window.prompt('Enter rejection reason (minimum 3 characters):');
    if (!reason || reason.trim().length < 3 || this.saving()) return;
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/opening-reconciliations/${uuid}/reject`, {
      rejectionReason: reason.trim()
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Opening reconciliation rejected.');
          this.loadPendingOpeningReconciliations();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to reject reconciliation.')
      });
  }

  onMovementDateFilterChange(which: 'from' | 'to', value: string): void {
    const clean = (value ?? '').trim();
    if (which === 'from') {
      this.movementFromDate.set(clean);
    } else {
      this.movementToDate.set(clean);
    }
  }

  searchCashMovements(): void {
    this.sessionMovementPage.set(0);
    this.loadSessionMovements(this.activeMovementSessionUuid());
  }

  resetCashMovementFilters(): void {
    this.movementFromDate.set(this.today);
    this.movementToDate.set(this.today);
    this.movementLedgerTypeFilter.set('');
    this.movementCategoryFilter.set('');
    this.movementReversalFilter.set('');
    this.movementReferenceFilter.set('');
    this.sessionMovementPage.set(0);
    this.loadSessionMovements(this.activeMovementSessionUuid());
  }

  loadSessionMovements(sessionUuid?: string): void {
    let params = new HttpParams()
      .set('page', String(this.sessionMovementPage()))
      .set('size', '25')
      .set('sortBy', 'createdAt')
      .set('sortDir', 'desc');
    const hasDateFilter = Boolean(this.movementFromDate() || this.movementToDate());
    if (sessionUuid && !hasDateFilter) {
      params = params.set('sessionUuid', sessionUuid);
    }
    if (this.movementFromDate()) {
      params = params.set('fromDate', this.movementFromDate());
    }
    if (this.movementToDate()) {
      params = params.set('toDate', this.movementToDate());
    }
    if (this.movementLedgerTypeFilter()) {
      params = params.set('movementType', this.movementLedgerTypeFilter());
    }
    if (this.movementCategoryFilter()) {
      params = params.set('categoryId', this.movementCategoryFilter());
    }
    if (this.movementReferenceFilter().trim()) {
      params = params.set('referenceNumber', this.movementReferenceFilter().trim());
    }
    if (this.movementReversalFilter()) {
      params = params.set('reversalStatus', this.movementReversalFilter());
    }
    this.http.get<Page<any>>(`${this.base}/cash-registers/movements/paged`, {
      params
    }).subscribe({
      next: r => {
        this.sessionMovements.set(r.content ?? []);
        this.sessionMovementTotalPages.set(r.totalPages ?? 0);
      },
      error: () => this.toast.error('Cash movements could not be loaded.')
    });
  }

  openReverseMovementModal(movement: any): void {
    this.reversingMovement.set(movement);
    this.reverseMovementReason.set('');
  }

  confirmReverseMovement(): void {
    const mov = this.reversingMovement();
    const reason = this.reverseMovementReason().trim();
    if (!mov || reason.length < 3 || this.saving()) return;
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/movements/${mov.uuid}/reverse`, { reason })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.reversingMovement.set(null);
          this.reverseMovementReason.set('');
          this.toast.success('Movement reversed with an offsetting entry.');
          this.loadSessionMovements(this.activeMovementSessionUuid());
          this.loadRegisters();
          this.loadMyActiveCashSession();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to reverse cash movement.')
      });
  }

  createManualMovement(): void {
    const v = this.manualMovementForm.getRawValue();
    const fundType = v.fundType as FundType;
    const sessionUuid = this.activeFundSessions()[fundType]?.uuid;
    if (!sessionUuid || this.manualMovementForm.invalid || this.saving()) {
      this.manualMovementForm.markAllAsTouched();
      if (!sessionUuid) {
        this.toast.error(`Open ${fundType === 'ACCOUNT' ? 'an Account' : 'a Petty Cash'} session before recording an external movement.`);
      }
      return;
    }
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/sessions/${sessionUuid}/movements`, {
      movementType: v.movementType,
      sourceType: 'MANUAL',
      amount: Number(v.amount),
      categoryId: v.categoryId ? Number(v.categoryId) : undefined,
      transactionDate: v.transactionDate || this.today,
      referenceNumber: v.referenceNumber?.trim() || undefined,
      description: v.description?.trim()
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.manualMovementForm.reset({ fundType, movementType: 'IN', categoryId: null, transactionDate: this.today, amount: null, referenceNumber: '', description: '' });
          this.toast.success(`External ${v.movementType === 'IN' ? 'receipt' : 'withdrawal'} recorded in the active cash session.`);
          this.loadSessionMovements(sessionUuid);
          this.loadRegisters();
          this.loadMyActiveCashSession();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to record external cash movement.')
      });
  }

  openTransferModal(): void {
    this.transferForm.reset({ fromFund: 'ACCOUNT', toFund: 'PETTY_CASH', amount: null, referenceNumber: '', description: '' });
    this.showTransferModal.set(true);
  }

  onTransferFromFundChange(): void {
    const from = this.transferForm.controls.fromFund.value;
    this.transferForm.controls.toFund.setValue(from === 'ACCOUNT' ? 'PETTY_CASH' : 'ACCOUNT');
  }

  confirmTransfer(): void {
    if (this.transferForm.invalid || this.saving()) {
      this.transferForm.markAllAsTouched();
      return;
    }
    const v = this.transferForm.getRawValue();
    if (v.fromFund === v.toFund) {
      this.toast.error('Source and destination funds must be different.');
      return;
    }
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/transfers`, {
      fromFund: v.fromFund,
      toFund: v.toFund,
      amount: Number(v.amount),
      referenceNumber: v.referenceNumber?.trim() || undefined,
      description: v.description?.trim()
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.showTransferModal.set(false);
          this.toast.success(`Transferred ${this.money(Number(v.amount))} from ${this.fundLabel(v.fromFund)} to ${this.fundLabel(v.toFund)}.`);
          this.loadRegisters();
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
          if (this.activeMovementSessionUuid()) {
            this.loadSessionMovements(this.activeMovementSessionUuid());
          }
        },
        error: e => this.toast.error(e?.error?.message || 'Fund transfer failed.')
      });
  }

  openSession(r: Register, fundType: FundType = 'PETTY_CASH'): void {
    this.saving.set(true);
    this.http.get<any>(`${this.base}/cash-registers/${r.uuid}/opening-preview`, {
      params: new HttpParams().set('fundType', fundType).set('businessDate', this.today)
    }).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: preview => {
        if (preview?.latestReconciliation?.approvalStatus === 'PENDING_APPROVAL') {
          this.toast.error(`An opening reconciliation is already pending approval for ${this.fundLabel(fundType)}.`);
          this.loadPendingOpeningReconciliations();
          return;
        }
        const expected = Number(preview?.expectedOpeningBalance ?? 0);
        this.openingPreview.set(preview);
        this.selectedRegister.set(r);
        this.openingForm.reset({
          fundType,
          openingBalance: Number.isFinite(expected) ? expected : 0,
          reasonCode: '',
          explanation: '',
          openingNotes: ''
        });
        this.showOpenSession.set(true);
      },
      error: e => this.toast.error(e?.error?.message || 'Previous session balance could not be loaded. Please try again.')
    });
  }

  openingVariance(): number {
    const preview = this.openingPreview();
    if (!preview) return 0;
    const expected = Number(preview.expectedOpeningBalance ?? 0);
    const actual = Number(this.openingForm.controls.openingBalance.value ?? 0);
    return Math.round((actual - expected + Number.EPSILON) * 100) / 100;
  }

  confirmOpenSession(): void {
    const r = this.selectedRegister();
    if (!r || this.openingForm.invalid || this.saving()) { this.openingForm.markAllAsTouched(); return; }
    const v = this.openingForm.getRawValue();
    const variance = this.openingVariance();
    const explanation = v.explanation?.trim() ?? '';
    if (variance !== 0 && explanation.length < 5) {
      this.openingForm.controls.explanation.markAsTouched();
      this.toast.error('Please enter a variance reason of at least 5 characters.');
      return;
    }
    this.saving.set(true);
    const fundType = (v.fundType ?? 'PETTY_CASH') as FundType;
    this.http.post<any>(`${this.base}/cash-registers/${r.uuid}/sessions/reconciled`, {
      fundType,
      businessDate: this.today,
      openingBalance: Number(v.openingBalance),
      reasonCode: variance !== 0 ? 'OTHER' : undefined,
      explanation: variance !== 0 ? explanation : undefined,
      openingNotes: v.openingNotes?.trim() || undefined
    })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: res => {
          this.showOpenSession.set(false);
          if (res?.pendingApproval) {
            this.toast.success('Opening variance exceeds tolerance. Submitted for manager approval.');
            this.loadPendingOpeningReconciliations();
            return;
          }
          const s = res?.session;
          if (s) {
            this.registerFundSessions.update(curr => ({
              ...curr,
              [r.uuid]: { ...(curr[r.uuid] ?? { PETTY_CASH: null, ACCOUNT: null }), [fundType]: s }
            }));
            this.activeSessions.update(curr => ({ ...curr, [r.uuid]: s }));
          }
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
          this.toast.success(`${this.fundLabel(fundType)} session opened for ${r.name}.`);
        },
        error: e => this.toast.error(e?.error?.message || 'Could not open session.')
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
  closeSession(r: Register, fundType?: FundType): void {
    const regSessions = this.registerFundSessions()[r.uuid];
    const targetFund = fundType ?? this.activeSessions()[r.uuid]?.fundType ?? 'PETTY_CASH';
    const session = (targetFund === 'ACCOUNT' ? regSessions?.ACCOUNT : regSessions?.PETTY_CASH) ?? this.activeSessions()[r.uuid];
    if (!session) return;
    this.selectedRegister.set(r);
    this.selectedClosingFund.set((session.fundType ?? targetFund) as FundType);
    this.activeSessions.update(curr => ({ ...curr, [r.uuid]: session }));
    this.closingForm.reset({
      actualClosingBalance: Math.max(0, Number(session.expectedClosingBalance ?? 0)),
      useDenominations: false,
      denomination500: 0,
      denomination200: 0,
      denomination100: 0,
      denomination50: 0,
      denomination20: 0,
      denomination10: 0,
      coinsAmount: 0,
      differenceReason: ''
    });
    this.showCloseSession.set(true);
  }
  closingDenominationTotal(): number {
    const v = this.closingForm.getRawValue();
    const notes =
      (Number(v.denomination500) || 0) * 500 +
      (Number(v.denomination200) || 0) * 200 +
      (Number(v.denomination100) || 0) * 100 +
      (Number(v.denomination50) || 0) * 50 +
      (Number(v.denomination20) || 0) * 20 +
      (Number(v.denomination10) || 0) * 10;
    return Math.round((notes + (Number(v.coinsAmount) || 0) + Number.EPSILON) * 100) / 100;
  }
  closingDifference(): number {
    const r = this.selectedRegister();
    const session = r ? this.activeSessions()[r.uuid] : null;
    if (!session) return 0;
    const actual = this.closingForm.controls.useDenominations.value
      ? this.closingDenominationTotal()
      : Number(this.closingForm.controls.actualClosingBalance.value ?? 0);
    return Math.round((actual - Number(session.expectedClosingBalance ?? 0) + Number.EPSILON) * 100) / 100;
  }
  confirmCloseSession(): void {
    const r = this.selectedRegister();
    const session = r ? this.activeSessions()[r.uuid] : null;
    if (!r || !session || this.closingForm.invalid || this.saving()) { this.closingForm.markAllAsTouched(); return; }
    this.saving.set(true);
    const v = this.closingForm.getRawValue();
    const payload = {
      actualClosingBalance: v.useDenominations ? this.closingDenominationTotal() : Number(v.actualClosingBalance),
      useDenominations: Boolean(v.useDenominations),
      denomination500: Number(v.denomination500 || 0),
      denomination200: Number(v.denomination200 || 0),
      denomination100: Number(v.denomination100 || 0),
      denomination50: Number(v.denomination50 || 0),
      denomination20: Number(v.denomination20 || 0),
      denomination10: Number(v.denomination10 || 0),
      coinsAmount: Number(v.coinsAmount || 0),
      differenceReason: v.differenceReason?.trim() || undefined
    };
    this.http.post<Session>(`${this.base}/cash-registers/sessions/${session.uuid}/close`, payload)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: s => {
          const closedFund = (s.fundType ?? this.selectedClosingFund()) as FundType;
          this.registerFundSessions.update(curr => ({
            ...curr,
            [r.uuid]: { ...(curr[r.uuid] ?? { PETTY_CASH: null, ACCOUNT: null }), [closedFund]: s }
          }));
          this.activeSessions.update(curr => ({ ...curr, [r.uuid]: s }));
          this.showCloseSession.set(false);
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
          if (this.type() === 'daily-closing') {
            this.loadOpenSessionsForDailyClosing();
            this.previewDailyClosing();
          }
          this.toast.success(`${this.fundLabel(closedFund)} session closed for ${r.name}.`);
        },
        error: e => this.toast.error(e?.error?.message || 'Session could not be closed.')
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
    }).pipe(finalize(() => this.openDailySessionsLoading.set(false))).subscribe(({ registers, sessions }) => {
      this.registers.set(registers ?? []);
      const open = sessions.content ?? [];
      const byRegister: Record<string, Session | null> = {};
      for (const session of open) byRegister[session.registerUuid] = session;
      this.activeSessions.update(current => ({ ...current, ...byRegister }));
      this.openDailySessions.set(open);
      this.openDailySessionsLoadError.set(loadFailed);
    });
  }

  loadClosings(): void {
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.page())).set('size', '20').set('sortBy', 'businessDate').set('sortDir', 'desc');
    if (this.closingFromDate()) params = params.set('fromDate', this.closingFromDate());
    if (this.closingToDate()) params = params.set('toDate', this.closingToDate());
    this.http.get<Page<Closing>>(`${this.base}/daily-closings/paged`, { params }).pipe(finalize(() => this.loading.set(false)))
      .subscribe({ next: r => this.setPage(r), error: () => this.toast.error('Daily closing history could not be loaded.') });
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
      .subscribe({ next: closing => {
          this.toast.success('Daily closing completed.');
          this.selectedClosing.set(closing);
          this.loadClosings();
          this.previewDailyClosing();
        },
        error: e => this.toast.error(e?.error?.message || 'Daily closing failed.') });
  }
  exportInventoryStockExcel(): void {
    if (this.exportingStock()) return;
    this.exportingStock.set(true);
    let params = new HttpParams().set('page', '0').set('size', '1000').set('sortBy', 'productName').set('sortDir', 'asc');
    if (this.search().trim()) params = params.set('search', this.search().trim());
    const statusFilter = this.stockStatusFilter() || 'ALL';
    if (statusFilter !== 'ALL') params = params.set('stockStatus', statusFilter);

    this.http.get<Page<Stock>>(`${this.base}/inventory/stock/paged`, { params })
      .pipe(finalize(() => this.exportingStock.set(false)))
      .subscribe({
        next: res => {
          const rows = (res.content ?? []).map(s => ({
            'SKU / Code': s.productCode ?? '',
            'Part No.': s.partNo ?? '',
            'Product Name': s.productName ?? '',
            'Available Qty': Number(s.quantity ?? 0),
            'Unit': s.unit ?? '',
            'Reorder Level': Number(s.minimumStock ?? 0),
            'Status': s.quantity <= 0 ? 'OUT OF STOCK' : (s.lowStock ? 'LOW STOCK' : 'IN STOCK')
          }));
          if (!rows.length) {
            this.toast.error('No stock records match the selected filter to export.');
            return;
          }
          const ws = XLSX.utils.json_to_sheet(rows);
          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, ws, 'Inventory Stock');
          const slug = statusFilter.toLowerCase().replace(/_/g, '-');
          XLSX.writeFile(wb, `inventory-${slug}.xlsx`);
        },
        error: () => this.toast.error('Could not export inventory stock.')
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

  onMrpBatchStockChanged(): void {
    this.loadInventorySummary();
    this.loadStock();
  }

  hasCashDifference(value: number | null | undefined): boolean { return Number(value ?? 0) !== 0; }
  private setPage<T>(r: Page<T>): void { this.rows.set(r.content ?? []); this.totalPages.set(r.totalPages ?? 0); this.totalElements.set(r.totalElements ?? 0); }
  changePage(delta: number): void {
    const next = this.page() + delta; if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    if (this.type() === 'purchases') this.loadPurchases();
    if (this.type() === 'inventory') { this.loadStock(); }
    if (this.type() === 'daily-closing') this.loadClosings();
  }
  selectedStockCount(): number {
    return Object.values(this.selectedStockUuids()).filter(Boolean).length;
  }
  toggleStockSelection(row: Stock): void {
    const next = { ...this.selectedStockUuids() };
    if (next[row.productUuid]) delete next[row.productUuid];
    else next[row.productUuid] = true;
    this.selectedStockUuids.set(next);
  }
  toggleSelectAllVisibleStock(checked: boolean): void {
    const next = { ...this.selectedStockUuids() };
    for (const s of (this.rows() as Stock[])) {
      if (checked) next[s.productUuid] = true;
      else delete next[s.productUuid];
    }
    this.selectedStockUuids.set(next);
  }
  selectLowStockVisible(): void {
    const next = { ...this.selectedStockUuids() };
    let count = 0;
    for (const s of (this.rows() as Stock[])) {
      if (s.quantity <= 0 || s.lowStock) {
        next[s.productUuid] = true;
        count++;
      }
    }
    this.selectedStockUuids.set(next);
    if (count === 0) this.toast.info('No low-stock products on this page.');
  }
  deselectAllStock(): void {
    this.selectedStockUuids.set({});
  }
  addSelectedStockToNeededProducts(): void {
    const sel = this.selectedStockUuids();
    const chosen = (this.rows() as Stock[]).filter(s => sel[s.productUuid]);
    if (!chosen.length) {
      this.toast.info('Select one or more products first.');
      return;
    }
    this.pendingNeededItems.set(
      chosen.map(s => ({
        productUuid: s.productUuid,
        displayName: s.productName,
        originalProductName: s.productName,
        productCode: s.productCode || '',
        partNo: s.partNo || '',
        brandName: '',
        description: '',
        currentStock: Number(s.quantity ?? 0),
        requiredQty: Math.max(1, Number(s.minimumStock ?? 0) > Number(s.quantity ?? 0) ? Number(s.minimumStock) - Number(s.quantity) : 1),
        unitName: s.unit || 'PCS',
        remarks: '',
      }))
    );
    this.selectedStockUuids.set({});
    this.inventoryTab.set('needed-products');
  }
  onSearch(value: string): void {
    this.search.set(value);
    this.searchInput$.next(value);
  }
  title(): string { return ({ purchases: 'Purchases', inventory: 'Inventory', 'cash-register': 'Cash Register', 'daily-closing': 'Daily Closing' } as const)[this.type()]; }
  money(value: number | null | undefined): string { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0)); }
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
  private localDate(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
}
