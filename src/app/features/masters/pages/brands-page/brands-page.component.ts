import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MasterFormDialogComponent } from '../../components/master-form-dialog/master-form-dialog.component';
import { MasterDetailsDialogComponent } from '../../components/master-details-dialog/master-details-dialog.component';
import { MasterConfirmDialogComponent } from '../../components/master-confirm-dialog/master-confirm-dialog.component';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { debounceTime, distinctUntilChanged, finalize, Subject, Subscription } from 'rxjs';
import * as XLSX from 'xlsx';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { MastersService } from '../../services/masters.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import {
  MasterColumn,
  MasterField,
  MasterStatusFilter,
  MasterUsageResponse,
  PageResponse
} from '../../models/master.model';

interface MasterRecord {
  uuid: string;
  active?: boolean;
  [key: string]: unknown;
}

interface BrandMasterConfig {
  title: string;
  singular: string;
  type: 'brands';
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
  selector: 'app-brands-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MasterFormDialogComponent,
    MasterDetailsDialogComponent,
    MasterConfirmDialogComponent,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './brands-page.component.html',
  styleUrl: './brands-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BrandsPageComponent implements OnInit {
  @Input() embedded = false;

  private readonly service = inject(MastersService);
  private readonly authState = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly search$ = new Subject<string>();
  private activeLoadSub?: Subscription;

  readonly config = signal<BrandMasterConfig>(this.buildConfig());
  readonly rows = signal<MasterRecord[]>([]);
  readonly totalElements = signal(0);
  readonly totalPages = signal(0);
  readonly page = signal(0);
  readonly pageSize = 10;
  readonly search = signal('');
  readonly statusFilter = signal<MasterStatusFilter>('ALL');
  readonly sortBy = signal<string>('id');
  readonly sortDir = signal<'asc' | 'desc'>('desc');
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly showForm = signal(false);
  readonly editingUuid = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly customerDuplicates = signal<never[]>([]);
  readonly selectedMasterDetails = signal<MasterRecord | null>(null);
  readonly selectedMasterUsage = signal<MasterUsageResponse | null>(null);
  readonly masterUsageLoading = signal(false);
  readonly confirmDialog = signal<ConfirmDialogState | null>(null);
  readonly confirmSubmitting = signal(false);

  readonly fields = computed(() => this.config().fields);
  readonly canCreate = computed(() => this.authState.hasPermission(this.config().create));
  readonly canUpdate = computed(() => this.authState.hasPermission(this.config().update));
  readonly canDeactivate = computed(() => this.authState.hasPermission(this.config().deactivate));
  readonly canReactivate = computed(() => this.authState.hasPermission(this.config().deactivate));

  readonly form = new FormGroup<Record<string, FormControl<any>>>({});

  ngOnInit(): void {
    this.buildForm();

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

  private buildConfig(): BrandMasterConfig {
    const commonText = (key: string, label: string, required = false): MasterField =>
      ({ key, label, type: 'text', required, placeholder: `Enter ${label.toLowerCase()}` });
    return {
      type: 'brands',
      title: 'Product brands',
      singular: 'Brand',
      view: 'BRANDS.VIEW',
      create: 'BRANDS.CREATE',
      update: 'BRANDS.UPDATE',
      deactivate: 'BRANDS.DEACTIVATE',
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
  }

  load(): void {
    this.activeLoadSub?.unsubscribe();
    this.loading.set(true);
    this.loadError.set(null);
    this.activeLoadSub = this.service.list<MasterRecord>(
      'brands',
      this.page(),
      this.pageSize,
      this.search().trim(),
      {
        status: this.statusFilter(),
        sortBy: this.sortBy(),
        sortDir: this.sortDir()
      }
    ).pipe(
      finalize(() => this.loading.set(false))
    ).subscribe({
      next: response => this.applyPage(response),
      error: () => {
        this.loadError.set('Unable to load product brands. Please refresh and try again.');
      }
    });
  }

  private applyPage(response: PageResponse<MasterRecord>): void {
    this.rows.set(response.content ?? []);
    this.totalElements.set(response.totalElements ?? 0);
    this.totalPages.set(response.totalPages ?? 0);
  }

  onSearch(value: string): void {
    this.search$.next(value);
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
      this.sortDir.set(['name', 'code', 'countryOfOrigin'].includes(sortBy) ? 'asc' : 'desc');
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
    this.service.list<MasterRecord>(
      'brands',
      0,
      100,
      this.search().trim(),
      {
        status: this.statusFilter(),
        sortBy: this.sortBy(),
        sortDir: this.sortDir()
      }
    ).subscribe({
      next: response => {
        const items = response.content ?? [];
        if (!items.length) {
          this.toast.info('No product brands to export.', 'Nothing to export');
          return;
        }
        const sheetRows = items.map(item => ({
          Code: item['code'] ?? '',
          Name: item['name'] ?? '',
          'Country of Origin': item['countryOfOrigin'] ?? '',
          Website: item['website'] ?? '',
          Description: item['description'] ?? '',
          'Linked Products': Number(item['productCount'] ?? 0),
          'Active Products': Number(item['activeProductCount'] ?? 0),
          Status: item.active === true ? 'Active' : 'Inactive'
        }));
        const worksheet = XLSX.utils.json_to_sheet(sheetRows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, this.config().title);
        XLSX.writeFile(workbook, 'brands-export.xlsx');
        this.toast.success(`${items.length} records exported to brands-export.xlsx.`, 'Export complete');
      },
      error: () => this.toast.error('Unable to export records. Please try again.', 'Export failed')
    });
  }

  openMasterDetails(row: MasterRecord): void {
    if (!row.uuid) return;
    this.selectedMasterDetails.set(row);
    this.selectedMasterUsage.set(null);
    this.masterUsageLoading.set(true);
    this.service.getUsage('brands', row.uuid).pipe(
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

  openCreate(): void {
    if (!this.canCreate()) return;
    this.editingUuid.set(null);
    this.form.reset();
    this.showForm.set(true);
  }

  openEdit(row: MasterRecord): void {
    if (!this.canUpdate() || !row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot edit record');
      return;
    }
    if (row.active === false) {
      this.toast.warning('Reactivate this brand before editing.', 'Inactive record');
      return;
    }
    this.editingUuid.set(row.uuid);
    this.form.reset();
    const values: Record<string, unknown> = {};
    for (const field of this.config().fields) values[field.key] = row[field.key] ?? null;
    this.form.patchValue(values, { emitEvent: false });
    this.showForm.set(true);
  }

  closeForm(): void {
    if (this.submitting()) return;
    this.showForm.set(false);
    this.form.reset();
  }

  save(): void {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    const payload = this.form.getRawValue();
    this.submitting.set(true);
    const uuid = this.editingUuid();
    const request = uuid
      ? this.service.update<MasterRecord>('brands', uuid, payload)
      : this.service.create<MasterRecord>('brands', payload);

    request.pipe(finalize(() => this.submitting.set(false))).subscribe({
      next: () => {
        this.showForm.set(false);
        this.toast.success(`Brand ${uuid ? 'updated' : 'created'} successfully.`, 'Brand saved');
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
      title: `Deactivate brand "${displayName}"?`,
      message: 'Deactivating this brand hides it from new product forms while preserving existing products.',
      confirmLabel: 'Deactivate Brand',
      usage: null,
      usageLoading: true,
      balanceWarning: null
    });

    this.service.getUsage('brands', row.uuid).subscribe({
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

  reactivate(row: MasterRecord): void {
    if (!this.canReactivate() || !row.uuid) return;
    const displayName = String(row['name'] ?? '');
    this.confirmDialog.set({
      action: 'reactivate',
      row,
      title: `Reactivate brand "${displayName}"?`,
      message: 'Reactivating this brand restores it for editing and new transactions.',
      confirmLabel: 'Reactivate Brand',
      usage: null,
      usageLoading: true
    });

    this.service.getUsage('brands', row.uuid).subscribe({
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

  closeConfirmDialog(): void {
    if (this.confirmSubmitting()) return;
    this.confirmDialog.set(null);
  }

  executeConfirmAction(): void {
    const dialog = this.confirmDialog();
    if (!dialog || this.confirmSubmitting() || !dialog.row.uuid) return;
    this.confirmSubmitting.set(true);

    const request = dialog.action === 'deactivate'
      ? this.service.deactivate('brands', dialog.row.uuid)
      : this.service.reactivate('brands', dialog.row.uuid);

    request.pipe(finalize(() => this.confirmSubmitting.set(false))).subscribe({
      next: () => {
        this.confirmDialog.set(null);
        this.toast.success(
          `Brand ${dialog.action === 'deactivate' ? 'deactivated' : 'reactivated'} successfully.`,
          'Brand updated'
        );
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

  display(row: MasterRecord, key: string): string {
    const value = row[key];
    if (key === 'active') return value === true ? 'Active' : 'Inactive';
    if (key === 'productCount') {
      const total = Number(value ?? 0);
      const activeCount = Number(row['activeProductCount'] ?? 0);
      return total === 0 ? '0' : `${total} (${activeCount} active)`;
    }
    if (value === null || value === undefined || value === '') return '—';
    return String(value);
  }

  trackByUuid(index: number, row: MasterRecord): string { return row.uuid || String(row['id'] ?? index); }
}
