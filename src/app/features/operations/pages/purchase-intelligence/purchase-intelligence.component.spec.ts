import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { PurchaseIntelligenceComponent } from './purchase-intelligence.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('PurchaseIntelligenceComponent', () => {
  let fixture: ComponentFixture<PurchaseIntelligenceComponent>;
  let component: PurchaseIntelligenceComponent;
  let httpMock: HttpTestingController;

  const mockAuth = { hasPermission: vi.fn(() => true) };
  const mockToast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };

  const sampleMatrixItem = {
    productUuid: 'prod-1',
    productCode: 'GAP-000001',
    partNo: 'BP-100',
    productName: 'Brake Pad Front',
    brandName: 'Brembo',
    categoryName: 'Brakes',
    unit: 'PCS',
    availableStock: 10,
    supplierUuid: 'sup-1',
    supplierName: 'Metro Spares',
    supplierCode: 'SUP-001',
    supplierPhone: '9876543210',
    transactionCount: 3,
    totalPurchasedQuantity: 30,
    totalReturnedQuantity: 2,
    totalNetQuantity: 28,
    totalPurchaseValueExclTax: 7560,
    lastPurchaseDate: '2026-11-25',
    lastPurchaseReference: 'PUR-0012',
    lastUnitRateExclTax: 265,
    lastUnitRateInclTax: 312.7,
    previousUnitRateExclTax: 275,
    previousUnitRateInclTax: 324.5,
    weightedAvgRateExclTax: 270,
    weightedAvgRateInclTax: 318.6,
    minRateExclTax: 265,
    maxRateExclTax: 280,
    lowestForProduct: true,
    mostRecentForProduct: true,
    productSupplierCount: 2
  };

  const sampleMatrixResponse = {
    fromDate: '2025-12-03',
    toDate: '2026-12-03',
    items: [sampleMatrixItem],
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [PurchaseIntelligenceComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(PurchaseIntelligenceComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    httpMock.match(r => r.url.includes('/api/v1/products/paged')).forEach(r => r.flush({ content: [] }));
    httpMock.match(r => r.url.includes('/api/v1/suppliers/paged')).forEach(r => r.flush({ content: [] }));
    httpMock.match(r => r.url.includes('/api/v1/product-brands/paged')).forEach(r => r.flush({ content: [] }));
    httpMock.match(r => r.url.includes('/api/v1/product-categories/paged')).forEach(r => r.flush({ content: [] }));
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/supplier-matrix`).flush(sampleMatrixResponse);
    fixture.detectChanges();
  });

  it('renders Product-wise Supplier Analysis and switches to Supplier-wise Product Analysis', () => {
    expect(fixture.nativeElement.textContent).toContain('Purchase Intelligence');
    expect(fixture.nativeElement.textContent).toContain('Brake Pad Front');
    expect(fixture.nativeElement.textContent).toContain('Metro Spares');

    component.switchView('supplier-wise');
    const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/supplier-matrix`);
    expect(req.request.params.get('sortBy')).toBe('supplierAsc');
    req.flush(sampleMatrixResponse);
    fixture.detectChanges();

    expect(component.activeView()).toBe('supplier-wise');
    expect(fixture.nativeElement.textContent).toContain('Brembo');
  });

  it('cross-navigates between Supplier-wise and Product-wise views', () => {
    component.openSupplierProducts('sup-1');
    const supReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/supplier-matrix`);
    expect(supReq.request.params.get('supplierUuid')).toBe('sup-1');
    expect(component.activeView()).toBe('supplier-wise');
    supReq.flush(sampleMatrixResponse);

    component.openProductSuppliers('prod-1');
    const prodReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/supplier-matrix`);
    expect(prodReq.request.params.get('productUuid')).toBe('prod-1');
    expect(component.activeView()).toBe('product-wise');
    prodReq.flush(sampleMatrixResponse);
  });

  it('lazily loads purchase history drill-down drawer for selected product and supplier', () => {
    component.openHistoryDrawer(sampleMatrixItem as any, true);
    const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1/procurement`);
    expect(req.request.params.get('supplierUuid')).toBe('sup-1');
    req.flush({
      supplierComparisons: [{ supplierUuid: 'sup-1', supplierName: 'Metro Spares' }],
      history: [
        {
          purchaseUuid: 'pur-1',
          purchaseNumber: 'PUR-0012',
          supplierInvoiceNo: 'INV-100',
          purchaseDate: '2026-11-25',
          receivedAt: '2026-11-26T10:00:00Z',
          purchaseStatus: 'RECEIVED',
          supplierUuid: 'sup-1',
          supplierName: 'Metro Spares',
          quantityOrdered: 10,
          quantityReceived: 10,
          returnedQuantity: 0,
          netReceivedQuantity: 10,
          baseUnitRate: 270,
          discountAmount: 50,
          discountAdjustedUnitRate: 265,
          taxPercent: 18,
          taxAmount: 477,
          taxInclusiveUnitRate: 312.7,
          lineTotal: 3127
        }
      ],
      totalElements: 1,
      totalPages: 1
    });
    fixture.detectChanges();

    expect(component.drawerOpen()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('PUR-0012');
    expect(fixture.nativeElement.textContent).toContain('INV-100');
  });

  it('exports CSV and Excel', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    component.exportCsv();
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/supplier-matrix`).flush(sampleMatrixResponse);
    expect(mockToast.success).toHaveBeenCalledWith('Purchase Intelligence CSV downloaded.');

    component.exportExcel();
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/supplier-matrix`).flush(sampleMatrixResponse);
    expect(mockToast.success).toHaveBeenCalledWith('Purchase Intelligence Excel downloaded.');
  });
});
