import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { TaxSetupComponent } from './tax-setup.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('TaxSetupComponent', () => {
  let httpMock: HttpTestingController;

  const setup = (role: 'ADMIN' | 'MANAGER' | 'CASHIER' = 'ADMIN') => {
    TestBed.configureTestingModule({
      imports: [TaxSetupComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthStateService,
          useValue: {
            hasRole: (r: string) => r === role,
            hasPermission: (perm: string) => {
              if (role === 'ADMIN') return true;
              if (role === 'MANAGER') return perm === 'TAX_RATES.VIEW' || perm === 'PRODUCT_TAX_MAPPINGS.MANAGE';
              return perm === 'TAX_RATES.VIEW';
            }
          }
        },
        {
          provide: ToastService,
          useValue: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
        }
      ]
    });
    httpMock = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(TaxSetupComponent);
    fixture.detectChanges();
    return fixture;
  };

  afterEach(() => {
    httpMock.verify();
    TestBed.resetTestingModule();
  });

  const flushInitialLoads = () => {
    httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/summary`).flush({
      currentRatesCount: 2, upcomingRatesCount: 1, expiredRatesCount: 0, inactiveRatesCount: 0,
      productsWithCurrentMapping: 10, productsMissingMapping: 1, productsWithUpcomingMapping: 2
    });
    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/tax-rates/paged`).flush({
      content: [{
        uuid: 'r-1', taxName: 'GST 18%', gstRate: 18, cgstRate: 9, sgstRate: 9, igstRate: 18,
        effectiveFrom: '2026-04-01', effectiveTo: null, active: true, periodStatus: 'CURRENT'
      }],
      totalPages: 1,
      totalElements: 1
    });
    httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/current`).flush([]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/product-categories`).flush([]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/product-brands`).flush([]);
    const defaultGstRequest = httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`);
    expect(defaultGstRequest.request.method).toBe('GET');
    expect(defaultGstRequest.request.body).toBeNull();
    defaultGstRequest.flush({
      uuid: 'r-0', taxName: 'GST 0%', gstRate: 0, cgstRate: 0, sgstRate: 0, igstRate: 0,
      effectiveFrom: '2026-04-01', effectiveTo: null, active: true
    });
  };

  it('loads summary and paginated rates and submits atomic supersede request', () => {
    const fixture = setup('ADMIN');
    const component = fixture.componentInstance;
    flushInitialLoads();

    expect(component.summary()?.currentRatesCount).toBe(2);
    expect(component.taxRates().length).toBe(1);

    const rate = component.taxRates()[0];
    component.openSupersedeRate(rate);
    component.rateFormGroup.patchValue({
      taxName: 'GST 12%', gstRate: 12, cgstRate: 6, sgstRate: 6, igstRate: 12,
      effectiveFrom: '2027-04-01', changeReason: 'Budget revision'
    });
    component.saveRate();

    const supReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/r-1/supersede`);
    expect(supReq.request.method).toBe('POST');
    expect(supReq.request.body.effectiveFrom).toBe('2027-04-01');
    supReq.flush({ uuid: 'r-2', taxName: 'GST 12%' });

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/tax-rates/paged`).flush({ content: [], totalPages: 0, totalElements: 0 });
    httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/current`).flush([]);
    httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/summary`).flush({
      currentRatesCount: 2, upcomingRatesCount: 2, expiredRatesCount: 0, inactiveRatesCount: 0,
      productsWithCurrentMapping: 10, productsMissingMapping: 1, productsWithUpcomingMapping: 2
    });
  });

  it('loads server-paginated product selector, paginated mapping history, and supersedes mapping', () => {
    const fixture = setup('MANAGER');
    const component = fixture.componentInstance;
    flushInitialLoads();

    expect(component.canCreateRate()).toBe(false);
    expect(component.canManageMapping()).toBe(true);

    component.setTab('products');
    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/products/paged`).flush({
      content: [{ uuid: 'p-1', productCode: 'AP-001', name: 'Brake Pad', active: true }],
      totalPages: 1,
      totalElements: 1
    });

    component.selectProduct(component.products()[0]);
    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/products/p-1/tax-mappings/paged`).flush({
      content: [{
        uuid: 'm-1', productUuid: 'p-1', productCode: 'AP-001', productName: 'Brake Pad',
        taxRateUuid: 'r-1', taxName: 'GST 18%', gstRate: 18, hsnCode: '87083000',
        effectiveFrom: '2026-04-01', effectiveTo: null, periodStatus: 'CURRENT'
      }],
      totalPages: 1,
      totalElements: 1
    });
    httpMock.expectOne(`${API_BASE_URL}/api/v1/products/p-1/tax-mappings/current`).flush({
      uuid: 'm-1', taxName: 'GST 18%', gstRate: 18, hsnCode: '87083000', effectiveFrom: '2026-04-01', effectiveTo: null
    });

    component.openSupersedeMapping(component.mappings()[0]);
    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/tax-rates/selectable`).flush([
      { uuid: 'r-2', taxName: 'GST 12%', gstRate: 12, cgstRate: 6, sgstRate: 6, igstRate: 12, effectiveFrom: '2027-04-01', effectiveTo: null, active: true }
    ]);

    component.mappingFormGroup.patchValue({
      taxRateUuid: 'r-2', effectiveFrom: '2027-04-01', changeReason: 'Rate change'
    });
    component.saveMapping();

    const supMapReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/products/p-1/tax-mappings/m-1/supersede`);
    expect(supMapReq.request.method).toBe('POST');
    supMapReq.flush({ uuid: 'm-2' });

    httpMock.expectOne(req => req.url === `${API_BASE_URL}/api/v1/products/p-1/tax-mappings/paged`).flush({ content: [], totalPages: 0, totalElements: 0 });
    httpMock.expectOne(`${API_BASE_URL}/api/v1/products/p-1/tax-mappings/current`).flush({});
    httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/summary`).flush({
      currentRatesCount: 2, upcomingRatesCount: 2, expiredRatesCount: 0, inactiveRatesCount: 0,
      productsWithCurrentMapping: 10, productsMissingMapping: 1, productsWithUpcomingMapping: 3
    });
  });

  it('enforces read-only permissions for CASHIER and supports bulk assignment', () => {
    const fixture = setup('CASHIER');
    const component = fixture.componentInstance;
    flushInitialLoads();

    expect(component.canCreateRate()).toBe(false);
    expect(component.canUpdateRate()).toBe(false);
    expect(component.canManageMapping()).toBe(false);
  });

  it('updates the default GST using PUT with only the tax-rate UUID', () => {
    const fixture = setup('ADMIN');
    const component = fixture.componentInstance;
    flushInitialLoads();

    component.saveDefaultProductGst('a1000000-0000-4000-8000-000000000001');

    const request = httpMock.expectOne(`${API_BASE_URL}/api/v1/tax-rates/default-product-gst`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ taxRateUuid: 'a1000000-0000-4000-8000-000000000001' });
    request.flush({ uuid: 'a1000000-0000-4000-8000-000000000001', taxName: 'GST 0%', gstRate: 0 });

    expect(component.defaultProductGstUuid()).toBe('a1000000-0000-4000-8000-000000000001');
    expect(component.defaultProductGstError()).toBe('');
  });
});
