import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { PurchasesComponent } from './purchases.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { successInterceptor } from '../../../../core/http/interceptors/success.interceptor';

describe('PurchasesComponent', () => {
  let fixture: ComponentFixture<PurchasesComponent>;
  let component: PurchasesComponent;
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
      imports: [PurchasesComponent],
      providers: [
        provideHttpClient(withInterceptors([successInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(PurchasesComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers/sessions/active`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/products/paged')).forEach(r => r.flush({ content: [], page: 0, size: 500, totalElements: 0, totalPages: 0 }));
    httpMock.match(r => r.url.includes('/api/v1/purchases/paged')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));
    fixture.detectChanges();
  });

  it('receives an existing draft purchase directly without confirm dialog', () => {
    const draftPurchase = {
      id: 1,
      uuid: 'pur-1',
      purchaseNumber: 'PO-001',
      supplierId: 1,
      supplierName: 'Bosch India',
      supplierInvoiceNo: 'SUP-INV-99',
      purchaseDate: '2026-12-07',
      status: 'DRAFT',
      grandTotal: 590,
      products: [{ quantity: 2 }]
    };

    component.receivePurchase(draftPurchase);
    const receiveReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/purchases/pur-1/receive') && r.method === 'POST');
    receiveReq.flush({ ...draftPurchase, status: 'RECEIVED' }, {
      headers: {
        'X-Success-Code': 'PURCHASE_RECEIVED',
        'X-Success-Message': 'Purchase received and stock updated.'
      }
    });
    httpMock.match(r => r.url.includes('/api/v1/purchases')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));

    expect(mockToast.success).toHaveBeenCalledWith('Purchase received and stock updated.', '');
  });
});
