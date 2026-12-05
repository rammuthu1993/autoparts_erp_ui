import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { SalesCancellationDialogComponent } from '../../components/sales-cancellation-dialog/sales-cancellation-dialog.component';
import { SalesPaymentDialogComponent } from '../../components/sales-payment-dialog/sales-payment-dialog.component';
import { SalesDetailsDialogComponent } from '../../components/sales-details-dialog/sales-details-dialog.component';
import { SalesCreateDialogComponent } from '../../components/sales-create-dialog/sales-create-dialog.component';
import { CommonModule, DatePipe } from '@angular/common';
import { FormArray, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { finalize, forkJoin, of } from 'rxjs';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { Router } from '@angular/router';
import { ToastService } from '../../../../core/notifications/toast.service';
import {
  CustomerLookup, FundType, PaymentMethod, ProductLookup, SalePaymentRequest, SaleResponse,
  SalesCancellationPreviewResponse, SalesCancellationRefundResponse,
  SalesCancellationResponse, SalesCancelRequest, SupplyType, SalesStatusOption, SalesSummary
} from '../../models/sales.model';

interface SalesTaxPreview {
  subtotal: number;
  discount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  roundOffAmount: number;
  grandTotal: number;
  missingTaxProducts: string[];
}
import { SalesService } from '../../services/sales.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

@Component({
  selector: 'app-sales-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, DatePipe, SalesCancellationDialogComponent, SalesPaymentDialogComponent, SalesDetailsDialogComponent, SalesCreateDialogComponent, SkeletonComponent, AppIconComponent, AppTooltipDirective],
  templateUrl: './sales-page.component.html',
  styleUrl: './sales-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SalesPageComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(SalesService);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  readonly isBillingPage = signal(false);

  readonly rows = signal<SaleResponse[]>([]);
  readonly products = signal<ProductLookup[]>([]);
  readonly availableStock = signal<Record<string, number>>({});
  readonly stockLoaded = signal(false);
  readonly cashRegisterLoaded = signal(false);
  readonly cashRegisterCheckLoading = signal(false);
  readonly hasActiveCashRegister = signal(true);
  readonly customers = signal<CustomerLookup[]>([]);
  readonly statusOptions = signal<SalesStatusOption[]>([]);
  readonly paymentStatusOptions = signal<SalesStatusOption[]>([]);
  readonly returnStatusBySale = signal<Record<string, string>>({});
  readonly saleReturns = signal<any[]>([]);
  readonly selectedSale = signal<SaleResponse | null>(null);
  readonly taxPreview = signal<SalesTaxPreview>({
    subtotal: 0, discount: 0, taxableAmount: 0,
    cgstAmount: 0, sgstAmount: 0, igstAmount: 0,
    roundOffAmount: 0, grandTotal: 0, missingTaxProducts: []
  });
  readonly page = signal(0);
  readonly size = signal(20);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);
  readonly summary = signal<SalesSummary | null>(null);
  readonly search = signal('');
  readonly statusFilter = signal('');
  readonly paymentFilter = signal('');
  readonly fromDateFilter = signal('');
  readonly toDateFilter = signal('');
  readonly paymentMethodFilter = signal('');
  readonly customerFilter = signal('');
  readonly returnStatusFilter = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly showCreate = signal(false);
  readonly editingDraftUuid = signal<string | null>(null);
  readonly editingInitialPayments = signal<SalePaymentRequest[]>([]);
  readonly showPayment = signal(false);
  readonly paymentSaving = signal(false);
  readonly showCancelDialog = signal(false);
  readonly cancelPreview = signal<SalesCancellationPreviewResponse | null>(null);
  readonly cancelPreviewLoading = signal(false);
  readonly cancelling = signal(false);
  readonly cancellationDetails = signal<SalesCancellationResponse | null>(null);
  readonly confirmingRefundUuid = signal<string | null>(null);
  readonly canCreate = computed(() => this.auth.hasPermission('SALES.CREATE'));
  readonly canComplete = computed(() => this.auth.hasPermission('SALES.COMPLETE'));
  readonly canCancel = computed(() => this.auth.hasPermission('SALES.CANCEL'));
  readonly canCancelIssued = computed(() => this.auth.hasPermission('SALES.CANCEL_ISSUED'));
  readonly canPay = computed(() => this.auth.hasPermission('SALES.PAYMENT_RECORD'));
  readonly paymentMethods: PaymentMethod[] = ['CASH', 'UPI', 'CARD', 'BANK'];
  readonly refundMethods: Exclude<PaymentMethod, 'CREDIT'>[] = ['CASH', 'UPI', 'CARD', 'BANK'];
  readonly paymentMethodOptions: { value: PaymentMethod; label: string }[] = [
    { value: 'CASH', label: 'Cash' },
    { value: 'UPI', label: 'UPI' },
    { value: 'CARD', label: 'Card' },
    { value: 'BANK', label: 'Bank transfer' },
    { value: 'CREDIT', label: 'Credit / Pay later' }
  ];

  readonly form = this.fb.group({
    customerUuid: [''],
    saleDate: [this.todayLocal(), Validators.required],
    supplyType: ['INTRA_STATE' as SupplyType, Validators.required],
    notes: ['', Validators.maxLength(1000)],
    paymentMethod: ['CREDIT' as PaymentMethod, Validators.required],
    fundType: ['PETTY_CASH' as FundType],
    amountReceived: [0 as number, [Validators.min(0)]],
    products: this.fb.array([this.createLine()])
  });

  readonly paymentForm = this.fb.group({
    paymentMethod: ['CASH' as PaymentMethod, Validators.required],
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: [''],
    notes: ['']
  });

  readonly cancelForm = this.fb.group({
    reason: ['', [Validators.required, Validators.maxLength(500)]],
    refundMethod: ['CASH' as Exclude<PaymentMethod, 'CREDIT'>, Validators.required],
    refundReference: ['', [Validators.maxLength(100)]],
    confirmExternalRefund: [false],
    notes: ['', [Validators.maxLength(1000)]]
  });

  get productLines(): FormArray { return this.form.controls.products as FormArray; }

  ngOnInit(): void {
    const billingRoute = this.router.url.split('?')[0].endsWith('/operations/sales/billing');
    this.isBillingPage.set(billingRoute);
    if (billingRoute) {
      if (!this.canCreate()) { this.router.navigate(['/operations/sales']); return; }
      this.loadCashRegisterEligibility();
      const editUuid = this.router.parseUrl(this.router.url).queryParams['edit'];
      if (typeof editUuid === 'string' && editUuid.trim()) {
        this.openSaleEditor(editUuid);
      } else {
        this.openCreate();
      }
    } else {
      this.load();
      this.loadSummary();
    }
    this.loadLookups();
    if (!billingRoute) this.loadStock();
    this.form.valueChanges.subscribe(() => {
      this.refreshTaxPreview();
      this.productLines.controls.forEach((_, index) => this.validateSaleLine(index));
    });
    this.refreshTaxPreview();
  }

  private createLine() {
    return this.fb.group({
      productUuid: [''],
      quantity: [1, [Validators.required, Validators.min(0.001)]],
      unitPrice: [0, [Validators.required, Validators.min(0)]],
      discountAmount: [0, [Validators.min(0)]]
    });
  }

  addLine(count = 1): void {
    for (let i = 0; i < count; i++) this.productLines.push(this.createLine());
    this.refreshTaxPreview();
  }

  removeLine(index: number): void {
    if (this.productLines.length > 1) this.productLines.removeAt(index);
    else this.productLines.at(index).reset({ productUuid: '', quantity: 1, unitPrice: 0, discountAmount: 0 });
    this.refreshTaxPreview();
  }

  scanProductBarcode(rawCode: string): void {
    const code = rawCode.trim();
    if (!code || this.saving()) return;

    this.service.productByBarcode(code).subscribe({
      next: product => {
        if (!product?.active) {
          this.toast.error('This barcode belongs to an inactive product.');
          return;
        }

        const existingIndex = this.productLines.controls.findIndex(
          line => line.get('productUuid')?.value === product.uuid
        );
        if (existingIndex >= 0) {
          const line = this.productLines.at(existingIndex);
          line.get('quantity')?.setValue(Number(line.get('quantity')?.value ?? 0) + 1);
          this.validateSaleLine(existingIndex);
          this.refreshTaxPreview();
          this.toast.success(`${product.name}: quantity increased by 1.`);
          return;
        }

        let targetIndex = this.productLines.controls.findIndex(
          line => !line.get('productUuid')?.value
        );
        if (targetIndex < 0) {
          this.addLine(1);
          targetIndex = this.productLines.length - 1;
        }

        this.products.update(items => items.some(item => item.uuid === product.uuid)
          ? items
          : [...items, product]);
        this.productLines.at(targetIndex).patchValue({
          productUuid: product.uuid,
          quantity: 1,
          discountAmount: 0
        });
        this.onProductSelected(targetIndex);
        this.toast.success(`${product.name} added from barcode.`);
      },
      error: error => this.toast.error(
        error?.status === 404
          ? `No active product found for barcode "${code}".`
          : error?.error?.message || 'Barcode lookup failed. Check the scanner input and try again.'
      )
    });
  }

  onProductSelected(index: number): void {
    const line = this.productLines.at(index);
    const product = this.products().find(item => item.uuid === line.get('productUuid')?.value);
    if (product) {
      line.patchValue({ unitPrice: product.sellingPrice, discountAmount: 0 });
      this.validateSaleLine(index);
      if (index === this.productLines.length - 1) this.addLine(1);
    }
    this.refreshTaxPreview();
  }

  availableQuantity(productUuid: string | null | undefined): number | null {
    if (!productUuid || !this.stockLoaded()) return null;
    return this.availableStock()[productUuid] ?? 0;
  }

  selectedProductForLine(index: number): ProductLookup | undefined {
    const productUuid = this.productLines.at(index)?.get('productUuid')?.value;
    if (!productUuid) return undefined;
    return this.products().find(item => item.uuid === productUuid);
  }

  lineHasEffectiveTax(product: ProductLookup | undefined): boolean {
    if (!product) return false;
    const saleDate = this.form.controls.saleDate.value || this.todayLocal();
    const startsAfter = !!product.taxEffectiveFrom && saleDate < product.taxEffectiveFrom;
    const endedBefore = !!product.taxEffectiveTo && saleDate >= product.taxEffectiveTo;
    return product.gstRate !== null && product.gstRate !== undefined
      && product.cgstRate !== null && product.cgstRate !== undefined
      && product.sgstRate !== null && product.sgstRate !== undefined
      && product.igstRate !== null && product.igstRate !== undefined
      && !startsAfter && !endedBefore;
  }

  lineTaxableAmount(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitPrice = this.roundMoney(Math.max(0, Number(line.get('unitPrice')?.value ?? 0)));
    const discount = this.roundMoney(Math.max(0, Number(line.get('discountAmount')?.value ?? 0)));
    return this.roundMoney(Math.max(0, this.roundMoney(quantity * unitPrice) - discount));
  }

  lineTaxAmount(index: number): number {
    const product = this.selectedProductForLine(index);
    if (!this.lineHasEffectiveTax(product) || !product) return 0;
    const taxable = this.lineTaxableAmount(index);
    if (taxable <= 0) return 0;
    const supplyType = this.form.controls.supplyType.value;
    if (supplyType === 'INTRA_STATE') {
      return this.roundMoney(
        this.calculateTaxAmount(taxable, Number(product.cgstRate))
        + this.calculateTaxAmount(taxable, Number(product.sgstRate))
      );
    }
    return this.calculateTaxAmount(taxable, Number(product.igstRate));
  }

  lineTotalAmount(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    return this.roundMoney(this.lineTaxableAmount(index) + this.lineTaxAmount(index));
  }

  selectedLinesCount(): number {
    return this.productLines.controls.filter(line => !!line.get('productUuid')?.value).length;
  }

  totalLineQuantity(): number {
    return this.productLines.controls
      .filter(line => !!line.get('productUuid')?.value)
      .reduce((sum, line) => sum + Math.max(0, Number(line.get('quantity')?.value ?? 0)), 0);
  }

  goToCashRegister(): void {
    this.router.navigate(['/operations/cash-register']);
  }

  private loadCashRegisterEligibility(): void {
    if (typeof this.service.cashRegisters !== 'function') {
      this.hasActiveCashRegister.set(true);
      this.cashRegisterLoaded.set(true);
      return;
    }
    this.cashRegisterCheckLoading.set(true);
    this.service.cashRegisters().subscribe({
      next: registers => {
        const activeExists = Array.isArray(registers) && registers.some(register => register?.active !== false);
        this.hasActiveCashRegister.set(activeExists);
        this.cashRegisterLoaded.set(true);
        this.cashRegisterCheckLoading.set(false);
      },
      error: () => {
        // Keep backend validation as authoritative fallback if register check fails transiently.
        this.cashRegisterLoaded.set(false);
        this.cashRegisterCheckLoading.set(false);
      }
    });
  }

  validateSaleLine(index: number): void {
    const line = this.productLines.at(index);
    if (!line) return;
    const productUuid = line.get('productUuid')?.value as string | null;
    const quantityControl = line.get('quantity');
    const qty = Number(quantityControl?.value ?? 0);
    const available = this.availableQuantity(productUuid);
    const duplicate = !!productUuid && this.productLines.controls.some((other, i) =>
      i !== index && other.get('productUuid')?.value === productUuid
    );
    const errors: Record<string, boolean> = {};
    if (available !== null && qty > available) errors['insufficientStock'] = true;
    if (duplicate) errors['duplicateProduct'] = true;
    const existing = { ...(quantityControl?.errors ?? {}) };
    delete existing['insufficientStock'];
    delete existing['duplicateProduct'];
    quantityControl?.setErrors({ ...existing, ...errors });
    if (!Object.keys(existing).length && !Object.keys(errors).length) quantityControl?.setErrors(null);
    this.validateDiscount(index);
  }

  validateDiscount(index: number): void {
    const line = this.productLines.at(index);
    if (!line) return;
    const quantity = Number(line.get('quantity')?.value ?? 0);
    const price = Number(line.get('unitPrice')?.value ?? 0);
    const discountControl = line.get('discountAmount');
    const discount = Number(discountControl?.value ?? 0);
    const errors = { ...(discountControl?.errors ?? {}) };
    delete errors['exceedsLineValue'];
    if (discount > quantity * price) errors['exceedsLineValue'] = true;
    discountControl?.setErrors(Object.keys(errors).length ? errors : null);
  }

  fieldError(control: any): string | null {
    // Show validation as the user types; do not wait for blur/touched.
    if (!control || (!control.touched && !control.dirty)) return null;
    if (control.hasError('required')) return 'This field is required.';
    if (control.hasError('min')) return 'Enter a value greater than or equal to the minimum.';
    if (control.hasError('insufficientStock')) return `Only ${this.availableQuantity(control.parent?.get('productUuid')?.value) ?? 0} available. Reduce the quantity.`;
    if (control.hasError('duplicateProduct')) return 'This product is already added. Update its quantity in the existing row.';
    if (control.hasError('exceedsLineValue')) return 'Discount cannot exceed the line amount (quantity × unit price).';
    if (control.hasError('maxlength')) return 'Maximum allowed length exceeded.';
    return null;
  }

  private roundMoney(value: number): number {
    // Matches BigDecimal.setScale(2, HALF_UP) for non-negative invoice amounts.
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private calculateTaxAmount(taxableAmount: number, rate: number): number {
    // Backend: percentage division at scale 6 HALF_UP, then money scale 2 HALF_UP.
    const scaleSix = Math.round((taxableAmount * rate / 100 + Number.EPSILON) * 1_000_000) / 1_000_000;
    return this.roundMoney(scaleSix);
  }

  private refreshTaxPreview(): void {
    const raw = this.form.getRawValue();
    let subtotal = 0;
    let discountTotal = 0;
    let taxableTotal = 0;
    let cgstTotal = 0;
    let sgstTotal = 0;
    let igstTotal = 0;
    const missingTaxProducts: string[] = [];

    for (const line of raw.products ?? []) {
      if (!line.productUuid) continue;
      const product = this.products().find(item => item.uuid === line.productUuid);
      if (!product) continue;

      const quantity = Number(line.quantity ?? 0);
      const unitPrice = this.roundMoney(Number(line.unitPrice ?? 0));
      const gross = this.roundMoney(quantity * unitPrice);
      const discount = this.roundMoney(Number(line.discountAmount ?? 0));
      const taxable = this.roundMoney(Math.max(0, gross - discount));

      subtotal = this.roundMoney(subtotal + gross);
      discountTotal = this.roundMoney(discountTotal + discount);
      taxableTotal = this.roundMoney(taxableTotal + taxable);

      const saleDate = raw.saleDate || this.todayLocal();
      const mappingStartsAfterSale = !!product.taxEffectiveFrom && saleDate < product.taxEffectiveFrom;
      const mappingEndedBeforeSale = !!product.taxEffectiveTo && saleDate >= product.taxEffectiveTo;
      if (product.gstRate === null || product.gstRate === undefined
          || product.cgstRate === null || product.cgstRate === undefined
          || product.sgstRate === null || product.sgstRate === undefined
          || product.igstRate === null || product.igstRate === undefined
          || mappingStartsAfterSale || mappingEndedBeforeSale) {
        missingTaxProducts.push(`${product.productCode} · ${product.name}`);
        continue;
      }

      if (raw.supplyType === 'INTRA_STATE') {
        cgstTotal = this.roundMoney(cgstTotal + this.calculateTaxAmount(taxable, Number(product.cgstRate)));
        sgstTotal = this.roundMoney(sgstTotal + this.calculateTaxAmount(taxable, Number(product.sgstRate)));
      } else {
        igstTotal = this.roundMoney(igstTotal + this.calculateTaxAmount(taxable, Number(product.igstRate)));
      }
    }

    const unroundedTotal = this.roundMoney(taxableTotal + cgstTotal + sgstTotal + igstTotal);
    const grandTotal = Math.round(unroundedTotal);
    const roundOffAmount = this.roundMoney(grandTotal - unroundedTotal);
    const previousGrandTotal = this.taxPreview().grandTotal;
    this.taxPreview.set({
      subtotal, discount: discountTotal, taxableAmount: taxableTotal,
      cgstAmount: cgstTotal, sgstAmount: sgstTotal, igstAmount: igstTotal,
      roundOffAmount, grandTotal, missingTaxProducts
    });
    const selectedMethod = this.form.controls.paymentMethod.value;
    const currentReceived = Number(this.form.controls.amountReceived.value ?? 0);
    if (selectedMethod && selectedMethod !== 'CREDIT' && currentReceived === previousGrandTotal) {
      this.form.controls.amountReceived.setValue(grandTotal, { emitEvent: false });
    }
  }

  private loadStock(): void {
    this.stockLoaded.set(false);
    this.service.stock(0).subscribe({
      next: first => {
        const pages = Math.max(1, Number(first.totalPages ?? 1));
        const remaining = Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 1);
        const requests = remaining.map(page => this.service.stock(page));
        (requests.length ? forkJoin(requests) : of([])).subscribe({
          next: rest => {
            const records = [...(first.content ?? []), ...rest.flatMap(page => page.content ?? [])];
            const stock: Record<string, number> = {};
            for (const item of records) stock[item.productUuid] = Number(item.quantity ?? 0);
            this.availableStock.set(stock);
            this.stockLoaded.set(true);
            this.productLines.controls.forEach((_, index) => this.validateSaleLine(index));
          },
          error: error => {
            this.availableStock.set({});
            this.stockLoaded.set(false);
            this.toast.error(error?.error?.message || 'Could not load inventory availability. Check your inventory-view permission and retry.');
          }
        });
      },
      error: error => {
        this.availableStock.set({});
        this.stockLoaded.set(false);
        this.toast.error(error?.error?.message || 'Could not load inventory availability. Check your inventory-view permission and retry.');
      }
    });
  }

  retryStockLoad(): void { this.loadStock(); }

  private loadLookups(): void {
    this.service.statusOptions().subscribe({ next: options => this.statusOptions.set(options ?? []) });
    this.service.paymentStatusOptions().subscribe({ next: options => this.paymentStatusOptions.set(options ?? []) });
    this.service.products().subscribe({
      next: response => {
        const active = (response.content ?? []).filter(product => product.active);
        const activeUuids = new Set(active.map(product => product.uuid));
        const retained = this.products().filter(product => !activeUuids.has(product.uuid));
        this.products.set([...active, ...retained]);
      }
    });
    this.service.customers().subscribe({
      next: response => this.customers.set((response.content ?? []).filter(customer => customer.active))
    });
  }

  load(): void {
    this.loading.set(true);
    this.service.list(this.page(), this.size(), this.search(), this.statusFilter(), this.paymentFilter(), {
      fromDate: this.fromDateFilter() || undefined,
      toDate: this.toDateFilter() || undefined,
      customerUuid: this.customerFilter() || undefined,
      paymentMethod: this.paymentMethodFilter() || undefined,
      returnStatus: this.returnStatusFilter() || undefined
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: response => {
          const pageRows = response.content ?? [];
          this.rows.set(pageRows);
          this.totalPages.set(response.totalPages ?? 0);
          this.totalElements.set(response.totalElements ?? 0);
          this.loadReturnStatuses(pageRows);
        }
      });
  }

  private loadSummary(): void {
    this.service.summary(this.fromDateFilter() || undefined, this.toDateFilter() || undefined)
      .subscribe({ next: value => this.summary.set(value), error: () => this.summary.set(null) });
  }

  private loadReturnStatuses(sales: SaleResponse[]): void {
    // The backend already returns returnStatus and return aggregates in each
    // paged SalesResponse. Do not issue per-row invoice/return requests.
    const statuses: Record<string, string> = {};
    for (const sale of sales) {
      statuses[sale.uuid] = sale.returnStatus || 'NO_RETURNS';
    }
    this.returnStatusBySale.set(statuses);
  }


  applyFilters(): void {
    if (this.fromDateFilter() && this.toDateFilter() && this.fromDateFilter() > this.toDateFilter()) {
      this.toast.error('From date cannot be later than to date.');
      return;
    }
    this.page.set(0);
    this.loadSummary();
    this.load();
  }
  changePageSize(value: string | number): void {
    const next = Number(value);
    if (![20, 50, 100].includes(next)) return;
    this.size.set(next);
    this.page.set(0);
    this.load();
  }

  clearFilters(): void {
    this.search.set('');
    this.statusFilter.set('');
    this.paymentFilter.set('');
    this.fromDateFilter.set('');
    this.toDateFilter.set('');
    this.paymentMethodFilter.set('');
    this.customerFilter.set('');
    this.returnStatusFilter.set('');
    this.page.set(0);
    this.loadSummary();
    this.load();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.load();
  }

  openCreate(): void {
    if (!this.canCreate()) return;
    this.editingDraftUuid.set(null);
    this.editingInitialPayments.set([]);
    this.loadCashRegisterEligibility();
    this.loadStock();
    this.form.reset({
      customerUuid: '', saleDate: this.todayLocal(),
      supplyType: 'INTRA_STATE', notes: '',
      paymentMethod: 'CREDIT', amountReceived: 0
    });
    this.productLines.clear();
    this.productLines.push(this.createLine());
    this.showCreate.set(true);
    this.refreshTaxPreview();
  }

  editDraft(sale: SaleResponse): void {
    const isDraft = sale.status === 'DRAFT';
    const isPartiallyPaid = sale.status === 'COMPLETED'
      && String(sale.paymentStatus ?? '').toUpperCase() === 'PARTIALLY_PAID';
    if ((!isDraft && !isPartiallyPaid) || !this.canCreate() || this.saving()) return;

    // Always open the dedicated billing route. The invoice UUID is carried in
    // the URL so the editor can be restored on refresh/direct navigation.
    this.router.navigate(['/operations/sales/billing'], {
      queryParams: { edit: sale.uuid }
    });
  }

  private openSaleEditor(uuid: string): void {
    this.service.get(uuid).subscribe({
      next: detail => {
        const isDraft = detail.status === 'DRAFT';
        const isPartiallyPaid = detail.status === 'COMPLETED'
          && String(detail.paymentStatus ?? '').toUpperCase() === 'PARTIALLY_PAID';
        if (!isDraft && !isPartiallyPaid) {
          this.toast.error('Only draft and partially paid invoices can be opened for editing.');
          this.router.navigate(['/operations/sales']);
          return;
        }

        this.editingDraftUuid.set(detail.uuid);
        this.editingInitialPayments.set((detail.payments ?? []).map(payment => ({
          paymentMethod: payment.paymentMethod,
          amount: Number(payment.amount),
          referenceNumber: payment.referenceNumber,
          notes: payment.notes
        })));

        const known = this.products();
        const knownUuids = new Set(known.map(product => product.uuid));
        const missingProducts: ProductLookup[] = (detail.products ?? [])
          .filter(line => !knownUuids.has(line.productUuid))
          .map(line => ({
            uuid: line.productUuid, productCode: line.productCode, partNo: line.productCode,
            name: line.productName, sellingPrice: Number(line.unitPrice), unit: line.unit,
            active: true, hsnCode: line.hsnCode, gstRate: line.gstRate,
            cgstRate: line.cgstRate, sgstRate: line.sgstRate, igstRate: line.igstRate
          }));
        if (missingProducts.length) this.products.set([...known, ...missingProducts]);

        this.form.reset({
          customerUuid: detail.customerUuid || '',
          saleDate: detail.saleDate,
          supplyType: detail.supplyType || 'INTRA_STATE',
          notes: detail.notes || '',
          paymentMethod: 'CREDIT',
          amountReceived: 0
        });
        this.productLines.clear();
        for (const line of detail.products ?? []) {
          this.productLines.push(this.fb.group({
            productUuid: [line.productUuid, Validators.required],
            quantity: [Number(line.quantity), [Validators.required, Validators.min(0.001)]],
            unitPrice: [Number(line.unitPrice), [Validators.required, Validators.min(0)]],
            discountAmount: [Number(line.discountAmount || 0), [Validators.min(0)]]
          }));
        }
        this.productLines.push(this.createLine());
        this.showCreate.set(true);
        this.refreshTaxPreview();
      },
      error: error => {
        this.toast.error(error?.error?.message || 'Could not load the invoice for editing.');
        this.router.navigate(['/operations/sales']);
      }
    });
  }

  closeCreate(): void {
    if (this.saving()) return;
    if (this.isBillingPage()) { this.router.navigate(['/operations/sales']); return; }
    this.showCreate.set(false);
  }

  createSale(completeAfterCreate = false): void {
    if (this.cashRegisterLoaded() && !this.hasActiveCashRegister()) {
      this.toast.error('Create an active cash register in Cash Register before billing.');
      return;
    }
    this.refreshTaxPreview();
    if (this.taxPreview().missingTaxProducts.length) {
      this.toast.error('A selected product has no tax mapping effective on the sale date. Refresh products or correct its tax mapping.');
      return;
    }
    const selectedLines = this.productLines.controls
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => !!line.get('productUuid')?.value);
    if (!selectedLines.length) {
      this.toast.error('Add at least one product before saving the invoice.');
      return;
    }
    selectedLines.forEach(({ line, index }) => {
      line.markAllAsTouched();
      this.validateSaleLine(index);
    });
    if (!this.stockLoaded() && completeAfterCreate) {
      this.toast.error('Inventory availability could not be verified. Retry loading stock before completing this invoice.');
      return;
    }
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const customer = this.customers().find(item => item.uuid === raw.customerUuid);
    // Advance payments must be persisted even when the invoice is saved as a draft.
    const amountReceived = Number(raw.amountReceived ?? 0);
    const paymentMethod = raw.paymentMethod as PaymentMethod;
    if (paymentMethod !== 'CREDIT' && completeAfterCreate && amountReceived <= 0) {
      this.toast.error('Enter the amount received, or choose Credit / Pay later.');
      return;
    }
    if (amountReceived < 0 || amountReceived > this.taxPreview().grandTotal) {
      this.toast.error('Amount received must be between zero and the invoice total.');
      return;
    }
    if (paymentMethod === 'CREDIT' && amountReceived > 0) {
      this.toast.error('Choose a payment method when recording an advance amount.');
      return;
    }
    const request = {
      customerUuid: raw.customerUuid || undefined,
      customerName: customer?.customerName,
      customerPhone: customer?.phone,
      saleDate: raw.saleDate!,
      supplyType: raw.supplyType!,
      notes: raw.notes || undefined,
      products: (raw.products ?? []).filter(line => !!line.productUuid).map(line => ({
        productUuid: line.productUuid!,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        discountAmount: Number(line.discountAmount ?? 0)
      })),
      payments: this.editingDraftUuid()
        ? this.editingInitialPayments()
        : amountReceived > 0
          ? [{ paymentMethod, fundType: (raw.fundType ?? (paymentMethod === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT')) as FundType, amount: amountReceived }]
          : []
    };
    this.saving.set(true);
    const saveRequest = this.editingDraftUuid()
      ? this.service.updateDraft(this.editingDraftUuid()!, request)
      : this.service.create(request);
    saveRequest.subscribe({
      next: sale => {
        this.editingDraftUuid.set(null);
        this.editingInitialPayments.set([]);

        // Saving a draft and completing an invoice are different user actions.
        // For completion, stay on the billing route until the backend confirms
        // that inventory/payment posting and the invoice status transition succeeded.
        if (!completeAfterCreate) {
          this.saving.set(false);
          this.showCreate.set(false);
          if (this.isBillingPage()) {
            this.router.navigate(['/operations/sales'], {
              queryParams: { status: 'DRAFT', created: sale.uuid }
            });
          }
          this.toast.success(`Draft ${sale.invoiceNumber} created.`, 'Sales draft created');
          this.load();
          this.openDetails(sale.uuid);
          return;
        }

        this.service.complete(sale.uuid).pipe(
          finalize(() => this.saving.set(false))
        ).subscribe({
          next: completed => {
            this.showCreate.set(false);
            if (this.isBillingPage()) {
              this.router.navigate(['/operations/sales'], {
                queryParams: { status: 'COMPLETED', created: completed.uuid }
              });
            }
            this.toast.success(`Invoice ${completed.invoiceNumber} completed and inventory updated.`, 'Invoice completed');
            this.load();
            this.openDetails(completed.uuid);
          },
          error: error => {
            // Keep the user on the billing workflow's destination only after a
            // confirmed completion. The saved draft remains available to recover.
            this.toast.error(error?.error?.message || 'The draft was saved, but invoice completion failed. The draft is still available in Sales Invoices; resolve the issue and complete it there.');
            this.load();
            if (this.isBillingPage()) {
              this.router.navigate(['/operations/sales'], {
                queryParams: { status: 'DRAFT', created: sale.uuid }
              });
            }
            this.openDetails(sale.uuid);
          }
        });
      },
      error: error => {
        this.saving.set(false);
        const message = error?.error?.message || error?.error?.detail || 'Sale could not be saved. Verify the entered values and available stock.';
        this.toast.error(message);
      }
    });
  }

  onCreatePaymentMethodChange(): void {
    const method = this.form.controls.paymentMethod.value;
    if (method && method !== 'CREDIT') {
      this.form.controls.fundType.setValue(method === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT');
      this.form.controls.amountReceived.setValue(this.taxPreview().grandTotal);
    } else {
      this.form.controls.amountReceived.setValue(0);
    }
  }

  onPaymentMethodChange(): void {
    const method = this.paymentForm.controls.paymentMethod.value;
    this.paymentForm.controls.fundType.setValue(method === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT');
  }

  fundLabel(fundType?: string | null): string {
    return fundType === 'ACCOUNT' ? 'Account' : (fundType === 'PETTY_CASH' ? 'Petty Cash' : '');
  }

  createBalancePreview(): number {
    const received = Number(this.form.controls.amountReceived.value ?? 0);
    return Math.max(0, this.taxPreview().grandTotal - received);
  }

  paymentMethodLabel(value: PaymentMethod | string): string {
    return this.paymentMethodOptions.find(option => option.value === value)?.label ?? value;
  }

  openDetails(uuid: string): void {
    this.cancellationDetails.set(null);
    this.saleReturns.set([]);
    this.service.get(uuid).subscribe({
      next: sale => {
        this.selectedSale.set(sale);
        if (sale.status === 'CANCELLED') {
          this.loadCancellationDetails(sale.uuid);
        } else {
          this.service.returns(sale.uuid).subscribe({
            next: returns => this.saleReturns.set(returns ?? []),
            error: () => this.saleReturns.set([])
          });
        }
      }
    });
  }

  private loadCancellationDetails(uuid: string): void {
    this.service.getCancellation(uuid).subscribe({
      next: details => this.cancellationDetails.set(details),
      error: () => this.cancellationDetails.set(null)
    });
  }

  closeDetails(): void {
    this.selectedSale.set(null);
    this.cancellationDetails.set(null);
    this.saleReturns.set([]);
  }

  returnedQuantity(salesProductUuid: string): number {
    return this.saleReturns().reduce((total, ret) => total + (ret.products ?? [])
      .filter((line: any) => line.salesProductUuid === salesProductUuid)
      .reduce((lineTotal: number, line: any) => lineTotal + Number(line.quantity ?? 0), 0), 0);
  }

  netQuantity(item: { uuid: string; quantity: number }): number {
    return Math.max(0, Number(item.quantity ?? 0) - this.returnedQuantity(item.uuid));
  }

  totalReturnCredit(): number {
    return this.saleReturns().reduce((total, ret) => total + Number(ret.totalReturnAmount ?? 0), 0);
  }

  totalReturnRefunded(): number {
    return this.saleReturns().reduce((total, ret) => total + Number(ret.refundedAmount ?? 0), 0);
  }

  netInvoiceValue(grandTotal: number): number {
    return this.roundMoney(Math.max(0, Number(grandTotal ?? 0) - this.totalReturnCredit()));
  }

  returnedAmountForSale(sale: SaleResponse): number {
    if (this.selectedSale()?.uuid === sale.uuid && this.saleReturns().length) {
      return this.roundMoney(this.totalReturnCredit());
    }
    return this.roundMoney(Number(sale.returnedAmount ?? 0));
  }

  refundedAmountForSale(sale: SaleResponse): number {
    if (this.selectedSale()?.uuid === sale.uuid && this.saleReturns().length) {
      return this.roundMoney(this.totalReturnRefunded());
    }
    return this.roundMoney(Number(sale.refundedAmount ?? 0));
  }

  netInvoiceForSale(sale: SaleResponse): number {
    return this.roundMoney(Math.max(0, Number(sale.grandTotal ?? 0) - this.returnedAmountForSale(sale)));
  }

  netPaidForSale(sale: SaleResponse): number {
    return this.roundMoney(Math.max(0, Number(sale.paidAmount ?? 0) - this.refundedAmountForSale(sale)));
  }

  netPayableForSale(sale: SaleResponse): number {
    if (sale.status === 'CANCELLED') return 0;
    return this.roundMoney(Math.max(0, this.netInvoiceForSale(sale) - this.netPaidForSale(sale)));
  }

  excessPaidForSale(sale: SaleResponse): number {
    if (sale.status === 'CANCELLED') return 0;
    return this.roundMoney(Math.max(0, this.netPaidForSale(sale) - this.netInvoiceForSale(sale)));
  }

  negativeAmount(value: number): number {
    return -Math.abs(Number(value ?? 0));
  }

  completeSale(sale: SaleResponse): void {
    if (!this.canComplete() || sale.status !== 'DRAFT') return;
    if (!confirm(`Complete invoice ${sale.invoiceNumber}? This will deduct inventory and post cash movements.`)) return;
    this.service.complete(sale.uuid).subscribe({
      next: updated => {
        this.selectedSale.set(updated);
        this.toast.success(`Invoice ${updated.invoiceNumber} completed and inventory updated.`, 'Sale completed');
        this.load();
      }
    });
  }

  cancelSale(sale: SaleResponse): void {
    if (sale.status === 'COMPLETED') {
      this.openCancelDialog(sale);
      return;
    }
    if (!this.canCancel() || sale.status !== 'DRAFT') return;
    const reason = window.prompt(`Enter cancellation reason for ${sale.invoiceNumber}:`);
    if (reason === null) return;
    if (!reason.trim()) {
      this.toast.error('Cancellation reason is required.');
      return;
    }
    this.service.cancel(sale.uuid, reason.trim()).subscribe({
      next: updated => {
        this.selectedSale.set(updated);
        this.toast.success(`Draft ${updated.invoiceNumber} cancelled.`, 'Draft cancelled');
        this.load();
      }
    });
  }

  openCancelDialog(sale: SaleResponse): void {
    if (!this.canCancelIssued() || sale.status !== 'COMPLETED' || this.cancelling()) return;
    this.cancelPreview.set(null);
    this.cancelPreviewLoading.set(true);
    this.showCancelDialog.set(true);
    this.cancelForm.reset({
      reason: '',
      refundMethod: 'CASH',
      refundReference: '',
      confirmExternalRefund: false,
      notes: ''
    });
    this.service.cancellationPreview(sale.uuid)
      .pipe(finalize(() => this.cancelPreviewLoading.set(false)))
      .subscribe({
        next: preview => {
          this.cancelPreview.set(preview);
          const firstNonCredit = preview.originalPayments.find(p => p.paymentMethod !== 'CREDIT');
          if (firstNonCredit && firstNonCredit.paymentMethod !== 'CREDIT') {
            this.cancelForm.patchValue({
              refundMethod: firstNonCredit.paymentMethod
            });
          }
        },
        error: () => {
          this.showCancelDialog.set(false);
        }
      });
  }

  closeCancelDialog(): void {
    if (!this.cancelling()) {
      this.showCancelDialog.set(false);
      this.cancelPreview.set(null);
    }
  }

  submitCancelIssued(): void {
    const preview = this.cancelPreview();
    if (!preview || !preview.eligibleForCancellation || this.cancelling()) return;

    const raw = this.cancelForm.getRawValue();
    const trimmedReason = (raw.reason ?? '').trim();
    if (!trimmedReason) {
      this.cancelForm.controls.reason.setValue('');
      this.cancelForm.controls.reason.markAsTouched();
      this.toast.error('Cancellation reason is required.');
      return;
    }
    if (trimmedReason.length > 500) {
      this.toast.error('Cancellation reason must not exceed 500 characters.');
      return;
    }

    const request: SalesCancelRequest = {
      reason: trimmedReason,
      idempotencyKey: typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${preview.saleUuid}-${Date.now()}`,
      notes: raw.notes?.trim() || undefined
    };

    if (preview.refundableAmount > 0) {
      request.refundMethod = raw.refundMethod ?? 'CASH';
      if (raw.refundReference?.trim()) {
        request.refundReference = raw.refundReference.trim();
      }
      if (request.refundMethod !== 'CASH' && raw.confirmExternalRefund) {
        if (!request.refundReference) {
          this.toast.error('Enter a refund reference number to confirm an external refund.');
          return;
        }
        request.confirmExternalRefund = true;
      }
    }

    this.cancelling.set(true);
    this.service.cancel(preview.saleUuid, request)
      .pipe(finalize(() => this.cancelling.set(false)))
      .subscribe({
        next: updated => {
          this.showCancelDialog.set(false);
          this.cancelPreview.set(null);
          if (this.selectedSale()?.uuid === updated.uuid) {
            this.selectedSale.set(updated);
            this.loadCancellationDetails(updated.uuid);
          }
          this.toast.success(`Invoice ${updated.invoiceNumber} cancelled.`, 'Invoice cancelled');
          this.load();
        }
      });
  }

  confirmExternalRefund(saleUuid: string, refund: SalesCancellationRefundResponse): void {
    if (!this.canCancelIssued() || this.confirmingRefundUuid()) return;
    const reference = window.prompt(
      `Enter provider refund reference for ${this.paymentMethodLabel(refund.paymentMethod)} (${this.money(refund.amount)}):`,
      refund.referenceNumber ?? ''
    );
    if (reference === null) return;
    if (!reference.trim()) {
      this.toast.error('Provider reference number is required to confirm refund.');
      return;
    }
    this.confirmingRefundUuid.set(refund.uuid);
    this.service.confirmCancellationRefund(saleUuid, refund.uuid, {
      status: 'SUCCESSFUL',
      referenceNumber: reference.trim()
    }).pipe(finalize(() => this.confirmingRefundUuid.set(null)))
      .subscribe({
        next: updated => {
          this.cancellationDetails.set(updated);
          this.toast.success('Refund confirmed.', 'Refund updated');
        }
      });
  }

  statusLabel(value: string | null | undefined): string {
    if (!value) return '—';
    return this.statusOptions().find(option => option.code === value)?.label ?? value;
  }

  paymentStatusLabel(value: string | null | undefined): string {
    if (!value) return '—';
    return this.paymentStatusOptions().find(option => option.code === value)?.label ?? value;
  }

  readonly pdfDownloadingUuid = signal<string | null>(null);

  goToAdminSettings(): void {
    this.selectedSale.set(null);
    this.router.navigate(['/admin/settings']);
  }

  printInvoiceByUuid(uuid: string): void {
    this.service.get(uuid).subscribe({ next: sale => this.printInvoice(sale) });
  }

  downloadInvoicePdfByUuid(uuid: string, invoiceNumber?: string): void {
    if (this.pdfDownloadingUuid() === uuid) return;
    this.pdfDownloadingUuid.set(uuid);
    this.service.downloadInvoicePdf(uuid)
      .pipe(finalize(() => this.pdfDownloadingUuid.set(null)))
      .subscribe({
        next: blob => this.triggerPdfDownload(blob, `${invoiceNumber || 'invoice-' + uuid}.pdf`),
        error: () => this.toast.error('Failed to download invoice PDF.')
      });
  }

  downloadInvoicePdf(sale: SaleResponse): void {
    this.downloadInvoicePdfByUuid(sale.uuid, sale.invoiceNumber);
  }

  private triggerPdfDownload(blob: Blob, filename: string): void {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  }

  buildInvoicePrintHtml(sale: SaleResponse): string {
    const escapeHtml = (value: unknown) => String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
    const money = (value: number | null | undefined) => new Intl.NumberFormat('en-IN', {
      style: 'currency', currency: 'INR'
    }).format(Number(value ?? 0));

    const seller = sale.sellerProfile;
    const settings = sale.invoiceSettings;
    const validation = sale.invoiceValidation;
    const showHsn = settings?.showHsnSac !== false;
    const showGst = settings?.showGstBreakdown !== false;
    const paperSize = (settings?.printPageSize || 'A4').toUpperCase();
    const cssPageSize = paperSize === 'A5' ? 'A5' : paperSize === 'LETTER' ? 'letter' : 'A4';
    const copyCount = Math.max(1, Math.min(Number(settings?.copyCount ?? 2), 4));
    const copyLabels = [
      'ORIGINAL FOR RECIPIENT',
      'DUPLICATE FOR TRANSPORTER',
      'TRIPLICATE FOR SUPPLIER',
      'EXTRA COPY'
    ].slice(0, copyCount);

    const sellerPrimaryName = seller?.legalName || seller?.businessName || 'Seller business profile not configured';
    const showTradeName = Boolean(seller?.businessName && seller?.legalName && seller.businessName !== seller.legalName);
    const sellerAddressParts = [
      seller?.registeredAddress,
      seller?.city,
      seller?.state,
      seller?.pincode
    ].filter((part): part is string => Boolean(part && part.trim()));
    const sellerAddress = sellerAddressParts.join(', ');
    const documentTitle = validation?.documentTitle
      || (sale.status === 'CANCELLED' ? 'CANCELLED INVOICE'
        : sale.status === 'DRAFT' ? 'PRO FORMA / DRAFT INVOICE'
          : 'TAX INVOICE');

    const missingFieldsText = validation?.missingSellerFields?.length
      ? `Missing: ${validation.missingSellerFields.join(', ')}. Configure in Administration Settings.`
      : 'Seller business profile is incomplete. Configure in Administration Settings.';
    const warningHtml = validation && !validation.sellerProfileComplete
      ? `<div class="warning-banner"><strong>Invoice Notice:</strong> ${escapeHtml(missingFieldsText)}</div>`
      : '';

    const rows = (sale.products ?? []).map((item, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td>
          <strong>${escapeHtml(item.productName)}</strong>
          <small>${escapeHtml(item.productCode)}</small>
        </td>
        ${showHsn ? `<td>${escapeHtml(item.hsnCode || '—')}</td>` : ''}
        <td class="right">${escapeHtml(item.quantity)} ${escapeHtml(item.unit)}</td>
        <td class="right">${money(item.unitPrice)}</td>
        <td class="right">${money(item.discountAmount)}</td>
        ${showGst ? `<td class="right">${money(item.taxableAmount)}</td>
        <td class="right">${escapeHtml(item.gstRate)}%</td>
        <td class="right">${money(item.totalTaxAmount)}</td>` : ''}
        <td class="right"><strong>${money(item.lineTotal)}</strong></td>
      </tr>`).join('');

    const isInterState = sale.supplyType === 'INTER_STATE';
    const taxLinesHtml = showGst
      ? (isInterState
        ? `<div><span>IGST</span><b>${money(sale.igstAmount)}</b></div>`
        : `<div><span>CGST</span><b>${money(sale.cgstAmount)}</b></div>
           <div><span>SGST</span><b>${money(sale.sgstAmount)}</b></div>`)
      : '';

    const defaultTerms = [
      '1. Goods once sold are subject to the applicable return policy.',
      '2. Please retain this invoice for warranty and service claims.',
      '3. Any discrepancy in this invoice should be reported promptly.'
    ];
    const termsLines = settings?.termsAndConditions?.trim()
      ? settings.termsAndConditions.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      : defaultTerms;
    const footerNote = settings?.footerText?.trim()
      ? `<div class="footer-note">${escapeHtml(settings.footerText)}</div>`
      : '';

    const shippingBlock = sale.shippingAddress && sale.shippingAddress !== sale.billingAddress
      ? `<div><b>Ship To:</b> ${escapeHtml(sale.shippingAddress)}</div>`
      : '';

    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(sale.invoiceNumber)} - ${escapeHtml(documentTitle)}</title>
      <style>
      @page{size:${cssPageSize};margin:12mm 10mm 16mm 10mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font-size:9px;color:#526071}}
      *{box-sizing:border-box}
      body{font:11.5px/1.4 Arial,Helvetica,sans-serif;color:#1b2430;margin:18px}
      .copy{border:1px solid #2c3e50;padding:18px;margin-bottom:24px;page-break-after:always}
      .copy:last-child{page-break-after:auto}
      .doc-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #1b2430;padding-bottom:12px}
      .seller-brand{display:flex;gap:12px;align-items:flex-start}
      .seller-logo{max-width:64px;max-height:64px;object-fit:contain}
      .seller-name{font-size:18px;font-weight:700;margin:0 0 2px}
      .seller-meta{font-size:11px;color:#3f4d5e;line-height:1.45}
      .doc-title-box{text-align:right;min-width:190px}
      .doc-title{font-size:16px;font-weight:700;letter-spacing:.4px;color:#0f2942}
      .copy-badge{display:inline-block;margin-top:4px;padding:2px 8px;border:1px solid #334155;font-size:10px;font-weight:700;background:#f8fafc}
      .warning-banner{margin:10px 0 0;padding:8px 10px;border:1px solid #d97706;background:#fffbeb;color:#92400e;font-size:11px}
      .meta-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:12px 0;padding:10px;background:#f8fafc;border:1px solid #cbd5e1}
      .meta-grid div{font-size:11px;line-height:1.5}
      table{width:100%;border-collapse:collapse;margin:10px 0;font-size:10.5px}
      thead{display:table-header-group}
      tfoot{display:table-footer-group}
      tr{break-inside:avoid;page-break-inside:avoid}
      th,td{border:1px solid #cbd5e1;padding:5px 6px;text-align:left;vertical-align:top}
      th{background:#eef2f7;font-weight:700;color:#1e293b}
      .right{text-align:right}.center{text-align:center}
      small{display:block;color:#64748b;font-size:9.5px;margin-top:2px}
      .totals-summary-block{break-inside:avoid;page-break-inside:avoid;margin-top:12px;display:flex;justify-content:space-between;gap:20px;align-items:flex-start}
      .payment-summary{flex:1;font-size:11px;border:1px solid #cbd5e1;padding:10px;background:#f8fafc}
      .totals{width:300px;margin-left:auto;border:1px solid #cbd5e1;padding:8px 10px}
      .totals div{display:flex;justify-content:space-between;padding:3px 0;font-size:11px}
      .grand{border-top:2px solid #1b2430;font-weight:700;font-size:13.5px;margin-top:5px;padding-top:6px}
      .terms{break-inside:avoid;page-break-inside:avoid;margin-top:14px;border-top:1px solid #cbd5e1;padding-top:8px;font-size:10px;line-height:1.5;color:#334155}
      .footer-note{margin-top:6px;font-weight:600;color:#1e293b}
      .sign{break-inside:avoid;page-break-inside:avoid;display:flex;justify-content:space-between;margin-top:28px}
      .sign span{border-top:1px solid #475569;padding-top:5px;width:210px;text-align:center;font-size:10.5px}
      @media print{body{margin:0}.copy{border:none;padding:0;margin:0}}
      </style></head><body>
      ${copyLabels.map(copy => `
      <section class="copy">
        <header class="doc-header">
          <div class="seller-brand">
            ${seller?.logoUrl ? `<img src="${escapeHtml(seller.logoUrl)}" alt="Logo" class="seller-logo" />` : ''}
            <div>
              <h1 class="seller-name">${escapeHtml(sellerPrimaryName)}</h1>
              <div class="seller-meta">
                ${showTradeName ? `<div>Trade Name: ${escapeHtml(seller?.businessName)}</div>` : ''}
                ${sellerAddress ? `<div>${escapeHtml(sellerAddress)}</div>` : ''}
                ${seller?.shopAddress && seller.shopAddress !== seller?.registeredAddress ? `<div>Shop: ${escapeHtml(seller.shopAddress)}</div>` : ''}
                <div>
                  <b>GSTIN:</b> ${escapeHtml(seller?.gstin || 'Not configured')}
                  ${seller?.state ? ` | <b>State:</b> ${escapeHtml(seller.state)}${seller?.stateCode ? ' (' + escapeHtml(seller.stateCode) + ')' : ''}` : ''}
                </div>
                ${(seller?.phone || seller?.email) ? `<div>${seller?.phone ? `<b>Phone:</b> ${escapeHtml(seller.phone)}` : ''}${seller?.phone && seller?.email ? ' | ' : ''}${seller?.email ? `<b>Email:</b> ${escapeHtml(seller.email)}` : ''}</div>` : ''}
              </div>
            </div>
          </div>
          <div class="doc-title-box">
            <div class="doc-title">${escapeHtml(documentTitle)}</div>
            <div class="copy-badge">${escapeHtml(copy)}</div>
          </div>
        </header>
        ${warningHtml}
        <div class="meta-grid">
          <div>
            <b>Invoice No:</b> ${escapeHtml(sale.invoiceNumber)}<br>
            <b>Invoice Date:</b> ${escapeHtml(sale.saleDate)}<br>
            <b>Status:</b> ${escapeHtml(sale.status)}<br>
            <b>Supply Type:</b> ${isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST + SGST)'}<br>
            <b>Place of Supply:</b> ${escapeHtml(sale.placeOfSupply || seller?.state || 'Not specified')}
            ${sale.dueDate ? `<br><b>Due Date:</b> ${escapeHtml(sale.dueDate)}` : ''}
            ${sale.customerReference ? `<br><b>Reference:</b> ${escapeHtml(sale.customerReference)}` : ''}
          </div>
          <div>
            <b>Bill To:</b> ${escapeHtml(sale.customerName || 'Walk-in Customer')}<br>
            <b>Phone:</b> ${escapeHtml(sale.customerPhone || 'Not provided')}<br>
            <b>Customer GSTIN:</b> ${escapeHtml(sale.customerGstin || 'Unregistered / Not provided')}<br>
            <b>Billing Address:</b> ${escapeHtml(sale.billingAddress || 'Not provided')}
            ${shippingBlock}
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th class="center">#</th>
              <th>Item Description</th>
              ${showHsn ? '<th>HSN/SAC</th>' : ''}
              <th class="right">Qty</th>
              <th class="right">Rate</th>
              <th class="right">Disc.</th>
              ${showGst ? '<th class="right">Taxable</th><th class="right">GST</th><th class="right">Tax</th>' : ''}
              <th class="right">Amount</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="totals-summary-block">
          <div class="payment-summary">
            <b>Payment Summary</b><br>
            Paid: <b>${money(sale.paidAmount)}</b><br>
            Balance Due: <b>${money(sale.balanceAmount)}</b><br>
            Payment Status: <b>${escapeHtml(sale.paymentStatus || 'UNPAID')}</b>
            ${sale.notes ? `<br>Notes: ${escapeHtml(sale.notes)}` : ''}
          </div>
          <div class="totals">
            <div><span>Subtotal</span><b>${money(sale.subtotal)}</b></div>
            <div><span>Discount</span><b>${money(sale.discountAmount)}</b></div>
            <div><span>Taxable Value</span><b>${money(sale.taxableAmount)}</b></div>
            ${taxLinesHtml}
            <div><span>Round Off</span><b>${money(sale.roundOffAmount)}</b></div>
            <div class="grand"><span>Grand Total</span><b>${money(sale.grandTotal)}</b></div>
          </div>
        </div>
        <div class="terms">
          <b>Terms &amp; Conditions</b><br>
          ${termsLines.map(line => `${escapeHtml(line)}<br>`).join('')}
          ${footerNote}
        </div>
        <div class="sign">
          <span>Customer Signature</span>
          <span>For ${escapeHtml(seller?.legalName || seller?.businessName || 'Seller')} (Authorized Signatory)</span>
        </div>
      </section>`).join('')}
      <script>window.onload=()=>window.print();</script></body></html>`;
  }

  printInvoice(sale: SaleResponse): void {
    const doc = this.buildInvoicePrintHtml(sale);
    const popup = window.open('', '_blank', 'width=1000,height=800');
    if (!popup) {
      this.toast.error('Allow pop-ups to print the invoice.');
      return;
    }
    popup.document.open();
    popup.document.write(doc);
    popup.document.close();
  }

  openPayment(sale: SaleResponse): void {
    const payable = this.netPayableForSale(sale);
    if (!this.canPay() || !['DRAFT', 'COMPLETED'].includes(sale.status) || payable <= 0) return;
    this.paymentForm.reset({ paymentMethod: 'CASH', fundType: 'PETTY_CASH', amount: payable, referenceNumber: '', notes: '' });
    this.showPayment.set(true);
  }

  closePayment(): void { if (!this.paymentSaving()) this.showPayment.set(false); }

  recordPayment(): void {
    const sale = this.selectedSale();
    if (!sale || !['DRAFT', 'COMPLETED'].includes(sale.status) || this.paymentForm.invalid || this.paymentSaving()) {
      this.paymentForm.markAllAsTouched();
      return;
    }
    const raw = this.paymentForm.getRawValue();
    const amount = Number(raw.amount);
    const payable = this.netPayableForSale(sale);
    if (amount > payable) {
      this.toast.error(`Payment amount cannot exceed payable balance (${this.money(payable)}).`);
      return;
    }
    this.paymentSaving.set(true);
    this.service.recordPayment(sale.uuid, {
      paymentMethod: raw.paymentMethod!,
      fundType: raw.fundType ?? (raw.paymentMethod === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT'),
      amount,
      referenceNumber: raw.referenceNumber || undefined,
      notes: raw.notes || undefined
    }).pipe(finalize(() => this.paymentSaving.set(false))).subscribe({
      next: updated => {
        this.selectedSale.set(updated);
        this.showPayment.set(false);
        this.toast.success('Payment recorded successfully.', 'Payment received');
        this.load();
      }
    });
  }

  private todayLocal(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  money(value: number | null | undefined): string {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0));
  }
  trackSale(_: number, sale: SaleResponse): string { return sale.uuid; }
}
