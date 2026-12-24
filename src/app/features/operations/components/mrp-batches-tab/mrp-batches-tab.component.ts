import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, debounceTime, distinctUntilChanged, of, Subject, switchMap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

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
  imports: [CommonModule, FormsModule, DatePipe, DecimalPipe, AppIconComponent, AppTooltipDirective, SkeletonComponent],
  templateUrl: './mrp-batches-tab.component.html',
  styleUrl: './mrp-batches-tab.component.scss',
})
export class MrpBatchesTabComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1/inventory/mrp-batches`;

  readonly canAdjustStock = input<boolean>(false);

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
