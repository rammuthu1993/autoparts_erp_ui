import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, HttpErrorResponse, HttpHeaders, HttpResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { errorInterceptor, SKIP_GLOBAL_ERROR_TOAST } from './error.interceptor';
import { AuthService } from '../../auth/services/auth.service';
import { ToastService } from '../../notifications/toast.service';
import {
  extractApiError,
  extractSuccessMessage,
  mapFieldErrorsToRecord,
  parseSseErrorEvent,
  resolveUserErrorMessage
} from '../utils/api-error.util';

describe('errorInterceptor and api-error.util', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let authServiceMock: {
    refresh: ReturnType<typeof vi.fn>;
    clearLocalSession: ReturnType<typeof vi.fn>;
    showSessionExpired: ReturnType<typeof vi.fn>;
  };
  let toastMock: { error: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    authServiceMock = {
      refresh: vi.fn(),
      clearLocalSession: vi.fn(),
      showSessionExpired: vi.fn()
    };
    toastMock = { error: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: authServiceMock },
        { provide: ToastService, useValue: toastMock }
      ]
    });

    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('shows safe global toast for 500 errors and suppresses toast when SKIP_GLOBAL_ERROR_TOAST is set', () => {
    http.get('/api/v1/products').subscribe({ error: () => {} });
    const req1 = httpMock.expectOne('/api/v1/products');
    req1.flush({
      status: 500,
      code: 'INTERNAL_SERVER_ERROR',
      error: 'Internal Server Error',
      message: 'PSQLException: SELECT * FROM x'
    }, {
      status: 500,
      statusText: 'Server Error'
    });

    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(toastMock.error.mock.calls[0][0]).not.toContain('PSQLException');
    expect(toastMock.error.mock.calls[0][1]).toBe('Internal Server Error');

    http.post('/api/v1/ai/chat', {}, {
      context: new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true)
    }).subscribe({ error: () => {} });
    const req2 = httpMock.expectOne('/api/v1/ai/chat');
    req2.flush({ status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Unavailable' }, {
      status: 503,
      statusText: 'Service Unavailable'
    });

    // No duplicate global toast when feature component handles the error
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });

  it('refreshes token on 401 and retries request once, or clears session when refresh fails with 401', () => {
    authServiceMock.refresh.mockReturnValueOnce(of({ accessToken: 'new-token' }));

    let responseData: unknown;
    http.get('/api/v1/sales').subscribe(res => (responseData = res));

    const first = httpMock.expectOne('/api/v1/sales');
    first.flush({}, { status: 401, statusText: 'Unauthorized' });

    const retried = httpMock.expectOne('/api/v1/sales');
    expect(retried.request.headers.get('Authorization')).toBe('Bearer new-token');
    retried.flush({ ok: true });
    expect(responseData).toEqual({ ok: true });

    authServiceMock.refresh.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    http.get('/api/v1/sales').subscribe({ error: () => {} });
    const failing = httpMock.expectOne('/api/v1/sales');
    failing.flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(authServiceMock.clearLocalSession).toHaveBeenCalledTimes(1);
    expect(authServiceMock.showSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('does not show global toast for 403 Forbidden', () => {
    http.get('/api/v1/admin/settings').subscribe({ error: () => {} });
    const req = httpMock.expectOne('/api/v1/admin/settings');
    req.flush({}, { status: 403, statusText: 'Forbidden' });
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it('parses structured SSE error events, backend ApiError messages, fieldErrors, and success responses', () => {
    const parsed = parseSseErrorEvent(JSON.stringify({
      code: 'AI_PROVIDER_TIMEOUT',
      message: 'The AI provider did not respond within the allowed time.',
      correlationId: 'corr-sse-1'
    }));
    expect(parsed.code).toBe('AI_PROVIDER_TIMEOUT');
    expect(parsed.correlationId).toBe('corr-sse-1');

    const unsafeSse = parseSseErrorEvent(JSON.stringify({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'NullPointerException at com.autoparts.erp.ai.ChatService.java:88'
    }));
    expect(unsafeSse.message).toBe('');

    const apiErr = extractApiError({
      status: 400,
      code: 'VALIDATION_FAILED',
      error: 'Bad Request',
      message: 'Please correct the submitted information.',
      fieldErrors: [{ field: 'productName', message: 'Product name is required.' }]
    });
    expect(mapFieldErrorsToRecord(apiErr)).toEqual({ productName: 'Product name is required.' });

    expect(resolveUserErrorMessage(new HttpErrorResponse({
      status: 413,
      error: { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'File exceeds 10 MB limit.' }
    }))).toBe('File exceeds 10 MB limit.');

    expect(resolveUserErrorMessage(new HttpErrorResponse({ status: 0 }))).toContain('Network connection error');

    expect(extractSuccessMessage({ success: true, code: 'PRODUCT_CREATED', message: 'Product created successfully.', data: {} }))
      .toBe('Product created successfully.');

    const httpResp = new HttpResponse({
      body: {},
      headers: new HttpHeaders({ 'X-Success-Message': 'Conversation renamed successfully.' })
    });
    expect(extractSuccessMessage(httpResp)).toBe('Conversation renamed successfully.');
  });
});
