import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { AuthStateService } from '../../core/auth/services/auth-state.service';
import { PermissionService } from '../../core/auth/services/permission.service';
import { API_BASE_URL } from '../../core/http/api/api-config';
import { MainLayoutComponent } from './main-layout.component';

describe('MainLayoutComponent permission navigation', () => {
  let fixture: ComponentFixture<MainLayoutComponent>;
  let httpMock: HttpTestingController;
  let authState: AuthStateService;
  let permissionService: PermissionService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [MainLayoutComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting()
      ]
    });

    httpMock = TestBed.inject(HttpTestingController);
    authState = TestBed.inject(AuthStateService);
    permissionService = TestBed.inject(PermissionService);
    authState.setSession({
      accessToken: 'header.eyJyb2xlcyI6WyJST0xFX0FETUlOIl19.signature',
      username: 'alice',
      expiresInSeconds: 900
    });
    fixture = TestBed.createComponent(MainLayoutComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('shows loading, retry after failure, and authorized navigation after retry succeeds', async () => {
    expect(fixture.nativeElement.querySelector('.nav-loading')).not.toBeNull();

    const failedLoad = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ message: 'Temporary failure' }, { status: 500, statusText: 'Internal Server Error' });
    await failedLoad;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.nav-error')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('a.nav-item')).toBeNull();

    const retryButton = fixture.nativeElement.querySelector('.nav-error button') as HTMLButtonElement;
    retryButton.click();
    fixture.detectChanges();
    const retryRequest = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    retryRequest.flush({
      userUuid: 'u-1',
      username: 'alice',
      roles: ['ADMIN'],
      permissions: ['DASHBOARD.VIEW']
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.nav-error')).toBeNull();
    expect(fixture.nativeElement.querySelector('a.nav-item')?.textContent).toContain('Dashboard');
  });

  it('shows no-access only for a successfully loaded empty permission response', async () => {
    const permissionsLoad = firstValueFrom(permissionService.loadCurrentPermissions(true));
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ userUuid: 'u-1', username: 'alice', roles: ['CASHIER'], permissions: [] });
    await permissionsLoad;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.nav-empty')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.nav-error')).toBeNull();
  });

  it('keeps the previous authorized navigation visible if a forced refresh fails', async () => {
    const initialLoad = firstValueFrom(permissionService.loadCurrentPermissions(true));
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({
        userUuid: 'u-1',
        username: 'alice',
        roles: ['ADMIN'],
        permissions: ['DASHBOARD.VIEW']
      });
    await initialLoad;
    fixture.detectChanges();

    const failedRefresh = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a.nav-item')?.textContent).toContain('Dashboard');

    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ message: 'Temporary outage' }, { status: 503, statusText: 'Service Unavailable' });
    await failedRefresh;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.nav-error')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('a.nav-item')?.textContent).toContain('Dashboard');
  });

  it('retries menu permissions when the tab regains focus after a transient failure', async () => {
    const failedLoad = firstValueFrom(permissionService.loadCurrentPermissions(true)).catch(error => error);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .flush({ message: 'Temporary outage' }, { status: 503, statusText: 'Service Unavailable' });
    await failedLoad;

    window.dispatchEvent(new Event('focus'));

    const retryRequest = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/me/permissions`);
    retryRequest.flush({
      userUuid: 'u-1',
      username: 'alice',
      roles: ['ADMIN'],
      permissions: ['DASHBOARD.VIEW']
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.nav-error')).toBeNull();
    expect(fixture.nativeElement.querySelector('a.nav-item')?.textContent).toContain('Dashboard');
  });
});
