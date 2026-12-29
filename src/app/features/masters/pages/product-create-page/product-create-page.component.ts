import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, concatMap, from, map, of, toArray } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BillingFocusDeactivatable } from '../../../../core/billing/billing-focus-leave.guard';
import { BillingFocusService } from '../../../../core/billing/billing-focus.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { MastersService } from '../../services/masters.service';

interface Option { id: string | number; name: string; }
interface SaveResult { ok: boolean; error?: string; }

@Component({
  selector: 'app-product-create-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, AppSearchableSelectComponent],
  templateUrl: './product-create-page.component.html',
  styleUrl: './product-create-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProductCreatePageComponent implements OnInit, OnDestroy, BillingFocusDeactivatable {
  @Input() embedded = false;
  @Output() completed = new EventEmitter<void>();

  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly masters = inject(MastersService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly billingFocus = inject(BillingFocusService);

  readonly rows = signal<FormGroup[]>([]);
  readonly categories = signal<Option[]>([]);
  readonly brands = signal<Option[]>([]);
  readonly units = signal<Option[]>([]);
  readonly taxRates = signal<Option[]>([]);
  readonly saving = signal(false);
  readonly loadError = signal('');
  readonly gstConfigurationError = signal('');
  readonly submitError = signal('');
  readonly rowErrors = signal<Map<FormGroup, string>>(new Map());
  readonly optionValue = (option: Option): string | number => option.id;
  readonly optionDisplay = (option: Option): string => option.name;

  private defaultTaxRateUuid: string | null = null;

  ngOnInit(): void {
    if (!this.embedded) {
      this.billingFocus.activate(false);
      if (typeof window !== 'undefined') {
        window.addEventListener('wheel', this.onWheel, { passive: false });
      }
    }
    this.addRow();
    this.masters.lookupActive<{ id: number; name: string }>('categories')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: items => this.categories.set((items ?? []).map(x => ({ id: x.id, name: x.name }))),
        error: () => this.loadError.set('Unable to load active categories.') });
    this.masters.lookupActive<{ id: number; name: string }>('brands')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: items => this.brands.set((items ?? []).map(x => ({ id: x.id, name: x.name }))),
        error: () => this.loadError.set('Unable to load active brands.') });
    this.http.get<Array<{ code: string; name: string; symbol: string }>>(`${API_BASE_URL}/api/v1/units/active`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: items => this.units.set((items ?? []).map(x => ({ id: x.code, name: `${x.name} (${x.symbol})` }))),
        error: () => this.loadError.set('Unable to load active units.') });
    this.http.get<any[]>(`${API_BASE_URL}/api/v1/tax-rates/current`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: items => {
        const options = (items ?? []).map(x => ({ id: x.uuid, name: `${x.taxName} (${Number(x.gstRate).toFixed(2)}%)` }));
        this.taxRates.set(options);
        this.http.get<{ uuid: string }>(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: def => {
              const defaultRate = options.find(option => String(option.id) === def?.uuid);
              if (!defaultRate) {
                this.gstConfigurationError.set('The configured default GST rate is unavailable. Select a current rate or contact an administrator.');
                return;
              }
              this.gstConfigurationError.set('');
              this.applyDefaultTaxRate(String(defaultRate.id));
            },
            error: err => {
              this.gstConfigurationError.set(
                err?.error?.message || 'Unable to load the default GST configuration. The rest of product setup is still available.'
              );
            }
          });
      }, error: () => this.loadError.set('Unable to load GST rates.') });
  }

  private applyDefaultTaxRate(taxRateUuid: string): void {
    this.defaultTaxRateUuid = taxRateUuid;
    this.rows().forEach(row => {
      const ctrl = row.get('taxRateUuid');
      if (ctrl && !ctrl.dirty && !ctrl.value) {
        ctrl.setValue(taxRateUuid, { emitEvent: false });
      }
    });
  }

  private createRow(): FormGroup {
    const row = this.fb.group({
      productCode: ['', [Validators.required, Validators.maxLength(50), Validators.pattern('^[A-Za-z0-9][A-Za-z0-9_-]*$')]],
      partNo: ['', [Validators.required, Validators.maxLength(100)]],
      name: ['', [Validators.required, Validators.maxLength(200), Validators.pattern('^[a-zA-Z0-9 .,()*#@&/_-]+$')]],
      description: ['', Validators.maxLength(1000)],
      categoryId: [null, Validators.required],
      brandId: [null, Validators.required],
      purchasePrice: [null, [Validators.required, Validators.min(0)]],
      sellingPrice: [null, [Validators.required, Validators.min(0)]],
      purchasePercentage: [0, [Validators.min(0), Validators.max(100)]],
      salesPercentage: [0, [Validators.min(0), Validators.max(100)]],
      qty: [null, [Validators.required, Validators.min(0)]],
      minimumStock: [null, [Validators.required, Validators.min(0)]],
      unit: [null, Validators.required],
      taxRateUuid: [this.defaultTaxRateUuid],
      hsnCode: ['', [Validators.maxLength(20), Validators.pattern('^[0-9A-Za-z]*$')]]
    });

    const recalculatePricing = (): void => {
      const purchase = Number(row.get('purchasePrice')?.value ?? 0);
      const mrp = Number(row.get('sellingPrice')?.value ?? 0);
      const purchasePct = mrp > 0 ? ((mrp - purchase) / mrp) * 100 : 0;
      row.get('purchasePercentage')?.setValue(Number(purchasePct.toFixed(2)), { emitEvent: false });
      row.get('salesPercentage')?.setValue(Number((purchasePct / 2).toFixed(2)), { emitEvent: false });
    };
    row.get('purchasePrice')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(recalculatePricing);
    row.get('sellingPrice')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(recalculatePricing);
    row.get('purchasePercentage')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(value => {
      const pct = Math.max(0, Math.min(100, Number(value ?? 0)));
      row.get('salesPercentage')?.setValue(Number((pct / 2).toFixed(2)), { emitEvent: false });
    });

    // Append one new row automatically once the current last row is filled (valid).
    row.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.submitError()) {
        this.submitError.set('');
      }
      if (this.rowErrors().has(row)) {
        this.rowErrors.update(current => {
          const next = new Map(current);
          next.delete(row);
          return next;
        });
      }
      const currentRows = this.rows();
      if (currentRows.length > 0 && currentRows[currentRows.length - 1] === row && row.valid) {
        this.addRow();
      }
      this.syncDirtyState();
    });
    return row;
  }

  fieldError(row: FormGroup, controlName: string, label: string, patternMessage?: string): string {
    const control = row.get(controlName);
    if (!control || !control.touched || control.valid) return '';
    if (control.hasError('required')) return `${label} is required.`;
    if (control.hasError('min')) return `Must be ${control.getError('min').min} or greater.`;
    if (control.hasError('maxlength')) return `Max ${control.getError('maxlength').requiredLength} characters.`;
    if (control.hasError('pattern')) return patternMessage || `Invalid ${label.toLowerCase()}.`;
    return `Invalid ${label.toLowerCase()}.`;
  }

  rowError(row: FormGroup): string {
    return this.rowErrors().get(row) ?? '';
  }

  onProductNameInput(row: FormGroup, event: Event): void {
    const input = event.target as HTMLInputElement | null;
    if (!input) return;
    const upper = input.value.toUpperCase();
    if (input.value !== upper) {
      const start = input.selectionStart;
      const end = input.selectionEnd;
      input.value = upper;
      row.get('name')?.setValue(upper);
      if (start !== null && end !== null) {
        input.setSelectionRange(start, end);
      }
    }
  }

  isRowStarted(row: FormGroup): boolean {
    const value = row.getRawValue();
    // taxRateUuid may be preselected as a default for every blank row.
    // It must not make an otherwise empty row count as an entered product.
    return Object.entries(value).some(([key, fieldValue]) =>
      !['description', 'hsnCode', 'taxRateUuid'].includes(key) &&
      fieldValue !== null && fieldValue !== '' &&
      !(typeof fieldValue === 'number' && fieldValue === 0)
    );
  }

  addRow(): void {
    if (this.saving()) return;
    this.rows.update(current => [...current, this.createRow()]);
  }

  removeRow(index: number): void {
    if (this.rows().length <= 1 || this.saving()) return;
    const removed = this.rows()[index];
    this.rows.update(current => current.filter((_, i) => i !== index));
    if (removed && this.rowErrors().has(removed)) {
      this.rowErrors.update(current => {
        const next = new Map(current);
        next.delete(removed);
        return next;
      });
    }
    this.syncDirtyState();
  }

  get backButtonLabel(): string {
    return this.returnToInventory() ? '← Back to Inventory' : '← Back to Products';
  }

  private returnToInventory(): boolean {
    return this.route.snapshot.queryParamMap.get('returnTo') === 'inventory';
  }

  goBack(): void {
    if (this.saving()) return;
    if (this.embedded) {
      if (this.hasUnsavedRows() && !confirm('You have unsaved product entries. Leave without saving?')) {
        return;
      }
      this.completed.emit();
      return;
    }
    this.syncDirtyState();
    this.router.navigate([this.returnToInventory() ? '/operations/inventory' : '/masters/products']);
  }

  ngOnDestroy(): void {
    if (!this.embedded) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('wheel', this.onWheel);
      }
      this.billingFocus.deactivate();
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (this.embedded || Math.abs(event.deltaX) <= Math.abs(event.deltaY) || event.deltaX === 0) {
      return;
    }
    let node = event.target as HTMLElement | null;
    while (node && node !== document.documentElement) {
      const style = window.getComputedStyle(node);
      const canScrollX = (style.overflowX === 'auto' || style.overflowX === 'scroll')
        && node.scrollWidth > node.clientWidth + 1;
      if (canScrollX) {
        const atLeftEdge = event.deltaX < 0 && node.scrollLeft <= 0;
        const atRightEdge = event.deltaX > 0 && node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
        if (!atLeftEdge && !atRightEdge) {
          return;
        }
        break;
      }
      node = node.parentElement;
    }
    event.preventDefault();
  };

  canDeactivateBilling(): boolean | Promise<boolean> {
    if (this.embedded) {
      return true;
    }
    this.syncDirtyState();
    return this.billingFocus.requestLeave();
  }

  private syncDirtyState(): void {
    if (!this.embedded) {
      this.billingFocus.setDirty(this.hasUnsavedRows());
    }
  }

  private hasUnsavedRows(): boolean {
    return this.rows().some(row => this.isRowStarted(row));
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.saving() && this.hasUnsavedRows()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  @HostListener('window:keydown', ['$event'])
  handleShortcut(event: KeyboardEvent): void {
    if (this.embedded) return;

    if (event.key === 'Escape') {
      if (event.defaultPrevented) return;
      event.preventDefault();
      this.goBack();
      return;
    }

    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      if (this.saving()) return;
      event.preventDefault();
      event.stopPropagation();
      this.saveAll();
    }
  }

  saveAll(): void {
    if (this.saving()) return;
    this.submitError.set('');
    this.rowErrors.set(new Map());

    const allRows = this.rows();
    // Validate and submit only rows where the user has actually entered product data.
    // Empty rows (including rows with a default GST selection) remain optional.
    const enteredRows = allRows.filter(row => this.isRowStarted(row));
    if (!enteredRows.length) {
      allRows[0]?.markAllAsTouched();
      const message = 'Enter at least one product before saving.';
      this.submitError.set(message);
      this.toast.warning(message);
      return;
    }
    enteredRows.forEach(row => row.markAllAsTouched());
    const invalid = enteredRows.filter(row => row.invalid);
    if (invalid.length) {
      const message = `Please correct the highlighted fields in ${invalid.length} product row(s).`;
      this.submitError.set(message);
      this.toast.error(message);
      return;
    }

    // Check for duplicate product codes within the unsaved batch before API submission.
    const seenCodes = new Map<string, FormGroup>();
    const dupErrors = new Map<FormGroup, string>();
    for (const row of enteredRows) {
      const code = String(row.get('productCode')?.value ?? '').trim().toUpperCase();
      if (code && seenCodes.has(code)) {
        dupErrors.set(row, `Duplicate product code "${code}" in this batch.`);
      } else if (code) {
        seenCodes.set(code, row);
      }
    }
    if (dupErrors.size > 0) {
      this.rowErrors.set(dupErrors);
      const message = 'Duplicate product codes found in the batch. Each product must have a unique code.';
      this.submitError.set(message);
      this.toast.error(message);
      return;
    }

    this.saving.set(true);
    if (!this.embedded) {
      this.billingFocus.setSaving(true);
    }
    from(enteredRows).pipe(
      concatMap(row => {
        const raw = row.getRawValue();
        const payload = {
          ...raw,
          name: String(raw.name ?? '').trim().toUpperCase()
        };
        return this.masters.create('products', payload).pipe(
          map((): SaveResult => ({ ok: true })),
          catchError(error => of({ ok: false, error: error?.error?.message || 'Product could not be saved.' }))
        );
      }),
      toArray(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: results => {
        this.saving.set(false);
        if (!this.embedded) {
          this.billingFocus.setSaving(false);
        }
        const succeeded = results.filter(x => x.ok).length;
        const failed = results.length - succeeded;
        if (failed === 0) {
          this.toast.success(`${succeeded} product(s) created successfully.`);
          if (this.embedded) {
            this.rows.set([]);
            this.submitError.set('');
            this.rowErrors.set(new Map());
            this.addRow();
            this.completed.emit();
          } else {
            this.billingFocus.setDirty(false);
            this.billingFocus.allowNextNavigation();
            if (this.returnToInventory()) {
              this.router.navigate(['/operations/inventory'], { queryParams: { tab: 'products' } });
            } else {
              this.router.navigate(['/masters/products']);
            }
          }
        } else {
          const nextRowErrors = new Map<FormGroup, string>();
          const succeededRows = new Set<FormGroup>();
          enteredRows.forEach((row, idx) => {
            const res = results[idx];
            if (res?.ok) {
              succeededRows.add(row);
            } else {
              nextRowErrors.set(row, res?.error || 'Product could not be saved.');
            }
          });
          this.rowErrors.set(nextRowErrors);
          const message = `${succeeded} product(s) saved; ${failed} failed. Review the error messages below and retry.`;
          this.submitError.set(message);
          this.toast.error(message);
          // Successful rows are removed so a retry cannot accidentally create them again.
          this.rows.update(current => current.filter(row => !succeededRows.has(row)));
          this.syncDirtyState();
        }
      },
      error: () => {
        this.saving.set(false);
        if (!this.embedded) {
          this.billingFocus.setSaving(false);
        }
        const message = 'Product creation was interrupted. Please review the rows and retry.';
        this.submitError.set(message);
        this.toast.error(message);
      }
    });
  }

  trackRow(index: number): number { return index; }
}
