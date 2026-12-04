import { ChangeDetectionStrategy, Component, computed, DestroyRef, HostListener, inject, OnInit, signal } from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, distinctUntilChanged, finalize, of, Subject, Subscription, switchMap } from 'rxjs';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

export type VelocityPeriodPreset =
  | 'LAST_7_DAYS'
  | 'LAST_30_DAYS'
  | 'LAST_3_MONTHS'
  | 'LAST_6_MONTHS'
  | 'LAST_12_MONTHS'
  | 'THIS_WEEK'
  | 'THIS_MONTH'
  | 'PREVIOUS_MONTH'
  | 'THIS_YEAR'
  | 'PREVIOUS_YEAR'
  | 'CUSTOM';


export interface VelocityThresholdSettings {
  fastDailyDemandThreshold: number; fastMinimumUnits: number; fastSellingDays: number;
  mediumDailyDemandThreshold: number; mediumMinimumUnits: number; mediumSellingDays: number; updatedAt?: string;
}

export interface ProductVelocityItem {
  productUuid: string;
  productCode: string;
  partNo: string;
  barcode?: string | null;
  productName: string;
  categoryUuid: string;
  categoryName: string;
  brandUuid: string;
  brandName: string;
  unit: string;
  active: boolean;
  sellingPrice: number;
  purchasePrice: number;
  availableStock: number;
  minimumStock: number;
  unitsSold: number;
  salesRevenue: number;
  averageDailyDemand: number;
  daysWithSales: number;
  previousUnitsSold: number;
  demandDifference: number;
  demandGrowthPercent: number | null;
  demandDirection: string;
  daysOfStockCover: number | null;
  estimatedStockOutDate: string | null;
  movementType: string;
  stockStatus: string;
  reorderRequired: boolean;
  supplierLeadTimeDays: number | null;
  safetyStock: number;
  reorderPoint: number | null;
  confirmedIncomingStock: number;
  suggestedPurchaseQuantity: number;
  preferredSupplierUuid: string | null;
  preferredSupplierName: string | null;
  supplierCount?: number;
  purchaseReceipts: number;
  salesDeductions: number;
  salesReturns: number;
  purchaseReturns: number;
  positiveAdjustments: number;
  negativeAdjustments: number;
  lastSaleDate: string | null;
  createdDate: string | null;
}

export interface VelocitySummary {
  totalProductsAnalysed: number;
  totalUnitsSold: number;
  totalSalesRevenue: number;
  fastMovingCount: number;
  mediumMovingCount: number;
  slowMovingCount: number;
  nonMovingCount: number;
  newProductCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  reorderRequiredCount: number;
}

export interface StockVelocityResponse {
  fromDate: string;
  toDate: string;
  previousFromDate: string;
  previousToDate: string;
  periodDays: number;
  generatedAt: string;
  classificationRules: string;
  summary: VelocitySummary;
  items: ProductVelocityItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface ProductVelocityDetailResponse {
  fromDate: string;
  toDate: string;
  item: ProductVelocityItem;
  monthlyTrend: { monthStart: string; netUnitsSold: number; netRevenue: number }[];
}

export interface SupplierPurchaseHistoryItem {
  purchaseUuid: string;
  purchaseNumber: string;
  supplierInvoiceNo: string;
  purchaseDate: string;
  receivedAt: string | null;
  purchaseStatus: string;
  supplierUuid: string;
  supplierName: string;
  quantityOrdered: number;
  quantityReceived: number;
  returnedQuantity: number;
  netReceivedQuantity: number;
  baseUnitRate: number;
  discountAmount: number;
  discountAdjustedUnitRate: number;
  taxPercent: number;
  taxAmount: number;
  taxAmountPerUnit: number;
  taxInclusiveUnitRate: number;
  lineTotal: number;
}

export interface SupplierPriceComparison {
  supplierUuid: string;
  supplierName: string;
  supplierCode?: string;
  latestPurchaseDate: string;
  latestReceivedDate?: string | null;
  lastPurchaseReference: string;
  lastSupplierInvoiceNo?: string | null;
  latestUnitRateExclTax: number;
  latestUnitRateInclTax: number;
  previousUnitRateExclTax?: number | null;
  previousUnitRateInclTax?: number | null;
  latestReceivedQuantity: number;
  lowestHistoricalRateExclTax: number;
  highestHistoricalRateExclTax: number;
  weightedAverageRateExclTax: number;
  lowestHistoricalRateInclTax: number;
  highestHistoricalRateInclTax: number;
  weightedAverageRateInclTax: number;
  totalPurchasedQuantity: number;
  totalReceivedQuantity?: number;
  totalReturnedQuantity: number;
  totalNetQuantity: number;
  transactionCount: number;
  totalPurchaseValueExclTax: number;
  totalPurchaseValueInclTax: number;
  lowestHistoricalRate: boolean;
  mostRecentSupplier: boolean;
  highestHistoricalRate: boolean;
  significantPriceIncrease: boolean;
}

export interface PurchasePriceTrendPoint {
  purchaseDate: string;
  supplierUuid: string;
  supplierName: string;
  purchaseNumber: string;
  quantity: number;
  netQuantity: number;
  unitRateExclTax: number;
  unitRateInclTax: number;
  overallWeightedAvgExclTax: number;
}

export interface ProcurementInsights {
  lastPurchaseSupplier: string | null;
  lastPurchaseDate: string | null;
  lastPurchaseRateExclTax: number | null;
  lastPurchaseRateInclTax: number | null;
  lastReceivedQuantity: number | null;
  historicalWeightedAvgExclTax: number | null;
  lowestHistoricalRateExclTax: number | null;
  highestHistoricalRateExclTax?: number | null;
  lowestHistoricalSupplier: string | null;
  lifetimeSupplierCount?: number;
  purchaseFrequencyCount: number;
  costTrendDirection: string;
  estimatedGrossMarginPercent: number | null;
  dataLimitationNote: string;
  periodSupplierCount?: number;
  totalOrderedQuantity?: number;
  totalReceivedQuantity?: number;
  totalReturnedQuantity?: number;
  netRetainedQuantity?: number;
  purchaseTransactionCount?: number;
  previousPurchaseRateExclTax?: number | null;
  previousPurchaseRateInclTax?: number | null;
  priceChangePercent?: number | null;
  averageReceivedQuantity?: number | null;
  returnPercentage?: number | null;
}

export interface ProductSelectorOption {
  uuid: string;
  name: string;
  productCode: string;
  partNo: string;
  barcode?: string | null;
  brandName?: string | null;
  categoryName?: string | null;
  unit?: string;
  qty?: number;
  minimumStock?: number;
  active?: boolean;
}

export interface ProductProcurementResponse {
  productUuid: string;
  fromDate: string;
  toDate: string;
  insights: ProcurementInsights;
  supplierComparisons: SupplierPriceComparison[];
  priceTrend: PurchasePriceTrendPoint[];
  history: SupplierPurchaseHistoryItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export type DrawerTab = 'overview' | 'velocity' | 'history' | 'trends' | 'movements' | 'reorder';
export type VelocityViewMode = 'velocity' | 'product-suppliers' | 'supplier-products';

export interface SupplierProductMatrixItem {
  productUuid: string;
  productCode: string;
  partNo: string;
  productName: string;
  unit: string;
  availableStock: number;
  supplierUuid: string;
  supplierName: string;
  supplierCode: string;
  supplierPhone: string;
  transactionCount: number;
  totalNetQuantity: number;
  lastPurchaseDate: string;
  lastPurchaseReference: string;
  lastUnitRateExclTax: number;
  lastUnitRateInclTax: number;
  weightedAvgRateExclTax: number;
  weightedAvgRateInclTax: number;
  minRateExclTax: number;
  maxRateExclTax: number;
  lowestForProduct: boolean;
  mostRecentForProduct: boolean;
  productSupplierCount: number;
}

export interface SupplierProductMatrixResponse {
  fromDate: string;
  toDate: string;
  items: SupplierProductMatrixItem[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

@Component({
  selector: 'app-stock-velocity',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyPipe, DatePipe, DecimalPipe, AppIconComponent, SkeletonComponent, AppTooltipDirective],
  templateUrl: './stock-velocity.component.html',
  styleUrl: './stock-velocity.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StockVelocityComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1`;
  private velocityRequest: Subscription | null = null;
  private detailRequest: Subscription | null = null;
  private pwsRequest: Subscription | null = null;
  private pwsDetailRequest: Subscription | null = null;
  private velocityRequestSequence = 0;
  private pwsRequestSequence = 0;
  private pwsDetailRequestSequence = 0;

  readonly activeTab = signal<'velocity' | 'product-suppliers'>('velocity');

  // Product-wise Suppliers tab state (lazy-loaded on tab/product selection)
  readonly productCatalog = signal<ProductSelectorOption[]>([]);
  readonly productCatalogLoading = signal(false);
  readonly productSearchQuery = signal('');
  readonly productSearchError = signal<string | null>(null);
  readonly productSearchOpened = signal(false);
  private readonly productSearchSubject = new Subject<string>();
  readonly selectedProductInfoCache = signal<ProductSelectorOption | null>(null);
  readonly selectedProductUuid = signal('');
  readonly pwsLoading = signal(false);
  readonly pwsError = signal<string | null>(null);
  readonly pwsData = signal<ProductProcurementResponse | null>(null);
  readonly pwsVelocityDetail = signal<ProductVelocityDetailResponse | null>(null);
  readonly pwsPeriodPreset = signal<'3M' | '6M' | '12M' | 'CUSTOM'>('12M');
  readonly pwsFromDate = signal(this.offsetMonths(-12));
  readonly pwsToDate = signal(this.todayDate());
  readonly pwsSupplierUuid = signal('');
  readonly pwsStatusFilter = signal<'ALL' | 'RECEIVED' | 'DRAFT' | 'CANCELLED'>('ALL');
  readonly pwsSearch = signal('');
  readonly pwsSortBy = signal('purchaseDateDesc');
  readonly pwsPage = signal(0);
  readonly pwsSize = signal(10);
  readonly pwsCompSortBy = signal<'latestDateDesc' | 'supplierAsc' | 'latestRateAsc' | 'lowestRateAsc' | 'weightedAvgAsc'>('latestDateDesc');
  readonly pwsCompPage = signal(0);
  readonly pwsCompSize = signal(10);
  readonly pwsPriceBasis = signal<'EXCL_TAX' | 'INCL_TAX'>('EXCL_TAX');
  readonly pwsDetailSupplier = signal<SupplierPriceComparison | null>(null);
  readonly pwsDetailHistory = signal<SupplierPurchaseHistoryItem | null>(null);
  readonly pwsDetailContext = signal<
    | { type: 'supplier'; supplier: SupplierPriceComparison }
    | { type: 'purchase'; purchase: SupplierPurchaseHistoryItem }
    | null
  >(null);

  readonly filteredProductCatalog = computed(() => {
    return this.productCatalog();
  });

  readonly selectedProductInfo = computed(() =>
    this.selectedProductUuid()
      ? this.productCatalog().find(p => p.uuid === this.selectedProductUuid()) ?? this.selectedProductInfoCache()
      : null
  );

  readonly pwsSummary = computed(() => {
    const proc = this.pwsData();
    const comps = proc?.supplierComparisons ?? [];
    const ins = proc?.insights;
    const totalTxns = comps.reduce((s, c) => s + Number(c.transactionCount || 0), 0);
    const totalPurchasedQty = comps.reduce((s, c) => s + Number(c.totalPurchasedQuantity || 0), 0);
    const totalReceivedQty = comps.reduce((s, c) => s + Number(c.totalReceivedQuantity ?? c.totalPurchasedQuantity ?? 0), 0);
    const totalReturnedQty = comps.reduce((s, c) => s + Number(c.totalReturnedQuantity || 0), 0);
    return {
      lifetimeSuppliers: ins?.lifetimeSupplierCount ?? comps.length,
      rangeSuppliers: ins?.periodSupplierCount ?? comps.length,
      totalTxns: ins?.purchaseTransactionCount ?? totalTxns,
      totalPurchasedQty: ins?.totalOrderedQuantity ?? totalPurchasedQty,
      totalReceivedQty: ins?.totalReceivedQuantity ?? totalReceivedQty,
      totalReturnedQty: ins?.totalReturnedQuantity ?? totalReturnedQty,
      netRetainedQty: ins?.netRetainedQuantity ?? (totalReceivedQty - totalReturnedQty),
      latestRateExcl: ins?.lastPurchaseRateExclTax ?? null,
      latestRateIncl: ins?.lastPurchaseRateInclTax ?? null,
      lowestRateExcl: ins?.lowestHistoricalRateExclTax ?? null,
      highestRateExcl: ins?.highestHistoricalRateExclTax ?? null,
      weightedAvgExcl: ins?.historicalWeightedAvgExclTax ?? null
    };
  });

  readonly pwsSortedComparisons = computed(() => {
    const comps = [...(this.pwsData()?.supplierComparisons ?? [])];
    const sort = this.pwsCompSortBy();
    comps.sort((a, b) => {
      switch (sort) {
        case 'supplierAsc': return (a.supplierName || '').localeCompare(b.supplierName || '');
        case 'latestRateAsc': return Number(a.latestUnitRateExclTax || 0) - Number(b.latestUnitRateExclTax || 0);
        case 'lowestRateAsc': return Number(a.lowestHistoricalRateExclTax || 0) - Number(b.lowestHistoricalRateExclTax || 0);
        case 'weightedAvgAsc': return Number(a.weightedAverageRateExclTax || 0) - Number(b.weightedAverageRateExclTax || 0);
        default: return (b.latestPurchaseDate || '').localeCompare(a.latestPurchaseDate || '');
      }
    });
    return comps;
  });

  readonly pwsCompTotalPages = computed(() => {
    const total = this.pwsSortedComparisons().length;
    return total === 0 ? 0 : Math.ceil(total / this.pwsCompSize());
  });

  readonly pwsPagedComparisons = computed(() => {
    const start = this.pwsCompPage() * this.pwsCompSize();
    return this.pwsSortedComparisons().slice(start, start + this.pwsCompSize());
  });

  readonly pwsFilteredHistory = computed(() => {
    const list = this.pwsData()?.history ?? [];
    const st = this.pwsStatusFilter();
    if (st === 'ALL') return list;
    return list.filter(h => h.purchaseStatus === st);
  });

  readonly pwsTrendSummary = computed(() => {
    const pts = this.pwsData()?.priceTrend ?? [];
    const basis = this.pwsPriceBasis();
    const values = pts.map(p => basis === 'INCL_TAX' ? Number(p.unitRateInclTax || 0) : Number(p.unitRateExclTax || 0));
    const maxRate = Math.max(1, ...values);
    return { pts, maxRate };
  });

  readonly periodOptions: { value: VelocityPeriodPreset; label: string }[] = [
    { value: 'LAST_7_DAYS', label: 'Last 7 days – Weekly' },
    { value: 'LAST_30_DAYS', label: 'Last 30 days – Monthly' },
    { value: 'LAST_3_MONTHS', label: 'Last 3 months' },
    { value: 'LAST_6_MONTHS', label: 'Last 6 months' },
    { value: 'LAST_12_MONTHS', label: 'Last 12 months – Yearly' },
    { value: 'THIS_WEEK', label: 'This week' },
    { value: 'THIS_MONTH', label: 'This month' },
    { value: 'PREVIOUS_MONTH', label: 'Previous month' },
    { value: 'THIS_YEAR', label: 'This year' },
    { value: 'PREVIOUS_YEAR', label: 'Previous year' },
    { value: 'CUSTOM', label: 'Custom date range' }
  ];

  readonly sortOptions = [
    { value: 'unitsSoldDesc', label: 'Highest units sold' },
    { value: 'unitsSoldAsc', label: 'Lowest units sold' },
    { value: 'revenueDesc', label: 'Highest sales revenue' },
    { value: 'dailyDemandDesc', label: 'Highest average daily demand' },
    { value: 'stockCoverAsc', label: 'Lowest stock coverage' },
    { value: 'stockCoverDesc', label: 'Highest stock coverage' },
    { value: 'growthDesc', label: 'Highest demand growth' },
    { value: 'growthAsc', label: 'Lowest demand growth' }
  ];

  readonly periodPreset = signal<VelocityPeriodPreset>('LAST_30_DAYS');
  readonly fromDate = signal(this.offsetDate(-29));
  readonly toDate = signal(this.todayDate());
  readonly search = signal('');
  readonly categoryUuid = signal('');
  readonly brandUuid = signal('');
  readonly activeFilter = signal<'ALL' | 'ACTIVE' | 'INACTIVE'>('ACTIVE');
  readonly stockStatus = signal('');
  readonly movementType = signal('');
  readonly sortBy = signal('unitsSoldDesc');
  readonly page = signal(0);
  readonly size = signal(20);
  readonly pageSizeOptions = [10, 20, 50, 100];

  readonly loading = signal(false);
  readonly exporting = signal(false);
  readonly error = signal<string | null>(null);
  readonly data = signal<StockVelocityResponse | null>(null);
  readonly categories = signal<{ uuid: string; name: string }[]>([]);
  readonly brands = signal<{ uuid: string; name: string }[]>([]);
  readonly showRules = signal(false);
  readonly thresholdModalOpen = signal(false);
  readonly thresholdLoading = signal(false);
  readonly thresholdSaving = signal(false);
  readonly thresholdError = signal<string | null>(null);
  readonly canAdjustInventory = computed(() => this.auth.hasPermission('INVENTORY.ADJUST'));
  readonly thresholdDefaults: VelocityThresholdSettings = {
    fastDailyDemandThreshold: 0.50, fastMinimumUnits: 10, fastSellingDays: 3,
    mediumDailyDemandThreshold: 0.15, mediumMinimumUnits: 3, mediumSellingDays: 2
  };
  readonly thresholdForm = signal<VelocityThresholdSettings>({ ...this.thresholdDefaults });
  readonly exportScope = signal<'ALL_MATCHING' | 'CURRENT_PAGE'>('ALL_MATCHING');

  readonly detailLoading = signal(false);
  readonly selectedDetail = signal<ProductVelocityDetailResponse | null>(null);
  readonly drawerOpen = signal(false);

  readonly maxTrendUnits = computed(() => Math.max(
    1,
    ...(this.selectedDetail()?.monthlyTrend ?? []).map(point => Number(point.netUnitsSold || 0))
  ));

  readonly canCreatePurchase = computed(() => this.auth.hasPermission('PURCHASES.CREATE'));
  private readonly searchInput$ = new Subject<string>();

  ngOnInit(): void {
    this.searchInput$
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        this.loadVelocity();
      });
    this.productSearchSubject
      .pipe(
        debounceTime(300),
        distinctUntilChanged(),
        switchMap(query => {
          const trimmed = query.trim();
          if (!trimmed) {
            this.productCatalogLoading.set(false);
            this.productCatalog.set([]);
            this.productSearchError.set(null);
            return of(null);
          }
          this.productCatalogLoading.set(true);
          this.productSearchError.set(null);
          return this.http.get<any>(`${this.base}/products/search`, {
            params: { q: trimmed, page: 0, size: 15 }
          }).pipe(
            takeUntilDestroyed(this.destroyRef),
            catchError(() => {
              this.productSearchError.set('Unable to search products. Please try again.');
              return of(null);
            }),
            finalize(() => this.productCatalogLoading.set(false))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(response => {
        if (response) this.productCatalog.set(response.content ?? []);
      });
    this.loadLookups();
    this.loadVelocity();
  }

  onSearchChange(value: string): void {
    this.search.set(value);
    this.searchInput$.next(value.trim());
  }

  clearSearch(): void {
    this.search.set('');
    this.searchInput$.next('');
  }

  private loadLookups(): void {
    this.http.get<any>(`${this.base}/product-categories/paged`, { params: { page: 0, size: 200, sortBy: 'name', sortDir: 'asc' } })
      .pipe(catchError(() => of({ content: [] })))
      .subscribe(r => this.categories.set(r.content ?? []));
    this.http.get<any>(`${this.base}/product-brands/paged`, { params: { page: 0, size: 200, sortBy: 'name', sortDir: 'asc' } })
      .pipe(catchError(() => of({ content: [] })))
      .subscribe(r => this.brands.set(r.content ?? []));
  }

  onPeriodChange(preset: VelocityPeriodPreset): void {
    this.periodPreset.set(preset);
    if (preset === 'CUSTOM') return;
    const today = new Date(`${this.todayDate()}T00:00:00`);
    let start = new Date(today);
    let end = new Date(today);

    switch (preset) {
      case 'LAST_7_DAYS':
        start.setDate(end.getDate() - 6);
        break;
      case 'LAST_30_DAYS':
        start.setDate(end.getDate() - 29);
        break;
      case 'LAST_3_MONTHS':
        start = new Date(end.getFullYear(), end.getMonth() - 3, end.getDate() + 1);
        break;
      case 'LAST_6_MONTHS':
        start = new Date(end.getFullYear(), end.getMonth() - 6, end.getDate() + 1);
        break;
      case 'LAST_12_MONTHS':
        start = new Date(end.getFullYear(), end.getMonth() - 12, end.getDate() + 1);
        break;
      case 'THIS_WEEK': {
        const day = start.getDay();
        const diff = day === 0 ? 6 : day - 1;
        start.setDate(start.getDate() - diff);
        break;
      }
      case 'THIS_MONTH':
        start = new Date(today.getFullYear(), today.getMonth(), 1);
        break;
      case 'PREVIOUS_MONTH':
        start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        end = new Date(today.getFullYear(), today.getMonth(), 0);
        break;
      case 'THIS_YEAR':
        start = new Date(today.getFullYear(), 0, 1);
        break;
      case 'PREVIOUS_YEAR':
        start = new Date(today.getFullYear() - 1, 0, 1);
        end = new Date(today.getFullYear() - 1, 11, 31);
        break;
    }

    this.fromDate.set(this.formatIsoDate(start));
    this.toDate.set(this.formatIsoDate(end));
    this.page.set(0);
    this.loadVelocity();
  }

  applyCustomDates(): void {
    if (!this.fromDate() || !this.toDate() || this.fromDate() > this.toDate()) {
      this.toast.warning('Select a valid start and end date.');
      return;
    }
    this.periodPreset.set('CUSTOM');
    this.page.set(0);
    this.loadVelocity();
  }

  applyQuickFilter(type: 'ALL' | 'FAST_MOVING' | 'MEDIUM_MOVING' | 'SLOW_MOVING' | 'NON_MOVING' | 'LOW_AND_OUT' | 'OUT_OF_STOCK' | 'REORDER_REQUIRED'): void {
    this.page.set(0);
    if (type === 'ALL') {
      this.movementType.set('');
      this.stockStatus.set('');
    } else if (['FAST_MOVING', 'MEDIUM_MOVING', 'SLOW_MOVING', 'NON_MOVING'].includes(type)) {
      this.movementType.set(this.movementType() === type ? '' : type);
      this.stockStatus.set('');
    } else {
      this.stockStatus.set(this.stockStatus() === type ? '' : type);
      this.movementType.set('');
    }
    this.loadVelocity();
  }

  isQuickFilterActive(type: string): boolean {
    if (type === 'ALL') return !this.movementType() && !this.stockStatus();
    return this.movementType() === type || this.stockStatus() === type;
  }

  resetAndRefresh(): void {
    this.periodPreset.set('LAST_30_DAYS');
    this.fromDate.set(this.offsetDate(-29));
    this.toDate.set(this.todayDate());
    this.search.set('');
    this.categoryUuid.set('');
    this.brandUuid.set('');
    this.activeFilter.set('ACTIVE');
    this.stockStatus.set('');
    this.movementType.set('');
    this.sortBy.set('unitsSoldDesc');
    this.page.set(0);
    this.loadVelocity();
  }

  private buildQueryParams(includePaging: boolean): HttpParams {
    let params = new HttpParams()
      .set('fromDate', this.fromDate())
      .set('toDate', this.toDate())
      .set('sortBy', this.sortBy());
    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.categoryUuid()) params = params.set('categoryUuid', this.categoryUuid());
    if (this.brandUuid()) params = params.set('brandUuid', this.brandUuid());
    if (this.activeFilter() === 'ACTIVE') params = params.set('active', 'true');
    else if (this.activeFilter() === 'INACTIVE') params = params.set('active', 'false');
    if (this.stockStatus()) params = params.set('stockStatus', this.stockStatus());
    if (this.movementType()) params = params.set('movementType', this.movementType());
    if (includePaging) {
      params = params.set('page', String(this.page())).set('size', String(this.size()));
    }
    return params;
  }

  onPageSizeChange(newSize: number | string): void {
    const parsed = Number(newSize);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    this.size.set(parsed);
    this.page.set(0);
    this.loadVelocity();
  }

  openThresholdModal(): void {
    if (!this.canAdjustInventory()) return;
    this.thresholdModalOpen.set(true);
    this.thresholdLoading.set(true);
    this.thresholdError.set(null);
    this.http.get<VelocityThresholdSettings>(`${this.base}/inventory/velocity/thresholds`)
      .pipe(finalize(() => this.thresholdLoading.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: value => this.thresholdForm.set({ ...value }),
        error: () => this.thresholdError.set('Unable to load movement thresholds. Please try again.') });
  }

  updateThresholdField(field: keyof VelocityThresholdSettings, value: string | number): void {
    this.thresholdForm.update(current => ({ ...current, [field]: Number(value) }));
  }

  resetThresholdDefaults(): void {
    this.thresholdForm.set({ ...this.thresholdDefaults });
    this.thresholdError.set(null);
  }

  thresholdFormValid(): boolean {
    const t = this.thresholdForm();
    return Number.isFinite(t.fastDailyDemandThreshold) && t.fastDailyDemandThreshold > t.mediumDailyDemandThreshold
      && t.mediumDailyDemandThreshold > 0
      && Number.isInteger(t.fastMinimumUnits) && t.fastMinimumUnits > t.mediumMinimumUnits
      && Number.isInteger(t.mediumMinimumUnits) && t.mediumMinimumUnits > 0
      && Number.isInteger(t.fastSellingDays) && t.fastSellingDays >= t.mediumSellingDays
      && Number.isInteger(t.mediumSellingDays) && t.mediumSellingDays > 0;
  }

  saveThresholdSettings(): void {
    if (!this.thresholdFormValid() || this.thresholdSaving()) return;
    const form = this.thresholdForm();
    const payload = {
      fastDailyDemandThreshold: form.fastDailyDemandThreshold,
      fastMinimumUnits: form.fastMinimumUnits,
      fastSellingDays: form.fastSellingDays,
      mediumDailyDemandThreshold: form.mediumDailyDemandThreshold,
      mediumMinimumUnits: form.mediumMinimumUnits,
      mediumSellingDays: form.mediumSellingDays
    };
    this.thresholdSaving.set(true);
    this.thresholdError.set(null);
    this.http.put<VelocityThresholdSettings>(`${this.base}/inventory/velocity/thresholds`, payload)
      .pipe(finalize(() => this.thresholdSaving.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: saved => {
        this.thresholdForm.set({ ...saved });
        this.thresholdModalOpen.set(false);
        this.toast.success('Movement thresholds saved successfully.');
        this.page.set(0);
        this.loadVelocity();
      }, error: err => this.thresholdError.set(err?.error?.message || 'Unable to save movement thresholds.') });
  }

  closeThresholdModal(): void {
    if (this.thresholdSaving()) return;
    this.thresholdModalOpen.set(false);
    this.thresholdError.set(null);
  }

  loadVelocity(): void {
    const requestSequence = ++this.velocityRequestSequence;
    this.velocityRequest?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.velocityRequest = this.http.get<StockVelocityResponse>(`${this.base}/inventory/velocity`, { params: this.buildQueryParams(true) })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          if (requestSequence === this.velocityRequestSequence) this.loading.set(false);
        })
      )
      .subscribe({
        next: res => {
          if (requestSequence === this.velocityRequestSequence) {
            this.data.set(res);
            if (typeof res.size === 'number' && res.size > 0) this.size.set(res.size);
            if (typeof res.page === 'number' && res.page >= 0) this.page.set(res.page);
          }
        },
        error: e => {
          if (requestSequence !== this.velocityRequestSequence) return;
          const msg = e?.error?.message || 'Unable to load Stock Velocity analysis.';
          this.error.set(msg);
          this.toast.error(msg);
        }
      });
  }

  openProductDetail(item: ProductVelocityItem): void {
    this.drawerOpen.set(true);
    this.detailLoading.set(true);
    this.selectedDetail.set({
      fromDate: this.fromDate(),
      toDate: this.toDate(),
      item,
      monthlyTrend: []
    });

    this.detailRequest?.unsubscribe();
    const params = new HttpParams().set('fromDate', this.fromDate()).set('toDate', this.toDate());
    this.detailRequest = this.http.get<ProductVelocityDetailResponse>(`${this.base}/inventory/velocity/${item.productUuid}`, { params })
      .pipe(finalize(() => this.detailLoading.set(false)))
      .subscribe({
        next: detail => this.selectedDetail.set(detail),
        error: () => this.toast.error('Unable to load detailed product movement history.')
      });
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
    this.detailRequest?.unsubscribe();
  }

  openPurchaseEntry(item: ProductVelocityItem): void {
    const queryParams: Record<string, string | number> = { productUuid: item.productUuid };
    if (item.suggestedPurchaseQuantity > 0) {
      queryParams['qty'] = item.suggestedPurchaseQuantity;
    }
    if (item.preferredSupplierUuid) {
      queryParams['supplierUuid'] = item.preferredSupplierUuid;
    }
    this.router.navigate(['/operations/purchases/new'], { queryParams });
  }

  openProductMaster(item: ProductVelocityItem): void {
    this.router.navigate(['/masters/products'], {
      queryParams: { search: item.productCode }
    });
  }

  openStockMovements(item: ProductVelocityItem): void {
    this.router.navigate(['/operations/inventory'], {
      queryParams: { search: item.productCode }
    });
  }

  exportExcel(): void {
    this.runExport('EXCEL');
  }

  exportCsv(): void {
    this.runExport('CSV');
  }

  private runExport(format: 'EXCEL' | 'CSV'): void {
    const current = this.data();
    if (this.exportScope() === 'CURRENT_PAGE' && current) {
      if (!current.items.length) {
        this.toast.warning('No matching products to export.');
        return;
      }
      if (format === 'EXCEL') this.buildExcelWorkbook(current);
      else this.buildCsvDownload(current);
      return;
    }

    this.exporting.set(true);
    this.http.get<StockVelocityResponse>(`${this.base}/inventory/velocity/export`, { params: this.buildQueryParams(false) })
      .pipe(finalize(() => this.exporting.set(false)))
      .subscribe({
        next: full => {
          if (!full.items?.length) {
            this.toast.warning('No matching products to export.');
            return;
          }
          if (format === 'EXCEL') this.buildExcelWorkbook(full);
          else this.buildCsvDownload(full);
        },
        error: () => this.toast.error('Export failed. Try again.')
      });
  }

  private appliedFiltersSummary(): string {
    const parts: string[] = [];
    if (this.search().trim()) parts.push(`Search="${this.search().trim()}"`);
    if (this.categoryUuid()) {
      const cat = this.categories().find(c => c.uuid === this.categoryUuid())?.name ?? this.categoryUuid();
      parts.push(`Category=${cat}`);
    }
    if (this.brandUuid()) {
      const br = this.brands().find(b => b.uuid === this.brandUuid())?.name ?? this.brandUuid();
      parts.push(`Brand=${br}`);
    }
    parts.push(`Status=${this.activeFilter()}`);
    if (this.movementType()) parts.push(`Movement=${this.movementLabel(this.movementType())}`);
    if (this.stockStatus()) parts.push(`Stock=${this.stockStatusLabel(this.stockStatus())}`);
    parts.push(`Sort=${this.sortOptions.find(s => s.value === this.sortBy())?.label ?? this.sortBy()}`);
    return parts.join(' | ');
  }

  private buildExcelWorkbook(res: StockVelocityResponse): void {
    const wb = XLSX.utils.book_new();
    const s = res.summary;
    const summaryRows = [
      { Metric: 'Report Title', Value: 'Autoparts ERP — Stock Velocity & Movement Analysis' },
      { Metric: 'Reporting Period', Value: `${res.fromDate} to ${res.toDate} (${res.periodDays} days)` },
      { Metric: 'Previous Comparison Period', Value: `${res.previousFromDate} to ${res.previousToDate}` },
      { Metric: 'Generated At', Value: new Date().toLocaleString('en-IN') },
      { Metric: 'Applied Filters', Value: this.appliedFiltersSummary() },
      { Metric: 'Exported Rows', Value: res.items.length },
      { Metric: 'Total Products Analysed', Value: s.totalProductsAnalysed },
      { Metric: 'Total Units Sold', Value: s.totalUnitsSold },
      { Metric: 'Total Sales Revenue (INR)', Value: s.totalSalesRevenue },
      { Metric: 'Fast-Moving Products', Value: s.fastMovingCount },
      { Metric: 'Medium-Moving Products', Value: s.mediumMovingCount },
      { Metric: 'Slow-Moving Products', Value: s.slowMovingCount },
      { Metric: 'Non-Moving Products', Value: s.nonMovingCount },
      { Metric: 'New Products (No Sales Yet)', Value: s.newProductCount },
      { Metric: 'Low / Critical Stock Products', Value: s.lowStockCount },
      { Metric: 'Out-of-Stock Products', Value: s.outOfStockCount }
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

    const velocityRows = res.items.map(i => ({
      'Product Code': i.productCode,
      'Part Number': i.partNo || '—',
      'Product Name': i.productName,
      'Category': i.categoryName || '—',
      'Brand': i.brandName || '—',
      'Unit': i.unit,
      'Units Sold': i.unitsSold,
      'Sales Revenue (INR)': i.salesRevenue,
      'Avg Daily Demand': i.averageDailyDemand,
      'Previous Period Sales': i.previousUnitsSold,
      'Demand Growth (%)': i.demandGrowthPercent !== null ? i.demandGrowthPercent : 'N/A',
      'Demand Direction': this.demandDirectionLabel(i.demandDirection),
      'Current Stock': i.availableStock,
      'Minimum Stock': i.minimumStock,
      'Days of Stock Cover': i.availableStock <= 0 ? 'Out of Stock' : (i.daysOfStockCover !== null ? i.daysOfStockCover : 'N/A'),
      'Movement Classification': this.movementLabel(i.movementType),
      'Stock Status': this.stockStatusLabel(i.stockStatus)
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(velocityRows), 'Product Velocity');

    const replenishmentRows = res.items.map(i => ({
      'Product Code': i.productCode,
      'Part Number': i.partNo,
      'Product Name': i.productName,
      'Unit': i.unit,
      'Available Stock': i.availableStock,
      'Avg Daily Demand': i.averageDailyDemand,
      'Supplier Lead Time (Days)': i.supplierLeadTimeDays !== null ? i.supplierLeadTimeDays : 'Not configured',
      'Safety Stock': i.safetyStock,
      'Reorder Point': i.reorderPoint,
      'Confirmed Incoming Stock': i.confirmedIncomingStock,
      'Suggested Purchase Qty': i.suggestedPurchaseQuantity,
      'Preferred Supplier': i.preferredSupplierName || 'Not available',
      'Reorder Required': i.reorderRequired ? 'Yes' : 'No'
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(replenishmentRows), 'Replenishment');

    const movementRows = res.items.map(i => ({
      'Product Code': i.productCode,
      'Part Number': i.partNo,
      'Product Name': i.productName,
      'Unit': i.unit,
      'Purchase Receipts': i.purchaseReceipts,
      'Sales Deductions': i.salesDeductions,
      'Sales Returns': i.salesReturns,
      'Purchase Returns': i.purchaseReturns,
      'Positive Adjustments': i.positiveAdjustments,
      'Negative Adjustments': i.negativeAdjustments
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(movementRows), 'Product Movement');

    XLSX.writeFile(wb, `stock-velocity-${res.fromDate}-to-${res.toDate}.xlsx`, { compression: true });
    this.toast.success('Stock Velocity Excel workbook downloaded.');
  }

  private buildCsvDownload(res: StockVelocityResponse): void {
    const esc = (v: unknown): string => {
      const str = String(v ?? '');
      return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const meta = [
      ['Report', 'Stock Velocity & Product Movement Analysis'],
      ['Reporting Period', `${res.fromDate} to ${res.toDate} (${res.periodDays} days)`],
      ['Generated At', new Date().toISOString()],
      ['Applied Filters', this.appliedFiltersSummary()],
      []
    ];
    const headers = [
      'Product Code', 'Part Number', 'Product Name', 'Category', 'Brand', 'Unit',
      'Units Sold', 'Avg Daily Demand', 'Sales Revenue (INR)', 'Previous Period Sales',
      'Demand Growth (%)', 'Demand Direction', 'Available Stock', 'Minimum Stock',
      'Days of Stock Cover', 'Movement Type', 'Stock Status', 'Reorder Point',
      'Suggested Purchase Qty', 'Preferred Supplier'
    ];
    const rows = res.items.map(i => [
      i.productCode, i.partNo || '—', i.productName, i.categoryName || '—', i.brandName || '—', i.unit,
      i.unitsSold, i.averageDailyDemand, i.salesRevenue.toFixed(2), i.previousUnitsSold,
      i.demandGrowthPercent !== null ? `${i.demandGrowthPercent}%` : 'N/A',
      this.demandDirectionLabel(i.demandDirection), i.availableStock, i.minimumStock,
      i.availableStock <= 0 ? 'Out of Stock' : (i.daysOfStockCover !== null ? i.daysOfStockCover : 'N/A'),
      this.movementLabel(i.movementType), this.stockStatusLabel(i.stockStatus),
      i.reorderPoint, i.suggestedPurchaseQuantity, i.preferredSupplierName || 'Not available'
    ]);

    const csv = '\uFEFF' + [...meta, headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-velocity-${res.fromDate}-to-${res.toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.toast.success('Stock Velocity CSV downloaded.');
  }

  movementLabel(type: string): string {
    switch (type) {
      case 'FAST_MOVING': return 'Fast Moving';
      case 'MEDIUM_MOVING': return 'Medium Moving';
      case 'SLOW_MOVING': return 'Slow Moving';
      case 'NON_MOVING': return 'Non Moving';
      case 'NEW_PRODUCT': return 'New Product';
      default: return type;
    }
  }

  stockStatusLabel(status: string): string {
    switch (status) {
      case 'OUT_OF_STOCK': return 'Out of Stock';
      case 'CRITICAL': return 'Critical';
      case 'LOW': return 'Low';
      case 'HEALTHY': return 'Healthy';
      case 'EXCESS': return 'Excess';
      case 'LOW_AND_OUT': return 'Low & Out of Stock';
      case 'REORDER_REQUIRED': return 'Reorder Required';
      default: return status;
    }
  }

  demandDirectionLabel(dir: string): string {
    switch (dir) {
      case 'INCREASING': return 'Increasing';
      case 'STABLE': return 'Stable';
      case 'DECLINING': return 'Declining';
      case 'NEW_DEMAND': return 'New demand';
      case 'NO_DEMAND': return 'No demand';
      default: return dir;
    }
  }

  stockCoverDisplay(item: ProductVelocityItem): string {
    if (item.availableStock <= 0) return 'Out of Stock';
    if (item.daysOfStockCover === null || item.daysOfStockCover === undefined) return 'N/A';
    return `${Math.round(item.daysOfStockCover)} days`;
  }

  private todayDate(): string {
    return this.formatIsoDate(new Date());
  }

  private offsetDate(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return this.formatIsoDate(d);
  }

  private offsetMonths(months: number): string {
    const d = new Date();
    d.setMonth(d.getMonth() + months);
    return this.formatIsoDate(d);
  }

  private formatIsoDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  switchMainTab(tab: 'velocity' | 'product-suppliers'): void {
    if (tab === this.activeTab()) return;
    this.activeTab.set(tab);
    this.clearProductWiseSupplierState();
    if (tab === 'product-suppliers') {
      this.productSearchOpened.set(false);
    }
  }

  clearProductWiseSupplierState(): void {
    this.pwsRequestSequence++;
    this.pwsDetailRequestSequence++;
    this.pwsRequest?.unsubscribe();
    this.pwsDetailRequest?.unsubscribe();
    this.pwsRequest = null;
    this.pwsDetailRequest = null;

    this.productSearchSubject.next('');
    this.productSearchQuery.set('');
    this.productSearchOpened.set(false);
    this.productCatalog.set([]);
    this.productCatalogLoading.set(false);
    this.productSearchError.set(null);

    this.selectedProductUuid.set('');
    this.selectedProductInfoCache.set(null);
    this.pwsLoading.set(false);
    this.pwsError.set(null);
    this.pwsData.set(null);
    this.pwsVelocityDetail.set(null);
    this.pwsSupplierUuid.set('');
    this.pwsStatusFilter.set('ALL');
    this.pwsSearch.set('');
    this.pwsSortBy.set('purchaseDateDesc');
    this.pwsPage.set(0);
    this.pwsSize.set(10);
    this.pwsCompSortBy.set('latestDateDesc');
    this.pwsCompPage.set(0);
    this.pwsCompSize.set(10);
    this.pwsDetailSupplier.set(null);
    this.pwsDetailHistory.set(null);
    this.pwsDetailContext.set(null);
  }

  changeSelectedProduct(): void {
    this.clearProductWiseSupplierState();
  }

  clearPwsProductSearch(): void {
    this.productSearchQuery.set('');
    this.productSearchOpened.set(false);
    this.productCatalog.set([]);
    this.productSearchError.set(null);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.pws-search-field')) {
      this.productSearchOpened.set(false);
    }
  }

  loadProductCatalog(): void {
    const query = this.productSearchQuery().trim();
    if (query) this.productSearchSubject.next(query);
  }

  onProductSearchChange(value: string): void {
    this.productSearchQuery.set(value);
    this.productSearchOpened.set(true);
    this.pwsDetailContext.set(null);
    this.pwsDetailSupplier.set(null);
    this.pwsDetailHistory.set(null);
    this.productSearchSubject.next(value);
  }

  onSelectPwsProduct(productUuid: string): void {
    this.pwsDetailSupplier.set(null);
    this.pwsDetailHistory.set(null);
    this.pwsDetailContext.set(null);
    const selected = this.productCatalog().find(product => product.uuid === productUuid);
    if (selected) this.selectedProductInfoCache.set(selected);
    this.selectedProductUuid.set(productUuid);
    this.pwsSupplierUuid.set('');
    this.pwsStatusFilter.set('ALL');
    this.pwsSearch.set('');
    this.pwsPage.set(0);
    this.pwsCompPage.set(0);
    if (!productUuid) {
      this.pwsData.set(null);
      this.pwsVelocityDetail.set(null);
      return;
    }
    this.loadPwsData();
    this.loadPwsVelocityDetail(productUuid);
  }

  onPwsPeriodChange(preset: '3M' | '6M' | '12M' | 'CUSTOM'): void {
    this.pwsPeriodPreset.set(preset);
    if (preset === 'CUSTOM') return;
    this.pwsToDate.set(this.todayDate());
    if (preset === '3M') this.pwsFromDate.set(this.offsetMonths(-3));
    else if (preset === '6M') this.pwsFromDate.set(this.offsetMonths(-6));
    else this.pwsFromDate.set(this.offsetMonths(-12));
    this.pwsPage.set(0);
    this.pwsCompPage.set(0);
    if (this.selectedProductUuid()) this.loadPwsData();
  }

  selectPwsSupplierFromTable(supplierUuid: string): void {
    this.filterPwsHistoryBySupplier(supplierUuid);
  }

  filterPwsHistoryBySupplier(supplierUuid: string): void {
    const supplier = this.pwsSortedComparisons().find(item => item.supplierUuid === supplierUuid) ?? null;
    this.pwsDetailSupplier.set(null);
    this.pwsSupplierUuid.set(this.pwsSupplierUuid() === supplierUuid ? '' : supplierUuid);
    this.pwsPage.set(0);
    this.loadPwsData();
  }

  openPwsSupplierDetails(supplierUuid: string): void {
    const supplier = this.pwsSortedComparisons().find(item => item.supplierUuid === supplierUuid) ?? null;
    if (!supplier) return;
    this.pwsDetailHistory.set(null);
    this.pwsDetailSupplier.set(supplier);
    this.pwsDetailContext.set({ type: 'supplier', supplier });
  }

  openPwsPurchaseDetails(history: SupplierPurchaseHistoryItem): void {
    this.pwsDetailSupplier.set(null);
    this.pwsDetailHistory.set(history);
    this.pwsDetailContext.set({ type: 'purchase', purchase: history });
  }

  closePwsDetailDrawer(): void {
    this.pwsDetailContext.set(null);
    this.pwsDetailSupplier.set(null);
    this.pwsDetailHistory.set(null);
  }

  resetPwsFilters(): void {
    this.pwsPeriodPreset.set('12M');
    this.pwsFromDate.set(this.offsetMonths(-12));
    this.pwsToDate.set(this.todayDate());
    this.pwsSupplierUuid.set('');
    this.pwsStatusFilter.set('ALL');
    this.pwsSearch.set('');
    this.pwsSortBy.set('purchaseDateDesc');
    this.pwsCompSortBy.set('latestDateDesc');
    this.pwsPage.set(0);
    this.pwsCompPage.set(0);
    if (this.selectedProductUuid()) this.loadPwsData();
  }

  loadPwsData(): void {
    const uuid = this.selectedProductUuid();
    if (!uuid) return;
    const requestSequence = ++this.pwsRequestSequence;
    this.pwsRequest?.unsubscribe();
    this.pwsLoading.set(true);
    this.pwsError.set(null);

    let params = new HttpParams()
      .set('fromDate', this.pwsFromDate())
      .set('toDate', this.pwsToDate())
      .set('sortBy', this.pwsSortBy())
      .set('page', String(this.pwsPage()))
      .set('size', String(this.pwsSize()));
    if (this.pwsSupplierUuid()) params = params.set('supplierUuid', this.pwsSupplierUuid());
    if (this.pwsSearch().trim()) params = params.set('search', this.pwsSearch().trim());

    this.pwsRequest = this.http.get<ProductProcurementResponse>(`${this.base}/inventory/velocity/${uuid}/procurement`, { params })
      .pipe(finalize(() => this.pwsLoading.set(false)))
      .subscribe({
        next: res => {
          if (requestSequence === this.pwsRequestSequence
            && this.selectedProductUuid() === uuid
            && this.activeTab() === 'product-suppliers') {
            this.pwsData.set(res);
          }
        },
        error: e => {
          const msg = e?.error?.message || 'Unable to load product-wise supplier intelligence.';
          this.pwsError.set(msg);
          this.toast.error(msg);
        }
      });
  }

  private loadPwsVelocityDetail(productUuid: string): void {
    const requestSequence = ++this.pwsDetailRequestSequence;
    this.pwsDetailRequest?.unsubscribe();
    const params = new HttpParams().set('fromDate', this.fromDate()).set('toDate', this.toDate());
    this.pwsDetailRequest = this.http.get<ProductVelocityDetailResponse>(`${this.base}/inventory/velocity/${productUuid}`, { params })
      .pipe(catchError(() => of(null)))
      .subscribe(detail => {
        if (requestSequence === this.pwsDetailRequestSequence
          && this.selectedProductUuid() === productUuid
          && this.activeTab() === 'product-suppliers') {
          this.pwsVelocityDetail.set(detail);
        }
      });
  }

  openPwsPurchaseEntry(): void {
    const uuid = this.selectedProductUuid();
    if (!uuid) return;
    const queryParams: Record<string, string | number> = { productUuid: uuid };
    const suggested = this.pwsVelocityDetail()?.item?.suggestedPurchaseQuantity ?? 0;
    if (suggested > 0) queryParams['qty'] = suggested;
    this.router.navigate(['/operations/purchases/new'], { queryParams });
  }

  exportPwsExcel(): void {
    this.runPwsExport('EXCEL');
  }

  exportPwsCsv(): void {
    this.runPwsExport('CSV');
  }

  private runPwsExport(format: 'EXCEL' | 'CSV'): void {
    const uuid = this.selectedProductUuid();
    const prod = this.selectedProductInfo();
    if (!uuid || !prod) {
      this.toast.warning('Select a product first to export.');
      return;
    }
    let params = new HttpParams()
      .set('fromDate', this.pwsFromDate())
      .set('toDate', this.pwsToDate())
      .set('sortBy', this.pwsSortBy());
    if (this.pwsSupplierUuid()) params = params.set('supplierUuid', this.pwsSupplierUuid());
    if (this.pwsSearch().trim()) params = params.set('search', this.pwsSearch().trim());

    this.exporting.set(true);
    this.http.get<ProductProcurementResponse>(`${this.base}/inventory/velocity/${uuid}/procurement/export`, { params })
      .pipe(finalize(() => this.exporting.set(false)))
      .subscribe({
        next: proc => {
          if (format === 'EXCEL') this.buildPwsExcelWorkbook(prod, proc);
          else this.buildPwsCsvDownload(prod, proc);
        },
        error: () => this.toast.error('Product-wise supplier export failed.')
      });
  }

  private buildPwsExcelWorkbook(prod: ProductSelectorOption, proc: ProductProcurementResponse): void {
    const wb = XLSX.utils.book_new();
    const ins = proc.insights;

    const summaryRows = [
      { Metric: 'Product Name', Value: prod.name },
      { Metric: 'Product Code', Value: prod.productCode },
      { Metric: 'Part Number', Value: prod.partNo || '—' },
      { Metric: 'Brand', Value: prod.brandName || '—' },
      { Metric: 'Category', Value: prod.categoryName || '—' },
      { Metric: 'History Window', Value: `${proc.fromDate} to ${proc.toDate}` },
      { Metric: 'Lifetime Distinct Suppliers', Value: ins.lifetimeSupplierCount ?? proc.supplierComparisons.length },
      { Metric: 'Suppliers in Date Range', Value: proc.supplierComparisons.length },
      { Metric: 'Last Purchased Supplier', Value: ins.lastPurchaseSupplier ?? 'N/A' },
      { Metric: 'Last Purchase Rate (Excl Tax)', Value: ins.lastPurchaseRateExclTax ?? 'N/A' },
      { Metric: 'Lowest Historical Rate (Excl Tax)', Value: ins.lowestHistoricalRateExclTax ?? 'N/A' },
      { Metric: 'Highest Historical Rate (Excl Tax)', Value: ins.highestHistoricalRateExclTax ?? 'N/A' },
      { Metric: 'Historical Weighted Avg (Excl Tax)', Value: ins.historicalWeightedAvgExclTax ?? 'N/A' },
      { Metric: 'Note', Value: ins.dataLimitationNote }
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Product Summary');

    const compRows = proc.supplierComparisons.map(c => ({
      'Supplier': c.supplierName,
      'Supplier Code': c.supplierCode || '—',
      'Latest Purchase Date': c.latestPurchaseDate,
      'Latest Received Date': c.latestReceivedDate || '—',
      'Latest Rate (Excl Tax)': c.latestUnitRateExclTax,
      'Previous Rate (Excl Tax)': c.previousUnitRateExclTax ?? 'N/A',
      'Lowest Historical Rate (Excl Tax)': c.lowestHistoricalRateExclTax,
      'Highest Historical Rate (Excl Tax)': c.highestHistoricalRateExclTax,
      'Weighted Avg Rate (Excl Tax)': c.weightedAverageRateExclTax,
      'Total Purchased Qty': c.totalPurchasedQuantity,
      'Total Received Qty': c.totalReceivedQuantity ?? c.totalPurchasedQuantity,
      'Total Returned Qty': c.totalReturnedQuantity,
      'Net Received Qty': c.totalNetQuantity,
      'Total Purchase Value (Excl Tax)': c.totalPurchaseValueExclTax,
      'Transactions': c.transactionCount,
      'Last Purchase Ref': c.lastPurchaseReference,
      'Last Supplier Invoice': c.lastSupplierInvoiceNo || '—'
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(compRows.length ? compRows : [{ Info: 'No received supplier purchases' }]), 'Supplier Comparison');

    const histRows = proc.history.map(h => ({
      'Product Name': prod.name,
      'Part Number': prod.partNo || '—',
      'Brand': prod.brandName || '—',
      'Category': prod.categoryName || '—',
      'Supplier': h.supplierName,
      'Purchase Ref': h.purchaseNumber,
      'Supplier Invoice': h.supplierInvoiceNo || '—',
      'Purchase Date': h.purchaseDate,
      'Received Date': h.receivedAt ? h.receivedAt.slice(0, 10) : '—',
      'Ordered Qty': h.quantityOrdered,
      'Received Qty': h.quantityReceived,
      'Returned Qty': h.returnedQuantity,
      'Net Received Qty': h.netReceivedQuantity,
      'Base Unit Rate': h.baseUnitRate,
      'Discount': h.discountAmount,
      'Tax %': h.taxPercent,
      'Tax Amount': h.taxAmount,
      'Comparable Unit Rate (Excl Tax)': h.discountAdjustedUnitRate,
      'Unit Rate (Incl Tax)': h.taxInclusiveUnitRate,
      'Status': h.purchaseStatus
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(histRows.length ? histRows : [{ Info: 'No purchase history rows' }]), 'Purchase History');

    const trendRows = proc.priceTrend.map(t => ({
      'Purchase Date': t.purchaseDate,
      'Purchase Ref': t.purchaseNumber,
      'Supplier': t.supplierName,
      'Net Qty': t.netQuantity,
      'Unit Rate (Excl Tax)': t.unitRateExclTax,
      'Unit Rate (Incl Tax)': t.unitRateInclTax,
      'Overall Weighted Avg (Excl Tax)': t.overallWeightedAvgExclTax
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trendRows.length ? trendRows : [{ Info: 'No price trend points' }]), 'Purchase Price Trend');

    XLSX.writeFile(wb, `product-suppliers-${prod.productCode}-${proc.fromDate}-to-${proc.toDate}.xlsx`);
    this.toast.success('Product-wise suppliers Excel downloaded.');
  }

  private buildPwsCsvDownload(prod: ProductSelectorOption, proc: ProductProcurementResponse): void {
    const esc = (v: unknown): string => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Product Name', 'Part Number', 'Brand', 'Category', 'Supplier Name',
      'Purchase Reference', 'Supplier Invoice Number', 'Purchase Date', 'Received Date',
      'Ordered Qty', 'Received Qty', 'Returned Qty', 'Purchase Rate', 'Discount',
      'Tax %', 'Tax Amount', 'Comparable Unit Rate (Excl Tax)', 'Unit Rate (Incl Tax)', 'Purchase Status'
    ];
    const rows = proc.history.map(h => [
      prod.name, prod.partNo || '—', prod.brandName || '—', prod.categoryName || '—', h.supplierName,
      h.purchaseNumber, h.supplierInvoiceNo || '—', h.purchaseDate, h.receivedAt ? h.receivedAt.slice(0, 10) : '—',
      h.quantityOrdered, h.quantityReceived, h.returnedQuantity, h.baseUnitRate, h.discountAmount,
      h.taxPercent, h.taxAmount, h.discountAdjustedUnitRate, h.taxInclusiveUnitRate, h.purchaseStatus
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `product-suppliers-${prod.productCode}-${proc.fromDate}-to-${proc.toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.toast.success('Product-wise suppliers CSV downloaded.');
  }
}
