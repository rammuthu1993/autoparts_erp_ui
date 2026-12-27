import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { PurchaseEntryComponent } from './purchase-entry.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('PurchaseEntryComponent', () => {
  let fixture: ComponentFixture<PurchaseEntryComponent>;
  let component: PurchaseEntryComponent;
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
      imports: [PurchaseEntryComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'operations/purchases', component: PurchaseEntryComponent }]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: new Map() } } },
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(PurchaseEntryComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    httpMock.match(r => r.url.includes('/api/v1/suppliers/paged')).forEach(r => r.flush({ content: [], page: 0, size: 200, totalElements: 0, totalPages: 0 }));
    fixture.detectChanges();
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

  it('requires review confirmation checkpoint before creating a purchase draft', () => {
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

    // Draft creation opens checkpoint first without posting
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
  });
});
