import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule, DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import * as XLSX from 'xlsx';
import { catchError, debounceTime, distinctUntilChanged, finalize, forkJoin, map, Observable, of, Subject, Subscription, switchMap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { NeededProductsTabComponent, RequirementItemDraft } from '../../components/needed-products-tab/needed-products-tab.component';
import { MrpBatchesTabComponent, MrpBatchRow } from '../../components/mrp-batches-tab/mrp-batches-tab.component';
import { StockAdjustmentContext, StockAdjustmentTabComponent } from '../../components/stock-adjustment-tab/stock-adjustment-tab.component';
import { NewProductEnquiriesTabComponent } from '../../components/new-product-enquiries-tab/new-product-enquiries-tab.component';
import { ProductsPageComponent } from '../../../masters/pages/products-page/products-page.component';
import { ProductCreatePageComponent } from '../../../masters/pages/product-create-page/product-create-page.component';
import { Page, Stock } from '../../models/operations.models';
import { formatInrMoney } from '../../models/operations.utils';

@Component({
  selector: 'app-inventory',
  standalone: true,
  imports: [
    CommonModule,
    DatePipe,
    NeededProductsTabComponent,
    NewProductEnquiriesTabComponent,
    MrpBatchesTabComponent,
    StockAdjustmentTabComponent,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective,
    ProductsPageComponent,
    ProductCreatePageComponent
  ],
  templateUrl: './inventory.component.html',
  styleUrl: './inventory.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class InventoryComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly exportingStock = signal(false);
  readonly selectingLowStock = signal(false);
  readonly showPurchaseValue = signal(false);
  readonly revealPurchaseValue = signal(false);
  readonly selectedStockItems = signal<Record<string, Stock>>({});
  private readonly searchInput$ = new Subject<string>();
  private activeListSub?: Subscription;

  readonly rows = signal<Stock[]>([]);
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);
  readonly search = signal('');

  readonly inventorySummary = signal<{
    totalActiveProducts: number;
    inStockProducts: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    totalPurchaseValue: number;
  } | null>(null);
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

  get canAdjustStock(): boolean { return this.auth.hasPermission('INVENTORY.ADJUST'); }
  get canReconcileStock(): boolean { return this.auth.hasPermission('INVENTORY.RECONCILE'); }
  get canViewProducts(): boolean { return this.auth.hasPermission('PRODUCTS.VIEW'); }
  get canCreateProducts(): boolean { return this.auth.hasPermission('PRODUCTS.CREATE'); }

  ngOnInit(): void {
    this.searchInput$
      .pipe(debounceTime(260), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        if (this.inventoryTab() === 'movements') {
          this.movementPage.set(0);
          this.loadMovements();
        } else {
          this.loadStock();
        }
      });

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

  loadInventorySummary(): void {
    this.http.get<any>(`${this.base}/inventory/summary`)
      .pipe(catchError(() => of(null)))
      .subscribe(s => this.inventorySummary.set(s));
  }

  loadStock(): void {
    this.activeListSub?.unsubscribe();
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.page())).set('size', '20').set('sortBy', 'productName').set('sortDir', 'asc');
    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.stockStatusFilter() && this.stockStatusFilter() !== 'ALL') params = params.set('stockStatus', this.stockStatusFilter());
    this.activeListSub = this.http.get<Page<Stock>>(`${this.base}/inventory/stock/paged`, { params })
      .pipe(finalize(() => { this.loading.set(false); this.hasLoadedOnce.set(true); }))
      .subscribe({
        next: r => {
          this.rows.set(r.content ?? []);
          this.totalPages.set(r.totalPages ?? 0);
          this.totalElements.set(r.totalElements ?? 0);
        },
        error: () => this.toast.error('Inventory stock could not be loaded.')
      });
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

  onMrpBatchStockChanged(): void {
    this.loadInventorySummary();
    this.loadStock();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.loadStock();
  }

  selectedStockCount(): number {
    return Object.values(this.selectedStockUuids()).filter(Boolean).length;
  }

  toggleStockSelection(row: Stock): void {
    const next = { ...this.selectedStockUuids() };
    const nextItems = { ...this.selectedStockItems() };
    if (next[row.productUuid]) {
      delete next[row.productUuid];
      delete nextItems[row.productUuid];
    } else {
      next[row.productUuid] = true;
      nextItems[row.productUuid] = row;
    }
    this.selectedStockUuids.set(next);
    this.selectedStockItems.set(nextItems);
  }

  toggleSelectAllVisibleStock(checked: boolean): void {
    const next = { ...this.selectedStockUuids() };
    const nextItems = { ...this.selectedStockItems() };
    for (const s of this.rows()) {
      if (checked) {
        next[s.productUuid] = true;
        nextItems[s.productUuid] = s;
      } else {
        delete next[s.productUuid];
        delete nextItems[s.productUuid];
      }
    }
    this.selectedStockUuids.set(next);
    this.selectedStockItems.set(nextItems);
  }

  private fetchAllStockByStatus(stockStatus: 'LOW_STOCK' | 'OUT_OF_STOCK'): Observable<Stock[]> {
    const loadPage = (page: number): Observable<Page<Stock>> => {
      let params = new HttpParams()
        .set('page', String(page))
        .set('size', '100')
        .set('sortBy', 'productName')
        .set('sortDir', 'asc')
        .set('stockStatus', stockStatus);
      if (this.search().trim()) params = params.set('search', this.search().trim());
      return this.http.get<Page<Stock>>(`${this.base}/inventory/stock/paged`, { params });
    };

    return loadPage(0).pipe(
      switchMap(first => {
        const totalPages = Math.max(1, Number(first?.totalPages ?? 1));
        const remaining = Array.from({ length: totalPages - 1 }, (_, i) => loadPage(i + 1));
        return remaining.length
          ? forkJoin(remaining).pipe(
              map(rest => [...(first?.content ?? []), ...rest.flatMap(p => p?.content ?? [])])
            )
          : of(first?.content ?? []);
      })
    );
  }

  selectLowStockVisible(): void {
    if (this.selectingLowStock()) return;
    this.selectingLowStock.set(true);
    forkJoin([
      this.fetchAllStockByStatus('LOW_STOCK'),
      this.fetchAllStockByStatus('OUT_OF_STOCK')
    ])
      .pipe(finalize(() => this.selectingLowStock.set(false)))
      .subscribe({
        next: ([lowStockRows, outOfStockRows]) => {
          const next = { ...this.selectedStockUuids() };
          const nextItems = { ...this.selectedStockItems() };
          let count = 0;
          for (const s of [...lowStockRows, ...outOfStockRows]) {
            if (!next[s.productUuid]) count++;
            next[s.productUuid] = true;
            nextItems[s.productUuid] = s;
          }
          this.selectedStockUuids.set(next);
          this.selectedStockItems.set(nextItems);
          if (count === 0 && Object.keys(next).length === 0) {
            this.toast.info('No low-stock or out-of-stock products found.');
          }
        },
        error: () => this.toast.error('Could not load low-stock and out-of-stock products.')
      });
  }

  deselectAllStock(): void {
    this.selectedStockUuids.set({});
    this.selectedStockItems.set({});
  }

  addSelectedStockToNeededProducts(): void {
    const sel = this.selectedStockUuids();
    const items = this.selectedStockItems();
    const rowByUuid = new Map(this.rows().map(r => [r.productUuid, r]));
    const chosen = Object.keys(sel)
      .filter(uuid => sel[uuid])
      .map(uuid => items[uuid] ?? rowByUuid.get(uuid))
      .filter((s): s is Stock => !!s);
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
        remarks: ''
      }))
    );
    this.selectedStockUuids.set({});
    this.selectedStockItems.set({});
    this.inventoryTab.set('needed-products');
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.searchInput$.next(value);
  }

  money(value: number | null | undefined): string {
    return formatInrMoney(value);
  }

  togglePurchaseValue(): void {
    const next = !this.showPurchaseValue();
    this.showPurchaseValue.set(next);
    if (!next) this.revealPurchaseValue.set(false);
  }

  toggleRevealPurchaseValue(): void {
    this.revealPurchaseValue.update(v => !v);
  }
}
