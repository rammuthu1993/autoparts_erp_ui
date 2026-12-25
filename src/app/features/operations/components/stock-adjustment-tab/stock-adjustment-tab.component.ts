import { CommonModule, DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { RemoteSearchService } from '../../../../core/services/remote-search.service';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';

export interface MrpBatchItem {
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

export interface ProductStockInfo {
  productUuid: string;
  productCode: string;
  partNo: string | null;
  productName: string;
  quantity: number;
  minimumStock: number;
  unit: string;
  lowStock: boolean;
  brandName?: string | null;
  categoryName?: string | null;
  activeMrpBatchCount?: number;
}

export interface ProductMrpBatchesResponse {
  productStock: ProductStockInfo;
  batches: MrpBatchItem[];
  totalBatchRemainingQty: number;
}

export type StockOperationMode = 'ADJUST' | 'RECONCILE_BATCH' | 'RECONCILE_PRODUCT';

export interface StockAdjustmentContext {
  productUuid: string;
  batchUuid?: string | null;
  mode?: StockOperationMode;
}

const STANDARD_REASONS = [
  'PHYSICAL_STOCK_CORRECTION',
  'DAMAGED_STOCK',
  'EXPIRED_OR_OBSOLETE',
  'FOUND_UNRECORDED_STOCK',
  'MONTHLY_CYCLE_COUNT',
  'OPENING_BALANCE_CORRECTION',
  'OTHER',
] as const;

@Component({
  selector: 'app-stock-adjustment-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, DecimalPipe, AppSearchableSelectComponent],
  templateUrl: './stock-adjustment-tab.component.html',
  styleUrl: './stock-adjustment-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockAdjustmentTabComponent {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly remoteSearch = inject(RemoteSearchService);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly canAdjustStock = input<boolean>(false);
  readonly canReconcileStock = input<boolean>(false);
  readonly initialContext = input<StockAdjustmentContext | null>(null);

  readonly stockChanged = output<void>();
  readonly openMrpBatchesForProduct = output<string>();

  readonly reasonOptions = STANDARD_REASONS;

  readonly mode = signal<StockOperationMode>('ADJUST');
  readonly productOptions = signal<Array<{ uuid: string; productCode: string; partNo?: string; name: string; active?: boolean }>>([]);
  readonly selectedProductUuid = signal<string | null>(null);
  readonly loadingBatches = signal(false);
  readonly productBatches = signal<ProductMrpBatchesResponse | null>(null);
  readonly selectedBatchUuid = signal<string | null>(null);

  // Adjustment form state
  readonly adjustmentType = signal<'INCREASE' | 'DECREASE'>('DECREASE');
  readonly adjustmentQty = signal<number | null>(null);
  readonly selectedReason = signal<string>('PHYSICAL_STOCK_CORRECTION');
  readonly customReason = signal<string>('');
  readonly notes = signal<string>('');

  // Single-batch reconciliation state
  readonly batchPhysicalQty = signal<number | null>(null);

  // Product-wide explicit batch reconciliation map
  readonly productWideCounts = signal<Record<string, number | null>>({});

  // Two-step confirmation & submit lock
  readonly confirming = signal(false);
  readonly saving = signal(false);

  readonly reconcilableBatches = computed(() =>
    (this.productBatches()?.batches ?? []).filter(b => b.status !== 'INACTIVE')
  );

  readonly selectedBatch = computed(() => {
    const uuid = this.selectedBatchUuid();
    if (!uuid) return null;
    return this.reconcilableBatches().find(b => b.uuid === uuid) ?? null;
  });

  readonly effectiveReason = computed(() => {
    const r = this.selectedReason();
    return r === 'OTHER' ? this.customReason().trim() : r;
  });

  readonly adjustmentDelta = computed(() => {
    const qty = Number(this.adjustmentQty() ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) return 0;
    return this.adjustmentType() === 'DECREASE' ? -qty : qty;
  });

  readonly adjustmentPreviewRows = computed(() => {
    const batches = this.reconcilableBatches();
    const targetUuid = this.selectedBatchUuid();
    const delta = this.adjustmentDelta();
    return batches.map(b => {
      const before = Number(b.qtyRemaining ?? 0);
      const after = b.uuid === targetUuid ? before + delta : before;
      return { ...b, before, after, changed: b.uuid === targetUuid && delta !== 0 };
    });
  });

  readonly adjustmentPreviewTotalAfter = computed(() => {
    const current = Number(this.productBatches()?.productStock?.quantity ?? 0);
    return current + this.adjustmentDelta();
  });

  readonly singleBatchReconcileDiff = computed(() => {
    const batch = this.selectedBatch();
    const physical = this.batchPhysicalQty();
    if (!batch || physical === null || physical === undefined || !Number.isFinite(Number(physical))) return 0;
    return Number((Number(physical) - Number(batch.qtyRemaining ?? 0)).toFixed(3));
  });

  readonly productWidePreviewRows = computed(() => {
    const counts = this.productWideCounts();
    return this.reconcilableBatches().map(b => {
      const raw = counts[b.uuid];
      const hasCount = raw !== null && raw !== undefined && Number.isFinite(Number(raw)) && Number(raw) >= 0;
      const before = Number(b.qtyRemaining ?? 0);
      const after = hasCount ? Number(raw) : before;
      const diff = hasCount ? Number((after - before).toFixed(3)) : 0;
      return { ...b, before, after, diff, hasCount };
    });
  });

  readonly productWideAllCounted = computed(() => {
    const rows = this.productWidePreviewRows();
    return rows.length > 0 && rows.every(r => r.hasCount);
  });

  readonly productWideTotalDiff = computed(() =>
    Number(this.productWidePreviewRows().reduce((sum, r) => sum + r.diff, 0).toFixed(3))
  );

  readonly validationError = computed(() => {
    if (!this.selectedProductUuid() || !this.productBatches()) {
      return 'Select a product to load its MRP batches.';
    }
    if (this.reconcilableBatches().length === 0) {
      return 'No active or exhausted MRP batches exist for this product. Create an MRP batch first.';
    }
    if (!this.effectiveReason()) {
      return 'Select or enter a mandatory reason.';
    }

    const currentMode = this.mode();
    if (currentMode === 'ADJUST') {
      if (!this.canAdjustStock()) return 'You do not have permission to adjust stock.';
      const batch = this.selectedBatch();
      if (!batch) return 'Select an explicit MRP batch before adjusting.';
      const qty = Number(this.adjustmentQty() ?? 0);
      if (!Number.isFinite(qty) || qty <= 0) return 'Adjustment quantity must be greater than zero.';
      if (this.adjustmentType() === 'DECREASE' && qty > Number(batch.qtyRemaining ?? 0)) {
        return `Insufficient stock in MRP ₹${batch.mrp.toFixed(2)} (remaining: ${batch.qtyRemaining}).`;
      }
      if (this.adjustmentPreviewTotalAfter() < 0) {
        return 'Product aggregate stock cannot become negative.';
      }
      return null;
    }

    if (currentMode === 'RECONCILE_BATCH') {
      if (!this.canReconcileStock()) return 'You do not have permission to reconcile stock.';
      const batch = this.selectedBatch();
      if (!batch) return 'Select an explicit MRP batch to reconcile.';
      const phys = this.batchPhysicalQty();
      if (phys === null || phys === undefined || !Number.isFinite(Number(phys)) || Number(phys) < 0) {
        return 'Enter a valid non-negative physical count.';
      }
      if (this.singleBatchReconcileDiff() === 0) {
        return 'Physical quantity matches system quantity; no reconciliation needed.';
      }
      return null;
    }

    if (!this.canReconcileStock()) return 'You do not have permission to reconcile stock.';
    if (!this.productWideAllCounted()) {
      return 'Enter physical quantities for every MRP batch before submitting product-wide reconciliation.';
    }
    if (this.productWideTotalDiff() === 0 && this.productWidePreviewRows().every(r => r.diff === 0)) {
      return 'All MRP batch physical quantities match system quantities.';
    }
    return null;
  });

  readonly searchProducts = (query: string) =>
    this.remoteSearch.searchProducts<{ uuid: string; productCode: string; partNo?: string; name: string; active?: boolean }>(query);
  readonly productValue = (p: any) => p?.uuid ?? null;
  readonly productDisplay = (p: any) => p ? `${p.productCode} · ${p.name}` : '';
  readonly productDetail = (p: any) => [p?.partNo ? `Part: ${p.partNo}` : null].filter(Boolean).join(' · ');

  constructor() {
    effect(() => {
      const ctx = this.initialContext();
      if (!ctx?.productUuid) return;
      untracked(() => {
        if (ctx.mode) {
          this.mode.set(ctx.mode);
        }
        this.confirming.set(false);
        this.loadProductBatches(ctx.productUuid, ctx.batchUuid ?? null);
      });
    });
  }

  onModeChange(nextMode: StockOperationMode): void {
    this.mode.set(nextMode);
    this.confirming.set(false);
  }

  onProductSelected(productUuid: string | null): void {
    this.confirming.set(false);
    if (!productUuid) {
      this.selectedProductUuid.set(null);
      this.productBatches.set(null);
      this.selectedBatchUuid.set(null);
      return;
    }
    this.loadProductBatches(productUuid, null);
  }

  loadProductBatches(productUuid: string, preferredBatchUuid: string | null): void {
    this.selectedProductUuid.set(productUuid);
    this.loadingBatches.set(true);
    this.confirming.set(false);
    this.http
      .get<ProductMrpBatchesResponse>(`${this.base}/inventory/mrp-batches/product/${productUuid}`)
      .pipe(finalize(() => this.loadingBatches.set(false)))
      .subscribe({
        next: res => {
          this.productBatches.set(res);
          const s = res.productStock;
          const byUuid = new Map(this.productOptions().map(p => [p.uuid, p]));
          byUuid.set(s.productUuid, {
            uuid: s.productUuid,
            productCode: s.productCode,
            partNo: s.partNo ?? undefined,
            name: s.productName,
            active: true,
          });
          this.productOptions.set([...byUuid.values()]);

          const eligible = (res.batches ?? []).filter(b => b.status !== 'INACTIVE');
          if (preferredBatchUuid && eligible.some(b => b.uuid === preferredBatchUuid)) {
            this.selectBatch(preferredBatchUuid);
          } else if (eligible.length === 1) {
            this.selectBatch(eligible[0].uuid);
          } else {
            this.selectedBatchUuid.set(null);
            this.batchPhysicalQty.set(null);
          }

          const initCounts: Record<string, number | null> = {};
          for (const b of eligible) {
            initCounts[b.uuid] = Number(b.qtyRemaining ?? 0);
          }
          this.productWideCounts.set(initCounts);
        },
        error: err => {
          this.toast.error(err?.error?.message || 'Could not load MRP batches for selected product.');
          this.productBatches.set(null);
          this.selectedBatchUuid.set(null);
        },
      });
  }

  selectBatch(batchUuid: string): void {
    this.selectedBatchUuid.set(batchUuid);
    this.confirming.set(false);
    const batch = this.reconcilableBatches().find(b => b.uuid === batchUuid);
    if (batch) {
      this.batchPhysicalQty.set(Number(batch.qtyRemaining ?? 0));
    }
  }

  setProductWideCount(batchUuid: string, value: number | null): void {
    this.confirming.set(false);
    this.productWideCounts.set({
      ...this.productWideCounts(),
      [batchUuid]: value,
    });
  }

  requestConfirmation(): void {
    if (this.validationError() || this.saving()) return;
    this.confirming.set(true);
  }

  cancelConfirmation(): void {
    if (this.saving()) return;
    this.confirming.set(false);
  }

  submit(): void {
    if (this.validationError() || this.saving()) return;
    const currentMode = this.mode();
    const reason = this.effectiveReason();
    const notes = this.notes().trim() || null;

    this.saving.set(true);
    if (currentMode === 'ADJUST') {
      const batch = this.selectedBatch()!;
      this.http
        .post(`${this.base}/inventory/mrp-batches/${batch.uuid}/adjustments`, {
          adjustmentType: this.adjustmentType(),
          quantity: Number(this.adjustmentQty()),
          reason,
          notes,
          productUuid: this.selectedProductUuid(),
        })
        .pipe(finalize(() => this.saving.set(false)))
        .subscribe({
          next: () => {
            this.toast.success(`Adjusted MRP ₹${batch.mrp.toFixed(2)} stock successfully.`);
            this.resetAfterSubmit(batch.uuid);
          },
          error: err => this.toast.error(err?.error?.message || 'MRP stock adjustment failed.'),
        });
      return;
    }

    if (currentMode === 'RECONCILE_BATCH') {
      const batch = this.selectedBatch()!;
      this.http
        .post(`${this.base}/inventory/mrp-batches/${batch.uuid}/reconcile`, {
          physicalQuantity: Number(this.batchPhysicalQty()),
          reason,
          notes,
          productUuid: this.selectedProductUuid(),
        })
        .pipe(finalize(() => this.saving.set(false)))
        .subscribe({
          next: () => {
            this.toast.success(`Reconciled MRP ₹${batch.mrp.toFixed(2)} stock successfully.`);
            this.resetAfterSubmit(batch.uuid);
          },
          error: err => this.toast.error(err?.error?.message || 'MRP batch reconciliation failed.'),
        });
      return;
    }

    const items = this.productWidePreviewRows().map(r => ({
      batchUuid: r.uuid,
      physicalQuantity: Number(r.after),
    }));
    this.http
      .post(`${this.base}/inventory/mrp-batches/product/${this.selectedProductUuid()}/reconcile`, {
        items,
        reason,
        notes,
      })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Product-wide MRP reconciliation saved successfully.');
          this.resetAfterSubmit(this.selectedBatchUuid());
        },
        error: err => this.toast.error(err?.error?.message || 'Product-wide reconciliation failed.'),
      });
  }

  private resetAfterSubmit(keepBatchUuid: string | null): void {
    this.confirming.set(false);
    this.adjustmentQty.set(null);
    this.notes.set('');
    this.stockChanged.emit();
    const productUuid = this.selectedProductUuid();
    if (productUuid) {
      this.loadProductBatches(productUuid, keepBatchUuid);
    }
  }

  money(value: number | null | undefined): string {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0));
  }
}
