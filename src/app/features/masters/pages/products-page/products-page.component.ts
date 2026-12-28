import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ProductBarcodeDialogComponent } from '../../components/product-barcode-dialog/product-barcode-dialog.component';
import { ProductDetailsDialogComponent } from '../../components/product-details-dialog/product-details-dialog.component';
import { MasterFormDialogComponent } from '../../components/master-form-dialog/master-form-dialog.component';
import { MasterConfirmDialogComponent } from '../../components/master-confirm-dialog/master-confirm-dialog.component';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, finalize, map, of, Subject, Subscription, switchMap } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { PrintManagerService } from '../../../../core/printing/services/print-manager.service';
import { MastersService } from '../../services/masters.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import {
  MasterColumn,
  MasterField,
  MasterOption,
  MasterUsageResponse,
  PageResponse
} from '../../models/master.model';

interface MasterRecord {
  uuid: string;
  active?: boolean;
  [key: string]: unknown;
}

interface ProductBarcodeResponse {
  productUuid: string;
  productCode: string;
  productName: string;
  partNo?: string | null;
  barcode: string;
  barcodeType: string;
}

interface ProductBarcodeView extends ProductBarcodeResponse {
  imageUrl: string;
}

interface ProductMasterConfig {
  title: string;
  singular: string;
  type: 'products';
  view: string;
  create: string;
  update: string;
  deactivate: string;
  columns: MasterColumn[];
  fields: MasterField[];
}

interface ConfirmDialogState {
  action: 'deactivate' | 'reactivate';
  row: MasterRecord;
  title: string;
  message: string;
  confirmLabel: string;
  usage: MasterUsageResponse | null;
  usageLoading: boolean;
  balanceWarning?: string | null;
}

@Component({
  selector: 'app-products-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    ProductBarcodeDialogComponent,
    ProductDetailsDialogComponent,
    MasterFormDialogComponent,
    MasterConfirmDialogComponent,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './products-page.component.html',
  styleUrl: './products-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProductsPageComponent implements OnInit {
  @Input() embedded = false;

  private readonly router = inject(Router);
  private readonly service = inject(MastersService);
  private readonly authState = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly printManager = inject(PrintManagerService);
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly search$ = new Subject<string>();
  private activeLoadSub?: Subscription;

  readonly config = signal<ProductMasterConfig>(this.buildConfig());
  readonly rows = signal<MasterRecord[]>([]);
  readonly totalElements = signal(0);
  readonly totalPages = signal(0);
  readonly page = signal(0);
  readonly pageSize = 10;
  readonly search = signal('');
  readonly sortBy = signal<string>('id');
  readonly sortDir = signal<'asc' | 'desc'>('desc');
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly showForm = signal(false);
  readonly editingUuid = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly customerDuplicates = signal<never[]>([]);
  readonly barcodeLoading = signal(false);
  readonly selectedBarcode = signal<ProductBarcodeView | null>(null);
  readonly selectedProduct = signal<MasterRecord | null>(null);
  readonly productViewLoading = signal(false);
  readonly confirmDialog = signal<ConfirmDialogState | null>(null);
  readonly confirmSubmitting = signal(false);
  readonly stockByProduct = signal<Record<string, { quantity: number | null; unit: string }>>({});
  readonly categoryOptions = signal<MasterOption[]>([]);
  readonly brandOptions = signal<MasterOption[]>([]);
  readonly taxRateOptions = signal<MasterOption[]>([]);
  readonly historicalCategoryOption = signal<MasterOption | null>(null);
  readonly historicalBrandOption = signal<MasterOption | null>(null);

  readonly fields = computed(() => this.config().fields.map(field => {
    if (field.key === 'categoryId') {
      const options = [...this.categoryOptions()];
      const historical = this.historicalCategoryOption();
      if (historical && !options.some(opt => opt.id === historical.id)) {
        options.unshift(historical);
      }
      return { ...field, options };
    }
    if (field.key === 'brandId') {
      const options = [...this.brandOptions()];
      const historical = this.historicalBrandOption();
      if (historical && !options.some(opt => opt.id === historical.id)) {
        options.unshift(historical);
      }
      return { ...field, options };
    }
    if (field.key === 'taxRateUuid') return { ...field, options: this.taxRateOptions() };
    return field;
  }));

  readonly canCreate = computed(() => this.authState.hasPermission(this.config().create));
  readonly canUpdate = computed(() => this.authState.hasPermission(this.config().update));
  readonly canDeactivate = computed(() => this.authState.hasPermission(this.config().deactivate));

  readonly form = new FormGroup<Record<string, FormControl<any>>>({});

  ngOnInit(): void {
    this.buildForm();
    this.loadProductLookups();

    this.search$.pipe(
      debounceTime(250),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(term => {
      this.search.set(term);
      this.page.set(0);
      this.load();
    });

    this.load();
  }

  private buildConfig(): ProductMasterConfig {
    const commonText = (key: string, label: string, required = false): MasterField =>
      ({ key, label, type: 'text', required, placeholder: `Enter ${label.toLowerCase()}` });
    return {
      type: 'products',
      title: 'Products',
      singular: 'Product',
      view: 'PRODUCTS.VIEW',
      create: 'PRODUCTS.CREATE',
      update: 'PRODUCTS.UPDATE',
      deactivate: 'PRODUCTS.DEACTIVATE',
      columns: [
        { key: 'productCode', label: 'Code' },
        { key: 'partNo', label: 'Part number' },
        { key: 'name', label: 'Product' },
        { key: 'categoryName', label: 'Category' },
        { key: 'brandName', label: 'Brand' },
        { key: 'purchasePrice', label: 'Purchase rate' },
        { key: 'sellingPrice', label: 'MRP' },
        { key: 'purchasePercentage', label: 'Purchase %' },
        { key: 'salesPercentage', label: 'Sales %' },
        { key: 'minimumStock', label: 'Min. stock' },
        { key: 'active', label: 'Status' }
      ],
      fields: [
        { ...commonText('productCode', 'Product code', true), maxLength: 50, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$' },
        { ...commonText('partNo', 'Part number', true), maxLength: 100 },
        {
          ...commonText('name', 'Product name', true), maxLength: 200,
          pattern: '^[a-zA-Z0-9 .,_\\*#@&()/\\-]+$'
        },
        { key: 'description', label: 'Description', type: 'textarea', maxLength: 1000 },
        { key: 'categoryId', label: 'Category', type: 'select', required: true, options: [] },
        { key: 'brandId', label: 'Brand', type: 'select', required: true, options: [] },
        { key: 'purchasePrice', label: 'Purchase price', type: 'number', required: true, min: 0, step: '0.01' },
        { key: 'sellingPrice', label: 'MRP', type: 'number', required: true, min: 0, step: '0.01' },
        { key: 'purchasePercentage', label: 'Purchase Percentage (%)', type: 'number' },
        { key: 'salesPercentage', label: 'Sales Percentage (%)', type: 'number' },
        { key: 'minimumStock', label: 'Minimum stock', type: 'number', required: true, min: 0, step: '0.001' },
        { key: 'unit', label: 'Unit', type: 'select', required: true, options: [] },
        { key: 'taxRateUuid', label: 'GST rate', type: 'select', options: [] },
        { ...commonText('hsnCode', 'HSN code'), maxLength: 20, pattern: '^[0-9A-Za-z]*$' }
      ]
    };
  }

  private buildForm(): void {
    for (const field of this.config().fields) {
      const validators = [];
      if (field.required) validators.push(Validators.required);
      if (field.min !== undefined) validators.push(Validators.min(field.min));
      if (field.maxLength !== undefined) validators.push(Validators.maxLength(field.maxLength));
      if (field.pattern) validators.push(Validators.pattern(field.pattern));
      this.form.addControl(field.key, new FormControl(null, validators));
    }
    const recalculatePercentages = () => {
      const purchase = Number(this.form.get('purchasePrice')?.value ?? 0);
      const mrp = Number(this.form.get('sellingPrice')?.value ?? 0);
      const purchasePct = mrp > 0 ? ((mrp - purchase) / mrp) * 100 : 0;
      const roundedPurchasePct = Number(purchasePct.toFixed(2));
      const roundedSalesPct = Number((roundedPurchasePct / 2).toFixed(2));
      this.form.get('purchasePercentage')?.setValue(roundedPurchasePct, { emitEvent: false });
      this.form.get('salesPercentage')?.setValue(roundedSalesPct, { emitEvent: false });
    };
    this.form.get('purchasePrice')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(recalculatePercentages);
    this.form.get('sellingPrice')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(recalculatePercentages);
    this.form.get('purchasePercentage')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(val => {
      const pct = Number(val ?? 0);
      if (Number.isFinite(pct)) {
        this.form.get('salesPercentage')?.setValue(Number((pct / 2).toFixed(2)), { emitEvent: false });
      }
    });
  }

  private loadProductLookups(): void {
    this.http.get<Array<{ code: string; name: string; symbol: string }>>(`${API_BASE_URL}/api/v1/units/active`).subscribe({
      next: units => {
        const options = (units ?? []).map(unit => ({
          id: unit.code,
          name: `${unit.name} (${unit.symbol})`
        }));
        this.config.update(current => ({
          ...current,
          fields: current.fields.map(field =>
            field.key === 'unit' ? { ...field, options } : field
          )
        }));
      },
      error: () => this.toast.error('Unable to load product units. Check the units master API.', 'Unit options unavailable')
    });
    this.service.lookupActive<{ id: number; name: string }>('categories').subscribe({
      next: categories => this.categoryOptions.set((categories ?? []).map(item => ({ id: item.id, name: item.name }))),
      error: () => this.categoryOptions.set([])
    });
    this.http.get<any[]>(`${API_BASE_URL}/api/v1/tax-rates/current`).subscribe({
      next: rates => {
        const options = (rates ?? []).map(rate => ({
          id: rate.uuid,
          name: `${rate.taxName} (${Number(rate.gstRate).toFixed(2)}%)`
        }));
        this.taxRateOptions.set(options);
        const defaultRate = options.find(option => option.name.includes('18.00%'));
        if (defaultRate && !this.form.get('taxRateUuid')?.value) {
          this.form.get('taxRateUuid')?.setValue(defaultRate.id);
        }
      },
      error: () => this.taxRateOptions.set([])
    });
    this.service.lookupActive<{ id: number; name: string }>('brands').subscribe({
      next: brands => this.brandOptions.set((brands ?? []).map(item => ({ id: item.id, name: item.name }))),
      error: () => this.brandOptions.set([])
    });
  }

  load(): void {
    this.activeLoadSub?.unsubscribe();
    this.loading.set(true);
    this.loadError.set(null);
    this.activeLoadSub = this.service.list<MasterRecord>(
      'products',
      this.page(),
      this.pageSize,
      this.search().trim(),
      {
        sortBy: this.sortBy(),
        sortDir: this.sortDir()
      }
    ).pipe(
      finalize(() => this.loading.set(false))
    ).subscribe({
      next: response => this.applyPage(response),
      error: () => {
        this.loadError.set('Unable to load products. Please refresh and try again.');
      }
    });
  }

  private applyPage(response: PageResponse<MasterRecord>): void {
    const content = response.content ?? [];
    this.rows.set(content);
    const stockMap: Record<string, { quantity: number | null; unit: string }> = {};
    let missingQty = false;
    for (const row of content) {
      if (!row.uuid) continue;
      const qtyVal = row['qty'] ?? row['quantity'];
      if (qtyVal !== undefined && qtyVal !== null) {
        stockMap[row.uuid] = {
          quantity: Number(qtyVal),
          unit: String(row['unit'] || 'unit')
        };
      } else {
        missingQty = true;
      }
    }
    this.stockByProduct.set(stockMap);
    if (missingQty && content.length > 0) {
      this.service.inventoryStockPaged(200).pipe(
        catchError(() => of({ content: [] as Array<{ productUuid: string; quantity: number; unit: string }> }))
      ).subscribe(stockPage => {
        const merged: Record<string, { quantity: number | null; unit: string }> = { ...this.stockByProduct() };
        for (const item of stockPage.content ?? []) {
          if (item.productUuid) {
            merged[item.productUuid] = {
              quantity: Number(item.quantity ?? 0),
              unit: String(item.unit || 'unit')
            };
          }
        }
        for (const row of content) {
          if (row.uuid && !merged[row.uuid]) {
            merged[row.uuid] = { quantity: null, unit: String(row['unit'] || 'unit') };
          }
        }
        this.stockByProduct.set(merged);
      });
    }
    this.totalElements.set(response.totalElements ?? 0);
    this.totalPages.set(response.totalPages ?? 0);
  }

  availableStock(row: MasterRecord): string {
    const stock = this.stockByProduct()[row.uuid];
    if (stock) {
      return stock.quantity === null ? 'Unavailable' : `${stock.quantity} ${stock.unit}`;
    }
    const qtyVal = row['qty'] ?? row['quantity'];
    if (qtyVal !== undefined && qtyVal !== null) {
      return `${Number(qtyVal)} ${String(row['unit'] || 'unit')}`;
    }
    return 'Unavailable';
  }

  onSearch(value: string): void {
    this.search$.next(value);
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.load();
  }

  openProductView(row: MasterRecord): void {
    if (!row.uuid || this.productViewLoading()) return;
    this.productViewLoading.set(true);
    this.service.get<MasterRecord>('products', row.uuid).pipe(
      finalize(() => this.productViewLoading.set(false))
    ).subscribe({
      next: product => {
        this.service.inventoryStock(row.uuid).pipe(
          catchError(() => of(null))
        ).subscribe(stock => this.selectedProduct.set({
          ...product,
          quantity: stock?.quantity ?? null,
          stockUnit: stock?.unit ?? product['unit'] ?? 'unit'
        }));
      },
      error: () => this.toast.error('Unable to load product details.', 'Product unavailable')
    });
  }

  closeProductView(): void { this.selectedProduct.set(null); }

  openBarcode(row: MasterRecord): void {
    if (!row.uuid || this.barcodeLoading()) return;
    this.clearBarcodeImage();
    this.barcodeLoading.set(true);
    this.service.getBarcode<ProductBarcodeResponse>(row.uuid).pipe(
      switchMap(details => this.service.getBarcodeImage(row.uuid as string).pipe(
        map(image => ({ ...details, imageUrl: URL.createObjectURL(image) }))
      )),
      finalize(() => this.barcodeLoading.set(false))
    ).subscribe({
      next: barcode => this.selectedBarcode.set({
        ...barcode,
        partNo: typeof row['partNo'] === 'string' ? row['partNo'] : null
      }),
      error: () => this.toast.error('The barcode could not be loaded. Please try again.', 'Barcode unavailable')
    });
  }

  closeBarcode(): void {
    this.clearBarcodeImage();
  }

  private clearBarcodeImage(): void {
    const current = this.selectedBarcode();
    if (current?.imageUrl) URL.revokeObjectURL(current.imageUrl);
    this.selectedBarcode.set(null);
  }

  downloadBarcode(): void {
    const barcode = this.selectedBarcode();
    if (!barcode) return;
    this.service.downloadBarcode(barcode.productUuid).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${barcode.productCode}-barcode.png`;
        anchor.click();
        URL.revokeObjectURL(url);
        this.toast.success('Barcode image downloaded.', 'Download complete');
      },
      error: () => this.toast.error('Barcode download failed. Please try again.', 'Download failed')
    });
  }

  printBarcode(): void {
    const barcode = this.selectedBarcode();
    if (!barcode) return;
    const printableImageUrl = this.inlineBarcodeImageDataUrl() || barcode.imageUrl;
    const safeName = this.escapeHtml(barcode.productName);
    const safeCode = this.escapeHtml(barcode.productCode);
    const safePart = barcode.partNo ? this.escapeHtml(barcode.partNo) : '';
    const safeValue = this.escapeHtml(barcode.barcode);
    const labelBody = `
      <div class="product-barcode-label" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5mm;width:100%;height:100%;min-width:0;min-height:0;margin:0;padding:0;color:#172033;text-align:center;overflow:hidden;">
        <div class="label-product-name" style="width:100%;font-size:7px;font-weight:700;line-height:1.05;overflow-wrap:anywhere;word-break:break-word;">${safeName}</div>
        <div class="label-product-identifiers" style="width:100%;font-size:6px;font-weight:600;line-height:1.05;overflow-wrap:anywhere;word-break:break-word;">${safeCode}${safePart ? ' · ' + safePart : ''}</div>
        <img class="label-barcode-image" src="${printableImageUrl}" alt="Product barcode" style="display:block;width:auto;max-width:82%;height:auto;max-height:11mm;object-fit:contain;margin:0 auto;" />
        <div class="label-barcode-value" style="width:100%;font-size:6px;line-height:1.05;color:#475569;overflow-wrap:anywhere;">${safeValue}</div>
      </div>
    `;
    this.closeBarcode();
    void this.printManager.print({
      documentType: 'PRODUCT_BARCODE_LABEL',
      documentId: barcode.productUuid,
      documentNumber: barcode.productCode,
      documentTitle: `${barcode.productCode} Barcode Label`,
      htmlContent: labelBody,
      labelData: {
        productName: barcode.productName,
        productCode: barcode.productCode,
        partNumber: barcode.partNo ?? undefined,
        barcodeValue: barcode.barcode,
        barcodeImageDataUrl: printableImageUrl
      }
    });
  }

  private inlineBarcodeImageDataUrl(): string | null {
    try {
      const img = document.querySelector('.barcode-preview img') as HTMLImageElement | null;
      if (!img || !img.complete || img.naturalWidth === 0) return null;
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0);
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => {
      switch (character) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        case "'": return '&#39;';
        default: return character;
      }
    });
  }

  navigateToProductCreate(): void {
    if (this.canCreate()) this.router.navigate(['/masters/products/new']);
  }

  openCreate(): void {
    if (!this.canCreate()) return;
    this.editingUuid.set(null);
    this.historicalCategoryOption.set(null);
    this.historicalBrandOption.set(null);
    this.form.reset();
    const defaultRate = this.taxRateOptions().find(option => option.name.includes('18.00%'));
    this.form.patchValue({ taxRateUuid: defaultRate?.id ?? null, hsnCode: null, purchasePercentage: 0, salesPercentage: 0 });
    this.showForm.set(true);
  }

  openEdit(row: MasterRecord): void {
    if (!this.canUpdate() || !row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot edit record');
      return;
    }
    this.editingUuid.set(row.uuid);
    this.historicalCategoryOption.set(null);
    this.historicalBrandOption.set(null);

    const catId = row['categoryId'] as number | string | undefined;
    const catName = row['categoryName'] as string | undefined;
    if (catId != null && !this.categoryOptions().some(opt => opt.id === catId)) {
      this.historicalCategoryOption.set({ id: catId, name: `${catName ?? 'Category'} (Inactive)` });
    }
    const brandId = row['brandId'] as number | string | undefined;
    const brandName = row['brandName'] as string | undefined;
    if (brandId != null && !this.brandOptions().some(opt => opt.id === brandId)) {
      this.historicalBrandOption.set({ id: brandId, name: `${brandName ?? 'Brand'} (Inactive)` });
    }

    this.form.reset();
    const values: Record<string, unknown> = {};
    for (const field of this.config().fields) values[field.key] = row[field.key] ?? null;
    this.form.patchValue(values, { emitEvent: false });
    this.showForm.set(true);
  }

  closeForm(): void {
    if (this.submitting()) return;
    this.showForm.set(false);
    this.historicalCategoryOption.set(null);
    this.historicalBrandOption.set(null);
    this.form.reset();
  }

  save(): void {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    const payload = this.form.getRawValue();
    if (this.editingUuid()) {
      delete payload['taxRateUuid'];
      delete payload['hsnCode'];
    }
    this.submitting.set(true);
    const uuid = this.editingUuid();
    const request = uuid
      ? this.service.update<MasterRecord>('products', uuid, payload)
      : this.service.create<MasterRecord>('products', payload);

    request.pipe(finalize(() => this.submitting.set(false))).subscribe({
      next: () => {
        this.showForm.set(false);
        this.toast.success(`Product ${uuid ? 'updated' : 'created'} successfully.`, 'Product saved');
        this.load();
      }
    });
  }

  dismissDuplicateWarning(): void {}
  confirmDuplicateSave(): void {}

  deactivate(row: MasterRecord): void {
    if (!this.canDeactivate()) return;
    if (!row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot deactivate record');
      return;
    }
    const displayName = String(row['name'] ?? '');
    this.confirmDialog.set({
      action: 'deactivate',
      row,
      title: `Deactivate product "${displayName}"?`,
      message: 'Are you sure you want to deactivate this product?',
      confirmLabel: 'Deactivate Product',
      usage: null,
      usageLoading: false,
      balanceWarning: null
    });
  }

  closeConfirmDialog(): void {
    if (this.confirmSubmitting()) return;
    this.confirmDialog.set(null);
  }

  executeConfirmAction(): void {
    const dialog = this.confirmDialog();
    if (!dialog || this.confirmSubmitting() || !dialog.row.uuid) return;
    this.confirmSubmitting.set(true);

    this.service.deactivate('products', dialog.row.uuid)
      .pipe(finalize(() => this.confirmSubmitting.set(false)))
      .subscribe({
        next: () => {
          this.confirmDialog.set(null);
          this.toast.success('Product deactivated successfully.', 'Product updated');
          this.load();
        }
      });
  }

  formatTimestamp(value: unknown): string {
    if (!value) return '—';
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  formatCurrency(value: unknown): string {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0));
  }

  display(row: MasterRecord, key: string): string {
    const value = row[key];
    if (key === 'active') return value === true ? 'Active' : 'Inactive';
    if (value === null || value === undefined || value === '') return '—';
    if (['purchasePrice', 'sellingPrice'].includes(key)) {
      return this.formatCurrency(value);
    }
    return String(value);
  }

  trackByUuid(index: number, row: MasterRecord): string { return row.uuid || String(row['id'] ?? index); }
}
