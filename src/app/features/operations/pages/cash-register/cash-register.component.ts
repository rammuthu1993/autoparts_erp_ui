import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { CashRegisterDialogComponent } from '../../components/cash-register-dialog/cash-register-dialog.component';
import { OpenSessionDialogComponent } from '../../components/open-session-dialog/open-session-dialog.component';
import { CloseSessionDialogComponent } from '../../components/close-session-dialog/close-session-dialog.component';
import { FundType, Page, Register, Session } from '../../models/operations.models';
import { formatFundLabel, formatInrMoney, getLocalDateString, hasCashDifference } from '../../models/operations.utils';

@Component({
  selector: 'app-cash-register',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    DatePipe,
    CashRegisterDialogComponent,
    OpenSessionDialogComponent,
    CloseSessionDialogComponent,
    AppFormValidationDirective,
    SkeletonComponent,
    AppIconComponent,
    AppTooltipDirective
  ],
  templateUrl: './cash-register.component.html',
  styleUrl: './cash-register.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CashRegisterComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  private readonly base = `${API_BASE_URL}/api/v1`;

  readonly loading = signal(false);
  readonly hasLoadedOnce = signal(false);
  readonly saving = signal(false);
  readonly today = getLocalDateString();

  readonly rows = signal<Register[]>([]);
  readonly registers = signal<Register[]>([]);
  readonly activeSessions = signal<Record<string, Session | null>>({});
  readonly showRegisterForm = signal(false);
  readonly showOpenSession = signal(false);
  readonly showCloseSession = signal(false);
  readonly selectedRegister = signal<Register | null>(null);

  readonly cashTab = signal<'registers' | 'sessions' | 'movements'>('registers');
  readonly myActiveCashSession = signal<Session | null>(null);
  readonly activeFundSessions = signal<{ PETTY_CASH: Session | null; ACCOUNT: Session | null }>({ PETTY_CASH: null, ACCOUNT: null });
  readonly registerFundSessions = signal<Record<string, { PETTY_CASH: Session | null; ACCOUNT: Session | null }>>({});
  readonly selectedClosingFund = signal<FundType>('PETTY_CASH');
  readonly showTransferModal = signal(false);
  readonly sessionHistoryFundFilter = signal<'' | FundType>('');
  readonly sessionHistoryFromDate = signal('');
  readonly sessionHistoryToDate = signal('');
  readonly sessionHistory = signal<Session[]>([]);
  readonly sessionHistoryPage = signal(0);
  readonly sessionHistoryTotalPages = signal(0);
  readonly activeMovementSessionUuid = signal<string>('');
  readonly sessionMovements = signal<any[]>([]);
  readonly sessionMovementPage = signal(0);
  readonly sessionMovementTotalPages = signal(0);
  readonly movementCategories = signal<any[]>([]);
  readonly movementFromDate = signal('');
  readonly movementToDate = signal('');
  readonly movementLedgerTypeFilter = signal('');
  readonly movementCategoryFilter = signal('');
  readonly movementReferenceFilter = signal('');
  readonly movementReversalFilter = signal('');
  readonly openingPreview = signal<any | null>(null);
  readonly pendingOpeningReconciliations = signal<any[]>([]);
  readonly reversingMovement = signal<any | null>(null);
  readonly reverseMovementReason = signal('');

  readonly registerForm = this.fb.group({
    registerCode: ['', [Validators.required, Validators.maxLength(30)]],
    name: ['', [Validators.required, Validators.maxLength(100)]],
    description: ['', Validators.maxLength(300)]
  });
  readonly openingForm = this.fb.group({
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    openingBalance: [0, [Validators.required, Validators.min(0)]],
    reasonCode: [''],
    explanation: ['', Validators.maxLength(500)],
    openingNotes: ['', Validators.maxLength(500)]
  });
  readonly closingForm = this.fb.group({
    actualClosingBalance: [0, [Validators.required, Validators.min(0)]],
    useDenominations: [false],
    denomination500: [0, [Validators.min(0)]],
    denomination200: [0, [Validators.min(0)]],
    denomination100: [0, [Validators.min(0)]],
    denomination50: [0, [Validators.min(0)]],
    denomination20: [0, [Validators.min(0)]],
    denomination10: [0, [Validators.min(0)]],
    coinsAmount: [0, [Validators.min(0)]],
    differenceReason: ['', Validators.maxLength(500)]
  });
  readonly manualMovementForm = this.fb.group({
    fundType: ['PETTY_CASH' as FundType, Validators.required],
    movementType: ['IN', Validators.required],
    categoryId: [null as number | null],
    transactionDate: [this.today, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: ['', Validators.maxLength(100)],
    description: ['', [Validators.required, Validators.maxLength(300)]]
  });
  readonly transferForm = this.fb.group({
    fromFund: ['ACCOUNT' as FundType, Validators.required],
    toFund: ['PETTY_CASH' as FundType, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referenceNumber: ['', Validators.maxLength(100)],
    description: ['', [Validators.required, Validators.maxLength(300)]]
  });

  get canCreateRegister(): boolean { return this.auth.hasPermission('CASH_REGISTER.CREATE') && !this.registers().some(r => r.active); }
  get canOpenRegister(): boolean { return this.auth.hasPermission('CASH_REGISTER.OPEN'); }
  get canCloseRegister(): boolean { return this.auth.hasPermission('CASH_REGISTER.CLOSE'); }
  get canApproveCashVariance(): boolean { return this.auth.hasPermission('CASH_REGISTER.APPROVE_VARIANCE'); }

  ngOnInit(): void {
    this.loadMyActiveCashSession();
    this.loadRegisters();
    this.loadSessionHistory();
    this.loadMovementCategories();
    this.loadPendingOpeningReconciliations();
  }

  loadRegisters(): void {
    this.loading.set(true);
    this.http.get<Register[]>(`${this.base}/cash-registers`)
      .pipe(finalize(() => { this.loading.set(false); this.hasLoadedOnce.set(true); }))
      .subscribe({
        next: rows => {
          this.rows.set(rows ?? []);
          this.registers.set(rows ?? []);
          for (const r of rows ?? []) this.loadLatestSession(r);
        },
        error: () => this.toast.error('Cash registers could not be loaded.')
      });
  }

  private loadLatestSession(r: Register): void {
    forkJoin({
      petty: this.http.get<Session>(`${this.base}/cash-registers/${r.uuid}/sessions/latest`, {
        params: new HttpParams().set('fundType', 'PETTY_CASH')
      }).pipe(catchError(() => of(null))),
      account: this.http.get<Session>(`${this.base}/cash-registers/${r.uuid}/sessions/latest`, {
        params: new HttpParams().set('fundType', 'ACCOUNT')
      }).pipe(catchError(() => of(null)))
    }).subscribe(({ petty, account }) => {
      this.registerFundSessions.update(curr => ({
        ...curr,
        [r.uuid]: { PETTY_CASH: petty, ACCOUNT: account }
      }));
      this.activeSessions.update(current => ({ ...current, [r.uuid]: petty ?? account }));
    });
  }

  createRegister(): void {
    if (this.registers().some(r => r.active)) {
      this.toast.error('This shop already has an active cash register. Reuse it for every shift.');
      this.showRegisterForm.set(false);
      return;
    }
    if (this.registerForm.invalid || this.saving()) {
      this.registerForm.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers`, this.registerForm.getRawValue())
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.showRegisterForm.set(false);
          this.toast.success('Cash register created.');
          this.loadRegisters();
        },
        error: () => this.toast.error('Cash register could not be created.')
      });
  }

  loadMyActiveCashSession(): void {
    this.http.get<Session[]>(`${this.base}/cash-registers/sessions/active`)
      .pipe(catchError(() => of([] as Session[])))
      .subscribe(list => {
        const petty = (list ?? []).find(s => (s.fundType ?? 'PETTY_CASH') === 'PETTY_CASH') ?? null;
        const account = (list ?? []).find(s => s.fundType === 'ACCOUNT') ?? null;
        this.activeFundSessions.set({ PETTY_CASH: petty, ACCOUNT: account });
        this.myActiveCashSession.set(petty ?? account);
      });
  }

  loadSessionHistory(): void {
    let params = new HttpParams().set('page', String(this.sessionHistoryPage())).set('size', '20');
    if (this.sessionHistoryFundFilter()) {
      params = params.set('fundType', this.sessionHistoryFundFilter());
    }
    if (this.sessionHistoryFromDate()) {
      params = params.set('fromDate', this.sessionHistoryFromDate());
    }
    if (this.sessionHistoryToDate()) {
      params = params.set('toDate', this.sessionHistoryToDate());
    }
    this.http.get<Page<Session>>(`${this.base}/cash-registers/sessions/paged`, { params })
      .pipe(catchError(() => of({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 })))
      .subscribe(r => {
        this.sessionHistory.set(r.content ?? []);
        this.sessionHistoryTotalPages.set(r.totalPages ?? 0);
      });
  }

  openDefaultMovementsTab(): void {
    this.activeMovementSessionUuid.set('');
    this.movementFromDate.set(this.today);
    this.movementToDate.set(this.today);
    this.sessionMovementPage.set(0);
    this.cashTab.set('movements');
    this.loadSessionMovements('');
  }

  openMovementsTab(sessionUuid: string, fundType?: FundType): void {
    const session = [this.activeFundSessions().PETTY_CASH, this.activeFundSessions().ACCOUNT]
      .find(item => item?.uuid === sessionUuid);
    const selectedFund = fundType ?? session?.fundType ?? 'PETTY_CASH';
    this.manualMovementForm.controls.fundType.setValue(selectedFund);
    this.activeMovementSessionUuid.set(sessionUuid);
    this.cashTab.set('movements');
    this.loadSessionMovements(sessionUuid);
  }

  onExternalMovementFundChange(): void {
    const fundType = (this.manualMovementForm.controls.fundType.value || 'PETTY_CASH') as FundType;
    const session = this.activeFundSessions()[fundType];
    if (!session?.uuid) {
      this.activeMovementSessionUuid.set('');
      this.sessionMovements.set([]);
      this.toast.error(`No active ${fundType === 'ACCOUNT' ? 'Account' : 'Petty Cash'} session is available.`);
      return;
    }
    this.activeMovementSessionUuid.set(session.uuid);
    this.loadSessionMovements(session.uuid);
  }

  loadMovementCategories(): void {
    this.http.get<any>(`${this.base}/cash-registers/movement-categories`)
      .pipe(catchError(() => of({ data: [] })))
      .subscribe(res => this.movementCategories.set(res?.data ?? []));
  }

  loadPendingOpeningReconciliations(): void {
    this.http.get<Page<any>>(`${this.base}/cash-registers/opening-reconciliations`, {
      params: new HttpParams().set('status', 'PENDING_APPROVAL').set('page', '0').set('size', '20')
    }).pipe(catchError(() => of({ content: [] } as any)))
      .subscribe(res => this.pendingOpeningReconciliations.set(res?.content ?? []));
  }

  approveOpeningReconciliation(uuid: string): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/opening-reconciliations/${uuid}/approve`, {})
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Opening reconciliation approved and session opened.');
          this.loadPendingOpeningReconciliations();
          this.loadRegisters();
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to approve reconciliation.')
      });
  }

  rejectOpeningReconciliation(uuid: string): void {
    const reason = window.prompt('Enter rejection reason (minimum 3 characters):');
    if (!reason || reason.trim().length < 3 || this.saving()) return;
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/opening-reconciliations/${uuid}/reject`, {
      rejectionReason: reason.trim()
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('Opening reconciliation rejected.');
          this.loadPendingOpeningReconciliations();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to reject reconciliation.')
      });
  }

  onMovementDateFilterChange(which: 'from' | 'to', value: string): void {
    const clean = (value ?? '').trim();
    if (which === 'from') {
      this.movementFromDate.set(clean);
    } else {
      this.movementToDate.set(clean);
    }
  }

  searchCashMovements(): void {
    this.sessionMovementPage.set(0);
    this.loadSessionMovements(this.activeMovementSessionUuid());
  }

  resetCashMovementFilters(): void {
    this.movementFromDate.set(this.today);
    this.movementToDate.set(this.today);
    this.movementLedgerTypeFilter.set('');
    this.movementCategoryFilter.set('');
    this.movementReversalFilter.set('');
    this.movementReferenceFilter.set('');
    this.sessionMovementPage.set(0);
    this.loadSessionMovements(this.activeMovementSessionUuid());
  }

  loadSessionMovements(sessionUuid?: string): void {
    let params = new HttpParams()
      .set('page', String(this.sessionMovementPage()))
      .set('size', '25')
      .set('sortBy', 'createdAt')
      .set('sortDir', 'desc');
    const hasDateFilter = Boolean(this.movementFromDate() || this.movementToDate());
    if (sessionUuid && !hasDateFilter) {
      params = params.set('sessionUuid', sessionUuid);
    }
    if (this.movementFromDate()) {
      params = params.set('fromDate', this.movementFromDate());
    }
    if (this.movementToDate()) {
      params = params.set('toDate', this.movementToDate());
    }
    if (this.movementLedgerTypeFilter()) {
      params = params.set('movementType', this.movementLedgerTypeFilter());
    }
    if (this.movementCategoryFilter()) {
      params = params.set('categoryId', this.movementCategoryFilter());
    }
    if (this.movementReferenceFilter().trim()) {
      params = params.set('referenceNumber', this.movementReferenceFilter().trim());
    }
    if (this.movementReversalFilter()) {
      params = params.set('reversalStatus', this.movementReversalFilter());
    }
    this.http.get<Page<any>>(`${this.base}/cash-registers/movements/paged`, {
      params
    }).subscribe({
      next: r => {
        this.sessionMovements.set(r.content ?? []);
        this.sessionMovementTotalPages.set(r.totalPages ?? 0);
      },
      error: () => this.toast.error('Cash movements could not be loaded.')
    });
  }

  openReverseMovementModal(movement: any): void {
    this.reversingMovement.set(movement);
    this.reverseMovementReason.set('');
  }

  confirmReverseMovement(): void {
    const mov = this.reversingMovement();
    const reason = this.reverseMovementReason().trim();
    if (!mov || reason.length < 3 || this.saving()) return;
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/movements/${mov.uuid}/reverse`, { reason })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.reversingMovement.set(null);
          this.reverseMovementReason.set('');
          this.toast.success('Movement reversed with an offsetting entry.');
          this.loadSessionMovements(this.activeMovementSessionUuid());
          this.loadRegisters();
          this.loadMyActiveCashSession();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to reverse cash movement.')
      });
  }

  createManualMovement(): void {
    const v = this.manualMovementForm.getRawValue();
    const fundType = v.fundType as FundType;
    const sessionUuid = this.activeFundSessions()[fundType]?.uuid;
    if (!sessionUuid || this.manualMovementForm.invalid || this.saving()) {
      this.manualMovementForm.markAllAsTouched();
      if (!sessionUuid) {
        this.toast.error(`Open ${fundType === 'ACCOUNT' ? 'an Account' : 'a Petty Cash'} session before recording an external movement.`);
      }
      return;
    }
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/sessions/${sessionUuid}/movements`, {
      movementType: v.movementType,
      sourceType: 'MANUAL',
      amount: Number(v.amount),
      categoryId: v.categoryId ? Number(v.categoryId) : undefined,
      transactionDate: v.transactionDate || this.today,
      referenceNumber: v.referenceNumber?.trim() || undefined,
      description: v.description?.trim()
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.manualMovementForm.reset({ fundType, movementType: 'IN', categoryId: null, transactionDate: this.today, amount: null, referenceNumber: '', description: '' });
          this.toast.success(`External ${v.movementType === 'IN' ? 'receipt' : 'withdrawal'} recorded in the active cash session.`);
          this.loadSessionMovements(sessionUuid);
          this.loadRegisters();
          this.loadMyActiveCashSession();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to record external cash movement.')
      });
  }

  openTransferModal(): void {
    this.transferForm.reset({ fromFund: 'ACCOUNT', toFund: 'PETTY_CASH', amount: null, referenceNumber: '', description: '' });
    this.showTransferModal.set(true);
  }

  onTransferFromFundChange(): void {
    const from = this.transferForm.controls.fromFund.value;
    this.transferForm.controls.toFund.setValue(from === 'ACCOUNT' ? 'PETTY_CASH' : 'ACCOUNT');
  }

  confirmTransfer(): void {
    if (this.transferForm.invalid || this.saving()) {
      this.transferForm.markAllAsTouched();
      return;
    }
    const v = this.transferForm.getRawValue();
    if (v.fromFund === v.toFund) {
      this.toast.error('Source and destination funds must be different.');
      return;
    }
    this.saving.set(true);
    this.http.post(`${this.base}/cash-registers/transfers`, {
      fromFund: v.fromFund,
      toFund: v.toFund,
      amount: Number(v.amount),
      referenceNumber: v.referenceNumber?.trim() || undefined,
      description: v.description?.trim()
    }).pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => {
          this.showTransferModal.set(false);
          this.toast.success(`Transferred ${this.money(Number(v.amount))} from ${this.fundLabel(v.fromFund)} to ${this.fundLabel(v.toFund)}.`);
          this.loadRegisters();
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
          if (this.activeMovementSessionUuid()) {
            this.loadSessionMovements(this.activeMovementSessionUuid());
          }
        },
        error: e => this.toast.error(e?.error?.message || 'Fund transfer failed.')
      });
  }

  openSession(r: Register, fundType: FundType = 'PETTY_CASH'): void {
    this.saving.set(true);
    this.http.get<any>(`${this.base}/cash-registers/${r.uuid}/opening-preview`, {
      params: new HttpParams().set('fundType', fundType).set('businessDate', this.today)
    }).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: preview => {
        if (preview?.latestReconciliation?.approvalStatus === 'PENDING_APPROVAL') {
          this.toast.error(`An opening reconciliation is already pending approval for ${this.fundLabel(fundType)}.`);
          this.loadPendingOpeningReconciliations();
          return;
        }
        const expected = Number(preview?.expectedOpeningBalance ?? 0);
        this.openingPreview.set(preview);
        this.selectedRegister.set(r);
        this.openingForm.reset({
          fundType,
          openingBalance: Number.isFinite(expected) ? expected : 0,
          reasonCode: '',
          explanation: '',
          openingNotes: ''
        });
        this.showOpenSession.set(true);
      },
      error: e => this.toast.error(e?.error?.message || 'Previous session balance could not be loaded. Please try again.')
    });
  }

  openingVariance(): number {
    const preview = this.openingPreview();
    if (!preview) return 0;
    const expected = Number(preview.expectedOpeningBalance ?? 0);
    const actual = Number(this.openingForm.controls.openingBalance.value ?? 0);
    return Math.round((actual - expected + Number.EPSILON) * 100) / 100;
  }

  confirmOpenSession(): void {
    const r = this.selectedRegister();
    if (!r || this.openingForm.invalid || this.saving()) { this.openingForm.markAllAsTouched(); return; }
    const v = this.openingForm.getRawValue();
    const variance = this.openingVariance();
    const explanation = v.explanation?.trim() ?? '';
    if (variance !== 0 && explanation.length < 5) {
      this.openingForm.controls.explanation.markAsTouched();
      this.toast.error('Please enter a variance reason of at least 5 characters.');
      return;
    }
    this.saving.set(true);
    const fundType = (v.fundType ?? 'PETTY_CASH') as FundType;
    this.http.post<any>(`${this.base}/cash-registers/${r.uuid}/sessions/reconciled`, {
      fundType,
      businessDate: this.today,
      openingBalance: Number(v.openingBalance),
      reasonCode: variance !== 0 ? 'OTHER' : undefined,
      explanation: variance !== 0 ? explanation : undefined,
      openingNotes: v.openingNotes?.trim() || undefined
    })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: res => {
          this.showOpenSession.set(false);
          if (res?.pendingApproval) {
            this.toast.success('Opening variance exceeds tolerance. Submitted for manager approval.');
            this.loadPendingOpeningReconciliations();
            return;
          }
          const s = res?.session;
          if (s) {
            this.registerFundSessions.update(curr => ({
              ...curr,
              [r.uuid]: { ...(curr[r.uuid] ?? { PETTY_CASH: null, ACCOUNT: null }), [fundType]: s }
            }));
            this.activeSessions.update(curr => ({ ...curr, [r.uuid]: s }));
          }
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
          this.toast.success(`${this.fundLabel(fundType)} session opened for ${r.name}.`);
        },
        error: e => this.toast.error(e?.error?.message || 'Could not open session.')
      });
  }

  closeSession(r: Register, fundType?: FundType): void {
    const regSessions = this.registerFundSessions()[r.uuid];
    const targetFund = fundType ?? this.activeSessions()[r.uuid]?.fundType ?? 'PETTY_CASH';
    const session = (targetFund === 'ACCOUNT' ? regSessions?.ACCOUNT : regSessions?.PETTY_CASH) ?? this.activeSessions()[r.uuid];
    if (!session) return;
    this.selectedRegister.set(r);
    this.selectedClosingFund.set((session.fundType ?? targetFund) as FundType);
    this.activeSessions.update(curr => ({ ...curr, [r.uuid]: session }));
    this.closingForm.reset({
      actualClosingBalance: Math.max(0, Number(session.expectedClosingBalance ?? 0)),
      useDenominations: false,
      denomination500: 0,
      denomination200: 0,
      denomination100: 0,
      denomination50: 0,
      denomination20: 0,
      denomination10: 0,
      coinsAmount: 0,
      differenceReason: ''
    });
    this.showCloseSession.set(true);
  }

  closingDenominationTotal(): number {
    const v = this.closingForm.getRawValue();
    const notes =
      (Number(v.denomination500) || 0) * 500 +
      (Number(v.denomination200) || 0) * 200 +
      (Number(v.denomination100) || 0) * 100 +
      (Number(v.denomination50) || 0) * 50 +
      (Number(v.denomination20) || 0) * 20 +
      (Number(v.denomination10) || 0) * 10;
    return Math.round((notes + (Number(v.coinsAmount) || 0) + Number.EPSILON) * 100) / 100;
  }

  closingDifference(): number {
    const r = this.selectedRegister();
    const session = r ? this.activeSessions()[r.uuid] : null;
    if (!session) return 0;
    const actual = this.closingForm.controls.useDenominations.value
      ? this.closingDenominationTotal()
      : Number(this.closingForm.controls.actualClosingBalance.value ?? 0);
    return Math.round((actual - Number(session.expectedClosingBalance ?? 0) + Number.EPSILON) * 100) / 100;
  }

  confirmCloseSession(): void {
    const r = this.selectedRegister();
    const session = r ? this.activeSessions()[r.uuid] : null;
    if (!r || !session || this.closingForm.invalid || this.saving()) { this.closingForm.markAllAsTouched(); return; }
    this.saving.set(true);
    const v = this.closingForm.getRawValue();
    const payload = {
      actualClosingBalance: v.useDenominations ? this.closingDenominationTotal() : Number(v.actualClosingBalance),
      useDenominations: Boolean(v.useDenominations),
      denomination500: Number(v.denomination500 || 0),
      denomination200: Number(v.denomination200 || 0),
      denomination100: Number(v.denomination100 || 0),
      denomination50: Number(v.denomination50 || 0),
      denomination20: Number(v.denomination20 || 0),
      denomination10: Number(v.denomination10 || 0),
      coinsAmount: Number(v.coinsAmount || 0),
      differenceReason: v.differenceReason?.trim() || undefined
    };
    this.http.post<Session>(`${this.base}/cash-registers/sessions/${session.uuid}/close`, payload)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: s => {
          const closedFund = (s.fundType ?? this.selectedClosingFund()) as FundType;
          this.registerFundSessions.update(curr => ({
            ...curr,
            [r.uuid]: { ...(curr[r.uuid] ?? { PETTY_CASH: null, ACCOUNT: null }), [closedFund]: s }
          }));
          this.activeSessions.update(curr => ({ ...curr, [r.uuid]: s }));
          this.showCloseSession.set(false);
          this.loadMyActiveCashSession();
          this.loadSessionHistory();
          this.toast.success(`${this.fundLabel(closedFund)} session closed for ${r.name}.`);
        },
        error: e => this.toast.error(e?.error?.message || 'Session could not be closed.')
      });
  }

  fundLabel(fundType: string | null | undefined): string {
    return formatFundLabel(fundType);
  }

  hasCashDifference(value: number | null | undefined): boolean {
    return hasCashDifference(value);
  }

  money(value: number | null | undefined): string {
    return formatInrMoney(value);
  }
}
