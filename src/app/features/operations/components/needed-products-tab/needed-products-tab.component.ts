import { CommonModule, DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, effect, HostListener, inject, input, OnInit, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, debounceTime, distinctUntilChanged, finalize, map, Observable, of, Subject, Subscription, switchMap, tap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { RemoteSearchService } from '../../../../core/services/remote-search.service';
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
  active?: boolean;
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
  readonly dropdownPos = signal<{
    top?: number;
    bottom?: number;
    left: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);
  private activeSearchInput: HTMLInputElement | null = null;
  private readonly search$ = new Subject<string>();
  private readonly savedSearch$ = new Subject<string>();
  private readonly remoteSearch = inject(RemoteSearchService);
  private savedListsSub?: Subscription;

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
      .pipe(
        debounceTime(250),
        distinctUntilChanged(),
        switchMap(q => {
          this.searchingProducts.set(true);
          return this.remoteSearch.searchProducts<ProductSearchHit>(q).pipe(
            catchError(() => of([] as ProductSearchHit[])),
            finalize(() => this.searchingProducts.set(false))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(list => this.productResults.set(list));

    this.savedSearch$
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.savedPage.set(0);
        this.loadSavedLists();
      });
  }

  onSavedSearchChange(value: string): void {
    this.savedSearch.set(value);
    this.savedSearch$.next(value);
  }

  onRowNameChange(index: number, value: string, inputEl?: HTMLInputElement): void {
    const list = this.draftItems();
    const item = list[index];
    if (!item) return;
    item.displayName = value;
    if (index === list.length - 1 && value.trim().length > 0) {
      this.draftItems.set([...list, this.createBlankRow()]);
    }
    const query = value.trim();
    if (query.length >= 1) {
      if (inputEl) {
        this.activeSearchInput = inputEl;
        this.updateDropdownPosition(inputEl);
      }
      this.activeSearchRowIndex.set(index);
      this.search$.next(query);
    } else {
      if (this.activeSearchRowIndex() === index) {
        this.activeSearchRowIndex.set(null);
        this.dropdownPos.set(null);
        this.activeSearchInput = null;
      }
      this.productResults.set([]);
    }
  }

  onRowNameFocus(index: number, inputEl: HTMLInputElement): void {
    const item = this.draftItems()[index];
    const query = item?.displayName?.trim() || '';
    if (query.length >= 1) {
      this.activeSearchInput = inputEl;
      this.updateDropdownPosition(inputEl);
      this.activeSearchRowIndex.set(index);
      this.fetchProducts(query);
    }
  }

  @HostListener('window:resize')
  @HostListener('window:scroll')
  onViewportChange(): void {
    if (this.activeSearchRowIndex() !== null && this.activeSearchInput) {
      this.updateDropdownPosition(this.activeSearchInput);
    }
  }

  private updateDropdownPosition(inputEl: HTMLInputElement): void {
    const rect = inputEl.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom - 16;
    const spaceAbove = rect.top - 16;
    const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.min(280, Math.max(120, openAbove ? spaceAbove : spaceBelow));
    const left = Math.max(12, Math.min(rect.left, viewportW - 260));
    const maxWidth = Math.max(240, viewportW - left - 16);
    this.dropdownPos.set({
      top: openAbove ? undefined : rect.bottom + 4,
      bottom: openAbove ? viewportH - rect.top + 4 : undefined,
      left,
      minWidth: rect.width,
      maxWidth,
      maxHeight,
    });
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
    this.dropdownPos.set(null);
    this.activeSearchInput = null;
    this.productResults.set([]);
  }

  closeRowSearchDelayed(index: number): void {
    setTimeout(() => {
      if (this.activeSearchRowIndex() === index) {
        this.activeSearchRowIndex.set(null);
        this.dropdownPos.set(null);
        this.activeSearchInput = null;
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
    this.remoteSearch.searchProducts<ProductSearchHit>(q)
      .pipe(finalize(() => this.searchingProducts.set(false)))
      .subscribe({
        next: list => this.productResults.set(list),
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

  private persistCurrentList(): Observable<SavedRequirementList> | null {
    const payload = this.buildCurrentPayload();
    if (!payload) return null;

    const uuid = this.editingUuid();
    const req$ = uuid
      ? this.http.put<SavedRequirementList>(`${this.base}/${uuid}`, payload)
      : this.http.post<SavedRequirementList>(this.base, payload);

    return req$.pipe(
      tap(saved => {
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
        this.loadSavedLists();
      })
    );
  }

  saveList(): void {
    const save$ = this.persistCurrentList();
    if (!save$) return;

    this.busy.set(true);
    save$.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: saved => this.toast.success(`Saved purchase order ${saved.referenceNumber}.`),
      error: e => this.toast.error(e?.error?.message || 'Could not save purchase order.'),
    });
  }

  loadSavedLists(): void {
    this.savedListsSub?.unsubscribe();
    this.loadingLists.set(true);
    let params = new HttpParams()
      .set('page', String(this.savedPage()))
      .set('size', '20');
    if (this.savedStatusFilter()) params = params.set('status', this.savedStatusFilter());
    if (this.savedSearch().trim()) params = params.set('search', this.savedSearch().trim());

    this.savedListsSub = this.http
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
    const save$ = this.persistCurrentList();
    if (!save$) return;
    this.busy.set(true);
    save$
      .pipe(
        switchMap(saved =>
          this.http
            .get(`${this.base}/${saved.uuid}/pdf?inline=true`, { responseType: 'blob' })
            .pipe(map(blob => ({ blob, saved })))
        ),
        finalize(() => this.busy.set(false))
      )
      .subscribe({
        next: ({ blob, saved }) => void this.openPdfPreview(blob, `${saved.referenceNumber}.pdf`),
        error: e => this.toast.error(e?.error?.message || 'Could not save or open PDF preview.'),
      });
  }

  viewPdfByUuid(uuid: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf?inline=true`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => void this.openPdfPreview(blob, `purchase-order-${uuid.slice(0, 8)}.pdf`),
        error: () => this.toast.error('Could not open PDF preview.'),
      });
  }

  private async openPdfPreview(blob: Blob, filename: string): Promise<void> {
    const desktopShare = (globalThis as any)?.desktopShare;
    if (desktopShare && typeof desktopShare.viewPdf === 'function') {
      try {
        const buffer = await blob.arrayBuffer();
        const res = await desktopShare.viewPdf({
          filename,
          bytes: Array.from(new Uint8Array(buffer)),
        });
        if (res?.ok) {
          return;
        }
      } catch {
        // Fall through to browser preview
      }
    }
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  generatePdfForCurrent(): void {
    const save$ = this.persistCurrentList();
    if (!save$) return;
    this.busy.set(true);
    save$
      .pipe(
        switchMap(saved =>
          this.http
            .get(`${this.base}/${saved.uuid}/pdf?inline=false`, { responseType: 'blob' })
            .pipe(map(blob => ({ blob, saved })))
        ),
        finalize(() => this.busy.set(false))
      )
      .subscribe({
        next: ({ blob, saved }) => {
          const filename = `${saved.referenceNumber}.pdf`;
          this.triggerDownload(blob, filename);
          this.toast.success(`Saved & downloaded ${filename}`);
        },
        error: e => this.toast.error(e?.error?.message || 'Could not save or generate PDF.'),
      });
  }

  shareCurrent(): void {
    const save$ = this.persistCurrentList();
    if (!save$) return;
    this.busy.set(true);
    save$
      .pipe(
        switchMap(saved =>
          this.http
            .get(`${this.base}/${saved.uuid}/pdf?inline=false`, { responseType: 'blob' })
            .pipe(map(blob => ({ blob, saved })))
        ),
        finalize(() => this.busy.set(false))
      )
      .subscribe({
        next: ({ blob, saved }) =>
          void this.shareOrDownloadPdf(blob, `${saved.referenceNumber}.pdf`, saved.title || 'Product Purchase Order'),
        error: e => this.toast.error(e?.error?.message || 'Could not save or prepare PDF for sharing.'),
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
        next: blob => void this.shareOrDownloadPdf(blob, filename, title || 'Product Purchase Order'),
        error: () => this.toast.error('Could not prepare PDF for sharing.'),
      });
  }

  private async shareOrDownloadPdf(blob: Blob, filename: string, title: string): Promise<void> {
    const file = new File([blob], filename, { type: 'application/pdf' });
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title,
          text: `Product Purchase Order (${filename})`,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    const desktopShare = (globalThis as any)?.desktopShare;
    if (desktopShare && typeof desktopShare.shareFile === 'function') {
      try {
        const buffer = await blob.arrayBuffer();
        const res = await desktopShare.shareFile({
          filename,
          bytes: Array.from(new Uint8Array(buffer)),
        });
        if (res?.ok) {
          this.toast.success(`Saved ${filename} and opened folder for sharing.`);
          return;
        }
      } catch {
        // Fall through to browser download
      }
    }

    this.triggerDownload(blob, filename);
    this.toast.info('PDF downloaded. Attach it in WhatsApp/Email, or open http://127.0.0.1:4200 on the host PC for native Share.');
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
