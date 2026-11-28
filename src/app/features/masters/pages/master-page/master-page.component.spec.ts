import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { MasterPageComponent } from './master-page.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('MasterPageComponent (Categories, Brands, and Product Lookups)', () => {
  let httpMock: HttpTestingController;

  const createAuthMock = (permissions: string[]) => ({
    hasPermission: (perm: string) => permissions.includes(perm),
    hasRole: (role: string) => role === 'MANAGER'
  });

  const setupComponent = (masterType: 'categories' | 'brands' | 'products' | 'customers' | 'suppliers', permissions: string[]) => {
    TestBed.configureTestingModule({
      imports: [MasterPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { masterType } } }
        },
        {
          provide: AuthStateService,
          useValue: createAuthMock(permissions)
        },
        {
          provide: ToastService,
          useValue: {
            success: vi.fn(),
            error: vi.fn(),
            warning: vi.fn(),
            info: vi.fn()
          }
        }
      ]
    });

    httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(MasterPageComponent);
    fixture.detectChanges();
    return fixture;
  };

  afterEach(() => {
    httpMock.verify();
    TestBed.resetTestingModule();
  });

  it('loads categories with status filter and allows manager deactivate/reactivate via confirmation modal', () => {
    const fixture = setupComponent('categories', [
      'CATEGORIES.VIEW', 'CATEGORIES.CREATE', 'CATEGORIES.UPDATE', 'CATEGORIES.DEACTIVATE'
    ]);
    const component = fixture.componentInstance;

    const parentReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/product-categories/active`);
    parentReq.flush([{ uuid: 'cat-1', name: 'Brakes', active: true }]);

    const listReq = httpMock.expectOne(req =>
      req.url === `${API_BASE_URL}/api/v1/product-categories/paged` &&
      req.params.get('status') === 'ALL'
    );
    listReq.flush({
      content: [{ uuid: 'cat-1', code: 'BRK', name: 'Brakes', productCount: 3, activeProductCount: 2, active: true }],
      page: 0, size: 10, totalElements: 1, totalPages: 1, first: true, last: true
    });

    expect(component.canDeactivate()).toBe(true);
    expect(component.rows().length).toBe(1);

    component.onStatusFilterChange('INACTIVE');
    const filteredReq = httpMock.expectOne(req =>
      req.url === `${API_BASE_URL}/api/v1/product-categories/paged` &&
      req.params.get('status') === 'INACTIVE'
    );
    filteredReq.flush({ content: [], page: 0, size: 10, totalElements: 0, totalPages: 0, first: true, last: true });

    component.deactivate({ uuid: 'cat-1', name: 'Brakes', active: true });
    const usageReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/product-categories/cat-1/usage`);
    usageReq.flush({ uuid: 'cat-1', name: 'Brakes', active: true, totalProducts: 3, activeProducts: 2, inactiveProducts: 1 });

    expect(component.confirmDialog()?.usage?.totalProducts).toBe(3);

    component.executeConfirmAction();
    const deactReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/product-categories/cat-1/deactivate`);
    expect(deactReq.request.method).toBe('PATCH');
    deactReq.flush(null);

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/product-categories/paged`).flush({
      content: [], page: 0, size: 10, totalElements: 0, totalPages: 0, first: true, last: true
    });
    httpMock.expectOne(`${API_BASE_URL}/api/v1/product-categories/active`).flush([]);
  });

  it('loads active-only category and brand dropdowns for products and preserves inactive historical values on edit', () => {
    const fixture = setupComponent('products', ['PRODUCTS.VIEW', 'PRODUCTS.CREATE', 'PRODUCTS.UPDATE']);
    const component = fixture.componentInstance;

    httpMock.expectOne(`${API_BASE_URL}/api/v1/units/active`).flush([{ code: 'PCS', name: 'Pieces', symbol: 'pcs' }]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/product-categories/active`).flush([{ id: 1, name: 'Active Cat' }]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/current`).flush([]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/product-brands/active`).flush([{ id: 10, name: 'Active Brand' }]);
    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/products/paged`).flush({
      content: [], page: 0, size: 10, totalElements: 0, totalPages: 0, first: true, last: true
    });

    expect(component.categoryOptions()).toEqual([{ id: 1, name: 'Active Cat' }]);
    expect(component.brandOptions()).toEqual([{ id: 10, name: 'Active Brand' }]);

    component.openEdit({
      uuid: 'prod-1',
      partNo: 'P-100',
      name: 'Legacy Brake Pad',
      categoryId: 99,
      categoryName: 'Legacy Cat',
      brandId: 88,
      brandName: 'Legacy Brand',
      purchasePrice: 100,
      sellingPrice: 150,
      minimumStock: 2,
      unit: 'PCS',
      active: true
    });

    const categoryField = component.fields().find(f => f.key === 'categoryId');
    const brandField = component.fields().find(f => f.key === 'brandId');
    expect(categoryField?.options?.some(o => o.id === 99 && o.name.includes('Inactive'))).toBe(true);
    expect(brandField?.options?.some(o => o.id === 88 && o.name.includes('Inactive'))).toBe(true);
  });

  it('supports customer duplicate warning, details summary, and ledger tab', () => {
    const fixture = setupComponent('customers', [
      'CUSTOMERS.VIEW', 'CUSTOMERS.CREATE', 'CUSTOMERS.UPDATE', 'CUSTOMERS.DEACTIVATE', 'CUSTOMERS.LEDGER_VIEW'
    ]);
    const component = fixture.componentInstance;

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/customers/paged`).flush({
      content: [{
        uuid: 'cust-1', customerCode: 'CUS000001', customerName: 'Guhan Auto',
        phone: '9876543210', email: 'guhan@test.com', city: 'Chennai',
        outstandingBalance: 1500, active: true
      }],
      page: 0, size: 10, totalElements: 1, totalPages: 1, first: true, last: true
    });

    component.openCreate();
    component.form.patchValue({ customerName: 'Guhan Branch', phone: '9876543210' });
    component.save();

    const dupReq = httpMock.expectOne(req =>
      req.url === `${API_BASE_URL}/api/v1/customers/check-duplicates` &&
      req.params.get('phone') === '9876543210'
    );
    dupReq.flush([{
      uuid: 'cust-1', customerCode: 'CUS000001', customerName: 'Guhan Auto',
      phone: '9876543210', active: true, matchedFields: ['phone']
    }]);
    expect(component.customerDuplicates().length).toBe(1);

    component.confirmDuplicateSave();
    const createReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/customers`);
    expect(createReq.request.method).toBe('POST');
    createReq.flush({ uuid: 'cust-2', customerCode: 'CUS000002', customerName: 'Guhan Branch', active: true });

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/customers/paged`).flush({
      content: [], page: 0, size: 10, totalElements: 0, totalPages: 0, first: true, last: true
    });

    component.openPartyDetails({ uuid: 'cust-1', customerCode: 'CUS000001', customerName: 'Guhan Auto', active: true }, 'ledger');
    const ledgerReq = httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/customers/cust-1/ledger`);
    ledgerReq.flush({
      summary: { openingBalance: 0, totalSales: 1500, totalPayments: 0, totalSalesReturns: 0, closingBalance: 1500 },
      entries: [], page: 0, size: 15, totalElements: 0, totalPages: 0
    });
    expect(component.partyLedger()?.summary.closingBalance).toBe(1500);
  });
});
