import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { SKIP_GLOBAL_SUCCESS_TOAST, successInterceptor } from './success.interceptor';
import { ToastService } from '../../notifications/toast.service';

describe('successInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let toastMock: { success: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    toastMock = { success: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([successInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastService, useValue: toastMock }
      ]
    });

    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('displays backend X-Success-Message and X-Success-Title headers for mutating requests', () => {
    http.post('/api/v1/products', { name: 'Brake Pad' }).subscribe();
    const req = httpMock.expectOne('/api/v1/products');
    req.flush({ uuid: 'p-1' }, {
      status: 201,
      statusText: 'Created',
      headers: {
        'X-Success-Code': 'PRODUCT_CREATED',
        'X-Success-Message': 'Product created successfully.',
        'X-Success-Title': 'Product Created'
      }
    });

    expect(toastMock.success).toHaveBeenCalledWith('Product created successfully.', 'Product Created');
  });

  it('displays ApiResponse.message for mutating requests and ignores GET requests', () => {
    http.get('/api/v1/cash-registers/movement-categories').subscribe();
    const getReq = httpMock.expectOne('/api/v1/cash-registers/movement-categories');
    getReq.flush({ success: true, code: 'CASH_MOVEMENT_CATEGORIES_FETCHED', message: 'Fetched.', data: [] });
    expect(toastMock.success).not.toHaveBeenCalled();

    http.post('/api/v1/cash-registers/denominations', { value: 500 }).subscribe();
    const postReq = httpMock.expectOne('/api/v1/cash-registers/denominations');
    postReq.flush({ success: true, code: 'DENOMINATION_ADDED', message: 'Denomination added.', data: {} });
    expect(toastMock.success).toHaveBeenCalledWith('Denomination added.', '');
  });

  it('skips toast when SKIP_GLOBAL_SUCCESS_TOAST is set', () => {
    http.post('/api/v1/products', {}, {
      context: new HttpContext().set(SKIP_GLOBAL_SUCCESS_TOAST, true)
    }).subscribe();
    const req = httpMock.expectOne('/api/v1/products');
    req.flush({}, { headers: { 'X-Success-Message': 'Product created successfully.' } });
    expect(toastMock.success).not.toHaveBeenCalled();
  });
});
