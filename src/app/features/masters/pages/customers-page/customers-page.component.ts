import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, Input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MasterFormDialogComponent } from '../../components/master-form-dialog/master-form-dialog.component';
import { MasterConfirmDialogComponent } from '../../components/master-confirm-dialog/master-confirm-dialog.component';
import { PartyDetailsDialogComponent } from '../../components/party-details-dialog/party-details-dialog.component';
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
  CustomerDuplicateWarning,
  MasterColumn,
  MasterField,
  MasterOption,
  MasterStatusFilter,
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

interface CustomerMasterConfig {
  title: string;
  singular: string;
  type: 'customers';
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
const EMAIL_PATTERN = '^$|^[a-zA-Z0-9._%+\\-]+@[a-zA-Z0-9.\\-]+\\.[a-zA-Z]{2,}$';

@Component({
  selector: 'app-customers-page',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MasterFormDialogComponent,
    MasterConfirmDialogComponent,
    PartyDetailsDialogComponent,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './customers-page.component.html',
  styleUrl: './customers-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CustomersPageComponent implements OnInit {
  @Input() embedded = false;

  private readonly service = inject(MastersService);
  private readonly authState = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly search$ = new Subject<string>();
  private readonly filterChange$ = new Subject<void>();
  private activeLoadSub?: Subscription;

  readonly config = signal<CustomerMasterConfig>(this.buildConfig());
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
  readonly sortBy = signal<string>('customerName');
  readonly sortDir = signal<'asc' | 'desc'>('asc');
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly showForm = signal(false);
  readonly editingUuid = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly customerDuplicates = signal<CustomerDuplicateWarning[]>([]);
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

  readonly partyTypeOptions: MasterOption[] = [
    { id: 'ALL', name: 'All types' },
    { id: 'RETAIL', name: 'Retail' },
    { id: 'WHOLESALE', name: 'Wholesale' },
    { id: 'CORPORATE', name: 'Corporate' },
    { id: 'DEALER', name: 'Dealer' },
    { id: 'OTHER', name: 'Other' }
  ];

  readonly fields = computed(() => this.config().fields);
  readonly canCreate = computed(() => this.authState.hasPermission(this.config().create));
  readonly canUpdate = computed(() => this.authState.hasPermission(this.config().update));
  readonly canDeactivate = computed(() => this.authState.hasPermission(this.config().deactivate));
  readonly canReactivate = computed(() => this.authState.hasPermission(this.config().deactivate));
  readonly canViewLedger = computed(() => this.authState.hasPermission('CUSTOMERS.LEDGER_VIEW'));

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

    this.filterChange$.pipe(
      debounceTime(300),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => {
      this.page.set(0);
      this.load();
    });

    this.load();
  }

  private buildConfig(): CustomerMasterConfig {
    const commonText = (key: string, label: string, required = false): MasterField =>
      ({ key, label, type: 'text', required, placeholder: `Enter ${label.toLowerCase()}` });
    const gstRegOptions: MasterOption[] = [
      { id: 'UNREGISTERED', name: 'Unregistered' },
      { id: 'REGULAR', name: 'Regular' },
      { id: 'COMPOSITION', name: 'Composition' },
      { id: 'CONSUMER', name: 'Consumer' }
    ];
    return {
      type: 'customers',
      title: 'Customers',
      singular: 'Customer',
      view: 'CUSTOMERS.VIEW',
      create: 'CUSTOMERS.CREATE',
      update: 'CUSTOMERS.UPDATE',
      deactivate: 'CUSTOMERS.DEACTIVATE',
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
        { key: 'address', label: 'Billing address', type: 'textarea', maxLength: 500 },
        { key: 'city', label: 'City', maxLength: 100 },
        { key: 'state', label: 'State', maxLength: 100 },
        { key: 'pincode', label: 'PIN code', pattern: '^$|^[0-9]{6}$', patternMessage: 'PIN code must be 6 digits.' },
        { key: 'shippingAddress', label: 'Shipping address', type: 'textarea', maxLength: 500 },
        { key: 'creditLimit', label: 'Credit limit (₹)', type: 'number', min: 0, step: '0.01' },
        { key: 'creditPeriodDays', label: 'Credit period (days)', type: 'number', min: 0, step: '1' }
      ]
    };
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
  }

  load(): void {
    this.activeLoadSub?.unsubscribe();
    this.loading.set(true);
    this.loadError.set(null);
    this.activeLoadSub = this.service.list<MasterRecord>(
      'customers',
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
        this.loadError.set('Unable to load customers. Please refresh and try again.');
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
      this.sortDir.set(['customerName', 'customerCode', 'city'].includes(sortBy) ? 'asc' : 'desc');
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
      'customers',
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
          this.toast.info('No customers to export.', 'Nothing to export');
          return;
        }
        const sheetRows = items.map(item => ({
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
        }));
        const worksheet = XLSX.utils.json_to_sheet(sheetRows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, this.config().title);
        XLSX.writeFile(workbook, 'customers-export.xlsx');
        this.toast.success(`${items.length} records exported to customers-export.xlsx.`, 'Export complete');
      },
      error: () => this.toast.error('Unable to export records. Please try again.', 'Export failed')
    });
  }

  openPartyDetails(row: MasterRecord, initialTab: 'overview' | 'summary' | 'ledger' = 'overview'): void {
    if (!row.uuid) return;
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
    if (!party?.uuid) return;
    this.partySummaryLoading.set(true);
    this.service.getPartySummary('customers', party.uuid).pipe(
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
    if (!party?.uuid || page < 0) return;
    this.partyLedgerLoading.set(true);
    this.service.getPartyLedger('customers', party.uuid, {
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
    if (!ledger || !party) return;
    const rows = ledger.entries.map(entry => ({
      Date: entry.transactionDate,
      Type: entry.transactionType,
      Reference: entry.referenceNumber,
      Sale: entry.salesAmount ?? 0,
      Payment: entry.paymentAmount ?? 0,
      Return: entry.salesReturnAmount ?? 0,
      Balance: entry.balance ?? 0
    }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Ledger');
    const code = String(party['customerCode'] || party.uuid);
    XLSX.writeFile(workbook, `${code}-ledger.xlsx`);
    this.toast.success('Ledger exported to Excel.', 'Export complete');
  }

  closePartyDetails(): void {
    this.selectedPartyDetails.set(null);
    this.partySummary.set(null);
    this.partyLedger.set(null);
  }

  openCreate(): void {
    if (!this.canCreate()) return;
    this.editingUuid.set(null);
    this.customerDuplicates.set([]);
    this.form.reset();
    this.form.patchValue({ customerType: 'RETAIL', gstRegistrationType: 'UNREGISTERED' });
    this.showForm.set(true);
  }

  openEdit(row: MasterRecord): void {
    if (!this.canUpdate() || !row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot edit record');
      return;
    }
    if (row.active === false) {
      this.toast.warning('Reactivate this customer before editing.', 'Inactive record');
      return;
    }
    this.editingUuid.set(row.uuid);
    this.customerDuplicates.set([]);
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
    this.form.reset();
  }

  save(): void {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    const payload = this.form.getRawValue();
    if (!this.customerDuplicates().length) {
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
    this.submitting.set(true);
    const uuid = this.editingUuid();
    const request = uuid
      ? this.service.update<MasterRecord>('customers', uuid, payload)
      : this.service.create<MasterRecord>('customers', payload);

    request.pipe(finalize(() => this.submitting.set(false))).subscribe({
      next: () => {
        this.showForm.set(false);
        this.customerDuplicates.set([]);
        this.toast.success(`Customer ${uuid ? 'updated' : 'created'} successfully.`, 'Customer saved');
        this.load();
      }
    });
  }

  deactivate(row: MasterRecord): void {
    if (!this.canDeactivate()) return;
    if (!row.uuid) {
      this.toast.error('This record does not contain a valid identifier. Refresh the list and try again.', 'Cannot deactivate record');
      return;
    }
    const displayName = String(row['customerName'] ?? '');
    const balance = Number(row['outstandingBalance'] ?? 0);

    this.confirmDialog.set({
      action: 'deactivate',
      row,
      title: `Deactivate customer "${displayName}"?`,
      message: 'Deactivating this customer hides it from new transactions while preserving all historical invoices and ledger entries.',
      confirmLabel: 'Deactivate Customer',
      usage: null,
      usageLoading: false,
      balanceWarning: balance !== 0
        ? `This customer has an open receivable balance of ${this.formatCurrency(balance)}. Financial balances will remain preserved in the ledger.`
        : null
    });
  }

  reactivate(row: MasterRecord): void {
    if (!this.canReactivate() || !row.uuid) return;
    const displayName = String(row['customerName'] ?? '');
    this.confirmDialog.set({
      action: 'reactivate',
      row,
      title: `Reactivate customer "${displayName}"?`,
      message: 'Reactivating this customer restores it for editing and new transactions.',
      confirmLabel: 'Reactivate Customer',
      usage: null,
      usageLoading: false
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
      ? this.service.deactivate('customers', dialog.row.uuid)
      : this.service.reactivate('customers', dialog.row.uuid);

    request.pipe(finalize(() => this.confirmSubmitting.set(false))).subscribe({
      next: () => {
        this.confirmDialog.set(null);
        this.toast.success(
          `Customer ${dialog.action === 'deactivate' ? 'deactivated' : 'reactivated'} successfully.`,
          'Customer updated'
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

  formatCurrency(value: unknown): string {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value ?? 0));
  }

  display(row: MasterRecord, key: string): string {
    const value = row[key];
    if (key === 'active') return value === true ? 'Active' : 'Inactive';
    if (value === null || value === undefined || value === '') return '—';
    if (key === 'outstandingBalance') {
      return this.formatCurrency(value);
    }
    return String(value);
  }

  trackByUuid(index: number, row: MasterRecord): string { return row.uuid || String(row['id'] ?? index); }
}
