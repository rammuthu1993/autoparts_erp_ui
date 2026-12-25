import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, input, OnInit, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, debounceTime, distinctUntilChanged, forkJoin, map, Observable, of, Subject, switchMap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { PageResponse, ProductLookup, ProductRecentMrp } from '../../../sales/models/sales.model';

export interface MrpBatchRow {
  uuid: string;
  productUuid: string;
  productCode: string;
  partNo: string | null;
  productName: string;
  brandName: string | null;
  unit: string | null;
  mrp: number;
  purchaseRate: number;
  salesPercentage: number | null;
  lastSupplierName: string | null;
  lastPurchaseDate: string | null;
  qtyReceived: number;
  qtyRemaining: number;
  status: 'ACTIVE' | 'EXHAUSTED' | 'INACTIVE';
  updatedAt: string | null;
}

export interface MrpBatchSummary {
  activeCount: number;
  exhaustedCount: number;
  inactiveCount: number;
  totalActiveQty: number;
  totalActiveValue: number;
}

@Component({
  selector: 'app-mrp-batches-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, DecimalPipe, AppIconComponent, AppSearchableSelectComponent, AppTooltipDirective, SkeletonComponent],
  templateUrl: './mrp-batches-tab.component.html',
  styleUrl: './mrp-batches-tab.component.scss',
})
export class MrpBatchesTabComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1/inventory/mrp-batches`;
  private readonly apiBase = `${API_BASE_URL}/api/v1`;

  readonly canAdjustStock = input<boolean>(false);
  readonly stockChanged = output<void>();

  readonly summary = signal<MrpBatchSummary | null>(null);
  readonly rows = signal<MrpBatchRow[]>([]);
  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly updatingUuid = signal<string | null>(null);
  readonly editingBatch = signal<MrpBatchRow | null>(null);
  readonly editPurchaseRate = signal<number | null>(null);
  readonly editMrp = signal<number | null>(null);
  readonly editReceivedQty = signal<number | null>(null);
  readonly savingEdit = signal(false);

  // Add Product / MRP Batch modal state
  readonly showAddModal = signal(false);
  readonly savingAdd = signal(false);
  readonly addBarcodeInput = signal('');
  readonly lookingUpBarcode = signal(false);
  readonly productOptions = signal<ProductLookup[]>([]);
  readonly selectedProductUuid = signal<string | null>(null);
  readonly selectedProduct = signal<ProductLookup | null>(null);
  readonly existingProductMrps = signal<ProductRecentMrp[]>([]);
  readonly loadingProductMrps = signal(false);
  readonly addMrp = signal<number | null>(null);
  readonly addPurchaseRate = signal<number | null>(null);
  readonly addSalesPercentage = signal<number | null>(0);
  readonly addQtyReceived = signal<number | null>(1);
  readonly addSupplierName = signal('Manual Entry');
  readonly addPurchaseDate = signal(new Date().toISOString().slice(0, 10));

  readonly addEffectiveSellingRate = computed(() => {
    const mrp = Number(this.addMrp() ?? 0);
    const disc = Math.max(0, Math.min(100, Number(this.addSalesPercentage() ?? 0)));
    if (!Number.isFinite(mrp) || mrp <= 0) return 0;
    return Number((mrp * (1 - disc / 100)).toFixed(2));
  });

  readonly addEstimatedMargin = computed(() => {
    const sell = this.addEffectiveSellingRate();
    const cost = Number(this.addPurchaseRate() ?? 0);
    if (!Number.isFinite(sell) || !Number.isFinite(cost) || sell <= 0) return 0;
    return Number((sell - cost).toFixed(2));
  });

  readonly matchingExistingBatch = computed(() => {
    const mrp = Number(this.addMrp() ?? 0);
    if (!Number.isFinite(mrp) || mrp <= 0) return null;
    return this.existingProductMrps().find(m => Math.abs(Number(m.mrp) - mrp) < 0.005) ?? null;
  });

  readonly search = signal('');
  readonly statusFilter = signal<'ALL' | 'ACTIVE' | 'EXHAUSTED' | 'INACTIVE'>('ACTIVE');
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);

  private readonly search$ = new Subject<string>();
  private readonly loadTrigger$ = new Subject<void>();

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(260), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        this.loadBatches();
      });

    this.loadTrigger$
      .pipe(
        switchMap(() => {
          this.loading.set(true);
          let params = new HttpParams()
            .set('page', String(this.page()))
            .set('size', '20')
            .set('status', this.statusFilter());
          if (this.search().trim()) {
            params = params.set('search', this.search().trim());
          }
          return this.http
            .get<{ content: MrpBatchRow[]; totalPages: number; totalElements: number }>(`${this.base}/paged`, { params })
            .pipe(
              catchError(() => {
                this.toast.error('Could not load MRP batches.');
                return of(null);
              })
            );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(res => {
        this.loading.set(false);
        this.hasLoadedOnce.set(true);
        if (res) {
          this.rows.set(res.content ?? []);
          this.totalPages.set(res.totalPages ?? 0);
          this.totalElements.set(res.totalElements ?? 0);
        }
      });

    this.refreshAll();
  }

  refreshAll(): void {
    this.loadSummary();
    this.loadBatches();
  }

  onSearchInput(value: string): void {
    this.search.set(value);
    this.search$.next(value);
  }

  onStatusChange(value: 'ALL' | 'ACTIVE' | 'EXHAUSTED' | 'INACTIVE'): void {
    this.statusFilter.set(value);
    this.page.set(0);
    this.loadBatches();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.loadBatches();
  }

  clearFilters(): void {
    this.search.set('');
    this.statusFilter.set('ACTIVE');
    this.page.set(0);
    this.loadBatches();
  }

  // =========================================================================
  // Add Product / MRP Batch (Sales-bill style search + barcode lookup)
  // =========================================================================
  openAddModal(): void {
    if (!this.canAdjustStock()) return;
    this.resetAddForm();
    this.showAddModal.set(true);
  }

  closeAddModal(): void {
    if (this.savingAdd()) return;
    this.showAddModal.set(false);
  }

  private resetAddForm(): void {
    this.addBarcodeInput.set('');
    this.selectedProductUuid.set(null);
    this.selectedProduct.set(null);
    this.existingProductMrps.set([]);
    this.addMrp.set(null);
    this.addPurchaseRate.set(null);
    this.addSalesPercentage.set(0);
    this.addQtyReceived.set(1);
    this.addSupplierName.set('Manual Entry');
    this.addPurchaseDate.set(new Date().toISOString().slice(0, 10));
  }

  readonly productValue = (product: ProductLookup) => product?.uuid ?? null;
  readonly productDisplay = (product: ProductLookup) => product?.name || '';
  readonly productDetail = (product: ProductLookup) =>
    [product?.productCode, product?.partNo ? `Part: ${product.partNo}` : null].filter(Boolean).join(' · ');
  readonly productMeta = (product: ProductLookup) =>
    `MRP ₹${Number(product?.sellingPrice ?? 0).toLocaleString('en-IN')} · Sales disc ${Number(product?.salesPercentage ?? 0).toFixed(2)}% · Unit ${product?.unit || 'PCS'}`;

  readonly searchProducts = (query: string): Observable<ProductLookup[]> => {
    const normalized = query.trim();
    if (!normalized) return of([]);
    const loadPage = (page: number) => this.http.get<PageResponse<ProductLookup>>(
      `${this.apiBase}/products/search`,
      { params: new HttpParams().set('q', normalized).set('page', String(page)).set('size', '100') }
    );
    return loadPage(0).pipe(
      map(first => ({ first, pages: Math.max(1, Number(first.totalPages ?? 1)) })),
      switchMap(({ first, pages }) => {
        const remaining = Array.from({ length: pages - 1 }, (_, index) => loadPage(index + 1));
        return remaining.length
          ? forkJoin(remaining).pipe(map(rest => [...(first.content ?? []), ...rest.flatMap(p => p.content ?? [])]))
          : of(first.content ?? []);
      }),
      map(matches => {
        const active = matches.filter(p => p.active);
        const byUuid = new Map(this.productOptions().map(p => [p.uuid, p]));
        active.forEach(p => byUuid.set(p.uuid, p));
        this.productOptions.set([...byUuid.values()]);
        return active;
      })
    );
  };

  onAddProductSelected(uuid: string | null): void {
    this.selectedProductUuid.set(uuid);
    if (!uuid) {
      this.selectedProduct.set(null);
      this.existingProductMrps.set([]);
      return;
    }
    const product = this.productOptions().find(p => p.uuid === uuid) ?? null;
    if (product) {
      this.applySelectedProduct(product);
    }
  }

  lookupByBarcode(): void {
    const code = this.addBarcodeInput().trim();
    if (!code || this.lookingUpBarcode()) return;
    this.lookingUpBarcode.set(true);
    this.http.get<ProductLookup>(`${this.apiBase}/products/barcode/lookup`, {
      params: new HttpParams().set('code', code)
    }).subscribe({
      next: product => {
        this.lookingUpBarcode.set(false);
        this.addBarcodeInput.set('');
        const byUuid = new Map(this.productOptions().map(p => [p.uuid, p]));
        byUuid.set(product.uuid, product);
        this.productOptions.set([...byUuid.values()]);
        this.selectedProductUuid.set(product.uuid);
        this.applySelectedProduct(product);
        this.toast.success(`Selected ${product.name}`);
      },
      error: err => {
        this.lookingUpBarcode.set(false);
        this.toast.error(err?.error?.message || `No product found for barcode "${code}".`);
      }
    });
  }

  private applySelectedProduct(product: ProductLookup): void {
    this.selectedProduct.set(product);
    const sellingPrice = Number(product.sellingPrice ?? 0);
    const purchasePct = Number(product.purchasePercentage ?? 0);
    const salesPct = Number(product.salesPercentage ?? 0);

    this.addMrp.set(sellingPrice > 0 ? sellingPrice : null);
    if (sellingPrice > 0 && purchasePct > 0 && purchasePct < 100) {
      this.addPurchaseRate.set(Number((sellingPrice * (1 - purchasePct / 100)).toFixed(2)));
    } else {
      this.addPurchaseRate.set(0);
    }
    this.addSalesPercentage.set(salesPct);

    this.loadingProductMrps.set(true);
    this.http.get<ProductRecentMrp[]>(`${this.apiBase}/products/${product.uuid}/recent-mrps`).subscribe({
      next: mrps => {
        this.loadingProductMrps.set(false);
        this.existingProductMrps.set(mrps ?? []);
      },
      error: () => {
        this.loadingProductMrps.set(false);
        this.existingProductMrps.set([]);
      }
    });
  }

  selectExistingMrpChip(opt: ProductRecentMrp): void {
    this.addMrp.set(Number(opt.mrp));
    if (opt.salesPercentage != null) {
      this.addSalesPercentage.set(Number(opt.salesPercentage));
    }
  }

  saveNewBatch(addAnother = false): void {
    if (this.savingAdd()) return;
    const product = this.selectedProduct();
    const mrp = Number(this.addMrp());
    const purchaseRate = Number(this.addPurchaseRate() ?? 0);
    const salesPercentage = Number(this.addSalesPercentage() ?? 0);
    const qtyReceived = Number(this.addQtyReceived());

    if (!product) {
      this.toast.error('Search and select a product first.');
      return;
    }
    if (!Number.isFinite(mrp) || mrp <= 0) {
      this.toast.error('Enter a valid MRP greater than zero.');
      return;
    }
    if (!Number.isFinite(purchaseRate) || purchaseRate < 0) {
      this.toast.error('Enter a valid purchase rate (0 or greater).');
      return;
    }
    if (!Number.isFinite(salesPercentage) || salesPercentage < 0 || salesPercentage > 100) {
      this.toast.error('Sales discount percentage must be between 0 and 100.');
      return;
    }
    if (!Number.isFinite(qtyReceived) || qtyReceived <= 0) {
      this.toast.error('Enter a valid received quantity greater than zero.');
      return;
    }

    this.savingAdd.set(true);
    this.http.post<MrpBatchRow>(this.base, {
      productUuid: product.uuid,
      mrp,
      purchaseRate,
      salesPercentage,
      qtyReceived,
      supplierName: this.addSupplierName().trim() || 'Manual Entry',
      purchaseDate: this.addPurchaseDate() || null,
    }).subscribe({
      next: created => {
        this.savingAdd.set(false);
        this.toast.success(`MRP ₹${Number(created.mrp).toFixed(2)} batch saved for ${created.productName}.`);
        this.refreshAll();
        this.stockChanged.emit();
        if (addAnother) {
          this.resetAddForm();
        } else {
          this.showAddModal.set(false);
        }
      },
      error: err => {
        this.savingAdd.set(false);
        this.toast.error(err?.error?.message || 'Could not add MRP batch.');
      }
    });
  }

  loadSummary(): void {
    this.http.get<MrpBatchSummary>(`${this.base}/summary`).subscribe({
      next: res => this.summary.set(res),
      error: () => {},
    });
  }

  loadBatches(): void {
    this.loadTrigger$.next();
  }


  openEdit(row: MrpBatchRow): void {
    if (!this.canAdjustStock()) return;
    this.editingBatch.set(row);
    this.editPurchaseRate.set(Number(row.purchaseRate ?? 0));
    this.editMrp.set(Number(row.mrp ?? 0));
    this.editReceivedQty.set(Number(row.qtyReceived ?? 0));
  }

  closeEdit(): void {
    if (this.savingEdit()) return;
    this.editingBatch.set(null);
  }

  saveEdit(): void {
    const row = this.editingBatch();
    const purchaseRate = Number(this.editPurchaseRate());
    const mrp = Number(this.editMrp());
    const receivedQty = Number(this.editReceivedQty());

    if (!row || this.savingEdit()) return;
    if (!Number.isFinite(purchaseRate) || purchaseRate < 0 ||
        !Number.isFinite(mrp) || mrp <= 0 ||
        !Number.isFinite(receivedQty) || receivedQty < 0) {
      this.toast.error('Enter valid purchase rate, MRP and received quantity.');
      return;
    }

    // Prevent reducing received quantity below the quantity already consumed/issued.
    const consumedQty = Math.max(0, Number(row.qtyReceived ?? 0) - Number(row.qtyRemaining ?? 0));
    if (receivedQty < consumedQty) {
      this.toast.error(`Received quantity cannot be less than ${consumedQty} because that quantity has already been consumed.`);
      return;
    }

    this.savingEdit.set(true);
    this.http.patch<MrpBatchRow>(`${this.base}/${row.uuid}`, {
      purchaseRate,
      mrp,
      qtyReceived: receivedQty,
    }).subscribe({
      next: () => {
        this.savingEdit.set(false);
        this.editingBatch.set(null);
        this.toast.success('MRP batch details updated successfully.');
        this.refreshAll();
        this.stockChanged.emit();
      },
      error: err => {
        this.savingEdit.set(false);
        this.toast.error(err?.error?.message || 'Could not update MRP batch details.');
      },
    });
  }

  toggleStatus(row: MrpBatchRow): void {
    if (!this.canAdjustStock() || row.qtyRemaining <= 0) return;
    const nextStatus = row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    this.updatingUuid.set(row.uuid);
    this.http
      .patch<MrpBatchRow>(`${this.base}/${row.uuid}/status`, { status: nextStatus })
      .subscribe({
        next: updated => {
          this.updatingUuid.set(null);
          this.toast.success(`MRP ₹${updated.mrp.toFixed(2)} for ${updated.productName} marked ${updated.status}.`);
          this.refreshAll();
        },
        error: err => {
          this.updatingUuid.set(null);
          this.toast.error(err?.error?.message || 'Could not update MRP batch status.');
        },
      });
  }

  money(value: number | null | undefined): string {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0));
  }
}
