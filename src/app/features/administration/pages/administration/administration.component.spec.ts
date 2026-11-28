import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { vi } from 'vitest';
import { AdministrationComponent } from './administration.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('AdministrationComponent', () => {
  let httpMock: HttpTestingController;

  const setup = (adminTab: 'users' | 'roles' | 'audit' | 'settings' = 'users') => {
    TestBed.configureTestingModule({
      imports: [AdministrationComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { adminTab } } } },
        {
          provide: AuthStateService,
          useValue: {
            hasRole: (role: string) => role === 'ADMIN',
            hasPermission: () => true,
            currentUser: () => ({ username: 'root-admin' })
          }
        },
        {
          provide: ToastService,
          useValue: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
        }
      ]
    });
    httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AdministrationComponent);
    fixture.detectChanges();
    return fixture;
  };

  afterEach(() => {
    httpMock.verify();
    TestBed.resetTestingModule();
  });

  it('loads dynamic roles from API, supports user status filters, and sends clearEmail on update', () => {
    const fixture = setup('users');
    const component = fixture.componentInstance;

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/admin/users/paged`).flush({
      content: [{ uuid: 'u-1', username: 'cashier1', email: 'c1@test.com', enabled: true, roles: ['CASHIER'] }],
      totalPages: 1,
      totalElements: 1
    });
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/roles`).flush([
      { uuid: 'r-1', name: 'ADMIN', systemRole: true },
      { uuid: 'r-2', name: 'SUPERVISOR', systemRole: false }
    ]);

    expect(component.roleOptions()).toEqual(['ADMIN', 'SUPERVISOR']);

    component.editUser({ uuid: 'u-1', username: 'cashier1', email: 'c1@test.com', emailVerified: true });
    component.editForm.update(f => ({ ...f, clearEmail: true }));
    component.saveUser();

    const updateReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/users/u-1`);
    expect(updateReq.request.method).toBe('PUT');
    expect(updateReq.request.body).toEqual({ username: 'cashier1', email: '', clearEmail: true });
    updateReq.flush({ uuid: 'u-1', username: 'cashier1', email: null, emailVerified: false, enabled: true, roles: ['CASHIER'] });

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/admin/users/paged`).flush({
      content: [], totalPages: 0, totalElements: 0
    });
  });

  it('auto-selects first role in Roles tab and allows saving empty permissions for non-ADMIN role via confirmation modal', () => {
    const fixture = setup('roles');
    const component = fixture.componentInstance;

    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/roles`).flush([
      { uuid: 'r-cashier', name: 'CASHIER', description: 'Cashier', userCount: 2, permissionCount: 1, systemRole: true }
    ]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/permissions`).flush([
      { code: 'SALES.VIEW', name: 'View Sales', module: 'SALES', action: 'VIEW' }
    ]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/roles/r-cashier/permissions`).flush({
      roleUuid: 'r-cashier',
      roleName: 'CASHIER',
      permissions: [{ code: 'SALES.VIEW', name: 'View Sales', module: 'SALES', action: 'VIEW' }]
    });

    expect(component.selectedRole()?.name).toBe('CASHIER');
    expect(component.hasUnsavedRoleChanges()).toBe(false);

    component.clearModulePermissions('SALES');
    expect(component.hasUnsavedRoleChanges()).toBe(true);

    component.saveRolePermissions();
    expect(component.confirmModal()?.kind).toBe('save-role-permissions');

    component.executeConfirmModal();
    const putReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/roles/r-cashier/permissions`);
    expect(putReq.request.method).toBe('PUT');
    expect(putReq.request.body).toEqual({ permissionCodes: [] });
    putReq.flush({ roleUuid: 'r-cashier', roleName: 'CASHIER', permissions: [] });

    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/roles`).flush([]);
  });

  it('loads audit metadata, computes field-level diff, and handles null/malformed JSON snapshots safely', () => {
    const fixture = setup('audit');
    const component = fixture.componentInstance;

    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/audit-logs/metadata`).flush({
      actions: ['CREATE', 'UPDATE'],
      entityTypes: ['BUSINESS_PROFILE_SETTINGS', 'USER']
    });
    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/admin/audit-logs/paged`).flush({
      content: [
        {
          uuid: 'aud-1',
          userId: 1,
          username: 'admin',
          action: 'UPDATE',
          entityType: 'USER',
          entityId: 'u-1',
          description: 'Updated user',
          oldValues: '{"email":"old@test.com","legacy":"x","keep":"same"}',
          newValues: '{"email":"new@test.com","keep":"same","extra":true}',
          createdAt: '2026-11-28T10:00:00Z'
        }
      ],
      totalPages: 1,
      totalElements: 1
    });

    expect(component.auditMetadata().actions).toEqual(['CREATE', 'UPDATE']);
    const log = component.auditLogs()[0];
    expect(component.summarizeAuditChanges(log)).toBe('1 changed, 1 added, 1 removed');

    component.openAuditViewer(log);
    const diff = component.selectedAuditDiffRows();
    expect(diff.find(d => d.field === 'email')?.status).toBe('CHANGED');
    expect(diff.find(d => d.field === 'extra')?.status).toBe('ADDED');
    expect(diff.find(d => d.field === 'legacy')?.status).toBe('REMOVED');
    expect(diff.find(d => d.field === 'keep')?.status).toBe('UNCHANGED');

    // Null & malformed snapshot handling
    expect(component.parseAuditSnapshot(null).empty).toBe(true);
    expect(component.parseAuditSnapshot('{bad-json').valid).toBe(false);

    // Date range validation blocks request
    component.auditFromDate.set('2026-12-10');
    component.auditToDate.set('2026-12-01');
    expect(component.auditDateError()).toBe(true);
    component.loadAudit();
    httpMock.expectNone(req => req.url === `${API_BASE_URL}/api/v1/admin/audit-logs/paged`);
  });

  it('loads and saves domain settings and enforces reopen reason on Financial Year lock rollback', () => {
    const fixture = setup('settings');
    const component = fixture.componentInstance;

    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/settings/business-profile`).flush({
      uuid: 'bp-1',
      businessName: 'AutoParts ERP',
      gstin: '',
      currency: 'INR',
      timeZone: 'Asia/Kolkata'
    });

    component.startSettingsEdit();
    component.businessProfileForm.update(f => ({ ...f, businessName: 'AutoParts Pro' }));
    expect(component.hasUnsavedSettingsChanges()).toBe(true);

    component.saveCurrentSettings();
    const bpPut = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/settings/business-profile`);
    expect(bpPut.request.method).toBe('PUT');
    bpPut.flush({ uuid: 'bp-1', businessName: 'AutoParts Pro', currency: 'INR', timeZone: 'Asia/Kolkata' });
    expect(component.settingsEditMode()).toBe(false);

    // Switch to Financial Year and test reopen reason requirement
    component.selectSettingsSection('financial-year');
    httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/settings/financial-year`).flush({
      uuid: 'fy-1',
      fyLabel: 'FY 2026-27',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      periodLockDate: '2026-10-31',
      preventLockedPeriodEdits: true,
      current: true
    });

    component.startSettingsEdit();
    component.financialYearForm.update(f => ({ ...f, periodLockDate: '2026-09-30', reopenReason: '' }));
    expect(component.isPeriodLockReopen()).toBe(true);
    component.saveCurrentSettings();
    httpMock.expectNone(`${API_BASE_URL}/api/v1/admin/settings/financial-year`);

    component.financialYearForm.update(f => ({ ...f, reopenReason: 'Tax correction' }));
    component.saveCurrentSettings();
    const fyPut = httpMock.expectOne(`${API_BASE_URL}/api/v1/admin/settings/financial-year`);
    expect(fyPut.request.method).toBe('PUT');
    fyPut.flush({
      uuid: 'fy-1',
      fyLabel: 'FY 2026-27',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      periodLockDate: '2026-09-30',
      preventLockedPeriodEdits: true,
      lastReopenReason: 'Tax correction',
      current: true
    });
  });
});
