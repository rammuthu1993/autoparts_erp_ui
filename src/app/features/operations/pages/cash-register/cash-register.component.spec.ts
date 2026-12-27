import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { CashRegisterComponent } from './cash-register.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('CashRegisterComponent', () => {
  let fixture: ComponentFixture<CashRegisterComponent>;
  let component: CashRegisterComponent;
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
      imports: [CashRegisterComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(CashRegisterComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    // Flush initial ngOnInit requests
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers/sessions/active`).forEach(r => r.flush([]));
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/cash-registers/sessions/paged')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers/movement-categories`).forEach(r => r.flush({ data: [] }));
    httpMock.match(r => r.url.includes('/api/v1/cash-registers/opening-reconciliations')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));
    fixture.detectChanges();
  });

  it('submits dual-fund transfer between ACCOUNT and PETTY_CASH', () => {
    component.transferForm.setValue({
      fromFund: 'ACCOUNT',
      toFund: 'PETTY_CASH',
      amount: 2500,
      referenceNumber: 'ATM-101',
      description: 'Cash withdrawal for counter'
    });
    component.confirmTransfer();

    const transferReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/cash-registers/transfers`);
    expect(transferReq.request.method).toBe('POST');
    expect(transferReq.request.body).toEqual({
      fromFund: 'ACCOUNT',
      toFund: 'PETTY_CASH',
      amount: 2500,
      referenceNumber: 'ATM-101',
      description: 'Cash withdrawal for counter'
    });
    transferReq.flush({ transferReference: 'TRF-1' });

    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers`).forEach(r => r.flush([]));
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers/sessions/active`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/cash-registers/sessions/paged')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));

    expect(mockToast.success).toHaveBeenCalled();
  });
});
