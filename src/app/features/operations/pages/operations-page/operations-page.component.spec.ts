import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { vi } from 'vitest';
import { OperationsPageComponent } from './operations-page.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('OperationsPageComponent - Daily Closing Preview', () => {
  let fixture: ComponentFixture<OperationsPageComponent>;
  let component: OperationsPageComponent;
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
      imports: [OperationsPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { operationType: 'daily-closing' } } } },
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(OperationsPageComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    // Flush initial ngOnInit requests
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers/sessions/active`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/daily-closings/paged')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/cash-registers/sessions/paged')).forEach(r => r.flush({ content: [], page: 0, size: 100, totalElements: 0, totalPages: 0 }));
    httpMock.match(r => r.url.includes('/api/v1/daily-closings/preview')).forEach(r => r.flush({
      businessDate: component.today,
      alreadyClosed: false,
      canClose: true,
      hasOpenSessions: false,
      openSessionCount: 0,
      summary: {
        salesCount: 3, salesTotal: 5000, salesPaidTotal: 4000, salesBalanceTotal: 1000,
        salesCashTotal: 2000, salesUpiTotal: 2000, salesCardTotal: 0, salesBankTotal: 0, salesCreditTotal: 1000,
        salesReturnCount: 0, salesReturnTotal: 0, salesRefundTotal: 0,
        purchaseCount: 1, purchaseTotal: 1500, expenseCount: 1, expenseTotal: 200,
        registerCount: 1, cashExpectedTotal: 3000, cashActualTotal: 3000, cashDifferenceTotal: 0
      },
      cashRegisters: [],
      validationErrors: []
    }));
    fixture.detectChanges();
  });

  it('loads the closing preview automatically without a manual refresh button', () => {
    const refreshButton = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((button: any) => button.textContent?.trim() === 'Refresh Preview');
    expect(refreshButton).toBeUndefined();

    const previewCard = fixture.nativeElement.querySelector('.preview-card');
    expect(previewCard).toBeTruthy();
    expect(previewCard.textContent).toContain('3 invoices');
    expect(component.previewUpdatedAt()).toBeInstanceOf(Date);
  });

  it('computes purchase line taxable, GST and line total dynamically based on quantity', () => {
    component.products.set([
      {
        id: 101,
        uuid: 'prod-101',
        productCode: 'OIL-01',
        name: 'Engine Oil 5W-30',
        partNo: 'EO-530',
        purchasePrice: 400,
        sellingPrice: 520,
        minimumStock: 5,
        qty: 12,
        unit: 'LTR',
        active: true,
        gstRate: 18,
        hsnCode: '27101980'
      }
    ]);
    component.purchaseLines.at(0).patchValue({
      productId: 101,
      quantity: 4,
      purchasePrice: 400,
      discountAmount: 100,
      taxPercent: 18
    });

    expect(component.purchaseLineTaxable(0)).toBe(1500);
    expect(component.purchaseLineTax(0)).toBe(270);
    expect(component.purchaseLineTotal(0)).toBe(1770);
    expect(component.selectedPurchaseLinesCount()).toBe(1);
    expect(component.totalPurchaseQuantity()).toBe(4);
  });

  it('submits dual-fund transfer between ACCOUNT and PETTY_CASH', () => {
    component.transferForm.setValue({
      fromFund: 'ACCOUNT',
      toFund: 'PETTY_CASH',
      amount: 2500,
      referenceNumber: 'ATM-101',
      description: 'Cash withdrawal for counter'
    });
    component.confirmTransfer();

    const transferReq = httpMock.expectOne(`${API_BASE_URL}/api/v1/cash-registers/transfers`);
    expect(transferReq.request.method).toBe('POST');
    expect(transferReq.request.body).toEqual({
      fromFund: 'ACCOUNT',
      toFund: 'PETTY_CASH',
      amount: 2500,
      referenceNumber: 'ATM-101',
      description: 'Cash withdrawal for counter'
    });
    transferReq.flush({ transferReference: 'TRF-1' });

    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers`).forEach(r => r.flush([]));
    httpMock.match(`${API_BASE_URL}/api/v1/cash-registers/sessions/active`).forEach(r => r.flush([]));
    httpMock.match(r => r.url.includes('/api/v1/cash-registers/sessions/paged')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));

    expect(mockToast.success).toHaveBeenCalled();
  });

  it('prefills supplier-specific historical rate on Purchase Entry and preserves manual edits on supplier switch', () => {
    component.suppliers.set([
      { id: 1, uuid: 'sup-a', supplierName: 'Supplier A', active: true },
      { id: 2, uuid: 'sup-b', supplierName: 'Supplier B', active: true },
      { id: 3, uuid: 'sup-c', supplierName: 'Supplier C', active: true }
    ]);
    component.products.set([
      {
        id: 101, uuid: 'prod-101', productCode: 'BP-100', name: 'Brake Pad', partNo: 'BP-100',
        purchasePrice: 300, sellingPrice: 450, minimumStock: 5, qty: 10, unit: 'PCS', active: true, gstRate: 18, hsnCode: '8708'
      }
    ]);

    component.purchaseForm.controls.supplierId.setValue(1);
    component.purchaseLines.at(0).patchValue({ productId: 101 });
    component.onPurchaseProductSelected(0);

    const procReq = httpMock.expectOne(r => r.url === `${API_BASE_URL}/api/v1/inventory/velocity/prod-101/procurement`);
    procReq.flush({
      supplierComparisons: [
        {
          supplierUuid: 'sup-a',
          supplierName: 'Supplier A',
          latestPurchaseDate: '2026-11-20',
          lastPurchaseReference: 'PUR-0010',
          latestUnitRateExclTax: 265,
          latestUnitRateInclTax: 312.7,
          weightedAverageRateExclTax: 268,
          lowestHistoricalRate: true
        },
        {
          supplierUuid: 'sup-b',
          supplierName: 'Supplier B',
          latestPurchaseDate: '2026-11-10',
          lastPurchaseReference: 'PUR-0008',
          latestUnitRateExclTax: 280,
          latestUnitRateInclTax: 330.4,
          weightedAverageRateExclTax: 280,
          lowestHistoricalRate: false
        }
      ],
      history: [
        {
          purchaseUuid: 'p-10',
          purchaseNumber: 'PUR-0010',
          supplierInvoiceNo: 'INV-A10',
          purchaseDate: '2026-11-20',
          receivedAt: '2026-11-21T10:00:00Z',
          purchaseStatus: 'RECEIVED',
          supplierUuid: 'sup-a',
          supplierName: 'Supplier A',
          netReceivedQuantity: 10,
          discountAdjustedUnitRate: 265,
          taxInclusiveUnitRate: 312.7
        }
      ]
    });

    expect(component.purchaseLines.at(0).get('purchasePrice')?.value).toBe(265);
    expect(component.purchaseLineHints()[0].hasHistory).toBe(true);
    expect(component.purchaseLineHints()[0].lastInvoiceNo).toBe('INV-A10');
    expect(component.purchaseLineHints()[0].otherSuppliers.length).toBe(1);

    // Switch to Supplier B when NOT manually edited -> updates rate to 280
    component.purchaseForm.controls.supplierId.setValue(2);
    component.onPurchaseSupplierSelected();
    expect(component.purchaseLines.at(0).get('purchasePrice')?.value).toBe(280);

    // Manually edit price, then switch to Supplier C (no history) -> preserves manual rate 299
    component.purchaseLines.at(0).patchValue({ purchasePrice: 299 });
    component.onPurchasePriceEdited(0);
    component.purchaseForm.controls.supplierId.setValue(3);
    component.onPurchaseSupplierSelected();
    expect(component.purchaseLines.at(0).get('purchasePrice')?.value).toBe(299);
    expect(component.purchaseLineHints()[0].hasHistory).toBe(false);
    expect(component.purchaseLineHints()[0].manualOverride).toBe(true);
  });

  it('displays clear Step 1 open-session warning and Go to Cash Register action on Daily Closing', () => {
    component.openDailySessions.set([
      {
        uuid: 'sess-1',
        registerUuid: 'reg-1',
        registerName: 'Main Billing Counter',
        fundType: 'PETTY_CASH',
        openingBalance: 3000,
        expectedClosingBalance: 4200,
        status: 'OPEN',
        openedAt: `${component.dailyForm.controls.businessDate.value}T09:00:00Z`
      }
    ]);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Step 1 · Reconcile and close cash sessions');
    expect(text).toContain('Go to Cash Register');
    expect(text).toContain('Close in Cash Register');
    expect(text).not.toContain('Open / Close from Cash Register');
  });

  it('requires review confirmation checkpoint before creating a purchase draft or receiving stock', () => {
    component.suppliers.set([{ id: 1, uuid: 'sup-1', supplierName: 'Bosch India', active: true }]);
    component.products.set([
      {
        id: 10,
        uuid: 'prod-10',
        productCode: 'PRD010',
        name: 'Brake Pad',
        partNo: 'BP-10',
        purchasePrice: 250,
        sellingPrice: 350,
        minimumStock: 2,
        qty: 5,
        unit: 'SET',
        active: true,
        gstRate: 18
      }
    ]);
    component.openPurchaseForm();
    component.purchaseForm.patchValue({
      supplierId: 1,
      supplierInvoiceNo: 'SUP-INV-99',
      purchaseDate: '2026-12-07'
    });
    component.purchaseLines.at(0).patchValue({
      productId: 10,
      quantity: 2,
      purchasePrice: 250,
      discountAmount: 0,
      taxPercent: 18
    });

    // 1. Draft creation opens checkpoint first without posting
    component.createPurchase();
    expect(component.pendingBillConfirm()).not.toBeNull();
    expect(component.pendingBillConfirm()!.summary.badgeTone).toBe('draft');
    expect(component.pendingBillConfirm()!.summary.grandTotal).toBe(590);

    // Cancelling closes checkpoint without HTTP call
    component.cancelPendingBill();
    expect(component.pendingBillConfirm()).toBeNull();

    // Confirming draft posts to /api/v1/purchases
    component.createPurchase();
    component.confirmPendingBill();
    const createReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/purchases') && r.method === 'POST');
    createReq.flush({ id: 1, uuid: 'pur-1', purchaseNumber: 'PO-001', status: 'DRAFT', grandTotal: 590, products: [] });

    // 2. Receiving a draft purchase opens complete checkpoint before posting /receive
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
    expect(component.pendingBillConfirm()).not.toBeNull();
    expect(component.pendingBillConfirm()!.summary.badgeTone).toBe('complete');

    component.confirmPendingBill();
    const receiveReq = httpMock.expectOne(r => r.url.endsWith('/api/v1/purchases/pur-1/receive') && r.method === 'POST');
    receiveReq.flush({ ...draftPurchase, status: 'RECEIVED' });
    httpMock.match(r => r.url.includes('/api/v1/purchases')).forEach(r => r.flush({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }));
  });
});
