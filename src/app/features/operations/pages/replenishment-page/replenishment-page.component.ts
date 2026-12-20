import { CommonModule, DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { debounceTime, finalize, Subject } from 'rxjs';
import { PermissionService } from '../../../../core/auth/services/permission.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import {
  AvailabilityHistoryItem,
  GoodsReceipt,
  OpenPurchaseOrder,
  ReplenishmentDashboard,
  ReplenishmentItem,
  SupplierEnquiry,
  SupplierEnquiryItem,
  UnavailableProduct,
} from './replenishment.model';
import { ReplenishmentService } from './replenishment.service';

interface ProductSearchResult {
  uuid: string;
  productCode: string;
  partNo: string;
  name: string;
  brandName?: string;
  unit?: string;
  qty?: number;
  minimumStock?: number;
}

interface SupplierSummary {
  id: number;
  uuid: string;
  supplierName: string;
  phone?: string;
  email?: string;
}

interface ReceivingLineDraft {
  purchaseProductId: number;
  productName: string;
  productCode: string;
  partNo: string;
  orderedQty: number;
  alreadyReceivedQty: number;
  remainingQty: number;
  receivedQty: number;
  damagedQty: number;
  rejectedQty: number;
  purchaseRate: number;
  remarks: string;
}

type ReplenishmentTab = 'dashboard' | 'workspace' | 'enquiries' | 'unavailable' | 'receiving';

@Component({
  selector: 'app-replenishment-page',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, AppIconComponent],
  templateUrl: './replenishment-page.component.html',
  styleUrl: './replenishment-page.component.scss',
})
export class ReplenishmentPageComponent implements OnInit {
  private readonly service = inject(ReplenishmentService);
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(PermissionService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly activeTab = signal<ReplenishmentTab>('dashboard');
  readonly loading = signal(false);
  readonly busy = signal(false);

  // Dashboard
  readonly dashboard = signal<ReplenishmentDashboard | null>(null);

  // Workspace
  readonly items = signal<ReplenishmentItem[]>([]);
  readonly totalItems = signal(0);
  readonly itemPage = signal(0);
  readonly itemTotalPages = signal(0);
  readonly itemSearch = signal('');
  readonly itemSourceFilter = signal('');
  readonly itemSupplierFilter = signal<number | null>(null);
  readonly itemSortBy = signal('productName');
  readonly itemSortDir = signal<'asc' | 'desc'>('asc');
  readonly selectedItemUuids = signal<Record<string, boolean>>({});
  readonly groupBySupplier = signal(false);

  // Manual product search (unrestricted to low stock)
  readonly productQuery = signal('');
  readonly productResults = signal<ProductSearchResult[]>([]);
  readonly searchingProducts = signal(false);
  private readonly productSearch$ = new Subject<string>();

  // Suppliers master
  readonly suppliers = signal<SupplierSummary[]>([]);

  // Generate enquiry options
  readonly enquiryFollowUpDate = signal('');
  readonly enquiryRemarks = signal('');

  // Enquiries
  readonly enquiries = signal<SupplierEnquiry[]>([]);
  readonly enquiryPage = signal(0);
  readonly enquiryTotalPages = signal(0);
  readonly enquiryStatusFilter = signal('');
  readonly enquirySearch = signal('');
  readonly selectedEnquiry = signal<SupplierEnquiry | null>(null);

  // Item availability modal
  readonly editingEnquiryItem = signal<SupplierEnquiryItem | null>(null);
  readonly availStatus = signal('TEMPORARILY_UNAVAILABLE');
  readonly availQty = signal<number | null>(null);
  readonly availExpectedDate = signal('');
  readonly availAltSupplierId = signal<number | null>(null);
  readonly availReason = signal('');
  readonly availFollowUpDate = signal('');
  readonly availRemarks = signal('');

  // Unavailable products
  readonly unavailable = signal<UnavailableProduct[]>([]);
  readonly unavailablePage = signal(0);
  readonly unavailableTotalPages = signal(0);
  readonly unavailableStatusFilter = signal('');
  readonly unavailableSupplierFilter = signal<number | null>(null);
  readonly unavailableSearch = signal('');
  readonly showUnavailableModal = signal(false);
  readonly unavailProductUuid = signal('');
  readonly unavailSupplierId = signal<number | null>(null);
  readonly unavailStatus = signal('TEMPORARILY_UNAVAILABLE');
  readonly unavailReason = signal('');
  readonly unavailExpectedDate = signal('');
  readonly unavailAltSupplierId = signal<number | null>(null);
  readonly unavailFollowUpDate = signal('');
  readonly unavailRemarks = signal('');
  readonly editingUnavailable = signal<UnavailableProduct | null>(null);
  readonly historyItems = signal<AvailabilityHistoryItem[]>([]);
  readonly showHistoryModal = signal(false);

  // Goods receiving
  readonly receivingSupplierId = signal<number | null>(null);
  readonly openPurchases = signal<OpenPurchaseOrder[]>([]);
  readonly selectedPurchaseUuid = signal('');
  readonly receivingInvoiceNo = signal('');
  readonly receivingDate = signal(new Date().toISOString().slice(0, 10));
  readonly receivingNotes = signal('');
  readonly receivingLines = signal<ReceivingLineDraft[]>([]);
  readonly recentReceipts = signal<GoodsReceipt[]>([]);

  readonly canReceivePurchases = computed(() => this.permissions.hasPermission('PURCHASES.RECEIVE'));

  readonly groupedItems = computed(() => {
    const groups = new Map<string, { supplierName: string; items: ReplenishmentItem[] }>();
    for (const item of this.items()) {
      const key = item.preferredSupplierId ? String(item.preferredSupplierId) : 'UNASSIGNED';
      const label = item.preferredSupplierName || 'Unassigned Supplier';
      if (!groups.has(key)) {
        groups.set(key, { supplierName: label, items: [] });
      }
      groups.get(key)!.items.push(item);
    }
    return Array.from(groups.values());
  });

  readonly selectedCount = computed(
    () => Object.values(this.selectedItemUuids()).filter(Boolean).length
  );

  ngOnInit(): void {
    this.loadDashboard();
    this.loadSuppliers();
    this.loadItems();

    this.productSearch$
      .pipe(debounceTime(280), takeUntilDestroyed(this.destroyRef))
      .subscribe(term => this.fetchProductSearch(term));
  }

  switchTab(tab: ReplenishmentTab): void {
    this.activeTab.set(tab);
    if (tab === 'dashboard') this.loadDashboard();
    if (tab === 'workspace') this.loadItems();
    if (tab === 'enquiries') this.loadEnquiries();
    if (tab === 'unavailable') this.loadUnavailable();
    if (tab === 'receiving') {
      this.loadOpenPurchases();
      this.loadRecentReceipts();
    }
  }

  loadDashboard(): void {
    this.service.getDashboard().subscribe({
      next: res => this.dashboard.set(res),
      error: () => this.toast.error('Could not load replenishment dashboard.'),
    });
  }

  loadSuppliers(): void {
    const params = new HttpParams().set('page', '0').set('size', '200');
    this.http.get<{ content?: SupplierSummary[] }>(`${API_BASE_URL}/api/v1/suppliers/paged`, { params })
      .subscribe({
        next: res => this.suppliers.set(res.content ?? []),
        error: () => {},
      });
  }

  loadItems(): void {
    this.loading.set(true);
    this.service
      .listItems({
        search: this.itemSearch(),
        sourceType: this.itemSourceFilter(),
        supplierId: this.itemSupplierFilter(),
        sortBy: this.itemSortBy(),
        sortDir: this.itemSortDir(),
        page: this.itemPage(),
        size: 20,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          this.items.set(res.content ?? []);
          this.totalItems.set(res.totalElements ?? 0);
          this.itemTotalPages.set(res.totalPages ?? 0);
        },
        error: () => this.toast.error('Could not load replenishment list.'),
      });
  }

  onProductSearchInput(value: string): void {
    this.productQuery.set(value);
    if (value.trim().length < 2) {
      this.productResults.set([]);
      return;
    }
    this.productSearch$.next(value.trim());
  }

  private fetchProductSearch(term: string): void {
    this.searchingProducts.set(true);
    const params = new HttpParams().set('q', term).set('limit', '15');
    this.http
      .get<ProductSearchResult[] | { items?: ProductSearchResult[] }>(`${API_BASE_URL}/api/v1/products/search`, { params })
      .pipe(finalize(() => this.searchingProducts.set(false)))
      .subscribe({
        next: res => {
          const list = Array.isArray(res) ? res : (res?.items ?? []);
          this.productResults.set(list);
        },
        error: () => this.productResults.set([]),
      });
  }

  addLowStockAll(): void {
    this.busy.set(true);
    this.service
      .addLowStock([], true)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: res => {
          this.toast.success(`Added ${res.added} low-stock product(s) to replenishment.`);
          this.loadItems();
          this.loadDashboard();
        },
        error: () => this.toast.error('Could not load low-stock products.'),
      });
  }

  addProductToWorkspace(product: ProductSearchResult): void {
    this.busy.set(true);
    this.service
      .addManualProduct({ productUuid: product.uuid, sourceType: 'MANUAL_SEARCH' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          this.toast.success(`Added ${product.name} to replenishment list.`);
          this.productQuery.set('');
          this.productResults.set([]);
          this.loadItems();
          this.loadDashboard();
        },
        error: e => this.toast.error(e?.error?.message || 'Product is already in the replenishment list.'),
      });
  }

  updateItemQty(item: ReplenishmentItem, qtyRaw: string | number): void {
    const qty = Math.max(1, Number(qtyRaw || 1));
    this.service.updateItem(item.uuid, { requestedQty: qty }).subscribe({
      next: updated => {
        this.items.set(this.items().map(i => (i.uuid === item.uuid ? updated : i)));
      },
      error: () => this.toast.error('Could not update requested quantity.'),
    });
  }

  updateItemSupplier(item: ReplenishmentItem, supplierIdRaw: string): void {
    const clear = !supplierIdRaw;
    const supplierId = supplierIdRaw ? Number(supplierIdRaw) : null;
    this.service.updateItem(item.uuid, { supplierId, clearSupplier: clear }).subscribe({
      next: updated => {
        this.items.set(this.items().map(i => (i.uuid === item.uuid ? updated : i)));
      },
      error: () => this.toast.error('Could not update supplier assignment.'),
    });
  }

  updateItemRemarks(item: ReplenishmentItem, remarks: string): void {
    this.service.updateItem(item.uuid, { remarks }).subscribe({
      next: updated => {
        this.items.set(this.items().map(i => (i.uuid === item.uuid ? updated : i)));
      },
      error: () => this.toast.error('Could not update remarks.'),
    });
  }

  removeItem(item: ReplenishmentItem): void {
    this.service.deleteItem(item.uuid).subscribe({
      next: () => {
        this.toast.success('Product removed from replenishment list.');
        this.loadItems();
        this.loadDashboard();
      },
      error: () => this.toast.error('Could not remove product.'),
    });
  }

  toggleSelectAll(checked: boolean): void {
    if (!checked) {
      this.selectedItemUuids.set({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of this.items()) {
      next[item.uuid] = true;
    }
    this.selectedItemUuids.set(next);
  }

  toggleSelectItem(uuid: string): void {
    const next = { ...this.selectedItemUuids() };
    if (next[uuid]) delete next[uuid];
    else next[uuid] = true;
    this.selectedItemUuids.set(next);
  }

  bulkRemoveSelected(): void {
    const uuids = Object.entries(this.selectedItemUuids())
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (!uuids.length) return;
    this.busy.set(true);
    this.service
      .bulkDelete(uuids)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: res => {
          this.toast.success(`Removed ${res.deleted} item(s).`);
          this.selectedItemUuids.set({});
          this.loadItems();
          this.loadDashboard();
        },
        error: () => this.toast.error('Bulk removal failed.'),
      });
  }

  generateEnquiries(): void {
    const selected = Object.entries(this.selectedItemUuids())
      .filter(([, v]) => v)
      .map(([k]) => k);
    this.busy.set(true);
    this.service
      .generateEnquiries({
        itemUuids: selected,
        followUpDate: this.enquiryFollowUpDate() || null,
        remarks: this.enquiryRemarks().trim() || undefined,
      })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: created => {
          this.toast.success(`Generated ${created.length} supplier-wise purchase enquiry document(s).`);
          this.selectedItemUuids.set({});
          this.switchTab('enquiries');
        },
        error: e => this.toast.error(e?.error?.message || 'Could not generate enquiries.'),
      });
  }

  loadEnquiries(): void {
    this.loading.set(true);
    this.service
      .listEnquiries({
        status: this.enquiryStatusFilter(),
        search: this.enquirySearch(),
        page: this.enquiryPage(),
        size: 20,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          this.enquiries.set(res.content ?? []);
          this.enquiryTotalPages.set(res.totalPages ?? 0);
        },
        error: () => this.toast.error('Could not load supplier enquiries.'),
      });
  }

  downloadPdf(enq: SupplierEnquiry): void {
    this.busy.set(true);
    this.service
      .downloadEnquiryPdf(enq.uuid)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => {
          const filename = enq.pdfFilename || `${enq.enquiryNumber}.pdf`;
          this.service.triggerDownload(blob, filename);
          this.toast.success(`Downloaded ${filename}`);
        },
        error: () => this.toast.error('Could not generate enquiry PDF.'),
      });
  }

  shareEnquiryPdf(enq: SupplierEnquiry): void {
    this.busy.set(true);
    this.service
      .downloadEnquiryPdf(enq.uuid)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: async blob => {
          const filename = enq.pdfFilename || `${enq.enquiryNumber}.pdf`;
          const outcome = await this.service.shareOrDownloadPdf(
            blob,
            filename,
            `Purchase Enquiry ${enq.enquiryNumber}`,
            `Purchase Enquiry ${enq.enquiryNumber} for ${enq.supplierName || 'Supplier'}`
          );
          if (outcome === 'shared') {
            this.service
              .updateEnquiryStatus(enq.uuid, { status: 'SHARED' })
              .subscribe({ next: () => this.loadEnquiries() });
            this.toast.success('Enquiry PDF shared via system share sheet.');
          } else if (outcome === 'downloaded') {
            this.toast.info('Native file sharing is unavailable on this device. PDF downloaded instead.');
          } else {
            this.toast.info('Share cancelled.');
          }
        },
        error: () => this.toast.error('Could not prepare enquiry PDF for sharing.'),
      });
  }

  updateEnquiryStatus(enq: SupplierEnquiry, status: string): void {
    this.service.updateEnquiryStatus(enq.uuid, { status }).subscribe({
      next: updated => {
        this.toast.success(`Enquiry ${enq.enquiryNumber} updated to ${status}.`);
        this.enquiries.set(this.enquiries().map(e => (e.uuid === enq.uuid ? updated : e)));
        if (this.selectedEnquiry()?.uuid === enq.uuid) this.selectedEnquiry.set(updated);
      },
      error: () => this.toast.error('Could not update enquiry status.'),
    });
  }

  openAvailabilityEditor(item: SupplierEnquiryItem): void {
    this.editingEnquiryItem.set(item);
    this.availStatus.set(item.availabilityStatus || 'TEMPORARILY_UNAVAILABLE');
    this.availQty.set(item.availableQty ?? null);
    this.availExpectedDate.set(item.expectedRestockDate || '');
    this.availAltSupplierId.set(item.alternativeSupplierId ?? null);
    this.availReason.set('');
    this.availFollowUpDate.set('');
    this.availRemarks.set(item.remarks || '');
  }

  saveItemAvailability(): void {
    const enq = this.selectedEnquiry();
    const item = this.editingEnquiryItem();
    if (!enq || !item) return;
    this.busy.set(true);
    this.service
      .updateItemAvailability(enq.uuid, item.uuid, {
        availabilityStatus: this.availStatus(),
        availableQty: this.availQty(),
        expectedRestockDate: this.availExpectedDate() || null,
        alternativeSupplierId: this.availAltSupplierId(),
        unavailabilityReason: this.availReason().trim() || undefined,
        nextFollowUpDate: this.availFollowUpDate() || null,
        remarks: this.availRemarks().trim() || undefined,
      })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: updated => {
          this.selectedEnquiry.set(updated);
          this.editingEnquiryItem.set(null);
          this.toast.success('Supplier product availability updated.');
          this.loadEnquiries();
          this.loadDashboard();
        },
        error: () => this.toast.error('Could not update item availability.'),
      });
  }

  loadUnavailable(): void {
    this.loading.set(true);
    this.service
      .listUnavailable({
        status: this.unavailableStatusFilter(),
        supplierId: this.unavailableSupplierFilter(),
        search: this.unavailableSearch(),
        page: this.unavailablePage(),
        size: 20,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          this.unavailable.set(res.content ?? []);
          this.unavailableTotalPages.set(res.totalPages ?? 0);
        },
        error: () => this.toast.error('Could not load unavailable products.'),
      });
  }

  openAddUnavailableModal(): void {
    this.editingUnavailable.set(null);
    this.unavailProductUuid.set('');
    this.unavailSupplierId.set(null);
    this.unavailStatus.set('TEMPORARILY_UNAVAILABLE');
    this.unavailReason.set('');
    this.unavailExpectedDate.set('');
    this.unavailAltSupplierId.set(null);
    this.unavailFollowUpDate.set('');
    this.unavailRemarks.set('');
    this.showUnavailableModal.set(true);
  }

  openEditUnavailableModal(row: UnavailableProduct): void {
    this.editingUnavailable.set(row);
    this.unavailProductUuid.set(row.productUuid);
    this.unavailSupplierId.set(row.supplierId ?? null);
    this.unavailStatus.set(row.availabilityStatus);
    this.unavailReason.set(row.unavailabilityReason || '');
    this.unavailExpectedDate.set(row.expectedAvailabilityDate || '');
    this.unavailAltSupplierId.set(row.alternativeSupplierId ?? null);
    this.unavailFollowUpDate.set(row.nextFollowUpDate || '');
    this.unavailRemarks.set(row.remarks || '');
    this.showUnavailableModal.set(true);
  }

  saveUnavailableModal(): void {
    const editing = this.editingUnavailable();
    this.busy.set(true);
    if (editing) {
      this.service
        .updateUnavailable(editing.uuid, {
          availabilityStatus: this.unavailStatus(),
          unavailabilityReason: this.unavailReason().trim() || undefined,
          expectedAvailabilityDate: this.unavailExpectedDate() || null,
          alternativeSupplierId: this.unavailAltSupplierId(),
          nextFollowUpDate: this.unavailFollowUpDate() || null,
          remarks: this.unavailRemarks().trim() || undefined,
        })
        .pipe(finalize(() => this.busy.set(false)))
        .subscribe({
          next: () => {
            this.showUnavailableModal.set(false);
            this.toast.success('Unavailable product updated.');
            this.loadUnavailable();
            this.loadDashboard();
          },
          error: () => this.toast.error('Could not update unavailable product.'),
        });
      return;
    }
    if (!this.unavailProductUuid()) {
      this.busy.set(false);
      this.toast.error('Search and select a product first.');
      return;
    }
    this.service
      .createUnavailable({
        productUuid: this.unavailProductUuid(),
        supplierId: this.unavailSupplierId(),
        availabilityStatus: this.unavailStatus(),
        unavailabilityReason: this.unavailReason().trim() || undefined,
        expectedAvailabilityDate: this.unavailExpectedDate() || null,
        alternativeSupplierId: this.unavailAltSupplierId(),
        nextFollowUpDate: this.unavailFollowUpDate() || null,
        remarks: this.unavailRemarks().trim() || undefined,
      })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          this.showUnavailableModal.set(false);
          this.toast.success('Unavailable product recorded.');
          this.loadUnavailable();
          this.loadDashboard();
        },
        error: () => this.toast.error('Could not record unavailable product.'),
      });
  }

  restoreUnavailable(row: UnavailableProduct): void {
    this.service.restoreUnavailable(row.uuid).subscribe({
      next: () => {
        this.toast.success(`${row.productName} restored to replenishment list.`);
        this.loadUnavailable();
        this.loadDashboard();
      },
      error: () => this.toast.error('Could not restore product.'),
    });
  }

  viewUnavailableHistory(row: UnavailableProduct): void {
    this.service.getAvailabilityHistory(row.uuid).subscribe({
      next: list => {
        this.historyItems.set(list);
        this.showHistoryModal.set(true);
      },
      error: () => this.toast.error('Could not load availability history.'),
    });
  }

  loadOpenPurchases(): void {
    this.service.listOpenPurchases(this.receivingSupplierId()).subscribe({
      next: list => this.openPurchases.set(list),
      error: () => this.toast.error('Could not load open purchase orders.'),
    });
  }

  selectPurchaseOrder(uuid: string): void {
    this.selectedPurchaseUuid.set(uuid);
    const po = this.openPurchases().find(p => p.purchaseUuid === uuid);
    if (!po) {
      this.receivingLines.set([]);
      return;
    }
    this.receivingInvoiceNo.set(po.supplierInvoiceNo || '');
    this.receivingLines.set(
      po.lines.map(l => ({
        purchaseProductId: l.purchaseProductId,
        productName: l.productName,
        productCode: l.productCode,
        partNo: l.partNo,
        orderedQty: Number(l.orderedQty),
        alreadyReceivedQty: Number(l.alreadyReceivedQty),
        remainingQty: Number(l.remainingQty),
        receivedQty: Number(l.remainingQty),
        damagedQty: 0,
        rejectedQty: 0,
        purchaseRate: Number(l.purchaseRate),
        remarks: '',
      }))
    );
  }

  confirmGoodsReceipt(): void {
    if (!this.selectedPurchaseUuid() || !this.receivingInvoiceNo().trim()) {
      this.toast.error('Select a Purchase Order and enter Supplier Invoice No.');
      return;
    }
    this.busy.set(true);
    this.service
      .receiveGoods({
        purchaseUuid: this.selectedPurchaseUuid(),
        supplierInvoiceNo: this.receivingInvoiceNo().trim(),
        receivedDate: this.receivingDate(),
        notes: this.receivingNotes().trim() || undefined,
        lines: this.receivingLines().map(l => ({
          purchaseProductId: l.purchaseProductId,
          receivedQty: Number(l.receivedQty || 0),
          damagedQty: Number(l.damagedQty || 0),
          rejectedQty: Number(l.rejectedQty || 0),
          purchaseRate: Number(l.purchaseRate || 0),
          remarks: l.remarks || undefined,
        })),
      })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: grn => {
          this.toast.success(`Goods receipt ${grn.receiptNumber} confirmed and stock updated.`);
          this.selectedPurchaseUuid.set('');
          this.receivingLines.set([]);
          this.receivingNotes.set('');
          this.loadOpenPurchases();
          this.loadRecentReceipts();
          this.loadDashboard();
        },
        error: e => this.toast.error(e?.error?.message || 'Goods receipt could not be confirmed.'),
      });
  }

  loadRecentReceipts(): void {
    this.service.listRecentReceipts().subscribe({
      next: list => this.recentReceipts.set(list),
      error: () => {},
    });
  }

  goToDirectAdjustment(): void {
    this.router.navigate(['/operations/inventory']);
  }
}
