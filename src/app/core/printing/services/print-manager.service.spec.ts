import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ToastService } from '../../notifications/toast.service';
import { BrowserPrintAdapter } from '../adapters/browser-print.adapter';
import { ElectronPrintAdapter } from '../adapters/electron-print.adapter';
import { buildEscPosBase64, buildTsplCommand, buildZplCommand, wrapHtmlWithPrintProfile } from '../adapters/protocol-formatters';
import { DocumentPrintMapping, PrintProfile, PrinterDevice } from '../models/printing.model';
import { PrintManagerService } from './print-manager.service';
import { PrintingConfigService } from './printing-config.service';

describe('PrintManagerService & Protocol Formatters', () => {
  let service: PrintManagerService;

  const mockThermalPrinter: PrinterDevice = {
    id: 1,
    uuid: 'p-1',
    printerName: 'POS Printer 1',
    systemPrinterName: 'EPSON-TM-T82',
    printerCategory: 'THERMAL',
    connectionType: 'OS_INSTALLED',
    connectionConfig: {},
    protocol: 'OS_DRIVER',
    isDefault: true,
    isEnabled: true,
    assignedDocumentCount: 1
  };

  const mockLaserPrinter: PrinterDevice = {
    id: 2,
    uuid: 'p-2',
    printerName: 'Office Laser',
    systemPrinterName: 'HP-LaserJet',
    printerCategory: 'LASER',
    connectionType: 'OS_INSTALLED',
    connectionConfig: {},
    protocol: 'OS_DRIVER',
    isDefault: false,
    isEnabled: true,
    assignedDocumentCount: 1
  };

  const mockThermalProfile: PrintProfile = {
    id: 10,
    uuid: 'prof-10',
    profileName: 'Thermal 80mm',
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
    drawerKick: true,
    isSystemDefault: true
  };

  const mockMapping: DocumentPrintMapping = {
    id: 100,
    uuid: 'map-100',
    documentType: 'SALES_INVOICE',
    printerDeviceId: 1,
    printerName: 'POS Printer 1',
    systemPrinterName: 'EPSON-TM-T82',
    printerEnabled: true,
    printProfileId: 10,
    profileName: 'Thermal 80mm',
    defaultCopies: 1,
    autoPrint: true,
    requirePreview: false,
    allowManualOverride: false,
    isEnabled: true
  };

  const mockConfigService = {
    listPrinters: vi.fn(),
    listProfiles: vi.fn(),
    listMappings: vi.fn(),
    listTemplates: vi.fn(),
    recordPrintJob: vi.fn()
  };

  const mockBrowserAdapter = {
    printHtml: vi.fn()
  };

  const mockElectronAdapter = {
    isElectron: vi.fn(),
    discoverPrinters: vi.fn(),
    print: vi.fn()
  };

  const mockToast = {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn()
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfigService.listPrinters.mockReturnValue(of([mockThermalPrinter, mockLaserPrinter]));
    mockConfigService.listProfiles.mockReturnValue(of([mockThermalProfile]));
    mockConfigService.listMappings.mockReturnValue(of([mockMapping]));
    mockConfigService.listTemplates.mockReturnValue(of([]));
    mockConfigService.recordPrintJob.mockReturnValue(of({}));
    mockElectronAdapter.isElectron.mockReturnValue(false);
    mockElectronAdapter.discoverPrinters.mockResolvedValue([]);
    mockBrowserAdapter.printHtml.mockResolvedValue({
      success: true,
      status: 'DIALOG_OPENED',
      statusMessage: 'Print dialog opened'
    });

    TestBed.configureTestingModule({
      providers: [
        PrintManagerService,
        { provide: PrintingConfigService, useValue: mockConfigService },
        { provide: BrowserPrintAdapter, useValue: mockBrowserAdapter },
        { provide: ElectronPrintAdapter, useValue: mockElectronAdapter },
        { provide: ToastService, useValue: mockToast }
      ]
    });

    service = TestBed.inject(PrintManagerService);
  });

  it('automatically prints via BrowserPrintAdapter when autoPrint is enabled and preview is off', async () => {
    const result = await service.print({
      documentType: 'SALES_INVOICE',
      documentId: 'sale-1',
      documentNumber: 'INV-1001',
      documentTitle: 'Tax Invoice INV-1001',
      htmlContent: '<div>Invoice Body</div>'
    });

    expect(result.success).toBe(true);
    expect(result.status).toBe('DIALOG_OPENED');
    expect(mockBrowserAdapter.printHtml).toHaveBeenCalledTimes(1);
    expect(mockConfigService.recordPrintJob).toHaveBeenCalledWith(
      expect.objectContaining({
        documentType: 'SALES_INVOICE',
        documentNumber: 'INV-1001',
        executionEnvironment: 'BROWSER',
        status: 'DIALOG_OPENED'
      })
    );
  });

  it('does not fall back from a thermal receipt to an unrelated laser printer', async () => {
    mockElectronAdapter.isElectron.mockReturnValue(true);
    mockElectronAdapter.discoverPrinters.mockResolvedValue([
      { name: 'HP-LaserJet', displayName: 'HP-LaserJet', description: '', status: 0, isDefault: false }
    ]);

    const printPromise = service.print({
      documentType: 'SALES_INVOICE',
      documentId: 'sale-2',
      documentNumber: 'INV-1002',
      documentTitle: 'Tax Invoice INV-1002',
      htmlContent: '<div>Invoice</div>'
    });

    await vi.waitFor(() => {
      expect(service.dialogState()).not.toBeNull();
    });

    const state = service.dialogState()!;
    expect(state.unavailableWarning).toContain("POS Printer 1");
    expect(state.selectedPrinterId).toBeNull(); // Cross-category fallback is prohibited

    service.cancelDialog();
    const res = await printPromise;
    expect(res.status).toBe('CANCELLED');
  });

  it('dispatches via ElectronPrintAdapter and records FAILED status on print error', async () => {
    mockElectronAdapter.isElectron.mockReturnValue(true);
    mockElectronAdapter.discoverPrinters.mockResolvedValue([
      { name: 'EPSON-TM-T82', displayName: 'EPSON-TM-T82', description: '', status: 0, isDefault: true }
    ]);
    mockElectronAdapter.print.mockResolvedValue({
      success: false,
      status: 'FAILED',
      statusMessage: 'Print failed',
      errorMessage: 'Paper jam'
    });

    const result = await service.print({
      documentType: 'SALES_INVOICE',
      documentId: 'sale-3',
      documentNumber: 'INV-1003',
      documentTitle: 'Tax Invoice INV-1003',
      htmlContent: '<div>Invoice</div>'
    });

    expect(result.success).toBe(false);
    expect(result.status).toBe('FAILED');
    expect(mockToast.error).toHaveBeenCalledWith('Paper jam');
    expect(mockConfigService.recordPrintJob).toHaveBeenCalledWith(
      expect.objectContaining({
        executionEnvironment: 'ELECTRON',
        status: 'FAILED',
        errorMessage: 'Paper jam'
      })
    );
  });

  it('formats ESC/POS, ZPL, TSPL, and Thermal CSS layouts properly', () => {
    const escBase64 = buildEscPosBase64(['Autoparts ERP', 'INV-100'], { cutAfterPrint: true, drawerKick: true, copies: 1 });
    expect(escBase64.length).toBeGreaterThan(10);

    const zpl = buildZplCommand(
      { productName: 'Brake Pad', productCode: 'BP-100', partNumber: 'PN-99', barcodeValue: '123456', sellingPrice: 450 },
      mockThermalProfile
    );
    expect(zpl).toContain('^XA');
    expect(zpl).toContain('^BCN');
    expect(zpl).toContain('^XZ');

    const tspl = buildTsplCommand(
      { productName: 'Brake Pad', productCode: 'BP-100', barcodeValue: '123456', sellingPrice: 450 },
      mockThermalProfile
    );
    expect(tspl).toContain('BARCODE');
    expect(tspl).toContain('PRINT 1,1');

    const html = wrapHtmlWithPrintProfile('<div>Receipt</div>', 'INV-100', mockThermalProfile);
    expect(html).toContain('@page { size: 80mm 297mm;');
    expect(html).toContain('Courier New');
    expect(html).toContain('table-layout: fixed');
  });
});
