import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, concatMap, from, map, of, toArray } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { MastersService } from '../../services/masters.service';

interface Option { id: string | number; name: string; }
interface SaveResult { ok: boolean; error?: string; }

@Component({
  selector: 'app-product-create-page',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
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

  ngOnInit(): void {
    this.addRows(10);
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
        if (defaultRate) this.rows().forEach(row => row.get('taxRateUuid')?.setValue(defaultRate.id));
      }, error: () => this.loadError.set('Unable to load GST rates.') });
  }

  private createRow(): FormGroup {
    const row = this.fb.group({
      partNo: ['', [Validators.required, Validators.maxLength(100)]],
      name: ['', [Validators.required, Validators.maxLength(200), Validators.pattern('^[a-zA-Z0-9 .,\\*#@&()]+$')]],
      description: ['', Validators.maxLength(1000)],
      categoryId: [null, Validators.required],
      brandId: [null, Validators.required],
      purchasePrice: [0, [Validators.required, Validators.min(0)]],
      sellingPrice: [0, [Validators.required, Validators.min(0)]],
      minimumStock: [0, [Validators.required, Validators.min(0)]],
      unit: [null, Validators.required],
      taxRateUuid: [null],
      hsnCode: ['', [Validators.maxLength(20), Validators.pattern('^[0-9A-Za-z]*$')]]
    });

    // Append five more rows once every currently available row has been started.
    row.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.rows().length > 0 && this.rows().every(existing => this.isRowStarted(existing))) {
        this.addRows(5);
      }
    });
    return row;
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

  addRows(count = 5): void {
    this.rows.update(current => [...current, ...Array.from({ length: count }, () => this.createRow())]);
  }

  removeRow(index: number): void {
    if (this.rows().length <= 1 || this.saving()) return;
    this.rows.update(current => current.filter((_, i) => i !== index));
  }

  goBack(): void {
    if (!this.saving()) this.router.navigate(['/masters/products']);
  }

  saveAll(): void {
    if (this.saving()) return;
    const allRows = this.rows();
    // Validate and submit only rows where the user has actually entered product data.
    // Empty rows (including rows with a default GST selection) remain optional.
    const enteredRows = allRows.filter(row => this.isRowStarted(row));
    if (!enteredRows.length) {
      this.toast.warning('Enter at least one product before saving.');
      return;
    }
    enteredRows.forEach(row => row.markAllAsTouched());
    const invalid = enteredRows.filter(row => row.invalid);
    if (invalid.length) {
      this.toast.error(`Please correct the highlighted fields in ${invalid.length} product row(s).`);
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
          this.toast.error(`${succeeded} product(s) saved; ${failed} failed. Correct the failed rows and retry.`);
          // Successful rows are removed so a retry cannot accidentally create them again.
          let successIndex = 0;
          this.rows.update(current => current.filter(row => {
            if (!enteredRows.includes(row)) return true;
            return !results[successIndex++]?.ok;
          }));
        }
      },
      error: () => {
        this.saving.set(false);
        this.toast.error('Product creation was interrupted. Please review the rows and retry.');
      }
    });
  }

  trackRow(index: number): number { return index; }
}
