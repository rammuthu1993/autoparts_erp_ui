import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { StockVelocityComponent } from './stock-velocity.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('StockVelocityComponent', () => {
  let fixture: ComponentFixture<StockVelocityComponent>;
  let component: StockVelocityComponent;
  let httpMock: HttpTestingController;

  const mockAuth = { hasPermission: vi.fn(() => true) };
  const mockToast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };

  const sampleItem = {
    productUuid: 'prod-1',
    productCode: 'GAP-000001',
    partNo: 'BP-100',
    barcode: null,
    productName: 'Brake Pad Front',
    categoryUuid: 'cat-1',
    categoryName: 'Brakes',
    brandUuid: 'br-1',
    brandName: 'Brembo',
    unit: 'PCS',
    active: true,
    sellingPrice: 450,
    purchasePrice: 300,
    availableStock: 10,
    minimumStock: 5,
    unitsSold: 30,
    salesRevenue: 13500,
    averageDailyDemand: 1.0,
    daysWithSales: 12,
    previousUnitsSold: 20,
    demandDifference: 10,
    demandGrowthPercent: 50,
    demandDirection: 'INCREASING',
    daysOfStockCover: 10,
    estimatedStockOutDate: '2026-12-12',
    movementType: 'FAST_MOVING',
    stockStatus: 'LOW',
    reorderRequired: true,
    supplierLeadTimeDays: null,
    safetyStock: 5,
    reorderPoint: 5,
    confirmedIncomingStock: 0,
    suggestedPurchaseQuantity: 25,
    preferredSupplierUuid: 'sup-1',
    preferredSupplierName: 'Apex Auto Distributors',
    purchaseReceipts: 40,
    salesDeductions: 30,
    salesReturns: 0,
    purchaseReturns: 0,
    positiveAdjustments: 0,
    negativeAdjustments: 0,
    lastSaleDate: '2026-12-01',
    createdDate: '2026-01-01'
  };

  const sampleResponse = {
    fromDate: '2026-11-03',
    toDate: '2026-12-02',
    previousFromDate: '2026-10-04',
    previousToDate: '2026-11-02',
    periodDays: 30,
    generatedAt: '2026-12-02T15:00:00Z',
    classificationRules: 'Fast Moving >= 0.50/day',
    summary: {
      totalProductsAnalysed: 1,
      totalUnitsSold: 30,
      totalSalesRevenue: 13500,
      fastMovingCount: 1,
      mediumMovingCount: 0,
      slowMovingCount: 0,
      nonMovingCount: 0,
      newProductCount: 0,
      lowStockCount: 1,
      outOfStockCount: 0,
      reorderRequiredCount: 1
    },
    items: [sampleItem],
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [StockVelocityComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(StockVelocityComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    httpMock.match(r => r.url.includes('/api/v1/product-categories/paged')).forEach(r => r.flush({ content: [] }));
    httpMock.match(r => r.url.includes('/api/v1/product-brands/paged')).forEach(r => r.flush({ content: [] }));
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`).flush(sampleResponse);
    fixture.detectChanges();
  });

  it('renders KPI summary, Brand column, and product velocity table rows', () => {
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Stock Velocity');
    expect(text).toContain('Brake Pad Front');
    expect(text).toContain('Brembo');
  });

  it('switches reporting periods and refreshes velocity data', () => {
    component.onPeriodChange('LAST_7_DAYS');
    const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`);
    expect(req.request.params.get('fromDate')).toBeTruthy();
    req.flush(sampleResponse);
  });

  it('cancels stale velocity requests and keeps the latest filter result', () => {
    component.movementType.set('FAST_MOVING');
    component.loadVelocity();
    const staleReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`);

    component.movementType.set('SLOW_MOVING');
    component.loadVelocity();
    const latestReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`);

    expect(staleReq.cancelled).toBe(true);
    latestReq.flush({
      ...sampleResponse,
      items: [{ ...sampleItem, productUuid: 'prod-2', productName: 'Slow Filter', movementType: 'SLOW_MOVING' }]
    });
    expect(component.data()?.items[0]?.productName).toBe('Slow Filter');
    expect(component.loading()).toBe(false);
  });

  it('opens product detail drawer and formats Out of Stock / N/A stock cover', () => {
    expect(component.stockCoverDisplay({ ...sampleItem, availableStock: 0 })).toBe('Out of Stock');
    expect(component.stockCoverDisplay({ ...sampleItem, availableStock: 5, daysOfStockCover: null })).toBe('N/A');

    component.openProductDetail(sampleItem);
    const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1`);
    req.flush({ fromDate: '2026-11-03', toDate: '2026-12-02', item: sampleItem, monthlyTrend: [] });
    fixture.detectChanges();

    expect(component.drawerOpen()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Apex Auto Distributors');
  });

  it('recomputes the drawer chart scale only when monthly trend data changes', () => {
    component.selectedDetail.set({
      fromDate: '2026-11-03',
      toDate: '2026-12-02',
      item: sampleItem,
      monthlyTrend: [
        { monthStart: '2026-10-01', netUnitsSold: 12, netRevenue: 5400 },
        { monthStart: '2026-11-01', netUnitsSold: 18, netRevenue: 8100 }
      ]
    });
    expect(component.maxTrendUnits()).toBe(18);
  });

  it('exports all matching products via /api/v1/inventory/velocity/export', () => {
    component.exportScope.set('ALL_MATCHING');
    component.exportCsv();

    const exportReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/export`);
    expect(exportReq.request.params.get('page')).toBeNull();
    exportReq.flush(sampleResponse);
    expect(mockToast.success).toHaveBeenCalled();
  });

  it('resets all filters including search when Refresh is clicked', () => {
    component.search.set('brake');
    component.categoryUuid.set('cat-1');
    component.brandUuid.set('br-1');
    component.activeFilter.set('INACTIVE');
    component.stockStatus.set('LOW');
    component.movementType.set('FAST_MOVING');
    component.sortBy.set('revenueDesc');
    component.page.set(3);
    component.periodPreset.set('LAST_7_DAYS');

    component.resetAndRefresh();

    expect(component.search()).toBe('');
    expect(component.categoryUuid()).toBe('');
    expect(component.brandUuid()).toBe('');
    expect(component.activeFilter()).toBe('ACTIVE');
    expect(component.stockStatus()).toBe('');
    expect(component.movementType()).toBe('');
    expect(component.sortBy()).toBe('unitsSoldDesc');
    expect(component.page()).toBe(0);
    expect(component.periodPreset()).toBe('LAST_30_DAYS');

    const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`);
    expect(req.request.params.get('search')).toBeNull();
    req.flush(sampleResponse);
  });

  it('updates page size and syncs returned page size from backend', () => {
    component.page.set(2);
    component.onPageSizeChange(50);

    const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`);
    expect(req.request.params.get('size')).toBe('50');
    expect(req.request.params.get('page')).toBe('0');
    req.flush({ ...sampleResponse, size: 50, page: 0 });
    expect(component.size()).toBe(50);
  });

  it('dynamically debounces and queries backend on search input', async () => {
    vi.useFakeTimers();
    try {
      component.onSearchChange('brake');
      expect(httpMock.match(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`).length).toBe(0);

      await vi.advanceTimersByTimeAsync(310);

      const req = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity`);
      expect(req.request.params.get('search')).toBe('brake');
      expect(req.request.params.get('page')).toBe('0');
      req.flush(sampleResponse);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders — when Brand is missing and includes Brand in CSV export', () => {
    component.data.set({
      ...sampleResponse,
      items: [{ ...sampleItem, brandName: '' }]
    } as any);
    fixture.detectChanges();
    const cells = Array.from(fixture.nativeElement.querySelectorAll('tbody td')) as HTMLElement[];
    expect(cells[2]?.textContent?.trim()).toBe('—');

    let capturedCsv = '';
    const origBlob = globalThis.Blob;
    vi.spyOn(globalThis, 'Blob').mockImplementation(function (parts?: BlobPart[]) {
      capturedCsv = String(parts?.[0] ?? '');
      return new origBlob(parts);
    } as any);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    component.data.set(sampleResponse as any);
    component.exportScope.set('CURRENT_PAGE');
    component.exportCsv();

    expect(capturedCsv).toContain('Brand');
    expect(capturedCsv).toContain('Brembo');
    vi.restoreAllMocks();
  });

  it('switches to Product-wise Suppliers tab, filters products, displays Brand, supplier comparison, history, trend, and exports', async () => {
    vi.useFakeTimers();
    try {
      component.switchMainTab('product-suppliers');
      component.onProductSearchChange('brake');
      await vi.advanceTimersByTimeAsync(310);
      fixture.detectChanges();
      const searchRequest = httpMock.expectOne(r =>
        r.url === `${API_BASE_URL}/api/v1/products/search`
      );
      expect(searchRequest.request.params.get('q')).toBe('brake');
      expect(searchRequest.request.params.get('size')).toBe('15');
      searchRequest.flush({
        content: [
          { uuid: 'prod-1', name: 'Brake Pad Front', productCode: 'GAP-000001', partNo: 'BP-100', brandName: 'Brembo', categoryName: 'Brakes', unit: 'PCS', qty: 10, minimumStock: 5, active: true },
          { uuid: 'prod-2', name: 'No Brand Part', productCode: 'GAP-000002', partNo: 'NB-200', brandName: null, categoryName: 'General', unit: 'PCS', qty: 4, minimumStock: 2, active: true }
        ]
      });
    fixture.detectChanges();

    expect(component.filteredProductCatalog().length).toBe(2);
    expect(component.filteredProductCatalog().find(p => p.uuid === 'prod-1')?.brandName).toBe('Brembo');

    const mockProcurement = {
      productUuid: 'prod-1',
      fromDate: '2025-12-03',
      toDate: '2026-12-03',
      insights: {
        lastPurchaseSupplier: 'Apex Auto',
        lastPurchaseDate: '2026-11-25',
        lastPurchaseRateExclTax: 420,
        lastPurchaseRateInclTax: 495.6,
        lastReceivedQuantity: 20,
        historicalWeightedAvgExclTax: 430,
        lowestHistoricalRateExclTax: 400,
        highestHistoricalRateExclTax: 465,
        lowestHistoricalSupplier: 'Metro Spares',
        lifetimeSupplierCount: 3,
        purchaseFrequencyCount: 2,
        costTrendDirection: 'DECREASING',
        estimatedGrossMarginPercent: 30,
        dataLimitationNote: 'Historical rates are not live quotations.'
      },
      supplierComparisons: [
        {
          supplierUuid: 'sup-1',
          supplierName: 'Apex Auto',
          supplierCode: 'SUP-001',
          latestPurchaseDate: '2026-11-25',
          latestReceivedDate: '2026-11-26',
          lastPurchaseReference: 'PUR-0012',
          lastSupplierInvoiceNo: 'INV-12',
          latestUnitRateExclTax: 420,
          latestUnitRateInclTax: 495.6,
          previousUnitRateExclTax: 440,
          previousUnitRateInclTax: 519.2,
          latestReceivedQuantity: 20,
          lowestHistoricalRateExclTax: 400,
          highestHistoricalRateExclTax: 465,
          weightedAverageRateExclTax: 430,
          lowestHistoricalRateInclTax: 472,
          highestHistoricalRateInclTax: 548.7,
          weightedAverageRateInclTax: 507.4,
          totalPurchasedQuantity: 100,
          totalReceivedQuantity: 95,
          totalReturnedQuantity: 5,
          totalNetQuantity: 90,
          transactionCount: 4,
          totalPurchaseValueExclTax: 38700,
          totalPurchaseValueInclTax: 45666,
          lowestHistoricalRate: true,
          mostRecentSupplier: true,
          highestHistoricalRate: false,
          significantPriceIncrease: false
        }
      ],
      priceTrend: [
        {
          purchaseDate: '2026-11-25',
          supplierUuid: 'sup-1',
          supplierName: 'Apex Auto',
          purchaseNumber: 'PUR-0012',
          quantity: 20,
          netQuantity: 20,
          unitRateExclTax: 420,
          unitRateInclTax: 495.6,
          overallWeightedAvgExclTax: 430
        }
      ],
      history: [
        {
          purchaseUuid: 'pur-1',
          purchaseNumber: 'PUR-0012',
          supplierInvoiceNo: 'INV-12',
          purchaseDate: '2026-11-25',
          receivedAt: '2026-11-26T10:00:00Z',
          purchaseStatus: 'RECEIVED',
          supplierUuid: 'sup-1',
          supplierName: 'Apex Auto',
          quantityOrdered: 20,
          quantityReceived: 20,
          returnedQuantity: 0,
          netReceivedQuantity: 20,
          baseUnitRate: 430,
          discountAmount: 200,
          discountAdjustedUnitRate: 420,
          taxPercent: 18,
          taxAmount: 1512,
          taxAmountPerUnit: 75.6,
          taxInclusiveUnitRate: 495.6,
          lineTotal: 9912
        }
      ],
      page: 0,
      size: 10,
      totalElements: 1,
      totalPages: 1
    };

    component.onSelectPwsProduct('prod-1');
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1/procurement`).flush(mockProcurement);
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1`)
      .flush({ fromDate: '2026-11-03', toDate: '2026-12-02', item: sampleItem, monthlyTrend: [] });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Brembo');
    expect(text).toContain('3 / 1');
    expect(text).toContain('Apex Auto');
    expect(text).toContain('PUR-0012');
    expect(text).toContain('Purchase price trend');

    // Clicking the supplier name filters history.
    component.filterPwsHistoryBySupplier('sup-1');
    const supReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1/procurement`);
    expect(supReq.request.params.get('supplierUuid')).toBe('sup-1');
    supReq.flush(mockProcurement);

    // Opening details must not hide comparison rows or send another procurement request.
    component.openPwsSupplierDetails('sup-1');
    expect(component.pwsDetailSupplier()?.supplierName).toBe('Apex Auto');
    expect(component.pwsDetailContext()?.type).toBe('supplier');
    expect(component.pwsSortedComparisons().length).toBeGreaterThan(0);
    expect(httpMock.match(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1/procurement`).length).toBe(0);
    component.closePwsDetailDrawer();
    expect(component.pwsDetailContext()).toBeNull();

    // Export CSV & Excel
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    component.exportPwsCsv();
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1/procurement/export`).flush(mockProcurement);
    expect(mockToast.success).toHaveBeenCalledWith('Product-wise suppliers CSV downloaded.');

    component.exportPwsExcel();
    httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-1/procurement/export`).flush(mockProcurement);
    expect(mockToast.success).toHaveBeenCalledWith('Product-wise suppliers Excel downloaded.');

    component.switchMainTab('velocity');
    component.switchMainTab('product-suppliers');
    expect(component.selectedProductUuid()).toBe('');
    expect(component.pwsData()).toBeNull();
    expect(component.productSearchQuery()).toBe('');
    expect(component.productSearchOpened()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
