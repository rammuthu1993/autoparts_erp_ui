import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, distinctUntilChanged, finalize, of, Subject, Subscription } from 'rxjs';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { RemoteSearchService } from '../../../../core/services/remote-search.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

export type PurchaseIntelView = 'product-wise' | 'supplier-wise';

export interface SupplierProductMatrixItem {
  productUuid: string;
  productCode: string;
  partNo: string;
  productName: string;
  brandName: string | null;
  categoryName: string | null;
  unit: string;
  availableStock: number;
  supplierUuid: string;
  supplierName: string;
  supplierCode: string;
  supplierPhone: string;
  transactionCount: number;
  totalPurchasedQuantity: number;
  totalReturnedQuantity: number;
  totalNetQuantity: number;
  totalPurchaseValueExclTax: number;
  lastPurchaseDate: string;
  lastPurchaseReference: string;
  lastUnitRateExclTax: number;
  lastUnitRateInclTax: number;
  previousUnitRateExclTax: number | null;
  previousUnitRateInclTax: number | null;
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

export interface HistoryLineItem {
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
  taxInclusiveUnitRate: number;
  lineTotal: number;
}

export interface ProductOption {
  uuid: string;
  name: string;
  productCode: string;
  partNo: string;
  brandName?: string;
  categoryName?: string;
}

export interface SupplierOption {
  uuid: string;
  supplierName: string;
  supplierCode?: string;
  phone?: string;
  email?: string;
  city?: string;
}

@Component({
  selector: 'app-purchase-intelligence',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    CurrencyPipe,
    DatePipe,
    DecimalPipe,
    AppIconComponent,
    AppSearchableSelectComponent,
    SkeletonComponent,
    AppTooltipDirective
  ],
  templateUrl: './purchase-intelligence.component.html',
  styleUrl: './purchase-intelligence.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PurchaseIntelligenceComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly remoteSearch = inject(RemoteSearchService);
  private readonly base = `${API_BASE_URL}/api/v1`;

  private matrixRequest: Subscription | null = null;
  private historyRequest: Subscription | null = null;
  private readonly searchInput$ = new Subject<string>();

  readonly activeView = signal<PurchaseIntelView>('product-wise');
  readonly periodPreset = signal<'3M' | '6M' | '12M' | 'CUSTOM'>('12M');
  readonly fromDate = signal(this.offsetMonths(-12));
  readonly toDate = signal(this.todayDate());
  readonly productUuid = signal('');
  readonly supplierUuid = signal('');
  readonly brandUuid = signal('');
  readonly categoryUuid = signal('');
  readonly search = signal('');
  readonly sortBy = signal('productAsc');
  readonly page = signal(0);
  readonly size = signal(20);
  readonly pageSizeOptions = [10, 20, 50, 100];
  readonly priceBasis = signal<'EXCL_TAX' | 'INCL_TAX'>('EXCL_TAX');

  readonly loading = signal(false);
  readonly exporting = signal(false);
  readonly error = signal<string | null>(null);
  readonly data = signal<SupplierProductMatrixResponse | null>(null);

  readonly products = signal<ProductOption[]>([]);
  readonly suppliers = signal<SupplierOption[]>([]);
  readonly brands = signal<{ uuid: string; name: string }[]>([]);
  readonly categories = signal<{ uuid: string; name: string }[]>([]);

  // Lazy purchase history drill-down drawer
  readonly drawerOpen = signal(false);
  readonly drawerRow = signal<SupplierProductMatrixItem | null>(null);
  readonly historyLoading = signal(false);
  readonly historyError = signal<string | null>(null);
  readonly historyItems = signal<HistoryLineItem[]>([]);
  readonly historyAllSuppliers = signal<any[]>([]);
  readonly historyPage = signal(0);
  readonly historyTotalPages = signal(0);
  readonly historyTotalElements = signal(0);
  readonly historyStatusFilter = signal<'ALL' | 'RECEIVED' | 'DRAFT' | 'CANCELLED'>('ALL');
  readonly historyFilterSupplierUuid = signal('');

  readonly canCreatePurchase = computed(() => this.auth.hasPermission('PURCHASES.CREATE'));

  readonly selectedProduct = computed(() =>
    this.productUuid() ? this.products().find(p => p.uuid === this.productUuid()) ?? null : null
  );
  readonly selectedSupplier = computed(() =>
    this.supplierUuid() ? this.suppliers().find(s => s.uuid === this.supplierUuid()) ?? null : null
  );

  readonly summaryStats = computed(() => {
    const items = this.data()?.items ?? [];
    const distinctProducts = new Set(items.map(i => i.productUuid)).size;
    const distinctSuppliers = new Set(items.map(i => i.supplierUuid)).size;
    const totalTxns = items.reduce((s, i) => s + Number(i.transactionCount || 0), 0);
    const totalPurchasedQty = items.reduce((s, i) => s + Number(i.totalPurchasedQuantity || 0), 0);
    const totalReturnedQty = items.reduce((s, i) => s + Number(i.totalReturnedQuantity || 0), 0);
    const totalNetQty = items.reduce((s, i) => s + Number(i.totalNetQuantity || 0), 0);
    const totalValue = items.reduce((s, i) => s + Number(i.totalPurchaseValueExclTax || 0), 0);
    const rates = items.map(i => Number(i.lastUnitRateExclTax || 0)).filter(v => v > 0);
    const minRates = items.map(i => Number(i.minRateExclTax || 0)).filter(v => v > 0);
    const maxRates = items.map(i => Number(i.maxRateExclTax || 0)).filter(v => v > 0);
    const latestRow = [...items].sort((a, b) => (b.lastPurchaseDate || '').localeCompare(a.lastPurchaseDate || ''))[0] ?? null;
    const weightedAvg = totalNetQty > 0 ? totalValue / totalNetQty : null;

    return {
      distinctProducts,
      distinctSuppliers,
      totalTxns,
      totalPurchasedQty,
      totalReturnedQty,
      totalNetQty,
      totalValue,
      latestDate: latestRow?.lastPurchaseDate ?? null,
      latestRate: latestRow?.lastUnitRateExclTax ?? (rates[0] ?? null),
      lowestRate: minRates.length ? Math.min(...minRates) : null,
      highestRate: maxRates.length ? Math.max(...maxRates) : null,
      weightedAvg
    };
  });

  readonly filteredDrawerHistory = computed(() => {
    const status = this.historyStatusFilter();
    const list = this.historyItems();
    if (status === 'ALL') return list;
    return list.filter(h => h.purchaseStatus === status);
  });

  readonly searchProducts = (query: string) => this.remoteSearch.searchProducts<ProductOption & { active?: boolean }>(query);
  readonly searchSuppliers = (query: string) => this.remoteSearch.searchSuppliers<SupplierOption & { active?: boolean }>(query);
  readonly productValue = (p: ProductOption) => p?.uuid ?? '';
  readonly productDisplay = (p: ProductOption) => p ? `${p.name} (${p.partNo || p.productCode})` : '';
  readonly productDetail = (p: ProductOption) => [p?.productCode, p?.partNo ? `Part: ${p.partNo}` : null].filter(Boolean).join(' · ');
  readonly supplierValue = (s: SupplierOption) => s?.uuid ?? '';
  readonly supplierDisplay = (s: SupplierOption) => s?.supplierName ?? '';
  readonly supplierDetail = (s: SupplierOption) => s?.supplierCode ?? '';

  ngOnInit(): void {
    this.searchInput$
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        this.loadMatrix();
      });
    this.loadLookups();
    this.loadMatrix();
  }

  private loadLookups(): void {
    this.http.get<any>(`${this.base}/product-brands/paged`, { params: { page: 0, size: 200, sortBy: 'name', sortDir: 'asc' } })
      .pipe(catchError(() => of({ content: [] })))
      .subscribe(r => this.brands.set(r.content ?? []));
    this.http.get<any>(`${this.base}/product-categories/paged`, { params: { page: 0, size: 200, sortBy: 'name', sortDir: 'asc' } })
      .pipe(catchError(() => of({ content: [] })))
      .subscribe(r => this.categories.set(r.content ?? []));
  }

  onProductFilterChange(uuid: string | null): void {
    this.productUuid.set(uuid || '');
    this.page.set(0);
    this.loadMatrix();
  }

  onSupplierFilterChange(uuid: string | null): void {
    this.supplierUuid.set(uuid || '');
    this.page.set(0);
    this.loadMatrix();
  }

  switchView(view: PurchaseIntelView): void {
    this.activeView.set(view);
    this.sortBy.set(view === 'product-wise' ? 'productAsc' : 'supplierAsc');
    this.page.set(0);
    this.loadMatrix();
  }

  onPeriodPresetChange(preset: '3M' | '6M' | '12M' | 'CUSTOM'): void {
    this.periodPreset.set(preset);
    if (preset === 'CUSTOM') return;
    this.toDate.set(this.todayDate());
    if (preset === '3M') this.fromDate.set(this.offsetMonths(-3));
    else if (preset === '6M') this.fromDate.set(this.offsetMonths(-6));
    else this.fromDate.set(this.offsetMonths(-12));
    this.page.set(0);
    this.loadMatrix();
  }

  onSearchChange(value: string): void {
    this.search.set(value);
    this.searchInput$.next(value.trim());
  }

  resetFilters(): void {
    this.periodPreset.set('12M');
    this.fromDate.set(this.offsetMonths(-12));
    this.toDate.set(this.todayDate());
    this.productUuid.set('');
    this.supplierUuid.set('');
    this.brandUuid.set('');
    this.categoryUuid.set('');
    this.search.set('');
    this.sortBy.set(this.activeView() === 'product-wise' ? 'productAsc' : 'supplierAsc');
    this.page.set(0);
    this.loadMatrix();
  }

  loadMatrix(): void {
    this.matrixRequest?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);

    const params = this.buildMatrixParams(this.page(), this.size());
    this.matrixRequest = this.http.get<SupplierProductMatrixResponse>(`${this.base}/inventory/velocity/supplier-matrix`, { params })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => this.data.set(res),
        error: e => {
          const msg = e?.error?.message || 'Unable to load Purchase Intelligence data.';
          this.error.set(msg);
          this.toast.error(msg);
        }
      });
  }

  private buildMatrixParams(page: number, size: number): HttpParams {
    let params = new HttpParams()
      .set('fromDate', this.fromDate())
      .set('toDate', this.toDate())
      .set('sortBy', this.sortBy())
      .set('page', String(page))
      .set('size', String(size));
    if (this.productUuid()) params = params.set('productUuid', this.productUuid());
    if (this.supplierUuid()) params = params.set('supplierUuid', this.supplierUuid());
    if (this.brandUuid()) params = params.set('brandUuid', this.brandUuid());
    if (this.categoryUuid()) params = params.set('categoryUuid', this.categoryUuid());
    if (this.search().trim()) params = params.set('search', this.search().trim());
    return params;
  }

  openSupplierProducts(supplierUuid: string): void {
    this.activeView.set('supplier-wise');
    this.supplierUuid.set(supplierUuid);
    this.productUuid.set('');
    this.sortBy.set('supplierAsc');
    this.page.set(0);
    this.loadMatrix();
  }

  openProductSuppliers(productUuid: string): void {
    this.activeView.set('product-wise');
    this.productUuid.set(productUuid);
    this.supplierUuid.set('');
    this.sortBy.set('productAsc');
    this.page.set(0);
    this.loadMatrix();
  }

  openHistoryDrawer(row: SupplierProductMatrixItem, filterToSupplier = true): void {
    this.drawerRow.set(row);
    this.drawerOpen.set(true);
    this.historyPage.set(0);
    this.historyStatusFilter.set('ALL');
    this.historyFilterSupplierUuid.set(filterToSupplier ? row.supplierUuid : '');
    this.loadDrawerHistory();
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
    this.historyRequest?.unsubscribe();
  }

  loadDrawerHistory(): void {
    const row = this.drawerRow();
    if (!row) return;
    this.historyRequest?.unsubscribe();
    this.historyLoading.set(true);
    this.historyError.set(null);

    let params = new HttpParams()
      .set('fromDate', this.fromDate())
      .set('toDate', this.toDate())
      .set('sortBy', 'purchaseDateDesc')
      .set('page', String(this.historyPage()))
      .set('size', '15');
    if (this.historyFilterSupplierUuid()) {
      params = params.set('supplierUuid', this.historyFilterSupplierUuid());
    }

    this.historyRequest = this.http.get<any>(`${this.base}/inventory/velocity/${row.productUuid}/procurement`, { params })
      .pipe(finalize(() => this.historyLoading.set(false)))
      .subscribe({
        next: res => {
          this.historyItems.set(res.history ?? []);
          this.historyAllSuppliers.set(res.supplierComparisons ?? []);
          this.historyTotalPages.set(res.totalPages ?? 0);
          this.historyTotalElements.set(res.totalElements ?? 0);
        },
        error: e => {
          const msg = e?.error?.message || 'Unable to load purchase history.';
          this.historyError.set(msg);
          this.toast.error(msg);
        }
      });
  }

  openPurchaseEntry(row: SupplierProductMatrixItem): void {
    this.router.navigate(['/operations/purchases/new'], {
      queryParams: { productUuid: row.productUuid, supplierUuid: row.supplierUuid }
    });
  }

  exportExcel(): void {
    this.runExport('EXCEL');
  }

  exportCsv(): void {
    this.runExport('CSV');
  }

  private runExport(format: 'EXCEL' | 'CSV'): void {
    this.exporting.set(true);
    this.http.get<SupplierProductMatrixResponse>(`${this.base}/inventory/velocity/supplier-matrix`, {
      params: this.buildMatrixParams(0, 100)
    })
      .pipe(finalize(() => this.exporting.set(false)))
      .subscribe({
        next: res => {
          const items = res.items ?? [];
          if (!items.length) {
            this.toast.warning('No matching purchase intelligence records to export.');
            return;
          }
          if (format === 'EXCEL') this.buildExcel(items);
          else this.buildCsv(items);
        },
        error: () => this.toast.error('Export failed. Try again.')
      });
  }

  private buildExcel(items: SupplierProductMatrixItem[]): void {
    const wb = XLSX.utils.book_new();
    const rows = items.map(i => ({
      'Product Code': i.productCode,
      'Part Number': i.partNo || '—',
      'Product Name': i.productName,
      'Brand': i.brandName || '—',
      'Category': i.categoryName || '—',
      'Supplier': i.supplierName,
      'Supplier Code': i.supplierCode || '—',
      'Latest Purchase Date': i.lastPurchaseDate,
      'Last Reference': i.lastPurchaseReference,
      'Latest Rate (Excl Tax)': i.lastUnitRateExclTax,
      'Latest Rate (Incl Tax)': i.lastUnitRateInclTax,
      'Previous Rate (Excl Tax)': i.previousUnitRateExclTax ?? 'N/A',
      'Lowest Rate (Excl Tax)': i.minRateExclTax,
      'Highest Rate (Excl Tax)': i.maxRateExclTax,
      'Weighted Avg (Excl Tax)': i.weightedAvgRateExclTax,
      'Weighted Avg (Incl Tax)': i.weightedAvgRateInclTax,
      'Purchased Qty': i.totalPurchasedQuantity,
      'Returned Qty': i.totalReturnedQuantity,
      'Net Received Qty': i.totalNetQuantity,
      'Transactions': i.transactionCount
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Purchase Intelligence');
    XLSX.writeFile(wb, `purchase-intelligence-${this.activeView()}-${this.fromDate()}-to-${this.toDate()}.xlsx`);
    this.toast.success('Purchase Intelligence Excel downloaded.');
  }

  private buildCsv(items: SupplierProductMatrixItem[]): void {
    const esc = (v: unknown): string => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Product Code', 'Part Number', 'Product Name', 'Brand', 'Category',
      'Supplier', 'Supplier Code', 'Latest Purchase Date', 'Last Reference',
      'Latest Rate (Excl)', 'Latest Rate (Incl)', 'Previous Rate (Excl)',
      'Lowest Rate (Excl)', 'Highest Rate (Excl)', 'Weighted Avg (Excl)',
      'Purchased Qty', 'Returned Qty', 'Net Received Qty', 'Transactions'
    ];
    const rows = items.map(i => [
      i.productCode, i.partNo || '—', i.productName, i.brandName || '—', i.categoryName || '—',
      i.supplierName, i.supplierCode || '—', i.lastPurchaseDate, i.lastPurchaseReference,
      i.lastUnitRateExclTax, i.lastUnitRateInclTax, i.previousUnitRateExclTax ?? 'N/A',
      i.minRateExclTax, i.maxRateExclTax, i.weightedAvgRateExclTax,
      i.totalPurchasedQuantity, i.totalReturnedQuantity, i.totalNetQuantity, i.transactionCount
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `purchase-intelligence-${this.activeView()}-${this.fromDate()}-to-${this.toDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.toast.success('Purchase Intelligence CSV downloaded.');
  }

  private todayDate(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private offsetMonths(months: number): string {
    const d = new Date();
    d.setMonth(d.getMonth() + months);
    return d.toISOString().slice(0, 10);
  }
}
