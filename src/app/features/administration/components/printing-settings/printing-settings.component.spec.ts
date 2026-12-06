import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { PrintManagerService } from '../../../../core/printing/services/print-manager.service';
import { PrintingConfigService } from '../../../../core/printing/services/printing-config.service';
import { PrintingSettingsComponent } from './printing-settings.component';

describe('PrintingSettingsComponent', () => {
  let component: PrintingSettingsComponent;
  let fixture: ComponentFixture<PrintingSettingsComponent>;

  const mockConfigService = {
    getWorkstationId: vi.fn().mockReturnValue('ws-test'),
    listPrinters: vi.fn().mockReturnValue(of([
      {
        id: 1,
        uuid: 'p-1',
        printerName: 'Counter Thermal',
        systemPrinterName: 'EPSON-TM-T82',
        printerCategory: 'THERMAL',
        connectionType: 'OS_INSTALLED',
        connectionConfig: {},
        protocol: 'OS_DRIVER',
        isDefault: true,
        isEnabled: true,
        assignedDocumentCount: 2,
        lastDetectedAt: '2026-12-06T09:00:00Z'
      }
    ])),
    listProfiles: vi.fn().mockReturnValue(of([
      {
        id: 10,
        uuid: 'prof-10',
        profileName: 'Thermal 80mm Receipt',
        printerCategory: 'THERMAL',
        paperSize: 'RECEIPT_80MM',
        paperWidth: 80,
        paperHeight: 297,
        orientation: 'PORTRAIT',
        marginTop: 2,
        marginBottom: 4,
        marginLeft: 2,
        marginRight: 2,
        copies: 1,
        scale: 1,
        encoding: 'UTF-8',
        cutAfterPrint: true,
        drawerKick: false,
        isSystemDefault: true
      }
    ])),
    listMappings: vi.fn().mockReturnValue(of([
      {
        id: 100,
        uuid: 'map-100',
        documentType: 'SALES_INVOICE',
        printerDeviceId: 1,
        printerName: 'Counter Thermal',
        systemPrinterName: 'EPSON-TM-T82',
        printerEnabled: true,
        printProfileId: 10,
        profileName: 'Thermal 80mm Receipt',
        defaultCopies: 1,
        autoPrint: false,
        requirePreview: true,
        allowManualOverride: true,
        isEnabled: true
      }
    ])),
    listTemplates: vi.fn().mockReturnValue(of([])),
    listPrintJobs: vi.fn().mockReturnValue(of({ content: [], page: 0, size: 15, totalElements: 0, totalPages: 0, first: true, last: true })),
    createPrinter: vi.fn().mockReturnValue(of({})),
    setDefaultPrinter: vi.fn().mockReturnValue(of({}))
  };

  const mockPrintManager = {
    isElectron: vi.fn().mockReturnValue(false),
    discoverOsPrinters: vi.fn().mockResolvedValue([]),
    testPrint: vi.fn().mockResolvedValue({ success: true, status: 'DIALOG_OPENED', statusMessage: 'Print dialog opened' })
  };

  const mockAuth = {
    hasRole: vi.fn().mockReturnValue(true),
    hasPermission: vi.fn().mockReturnValue(true)
  };

  const mockToast = {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn()
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [PrintingSettingsComponent],
      providers: [
        { provide: PrintingConfigService, useValue: mockConfigService },
        { provide: PrintManagerService, useValue: mockPrintManager },
        { provide: AuthStateService, useValue: mockAuth },
        { provide: ToastService, useValue: mockToast }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(PrintingSettingsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders registered printers and switches between printing sub-tabs', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Counter Thermal');
    expect(text).toContain('EPSON-TM-T82');

    component.subTab.set('mappings');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Sales Invoice');
  });

  it('dispatches safe test print without creating business transactions', async () => {
    await component.testPrinter(component.printers()[0]);
    expect(mockPrintManager.testPrint).toHaveBeenCalledTimes(1);
    expect(mockConfigService.listPrintJobs).toHaveBeenCalled();
  });
});
