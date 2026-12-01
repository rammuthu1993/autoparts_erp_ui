import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import { ReportsPageComponent } from './reports-page.component';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { API_BASE_URL } from '../../../../core/http/api/api-config';

describe('ReportsPageComponent - Exports', () => {
  let fixture: ComponentFixture<ReportsPageComponent>;
  let component: ReportsPageComponent;
  let httpMock: HttpTestingController;

  const mockAuth = {
    hasPermission: vi.fn(() => true),
    hasRole: vi.fn(() => true)
  };
  const mockToast = {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [ReportsPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ReportsPageComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    httpMock.match(r => r.url.startsWith(`${API_BASE_URL}/api/v1/reports/dashboard`)).forEach(r =>
      r.flush({
        sales: { invoiceTotal: 3482, invoiceCount: 5, collectionTotal: 850, invoiceOutstandingAmount: 2632, cashCollections: 500, upiCollections: 350, cardCollections: 0, bankCollections: 0, creditCollections: 2632 },
        purchases: { purchaseTotal: 1000, purchaseCount: 2, paymentTotal: 400, cashPayments: 400, upiPayments: 0, cardPayments: 0, bankPayments: 0 },
        expenses: { expenseTotal: 150, expenseCount: 1 }
      })
    );
    httpMock.match(r => r.url.startsWith(`${API_BASE_URL}/api/v1/reports/trends`)).forEach(r =>
      r.flush({
        fromDate: component.fromDate(),
        toDate: component.toDate(),
        groupBy: component.trendGroupBy(),
        points: [
          { periodStart: '2026-12-01', salesRevenue: 3482, invoiceCount: 5, averageInvoiceValue: 696.4, collections: 850, refunds: 0, purchaseValue: 1000, purchaseCount: 2, supplierPayments: 400, expenses: 150, netCashflow: 300 }
        ]
      })
    );
  });

  it('builds industry-standard multi-sheet overview export including trends and payment channels', () => {
    const sheets = component.buildExportSheets('overview', component.overview());
    expect(sheets.map(s => s.name)).toEqual([
      'Executive Summary',
      'Trend Series',
      'Collections By Method',
      'Purchases & Expenses'
    ]);
    const summary = sheets[0].rows;
    expect(summary.some(r => r['Metric'] === 'Completed Sales Total (INR)' && r['Value'] === 3482)).toBe(true);
    expect(summary.some(r => r['Metric'] === 'Net Payment Movement (INR)' && r['Value'] === 300)).toBe(true);
    expect(sheets[1].rows[0]['Sales Value (INR)']).toBe(3482);
    expect(sheets[2].rows.some(r => r['Payment Method'] === 'UPI' && r['Collected Amount (INR)'] === 350)).toBe(true);
  });

  it('builds structured sheets for inventory analytics including ABC/XYZ distribution', () => {
    const sheets = component.buildExportSheets('inventory', {
      valuationNotice: 'Recorded movement basis',
      products: [
        { productCode: 'BRK-01', productName: 'Brake Pad', category: 'Brakes', unit: 'PCS', onHandQuantity: 20, unitsSold: 10, salesRevenue: 5000, abcClass: 'A', xyzClass: 'X', movementClass: 'FAST', lastSaleDate: '2026-12-01' }
      ]
    });
    expect(sheets.map(s => s.name)).toEqual([
      'Summary',
      'Inventory Analytics',
      'ABC Distribution',
      'XYZ Distribution'
    ]);
    expect(sheets[1].rows[0]['Product Code']).toBe('BRK-01');
    expect(sheets[2].rows[0]).toEqual({ 'ABC Class': 'A', 'Product Count': 1 });
  });
});
