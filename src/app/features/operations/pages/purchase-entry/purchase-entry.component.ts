import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, finalize, of, tap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { RemoteSearchService } from '../../../../core/services/remote-search.service';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { BillingFocusService } from '../../../../core/billing/billing-focus.service';
import { BillingFocusDeactivatable } from '../../../../core/billing/billing-focus-leave.guard';
import { BillConfirmDialogComponent, BillConfirmSummary } from '../../../../shared/components/bill-confirm-dialog/bill-confirm-dialog.component';
import { PurchaseDraftDialogComponent } from '../../components/purchase-draft-dialog/purchase-draft-dialog.component';
import { Page, Product, Purchase, PurchaseLineRateHint, Supplier } from '../../models/operations.models';
import { formatInrMoney, getLocalDateString } from '../../models/operations.utils';

@Component({
  selector: 'app-purchase-entry',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    PurchaseDraftDialogComponent,
    BillConfirmDialogComponent
  ],
  templateUrl: './purchase-entry.component.html',
  styleUrl: './purchase-entry.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PurchaseEntryComponent implements OnInit, OnDestroy, BillingFocusDeactivatable {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly billingFocus = inject(BillingFocusService);
  private readonly remoteSearch = inject(RemoteSearchService);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly purchaseEntryPage = signal(true);
  readonly saving = signal(false);
  readonly showForm = signal(false);
  readonly today = getLocalDateString();

  readonly products = signal<Product[]>([]);
  readonly suppliers = signal<Supplier[]>([]);
  readonly editingPurchaseUuid = signal<string | null>(null);
  readonly pendingBillConfirm = signal<{ summary: BillConfirmSummary; onConfirm: () => void } | null>(null);
  readonly purchaseLineHints = signal<Record<number, PurchaseLineRateHint>>({});
  private readonly productProcurementCache = new Map<string, any>();

  readonly purchaseForm = this.fb.group({
    supplierId: [null as number | null, Validators.required],
    supplierInvoiceNo: ['', [Validators.required, Validators.maxLength(100)]],
    purchaseDate: [this.today, Validators.required],
    notes: [''],
    roundOffEnabled: [true],
    products: this.fb.array([this.purchaseLine()])
  });

  get purchaseLines(): FormArray { return this.purchaseForm.controls.products as FormArray; }
  get canCreatePurchase(): boolean { return this.auth.hasPermission('PURCHASES.CREATE'); }
  get canUpdatePurchase(): boolean { return this.auth.hasPermission('PURCHASES.UPDATE'); }

  ngOnInit(): void {
    this.loadPurchaseLookups();
    const editUuid = this.route.snapshot.queryParamMap.get('edit');
    if (editUuid) {
      if (this.canUpdatePurchase) {
        this.billingFocus.activate(true);
        this.loadPurchaseDraftForEdit(editUuid);
      } else {
        this.router.navigate(['/access-denied']);
      }
    } else if (this.canCreatePurchase) {
      this.billingFocus.activate(false);
      this.openPurchaseForm();
    } else {
      this.router.navigate(['/access-denied']);
    }
    this.purchaseForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.syncPurchaseDirtyState());
  }

  private purchaseLine() {
    return this.fb.group({
      productId: [null as number | null],
      quantity: [1, [Validators.required, Validators.min(0.001)]],
      purchasePrice: [null as number | null, [Validators.min(0)]],
      mrp: [0, [Validators.min(0)]],
      purchasePercentage: [0, [Validators.min(0), Validators.max(100)]],
      salesPercentage: [0, [Validators.min(0), Validators.max(100)]],
      discountAmount: [0, [Validators.required, Validators.min(0)]],
      taxPercent: [0, [Validators.required, Validators.min(0), Validators.max(100)]]
    });
  }

  addPurchaseLine(count = 1): void {
    for (let i = 0; i < count; i++) this.purchaseLines.push(this.purchaseLine());
  }

  removePurchaseLine(i: number): void {
    if (this.purchaseLines.length <= 1) {
      this.purchaseLines.at(0).reset({ productId: null, quantity: 1, purchasePrice: null, discountAmount: 0, taxPercent: 0 });
      this.purchaseLineHints.set({});
      return;
    }
    this.purchaseLines.removeAt(i);
    const nextHints: Record<number, PurchaseLineRateHint> = {};
    for (const [k, v] of Object.entries(this.purchaseLineHints())) {
      const idx = Number(k);
      if (idx < i) nextHints[idx] = v;
      else if (idx > i) nextHints[idx - 1] = v;
    }
    this.purchaseLineHints.set(nextHints);
  }

  scanPurchaseProductBarcode(rawCode: string): void {
    const code = rawCode.trim();
    if (!code || this.saving()) return;

    this.http.get<Product>(`${this.base}/products/barcode/lookup`, {
      params: { code }
    }).subscribe({
      next: product => {
        if (!product?.active) {
          this.toast.error('This barcode belongs to an inactive product.');
          return;
        }

        const existingIndex = this.purchaseLines.controls.findIndex(
          line => Number(line.get('productId')?.value) === product.id
        );
        if (existingIndex >= 0) {
          const line = this.purchaseLines.at(existingIndex);
          line.get('quantity')?.setValue(Number(line.get('quantity')?.value ?? 0) + 1);
          this.toast.success(`${product.name}: quantity increased by 1.`);
          return;
        }

        this.products.update(items => items.some(item => item.id === product.id)
          ? items
          : [...items, product]);
        let targetIndex = this.purchaseLines.controls.findIndex(
          line => line.get('productId')?.value == null
        );
        if (targetIndex < 0) {
          this.addPurchaseLine(1);
          targetIndex = this.purchaseLines.length - 1;
        }

        this.purchaseLines.at(targetIndex).patchValue({
          productId: product.id,
          quantity: 1
        });
        this.onPurchaseProductSelected(targetIndex);
        this.toast.success(`${product.name} added from barcode.`);
      },
      error: error => this.toast.error(
        error?.status === 404
          ? `No active product found for barcode "${code}".`
          : error?.error?.message || 'Barcode lookup failed. Check the scanner input and try again.'
      )
    });
  }

  /** Server-side product autocomplete for Purchase Entry. Searches every page
   * returned for the typed query; it never loads the product catalogue upfront. */
  readonly remotePurchaseProductSearch = (query: string) => this.searchPurchaseProducts(query);
  readonly remotePurchaseSupplierSearch = (query: string) => this.searchPurchaseSuppliers(query);

  private searchPurchaseSuppliers(query: string) {
    return this.remoteSearch.searchSuppliers<Supplier>(query).pipe(
      tap(suppliers => {
        const byId = new Map(this.suppliers().map(s => [s.id, s]));
        suppliers.forEach(s => byId.set(s.id, s));
        this.suppliers.set([...byId.values()]);
      })
    );
  }

  private searchPurchaseProducts(query: string) {
    return this.remoteSearch.searchProducts<Product>(query).pipe(
      tap(products => {
        const byId = new Map(this.products().map(p => [p.id, p]));
        products.forEach(p => byId.set(p.id, p));
        this.products.set([...byId.values()]);
      })
    );
  }

  onPurchaseProductSelected(i: number): void {
    const line = this.purchaseLines.at(i);
    const productId = line.get('productId')?.value;
    const product = this.products().find(p => p.id === Number(productId));
    if (product) {
      const next = { ...this.purchaseLineHints() };
      delete next[i];
      this.purchaseLineHints.set(next);

      line.patchValue({
        purchasePrice: product.purchasePrice,
        mrp: product.sellingPrice ?? 0,
        purchasePercentage: Number(product.purchasePercentage ?? 0),
        salesPercentage: Number(product.salesPercentage ?? 0),
        taxPercent: product.gstRate ?? 0,
        discountAmount: 0
      });
      if (i === this.purchaseLines.length - 1) this.addPurchaseLine(1);
      this.fetchSupplierRateForLine(i, product);
    } else {
      const next = { ...this.purchaseLineHints() };
      delete next[i];
      this.purchaseLineHints.set(next);
    }
  }

  onPurchaseSupplierSelected(): void {
    this.purchaseLines.controls.forEach((ctrl, idx) => {
      const productId = ctrl.get('productId')?.value;
      if (productId == null) return;
      const product = this.products().find(p => p.id === Number(productId));
      if (product) {
        this.fetchSupplierRateForLine(idx, product);
      }
    });
  }

  recalculatePurchaseLinePercentages(i: number): void {
    const line = this.purchaseLines.at(i);
    if (!line) return;
    const purchase = Number(line.get('purchasePrice')?.value ?? 0);
    const mrp = Number(line.get('mrp')?.value ?? 0);
    const purchasePct = mrp > 0 ? ((mrp - purchase) / mrp) * 100 : 0;
    line.get('purchasePercentage')?.setValue(Number(purchasePct.toFixed(2)), { emitEvent: false });
    line.get('salesPercentage')?.setValue(Number((purchasePct / 2).toFixed(2)), { emitEvent: false });
  }

  onPurchasePriceEdited(i: number): void {
    this.recalculatePurchaseLinePercentages(i);
    const current = this.purchaseLineHints()[i];
    if (!current) return;
    this.purchaseLineHints.update(map => ({
      ...map,
      [i]: { ...current, manualOverride: true }
    }));
  }

  applySupplierHistoricalRate(i: number, rate: number): void {
    const line = this.purchaseLines.at(i);
    if (!line) return;
    line.patchValue({ purchasePrice: rate });
    this.recalculatePurchaseLinePercentages(i);
    const current = this.purchaseLineHints()[i];
    if (current) {
      this.purchaseLineHints.update(map => ({
        ...map,
        [i]: { ...current, manualOverride: false }
      }));
    }
  }

  toggleCompareSuppliers(i: number): void {
    const current = this.purchaseLineHints()[i];
    if (!current) return;
    this.purchaseLineHints.update(map => ({
      ...map,
      [i]: { ...current, expandedCompare: !current.expandedCompare }
    }));
  }

  private fetchSupplierRateForLine(index: number, product: Product): void {
    const supplierId = this.purchaseForm.controls.supplierId.value;
    const supplier = supplierId != null ? this.suppliers().find(s => s.id === Number(supplierId)) ?? null : null;
    const existing = this.purchaseLineHints()[index];
    const manualOverride = existing?.manualOverride === true;

    const cached = this.productProcurementCache.get(product.uuid);
    if (cached) {
      this.applyProcurementHint(index, product, supplier, cached, manualOverride);
      return;
    }

    this.purchaseLineHints.update(map => ({
      ...map,
      [index]: {
        loading: true,
        supplierUuid: supplier?.uuid ?? null,
        supplierName: supplier?.supplierName ?? null,
        productUuid: product.uuid,
        hasHistory: false,
        lastRateExclTax: null,
        lastRateInclTax: null,
        lastPurchaseDate: null,
        lastReceivedAt: null,
        lastPurchaseNumber: null,
        lastInvoiceNo: null,
        weightedAvgExclTax: null,
        recentRates: [],
        otherSuppliers: [],
        manualOverride,
        expandedCompare: false
      }
    }));

    const params = new HttpParams().set('page', '0').set('size', '20');
    this.http.get<any>(`${this.base}/inventory/velocity/${product.uuid}/procurement`, { params })
      .pipe(catchError(() => of(null)))
      .subscribe(res => {
        if (res) {
          this.productProcurementCache.set(product.uuid, res);
        }
        const currentSupplierId = this.purchaseForm.controls.supplierId.value;
        const currentSupplier = currentSupplierId != null ? this.suppliers().find(s => s.id === Number(currentSupplierId)) ?? null : null;
        const currentProductId = this.purchaseLines.at(index)?.get('productId')?.value;
        if (Number(currentProductId) !== product.id) return;
        this.applyProcurementHint(index, product, currentSupplier, res, this.purchaseLineHints()[index]?.manualOverride === true);
      });
  }

  private applyProcurementHint(
    index: number,
    product: Product,
    supplier: Supplier | null,
    proc: any,
    manualOverride: boolean
  ): void {
    const comparisons: any[] = proc?.supplierComparisons ?? [];
    const history: any[] = proc?.history ?? [];

    const supComp = supplier ? comparisons.find(c => c.supplierUuid === supplier.uuid) : null;
    const supHistory = supplier
      ? history.filter(h => h.supplierUuid === supplier.uuid && h.purchaseStatus === 'RECEIVED').slice(0, 4)
      : [];
    const latestHist = supHistory[0] ?? null;

    const otherSuppliers = comparisons
      .filter(c => !supplier || c.supplierUuid !== supplier.uuid)
      .map(c => ({
        supplierUuid: c.supplierUuid,
        supplierName: c.supplierName,
        lastDate: c.latestPurchaseDate,
        lastRateExclTax: Number(c.latestUnitRateExclTax ?? 0),
        weightedAvgExclTax: Number(c.weightedAverageRateExclTax ?? 0),
        lowest: !!c.lowestHistoricalRate
      }));

    const hasHistory = !!supComp;
    const lastRateExclTax = supComp ? Number(supComp.latestUnitRateExclTax ?? 0) : null;

    const line = this.purchaseLines.at(index);
    if (line && !manualOverride) {
      line.patchValue({
        purchasePrice: hasHistory && lastRateExclTax !== null ? lastRateExclTax : product.purchasePrice
      });
    }

    this.purchaseLineHints.update(map => ({
      ...map,
      [index]: {
        loading: false,
        supplierUuid: supplier?.uuid ?? null,
        supplierName: supplier?.supplierName ?? null,
        productUuid: product.uuid,
        hasHistory,
        lastRateExclTax,
        lastRateInclTax: supComp ? Number(supComp.latestUnitRateInclTax ?? 0) : null,
        lastPurchaseDate: supComp?.latestPurchaseDate ?? null,
        lastReceivedAt: latestHist?.receivedAt ?? null,
        lastPurchaseNumber: supComp?.lastPurchaseReference ?? latestHist?.purchaseNumber ?? null,
        lastInvoiceNo: latestHist?.supplierInvoiceNo ?? null,
        weightedAvgExclTax: supComp ? Number(supComp.weightedAverageRateExclTax ?? 0) : null,
        recentRates: supHistory.map(h => ({
          purchaseDate: h.purchaseDate,
          purchaseNumber: h.purchaseNumber,
          supplierInvoiceNo: h.supplierInvoiceNo ?? '',
          rateExclTax: Number(h.discountAdjustedUnitRate ?? 0),
          rateInclTax: Number(h.taxInclusiveUnitRate ?? 0),
          qty: Number(h.netReceivedQuantity ?? 0)
        })),
        otherSuppliers,
        manualOverride,
        expandedCompare: this.purchaseLineHints()[index]?.expandedCompare ?? false
      }
    }));
  }

  private roundPurchaseMoney(value: number): number {
    return Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100;
  }

  selectedPurchaseProduct(index: number): Product | undefined {
    const productId = this.purchaseLines.at(index)?.get('productId')?.value;
    if (productId == null) return undefined;
    return this.products().find(p => p.id === Number(productId));
  }

  purchaseLineTaxable(index: number): number {
    const line = this.purchaseLines.at(index);
    if (!line || line.get('productId')?.value == null) return 0;
    const quantity = Math.max(0, Number(line.get('quantity')?.value ?? 0));
    const unitCost = this.roundPurchaseMoney(Math.max(0, Number(line.get('purchasePrice')?.value ?? 0)));
    const discount = this.roundPurchaseMoney(Math.max(0, Number(line.get('discountAmount')?.value ?? 0)));
    return this.roundPurchaseMoney(Math.max(0, this.roundPurchaseMoney(quantity * unitCost) - discount));
  }

  purchaseLineTax(index: number): number {
    const line = this.purchaseLines.at(index);
    if (!line || line.get('productId')?.value == null) return 0;
    const taxable = this.purchaseLineTaxable(index);
    if (taxable <= 0) return 0;
    const taxPercent = Math.max(0, Number(line.get('taxPercent')?.value ?? 0));
    return this.roundPurchaseMoney((taxable * taxPercent) / 100);
  }

  purchaseLineTotal(index: number): number {
    const line = this.purchaseLines.at(index);
    if (!line || line.get('productId')?.value == null) return 0;
    return this.roundPurchaseMoney(this.purchaseLineTaxable(index) + this.purchaseLineTax(index));
  }

  selectedPurchaseLinesCount(): number {
    return this.purchaseLines.controls.filter(line => line.get('productId')?.value != null).length;
  }

  totalPurchaseQuantity(): number {
    return this.purchaseLines.controls
      .filter(line => line.get('productId')?.value != null)
      .reduce((sum, line) => sum + Math.max(0, Number(line.get('quantity')?.value ?? 0)), 0);
  }

  private loadPurchaseLookups(): void {
    const qp = this.route.snapshot.queryParamMap;
    const prefillSupplierUuid = !qp.get('edit') ? qp.get('supplierUuid') : null;
    const prefillProductUuid = !qp.get('edit') ? qp.get('productUuid') : null;
    const prefillQty = Number(qp.get('qty') ?? 0);

    this.http.get<Page<Supplier>>(`${this.base}/suppliers/paged`, { params: new HttpParams().set('page', '0').set('size', '200').set('sortBy', 'supplierName').set('sortDir', 'asc') })
      .subscribe({
        next: r => {
          const active = (r.content ?? []).filter(x => x.active);
          this.suppliers.set(active);
          if (prefillSupplierUuid && !this.purchaseForm.controls.supplierId.value) {
            const match = active.find(s => s.uuid === prefillSupplierUuid);
            if (match) {
              this.purchaseForm.controls.supplierId.setValue(match.id);
              this.onPurchaseSupplierSelected();
            }
          }
        },
        error: () => this.toast.error('Supplier list could not be loaded.')
      });

    if (prefillProductUuid) {
      this.searchPurchaseProducts(prefillProductUuid).subscribe(products => {
        const prod = products.find(p => p.uuid === prefillProductUuid);
        if (!prod || this.purchaseLines.length === 0 || this.purchaseLines.at(0).get('productId')?.value) return;
        this.purchaseLines.at(0).patchValue({
          productId: prod.id,
          quantity: prefillQty > 0 ? prefillQty : 1,
          purchasePrice: prod.purchasePrice,
          taxPercent: prod.gstRate ?? 0,
          discountAmount: 0
        });
        this.addPurchaseLine(1);
        this.fetchSupplierRateForLine(0, prod);
      });
    }
  }

  openPurchaseForm(): void {
    this.editingPurchaseUuid.set(null);
    this.purchaseForm.reset({ supplierId: null, supplierInvoiceNo: '', purchaseDate: this.today, notes: '', roundOffEnabled: true });
    this.purchaseLines.clear();
    this.purchaseLineHints.set({});
    this.addPurchaseLine(1);
    this.purchaseForm.markAsPristine();
    this.purchaseForm.markAsUntouched();
    this.billingFocus.setEditingDraft(false);
    this.billingFocus.setDirty(false);
    this.showForm.set(true);
  }

  closePurchaseForm(): void {
    if (this.saving()) return;
    this.router.navigate(['/operations/purchases']);
  }

  private loadPurchaseDraftForEdit(uuid: string): void {
    this.http.get<Purchase>(`${this.base}/purchases/${uuid}`).subscribe({
      next: purchase => {
        if (purchase.status !== 'DRAFT') {
          this.toast.error('This purchase has already been received. Received purchases are locked because stock and supplier balances have been posted. Use a purchase return or an approved correction transaction.');
          this.billingFocus.allowNextNavigation();
          this.router.navigate(['/operations/purchases']);
          return;
        }
        this.editingPurchaseUuid.set(purchase.uuid);
        if (purchase.supplierId && !this.suppliers().some(s => s.id === purchase.supplierId)) {
          this.suppliers.set([
            ...this.suppliers(),
            { id: purchase.supplierId, uuid: '', supplierName: purchase.supplierName || `Supplier #${purchase.supplierId}`, active: true }
          ]);
        }
        const seededProducts = new Map(this.products().map(p => [p.id, p]));
        for (const line of purchase.products ?? []) {
          if (line.productId && !seededProducts.has(line.productId)) {
            seededProducts.set(line.productId, {
              id: line.productId,
              uuid: line.uuid ?? '',
              productCode: line.productCode ?? '',
              name: line.productName ?? '',
              partNo: line.partNo ?? '',
              purchasePrice: Number(line.purchasePrice ?? 0),
              sellingPrice: Number(line.mrp ?? 0),
              purchasePercentage: Number(line.purchasePercentage ?? 0),
              salesPercentage: Number(line.salesPercentage ?? 0),
              minimumStock: 0,
              unit: 'PCS',
              active: true
            });
          }
        }
        this.products.set([...seededProducts.values()]);

        this.purchaseForm.reset({
          supplierId: purchase.supplierId,
          supplierInvoiceNo: purchase.supplierInvoiceNo,
          purchaseDate: purchase.purchaseDate,
          notes: purchase.notes ?? '',
          roundOffEnabled: Math.abs(Number((purchase as any).roundOffAmount ?? 0)) > 0.001
            || Number.isInteger(Number(purchase.grandTotal ?? 0))
        });
        this.purchaseLines.clear();
        for (const line of purchase.products ?? []) {
          const grp = this.purchaseLine();
          grp.patchValue({
            productId: line.productId,
            quantity: Number(line.quantity),
            purchasePrice: Number(line.purchasePrice),
            mrp: Number(line.mrp ?? 0),
            purchasePercentage: Number(line.purchasePercentage ?? 0),
            salesPercentage: Number(line.salesPercentage ?? 0),
            discountAmount: Number(line.discountAmount ?? 0),
            taxPercent: Number(line.taxPercent ?? 0)
          });
          this.purchaseLines.push(grp);
        }
        this.purchaseLines.push(this.purchaseLine());
        this.purchaseForm.markAsPristine();
        this.purchaseForm.markAsUntouched();
        this.billingFocus.setEditingDraft(true);
        this.billingFocus.setDirty(false);
        this.showForm.set(true);
      },
      error: () => {
        this.toast.error('Purchase draft could not be loaded for editing.');
        this.billingFocus.allowNextNavigation();
        this.router.navigate(['/operations/purchases']);
      }
    });
  }

  purchaseTotals(): { subtotal: number; discount: number; taxable: number; tax: number; roundOffAmount: number; grandTotal: number } {
    let subtotal = 0, discount = 0, taxable = 0, tax = 0;
    for (const line of this.purchaseLines.getRawValue()) {
      const gross = Math.round(((Number(line.quantity) || 0) * (Number(line.purchasePrice) || 0) + Number.EPSILON) * 100) / 100;
      const disc = Math.round(((Number(line.discountAmount) || 0) + Number.EPSILON) * 100) / 100;
      const txbl = Math.max(0, gross - disc);
      const tx = Math.round((txbl * (Number(line.taxPercent) || 0) / 100 + Number.EPSILON) * 100) / 100;
      subtotal += gross; discount += disc; taxable += txbl; tax += tx;
    }
    const exactGrandTotal = Math.round(((taxable + tax) + Number.EPSILON) * 100) / 100;
    const roundOffEnabled = Boolean(this.purchaseForm.controls.roundOffEnabled.value);
    const grandTotal = roundOffEnabled ? Math.round(exactGrandTotal) : exactGrandTotal;
    const roundOffAmount = Math.round(((grandTotal - exactGrandTotal) + Number.EPSILON) * 100) / 100;
    return { subtotal, discount, taxable, tax, roundOffAmount, grandTotal };
  }

  createPurchase(): void {
    if (this.saving()) return;
    if (this.purchaseForm.controls.supplierId.invalid) this.purchaseForm.controls.supplierId.markAsTouched();
    if (this.purchaseForm.controls.supplierInvoiceNo.invalid) this.purchaseForm.controls.supplierInvoiceNo.markAsTouched();
    if (this.purchaseForm.controls.purchaseDate.invalid) this.purchaseForm.controls.purchaseDate.markAsTouched();
    const touchedHeaderInvalid = this.purchaseForm.controls.supplierId.invalid
      || this.purchaseForm.controls.supplierInvoiceNo.invalid
      || this.purchaseForm.controls.purchaseDate.invalid;
    const v = this.purchaseForm.getRawValue();
    const selectedLines = (v.products ?? []).filter(p => p.productId != null);
    let hasStartedLine = false;
    for (const control of this.purchaseLines.controls) {
      const line = control as FormGroup;
      const productControl = line.get('productId');
      const priceControl = line.get('purchasePrice');
      const quantityControl = line.get('quantity');
      const discountControl = line.get('discountAmount');
      const taxControl = line.get('taxPercent');

      if (productControl?.touched || productControl?.dirty) {
        if (productControl.value == null) productControl.markAsTouched();
        hasStartedLine = true;
      }
      if (productControl?.value != null) {
        hasStartedLine = true;
        if (priceControl?.value == null) priceControl?.markAsTouched();
      }
      if (priceControl?.touched || priceControl?.dirty) {
        if (priceControl.value == null) priceControl.markAsTouched();
      }
      if (quantityControl?.touched || quantityControl?.dirty) {
        if (quantityControl.invalid) quantityControl.markAsTouched();
      }
      if (discountControl?.touched && discountControl.invalid) discountControl.markAsTouched();
      if (taxControl?.touched && taxControl.invalid) taxControl.markAsTouched();
    }
    if (!selectedLines.length && !hasStartedLine && this.purchaseLines.controls.length) {
      const firstLine = this.purchaseLines.at(0) as FormGroup;
      firstLine.get('productId')?.markAsTouched();
    }
    if (touchedHeaderInvalid) return;
    if (!selectedLines.length) {
      this.toast.error('Select at least one product before saving the purchase.');
      return;
    }
    const invalidLine = selectedLines.find(p => !Number.isFinite(Number(p.quantity)) || Number(p.quantity) <= 0 ||
      p.purchasePrice == null || !Number.isFinite(Number(p.purchasePrice)) || Number(p.purchasePrice) < 0 ||
      !Number.isFinite(Number(p.discountAmount)) || Number(p.discountAmount) < 0 ||
      !Number.isFinite(Number(p.taxPercent)) || Number(p.taxPercent) < 0 || Number(p.taxPercent) > 100);
    if (invalidLine) {
      this.toast.error('Check quantity, unit cost, discount and GST for each selected product.');
      return;
    }
    const productIds = selectedLines.map(p => Number(p.productId));
    if (new Set(productIds).size !== productIds.length) {
      this.toast.error('Duplicate products are not allowed in a single purchase.');
      return;
    }
    const payload = {
      supplierId: Number(v.supplierId),
      supplierInvoiceNo: v.supplierInvoiceNo,
      purchaseDate: v.purchaseDate,
      notes: v.notes || undefined,
      roundOffEnabled: Boolean(v.roundOffEnabled),
      products: selectedLines.map(p => ({
        productId: Number(p.productId),
        quantity: Number(p.quantity),
        purchasePrice: Number(p.purchasePrice),
        mrp: Number(p.mrp),
        purchasePercentage: Number(p.purchasePercentage),
        salesPercentage: Number(p.salesPercentage),
        discountAmount: 0,
        taxPercent: Number(p.taxPercent)
      }))
    };
    const editUuid = this.editingPurchaseUuid();
    if (editUuid) {
      this.executeCreatePurchase(payload, editUuid);
      return;
    }
    const totals = this.purchaseTotals();
    const supplier = this.suppliers().find(s => Number(s.id) === Number(v.supplierId));
    const totalQty = selectedLines.reduce((sum, line) => sum + Number(line.quantity ?? 0), 0);

    const summary: BillConfirmSummary = {
      title: 'Review & Confirm Purchase Draft',
      subtitle: 'Verify supplier, invoice number, item costs, and GST before saving this purchase draft.',
      badgeText: 'Draft Only',
      badgeTone: 'draft',
      confirmLabel: 'Confirm & Save Draft',
      impactNote: 'Saving as a draft will not update inventory stock yet. Receive this purchase after verifying the physical supplier invoice.',
      fields: [
        { label: 'Supplier', value: supplier?.supplierName || 'Selected supplier' },
        { label: 'Supplier invoice #', value: v.supplierInvoiceNo || '—', emphasis: true },
        { label: 'Purchase date', value: v.purchaseDate || '—' },
        { label: 'Items & quantity', value: `${selectedLines.length} item(s) · ${Number(totalQty).toLocaleString('en-IN', { maximumFractionDigits: 3 })} qty` }
      ],
      subtotal: totals.subtotal,
      discount: totals.discount,
      taxableAmount: totals.taxable,
      gstAmount: totals.tax,
      grandTotal: totals.grandTotal
    };

    this.pendingBillConfirm.set({
      summary,
      onConfirm: () => {
        this.pendingBillConfirm.set(null);
        this.executeCreatePurchase(payload, null);
      }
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

  private executeCreatePurchase(payload: any, editUuid: string | null): void {
    this.saving.set(true);
    this.billingFocus.setSaving(true);
    const req$ = editUuid
      ? this.http.put<Purchase>(`${this.base}/purchases/${editUuid}`, payload)
      : this.http.post<Purchase>(`${this.base}/purchases`, payload);
    req$.pipe(finalize(() => {
      this.saving.set(false);
      this.billingFocus.setSaving(false);
    }))
      .subscribe({
        next: () => {
          this.showForm.set(false);
          this.editingPurchaseUuid.set(null);
          this.toast.success(editUuid ? 'Purchase draft updated.' : 'Purchase draft created. Receive it after checking the supplier invoice.');
          this.billingFocus.setDirty(false);
          this.billingFocus.allowNextNavigation();
          this.router.navigate(['/operations/purchases']);
        },
        error: e => this.toast.error(e?.error?.message || 'Purchase could not be saved.')
      });
  }

  ngOnDestroy(): void {
    this.billingFocus.deactivate();
  }

  canDeactivateBilling(): boolean | Promise<boolean> {
    this.syncPurchaseDirtyState();
    return this.billingFocus.requestLeave();
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.billingFocus.hasUnsavedChanges() && !this.billingFocus.isSaving()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  private syncPurchaseDirtyState(): void {
    this.billingFocus.setDirty(this.hasUnsavedPurchaseData());
  }

  private hasUnsavedPurchaseData(): boolean {
    if (this.purchaseForm.dirty) return true;
    const raw = this.purchaseForm.getRawValue();
    const hasProduct = (raw.products ?? []).some(line => line.productId != null);
    const hasSupplier = raw.supplierId != null;
    const hasInvoiceNo = !!(raw.supplierInvoiceNo && String(raw.supplierInvoiceNo).trim());
    const hasNotes = !!(raw.notes && String(raw.notes).trim());
    return hasProduct || hasSupplier || hasInvoiceNo || hasNotes;
  }

  money(value: number | null | undefined): string {
    return formatInrMoney(value);
  }
}
