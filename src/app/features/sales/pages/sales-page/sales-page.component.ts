import { ChangeDetectionStrategy, Component, computed, DestroyRef, HostListener, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SalesCancellationDialogComponent } from '../../components/sales-cancellation-dialog/sales-cancellation-dialog.component';
import { SalesPaymentDialogComponent } from '../../components/sales-payment-dialog/sales-payment-dialog.component';
import { SalesDetailsDialogComponent } from '../../components/sales-details-dialog/sales-details-dialog.component';
import { SalesCreateDialogComponent } from '../../components/sales-create-dialog/sales-create-dialog.component';
import { CommonModule, DatePipe } from '@angular/common';
import { FormArray, FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, finalize, forkJoin, map, Observable, of } from 'rxjs';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { Router } from '@angular/router';
import { BillingFocusService } from '../../../../core/billing/billing-focus.service';
import { BillingFocusDeactivatable } from '../../../../core/billing/billing-focus-leave.guard';
import { ToastService } from '../../../../core/notifications/toast.service';
import { PrintManagerService } from '../../../../core/printing/services/print-manager.service';
import {
  CustomerLookup, FundType, PaymentMethod, ProductLookup, ProductRecentMrp, SalePaymentRequest, SaleResponse,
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
import { AppSearchableSelectComponent, SearchableSubOption } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { BillConfirmDialogComponent, BillConfirmSummary } from '../../../../shared/components/bill-confirm-dialog/bill-confirm-dialog.component';

@Component({
  selector: 'app-sales-page',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, DatePipe, SalesCancellationDialogComponent, SalesPaymentDialogComponent, SalesDetailsDialogComponent, SalesCreateDialogComponent, SkeletonComponent, AppSearchableSelectComponent, AppIconComponent, AppTooltipDirective, BillConfirmDialogComponent],
  templateUrl: './sales-page.component.html',
  styleUrl: './sales-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SalesPageComponent implements OnInit, OnDestroy, BillingFocusDeactivatable {
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(SalesService);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly printManager = inject(PrintManagerService);
  private readonly router = inject(Router);
  private readonly billingFocus = inject(BillingFocusService);
  private readonly destroyRef = inject(DestroyRef);
  readonly isBillingPage = signal(false);
  readonly billingFocusActive = this.billingFocus.isActive;

  readonly rows = signal<SaleResponse[]>([]);
  readonly products = signal<ProductLookup[]>([]);
  readonly recentMrpsByProduct = signal<Record<string, ProductRecentMrp[]>>({});
  private explicitMrpOverrideByLine: Record<number, { mrp: number; salesPercentage?: number | null }> = {};
  readonly availableStock = signal<Record<string, number>>({});
  readonly stockLoaded = signal(false);
  readonly cashRegisterLoaded = signal(false);
  readonly cashRegisterCheckLoading = signal(false);
  readonly hasActiveCashRegister = signal(true);
  readonly customers = signal<CustomerLookup[]>([]);
  readonly statusOptions = signal<SalesStatusOption[]>([]);
  readonly pendingBillConfirm = signal<{ summary: BillConfirmSummary; onConfirm: () => void } | null>(null);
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
  readonly editingCompletedPartial = signal(false);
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
    packingForwardingAmount: [0, [Validators.min(0)]],
    roundOffEnabled: [true],
    paymentMethod: ['CREDIT' as PaymentMethod, Validators.required],
    fundType: ['PETTY_CASH' as FundType],
    amountReceived: [0 as number, [Validators.min(0)]],
    settleBill: [false],
    products: this.fb.array([this.createLine()])
  });

  readonly paymentForm = this.fb.group({
    paymentMethod: ['CASH' as PaymentMethod, Validators.required],
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: [''],
    notes: [''],
    settleBill: [false]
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
      const editUuid = this.router.parseUrl(this.router.url).queryParams['edit'];
      const isEditing = typeof editUuid === 'string' && !!editUuid.trim();
      this.billingFocus.activate(isEditing);
      this.loadCashRegisterEligibility();
      if (isEditing) {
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
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.refreshTaxPreview();
      this.productLines.controls.forEach((_, index) => this.validateSaleLine(index));
      if (this.isBillingPage()) {
        this.syncBillingDirtyState();
      }
    });
    this.refreshTaxPreview();
  }

  ngOnDestroy(): void {
    if (this.isBillingPage()) {
      this.billingFocus.deactivate();
    }
  }

  canDeactivateBilling(): boolean | Promise<boolean> {
    if (!this.isBillingPage()) return true;
    this.syncBillingDirtyState();
    return this.billingFocus.requestLeave();
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.isBillingPage() && this.billingFocus.hasUnsavedChanges() && !this.billingFocus.isSaving()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  private syncBillingDirtyState(): void {
    if (!this.isBillingPage()) return;
    this.billingFocus.setDirty(this.hasUnsavedBillingData());
  }

  private hasUnsavedBillingData(): boolean {
    if (this.form.dirty) return true;
    if (this.editingDraftUuid()) return false;
    const raw = this.form.getRawValue();
    const hasProduct = (raw.products ?? []).some(line => !!line.productUuid);
    const hasCustomer = !!raw.customerUuid;
    const hasNotes = !!(raw.notes && raw.notes.trim());
    const hasPacking = Number(raw.packingForwardingAmount ?? 0) > 0;
    const hasAmount = Number(raw.amountReceived ?? 0) > 0;
    return hasProduct || hasCustomer || hasNotes || hasPacking || hasAmount;
  }

  private createLine() {
    return this.fb.group({
      productUuid: [''],
      quantity: [1, [Validators.required, Validators.min(0.001)]],
      unitPrice: [0, [Validators.required, Validators.min(0)]],
      discountPercentage: [0, [Validators.min(0), Validators.max(100)]],
      unitRate: [0, [Validators.min(0)]],
      discountAmount: [0, [Validators.min(0)]]
    });
  }

  addLine(count = 1): void {
    for (let i = 0; i < count; i++) this.productLines.push(this.createLine());
    this.refreshTaxPreview();
  }

  removeLine(index: number): void {
    if (this.productLines.length > 1) this.productLines.removeAt(index);
    else this.productLines.at(index).reset({ productUuid: '', quantity: 1, unitPrice: 0, discountPercentage: 0, unitRate: 0, discountAmount: 0 });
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
    if (!product) {
      line.reset({
        productUuid: null,
        quantity: 1,
        unitPrice: 0,
        discountPercentage: 0,
        unitRate: 0,
        discountAmount: 0
      });
      this.validateSaleLine(index);
      this.refreshTaxPreview();
      return;
    }
    const mrp = Number(product.sellingPrice ?? 0);
    const minimumSalesPct = Math.max(0, Math.min(100, Number(product.salesPercentage ?? 0)));
    const qty = Math.max(0, Number(line.get('quantity')?.value ?? 1));
    const unitRate = this.roundMoney(mrp * (1 - minimumSalesPct / 100));
    line.patchValue({
      unitPrice: mrp,
      discountPercentage: minimumSalesPct,
      unitRate: this.formatMoneyInput(unitRate),
      discountAmount: this.formatMoneyInput((qty * mrp) * minimumSalesPct / 100)
    });
    this.validateSaleLine(index);
    this.validateDiscount(index);
    if (index === this.productLines.length - 1) this.addLine(1);
    this.refreshTaxPreview();
    this.loadRecentMrpsForLine(product.uuid, index);
  }

  recentMrpsForProduct(productUuid: string | null | undefined): ProductRecentMrp[] {
    if (!productUuid) return [];
    return this.recentMrpsByProduct()[productUuid] ?? [];
  }

  isLineMrpSelected(index: number, mrp: number): boolean {
    const line = this.productLines.at(index);
    if (!line) return false;
    return Math.abs(Number(line.get('unitPrice')?.value ?? 0) - Number(mrp)) < 0.01;
  }

  selectLineMrp(index: number, mrp: number, _salesPercentage?: number | null): void {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value || this.saving()) return;
    line.patchValue({
      unitPrice: this.roundMoney(Math.max(0, Number(mrp)))
    });
    line.get('unitPrice')?.markAsDirty();
    this.onDiscountPercentageChange(index);
    this.validateSaleLine(index);
    this.validateDiscount(index);
    this.refreshTaxPreview();
  }

  getRecentMrpSubOptions(product: ProductLookup | null | undefined): Observable<SearchableSubOption[]> {
    if (!product?.uuid) return of([]);
    return this.service.recentMrps(product.uuid).pipe(
      map(mrps => {
        const list = Array.isArray(mrps)
          ? mrps.map(item => ({
              ...item,
              mrp: Number(item.mrp),
              salesPercentage: item.salesPercentage != null ? Number(item.salesPercentage) : null
            }))
          : [];
        this.recentMrpsByProduct.update(mapState => ({ ...mapState, [product.uuid]: list }));
        return list.map((item, idx) => {
          const discText = item.salesPercentage != null && item.salesPercentage > 0
            ? `Disc ${item.salesPercentage.toFixed(2)}%`
            : '';
          const qtyText = item.totalPurchasedQty != null && Number(item.totalPurchasedQty) > 0
            ? `Qty ${Number(item.totalPurchasedQty)}`
            : '';
          return {
            label: `₹${item.mrp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            badge: idx === 0 ? 'Latest' : undefined,
            meta: [qtyText, discText, item.lastSupplierName, item.lastPurchaseDate].filter(Boolean).join(' · '),
            value: { mrp: item.mrp, salesPercentage: item.salesPercentage }
          };
        });
      }),
      catchError(() => of([]))
    );
  }

  onProductSubOptionSelected(index: number, selection: { mrp: number; salesPercentage?: number | null } | number): void {
    const mrp = typeof selection === 'number' ? selection : Number(selection?.mrp);
    const salesPercentage = typeof selection === 'number' ? undefined : selection?.salesPercentage;
    if (!Number.isFinite(mrp) || mrp <= 0) return;
    this.explicitMrpOverrideByLine[index] = { mrp, salesPercentage };
    this.selectLineMrp(index, mrp, salesPercentage);
  }

  private loadRecentMrpsForLine(productUuid: string, index: number): void {
    if (!productUuid) return;
    const explicit = this.explicitMrpOverrideByLine[index];
    if (explicit !== undefined) {
      delete this.explicitMrpOverrideByLine[index];
      this.selectLineMrp(index, explicit.mrp, explicit.salesPercentage);
      return;
    }
    const cached = this.recentMrpsByProduct()[productUuid];
    if (cached && cached.length > 0) {
      this.applyLatestMrpToLine(index, productUuid, cached[0]);
    }
    this.service.recentMrps(productUuid).subscribe({
      next: mrps => {
        const list = Array.isArray(mrps)
          ? mrps.map(item => ({
              ...item,
              mrp: Number(item.mrp),
              salesPercentage: item.salesPercentage != null ? Number(item.salesPercentage) : null
            }))
          : [];
        this.recentMrpsByProduct.update(map => ({ ...map, [productUuid]: list }));
        if (this.explicitMrpOverrideByLine[index] !== undefined) {
          const chosen = this.explicitMrpOverrideByLine[index];
          delete this.explicitMrpOverrideByLine[index];
          this.selectLineMrp(index, chosen.mrp, chosen.salesPercentage);
          return;
        }
        if (list.length > 0) {
          this.applyLatestMrpToLine(index, productUuid, list[0]);
        }
      },
      error: () => {
        if (cached === undefined) {
          this.recentMrpsByProduct.update(map => ({ ...map, [productUuid]: [] }));
        }
      }
    });
  }

  private applyLatestMrpToLine(index: number, productUuid: string, latest: ProductRecentMrp): void {
    const line = this.productLines.at(index);
    if (!line || line.get('productUuid')?.value !== productUuid) return;
    if (!latest || latest.mrp <= 0) return;
    line.patchValue({
      unitPrice: this.roundMoney(latest.mrp)
    });
    this.onDiscountPercentageChange(index);
    this.validateSaleLine(index);
    this.validateDiscount(index);
    this.refreshTaxPreview();
  }

  onQuantityChange(index: number): void {
    this.validateSaleLine(index);
    this.validateDiscount(index);
  }

  onUnitPriceChange(index: number): void {
    this.validateSaleLine(index);
    this.validateDiscount(index);
  }

  lineConfiguredUnitDiscountAmount(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    const unitPrice = Math.max(0, Number(line.get('unitPrice')?.value ?? 0));
    const discountPct = Math.max(0, Math.min(100, Number(line.get('discountPercentage')?.value ?? 0)));
    return this.roundMoney(unitPrice * discountPct / 100);
  }

  lineUnitDiscountAmount(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    const quantity = Number(line.get('quantity')?.value ?? 0);
    const amount = Math.max(0, Number(line.get('discountAmount')?.value ?? 0));
    if (quantity > 0) return this.roundMoney(amount / quantity);
    return this.lineConfiguredUnitDiscountAmount(index);
  }

  effectiveDiscountPercentage(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitPrice = Math.max(0, Number(line.get('unitPrice')?.value ?? 0));
    const gross = this.roundMoney(quantity * unitPrice);
    if (gross <= 0) return 0;
    const amount = Math.max(0, Number(line.get('discountAmount')?.value ?? 0));
    return this.roundMoney(Math.max(0, Math.min(100, (amount / gross) * 100)));
  }

  isTotalDiscountOverridden(index: number): boolean {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return false;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitPrice = Math.max(0, Number(line.get('unitPrice')?.value ?? 0));
    const gross = this.roundMoney(quantity * unitPrice);
    const discountPct = Math.max(0, Math.min(100, Number(line.get('discountPercentage')?.value ?? 0)));
    const expected = this.roundMoney(gross * discountPct / 100);
    const actual = this.roundMoney(Math.max(0, Number(line.get('discountAmount')?.value ?? 0)));
    return Math.abs(actual - expected) >= 0.01;
  }

  availableQuantity(productUuid: string | null | undefined): number | null {
    if (!productUuid || !this.stockLoaded()) return null;
    return this.availableStock()[productUuid] ?? 0;
  }

  availableBatchQuantity(productUuid: string | null | undefined, unitPrice: number): number | null {
    if (!productUuid || !Number.isFinite(unitPrice) || unitPrice <= 0) return null;
    const matched = this.recentMrpsForProduct(productUuid).find(
      item => Math.abs(Number(item.mrp) - Number(unitPrice)) < 0.01
    );
    if (!matched || matched.totalPurchasedQty == null) return null;
    const batchQty = Math.max(0, Number(matched.totalPurchasedQty));
    const totalAvailable = this.availableQuantity(productUuid);
    return totalAvailable !== null ? Math.min(batchQty, totalAvailable) : batchQty;
  }

  private effectiveAvailableForControl(control: any): { qty: number | null; isBatch: boolean; mrp: number } {
    const productUuid = control?.parent?.get('productUuid')?.value as string | null;
    const unitPrice = Number(control?.parent?.get('unitPrice')?.value ?? 0);
    const batchQty = this.availableBatchQuantity(productUuid, unitPrice);
    if (batchQty !== null) {
      return { qty: batchQty, isBatch: true, mrp: unitPrice };
    }
    return { qty: this.availableQuantity(productUuid), isBatch: false, mrp: unitPrice };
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

  lineQuantity(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    return Math.max(0, Number(line.get('quantity')?.value ?? 0));
  }

  lineGrossMrpAmount(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitPrice = this.roundMoney(Math.max(0, Number(line.get('unitPrice')?.value ?? 0)));
    return this.roundMoney(quantity * unitPrice);
  }

  lineTaxableAmount(index: number): number {
    const line = this.productLines.at(index);
    if (!line || !line.get('productUuid')?.value) return 0;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitPrice = this.roundMoney(Math.max(0, Number(line.get('unitPrice')?.value ?? 0)));
    const gross = this.roundMoney(quantity * unitPrice);
    const rawAmount = Math.max(0, Math.min(gross, Number(line.get('discountAmount')?.value ?? 0)));
    const discountPct = Math.max(0, Math.min(100, Number(line.get('discountPercentage')?.value ?? 0)));
    const discount = rawAmount > 0 ? this.roundMoney(rawAmount) : this.roundMoney(gross * discountPct / 100);
    return this.roundMoney(Math.max(0, gross - discount));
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
    const unitPrice = Number(line.get('unitPrice')?.value ?? 0);
    const totalAvailable = this.availableQuantity(productUuid);
    const batchAvailable = this.availableBatchQuantity(productUuid, unitPrice);
    const duplicate = !!productUuid && this.productLines.controls.some((other, i) =>
      i !== index && other.get('productUuid')?.value === productUuid
    );
    const errors: Record<string, boolean> = {};
    if (batchAvailable !== null && qty > batchAvailable) errors['insufficientBatchStock'] = true;
    else if (totalAvailable !== null && qty > totalAvailable) errors['insufficientStock'] = true;
    if (duplicate) errors['duplicateProduct'] = true;
    const existing = { ...(quantityControl?.errors ?? {}) };
    delete existing['insufficientStock'];
    delete existing['insufficientBatchStock'];
    delete existing['duplicateProduct'];
    quantityControl?.setErrors({ ...existing, ...errors });
    if (!Object.keys(existing).length && !Object.keys(errors).length) quantityControl?.setErrors(null);
    this.validateDiscountBounds(index);
  }

  onDiscountPercentageChange(index: number): void {
    this.validateDiscount(index);
  }

  validateDiscount(index: number): void {
    const line = this.productLines.at(index);
    if (!line) return;
    const quantity = Number(line.get('quantity')?.value ?? 0);
    const price = Number(line.get('unitPrice')?.value ?? 0);
    this.validateDiscountBounds(index);
    const discount = Number(line.get('discountPercentage')?.value ?? 0);
    const clampedPct = Math.max(0, Math.min(100, discount));
    const gross = this.roundMoney(Math.max(0, quantity) * Math.max(0, price));
    const discountAmount = this.roundMoney(gross * clampedPct / 100);
    const unitRate = this.roundMoney(Math.max(0, price) * (1 - clampedPct / 100));
    line.get('discountAmount')?.setValue(this.formatMoneyInput(discountAmount), { emitEvent: false });
    line.get('unitRate')?.setValue(this.formatMoneyInput(unitRate), { emitEvent: false });
    this.clearRateExceedsError(line.get('unitRate'));
    this.refreshTaxPreview();
  }

  onUnitRateChange(index: number): void {
    const line = this.productLines.at(index);
    if (!line) return;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const price = Math.max(0, Number(line.get('unitPrice')?.value ?? 0));
    const rateControl = line.get('unitRate');
    const rawRate = Number(rateControl?.value ?? 0);
    const errors = { ...(rateControl?.errors ?? {}) };
    delete errors['rateExceedsMrp'];
    if (rawRate < 0 || (price > 0 && rawRate > price)) {
      errors['rateExceedsMrp'] = true;
    }
    rateControl?.setErrors(Object.keys(errors).length ? errors : null);

    const effectiveRate = Math.max(0, Math.min(price, Number.isFinite(rawRate) ? rawRate : 0));
    const unitDiscount = Math.max(0, price - effectiveRate);
    const newDiscPct = price > 0 ? this.roundMoney((unitDiscount / price) * 100) : 0;
    const newDiscAmount = this.roundMoney(unitDiscount * quantity);

    line.get('discountPercentage')?.setValue(newDiscPct, { emitEvent: false });
    line.get('discountAmount')?.setValue(this.formatMoneyInput(newDiscAmount), { emitEvent: false });
    this.validateDiscountBounds(index);
    this.refreshTaxPreview();
  }

  normalizeUnitRate(index: number): void {
    const line = this.productLines.at(index);
    const control = line?.get('unitRate');
    if (!control) return;
    const raw = control.value;
    const num = Number(raw);
    const price = Math.max(0, Number(line?.get('unitPrice')?.value ?? 0));
    const safe = raw === null || raw === undefined || raw === '' || Number.isNaN(num) || num < 0
      ? price
      : num;
    control.setValue(this.formatMoneyInput(safe), { emitEvent: false });
    this.onUnitRateChange(index);
  }

  private clearRateExceedsError(rateControl: any): void {
    if (!rateControl?.errors?.['rateExceedsMrp']) return;
    const errors = { ...rateControl.errors };
    delete errors['rateExceedsMrp'];
    rateControl.setErrors(Object.keys(errors).length ? errors : null);
  }

  normalizeDiscountAmount(index: number): void {
    const control = this.productLines.at(index)?.get('discountAmount');
    if (!control) return;
    const raw = control.value;
    const num = Number(raw);
    const safe = raw === null || raw === undefined || raw === '' || Number.isNaN(num) || num < 0 ? 0 : num;
    control.setValue(this.formatMoneyInput(safe), { emitEvent: false });
    this.onDiscountAmountChange(index);
  }

  private formatMoneyInput(value: number): string {
    return this.roundMoney(Math.max(0, Number(value) || 0)).toFixed(2);
  }

  private validateDiscountBounds(index: number): void {
    const line = this.productLines.at(index);
    if (!line) return;
    const discountControl = line.get('discountPercentage');
    const discount = Number(discountControl?.value ?? 0);
    const errors = { ...(discountControl?.errors ?? {}) };
    delete errors['exceedsLineValue'];
    if (discount < 0 || discount > 100) errors['exceedsLineValue'] = true;
    discountControl?.setErrors(Object.keys(errors).length ? errors : null);
  }

  onDiscountAmountChange(index: number): void {
    const line = this.productLines.at(index);
    if (!line) return;
    const quantity = Number(line.get('quantity')?.value ?? 0);
    const price = Number(line.get('unitPrice')?.value ?? 0);
    const gross = this.roundMoney(Math.max(0, quantity) * Math.max(0, price));
    const amountControl = line.get('discountAmount');
    const amount = Number(amountControl?.value ?? 0);
    const errors = { ...(amountControl?.errors ?? {}) };
    delete errors['exceedsLineValue'];
    if (amount < 0 || (gross > 0 && amount > gross)) errors['exceedsLineValue'] = true;
    amountControl?.setErrors(Object.keys(errors).length ? errors : null);
    this.refreshTaxPreview();
  }

  fieldError(control: any): string | null {
    if (!control) return null;
    // Product-driven line errors (duplicate product / stock) must show immediately on product selection
    // even before the user edits the quantity input.
    if (control.hasError('duplicateProduct')) return 'This product is already added. Update its quantity in the existing row.';
    if (control.hasError('insufficientBatchStock')) {
      const info = this.effectiveAvailableForControl(control);
      return `Only ${info.qty ?? 0} available for ₹${info.mrp.toFixed(2)}. Reduce the quantity or select another MRP.`;
    }
    if (control.hasError('insufficientStock')) return `Only ${this.availableQuantity(control.parent?.get('productUuid')?.value) ?? 0} available. Reduce the quantity.`;
    // Show other validation as the user types; do not wait for blur/touched.
    if (!control.touched && !control.dirty) return null;
    if (control.hasError('required')) return 'This field is required.';
    if (control.hasError('min')) return 'Enter a value greater than or equal to the minimum.';
    if (control.hasError('exceedsLineValue')) return 'Discount cannot exceed the line amount (quantity × unit price).';
    if (control.hasError('rateExceedsMrp')) return 'Rate cannot exceed the MRP.';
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
      const rawAmount = Math.max(0, Math.min(gross, Number(line.discountAmount ?? 0)));
      const discountPct = Math.max(0, Math.min(100, Number(line.discountPercentage ?? 0)));
      const discount = rawAmount > 0 ? this.roundMoney(rawAmount) : this.roundMoney(gross * discountPct / 100);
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

    const packingForwarding = Math.max(0, Number(this.form.controls.packingForwardingAmount.value ?? 0) || 0);
    const exactGrandTotal = this.roundMoney(
      taxableTotal + cgstTotal + sgstTotal + igstTotal + packingForwarding
    );
    const grandTotal = Math.round(exactGrandTotal);
    const roundOffAmount = this.roundMoney(grandTotal - exactGrandTotal);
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

  readonly searchBillingProducts = (query: string): Observable<ProductLookup[]> => {
    return this.service.searchProducts(query).pipe(
      map(matches => {
        const active = matches.filter(product => product.active);
        const byUuid = new Map(this.products().map(product => [product.uuid, product]));
        active.forEach(product => byUuid.set(product.uuid, product));
        this.products.set([...byUuid.values()]);
        return active;
      })
    );
  };

  readonly searchBillingCustomers = (query: string): Observable<CustomerLookup[]> => {
    return this.service.searchCustomers(query).pipe(
      map(matches => {
        const active = matches.filter(customer => customer.active);
        const byUuid = new Map(this.customers().map(customer => [customer.uuid, customer]));
        active.forEach(customer => byUuid.set(customer.uuid, customer));
        this.customers.set([...byUuid.values()]);
        return active;
      })
    );
  };

  readonly customerFilterValue = (customer: CustomerLookup) => customer?.uuid ?? '';
  readonly customerFilterDisplay = (customer: CustomerLookup) => customer?.customerName ?? '';
  readonly customerFilterDetail = (customer: CustomerLookup) =>
    [customer?.customerCode, customer?.phone].filter(Boolean).join(' · ');

  retryStockLoad(): void { this.loadStock(); }

  private loadLookups(): void {
    this.service.statusOptions().subscribe({ next: options => this.statusOptions.set(options ?? []) });
    this.service.paymentStatusOptions().subscribe({ next: options => this.paymentStatusOptions.set(options ?? []) });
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
    this.editingCompletedPartial.set(false);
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
    this.form.markAsPristine();
    this.form.markAsUntouched();
    if (this.isBillingPage()) {
      this.billingFocus.setEditingDraft(false);
      this.billingFocus.setDirty(false);
    }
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
    this.loadCashRegisterEligibility();
    this.loadStock();
    this.service.get(uuid).subscribe({
      next: detail => {
        const isDraft = detail.status === 'DRAFT';
        const isPartiallyPaid = detail.status === 'COMPLETED'
          && String(detail.paymentStatus ?? '').toUpperCase() === 'PARTIALLY_PAID';
        if (!isDraft && !isPartiallyPaid) {
          this.toast.error('Only draft and partially paid invoices can be opened for editing.');
          this.billingFocus.allowNextNavigation();
          this.router.navigate(['/operations/sales']);
          return;
        }

        this.editingDraftUuid.set(detail.uuid);
        this.editingCompletedPartial.set(isPartiallyPaid);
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

        const firstPayment = detail.payments?.[0];
        const draftPaymentMethod = (firstPayment?.paymentMethod ?? 'CREDIT') as PaymentMethod;
        const draftFundType = (firstPayment?.fundType ?? (draftPaymentMethod === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT')) as FundType;
        const draftAmountReceived = (detail.payments ?? []).reduce((sum, p) => sum + Number(p.amount ?? 0), 0);

        this.form.reset({
          customerUuid: detail.customerUuid || '',
          saleDate: detail.saleDate,
          supplyType: detail.supplyType || 'INTRA_STATE',
          notes: detail.notes || '',
          packingForwardingAmount: Number(detail.packingForwardingAmount ?? 0),
          paymentMethod: isPartiallyPaid ? 'CREDIT' : draftPaymentMethod,
          fundType: isPartiallyPaid ? 'PETTY_CASH' : draftFundType,
          amountReceived: isPartiallyPaid ? 0 : draftAmountReceived,
          settleBill: false
        });
        this.productLines.clear();
        for (const line of detail.products ?? []) {
          const qty = Number(line.quantity || 0);
          const price = Number(line.unitPrice || 0);
          const discAmt = Number(line.discountAmount || 0);
          const gross = qty * price;
          const discPct = gross > 0 ? this.roundMoney((discAmt / gross) * 100) : 0;
          const unitRate = qty > 0
            ? this.roundMoney(Math.max(0, price - (discAmt / qty)))
            : this.roundMoney(price * (1 - discPct / 100));
          this.productLines.push(this.fb.group({
            productUuid: [line.productUuid, Validators.required],
            quantity: [qty, [Validators.required, Validators.min(0.001)]],
            unitPrice: [price, [Validators.required, Validators.min(0)]],
            discountPercentage: [discPct, [Validators.min(0), Validators.max(100)]],
            unitRate: [this.formatMoneyInput(unitRate), [Validators.min(0)]],
            discountAmount: [discAmt, [Validators.min(0)]]
          }));
        }
        this.productLines.push(this.createLine());
        this.form.markAsPristine();
        this.form.markAsUntouched();
        if (this.isBillingPage()) {
          this.billingFocus.setEditingDraft(true);
          this.billingFocus.setDirty(false);
        }
        this.showCreate.set(true);
        this.refreshTaxPreview();
      },
      error: error => {
        this.toast.error(error?.error?.message || 'Could not load the invoice for editing.');
        this.billingFocus.allowNextNavigation();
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
      packingForwardingAmount: Math.max(0, Number(raw.packingForwardingAmount ?? 0) || 0),
      roundOffEnabled: true,
      settleBill: !!raw.settleBill && paymentMethod !== 'CREDIT' && amountReceived > 0 && amountReceived < this.taxPreview().grandTotal,
      products: (raw.products ?? []).filter(line => !!line.productUuid).map(line => {
        const qty = Math.max(0, Number(line.quantity ?? 0));
        const price = Math.max(0, Number(line.unitPrice ?? 0));
        const gross = this.roundMoney(qty * price);
        const rawAmount = Math.max(0, Math.min(gross, Number(line.discountAmount ?? 0)));
        const discountPct = Math.max(0, Math.min(100, Number(line.discountPercentage ?? 0)));
        const discountAmount = rawAmount > 0 ? this.roundMoney(rawAmount) : this.roundMoney(gross * discountPct / 100);
        return {
          productUuid: line.productUuid!,
          quantity: qty,
          unitPrice: price,
          discountAmount
        };
      }),
      payments: this.editingCompletedPartial()
        ? this.editingInitialPayments()
        : amountReceived > 0
          ? [{ paymentMethod, fundType: (raw.fundType ?? (paymentMethod === 'CASH' ? 'PETTY_CASH' : 'ACCOUNT')) as FundType, amount: amountReceived }]
          : []
    };
    const isEditing = !!this.editingDraftUuid();
    if (isEditing) {
      this.executeCreateSale(request, completeAfterCreate);
      return;
    }

    const preview = this.taxPreview();
    const totalQty = selectedLines.reduce((sum, { line }) => sum + Number(line.get('quantity')?.value ?? 0), 0);
    const totalGst = Number((preview.cgstAmount + preview.sgstAmount + preview.igstAmount).toFixed(2));
    const isSettled = !!raw.settleBill && paymentMethod !== 'CREDIT' && amountReceived > 0 && amountReceived < preview.grandTotal;
    const balanceDue = isSettled ? 0 : Math.max(0, Number((preview.grandTotal - amountReceived).toFixed(2)));

    const summary: BillConfirmSummary = {
      title: completeAfterCreate ? 'Review & Confirm Sales Invoice' : 'Review & Confirm Sales Draft',
      subtitle: completeAfterCreate
        ? 'Verify customer, items, GST, and payment collection before finalizing this bill.'
        : 'Verify customer, items, and GST before saving this sales draft.',
      badgeText: completeAfterCreate ? 'Complete & Deduct Stock' : 'Draft Only',
      badgeTone: completeAfterCreate ? 'complete' : 'draft',
      confirmLabel: completeAfterCreate ? 'Confirm & Complete Invoice' : 'Confirm & Save Draft',
      impactNote: completeAfterCreate
        ? 'Confirming will finalize the invoice, deduct inventory stock, and post cash/payment movements.'
        : 'Saving as a draft will not deduct inventory stock or post cash register movements. You can edit or complete it later.',
      fields: [
        { label: 'Customer', value: customer?.customerName || 'Walk-in customer' },
        { label: 'Bill date', value: raw.saleDate || '—' },
        { label: 'Supply type', value: raw.supplyType === 'INTER_STATE' ? 'Inter-state (IGST)' : 'Intra-state (CGST + SGST)' },
        { label: 'Items & quantity', value: `${selectedLines.length} item(s) · ${Number(totalQty).toLocaleString('en-IN', { maximumFractionDigits: 3 })} qty` },
        { label: 'Payment method', value: paymentMethod },
      ],
      subtotal: preview.subtotal,
      discount: preview.discount,
      taxableAmount: preview.taxableAmount,
      gstAmount: totalGst,
      grandTotal: preview.grandTotal,
      extraFinancials: [
        { label: 'Received now', value: this.money(amountReceived) },
        { label: 'Balance due', value: this.money(balanceDue), emphasis: balanceDue > 0 },
      ],
    };

    this.pendingBillConfirm.set({
      summary,
      onConfirm: () => {
        this.pendingBillConfirm.set(null);
        this.executeCreateSale(request, completeAfterCreate);
      },
    });
  }

  confirmPendingBill(): void {
    const pending = this.pendingBillConfirm();
    if (!pending || this.saving()) return;
    pending.onConfirm();
  }

  cancelPendingBill(): void {
    if (this.saving()) return;
    this.pendingBillConfirm.set(null);
  }

  private executeCreateSale(request: any, completeAfterCreate: boolean): void {
    this.saving.set(true);
    this.billingFocus.setSaving(true);
    const saveRequest = this.editingDraftUuid()
      ? this.service.updateDraft(this.editingDraftUuid()!, request)
      : this.service.create(request);
    saveRequest.subscribe({
      next: sale => {
        this.editingDraftUuid.set(null);
        this.editingCompletedPartial.set(false);
        this.editingInitialPayments.set([]);

        // Saving a draft and completing an invoice are different user actions.
        // For completion, stay on the billing route until the backend confirms
        // that inventory/payment posting and the invoice status transition succeeded.
        if (!completeAfterCreate) {
          this.saving.set(false);
          this.billingFocus.setSaving(false);
          this.billingFocus.setDirty(false);
          this.billingFocus.allowNextNavigation();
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
          finalize(() => {
            this.saving.set(false);
            this.billingFocus.setSaving(false);
          })
        ).subscribe({
          next: completed => {
            this.billingFocus.setDirty(false);
            this.billingFocus.allowNextNavigation();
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
              this.billingFocus.setDirty(false);
              this.billingFocus.allowNextNavigation();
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
        this.billingFocus.setSaving(false);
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
    const grandTotal = this.taxPreview().grandTotal;
    if (this.form.controls.settleBill.value && received > 0 && received < grandTotal) {
      return 0;
    }
    return Math.max(0, grandTotal - received);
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

  netUnitRate(item: { quantity?: number; unitPrice?: number; discountAmount?: number }): number {
    const qty = Number(item?.quantity ?? 0);
    const price = Number(item?.unitPrice ?? 0);
    const discount = Number(item?.discountAmount ?? 0);
    if (qty <= 0) {
      return this.roundMoney(Math.max(0, price));
    }
    return this.roundMoney(Math.max(0, price - discount / qty));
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
    if (sale.status === 'CANCELLED' || sale.paymentStatus === 'SETTLED') return 0;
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
    if (!this.canComplete() || sale.status !== 'DRAFT' || this.saving()) return;
    this.executeCompleteSale(sale);
  }

  private executeCompleteSale(sale: SaleResponse): void {
    this.saving.set(true);
    this.service.complete(sale.uuid).pipe(finalize(() => this.saving.set(false))).subscribe({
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
    const twoDigits = (n: number): string => {
      const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
        'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
      const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
      if (n < 20) return units[n];
      return tens[Math.floor(n / 10)] + (n % 10 !== 0 ? ` ${units[n % 10]}` : '');
    };
    const indianWords = (n: number): string => {
      if (n === 0) return 'Zero';
      if (n < 0) return `Minus ${indianWords(-n)}`;
      const parts: string[] = [];
      let rem = Math.floor(n);
      if (rem >= 10_000_000) {
        parts.push(`${indianWords(Math.floor(rem / 10_000_000))} Crore`);
        rem %= 10_000_000;
      }
      if (rem >= 100_000) {
        parts.push(`${twoDigits(Math.floor(rem / 100_000))} Lakh`);
        rem %= 100_000;
      }
      if (rem >= 1_000) {
        parts.push(`${twoDigits(Math.floor(rem / 1_000))} Thousand`);
        rem %= 1_000;
      }
      if (rem >= 100) {
        parts.push(`${twoDigits(Math.floor(rem / 100))} Hundred`);
        rem %= 100;
      }
      if (rem > 0) {
        if (parts.length > 0) parts.push('and');
        parts.push(twoDigits(rem));
      }
      return parts.join(' ').trim();
    };
    const amountInWordsInr = (value: number | null | undefined): string => {
      const amt = Math.round(Number(value ?? 0) * 100) / 100;
      const rupees = Math.trunc(amt);
      const paise = Math.round(Math.abs(amt - rupees) * 100);
      let text = `INR ${indianWords(rupees)}`;
      if (paise > 0) text += ` and ${indianWords(paise)} Paise`;
      return `${text} Only`;
    };

    const seller = sale.sellerProfile;
    const settings = sale.invoiceSettings;
    const validation = sale.invoiceValidation;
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

    const rows = (sale.products ?? []).map((item, idx) => {
      const partNo = item.partNo?.trim() || item.productCode?.trim() || '—';
      const showSubCode = Boolean(item.productCode && item.productCode.trim() && item.productCode.trim() !== partNo);
      return `
      <tr>
        <td class="center">${idx + 1}</td>
        <td class="part-no">${escapeHtml(partNo)}</td>
        <td>
          <strong>${escapeHtml(item.productName)}</strong>
          ${showSubCode ? `<small>Code: ${escapeHtml(item.productCode)}</small>` : ''}
        </td>
        <td class="right num">${escapeHtml(item.quantity)} ${escapeHtml(item.unit)}</td>
        <td class="right num">${money(item.unitPrice)}</td>
        <td class="right num"><strong>${money(item.lineTotal)}</strong></td>
      </tr>`;
    }).join('');


    const defaultTerms = ['Goods once sold cannot be returned.'];
    const termsLines = settings?.termsAndConditions?.trim()
      ? settings.termsAndConditions.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      : defaultTerms;
    const footerNote = settings?.footerText?.trim()
      ? `<div class="footer-note">${escapeHtml(settings.footerText)}</div>`
      : '';

    const shippingBlock = sale.shippingAddress && sale.shippingAddress !== sale.billingAddress
      ? `<div class="meta-row"><span>Ship To</span><b>${escapeHtml(sale.shippingAddress)}</b></div>`
      : '';

    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(sale.invoiceNumber)} - ${escapeHtml(documentTitle)}</title>
      <style>
      @page{size:${cssPageSize};margin:12mm 10mm 16mm 10mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font-size:9px;color:#526071}}
      *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      body{font:11px/1.42 "Segoe UI",Arial,Helvetica,sans-serif;color:#1b2430;margin:18px;background:#fff}
      .copy{border:1px solid #334155;padding:16px 18px;margin-bottom:24px;page-break-after:always}
      .copy:last-child{page-break-after:auto}
      .doc-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #0f2942;padding-bottom:10px}
      .seller-brand{display:flex;gap:12px;align-items:flex-start}
      .seller-logo{max-width:60px;max-height:60px;object-fit:contain}
      .seller-name{font-size:17px;font-weight:700;margin:0 0 2px;color:#0f172a}
      .seller-meta{font-size:10.5px;color:#334155;line-height:1.45}
      .doc-title-box{text-align:right;min-width:190px}
      .doc-title{font-size:16px;font-weight:800;letter-spacing:.6px;color:#0f2942}
      .copy-badge{display:inline-block;margin-top:4px;padding:2px 8px;border:1px solid #334155;font-size:9.5px;font-weight:700;background:#f1f5f9;color:#1e293b;letter-spacing:.3px}
      .warning-banner{margin:10px 0 0;padding:8px 10px;border:1px solid #d97706;background:#fffbeb;color:#92400e;font-size:10.5px}
      .meta-grid{display:grid;grid-template-columns:1fr;gap:12px;margin:12px 0}
      .meta-card{border:1px solid #cbd5e1;background:#f8fafc;padding:8px 10px}
      .meta-card-title{font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#475569;border-bottom:1px solid #cbd5e1;padding-bottom:3px;margin-bottom:5px}
      .meta-row{display:flex;justify-content:space-between;gap:8px;font-size:10.5px;line-height:1.45;padding:1px 0}
      .meta-row span{color:#475569;white-space:nowrap}
      .meta-row b{text-align:right;color:#0f172a;font-weight:600}
      table{width:100%;border-collapse:collapse;margin:10px 0 6px;font-size:10px}
      thead{display:table-header-group}
      tfoot{display:table-footer-group}
      tr{break-inside:avoid;page-break-inside:avoid}
      tbody tr:nth-child(even){background:#f8fafc}
      th,td{border:1px solid #cbd5e1;padding:5px 6px;text-align:left;vertical-align:top}
      th{background:#e2e8f0;font-weight:700;color:#0f172a;font-size:9.5px;text-transform:uppercase;letter-spacing:.25px}
      .right{text-align:right}.center{text-align:center}
      .num{font-variant-numeric:tabular-nums;white-space:nowrap}
      .part-no{font-family:Consolas,"Courier New",monospace;font-size:9.5px;font-weight:600;color:#0f172a;white-space:nowrap}
      small{display:block;color:#64748b;font-size:9px;margin-top:1px}
      .amount-words{border:1px solid #cbd5e1;background:#f8fafc;padding:6px 10px;font-size:10.5px;margin-top:6px;break-inside:avoid;page-break-inside:avoid}
      .totals-summary-block{break-inside:avoid;page-break-inside:avoid;margin-top:10px;display:flex;justify-content:space-between;gap:16px;align-items:stretch}
      
      
      .totals{width:295px;margin-left:auto;border:1px solid #cbd5e1;padding:8px 10px;background:#fff}
      .totals div{display:flex;justify-content:space-between;padding:2.5px 0;font-size:10.5px}
      .grand{border-top:2px solid #0f2942;font-weight:700;font-size:13px;margin-top:5px;padding-top:6px;color:#0f172a}
      .terms{break-inside:avoid;page-break-inside:avoid;margin-top:12px;border-top:1px solid #cbd5e1;padding-top:8px;font-size:9.5px;line-height:1.45;color:#334155}
      .declaration{margin-top:6px;font-size:9.5px;color:#475569;display:flex;justify-content:space-between;gap:12px}
      .footer-note{margin-top:6px;font-weight:600;color:#0f172a}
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
            <div class="seller-meta"><b>Invoice No:</b> ${escapeHtml(sale.invoiceNumber)}<br><b>Date:</b> ${escapeHtml(sale.saleDate)}</div>
            <div class="copy-badge">${escapeHtml(copy)}</div>
          </div>
        </header>
        ${warningHtml}
        <div class="meta-grid">
          <div class="meta-card">
            <div class="meta-card-title">Bill To</div>
            <div class="meta-row"><span>Customer</span><b>${escapeHtml(sale.customerName || 'Walk-in Customer')}</b></div>
            <div class="meta-row"><span>Phone</span><b>${escapeHtml(sale.customerPhone || 'Not provided')}</b></div>
            <div class="meta-row"><span>Billing Address</span><b>${escapeHtml(sale.billingAddress || 'Not provided')}</b></div>
            ${shippingBlock}
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th class="center">#</th>
              <th>Part No.</th>
              <th>Item Description</th>
              <th class="right">Qty</th>
              <th class="right">Rate</th>
              <th class="right">Amount</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="amount-words"><b>Amount Chargeable (in words):</b> ${escapeHtml(amountInWordsInr(sale.grandTotal))}</div>
        <div class="totals-summary-block">
          <div class="totals">
            <div><span>Subtotal</span><b class="num">${money(sale.subtotal)}</b></div>
            <div><span>Packing &amp; Forwarding</span><b class="num">${money(sale.packingForwardingAmount)}</b></div>
            ${Number(sale.roundOffAmount ?? 0) !== 0 ? `<div><span>Round Off</span><b class="num">${money(sale.roundOffAmount)}</b></div>` : ''}
            <div class="grand"><span>Grand Total</span><b class="num">${money(sale.grandTotal)}</b></div>
            ${Number(sale.paidAmount ?? 0) > 0 ? `<div><span>Received Amount</span><b class="num">${money(sale.paidAmount)}</b></div>` : ''}
            ${sale.paymentStatus === 'SETTLED' ? `<div><span>Payment Status</span><b class="num">SETTLED</b></div><div style="grid-column:1/-1;color:#15803d;font-weight:600;padding-top:4px;">No further payment required — Account settled in full.</div>` : ''}
          </div>
        </div>
        <div class="terms">
          <b>Terms &amp; Conditions</b><br>
          ${termsLines.map(line => `${escapeHtml(line)}<br>`).join('')}
          ${footerNote}
        </div>
      </section>`).join('')}
      <script>window.onload=()=>window.print();</script></body></html>`;
  }

  readonly printFormatSale = signal<SaleResponse | null>(null);

  printInvoice(sale: SaleResponse): void {
    if (sale.thermalBillNumber) {
      this.executeThermalPrint(sale);
      return;
    }
    this.service.assignThermalBillNumber(sale.uuid).subscribe({
      next: (res: any) => {
        const updatedSale: SaleResponse = res?.data ?? res ?? sale;
        this.executeThermalPrint(updatedSale);
      },
      error: () => this.executeThermalPrint(sale)
    });
  }

  confirmPrintFormat(format: 'STANDARD' | 'THERMAL'): void {
    const sale = this.printFormatSale();
    if (!sale) return;
    this.printFormatSale.set(null);
    if (format === 'THERMAL') {
      this.printInvoice(sale);
    } else {
      this.executeThermalPrint(sale, 'STANDARD');
    }
  }

  private executeThermalPrint(sale: SaleResponse, initialFormat: 'THERMAL' | 'STANDARD' = 'THERMAL'): void {
    const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const plainMoney = (v: number | null | undefined) => Number(v ?? 0).toFixed(2);
    const billNo = sale.thermalBillNumber || sale.invoiceNumber;
    const pf = Number(sale.packingForwardingAmount ?? 0);
    const roundOff = Number(sale.roundOffAmount ?? 0);
    const paid = Number(sale.paidAmount ?? 0);
    const isSettled = sale.paymentStatus === 'SETTLED';
    const items = sale.products ?? [];
    let itemsSubtotal = 0;
    const itemsHtml = items.map((item, index) => {
      const qty = Math.max(0.001, Number(item.quantity ?? 1));
      const mrp = Number(item.unitPrice ?? 0);
      const gross = qty * mrp;
      const discountAmount = Number(item.discountAmount ?? 0);
      const netRate = Math.max(0, (gross - discountAmount) / qty);
      const lineAmt = Number((qty * netRate).toFixed(2));
      itemsSubtotal += lineAmt;
      return `
      <tr>
        <td class="t-col-sl">${index + 1}</td>
        <td class="t-col-part">${esc(item.partNo || item.productCode || '')}</td>
        <td class="t-col-name">${esc(item.productName)}</td>
        <td class="t-col-qty">${esc(item.quantity)}</td>
        <td class="t-col-num">${plainMoney(mrp)}</td>
        <td class="t-col-num">${plainMoney(netRate)}</td>
        <td class="t-col-amt"><b>${plainMoney(lineAmt)}</b></td>
      </tr>`;
    }).join('');
    itemsSubtotal = Number(itemsSubtotal.toFixed(2));
    const finalGrandTotal = Number((itemsSubtotal + pf + roundOff).toFixed(2));
    const html = `<!doctype html><html data-thermal-80mm="true"><head><meta charset="utf-8"><style>
      @page { size: 80mm auto; margin: 2mm 2mm; }
      @media print {
        html, body { width: 76mm; max-width: 76mm; margin: 0; padding: 0; }
      }
      * { box-sizing: border-box; }
      body { font-family: 'Courier New', Courier, monospace; width: 100%; max-width: 76mm; margin: 0 auto; padding: 2px 4px; font-size: 12px; line-height: 1.35; color: #000; font-variant-numeric: tabular-nums; }
      .t-center { text-align: center; }
      .t-dot-hr { border-top: 1px dotted #000; margin: 5px 0; }
      .t-row { display: flex; justify-content: space-between; gap: 6px; padding: 1px 0; font-size: 12px; }
      .t-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12px; }
      .t-table thead { display: table-header-group; }
      .t-table tr { break-inside: avoid; page-break-inside: avoid; }
      .t-table th { text-align: left; padding: 4px 3px; border-top: 1px dotted #000; border-bottom: 1px dotted #000; font-weight: bold; font-size: 12px; }
      .t-table td { padding: 4px 3px; vertical-align: top; font-size: 12px; }
      .t-col-sl { width: 7%; text-align: left !important; padding-right: 5px !important; white-space: nowrap; }
      .t-col-part { width: 14%; padding-left: 3px !important; padding-right: 5px !important; word-break: break-word; overflow-wrap: anywhere; text-align: left !important; }
      .t-col-name { width: 22%; padding-left: 3px !important; padding-right: 5px !important; word-break: break-word; overflow-wrap: anywhere; text-align: left !important; }
      .t-col-qty { width: 8%; padding-left: 3px !important; padding-right: 5px !important; text-align: center !important; }
      .t-col-num { width: 16%; padding-left: 4px !important; padding-right: 4px !important; text-align: right !important; white-space: nowrap; }
      .t-col-amt { width: 17%; padding-left: 4px !important; text-align: right !important; white-space: nowrap; }
      .t-topline { display: flex; justify-content: space-between; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; }
      .t-name { border-bottom: 1px dotted #000; padding: 4px 0; margin-bottom: 4px; font-size: 12px; }
      .t-totals { break-inside: avoid; page-break-inside: avoid; }
    </style></head><body>
      <div class="t-topline"><span>Bill No: <b>${esc(billNo)}</b></span><span>Bill Date: ${esc(sale.saleDate)}</span></div>
      <div class="t-center" style="margin-top:4px;"><b>${esc(sale.sellerProfile?.businessName || 'Autoparts ERP')}</b><br><b>ESTIMATE</b></div>
      <div class="t-name">Name: ${esc(sale.customerName || '')}</div>
      <table class="t-table">
        <thead>
          <tr>
            <th class="t-col-sl">Sl.</th>
            <th class="t-col-part">Part No.</th>
            <th class="t-col-name">Part Name</th>
            <th class="t-col-qty">Qty</th>
            <th class="t-col-num">MRP</th>
            <th class="t-col-num">Rate</th>
            <th class="t-col-amt">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${itemsHtml}
        </tbody>
      </table>
      <div class="t-totals">
        <div class="t-dot-hr"></div>
        <div class="t-row"><span>Subtotal</span><span>${plainMoney(itemsSubtotal)}</span></div>
        <div class="t-row"><span>Packing &amp; Forwarding</span><span>${plainMoney(pf)}</span></div>
        ${roundOff !== 0 ? `<div class="t-row"><span>Round Off</span><span>${plainMoney(roundOff)}</span></div>` : ''}
        <div class="t-row"><b>Grand Total</b><b>${plainMoney(finalGrandTotal)}</b></div>
        ${paid > 0 ? `<div class="t-row"><span>Received Amount</span><span>${plainMoney(paid)}</span></div>` : ''}
        ${isSettled ? `<div class="t-row"><b>Status</b><b>SETTLED</b></div><div class="t-center" style="margin-top:3px;font-weight:bold;">NO FURTHER PAYMENT REQUIRED</div>` : ''}
        <div class="t-dot-hr"></div>
        <div>Rupees ${esc(this.amountInWordsThermal(finalGrandTotal))} only</div>
      </div>
    </body></html>`;
    const standardDoc = this.buildInvoicePrintHtml(sale).replace(/<script>window\.onload=\(\)=>window\.print\(\);<\/script>/i, '');
    const thermalReceiptLines = [
      sale.sellerProfile?.businessName || 'Autoparts ERP',
      `Bill No: ${billNo}`,
      `Date: ${sale.saleDate}`,
      `Grand Total: ${this.money(finalGrandTotal)}`
    ];
    const standardReceiptLines = [
      sale.sellerProfile?.businessName || 'Autoparts ERP',
      `Invoice: ${sale.invoiceNumber}`,
      `Date: ${sale.saleDate}`,
      `Customer: ${sale.customerName || 'Walk-in customer'}`,
      ...(sale.products ?? []).map(item => `${item.productName} x${item.quantity} = ${this.money(item.lineTotal)}`),
      `Grand Total: ${this.money(sale.grandTotal)}`
    ];
    void this.printManager.print({
      documentType: 'SALES_INVOICE',
      documentId: sale.uuid,
      documentNumber: initialFormat === 'STANDARD' ? sale.invoiceNumber : billNo,
      documentTitle: initialFormat === 'STANDARD' ? `Tax Invoice ${sale.invoiceNumber}` : `Estimate ${billNo}`,
      htmlContent: initialFormat === 'STANDARD' ? standardDoc : html,
      selectedFormatId: initialFormat,
      formatOptions: [
        {
          id: 'THERMAL',
          label: 'Estimate / Paper Bill Format (Default)',
          htmlContent: html,
          documentNumber: billNo,
          documentTitle: `Estimate ${billNo}`,
          receiptLines: thermalReceiptLines
        },
        {
          id: 'STANDARD',
          label: 'Standard Invoice Format',
          htmlContent: standardDoc,
          documentNumber: sale.invoiceNumber,
          documentTitle: `Tax Invoice ${sale.invoiceNumber}`,
          receiptLines: standardReceiptLines
        }
      ],
      receiptLines: initialFormat === 'STANDARD' ? standardReceiptLines : thermalReceiptLines
    });
  }

  private amountInWordsThermal(value: number | null | undefined): string {
    const raw = Math.max(0, Number(value ?? 0));
    const rupees = Math.floor(raw + 1e-6);
    const paise = Math.round((raw - rupees) * 100);
    if (rupees === 0 && paise === 0) return 'Zero';
    const small = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
      'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const underThousand = (n: number): string => {
      const parts: string[] = [];
      if (n >= 100) { parts.push(`${small[Math.floor(n / 100)]} Hundred`); n %= 100; }
      if (n >= 20) { parts.push(tens[Math.floor(n / 10)]); n %= 10; }
      if (n > 0) parts.push(small[n]);
      return parts.join(' ');
    };
    const convertInt = (num: number): string => {
      if (num === 0) return 'Zero';
      const parts: string[] = [];
      let n = num;
      for (const [unit, divisor] of [['Crore', 10000000], ['Lakh', 100000], ['Thousand', 1000]] as [string, number][]) {
        if (n >= divisor) { parts.push(`${underThousand(Math.floor(n / divisor))} ${unit}`); n %= divisor; }
      }
      if (n) parts.push(underThousand(n));
      return parts.join(' ');
    };
    const rupeeText = convertInt(rupees);
    return paise > 0 ? `${rupeeText} and ${convertInt(paise)} Paise` : rupeeText;
  }

  openPayment(sale: SaleResponse): void {
    const payable = this.netPayableForSale(sale);
    if (!this.canPay() || !['DRAFT', 'COMPLETED'].includes(sale.status) || payable <= 0) return;
    this.paymentForm.reset({ paymentMethod: 'CASH', fundType: 'PETTY_CASH', amount: payable, referenceNumber: '', notes: '', settleBill: false });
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
      notes: raw.notes || undefined,
      settleBill: !!raw.settleBill && amount < payable ? true : undefined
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
