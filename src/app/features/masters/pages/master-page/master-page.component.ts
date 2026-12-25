import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ProductBarcodeDialogComponent } from '../../components/product-barcode-dialog/product-barcode-dialog.component';
import { ProductDetailsDialogComponent } from '../../components/product-details-dialog/product-details-dialog.component';
import { MasterFormDialogComponent } from '../../components/master-form-dialog/master-form-dialog.component';
import { MasterDetailsDialogComponent } from '../../components/master-details-dialog/master-details-dialog.component';
import { MasterConfirmDialogComponent } from '../../components/master-confirm-dialog/master-confirm-dialog.component';
import { PartyDetailsDialogComponent } from '../../components/party-details-dialog/party-details-dialog.component';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, finalize, forkJoin, map, of, Subject, Subscription, switchMap } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { PrintManagerService } from '../../../../core/printing/services/print-manager.service';
import { MastersService } from '../../services/masters.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import {
  CustomerDuplicateWarning,
  MasterColumn,
  MasterField,
  MasterOption,
  MasterStatusFilter,
  MasterType,
  MasterUsageResponse,
  PageResponse,
  PartyLedgerResponse,
  PartySummaryResponse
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

interface MasterConfig {
  title: string;
  singular: string;
  type: MasterType;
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

const INDIAN_GSTIN_PATTERN = '^$|^[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z]{1}[1-9A-Za-z]{1}[Zz][0-9A-Za-z]{1}$';
const INDIAN_PHONE_CORE =
  '(?:(?:\\+91[\\s-]?|91[\\s-]?|0)?[6-9]\\d{4}[\\s-]?\\d{5}|(?:\\+91[\\s-]?|91[\\s-]?|0)[1-9]\\d{1,3}[\\s-]?\\d{6,8}|(?:\\+91[\\s-]?|91[\\s-]?)?\\(0[1-9]\\d{1,3}\\)[\\s-]?\\d{6,8})';
const PHONE_PATTERN = `^$|^${INDIAN_PHONE_CORE}$`;
const REQUIRED_PHONE_PATTERN = `^${INDIAN_PHONE_CORE}$`;
const EMAIL_PATTERN = '^$|^[a-zA-Z0-9._%+\\-]+@[a-zA-Z0-9.\\-]+\\.[a-zA-Z]{2,}$';

@Component({
  selector: 'app-master-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    ProductBarcodeDialogComponent,
    ProductDetailsDialogComponent,
    MasterFormDialogComponent,
    MasterDetailsDialogComponent,
    MasterConfirmDialogComponent,
    PartyDetailsDialogComponent,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './master-page.component.html',
  styleUrl: './master-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MasterPageComponent implements OnInit {
  @Input() embedded = false;
  @Input() embeddedMasterType?: MasterType;

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(MastersService);
  private readonly authState = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly printManager = inject(PrintManagerService);
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly search$ = new Subject<string>();
  private readonly filterChange$ = new Subject<void>();
  private activeLoadSub?: Subscription;

  readonly config = signal<MasterConfig>(this.buildConfig('products'));
  readonly rows = signal<MasterRecord[]>([]);
  readonly totalElements = signal(0);
  readonly totalPages = signal(0);
  readonly page = signal(0);
  readonly pageSize = 10;
  readonly search = signal('');
  readonly statusFilter = signal<MasterStatusFilter>('ALL');
  readonly cityFilter = signal('');
  readonly stateFilter = signal('');
  readonly partyTypeFilter = signal('ALL');
  readonly sortBy = signal<string>('id');
  readonly sortDir = signal<'asc' | 'desc'>('desc');
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly showForm = signal(false);
  readonly editingUuid = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly customerDuplicates = signal<CustomerDuplicateWarning[]>([]);
  readonly barcodeLoading = signal(false);
  readonly selectedBarcode = signal<ProductBarcodeView | null>(null);
  readonly selectedProduct = signal<MasterRecord | null>(null);
  readonly productViewLoading = signal(false);
  readonly selectedMasterDetails = signal<MasterRecord | null>(null);
  readonly selectedMasterUsage = signal<MasterUsageResponse | null>(null);
  readonly masterUsageLoading = signal(false);
  readonly selectedPartyDetails = signal<MasterRecord | null>(null);
  readonly partyDetailTab = signal<'overview' | 'summary' | 'ledger'>('overview');
  readonly partySummary = signal<PartySummaryResponse | null>(null);
  readonly partySummaryLoading = signal(false);
  readonly partyLedger = signal<PartyLedgerResponse | null>(null);
  readonly partyLedgerLoading = signal(false);
  readonly ledgerFromDate = signal('');
  readonly ledgerToDate = signal('');
  readonly confirmDialog = signal<ConfirmDialogState | null>(null);
  readonly confirmSubmitting = signal(false);
  readonly stockByProduct = signal<Record<string, { quantity: number | null; unit: string }>>({});
  readonly categoryOptions = signal<MasterOption[]>([]);
  readonly categoryParentOptions = signal<MasterOption[]>([]);
  readonly brandOptions = signal<MasterOption[]>([]);
  readonly taxRateOptions = signal<MasterOption[]>([]);
  readonly historicalCategoryOption = signal<MasterOption | null>(null);
  readonly historicalBrandOption = signal<MasterOption | null>(null);
  readonly historicalParentOption = signal<MasterOption | null>(null);

  readonly isCategoryOrBrand = computed(() => {
    const type = this.config().type;
    return type === 'categories' || type === 'brands';
  });

  readonly isCustomerOrSupplier = computed(() => {
    const type = this.config().type;
    return type === 'customers' || type === 'suppliers';
  });

  readonly supportsStatusAndExport = computed(() => this.isCategoryOrBrand() || this.isCustomerOrSupplier());

  readonly partyTypeOptions = computed<MasterOption[]>(() => {
    if (this.config().type === 'customers') {
      return [
        { id: 'ALL', name: 'All types' },
        { id: 'RETAIL', name: 'Retail' },
        { id: 'WHOLESALE', name: 'Wholesale' },
        { id: 'CORPORATE', name: 'Corporate' },
        { id: 'DEALER', name: 'Dealer' },
        { id: 'OTHER', name: 'Other' }
      ];
    }
    return [
      { id: 'ALL', name: 'All types' },
      { id: 'MANUFACTURER', name: 'Manufacturer' },
      { id: 'DISTRIBUTOR', name: 'Distributor' },
      { id: 'WHOLESALER', name: 'Wholesaler' },
      { id: 'LOCAL_DEALER', name: 'Local Dealer' },
      { id: 'OTHER', name: 'Other' }
    ];
  });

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
    if (field.key === 'parentUuid') {
      const editing = this.editingUuid();
      const options = this.categoryParentOptions().filter(opt => opt.id !== editing);
      const historical = this.historicalParentOption();
      if (historical && historical.id !== editing && !options.some(opt => opt.id === historical.id)) {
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
  readonly canReactivate = computed(() => this.authState.hasPermission(this.config().deactivate));
  readonly canViewLedger = computed(() => {
    const type = this.config().type;
    if (type === 'customers') return this.authState.hasPermission('CUSTOMERS.LEDGER_VIEW');
    if (type === 'suppliers') return this.authState.hasPermission('SUPPLIERS.LEDGER_VIEW');
    return false;
  });

  readonly form = new FormGroup<Record<string, FormControl<any>>>({});

  ngOnInit(): void {
    const type = (this.embeddedMasterType ?? this.route.snapshot.data['masterType'] ?? 'products') as MasterType;
    this.config.set(this.buildConfig(type));
    this.sortBy.set(
      type === 'products' || type === 'categories' || type === 'brands' ? 'id' :
        type === 'customers' ? 'customerName' : 'supplierName'
    );
    this.sortDir.set(type === 'customers' || type === 'suppliers' ? 'asc' : 'desc');
    this.buildForm();
    if (type === 'products') this.loadProductLookups();
    if (type === 'categories') this.loadCategoryParentLookup();

    this.search$.pipe(
      debounceTime(250),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(term => {
      this.search.set(term);
      this.page.set(0);
      this.load();
    });

    this.filterChange$.pipe(
      debounceTime(300),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => {
      this.page.set(0);
      this.load();
    });

    this.load();
  }

  private buildConfig(type: MasterType): MasterConfig {
    const commonText = (key: string, label: string, required = false): MasterField =>
      ({ key, label, type: 'text', required, placeholder: `Enter ${label.toLowerCase()}` });
    const gstRegOptions: MasterOption[] = [
      { id: 'UNREGISTERED', name: 'Unregistered' },
      { id: 'REGULAR', name: 'Regular' },
      { id: 'COMPOSITION', name: 'Composition' },
      { id: 'CONSUMER', name: 'Consumer' }
    ];
    const commonAddress: MasterField[] = [
      { key: 'address', label: type === 'customers' ? 'Billing address' : 'Registered address', type: 'textarea', maxLength: 500 },
      { key: 'city', label: 'City', maxLength: 100 },
      { key: 'state', label: 'State', maxLength: 100 },
      { key: 'pincode', label: 'PIN code', pattern: '^$|^[0-9]{6}$', patternMessage: 'PIN code must be 6 digits.' }
    ];
    const configs: Record<MasterType, MasterConfig> = {
      products: {
        type, title: 'Products', singular: 'Product',
        view: 'PRODUCTS.VIEW', create: 'PRODUCTS.CREATE', update: 'PRODUCTS.UPDATE', deactivate: 'PRODUCTS.DEACTIVATE',
        columns: [
          { key: 'productCode', label: 'Code' }, { key: 'partNo', label: 'Part number' },
          { key: 'name', label: 'Product' }, { key: 'categoryName', label: 'Category' },
          { key: 'brandName', label: 'Brand' }, { key: 'purchasePrice', label: 'Purchase rate' },
          { key: 'sellingPrice', label: 'MRP' },
          { key: 'purchasePercentage', label: 'Purchase %' }, { key: 'salesPercentage', label: 'Sales %' },
          { key: 'minimumStock', label: 'Min. stock' }, { key: 'active', label: 'Status' }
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
      },
      categories: {
        type, title: 'Product categories', singular: 'Category',
        view: 'CATEGORIES.VIEW', create: 'CATEGORIES.CREATE', update: 'CATEGORIES.UPDATE', deactivate: 'CATEGORIES.DEACTIVATE',
        columns: [
          { key: 'code', label: 'Code', sortable: true, sortKey: 'code' },
          { key: 'name', label: 'Category', sortable: true, sortKey: 'name' },
          { key: 'parentName', label: 'Parent' },
          { key: 'description', label: 'Description' },
          { key: 'productCount', label: 'Products', sortable: true, sortKey: 'productCount' },
          { key: 'active', label: 'Status', sortable: true, sortKey: 'active' }
        ],
        fields: [
          {
            ...commonText('code', 'Category code'),
            maxLength: 30,
            pattern: '^[A-Za-z0-9_-]*$',
            patternMessage: 'Code may only contain letters, numbers, hyphens, and underscores.',
            placeholder: 'e.g. BRK-SYS (optional)'
          },
          { ...commonText('name', 'Category name', true), maxLength: 100 },
          { key: 'parentUuid', label: 'Parent category', type: 'select', options: [] },
          { key: 'description', label: 'Description', type: 'textarea', maxLength: 500 }
        ]
      },
      brands: {
        type, title: 'Product brands', singular: 'Brand',
        view: 'BRANDS.VIEW', create: 'BRANDS.CREATE', update: 'BRANDS.UPDATE', deactivate: 'BRANDS.DEACTIVATE',
        columns: [
          { key: 'code', label: 'Code', sortable: true, sortKey: 'code' },
          { key: 'name', label: 'Brand', sortable: true, sortKey: 'name' },
          { key: 'countryOfOrigin', label: 'Origin', sortable: true, sortKey: 'countryOfOrigin' },
          { key: 'description', label: 'Description' },
          { key: 'productCount', label: 'Products', sortable: true, sortKey: 'productCount' },
          { key: 'active', label: 'Status', sortable: true, sortKey: 'active' }
        ],
        fields: [
          {
            ...commonText('code', 'Brand code'),
            maxLength: 30,
            pattern: '^[A-Za-z0-9_-]*$',
            patternMessage: 'Code may only contain letters, numbers, hyphens, and underscores.',
            placeholder: 'e.g. BOSCH (optional)'
          },
          { ...commonText('name', 'Brand name', true), maxLength: 100 },
          { ...commonText('countryOfOrigin', 'Country of origin'), maxLength: 100, placeholder: 'e.g. Germany' },
          {
            ...commonText('website', 'Website'),
            maxLength: 255,
            pattern: '^$|^(https?://).+$',
            patternMessage: 'Website must start with http:// or https://.',
            placeholder: 'https://example.com'
          },
          { key: 'description', label: 'Description', type: 'textarea', maxLength: 500 }
        ]
      },
      customers: {
        type, title: 'Customers', singular: 'Customer',
        view: 'CUSTOMERS.VIEW', create: 'CUSTOMERS.CREATE', update: 'CUSTOMERS.UPDATE', deactivate: 'CUSTOMERS.DEACTIVATE',
        columns: [
          { key: 'customerCode', label: 'Code', sortable: true, sortKey: 'customerCode' },
          { key: 'customerName', label: 'Customer', sortable: true, sortKey: 'customerName' },
          { key: 'phone', label: 'Phone', sortable: true, sortKey: 'phone' },
          { key: 'email', label: 'Email' },
          { key: 'city', label: 'City', sortable: true, sortKey: 'city' },
          { key: 'outstandingBalance', label: 'Outstanding' },
          { key: 'active', label: 'Status', sortable: true, sortKey: 'active' }
        ],
        fields: [
          {
            ...commonText('customerName', 'Customer name', true),
            maxLength: 200,
            pattern: '^[a-zA-Z0-9 .,*#@&()\\-]+$'
          },
          {
            key: 'customerType', label: 'Customer type', type: 'select',
            options: [
              { id: 'RETAIL', name: 'Retail' },
              { id: 'WHOLESALE', name: 'Wholesale' },
              { id: 'CORPORATE', name: 'Corporate' },
              { id: 'DEALER', name: 'Dealer' },
              { id: 'OTHER', name: 'Other' }
            ]
          },
          { ...commonText('contactPerson', 'Contact person'), maxLength: 150 },
          {
            key: 'phone', label: 'Phone', type: 'tel',
            pattern: PHONE_PATTERN,
            placeholder: 'e.g. 9876543210 or 044-23456789',
            patternMessage: 'Enter a valid Indian mobile (e.g. 9876543210) or landline (e.g. 044-23456789).'
          },
          {
            key: 'alternatePhone', label: 'Alternate phone', type: 'tel',
            pattern: PHONE_PATTERN,
            placeholder: 'e.g. 9876543210 or 044-23456789',
            patternMessage: 'Enter a valid Indian mobile (e.g. 9876543210) or landline (e.g. 044-23456789).'
          },
          {
            key: 'email', label: 'Email', type: 'email', maxLength: 150,
            pattern: EMAIL_PATTERN,
            placeholder: 'e.g. name@example.com',
            patternMessage: 'Enter a valid email address (e.g. name@example.com).'
          },
          {
            ...commonText('gstin', 'GSTIN'),
            maxLength: 15,
            pattern: INDIAN_GSTIN_PATTERN,
            patternMessage: 'Enter a valid 15-character Indian GSTIN (e.g. 29ABCDE1234F1Z5).',
            placeholder: 'e.g. 29ABCDE1234F1Z5'
          },
          { key: 'gstRegistrationType', label: 'GST registration', type: 'select', options: gstRegOptions },
          ...commonAddress,
          { key: 'shippingAddress', label: 'Shipping address', type: 'textarea', maxLength: 500 },
          { key: 'creditLimit', label: 'Credit limit (₹)', type: 'number', min: 0, step: '0.01' },
          { key: 'creditPeriodDays', label: 'Credit period (days)', type: 'number', min: 0, step: '1' }
        ]
      },
      suppliers: {
        type, title: 'Suppliers', singular: 'Supplier',
        view: 'SUPPLIERS.VIEW', create: 'SUPPLIERS.CREATE', update: 'SUPPLIERS.UPDATE', deactivate: 'SUPPLIERS.DEACTIVATE',
        columns: [
          { key: 'supplierCode', label: 'Supplier Code', sortable: true, sortKey: 'supplierCode' },
          { key: 'supplierName', label: 'Supplier Name', sortable: true, sortKey: 'supplierName' },
          { key: 'contactPerson', label: 'Contact Person', sortable: true, sortKey: 'contactPerson' },
          { key: 'phone', label: 'Phone', sortable: true, sortKey: 'phone' },
          { key: 'gstin', label: 'GSTIN' },
          { key: 'outstandingBalance', label: 'Payable Balance (₹)' },
          { key: 'leadTimeDays', label: 'Lead Time (Days)' },
          { key: 'active', label: 'Status', sortable: true, sortKey: 'active' }
        ],
        fields: [
          { ...commonText('supplierName', 'Supplier Name', true), maxLength: 200 },
          {
            key: 'supplierType', label: 'Supplier Type', type: 'select',
            options: [
              { id: 'MANUFACTURER', name: 'Manufacturer' },
              { id: 'DISTRIBUTOR', name: 'Distributor' },
              { id: 'WHOLESALER', name: 'Wholesaler' },
              { id: 'LOCAL_DEALER', name: 'Local Dealer' },
              { id: 'OTHER', name: 'Other' }
            ]
          },
          { ...commonText('contactPerson', 'Contact Person'), maxLength: 150 },
          {
            key: 'phone', label: 'Phone', type: 'tel', required: true,
            pattern: REQUIRED_PHONE_PATTERN, maxLength: 20,
            placeholder: 'e.g. 9876543210 or 044-23456789',
            patternMessage: 'Enter a valid Indian mobile (e.g. 9876543210) or landline (e.g. 044-23456789).'
          },
          {
            key: 'alternatePhone', label: 'Alternate Phone', type: 'tel',
            pattern: PHONE_PATTERN, maxLength: 20,
            placeholder: 'e.g. 9876543210 or 044-23456789',
            patternMessage: 'Enter a valid Indian mobile (e.g. 9876543210) or landline (e.g. 044-23456789).'
          },
          {
            key: 'email', label: 'Email', type: 'email', maxLength: 254,
            pattern: EMAIL_PATTERN,
            placeholder: 'e.g. name@example.com',
            patternMessage: 'Enter a valid email address (e.g. name@example.com).'
          },
          {
            ...commonText('gstin', 'GSTIN'),
            maxLength: 15,
            pattern: INDIAN_GSTIN_PATTERN,
            patternMessage: 'Enter a valid 15-character Indian GSTIN (e.g. 29ABCDE1234F1Z5).',
            placeholder: 'e.g. 29ABCDE1234F1Z5'
          },
          { key: 'gstRegistrationType', label: 'GST Registration Type', type: 'select', options: gstRegOptions },
          ...commonAddress,
          { key: 'paymentTermsDays', label: 'Payment Terms (Days)', type: 'number', min: 0, step: '1' },
          { key: 'leadTimeDays', label: 'Supplier Lead Time (Days)', type: 'number', min: 0, step: '1', placeholder: 'Leave blank if not configured' },
          { key: 'creditLimit', label: 'Credit Limit (₹)', type: 'number', min: 0, step: '0.01' }
        ]
      }
    };
    return configs[type];
  }

  private buildForm(): void {
    for (const field of this.config().fields) {
      const validators = [];
      if (field.required) validators.push(Validators.required);
      if (field.type === 'email') validators.push(Validators.email);
      if (field.min !== undefined) validators.push(Validators.min(field.min));
      if (field.maxLength !== undefined) validators.push(Validators.maxLength(field.maxLength));
      if (field.pattern) validators.push(Validators.pattern(field.pattern));
      this.form.addControl(field.key, new FormControl(null, validators));
    }
    if (this.config().type === 'products') {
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

  private loadCategoryParentLookup(): void {
    this.service.lookupActive<{ uuid: string; name: string }>('categories').subscribe({
      next: categories => this.categoryParentOptions.set((categories ?? []).map(item => ({ id: item.uuid, name: item.name }))),
      error: () => this.categoryParentOptions.set([])
    });
  }

  load(): void {
    this.activeLoadSub?.unsubscribe();
    this.loading.set(true);
    this.loadError.set(null);
    this.activeLoadSub = this.service.list<MasterRecord>(
      this.config().type,
      this.page(),
      this.pageSize,
      this.search().trim(),
      {
        status: this.statusFilter(),
        city: this.cityFilter(),
        state: this.stateFilter(),
        partyType: this.partyTypeFilter(),
        sortBy: this.sortBy(),
        sortDir: this.sortDir()
      }
    ).pipe(
      finalize(() => this.loading.set(false))
    ).subscribe({
      next: response => this.applyPage(response),
      error: () => {
        this.loadError.set(`Unable to load ${this.config().title.toLowerCase()}. Please refresh and try again.`);
      }
    });
  }

  private applyPage(response: PageResponse<MasterRecord>): void {
    const content = response.content ?? [];
    this.rows.set(content);
    if (this.config().type === 'products') {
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

  onCityFilterChange(value: string): void {
    this.cityFilter.set(value);
    this.filterChange$.next();
  }

  onStateFilterChange(value: string): void {
    this.stateFilter.set(value);
    this.filterChange$.next();
  }

  onPartyTypeFilterChange(value: string): void {
    this.partyTypeFilter.set(value || 'ALL');
    this.page.set(0);
    this.load();
  }

  onStatusFilterChange(status: string): void {
    const normalized = (status === 'ACTIVE' || status === 'INACTIVE' ? status : 'ALL') as MasterStatusFilter;
    this.statusFilter.set(normalized);
    this.page.set(0);
    this.load();
  }

  onSortChange(sortBy: string): void {
    if (this.sortBy() === sortBy) {
      this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortBy.set(sortBy);
      this.sortDir.set(
        ['name', 'code', 'countryOfOrigin', 'customerName', 'customerCode', 'supplierName', 'supplierCode', 'contactPerson', 'city'].includes(sortBy)
          ? 'asc'
          : 'desc'
      );
    }
    this.page.set(0);
    this.load();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.load();
  }

  exportToExcel(): void {
    const type = this.config().type;
    if (type !== 'categories' && type !== 'brands' && type !== 'customers' && type !== 'suppliers') return;
    this.service.list<MasterRecord>(
      type,
      0,
      100,
      this.search().trim(),
      {
        status: this.statusFilter(),
        city: this.cityFilter(),
        state: this.stateFilter(),
        partyType: this.partyTypeFilter(),
        sortBy: this.sortBy(),
        sortDir: this.sortDir()
      }
    ).subscribe({
      next: response => {
        const items = response.content ?? [];
        if (!items.length) {
          this.toast.info(`No ${this.config().title.toLowerCase()} to export.`, 'Nothing to export');
          return;
        }
        const sheetRows = items.map(item => {
          if (type === 'categories') {
            return {
              Code: item['code'] ?? '',
              Name: item['name'] ?? '',
              Parent: item['parentName'] ?? '',
              Description: item['description'] ?? '',
              'Linked Products': Number(item['productCount'] ?? 0),
              'Active Products': Number(item['activeProductCount'] ?? 0),
              Status: item.active === true ? 'Active' : 'Inactive'
            };
          }
          if (type === 'brands') {
            return {
              Code: item['code'] ?? '',
              Name: item['name'] ?? '',
              'Country of Origin': item['countryOfOrigin'] ?? '',
              Website: item['website'] ?? '',
              Description: item['description'] ?? '',
              'Linked Products': Number(item['productCount'] ?? 0),
              'Active Products': Number(item['activeProductCount'] ?? 0),
              Status: item.active === true ? 'Active' : 'Inactive'
            };
          }
          if (type === 'customers') {
            return {
              Code: item['customerCode'] ?? '',
              Name: item['customerName'] ?? '',
              Type: item['customerType'] ?? '',
              Phone: item['phone'] ?? '',
              Email: item['email'] ?? '',
              City: item['city'] ?? '',
              State: item['state'] ?? '',
              GSTIN: item['gstin'] ?? '',
              'Outstanding Balance': Number(item['outstandingBalance'] ?? 0),
              Status: item.active === true ? 'Active' : 'Inactive'
            };
          }
          return {
            Code: item['supplierCode'] ?? '',
            Name: item['supplierName'] ?? '',
            Type: item['supplierType'] ?? '',
            'Contact Person': item['contactPerson'] ?? '',
            Phone: item['phone'] ?? '',
            Email: item['email'] ?? '',
            City: item['city'] ?? '',
            State: item['state'] ?? '',
            GSTIN: item['gstin'] ?? '',
            'Payment Terms (Days)': Number(item['paymentTermsDays'] ?? 0),
            'Outstanding Payable': Number(item['outstandingBalance'] ?? 0),
            Status: item.active === true ? 'Active' : 'Inactive'
          };
        });
        const worksheet = XLSX.utils.json_to_sheet(sheetRows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, this.config().title);
        XLSX.writeFile(workbook, `${type}-export.xlsx`);
        this.toast.success(`${items.length} records exported to ${type}-export.xlsx.`, 'Export complete');
      },
      error: () => this.toast.error('Unable to export records. Please try again.', 'Export failed')
    });
  }

  openMasterDetails(row: MasterRecord): void {
    const type = this.config().type;
    if ((type !== 'categories' && type !== 'brands') || !row.uuid) return;
    this.selectedMasterDetails.set(row);
    this.selectedMasterUsage.set(null);
    this.masterUsageLoading.set(true);
    this.service.getUsage(type, row.uuid).pipe(
      finalize(() => this.masterUsageLoading.set(false))
    ).subscribe({
      next: usage => this.selectedMasterUsage.set(usage),
      error: () => this.selectedMasterUsage.set(null)
    });
  }

  closeMasterDetails(): void {
    this.selectedMasterDetails.set(null);
    this.selectedMasterUsage.set(null);
  }

  openPartyDetails(row: MasterRecord, initialTab: 'overview' | 'summary' | 'ledger' = 'overview'): void {
    const type = this.config().type;
    if ((type !== 'customers' && type !== 'suppliers') || !row.uuid) return;
    this.selectedPartyDetails.set(row);
    this.partyDetailTab.set(initialTab);
    this.partySummary.set(null);
    this.partyLedger.set(null);
    this.ledgerFromDate.set('');
    this.ledgerToDate.set('');

    if (initialTab === 'summary') {
      this.loadPartySummary();
    } else if (initialTab === 'ledger') {
      this.loadPartyLedger(0);
    }
  }

  setPartyDetailTab(tab: 'overview' | 'summary' | 'ledger'): void {
    this.partyDetailTab.set(tab);
    if (tab === 'summary' && !this.partySummary() && !this.partySummaryLoading()) {
      this.loadPartySummary();
    } else if (tab === 'ledger' && !this.partyLedger() && !this.partyLedgerLoading()) {
      this.loadPartyLedger(0);
    }
  }

  loadPartySummary(): void {
    const party = this.selectedPartyDetails();
    const type = this.config().type;
    if (!party?.uuid || (type !== 'customers' && type !== 'suppliers')) return;
    this.partySummaryLoading.set(true);
    this.service.getPartySummary(type, party.uuid).pipe(
      finalize(() => this.partySummaryLoading.set(false))
    ).subscribe({
      next: summary => this.partySummary.set(summary),
      error: () => this.partySummary.set(null)
    });
  }

  onLedgerDateChange(which: 'from' | 'to', value: string): void {
    if (which === 'from') this.ledgerFromDate.set(value);
    else this.ledgerToDate.set(value);
  }

  loadPartyLedger(page = 0): void {
    const party = this.selectedPartyDetails();
    const type = this.config().type;
    if (!party?.uuid || (type !== 'customers' && type !== 'suppliers') || page < 0) return;
    this.partyLedgerLoading.set(true);
    this.service.getPartyLedger(type, party.uuid, {
      fromDate: this.ledgerFromDate() || undefined,
      toDate: this.ledgerToDate() || undefined,
      page,
      size: 15
    }).pipe(
      finalize(() => this.partyLedgerLoading.set(false))
    ).subscribe({
      next: ledger => this.partyLedger.set(ledger),
      error: () => this.toast.error('Unable to load ledger transactions.', 'Ledger unavailable')
    });
  }

  exportPartyLedger(): void {
    const ledger = this.partyLedger();
    const party = this.selectedPartyDetails();
    const type = this.config().type;
    if (!ledger || !party) return;
    const rows = ledger.entries.map(entry => ({
      Date: entry.transactionDate,
      Type: entry.transactionType,
      Reference: entry.referenceNumber,
      [type === 'customers' ? 'Sale' : 'Purchase']: type === 'customers' ? (entry.salesAmount ?? 0) : (entry.purchaseAmount ?? 0),
      Payment: entry.paymentAmount ?? 0,
      Return: type === 'customers' ? (entry.salesReturnAmount ?? 0) : (entry.purchaseReturnAmount ?? 0),
      Balance: entry.balance ?? 0
    }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Ledger');
    const code = String(party['customerCode'] || party['supplierCode'] || party.uuid);
    XLSX.writeFile(workbook, `${code}-ledger.xlsx`);
    this.toast.success('Ledger exported to Excel.', 'Export complete');
  }

  closePartyDetails(): void {
    this.selectedPartyDetails.set(null);
    this.partySummary.set(null);
    this.partyLedger.set(null);
  }

  openProductView(row: MasterRecord): void {
    if (this.config().type !== 'products' || !row.uuid || this.productViewLoading()) return;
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
    if (this.config().type !== 'products' || !row.uuid || this.barcodeLoading()) return;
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
    this.customerDuplicates.set([]);
    this.historicalCategoryOption.set(null);
    this.historicalBrandOption.set(null);
    this.historicalParentOption.set(null);
    this.form.reset();
    if (this.config().type === 'products') {
      const defaultRate = this.taxRateOptions().find(option => option.name.includes('18.00%'));
      this.form.patchValue({ taxRateUuid: defaultRate?.id ?? null, hsnCode: null, purchasePercentage: 0, salesPercentage: 0 });
    } else if (this.config().type === 'customers') {
      this.form.patchValue({ customerType: 'RETAIL', gstRegistrationType: 'UNREGISTERED' });
    } else if (this.config().type === 'suppliers') {
      this.form.patchValue({ supplierType: 'DISTRIBUTOR', gstRegistrationType: 'UNREGISTERED', paymentTermsDays: 0 });
    }
    this.showForm.set(true);
  }

  openEdit(row: MasterRecord): void {
    if (!this.canUpdate() || !row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot edit record');
      return;
    }
    if (this.supportsStatusAndExport() && row.active === false) {
      this.toast.warning(`Reactivate this ${this.config().singular.toLowerCase()} before editing.`, 'Inactive record');
      return;
    }
    this.editingUuid.set(row.uuid);
    this.customerDuplicates.set([]);
    this.historicalCategoryOption.set(null);
    this.historicalBrandOption.set(null);
    this.historicalParentOption.set(null);

    if (this.config().type === 'products') {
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
    } else if (this.config().type === 'categories') {
      const parentUuid = row['parentUuid'] as string | undefined;
      const parentName = row['parentName'] as string | undefined;
      if (parentUuid && !this.categoryParentOptions().some(opt => opt.id === parentUuid)) {
        this.historicalParentOption.set({ id: parentUuid, name: `${parentName ?? 'Parent'} (Inactive)` });
      }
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
    this.customerDuplicates.set([]);
    this.historicalCategoryOption.set(null);
    this.historicalBrandOption.set(null);
    this.historicalParentOption.set(null);
    this.form.reset();
  }

  save(): void {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    const payload = this.form.getRawValue();
    if (this.config().type === 'customers' && !this.customerDuplicates().length) {
      const phone = payload['phone'] as string | null;
      const email = payload['email'] as string | null;
      const gstin = payload['gstin'] as string | null;
      if (phone?.trim() || email?.trim() || gstin?.trim()) {
        this.submitting.set(true);
        this.service.checkCustomerDuplicates(phone, email, gstin, this.editingUuid()).pipe(
          finalize(() => this.submitting.set(false))
        ).subscribe({
          next: duplicates => {
            if (duplicates.length > 0) {
              this.customerDuplicates.set(duplicates);
            } else {
              this.submitFormPayload(payload);
            }
          },
          error: () => this.submitFormPayload(payload)
        });
        return;
      }
    }
    this.submitFormPayload(payload);
  }

  dismissDuplicateWarning(): void {
    this.customerDuplicates.set([]);
  }

  confirmDuplicateSave(): void {
    if (this.form.invalid || this.submitting()) return;
    this.submitFormPayload(this.form.getRawValue());
  }

  private submitFormPayload(payload: Record<string, unknown>): void {
    if (this.config().type === 'products' && this.editingUuid()) {
      delete payload['taxRateUuid'];
      delete payload['hsnCode'];
    }
    this.submitting.set(true);
    const uuid = this.editingUuid();
    const request = uuid
      ? this.service.update<MasterRecord>(this.config().type, uuid, payload)
      : this.service.create<MasterRecord>(this.config().type, payload);

    request.pipe(finalize(() => this.submitting.set(false))).subscribe({
      next: () => {
        this.showForm.set(false);
        this.customerDuplicates.set([]);
        this.toast.success(`${this.config().singular} ${uuid ? 'updated' : 'created'} successfully.`, `${this.config().singular} saved`);
        this.load();
        if (this.config().type === 'categories') this.loadCategoryParentLookup();
      }
    });
  }

  deactivate(row: MasterRecord): void {
    if (!this.canDeactivate()) return;
    if (!row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot deactivate record');
      return;
    }
    const type = this.config().type;
    const isCatOrBrand = type === 'categories' || type === 'brands';
    const isParty = type === 'customers' || type === 'suppliers';
    const displayName = String(row['name'] ?? row['customerName'] ?? row['supplierName'] ?? '');
    const balance = Number(row['outstandingBalance'] ?? 0);

    this.confirmDialog.set({
      action: 'deactivate',
      row,
      title: `Deactivate ${this.config().singular.toLowerCase()} "${displayName}"?`,
      message: isCatOrBrand
        ? `Deactivating this ${this.config().singular.toLowerCase()} hides it from new product forms while preserving existing products.`
        : isParty
          ? `Deactivating this ${this.config().singular.toLowerCase()} hides it from new transactions while preserving all historical invoices and ledger entries.`
          : `Are you sure you want to deactivate this ${this.config().singular.toLowerCase()}?`,
      confirmLabel: `Deactivate ${this.config().singular}`,
      usage: null,
      usageLoading: isCatOrBrand,
      balanceWarning: isParty && balance !== 0
        ? `This ${this.config().singular.toLowerCase()} has an open ${type === 'customers' ? 'receivable' : 'payable'} balance of ${this.formatCurrency(balance)}. Financial balances will remain preserved in the ledger.`
        : null
    });

    if (isCatOrBrand) {
      this.service.getUsage(type, row.uuid).subscribe({
        next: usage => {
          const current = this.confirmDialog();
          if (current && current.row.uuid === row.uuid) {
            this.confirmDialog.set({ ...current, usage, usageLoading: false });
          }
        },
        error: () => {
          const current = this.confirmDialog();
          if (current && current.row.uuid === row.uuid) {
            this.confirmDialog.set({ ...current, usageLoading: false });
          }
        }
      });
    }
  }

  reactivate(row: MasterRecord): void {
    if (!this.canReactivate() || !this.supportsStatusAndExport() || !row.uuid) return;
    const type = this.config().type as 'categories' | 'brands' | 'customers' | 'suppliers';
    const displayName = String(row['name'] ?? row['customerName'] ?? row['supplierName'] ?? '');
    const isCatOrBrand = type === 'categories' || type === 'brands';
    this.confirmDialog.set({
      action: 'reactivate',
      row,
      title: `Reactivate ${this.config().singular.toLowerCase()} "${displayName}"?`,
      message: `Reactivating this ${this.config().singular.toLowerCase()} restores it for editing and new transactions.`,
      confirmLabel: `Reactivate ${this.config().singular}`,
      usage: null,
      usageLoading: isCatOrBrand
    });

    if (isCatOrBrand) {
      this.service.getUsage(type, row.uuid).subscribe({
        next: usage => {
          const current = this.confirmDialog();
          if (current && current.row.uuid === row.uuid) {
            this.confirmDialog.set({ ...current, usage, usageLoading: false });
          }
        },
        error: () => {
          const current = this.confirmDialog();
          if (current && current.row.uuid === row.uuid) {
            this.confirmDialog.set({ ...current, usageLoading: false });
          }
        }
      });
    }
  }

  closeConfirmDialog(): void {
    if (this.confirmSubmitting()) return;
    this.confirmDialog.set(null);
  }

  executeConfirmAction(): void {
    const dialog = this.confirmDialog();
    if (!dialog || this.confirmSubmitting() || !dialog.row.uuid) return;
    this.confirmSubmitting.set(true);

    const request = dialog.action === 'deactivate'
      ? this.service.deactivate(this.config().type, dialog.row.uuid)
      : this.service.reactivate(this.config().type as 'categories' | 'brands' | 'customers' | 'suppliers', dialog.row.uuid);

    request.pipe(finalize(() => this.confirmSubmitting.set(false))).subscribe({
      next: () => {
        this.confirmDialog.set(null);
        this.toast.success(
          `${this.config().singular} ${dialog.action === 'deactivate' ? 'deactivated' : 'reactivated'} successfully.`,
          `${this.config().singular} updated`
        );
        this.load();
        if (this.config().type === 'categories') this.loadCategoryParentLookup();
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
    if (key === 'productCount') {
      const total = Number(value ?? 0);
      const activeCount = Number(row['activeProductCount'] ?? 0);
      return total === 0 ? '0' : `${total} (${activeCount} active)`;
    }
    if (value === null || value === undefined || value === '') return '—';
    if (['purchasePrice', 'sellingPrice', 'outstandingBalance'].includes(key)) {
      return this.formatCurrency(value);
    }
    return String(value);
  }

  trackByUuid(index: number, row: MasterRecord): string { return row.uuid || String(row['id'] ?? index); }
}
