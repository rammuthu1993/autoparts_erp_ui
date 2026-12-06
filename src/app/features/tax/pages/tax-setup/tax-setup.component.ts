import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient, HttpParams } from '@angular/common/http';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { debounceTime, distinctUntilChanged, finalize, Subject } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

type TaxTab = 'rates' | 'products' | 'bulk';
type PeriodStatusFilter = 'ALL' | 'CURRENT' | 'UPCOMING' | 'EXPIRED' | 'INACTIVE';

export interface TaxRate {
  uuid: string;
  taxName: string;
  gstRate: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
  periodStatus?: string;
  changeReason?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TaxSummary {
  currentRatesCount: number;
  upcomingRatesCount: number;
  expiredRatesCount: number;
  inactiveRatesCount: number;
  productsWithCurrentMapping: number;
  productsMissingMapping: number;
  productsWithUpcomingMapping: number;
}

export interface ProductOption {
  uuid: string;
  productCode: string;
  partNo?: string;
  name: string;
  categoryName?: string;
  brandName?: string;
  taxName?: string;
  gstRate?: number;
  hsnCode?: string;
  active: boolean;
}

export interface ProductTaxMapping {
  uuid: string;
  productUuid: string;
  productCode: string;
  productName: string;
  taxRateUuid: string;
  taxName: string;
  gstRate?: number;
  cgstRate?: number;
  sgstRate?: number;
  igstRate?: number;
  hsnCode: string | null;
  hsnDescription?: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  periodStatus?: string;
  changeReason?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface BulkAssignItemResult {
  productUuid: string;
  productCode: string | null;
  productName: string | null;
  success: boolean;
  actionTaken: string;
  message: string;
  mappingUuid: string | null;
}

export interface BulkAssignResponse {
  totalRequested: number;
  succeeded: number;
  failed: number;
  results: BulkAssignItemResult[];
}

@Component({
  selector: 'app-tax-setup',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppFormValidationDirective, SkeletonComponent, AppIconComponent, AppTooltipDirective],
  templateUrl: './tax-setup.component.html',
  styleUrl: './tax-setup.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TaxSetupComponent {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  private readonly rateSearch$ = new Subject<string>();
  private readonly productSearch$ = new Subject<string>();

  readonly activeTab = signal<TaxTab>('rates');
  readonly saving = signal(false);

  // Summary state
  readonly summary = signal<TaxSummary | null>(null);
  readonly summaryLoading = signal(false);

  // Rates state
  readonly ratesLoading = signal(false);
  readonly ratesError = signal<string | null>(null);
  readonly search = signal('');
  readonly rateGstFilter = signal('');
  readonly ratePeriodFilter = signal<PeriodStatusFilter>('ALL');
  readonly rateEffectiveOn = signal('');
  readonly rateSortBy = signal<'taxName' | 'gstRate' | 'effectiveFrom' | 'effectiveTo'>('effectiveFrom');
  readonly rateSortDir = signal<'asc' | 'desc'>('desc');
  readonly page = signal(0);
  readonly size = 20;
  readonly totalPages = signal(0);
  readonly totalRates = signal(0);
  readonly taxRates = signal<TaxRate[]>([]);
  readonly currentRates = signal<TaxRate[]>([]);
  readonly selectableRates = signal<TaxRate[]>([]);
  readonly selectableRatesLoading = signal(false);

  // Products selector state (server-paginated & searchable)
  readonly productsLoading = signal(false);
  readonly productsError = signal<string | null>(null);
  readonly productSearch = signal('');
  readonly productCategoryFilter = signal('');
  readonly productBrandFilter = signal('');
  readonly categories = signal<{ id: number; name: string }[]>([]);
  readonly brands = signal<{ id: number; name: string }[]>([]);
  readonly productPage = signal(0);
  readonly productPageSize = 10;
  readonly productTotalPages = signal(0);
  readonly productTotalElements = signal(0);
  readonly products = signal<ProductOption[]>([]);
  readonly selectedProduct = signal<ProductOption | null>(null);

  // Product mapping history state (server-paginated)
  readonly mappingsLoading = signal(false);
  readonly mappingsError = signal<string | null>(null);
  readonly mappingPage = signal(0);
  readonly mappingPageSize = 10;
  readonly mappingTotalPages = signal(0);
  readonly mappingTotalElements = signal(0);
  readonly mappingFromFilter = signal('');
  readonly mappingToFilter = signal('');
  readonly mappings = signal<ProductTaxMapping[]>([]);
  readonly currentProductMapping = signal<ProductTaxMapping | null>(null);

  // Bulk assignment state
  readonly bulkSelectedUuids = signal<Set<string>>(new Set());
  readonly bulkResult = signal<BulkAssignResponse | null>(null);

  // Modals
  readonly showRateForm = signal(false);
  readonly editingRate = signal<TaxRate | null>(null);
  readonly supersedingRate = signal<TaxRate | null>(null);
  readonly closingRate = signal<TaxRate | null>(null);
  readonly viewingRate = signal<TaxRate | null>(null);

  readonly showMappingForm = signal(false);
  readonly supersedingMapping = signal<ProductTaxMapping | null>(null);
  readonly closingMapping = signal<ProductTaxMapping | null>(null);
  readonly viewingMapping = signal<ProductTaxMapping | null>(null);

  // Permissions
  readonly isAdmin = computed(() => this.auth.hasRole('ADMIN'));
  readonly canCreateRate = computed(() => this.isAdmin() && this.auth.hasPermission('TAX_RATES.CREATE'));
  readonly canUpdateRate = computed(() => this.isAdmin() && this.auth.hasPermission('TAX_RATES.UPDATE'));
  readonly canManageMapping = computed(() =>
    (this.auth.hasRole('ADMIN') || this.auth.hasRole('MANAGER'))
    && this.auth.hasPermission('PRODUCT_TAX_MAPPINGS.MANAGE')
  );

  // Reactive Forms
  readonly rateFormGroup = this.fb.nonNullable.group({
    taxName: ['', [Validators.required, Validators.maxLength(50)]],
    gstRate: [18, [Validators.required, Validators.min(0), Validators.max(100)]],
    cgstRate: [9, [Validators.required, Validators.min(0), Validators.max(100)]],
    sgstRate: [9, [Validators.required, Validators.min(0), Validators.max(100)]],
    igstRate: [18, [Validators.required, Validators.min(0), Validators.max(100)]],
    effectiveFrom: [this.today(), [Validators.required]],
    effectiveTo: [''],
    changeReason: ['', [Validators.maxLength(500)]]
  });

  readonly statusFormGroup = this.fb.nonNullable.group({
    taxName: ['', [Validators.required, Validators.maxLength(50)]],
    active: [true],
    changeReason: ['', [Validators.maxLength(500)]]
  });

  readonly closeFormGroup = this.fb.nonNullable.group({
    effectiveTo: [this.today(), [Validators.required]],
    changeReason: ['', [Validators.required, Validators.maxLength(500)]]
  });

  readonly mappingFormGroup = this.fb.nonNullable.group({
    taxRateUuid: ['', [Validators.required]],
    hsnCode: ['', [Validators.maxLength(20), Validators.pattern(/^$|^[0-9A-Za-z]+$/)]],
    hsnDescription: ['', [Validators.maxLength(255)]],
    effectiveFrom: [this.today(), [Validators.required]],
    effectiveTo: [''],
    changeReason: ['', [Validators.maxLength(500)]]
  });

  readonly bulkFormGroup = this.fb.nonNullable.group({
    taxRateUuid: ['', [Validators.required]],
    hsnCode: ['', [Validators.maxLength(20), Validators.pattern(/^$|^[0-9A-Za-z]+$/)]],
    hsnDescription: ['', [Validators.maxLength(255)]],
    effectiveFrom: [this.today(), [Validators.required]],
    effectiveTo: [''],
    supersedeExisting: [true],
    changeReason: ['Bulk GST assignment', [Validators.maxLength(500)]]
  });

  readonly rateSplitError = computed(() => {
    const v = this.rateFormGroup.getRawValue();
    const gst = Number(v.gstRate);
    const cgst = Number(v.cgstRate);
    const sgst = Number(v.sgstRate);
    const igst = Number(v.igstRate);
    if (Number.isNaN(gst) || Number.isNaN(cgst) || Number.isNaN(sgst) || Number.isNaN(igst)) return true;
    return Math.abs(gst - (cgst + sgst)) > 0.001 || Math.abs(gst - igst) > 0.001;
  });

  readonly defaultProductGstUuid = signal<string>('');
  readonly defaultProductGstError = signal('');
  readonly defaultProductGstSaving = signal(false);
  readonly bulkTargetScope = signal<'ALL_ACTIVE' | 'BY_CURRENT_RATE' | 'UNMAPPED'>('ALL_ACTIVE');
  readonly bulkSourceTaxRateUuid = signal<string>('');
  readonly bulkPreview = signal<{
    affectedCount: number;
    excludedCount: number;
    newTaxRateName: string;
    currentDistribution: Record<string, number>;
    affectedProductUuids: string[];
  } | null>(null);
  readonly bulkPreviewLoading = signal(false);

  constructor() {
    this.rateSearch$.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(val => {
      this.search.set(val);
      this.page.set(0);
      this.loadRates();
    });

    this.productSearch$.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(val => {
      this.productSearch.set(val);
      this.productPage.set(0);
      this.loadProducts();
    });

    this.loadSummary();
    this.loadRates();
    this.loadCurrentRates();
    this.loadCategoriesAndBrands();
    this.loadDefaultProductGst();
  }

  loadDefaultProductGst(): void {
    this.http.get<TaxRate>(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: rate => {
          if (rate?.uuid) {
            this.defaultProductGstUuid.set(rate.uuid);
            this.defaultProductGstError.set('');
          } else {
            this.defaultProductGstError.set('The default GST response did not contain a tax-rate UUID.');
          }
        },
        error: err => {
          this.defaultProductGstError.set(
            err?.error?.message || 'Unable to load the default GST configuration. You can still select and save a current rate.'
          );
        }
      });
  }

  saveDefaultProductGst(taxRateUuid: string): void {
    if (!taxRateUuid || this.defaultProductGstSaving()) return;
    this.defaultProductGstError.set('');
    this.defaultProductGstSaving.set(true);
    this.http.put<TaxRate>(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`, { taxRateUuid })
      .pipe(finalize(() => this.defaultProductGstSaving.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: rate => {
          this.defaultProductGstUuid.set(rate.uuid);
          this.defaultProductGstError.set('');
          this.toast.success(`Default GST rate for new products set to ${rate.taxName} (${rate.gstRate}%).`);
        },
        error: err => {
          this.defaultProductGstError.set(err?.error?.message || 'Unable to update the default GST configuration.');
          this.toast.error(err?.error?.message || 'Unable to update default GST rate.');
        }
      });
  }

  previewBulkGst(newTaxRateUuid: string, effectiveFrom: string): void {
    if (!newTaxRateUuid) {
      this.toast.warning('Select a target GST rate first.');
      return;
    }
    this.bulkPreviewLoading.set(true);
    this.http.post<{
      affectedCount: number;
      excludedCount: number;
      newTaxRateName: string;
      currentDistribution: Record<string, number>;
      affectedProductUuids: string[];
    }>(`${API_BASE_URL}/api/v1/product-tax-mappings/bulk-assign/preview`, {
      targetScope: this.bulkTargetScope(),
      sourceTaxRateUuid: this.bulkTargetScope() === 'BY_CURRENT_RATE' ? (this.bulkSourceTaxRateUuid() || null) : null,
      newTaxRateUuid,
      effectiveFrom: effectiveFrom || null
    }).pipe(finalize(() => this.bulkPreviewLoading.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: preview => this.bulkPreview.set(preview),
        error: err => this.toast.error(err?.error?.message || 'Unable to preview bulk GST update.')
      });
  }

  confirmAndExecuteBulkGst(newTaxRateUuid: string, effectiveFrom: string): void {
    const preview = this.bulkPreview();
    if (!preview || preview.affectedCount === 0) {
      this.toast.warning('No products matched for bulk GST update.');
      return;
    }
    if (!window.confirm(`Apply ${preview.newTaxRateName} to ${preview.affectedCount} active product(s)? Historical tax mappings and issued invoices will remain unchanged.`)) {
      return;
    }
    const batch = preview.affectedProductUuids.slice(0, 200);
    this.http.post(`${API_BASE_URL}/api/v1/product-tax-mappings/bulk-assign`, {
      productUuids: batch,
      taxRateUuid: newTaxRateUuid,
      effectiveFrom
    }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.toast.success(`Updated GST mapping for ${batch.length} product(s).`);
          this.bulkPreview.set(null);
          this.loadSummary();
        },
        error: err => this.toast.error(err?.error?.message || 'Bulk GST update failed.')
      });
  }

  private today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  setTab(tab: TaxTab): void {
    this.activeTab.set(tab);
    if (tab === 'rates') {
      this.loadRates();
      this.loadCurrentRates();
    } else if (tab === 'products') {
      if (!this.products().length) this.loadProducts();
      if (this.selectedProduct()) this.loadMappings();
    } else if (tab === 'bulk') {
      if (!this.products().length) this.loadProducts();
      this.loadSelectableRates(this.bulkFormGroup.getRawValue().effectiveFrom);
    }
  }

  loadSummary(): void {
    this.summaryLoading.set(true);
    this.http.get<TaxSummary>(`${API_BASE_URL}/api/v1/tax-rates/summary`)
      .pipe(finalize(() => this.summaryLoading.set(false)))
      .subscribe({
        next: s => this.summary.set(s),
        error: () => { /* keep previous summary if unavailable */ }
      });
  }

  loadRates(): void {
    this.ratesLoading.set(true);
    this.ratesError.set(null);
    let params = new HttpParams()
      .set('page', String(this.page()))
      .set('size', String(this.size))
      .set('sortBy', this.rateSortBy())
      .set('sortDir', this.rateSortDir());

    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.rateGstFilter().trim()) params = params.set('gstRate', this.rateGstFilter().trim());
    if (this.ratePeriodFilter() !== 'ALL') params = params.set('periodStatus', this.ratePeriodFilter());
    if (this.rateEffectiveOn()) params = params.set('effectiveOn', this.rateEffectiveOn());

    this.http.get<any>(`${API_BASE_URL}/api/v1/tax-rates/paged`, { params })
      .pipe(finalize(() => this.ratesLoading.set(false)))
      .subscribe({
        next: r => {
          this.taxRates.set(r.content ?? []);
          this.totalPages.set(r.totalPages ?? 0);
          this.totalRates.set(r.totalElements ?? 0);
        },
        error: e => {
          const msg = e?.error?.message || 'Unable to load tax rates.';
          this.ratesError.set(msg);
          this.toast.error(msg);
        }
      });
  }

  loadCurrentRates(): void {
    this.http.get<TaxRate[]>(`${API_BASE_URL}/api/v1/tax-rates/current`)
      .subscribe({
        next: r => this.currentRates.set(r ?? []),
        error: () => this.currentRates.set([])
      });
  }

  loadSelectableRates(effectiveDate?: string): void {
    this.selectableRatesLoading.set(true);
    let params = new HttpParams();
    if (effectiveDate) params = params.set('effectiveDate', effectiveDate);
    this.http.get<TaxRate[]>(`${API_BASE_URL}/api/v1/tax-rates/selectable`, { params })
      .pipe(finalize(() => this.selectableRatesLoading.set(false)))
      .subscribe({
        next: r => this.selectableRates.set(r ?? []),
        error: () => this.selectableRates.set([])
      });
  }

  loadCategoriesAndBrands(): void {
    this.http.get<any[]>(`${API_BASE_URL}/api/v1/product-categories`).subscribe({
      next: r => this.categories.set((r ?? []).filter(c => c.active !== false)),
      error: () => this.categories.set([])
    });
    this.http.get<any[]>(`${API_BASE_URL}/api/v1/product-brands`).subscribe({
      next: r => this.brands.set((r ?? []).filter(b => b.active !== false)),
      error: () => this.brands.set([])
    });
  }

  setSearch(val: string): void {
    this.rateSearch$.next(val);
  }

  clearRateFilters(): void {
    this.search.set('');
    this.rateGstFilter.set('');
    this.ratePeriodFilter.set('ALL');
    this.rateEffectiveOn.set('');
    this.page.set(0);
    this.loadRates();
  }

  sortRates(col: 'taxName' | 'gstRate' | 'effectiveFrom' | 'effectiveTo'): void {
    if (this.rateSortBy() === col) {
      this.rateSortDir.set(this.rateSortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.rateSortBy.set(col);
      this.rateSortDir.set('asc');
    }
    this.page.set(0);
    this.loadRates();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next >= 0 && next < this.totalPages()) {
      this.page.set(next);
      this.loadRates();
    }
  }

  // Product selector (server-paginated & filtered)
  loadProducts(): void {
    this.productsLoading.set(true);
    this.productsError.set(null);
    let params = new HttpParams()
      .set('page', String(this.productPage()))
      .set('size', String(this.productPageSize))
      .set('active', 'true')
      .set('sortBy', 'name')
      .set('sortDir', 'asc');

    if (this.productSearch().trim()) params = params.set('search', this.productSearch().trim());
    if (this.productCategoryFilter()) params = params.set('categoryId', this.productCategoryFilter());
    if (this.productBrandFilter()) params = params.set('brandId', this.productBrandFilter());

    this.http.get<any>(`${API_BASE_URL}/api/v1/products/paged`, { params })
      .pipe(finalize(() => this.productsLoading.set(false)))
      .subscribe({
        next: r => {
          this.products.set(r.content ?? []);
          this.productTotalPages.set(r.totalPages ?? 0);
          this.productTotalElements.set(r.totalElements ?? 0);
        },
        error: e => {
          const msg = e?.error?.message || 'Unable to load products.';
          this.productsError.set(msg);
          this.toast.error(msg);
        }
      });
  }

  setProductSearch(val: string): void {
    this.productSearch$.next(val);
  }

  changeProductPage(delta: number): void {
    const next = this.productPage() + delta;
    if (next >= 0 && next < this.productTotalPages()) {
      this.productPage.set(next);
      this.loadProducts();
    }
  }

  selectProduct(p: ProductOption): void {
    this.selectedProduct.set(p);
    this.mappingPage.set(0);
    this.loadMappings();
    this.loadCurrentProductMapping(p.uuid);
  }

  loadCurrentProductMapping(productUuid: string): void {
    this.http.get<ProductTaxMapping>(`${API_BASE_URL}/api/v1/products/${productUuid}/tax-mappings/current`)
      .subscribe({
        next: m => this.currentProductMapping.set(m),
        error: () => this.currentProductMapping.set(null)
      });
  }

  loadMappings(): void {
    const prod = this.selectedProduct();
    if (!prod) return;
    if (this.mappingFromFilter() && this.mappingToFilter() && this.mappingFromFilter() > this.mappingToFilter()) {
      this.toast.warning('Mapping filter From date cannot be after To date.');
      return;
    }

    this.mappingsLoading.set(true);
    this.mappingsError.set(null);
    let params = new HttpParams()
      .set('page', String(this.mappingPage()))
      .set('size', String(this.mappingPageSize));

    if (this.mappingFromFilter()) params = params.set('fromDate', this.mappingFromFilter());
    if (this.mappingToFilter()) params = params.set('toDate', this.mappingToFilter());

    this.http.get<any>(`${API_BASE_URL}/api/v1/products/${prod.uuid}/tax-mappings/paged`, { params })
      .pipe(finalize(() => this.mappingsLoading.set(false)))
      .subscribe({
        next: r => {
          this.mappings.set(r.content ?? []);
          this.mappingTotalPages.set(r.totalPages ?? 0);
          this.mappingTotalElements.set(r.totalElements ?? 0);
        },
        error: e => {
          const msg = e?.error?.message || 'Unable to load product tax history.';
          this.mappingsError.set(msg);
          this.toast.error(msg);
        }
      });
  }

  changeMappingPage(delta: number): void {
    const next = this.mappingPage() + delta;
    if (next >= 0 && next < this.mappingTotalPages()) {
      this.mappingPage.set(next);
      this.loadMappings();
    }
  }

  // Rate modals & actions
  autoSplitGst(gstValue: number): void {
    const gst = Number(gstValue) || 0;
    const half = Number((gst / 2).toFixed(2));
    this.rateFormGroup.patchValue({
      cgstRate: half,
      sgstRate: half,
      igstRate: gst
    });
  }

  openCreateRate(): void {
    this.editingRate.set(null);
    this.supersedingRate.set(null);
    this.rateFormGroup.reset({
      taxName: '', gstRate: 18, cgstRate: 9, sgstRate: 9, igstRate: 18,
      effectiveFrom: this.today(), effectiveTo: '', changeReason: ''
    });
    this.showRateForm.set(true);
  }

  openSupersedeRate(rate: TaxRate): void {
    this.editingRate.set(null);
    this.supersedingRate.set(rate);
    const nextDay = this.addDays(this.today(), 1);
    const defaultFrom = nextDay > rate.effectiveFrom ? nextDay : this.addDays(rate.effectiveFrom, 1);
    this.rateFormGroup.reset({
      taxName: rate.taxName,
      gstRate: rate.gstRate,
      cgstRate: rate.cgstRate,
      sgstRate: rate.sgstRate,
      igstRate: rate.igstRate,
      effectiveFrom: defaultFrom,
      effectiveTo: '',
      changeReason: ''
    });
    this.showRateForm.set(true);
  }

  openEditRate(rate: TaxRate): void {
    this.supersedingRate.set(null);
    this.editingRate.set(rate);
    this.statusFormGroup.reset({
      taxName: rate.taxName,
      active: rate.active,
      changeReason: ''
    });
    this.showRateForm.set(true);
  }

  openCloseRate(rate: TaxRate): void {
    this.closingRate.set(rate);
    this.closeFormGroup.reset({
      effectiveTo: rate.effectiveTo || this.addDays(rate.effectiveFrom, 1),
      changeReason: ''
    });
  }

  closeRateForm(): void {
    this.showRateForm.set(false);
    this.editingRate.set(null);
    this.supersedingRate.set(null);
  }

  saveRate(): void {
    if (this.rateFormGroup.invalid || this.saving()) {
      this.rateFormGroup.markAllAsTouched();
      return;
    }
    const v = this.rateFormGroup.getRawValue();
    if (Math.abs(v.gstRate - (v.cgstRate + v.sgstRate)) > 0.001 || Math.abs(v.gstRate - v.igstRate) > 0.001) {
      this.toast.warning('GST must equal CGST + SGST and IGST.');
      return;
    }
    if (v.effectiveTo && v.effectiveTo <= v.effectiveFrom) {
      this.toast.warning('Effective to date (exclusive) must be after Effective from.');
      return;
    }

    const sup = this.supersedingRate();
    if (sup && !v.changeReason.trim()) {
      this.toast.warning('Reason is required when superseding a GST rate.');
      return;
    }

    this.saving.set(true);
    const req$ = sup
      ? this.http.post(`${API_BASE_URL}/api/v1/tax-rates/${sup.uuid}/supersede`, {
          taxName: v.taxName.trim(),
          gstRate: v.gstRate,
          cgstRate: v.cgstRate,
          sgstRate: v.sgstRate,
          igstRate: v.igstRate,
          effectiveFrom: v.effectiveFrom,
          effectiveTo: v.effectiveTo || null,
          changeReason: v.changeReason.trim()
        })
      : this.http.post(`${API_BASE_URL}/api/v1/tax-rates`, {
          taxName: v.taxName.trim(),
          gstRate: v.gstRate,
          cgstRate: v.cgstRate,
          sgstRate: v.sgstRate,
          igstRate: v.igstRate,
          effectiveFrom: v.effectiveFrom,
          effectiveTo: v.effectiveTo || null
        });

    req$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.closeRateForm();
        this.toast.success(sup ? 'Tax rate superseded atomically.' : 'GST rate created.');
        this.loadRates();
        this.loadCurrentRates();
        this.loadSummary();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to save GST rate.')
    });
  }

  saveRateStatus(): void {
    const rate = this.editingRate();
    if (!rate || this.statusFormGroup.invalid || this.saving()) return;
    const v = this.statusFormGroup.getRawValue();
    this.saving.set(true);
    this.http.put(`${API_BASE_URL}/api/v1/tax-rates/${rate.uuid}`, {
      taxName: v.taxName.trim(),
      active: v.active,
      changeReason: v.changeReason.trim() || null
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.closeRateForm();
        this.toast.success('GST rate updated.');
        this.loadRates();
        this.loadCurrentRates();
        this.loadSummary();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to update GST rate.')
    });
  }

  confirmCloseRate(): void {
    const rate = this.closingRate();
    if (!rate || this.closeFormGroup.invalid || this.saving()) {
      this.closeFormGroup.markAllAsTouched();
      return;
    }
    const v = this.closeFormGroup.getRawValue();
    this.saving.set(true);
    this.http.post(`${API_BASE_URL}/api/v1/tax-rates/${rate.uuid}/close`, {
      effectiveTo: v.effectiveTo,
      changeReason: v.changeReason.trim()
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.closingRate.set(null);
        this.toast.success('Tax rate effective period closed.');
        this.loadRates();
        this.loadCurrentRates();
        this.loadSummary();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to close tax rate period.')
    });
  }

  // Mapping modals & actions
  openMappingForm(): void {
    if (!this.selectedProduct()) return;
    this.supersedingMapping.set(null);
    const effectiveFrom = this.today();
    this.mappingFormGroup.reset({
      taxRateUuid: '',
      hsnCode: this.currentProductMapping()?.hsnCode ?? '',
      hsnDescription: this.currentProductMapping()?.hsnDescription ?? '',
      effectiveFrom,
      effectiveTo: '',
      changeReason: ''
    });
    this.loadSelectableRates(effectiveFrom);
    this.showMappingForm.set(true);
  }

  openSupersedeMapping(mapping: ProductTaxMapping): void {
    this.supersedingMapping.set(mapping);
    const nextDay = this.addDays(this.today(), 1);
    const defaultFrom = nextDay > mapping.effectiveFrom ? nextDay : this.addDays(mapping.effectiveFrom, 1);
    this.mappingFormGroup.reset({
      taxRateUuid: mapping.taxRateUuid,
      hsnCode: mapping.hsnCode ?? '',
      hsnDescription: mapping.hsnDescription ?? '',
      effectiveFrom: defaultFrom,
      effectiveTo: '',
      changeReason: ''
    });
    this.loadSelectableRates(defaultFrom);
    this.showMappingForm.set(true);
  }

  openCloseMapping(mapping: ProductTaxMapping): void {
    this.closingMapping.set(mapping);
    this.closeFormGroup.reset({
      effectiveTo: mapping.effectiveTo || this.addDays(mapping.effectiveFrom, 1),
      changeReason: ''
    });
  }

  onMappingEffectiveFromChange(newDate: string): void {
    if (newDate) {
      this.loadSelectableRates(newDate);
    }
  }

  saveMapping(): void {
    const prod = this.selectedProduct();
    if (!prod || this.mappingFormGroup.invalid || this.saving()) {
      this.mappingFormGroup.markAllAsTouched();
      return;
    }
    const v = this.mappingFormGroup.getRawValue();
    if (v.effectiveTo && v.effectiveTo <= v.effectiveFrom) {
      this.toast.warning('Effective to date (exclusive) must be after Effective from.');
      return;
    }

    const sup = this.supersedingMapping();
    if (sup && !v.changeReason.trim()) {
      this.toast.warning('Reason is required when superseding a product tax mapping.');
      return;
    }

    this.saving.set(true);
    const req$ = sup
      ? this.http.post(`${API_BASE_URL}/api/v1/products/${prod.uuid}/tax-mappings/${sup.uuid}/supersede`, {
          taxRateUuid: v.taxRateUuid,
          hsnCode: v.hsnCode.trim() || null,
          hsnDescription: v.hsnDescription.trim() || null,
          effectiveFrom: v.effectiveFrom,
          effectiveTo: v.effectiveTo || null,
          changeReason: v.changeReason.trim()
        })
      : this.http.post(`${API_BASE_URL}/api/v1/products/${prod.uuid}/tax-mappings`, {
          taxRateUuid: v.taxRateUuid,
          hsnCode: v.hsnCode.trim() || null,
          hsnDescription: v.hsnDescription.trim() || null,
          effectiveFrom: v.effectiveFrom,
          effectiveTo: v.effectiveTo || null,
          changeReason: v.changeReason.trim() || null
        });

    req$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.showMappingForm.set(false);
        this.supersedingMapping.set(null);
        this.toast.success(sup ? 'Product tax mapping superseded.' : 'Product tax mapping saved.');
        this.loadMappings();
        this.loadCurrentProductMapping(prod.uuid);
        this.loadSummary();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to save product tax mapping.')
    });
  }

  confirmCloseMapping(): void {
    const prod = this.selectedProduct();
    const mapping = this.closingMapping();
    if (!prod || !mapping || this.closeFormGroup.invalid || this.saving()) {
      this.closeFormGroup.markAllAsTouched();
      return;
    }
    const v = this.closeFormGroup.getRawValue();
    this.saving.set(true);
    this.http.post(`${API_BASE_URL}/api/v1/products/${prod.uuid}/tax-mappings/${mapping.uuid}/close`, {
      effectiveTo: v.effectiveTo,
      changeReason: v.changeReason.trim()
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.closingMapping.set(null);
        this.toast.success('Mapping effective period closed.');
        this.loadMappings();
        this.loadCurrentProductMapping(prod.uuid);
        this.loadSummary();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to close mapping period.')
    });
  }

  // Bulk assignment
  toggleBulkProduct(uuid: string, checked: boolean): void {
    this.bulkSelectedUuids.update(set => {
      const next = new Set(set);
      checked ? next.add(uuid) : next.delete(uuid);
      return next;
    });
  }

  selectAllPageProducts(): void {
    this.toggleCurrentPageSelection(true);
  }

  isCurrentPageFullySelected(): boolean {
    const pageProducts = this.products();
    return pageProducts.length > 0 && pageProducts.every(product => this.bulkSelectedUuids().has(product.uuid));
  }

  isCurrentPagePartiallySelected(): boolean {
    const pageProducts = this.products();
    const selectedCount = pageProducts.filter(product => this.bulkSelectedUuids().has(product.uuid)).length;
    return selectedCount > 0 && selectedCount < pageProducts.length;
  }

  toggleCurrentPageSelection(checked: boolean): void {
    this.bulkSelectedUuids.update(set => {
      const next = new Set(set);
      this.products().forEach(product => {
        if (checked) next.add(product.uuid);
        else next.delete(product.uuid);
      });
      return next;
    });
  }

  clearBulkSelection(): void {
    this.bulkSelectedUuids.set(new Set());
  }

  submitBulkAssign(): void {
    if (!this.bulkSelectedUuids().size) {
      this.toast.warning('Select at least one product for bulk assignment.');
      return;
    }
    if (this.bulkFormGroup.invalid || this.saving()) {
      this.bulkFormGroup.markAllAsTouched();
      return;
    }
    const v = this.bulkFormGroup.getRawValue();
    if (v.effectiveTo && v.effectiveTo <= v.effectiveFrom) {
      this.toast.warning('Effective to date (exclusive) must be after Effective from.');
      return;
    }

    this.saving.set(true);
    this.http.post<BulkAssignResponse>(`${API_BASE_URL}/api/v1/product-tax-mappings/bulk-assign`, {
      productUuids: [...this.bulkSelectedUuids()],
      taxRateUuid: v.taxRateUuid,
      hsnCode: v.hsnCode.trim() || null,
      hsnDescription: v.hsnDescription.trim() || null,
      effectiveFrom: v.effectiveFrom,
      effectiveTo: v.effectiveTo || null,
      supersedeExisting: v.supersedeExisting,
      changeReason: v.changeReason.trim() || null
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        this.bulkResult.set(res);
        this.toast.success(`Bulk assignment complete: ${res.succeeded} succeeded, ${res.failed} failed.`);
        this.loadSummary();
        this.loadProducts();
      },
      error: e => this.toast.error(e?.error?.message || 'Bulk assignment failed.')
    });
  }

  private addDays(dateStr: string, days: number): string {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
}
