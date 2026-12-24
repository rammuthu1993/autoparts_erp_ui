import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, debounceTime, distinctUntilChanged, of, Subject, switchMap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

export type DebtCashFlowOption = 'NONE' | 'PETTY_CASH' | 'ACCOUNT';

export interface PersonalDebtRow {
  uuid: string;
  referenceNumber: string;
  personName: string;
  phone: string | null;
  amount: number;
  givenAt: string;
  status: 'NOT_RECEIVED' | 'RECEIVED';
  receivedAt: string | null;
  notes: string | null;
  fundType: DebtCashFlowOption;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalDebtSummary {
  pendingCount: number;
  receivedCount: number;
  totalPendingAmount: number;
  totalReceivedAmount: number;
  totalGivenAmount: number;
}

@Component({
  selector: 'app-people-debt-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyPipe, DatePipe, AppIconComponent, AppTooltipDirective, SkeletonComponent],
  templateUrl: './people-debt-tab.component.html',
  styleUrl: './people-debt-tab.component.scss',
})
export class PeopleDebtTabComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1/finance/debts`;

  readonly canManage = input<boolean>(false);

  readonly summary = signal<PersonalDebtSummary | null>(null);
  readonly rows = signal<PersonalDebtRow[]>([]);
  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly saving = signal(false);
  readonly updatingUuid = signal<string | null>(null);
  readonly deleteConfirm = signal<PersonalDebtRow | null>(null);
  readonly editTarget = signal<PersonalDebtRow | null>(null);
  readonly editSaving = signal(false);

  // Entry form
  readonly personName = signal('');
  readonly phone = signal('');
  readonly amount = signal<number | null>(100);
  readonly givenAtLocal = signal(this.currentLocalDateTime());
  readonly notes = signal('');
  readonly fundType = signal<DebtCashFlowOption>('NONE');

  // Edit modal form
  readonly editPersonName = signal('');
  readonly editPhone = signal('');
  readonly editAmount = signal<number | null>(null);
  readonly editGivenAtLocal = signal('');
  readonly editNotes = signal('');
  readonly editFundType = signal<DebtCashFlowOption>('NONE');

  // Register filters
  readonly search = signal('');
  readonly statusFilter = signal<'ALL' | 'NOT_RECEIVED' | 'RECEIVED'>('ALL');
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);

  private readonly search$ = new Subject<string>();
  private readonly loadTrigger$ = new Subject<void>();

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(260), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        this.loadDebts();
      });

    this.loadTrigger$
      .pipe(
        switchMap(() => {
          this.loading.set(true);
          let params = new HttpParams()
            .set('page', String(this.page()))
            .set('size', '20')
            .set('status', this.statusFilter());
          if (this.search().trim()) {
            params = params.set('search', this.search().trim());
          }
          return this.http
            .get<{ content: PersonalDebtRow[]; totalPages: number; totalElements: number }>(`${this.base}/paged`, { params })
            .pipe(
              catchError(() => {
                this.toast.error('Could not load debt records.');
                return of(null);
              })
            );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(res => {
        this.loading.set(false);
        this.hasLoadedOnce.set(true);
        if (res) {
          this.rows.set(res.content ?? []);
          this.totalPages.set(res.totalPages ?? 0);
          this.totalElements.set(res.totalElements ?? 0);
        }
      });

    this.refreshAll();
  }

  refreshAll(): void {
    this.loadSummary();
    this.loadDebts();
  }

  loadSummary(): void {
    this.http
      .get<PersonalDebtSummary>(`${this.base}/summary`)
      .pipe(catchError(() => of(null)))
      .subscribe(res => {
        if (res) this.summary.set(res);
      });
  }

  loadDebts(): void {
    this.loadTrigger$.next();
  }

  onSearchInput(value: string): void {
    this.search.set(value);
    this.search$.next(value);
  }

  onStatusFilterChange(value: 'ALL' | 'NOT_RECEIVED' | 'RECEIVED'): void {
    this.statusFilter.set(value);
    this.page.set(0);
    this.loadDebts();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (next < 0 || next >= this.totalPages()) return;
    this.page.set(next);
    this.loadDebts();
  }

  setQuickAmount(val: number): void {
    this.amount.set(val);
  }

  createDebt(): void {
    const name = this.personName().trim();
    const amt = Number(this.amount() ?? 0);
    if (!name) {
      this.toast.error('Please enter the person name.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      this.toast.error('Amount must be greater than 0.');
      return;
    }

    const givenIso = this.givenAtLocal()
      ? new Date(this.givenAtLocal()).toISOString()
      : new Date().toISOString();

    this.saving.set(true);
    this.http
      .post<PersonalDebtRow>(this.base, {
        personName: name,
        phone: this.phone().trim() || undefined,
        amount: amt,
        givenAt: givenIso,
        notes: this.notes().trim() || undefined,
        fundType: this.fundType(),
      })
      .subscribe({
        next: created => {
          this.saving.set(false);
          this.toast.success(`Recorded ${created.referenceNumber} for ${created.personName}.`);
          this.personName.set('');
          this.phone.set('');
          this.amount.set(100);
          this.givenAtLocal.set(this.currentLocalDateTime());
          this.notes.set('');
          this.fundType.set('NONE');
          this.refreshAll();
        },
        error: err => {
          this.saving.set(false);
          this.toast.error(err?.error?.message || 'Could not record debt.');
        },
      });
  }

  toggleStatus(row: PersonalDebtRow): void {
    if (!this.canManage()) return;
    const nextStatus = row.status === 'NOT_RECEIVED' ? 'RECEIVED' : 'NOT_RECEIVED';
    this.updatingUuid.set(row.uuid);
    this.http
      .patch<PersonalDebtRow>(`${this.base}/${row.uuid}/status`, {
        status: nextStatus,
        receivedAt: nextStatus === 'RECEIVED' ? new Date().toISOString() : null,
      })
      .subscribe({
        next: updated => {
          this.updatingUuid.set(null);
          this.toast.success(
            updated.status === 'RECEIVED'
              ? `Marked ${updated.referenceNumber} (${updated.personName}) as Received.`
              : `Marked ${updated.referenceNumber} (${updated.personName}) as Not Received.`
          );
          this.refreshAll();
        },
        error: err => {
          this.updatingUuid.set(null);
          this.toast.error(err?.error?.message || 'Could not update status.');
        },
      });
  }

  confirmDelete(): void {
    const target = this.deleteConfirm();
    if (!target) return;
    this.updatingUuid.set(target.uuid);
    this.http.delete(`${this.base}/${target.uuid}`).subscribe({
      next: () => {
        this.updatingUuid.set(null);
        this.deleteConfirm.set(null);
        this.toast.success(`Deleted ${target.referenceNumber}.`);
        this.refreshAll();
      },
      error: () => {
        this.updatingUuid.set(null);
        this.toast.error('Could not delete record.');
      },
    });
  }

  openEdit(row: PersonalDebtRow): void {
    if (!this.canManage()) return;
    this.editTarget.set(row);
    this.editPersonName.set(row.personName ?? '');
    this.editPhone.set(row.phone ?? '');
    this.editAmount.set(row.amount);
    this.editGivenAtLocal.set(this.toLocalDateTimeInput(row.givenAt));
    this.editFundType.set(row.fundType ?? 'NONE');
    this.editNotes.set(row.notes ?? '');
  }

  closeEdit(): void {
    if (this.editSaving()) return;
    this.editTarget.set(null);
  }

  saveEdit(): void {
    const target = this.editTarget();
    if (!target || !this.canManage()) return;
    const name = this.editPersonName().trim();
    const amt = Number(this.editAmount() ?? 0);
    if (!name) {
      this.toast.error('Please enter the person name.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      this.toast.error('Amount must be greater than 0.');
      return;
    }

    const givenIso = this.editGivenAtLocal()
      ? new Date(this.editGivenAtLocal()).toISOString()
      : target.givenAt;

    this.editSaving.set(true);
    this.http
      .put<PersonalDebtRow>(`${this.base}/${target.uuid}`, {
        personName: name,
        phone: this.editPhone().trim() || undefined,
        amount: amt,
        givenAt: givenIso,
        notes: this.editNotes().trim() || undefined,
        fundType: this.editFundType(),
      })
      .subscribe({
        next: updated => {
          this.editSaving.set(false);
          this.editTarget.set(null);
          this.toast.success(`Updated ${updated.referenceNumber} (${updated.personName}).`);
          this.refreshAll();
        },
        error: err => {
          this.editSaving.set(false);
          this.toast.error(err?.error?.message || 'Could not update debt record.');
        },
      });
  }

  fundLabel(fundType?: string | null): string {
    if (fundType === 'PETTY_CASH') return 'Petty Cash';
    if (fundType === 'ACCOUNT') return 'Account';
    return 'Other (No Cash Flow)';
  }

  private currentLocalDateTime(): string {
    return this.formatLocalDateTime(new Date());
  }

  private toLocalDateTimeInput(iso?: string | null): string {
    if (!iso) return this.currentLocalDateTime();
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return this.currentLocalDateTime();
    return this.formatLocalDateTime(d);
  }

  private formatLocalDateTime(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
}
