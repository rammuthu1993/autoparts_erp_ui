import { CommonModule, DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, effect, inject, input, OnInit, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { debounceTime, finalize, Subject } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

export interface RequirementItemDraft {
  localKey?: string;
  productUuid: string | null;
  displayName: string;
  originalProductName: string;
  productCode: string;
  partNo: string;
  brandName: string;
  description: string;
  currentStock: number;
  requiredQty: number;
  unitName: string;
  remarks: string;
}

export interface SavedRequirementList {
  uuid: string;
  referenceNumber: string;
  title: string;
  status: 'DRAFT' | 'READY_TO_PURCHASE' | 'SHARED' | 'PURCHASED' | 'CANCELLED';
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  items: RequirementItemDraft[];
}

interface ProductSearchHit {
  uuid: string;
  productCode: string;
  partNo: string;
  name: string;
  brandName?: string;
  description?: string;
  unit?: string;
  qty?: number;
  minimumStock?: number;
}

@Component({
  selector: 'app-needed-products-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, AppIconComponent, AppTooltipDirective],
  templateUrl: './needed-products-tab.component.html',
  styleUrl: './needed-products-tab.component.scss',
})
export class NeededProductsTabComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1/inventory/requirement-lists`;

  readonly preloadItems = input<RequirementItemDraft[]>([]);
  readonly preloadConsumed = output<void>();

  // Active editor state
  readonly editingUuid = signal<string | null>(null);
  readonly activeRefNumber = signal<string>('');
  readonly listTitle = signal<string>('');
  readonly listStatus = signal<'DRAFT' | 'READY_TO_PURCHASE' | 'SHARED' | 'PURCHASED' | 'CANCELLED'>('DRAFT');
  readonly listNotes = signal<string>('');
  readonly draftItems = signal<RequirementItemDraft[]>([this.createBlankRow()]);

  // Row-level product search
  readonly activeSearchRowIndex = signal<number | null>(null);
  readonly productResults = signal<ProductSearchHit[]>([]);
  readonly searchingProducts = signal(false);
  private readonly search$ = new Subject<string>();

  // Saved lists
  readonly savedLists = signal<SavedRequirementList[]>([]);
  readonly savedSearch = signal('');
  readonly savedStatusFilter = signal('');
  readonly savedPage = signal(0);
  readonly savedTotalPages = signal(0);
  readonly loadingLists = signal(false);
  readonly busy = signal(false);
  readonly deleteConfirmList = signal<SavedRequirementList | null>(null);

  constructor() {
    effect(() => {
      const incoming = this.preloadItems();
      if (!incoming || incoming.length === 0) return;
      untracked(() => {
        const current = this.draftItems().filter(i => i.displayName.trim() || i.productUuid);
        let added = 0;
        for (const item of incoming) {
          if (!current.some(c => c.productUuid && c.productUuid === item.productUuid)) {
            current.push({ ...item, localKey: item.productUuid || this.nextLocalKey() });
            added++;
          }
        }
        current.push(this.createBlankRow());
        this.draftItems.set(current);
        if (!this.listTitle().trim()) {
          this.listTitle.set(`Purchase Order - ${new Date().toISOString().slice(0, 10)}`);
        }
        if (added > 0) {
          this.toast.success(`Added ${added} selected product(s) to Purchase Orders.`);
        }
        queueMicrotask(() => this.preloadConsumed.emit());
      });
    });
  }

  ngOnInit(): void {
    this.loadSavedLists();
    this.search$
      .pipe(debounceTime(260), takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.fetchProducts(q));
  }

  onRowNameChange(index: number, value: string): void {
    const list = this.draftItems();
    const item = list[index];
    if (!item) return;
    item.displayName = value;
    if (index === list.length - 1 && value.trim().length > 0) {
      this.draftItems.set([...list, this.createBlankRow()]);
    }
    if (value.trim().length >= 2) {
      this.activeSearchRowIndex.set(index);
      this.search$.next(value.trim());
    } else {
      if (this.activeSearchRowIndex() === index) {
        this.activeSearchRowIndex.set(null);
      }
      this.productResults.set([]);
    }
  }

  selectProductForRow(index: number, p: ProductSearchHit): void {
    const list = [...this.draftItems()];
    if (list.some((i, idx) => idx !== index && i.productUuid === p.uuid)) {
      this.toast.info(`${p.name} is already in this purchase order.`);
      return;
    }
    const currentQty = Number(p.qty ?? 0);
    const minStock = Number(p.minimumStock ?? 0);
    const suggested = Math.max(1, minStock > currentQty ? minStock - currentQty : 1);
    const existing = list[index] || this.createBlankRow();
    list[index] = {
      ...existing,
      localKey: existing.localKey || p.uuid,
      productUuid: p.uuid,
      displayName: p.name,
      originalProductName: p.name,
      productCode: p.productCode || '',
      partNo: p.partNo || '',
      brandName: p.brandName || '',
      description: p.description || '',
      currentStock: currentQty,
      requiredQty: existing.requiredQty > 1 ? existing.requiredQty : suggested,
      unitName: p.unit || 'PCS',
    };
    if (index === list.length - 1) {
      list.push(this.createBlankRow());
    }
    this.draftItems.set(list);
    this.activeSearchRowIndex.set(null);
    this.productResults.set([]);
  }

  closeRowSearchDelayed(index: number): void {
    setTimeout(() => {
      if (this.activeSearchRowIndex() === index) {
        this.activeSearchRowIndex.set(null);
      }
    }, 180);
  }

  addManualRow(): void {
    this.draftItems.set([...this.draftItems(), this.createBlankRow()]);
  }

  removeDraftItem(item: RequirementItemDraft): void {
    const key = item.localKey || item.productUuid;
    const remaining = this.draftItems().filter(i => (i.localKey || i.productUuid) !== key);
    this.draftItems.set(remaining.length > 0 ? remaining : [this.createBlankRow()]);
  }

  private createBlankRow(): RequirementItemDraft {
    return {
      localKey: this.nextLocalKey(),
      productUuid: null,
      displayName: '',
      originalProductName: '',
      productCode: '',
      partNo: '',
      brandName: '',
      description: '',
      currentStock: 0,
      requiredQty: 1,
      unitName: 'PCS',
      remarks: '',
    };
  }

  trackDraftItem(index: number, item: RequirementItemDraft): string {
    return item.localKey || item.productUuid || String(index);
  }

  private nextLocalKey(): string {
    return `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  newRequirementList(): void {
    this.editingUuid.set(null);
    this.activeRefNumber.set('');
    this.listTitle.set('');
    this.listStatus.set('DRAFT');
    this.listNotes.set('');
    this.draftItems.set([this.createBlankRow()]);
  }

  private fetchProducts(q: string): void {
    this.searchingProducts.set(true);
    const params = new HttpParams().set('q', q).set('page', '0').set('size', '15');
    this.http
      .get<ProductSearchHit[] | { content?: ProductSearchHit[]; items?: ProductSearchHit[] }>(
        `${API_BASE_URL}/api/v1/products/search`,
        { params }
      )
      .pipe(finalize(() => this.searchingProducts.set(false)))
      .subscribe({
        next: res => {
          const list = Array.isArray(res) ? res : (res?.content ?? res?.items ?? []);
          this.productResults.set(list);
        },
        error: () => this.productResults.set([]),
      });
  }

  private buildCurrentPayload(): {
    title: string;
    status: 'DRAFT' | 'READY_TO_PURCHASE' | 'SHARED' | 'PURCHASED' | 'CANCELLED';
    notes?: string;
    items: Array<{
      productUuid: string | null;
      displayName: string;
      brandName?: string;
      partNo?: string;
      description?: string;
      requiredQty: number;
      remarks?: string;
    }>;
  } | null {
    const title = this.listTitle().trim();
    const items = this.draftItems().filter(
      i => i.displayName.trim() || i.brandName.trim() || i.partNo.trim() || i.description.trim() || i.remarks.trim()
    );
    if (!title) {
      this.toast.error('Please enter a title for the purchase order.');
      return null;
    }
    if (!items.length) {
      this.toast.error('Add at least one product first.');
      return null;
    }
    for (const item of items) {
      if (!item.displayName.trim()) {
        this.toast.error('Product display name cannot be empty.');
        return null;
      }
      if (!item.requiredQty || Number(item.requiredQty) <= 0) {
        this.toast.error(`Required quantity for ${item.displayName} must be greater than 0.`);
        return null;
      }
    }
    return {
      title,
      status: this.listStatus(),
      notes: this.listNotes().trim() || undefined,
      items: items.map(i => ({
        productUuid: i.productUuid || null,
        displayName: i.displayName.trim(),
        brandName: i.brandName?.trim() || undefined,
        partNo: i.partNo?.trim() || undefined,
        description: i.description?.trim() || undefined,
        requiredQty: Number(i.requiredQty),
        remarks: i.remarks.trim() || undefined,
      })),
    };
  }

  saveList(): void {
    const payload = this.buildCurrentPayload();
    if (!payload) return;

    this.busy.set(true);
    const uuid = this.editingUuid();
    const req$ = uuid
      ? this.http.put<SavedRequirementList>(`${this.base}/${uuid}`, payload)
      : this.http.post<SavedRequirementList>(this.base, payload);

    req$.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: saved => {
        this.editingUuid.set(saved.uuid);
        this.activeRefNumber.set(saved.referenceNumber);
        this.draftItems.set([
          ...saved.items.map(i => ({
            ...i,
            localKey: i.productUuid || this.nextLocalKey(),
            partNo: i.partNo || '',
            remarks: i.remarks || '',
            brandName: i.brandName || '',
            description: i.description || '',
          })),
          this.createBlankRow(),
        ]);
        this.toast.success(`Saved purchase order ${saved.referenceNumber}.`);
        this.loadSavedLists();
      },
      error: e => this.toast.error(e?.error?.message || 'Could not save purchase order.'),
    });
  }

  loadSavedLists(): void {
    this.loadingLists.set(true);
    let params = new HttpParams()
      .set('page', String(this.savedPage()))
      .set('size', '20');
    if (this.savedStatusFilter()) params = params.set('status', this.savedStatusFilter());
    if (this.savedSearch().trim()) params = params.set('search', this.savedSearch().trim());

    this.http
      .get<{ content: SavedRequirementList[]; totalPages: number }>(`${this.base}/paged`, { params })
      .pipe(finalize(() => this.loadingLists.set(false)))
      .subscribe({
        next: res => {
          this.savedLists.set(res.content ?? []);
          this.savedTotalPages.set(res.totalPages ?? 0);
        },
        error: () => this.toast.error('Could not load saved purchase orders.'),
      });
  }

  editSavedList(list: SavedRequirementList): void {
    this.editingUuid.set(list.uuid);
    this.activeRefNumber.set(list.referenceNumber);
    this.listTitle.set(list.title);
    this.listStatus.set(list.status);
    this.listNotes.set(list.notes || '');
    this.draftItems.set([
      ...list.items.map(i => ({
        ...i,
        localKey: i.productUuid || this.nextLocalKey(),
        partNo: i.partNo || '',
        remarks: i.remarks || '',
        brandName: i.brandName || '',
        description: i.description || '',
      })),
      this.createBlankRow(),
    ]);
  }

  updateSavedStatus(list: SavedRequirementList, status: SavedRequirementList['status']): void {
    this.http.patch<SavedRequirementList>(`${this.base}/${list.uuid}/status`, { status }).subscribe({
      next: updated => {
        this.savedLists.set(this.savedLists().map(l => (l.uuid === list.uuid ? updated : l)));
        if (this.editingUuid() === list.uuid) this.listStatus.set(updated.status);
        this.toast.success(`Updated ${list.referenceNumber} status to ${status}.`);
      },
      error: () => this.toast.error('Could not update status.'),
    });
  }

  confirmDeleteSavedList(): void {
    const target = this.deleteConfirmList();
    if (!target) return;
    this.busy.set(true);
    this.http
      .delete(`${this.base}/${target.uuid}`)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          if (this.editingUuid() === target.uuid) this.newRequirementList();
          this.deleteConfirmList.set(null);
          this.toast.success(`Deleted ${target.referenceNumber}.`);
          this.loadSavedLists();
        },
        error: () => this.toast.error('Could not delete purchase order.'),
      });
  }

  viewPdfForCurrent(): void {
    const payload = this.buildCurrentPayload();
    if (!payload) return;
    this.busy.set(true);
    this.http
      .post(`${this.base}/preview-pdf?inline=true`, payload, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => {
          const url = URL.createObjectURL(blob);
          window.open(url, '_blank', 'noopener,noreferrer');
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        },
        error: () => this.toast.error('Could not open PDF preview.'),
      });
  }

  viewPdfByUuid(uuid: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf?inline=true`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => {
          const url = URL.createObjectURL(blob);
          window.open(url, '_blank', 'noopener,noreferrer');
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        },
        error: () => this.toast.error('Could not open PDF preview.'),
      });
  }

  generatePdfForCurrent(): void {
    const payload = this.buildCurrentPayload();
    if (!payload) return;
    const filename = this.activeRefNumber() ? `${this.activeRefNumber()}.pdf` : 'purchase-order.pdf';
    this.busy.set(true);
    this.http
      .post(`${this.base}/preview-pdf?inline=false`, payload, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => {
          this.triggerDownload(blob, filename);
          this.toast.success(`Downloaded ${filename}`);
        },
        error: () => this.toast.error('Could not generate PDF.'),
      });
  }

  shareCurrent(): void {
    const payload = this.buildCurrentPayload();
    if (!payload) return;
    const filename = this.activeRefNumber() ? `${this.activeRefNumber()}.pdf` : 'purchase-order.pdf';
    this.busy.set(true);
    this.http
      .post(`${this.base}/preview-pdf?inline=false`, payload, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: async blob => {
          const file = new File([blob], filename, { type: 'application/pdf' });
          const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
          if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
            try {
              await nav.share({
                files: [file],
                title: payload.title || 'Product Purchase Order',
                text: `Product Purchase Order (${filename})`,
              });
              return;
            } catch (err: any) {
              if (err?.name === 'AbortError') return;
            }
          }
          this.triggerDownload(blob, filename);
          this.toast.info('Native file sharing is unavailable on this device. PDF downloaded instead.');
        },
        error: () => this.toast.error('Could not prepare PDF for sharing.'),
      });
  }

  downloadPdfByUuid(uuid: string, filename: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => {
          this.triggerDownload(blob, filename);
          this.toast.success(`Generated PDF: ${filename}`);
        },
        error: () => this.toast.error('Could not generate PDF.'),
      });
  }

  sharePdfByUuid(uuid: string, filename: string, title: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: async blob => {
          const file = new File([blob], filename, { type: 'application/pdf' });
          const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
          if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
            try {
              await nav.share({
                files: [file],
                title: title || 'Product Purchase Order',
                text: `Product Purchase Order (${filename})`,
              });
              return;
            } catch (err: any) {
              if (err?.name === 'AbortError') return;
            }
          }
          this.triggerDownload(blob, filename);
          this.toast.info('Native file sharing is unavailable on this device. PDF downloaded instead.');
        },
        error: () => this.toast.error('Could not prepare PDF for sharing.'),
      });
  }

  private triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
