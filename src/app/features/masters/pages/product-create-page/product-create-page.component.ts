import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, concatMap, from, map, of, toArray } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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
export class ProductCreatePageComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly masters = inject(MastersService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly rows = signal<FormGroup[]>([]);
  readonly categories = signal<Option[]>([]);
  readonly brands = signal<Option[]>([]);
  readonly units = signal<Option[]>([]);
  readonly taxRates = signal<Option[]>([]);
  readonly saving = signal(false);
  readonly loadError = signal('');
  readonly submitError = signal('');
  readonly rowErrors = signal<Map<FormGroup, string>>(new Map());
  readonly optionValue = (option: Option): string | number => option.id;
  readonly optionDisplay = (option: Option): string => option.name;

  private defaultTaxRateUuid: string | null = null;

  ngOnInit(): void {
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
        const defaultRate = options.find(x => x.name.includes('18.00%'));
        if (defaultRate) {
          this.defaultTaxRateUuid = String(defaultRate.id);
          this.rows().forEach(row => {
            if (!row.get('taxRateUuid')?.value) {
              row.get('taxRateUuid')?.setValue(this.defaultTaxRateUuid, { emitEvent: false });
            }
          });
        }
      }, error: () => this.loadError.set('Unable to load GST rates.') });
  }

  private createRow(): FormGroup {
    const row = this.fb.group({
      partNo: ['', [Validators.required, Validators.maxLength(100)]],
      name: ['', [Validators.required, Validators.maxLength(200), Validators.pattern('^[a-zA-Z0-9 .,\\*#@&()]+$')]],
      description: ['', Validators.maxLength(1000)],
      categoryId: [null, Validators.required],
      brandId: [null, Validators.required],
      purchasePrice: [null, [Validators.required, Validators.min(0)]],
      sellingPrice: [null, [Validators.required, Validators.min(0)]],
      qty: [null, [Validators.required, Validators.min(0)]],
      minimumStock: [null, [Validators.required, Validators.min(0)]],
      unit: [null, Validators.required],
      taxRateUuid: [this.defaultTaxRateUuid],
      hsnCode: ['', [Validators.maxLength(20), Validators.pattern('^[0-9A-Za-z]*$')]]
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
  }

  goBack(): void {
    if (this.saving()) return;
    if (this.hasUnsavedRows() && !confirm('You have unsaved product entries. Leave without saving?')) {
      return;
    }
    this.router.navigate(['/masters/products']);
  }

  private hasUnsavedRows(): boolean {
    return this.rows().some(row => this.isRowStarted(row));
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.saving() && this.hasUnsavedRows()) {
      event.preventDefault();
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

    this.saving.set(true);
    from(enteredRows).pipe(
      concatMap(row => this.masters.create('products', row.getRawValue()).pipe(
        map((): SaveResult => ({ ok: true })),
        catchError(error => of({ ok: false, error: error?.error?.message || 'Product could not be saved.' }))
      )),
      toArray(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: results => {
        this.saving.set(false);
        const succeeded = results.filter(x => x.ok).length;
        const failed = results.length - succeeded;
        if (failed === 0) {
          this.toast.success(`${succeeded} product(s) created successfully.`);
          this.router.navigate(['/masters/products']);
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
        }
      },
      error: () => {
        this.saving.set(false);
        const message = 'Product creation was interrupted. Please review the rows and retry.';
        this.submitError.set(message);
        this.toast.error(message);
      }
    });
  }

  trackRow(index: number): number { return index; }
}
