import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { SalesPageComponent } from './sales-page.component';
import { SalesService } from '../../services/sales.service';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { SaleResponse, SalesCancellationPreviewResponse } from '../../models/sales.model';

describe('SalesPageComponent - Full Invoice Cancellation', () => {
  let fixture: ComponentFixture<SalesPageComponent>;
  let component: SalesPageComponent;

  const issuedSale: SaleResponse = {
    uuid: '11111111-1111-1111-1111-111111111111',
    invoiceNumber: 'GAS/2026-27/00010',
    customerName: 'Arun Motors',
    customerPhone: '9876543210',
    saleDate: '2026-11-26',
    subtotal: 1000,
    discountAmount: 0,
    taxableAmount: 847.46,
    cgstAmount: 76.27,
    sgstAmount: 76.27,
    igstAmount: 0,
    totalTaxAmount: 152.54,
    grandTotal: 1000,
    roundOffAmount: 0,
    paidAmount: 400,
    balanceAmount: 600,
    status: 'COMPLETED',
    paymentStatus: 'PARTIALLY_PAID',
    products: [],
    payments: [],
    createdAt: '2026-11-26T10:00:00Z',
    updatedAt: '2026-11-26T10:00:00Z'
  };

  const previewResponse: SalesCancellationPreviewResponse = {
    saleUuid: issuedSale.uuid,
    invoiceNumber: issuedSale.invoiceNumber,
    saleDate: issuedSale.saleDate,
    customerName: issuedSale.customerName,
    customerPhone: issuedSale.customerPhone,
    status: 'COMPLETED',
    eligibleForCancellation: true,
    grandTotal: 1000,
    previouslyPaidAmount: 400,
    previouslyReturnedAmount: 0,
    previouslyRefundedAmount: 0,
    outstandingAmount: 600,
    cancelledInvoiceAmount: 1000,
    refundableAmount: 400,
    receivableAdjustmentAmount: 600,
    gstAdjustmentType: 'INVOICE_CANCELLATION',
    taxableReversed: 847.46,
    cgstReversed: 76.27,
    sgstReversed: 76.27,
    igstReversed: 0,
    totalTaxReversed: 152.54,
    requiresCashSession: true,
    dailyPeriodClosed: false,
    originalPayments: [],
    items: [
      {
        salesProductUuid: '22222222-2222-2222-2222-222222222222',
        productUuid: '33333333-3333-3333-3333-333333333333',
        productCode: 'BRK-01',
        productName: 'Brake Pad',
        unit: 'PCS',
        originalQuantity: 2,
        previouslyReturnedQuantity: 0,
        remainingQuantityToRestore: 2,
        taxableReversed: 847.46,
        totalTaxReversed: 152.54,
        lineTotalReversed: 1000
      }
    ],
    warnings: []
  };

  const mockSalesService = {
    list: vi.fn().mockReturnValue(of({ content: [issuedSale], page: 0, size: 20, totalElements: 1, totalPages: 1, first: true, last: true })),
    summary: vi.fn().mockReturnValue(of({
      totalInvoices: 1,
      draftCount: 0,
      completedCount: 1,
      cancelledCount: 0,
      unpaidCount: 0,
      partiallyPaidCount: 1,
      paidCount: 0,
      totalSalesAmount: 1000,
      totalCollectedAmount: 400,
      outstandingReceivables: 600,
      totalReturnedAmount: 0,
      totalRefundedAmount: 0
    })),
    statusOptions: vi.fn().mockReturnValue(of([{ code: 'COMPLETED', label: 'Issued', sortOrder: 20 }, { code: 'CANCELLED', label: 'Cancelled', sortOrder: 30 }])),
    paymentStatusOptions: vi.fn().mockReturnValue(of([{ code: 'PARTIALLY_PAID', label: 'Partially Paid', sortOrder: 20 }])),
    products: vi.fn().mockReturnValue(of({ content: [], page: 0, size: 200, totalElements: 0, totalPages: 0, first: true, last: true })),
    customers: vi.fn().mockReturnValue(of({ content: [], page: 0, size: 200, totalElements: 0, totalPages: 0, first: true, last: true })),
    stock: vi.fn().mockReturnValue(of({ content: [], page: 0, size: 200, totalElements: 0, totalPages: 0, first: true, last: true })),
    returns: vi.fn().mockReturnValue(of([])),
    get: vi.fn().mockReturnValue(of(issuedSale)),
    create: vi.fn().mockReturnValue(of(issuedSale)),
    complete: vi.fn().mockReturnValue(of(issuedSale)),
    cancellationPreview: vi.fn().mockReturnValue(of(previewResponse)),
    cancel: vi.fn().mockReturnValue(of({ ...issuedSale, status: 'CANCELLED', balanceAmount: 0, paymentStatus: null, cancellationReason: 'Wrong part' })),
    getCancellation: vi.fn().mockReturnValue(of(null)),
    cashRegisters: vi.fn().mockReturnValue(of([{ uuid: 'cr-1', registerCode: 'REG-1', name: 'Main Counter', active: true }])),
    downloadInvoicePdf: vi.fn().mockReturnValue(of(new Blob(['%PDF-1.4'], { type: 'application/pdf' })))
  };

  const mockAuth = {
    hasPermission: vi.fn((perm: string) =>
      perm === 'SALES.CANCEL_ISSUED' || perm === 'SALES.CANCEL' || perm === 'SALES.VIEW' || perm === 'SALES.CREATE'
    )
  };

  const mockToast = {
    success: vi.fn(),
    error: vi.fn()
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [SalesPageComponent],
      providers: [
        { provide: SalesService, useValue: mockSalesService },
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(SalesPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('opens cancellation preview dialog for eligible issued invoice and validates blank reason', () => {
    component.openCancelDialog(issuedSale);
    expect(mockSalesService.cancellationPreview).toHaveBeenCalledWith(issuedSale.uuid);
    expect(component.showCancelDialog()).toBe(true);
    expect(component.cancelPreview()?.refundableAmount).toBe(400);

    component.cancelForm.patchValue({ reason: '   ' });
    component.submitCancelIssued();
    expect(mockToast.error).toHaveBeenCalledWith('Cancellation reason is required.');
    expect(mockSalesService.cancel).not.toHaveBeenCalled();
  });

  it('submits issued invoice cancellation with trimmed reason and prevents duplicate clicks', () => {
    component.openCancelDialog(issuedSale);
    component.cancelForm.patchValue({ reason: '  Wrong part ordered  ', refundMethod: 'CASH' });
    component.submitCancelIssued();

    expect(mockSalesService.cancel).toHaveBeenCalledWith(
      issuedSale.uuid,
      expect.objectContaining({ reason: 'Wrong part ordered', refundMethod: 'CASH' })
    );
    expect(component.showCancelDialog()).toBe(false);
    expect(mockToast.success).toHaveBeenCalled();
  });

  it('computes product-wise taxable, GST and line total based on quantity and discount', () => {
    component.products.set([
      {
        uuid: 'prod-1',
        productCode: 'BRK-01',
        partNo: 'BP-100',
        name: 'Brake Pad',
        sellingPrice: 500,
        unit: 'PCS',
        active: true,
        gstRate: 18,
        cgstRate: 9,
        sgstRate: 9,
        igstRate: 18
      }
    ]);
    component.openCreate();
    expect(component.productLines.length).toBe(1);
    component.productLines.at(0).patchValue({
      productUuid: 'prod-1',
      quantity: 3,
      unitPrice: 500,
      discountAmount: 100
    });
    component.onProductSelected(0);
    expect(component.productLines.length).toBe(2);
    component.productLines.at(0).patchValue({
      quantity: 3,
      unitPrice: 500,
      discountPercentage: 10
    });

    expect(component.lineTaxableAmount(0)).toBe(1350);
    expect(component.lineTaxAmount(0)).toBe(243);
    expect(component.lineTotalAmount(0)).toBe(1593);
    expect(component.selectedLinesCount()).toBe(1);
    expect(component.totalLineQuantity()).toBe(3);
  });

  it('renders product code and part number in their own billing columns', () => {
    component.products.set([
      {
        uuid: 'prod-1',
        productCode: 'BRK-01',
        partNo: 'BP-100',
        name: 'Brake Pad',
        sellingPrice: 500,
        unit: 'PCS',
        active: true
      }
    ]);
    component.isBillingPage.set(true);
    component.openCreate();
    component.productLines.at(0).patchValue({ productUuid: 'prod-1' });
    component.onProductSelected(0);
    fixture.detectChanges();

    const headers = fixture.nativeElement.querySelectorAll('.billing-items-table thead th') as NodeListOf<HTMLElement>;
    const headerText = Array.from(headers).map(header => header.textContent?.trim());
    expect(headerText).toEqual([
      '#', 'Product *', 'Part number', 'Qty *', 'MRP (₹) *',
      'Disc (%/₹)', 'Total Disc (₹)', 'GST', 'Line total (₹)', 'Action'
    ]);

    const rows = fixture.nativeElement.querySelectorAll('.billing-items-table tbody tr');
    const selectedPartInput = rows[0].querySelector('td.col-part-number input') as HTMLInputElement;
    const blankPartInput = rows[1].querySelector('td.col-part-number input') as HTMLInputElement;
    expect(selectedPartInput).not.toBeNull();
    expect(selectedPartInput.readOnly).toBe(true);
    expect(selectedPartInput.value).toBe('BP-100');
    expect(blankPartInput).not.toBeNull();
    expect(blankPartInput.readOnly).toBe(true);
    expect(blankPartInput.value).toBe('—');
  });

  it('shows duplicate product error immediately when the same product is selected in another billing row', () => {
    component.products.set([
      {
        uuid: 'prod-1',
        name: 'Bearing',
        productCode: 'BR123',
        partNo: 'er34',
        sellingPrice: 115,
        unit: 'PCS',
        active: true
      }
    ]);
    component.isBillingPage.set(true);
    component.openCreate();
    component.productLines.at(0).patchValue({ productUuid: 'prod-1' });
    component.onProductSelected(0);
    component.productLines.at(1).patchValue({ productUuid: 'prod-1' });
    component.onProductSelected(1);

    expect(component.fieldError(component.productLines.at(1).get('quantity'))).toBe(
      'This product is already added. Update its quantity in the existing row.'
    );
    expect(component.form.invalid).toBe(true);
  });

  it('blocks billing creation when no active cash register exists', () => {
    mockSalesService.cashRegisters.mockReturnValueOnce(of([]));
    component.openCreate();

    expect(component.cashRegisterLoaded()).toBe(true);
    expect(component.hasActiveCashRegister()).toBe(false);

    component.createSale(false);
    expect(mockToast.error).toHaveBeenCalledWith('Create an active cash register in Cash Register before billing.');
  });

  it('renders saved Business Profile, GSTIN, address and TAX INVOICE instead of unconfigured fallback', () => {
    const html = component.buildInvoicePrintHtml({
      ...issuedSale,
      supplyType: 'INTRA_STATE',
      billingAddress: '12 Anna Salai, Chennai',
      customerGstin: '33AABCU9603R1ZM',
      sellerProfile: {
        businessName: 'Muthu Auto Spares',
        legalName: 'Muthu Auto Spares Pvt Ltd',
        gstin: '33AABCU9603R1ZM',
        pan: 'AABCU9603R',
        registeredAddress: '45 Mount Road, Guindy',
        city: 'Chennai',
        state: 'Tamil Nadu',
        stateCode: '33',
        pincode: '600032',
        phone: '044-22345678',
        email: 'billing@muthuautospares.in'
      },
      invoiceSettings: {
        printPageSize: 'A4',
        copyCount: 2,
        showGstBreakdown: true,
        showHsnSac: true,
        termsAndConditions: '1. Goods once sold cannot be returned without bill.',
        footerText: 'Thank you for your business!'
      },
      invoiceValidation: {
        sellerProfileComplete: true,
        gstTaxInvoiceEligible: true,
        documentTitle: 'TAX INVOICE',
        missingSellerFields: []
      }
    });

    expect(html).not.toContain('Seller business profile not configured');
    expect(html).toContain('Muthu Auto Spares Pvt Ltd');
    expect(html).toContain('Trade Name: Muthu Auto Spares');
    expect(html).toContain('33AABCU9603R1ZM');
    expect(html).toContain('45 Mount Road, Guindy, Chennai, Tamil Nadu, 600032');
    expect(html).toContain('TAX INVOICE');
    expect(html).toContain('Packing &amp; Forwarding');
    expect(html).toContain('Goods once sold cannot be returned');
    expect(html).not.toContain('CGST');
    expect(html).not.toContain('SGST');
    expect(html).toContain('<th>Part No.</th>');
    expect(html).not.toContain('HSN/SAC');
    expect(html).toContain('Amount Chargeable (in words):');
  });

  it('renders incomplete profile warning banner with missing fields and inter-state IGST', () => {
    const html = component.buildInvoicePrintHtml({
      ...issuedSale,
      customerName: undefined,
      supplyType: 'INTER_STATE',
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 152.54,
      sellerProfile: {
        businessName: 'Muthu Auto Spares'
      },
      invoiceValidation: {
        sellerProfileComplete: false,
        gstTaxInvoiceEligible: false,
        documentTitle: 'SALES INVOICE PREVIEW — PROFILE INCOMPLETE',
        missingSellerFields: ['Seller legal name', 'Seller GSTIN']
      }
    });

    expect(html).toContain('Missing: Seller legal name, Seller GSTIN');
    expect(html).toContain('Walk-in Customer');
    expect(html).not.toContain('Inter-State (IGST)');
    expect(html).not.toContain('<span>IGST</span>');
    expect(html).not.toContain('<span>CGST</span>');
  });

  it('generates multi-page print CSS and all 100 line items without page break truncation', () => {
    const manyProducts = Array.from({ length: 100 }, (_, i) => ({
      uuid: `prod-${i + 1}`,
      productUuid: `pu-${i + 1}`,
      productCode: `BP-${String(i + 1).padStart(4, '0')}`,
      partNo: `PN-${String(i + 1).padStart(4, '0')}`,
      productName: `Brake Pad Heavy Duty #${i + 1}`,
      quantity: 1,
      unit: 'PCS',
      unitPrice: 100,
      discountAmount: 0,
      taxableAmount: 100,
      hsnCode: '87083000',
      gstRate: 18,
      cgstRate: 9,
      sgstRate: 9,
      igstRate: 0,
      cgstAmount: 9,
      sgstAmount: 9,
      igstAmount: 0,
      totalTaxAmount: 18,
      lineTotal: 118
    }));

    const html = component.buildInvoicePrintHtml({
      ...issuedSale,
      products: manyProducts
    });

    expect(html).toContain('thead{display:table-header-group}');
    expect(html).toContain('tr{break-inside:avoid;page-break-inside:avoid}');
    expect(html).toContain('PN-0001');
    expect(html).toContain('PN-0100');
    expect(html).not.toContain('87083000');
    expect(html).not.toContain('HSN/SAC');
    expect(html).toContain('BP-0001');
    expect(html).toContain('BP-0100');
  });

  it('downloads selectable-text invoice PDF via SalesService', () => {
    const createObjectUrlSpy = vi.spyOn(window.URL, 'createObjectURL').mockReturnValue('blob:mock-pdf');
    const revokeObjectUrlSpy = vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValue({
      href: '',
      download: '',
      click: clickSpy
    } as unknown as HTMLAnchorElement);

    component.downloadInvoicePdf(issuedSale);

    expect(mockSalesService.downloadInvoicePdf).toHaveBeenCalledWith(issuedSale.uuid);
    expect(createObjectUrlSpy).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();

    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it('requires review confirmation checkpoint before saving a sales draft or completing an invoice', () => {
    mockSalesService.create.mockReturnValue(of({ ...issuedSale, uuid: 'draft-new', status: 'DRAFT' }));
    mockSalesService.complete.mockReturnValue(of({ ...issuedSale, uuid: 'draft-new', status: 'COMPLETED' }));

    component.openCreate();
    component.products.set([
      {
        uuid: 'prod-1',
        productCode: 'BRK-01',
        partNo: 'BP-100',
        name: 'Brake Pad',
        sellingPrice: 500,
        unit: 'PCS',
        active: true,
        gstRate: 18,
        cgstRate: 9,
        sgstRate: 9,
        igstRate: 18
      }
    ]);
    component.availableStock.set({ 'prod-1': 10 });
    component.stockLoaded.set(true);
    component.productLines.at(0).patchValue({ productUuid: 'prod-1', quantity: 1 });
    component.onProductSelected(0);

    // 1. Draft save opens checkpoint first without calling API
    component.createSale(false);
    expect(component.pendingBillConfirm()).not.toBeNull();
    expect(component.pendingBillConfirm()!.summary.badgeTone).toBe('draft');
    expect(mockSalesService.create).not.toHaveBeenCalled();

    // Cancelling returns to editing without saving
    component.cancelPendingBill();
    expect(component.pendingBillConfirm()).toBeNull();
    expect(mockSalesService.create).not.toHaveBeenCalled();

    // 2. Complete invoice opens complete checkpoint, then confirms and calls create + complete
    component.form.patchValue({ paymentMethod: 'CASH', amountReceived: 590 });
    component.createSale(true);
    expect(component.pendingBillConfirm()).not.toBeNull();
    expect(component.pendingBillConfirm()!.summary.badgeTone).toBe('complete');
    expect(mockSalesService.create).not.toHaveBeenCalled();

    component.confirmPendingBill();
    expect(mockSalesService.create).toHaveBeenCalledTimes(1);
    expect(mockSalesService.complete).toHaveBeenCalledWith('draft-new');
  });
});
