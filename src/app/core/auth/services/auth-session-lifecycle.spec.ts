import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';

import { AuthService } from './auth.service';
import { AuthStateService } from './auth-state.service';
import { PermissionService } from './permission.service';
import { authInterceptor } from '../../http/interceptors/auth.interceptor';
import { errorInterceptor } from '../../http/interceptors/error.interceptor';
import { authGuard } from '../guards/auth.guard';
import { guestGuard } from '../guards/guest.guard';
import { API_BASE_URL, AUTH_API } from '../../http/api/api-config';
import { ToastService } from '../../notifications/toast.service';

function makeJwt(roles: string[]): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({ sub: 'alice', roles }));
  return `${header}.${payload}.signature`;
}

describe('Auth Session Lifecycle, Refresh Rotation & Guards', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let authService: AuthService;
  let authState: AuthStateService;
  let permissionService: PermissionService;
  let router: Router;
  const mockToast = { error: vi.fn(), success: vi.fn(), warning: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastService, useValue: mockToast }
      ]
    });

    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    authService = TestBed.inject(AuthService);
    authState = TestBed.inject(AuthStateService);
    permissionService = TestBed.inject(PermissionService);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    try {
      httpMock.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('restores session via HttpOnly refresh cookie on startup reload and loads permissions', async () => {
    const initPromise = firstValueFrom(authService.initializeSession());

    const refreshReq = httpMock.expectOne(AUTH_API.refresh);
    expect(refreshReq.request.method).toBe('POST');
    expect(refreshReq.request.withCredentials).toBe(true);
    expect(refreshReq.request.body).toEqual({});
    refreshReq.flush({
      accessToken: makeJwt(['ROLE_ADMIN']),
      tokenType: 'Bearer',
      expiresInSeconds: 900,
      refreshExpiresInSeconds: 604800,
      username: 'alice'
    });
    await Promise.resolve();
    await Promise.resolve();

    const permReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    expect(permReq.request.headers.get('Authorization')).toContain('Bearer ');
    permReq.flush({ userUuid: 'u-1', username: 'alice', roles: ['ADMIN'], permissions: ['SALES.VIEW'] });

    await initPromise;
    expect(authState.authInitialized()).toBe(true);
    expect(authState.isAuthenticated()).toBe(true);
    expect(authState.hasPermission('SALES.VIEW')).toBe(true);
  });

  it('restores valid in-memory access token on startup without calling refresh', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_MANAGER']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const initPromise = firstValueFrom(authService.initializeSession());
    httpMock.expectNone(AUTH_API.refresh);

    const permReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    permReq.flush({ userUuid: 'u-1', username: 'alice', roles: ['MANAGER'], permissions: ['SALES.VIEW'] });

    await initPromise;
    expect(authState.isAuthenticated()).toBe(true);
    expect(authState.authInitialized()).toBe(true);
  });

  it('marks permission loading as error without clearing an authenticated session', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_MANAGER']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const initPromise = firstValueFrom(authService.initializeSession());
    const permReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    permReq.flush({ message: 'Temporary failure' }, { status: 503, statusText: 'Service Unavailable' });

    await initPromise;
    expect(authState.isAuthenticated()).toBe(true);
    expect(authState.permissionStatus()).toBe('error');
    expect(authState.permissionsLoaded()).toBe(false);
  });

  it('accepts a successful empty permissions response as loaded with no access', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_CASHIER']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const permissionsPromise = firstValueFrom(permissionService.loadCurrentPermissions(true));
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`).flush({
      userUuid: 'u-1',
      username: 'alice',
      roles: ['CASHIER'],
      permissions: []
    });

    expect(await permissionsPromise).toEqual([]);
    expect(authState.permissionStatus()).toBe('loaded');
    expect(authState.permissionsLoaded()).toBe(true);
    expect(authState.permissions()).toEqual([]);
  });

  it('rejects invalid permission response structures instead of treating them as empty', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const failedPromise = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`).flush({
      userUuid: 'u-1',
      username: 'alice',
      roles: ['ADMIN'],
      permissions: 'SALES.VIEW'
    });

    expect((await failedPromise).message).toBe('Invalid permissions API response');
    expect(authState.permissionStatus()).toBe('error');
    expect(authState.permissionsLoaded()).toBe(false);
  });

  it('deduplicates concurrent permission requests', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const first = firstValueFrom(permissionService.loadCurrentPermissions(true));
    const second = firstValueFrom(permissionService.loadCurrentPermissions(true));
    const request = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    request.flush({ userUuid: 'u-1', username: 'alice', roles: ['ADMIN'], permissions: ['SALES.VIEW'] });

    expect(await first).toEqual(['SALES.VIEW']);
    expect(await second).toEqual(['SALES.VIEW']);
  });

  it('marks network failures and backend 500 responses as permission errors', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const networkPromise = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .error(new ProgressEvent('error'));
    expect((await networkPromise).status).toBe(0);
    expect(authState.permissionStatus()).toBe('error');

    const serverPromise = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ message: 'Unexpected failure' }, { status: 500, statusText: 'Internal Server Error' });
    expect((await serverPromise).status).toBe(500);
    expect(authState.permissionStatus()).toBe('error');
  });

  it('preserves previously loaded permissions after a transient forced reload failure', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const initialPromise = firstValueFrom(permissionService.loadCurrentPermissions(true));
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ userUuid: 'u-1', username: 'alice', roles: ['ADMIN'], permissions: ['SALES.VIEW'] });
    await initialPromise;

    const reloadPromise = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ message: 'Temporary failure' }, { status: 503, statusText: 'Service Unavailable' });
    expect((await reloadPromise).status).toBe(503);

    expect(authState.permissionsLoaded()).toBe(true);
    expect(authState.permissions()).toEqual(['SALES.VIEW']);
    expect(authState.permissionStatus()).toBe('error');
  });

  it('forced retry restores permissions after a transient permission outage', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const failedPromise = firstValueFrom(
      permissionService.loadCurrentPermissions(true)
    ).catch(error => error);
    const failedReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    failedReq.flush({ message: 'Temporary failure' }, { status: 503, statusText: 'Service Unavailable' });
    await failedPromise;
    expect(authState.permissionStatus()).toBe('error');

    const retryPromise = firstValueFrom(
      permissionService.loadCurrentPermissions(true)
    );
    const retryReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    retryReq.flush({ userUuid: 'u-1', username: 'alice', roles: ['ADMIN'], permissions: ['SALES.VIEW'] });

    await retryPromise;
    expect(authState.permissionStatus()).toBe('loaded');
    expect(authState.hasPermission('SALES.VIEW')).toBe(true);
  });

  it('clears session on 401 refresh failure during startup without throwing', async () => {
    const initPromise = firstValueFrom(authService.initializeSession());
    const refreshReq = httpMock.expectOne(AUTH_API.refresh);
    refreshReq.flush({ message: 'Invalid refresh token' }, { status: 401, statusText: 'Unauthorized' });

    await initPromise;
    expect(authState.isAuthenticated()).toBe(false);
    expect(authState.authInitialized()).toBe(true);
  });

  it('deduplicates concurrent 401 responses into a single refresh request and retries both once', async () => {
    const oldToken = makeJwt(['ROLE_ADMIN']);
    const newToken = makeJwt(['ROLE_ADMIN']) + '2';
    authState.setSession({ accessToken: oldToken, username: 'alice', expiresInSeconds: 900 });

    const p1 = firstValueFrom(http.post<{ ok: boolean }>(`${API_BASE_URL}/api/v1/sales`, { note: 'a' }, { headers: { 'X-Custom': 'v1' } }));
    const p2 = firstValueFrom(http.get<{ ok: boolean }>(`${API_BASE_URL}/api/v1/products/paged`));

    const req1 = httpMock.expectOne(`${API_BASE_URL}/api/v1/sales`);
    const req2 = httpMock.expectOne(`${API_BASE_URL}/api/v1/products/paged`);
    req1.flush({}, { status: 401, statusText: 'Unauthorized' });
    req2.flush({}, { status: 401, statusText: 'Unauthorized' });

    // Only ONE refresh request should be sent for both simultaneous 401s
    const refreshReq = httpMock.expectOne(AUTH_API.refresh);
    expect(refreshReq.request.body).toEqual({});
    expect(refreshReq.request.withCredentials).toBe(true);
    refreshReq.flush({
      accessToken: newToken,
      tokenType: 'Bearer',
      expiresInSeconds: 900,
      refreshExpiresInSeconds: 604800,
      username: 'alice'
    });
    await Promise.resolve();
    await Promise.resolve();

    const retry1 = httpMock.expectOne(`${API_BASE_URL}/api/v1/sales`);
    expect(retry1.request.headers.get('Authorization')).toBe(`Bearer ${newToken}`);
    expect(retry1.request.headers.get('X-Custom')).toBe('v1');
    expect(retry1.request.body).toEqual({ note: 'a' });
    retry1.flush({ ok: true });

    const retry2 = httpMock.expectOne(`${API_BASE_URL}/api/v1/products/paged`);
    expect(retry2.request.headers.get('Authorization')).toBe(`Bearer ${newToken}`);
    retry2.flush({ ok: true });

    expect(await p1).toEqual({ ok: true });
    expect(await p2).toEqual({ ok: true });
  });

  it('does not refresh on 403 Forbidden', async () => {
    authState.setSession({ accessToken: makeJwt(['ROLE_CASHIER']), username: 'bob', expiresInSeconds: 900 });

    const reqPromise = firstValueFrom(http.get(`${API_BASE_URL}/api/v1/admin/users`)).catch(err => err);
    const req = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users`);
    req.flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });

    httpMock.expectNone(AUTH_API.refresh);
    const err = await reqPromise;
    expect(err.status).toBe(403);
    expect(authState.isAuthenticated()).toBe(true);
  });

  it('keeps auth and loaded permissions intact when the default GST API returns 400', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });
    authState.setPermissions(['TAX_RATES.VIEW', 'SALES.VIEW']);

    const requestPromise = firstValueFrom(
      http.get(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`)
    ).catch(error => error);
    const request = httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`);
    request.flush({ message: 'Invalid GST configuration' }, { status: 400, statusText: 'Bad Request' });

    expect((await requestPromise).status).toBe(400);
    httpMock.expectNone(AUTH_API.refresh);
    expect(authState.isAuthenticated()).toBe(true);
    expect(authState.permissionsLoaded()).toBe(true);
    expect(authState.permissionStatus()).toBe('loaded');
    expect(authState.permissions()).toEqual(['TAX_RATES.VIEW', 'SALES.VIEW']);
  });

  it('keeps a genuine permissions 403 as an error instead of empty permissions or logout', async () => {
    authState.setSession({
      accessToken: makeJwt(['ROLE_CASHIER']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const requestPromise = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });

    expect((await requestPromise).status).toBe(403);
    httpMock.expectNone(AUTH_API.refresh);
    expect(authState.isAuthenticated()).toBe(true);
    expect(authState.permissionsLoaded()).toBe(false);
    expect(authState.permissionStatus()).toBe('error');
  });

  it('clears the session when a genuine 401 cannot be refreshed', async () => {
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    authState.setSession({
      accessToken: makeJwt(['ROLE_ADMIN']),
      username: 'alice',
      expiresInSeconds: 900
    });

    const requestPromise = firstValueFrom(http.get(`${API_BASE_URL}/api/v1/products/paged`)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/products/paged`)
      .flush({ message: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    httpMock.expectOne(AUTH_API.refresh)
      .flush({ message: 'Invalid refresh token' }, { status: 401, statusText: 'Unauthorized' });

    expect((await requestPromise).status).toBe(401);
    expect(authState.isAuthenticated()).toBe(false);
  });

  it('authGuard preserves deep-link returnUrl and guestGuard restores it', () => {
    const navigateSpy = vi.spyOn(router, 'createUrlTree');
    const state = { url: '/operations/sales/billing?edit=inv-125' } as RouterStateSnapshot;
    const guardResult = TestBed.runInInjectionContext(() => authGuard({} as ActivatedRouteSnapshot, state));

    expect(guardResult instanceof UrlTree).toBe(true);
    expect(navigateSpy).toHaveBeenCalledWith(['/auth/login'], {
      queryParams: { returnUrl: '/operations/sales/billing?edit=inv-125' }
    });

    authState.setSession({ accessToken: makeJwt(['ROLE_ADMIN']), username: 'alice', expiresInSeconds: 900 });
    const guestRoute = { queryParamMap: { get: (k: string) => (k === 'returnUrl' ? '/operations/sales/billing?edit=inv-125' : null) } } as unknown as ActivatedRouteSnapshot;
    const guestResult = TestBed.runInInjectionContext(() => guestGuard(guestRoute, {} as RouterStateSnapshot)) as UrlTree;
    expect(router.serializeUrl(guestResult)).toBe('/operations/sales/billing?edit=inv-125');
  });

  it('logout revokes server session with credentials and clears local state', async () => {
    authState.setSession({ accessToken: makeJwt(['ROLE_ADMIN']), username: 'alice', expiresInSeconds: 900 });
    const logoutPromise = firstValueFrom(authService.logout());

    const req = httpMock.expectOne(AUTH_API.logout);
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.body).toEqual({});
    req.flush(null, { status: 204, statusText: 'No Content' });

    await logoutPromise;
    expect(authState.isAuthenticated()).toBe(false);
  });

  it('proactively refreshes expiring access token before sending API requests', async () => {
    const expiredToken = makeJwt(['ROLE_ADMIN']);
    const freshToken = makeJwt(['ROLE_ADMIN']) + '-fresh';
    authState.setSession({ accessToken: expiredToken, username: 'alice', expiresInSeconds: 0 });

    const refundPromise = firstValueFrom(
      http.post<{ ok: boolean }>(`${API_BASE_URL}/api/v1/sales/returns/ret-1/refund`, { amount: 100 })
    );

    const refreshReq = httpMock.expectOne(AUTH_API.refresh);
    refreshReq.flush({
      accessToken: freshToken,
      tokenType: 'Bearer',
      expiresInSeconds: 900,
      refreshExpiresInSeconds: 604800,
      username: 'alice'
    });
    await Promise.resolve();
    await Promise.resolve();

    const refundReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/sales/returns/ret-1/refund`);
    expect(refundReq.request.headers.get('Authorization')).toBe(`Bearer ${freshToken}`);
    refundReq.flush({ ok: true });

    expect(await refundPromise).toEqual({ ok: true });
  });

  it('proactively refreshes an idle session before the access token expires', async () => {
    vi.useFakeTimers();
    try {
      authState.setSession({
        accessToken: makeJwt(['ROLE_ADMIN']),
        username: 'alice',
        expiresInSeconds: 31
      });

      const initPromise = firstValueFrom(authService.initializeSession());
      httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`).flush({
        userUuid: 'u-1',
        username: 'alice',
        roles: ['ADMIN'],
        permissions: ['SALES.VIEW']
      });
      await initPromise;

      // The refresh is scheduled 30 seconds before the 31-second access-token expiry.
      await vi.advanceTimersByTimeAsync(1_000);
      const refreshReq = httpMock.expectOne(AUTH_API.refresh);
      expect(refreshReq.request.withCredentials).toBe(true);
      refreshReq.flush({
        accessToken: makeJwt(['ROLE_ADMIN']) + '-rotated',
        tokenType: 'Bearer',
        expiresInSeconds: 900,
        refreshExpiresInSeconds: 604800,
        username: 'alice'
      });

      expect(authState.isAuthenticated()).toBe(true);
      expect(authState.isAccessTokenExpiringSoon()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

});
