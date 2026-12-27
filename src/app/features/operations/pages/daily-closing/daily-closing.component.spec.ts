import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { DailyClosingComponent } from './daily-closing.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('DailyClosingComponent', () => {
  let fixture: ComponentFixture<DailyClosingComponent>;
  let component: DailyClosingComponent;
  let httpMock: HttpTestingController;

  const mockAuth = {
    hasPermission: vi.fn(() => true)
  };
  const mockToast = {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [DailyClosingComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(DailyClosingComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    // Flush initial ngOnInit requests
    httpMock.match(r => r.url.includes('/api/v1/daily-closings/paged')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/cash-registers/sessions/paged')).forEach(r => r.flush({ content: [], page: 0, size: 100, totalElements: 0, totalPages: 0 }));
    httpMock.match(r => r.url.includes('/api/v1/daily-closings/preview')).forEach(r => r.flush({
      businessDate: component.today,
      alreadyClosed: false,
      canClose: true,
      hasOpenSessions: false,
      openSessionCount: 0,
      summary: {
        salesCount: 3, salesTotal: 5000, salesPaidTotal: 4000, salesBalanceTotal: 1000,
        salesCashTotal: 2000, salesUpiTotal: 2000, salesCardTotal: 0, salesBankTotal: 0, salesCreditTotal: 1000,
        salesReturnCount: 0, salesReturnTotal: 0, salesRefundTotal: 0,
        purchaseCount: 1, purchaseTotal: 1500, expenseCount: 1, expenseTotal: 200,
        registerCount: 1, cashExpectedTotal: 3000, cashActualTotal: 3000, cashDifferenceTotal: 0
      },
      cashRegisters: [],
      validationErrors: []
    }));
    fixture.detectChanges();
  });

  it('loads the closing preview automatically without a manual refresh button', () => {
    const refreshButton = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: any) => button.textContent?.trim() === 'Refresh Preview');
    expect(refreshButton).toBeUndefined();

    const previewCard = fixture.nativeElement.querySelector('.preview-card');
    expect(previewCard).toBeTruthy();
    expect(previewCard.textContent).toContain('3 invoices');
    expect(component.previewUpdatedAt()).toBeInstanceOf(Date);
  });

  it('displays clear Step 1 open-session warning and Go to Cash Register action on Daily Closing', () => {
    component.openDailySessions.set([
      {
        uuid: 'sess-1',
        registerUuid: 'reg-1',
        registerName: 'Main Billing Counter',
        fundType: 'PETTY_CASH',
        openingBalance: 3000,
        expectedClosingBalance: 4200,
        status: 'OPEN',
        openedAt: `${component.dailyForm.controls.businessDate.value}T09:00:00Z`
      }
    ]);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Step 1 · Reconcile and close cash sessions');
    expect(text).toContain('Go to Cash Register');
    expect(text).toContain('Close in Cash Register');
    expect(text).not.toContain('Open / Close from Cash Register');
  });
});
