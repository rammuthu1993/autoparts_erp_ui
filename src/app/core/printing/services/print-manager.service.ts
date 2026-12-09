import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { ToastService } from '../../notifications/toast.service';
import { BrowserPrintAdapter } from '../adapters/browser-print.adapter';
import { ElectronPrintAdapter } from '../adapters/electron-print.adapter';
import { wrapHtmlWithPrintProfile } from '../adapters/protocol-formatters';
import {
  DOCUMENT_TYPE_LABELS,
  DocumentPrintMapping,
  OsDetectedPrinter,
  PrintDispatchResult,
  PrintDocumentRequest,
  PrintProfile,
  PrintTemplate,
  PrinterDevice
} from '../models/printing.model';
import { PrintingConfigService } from './printing-config.service';

export interface PrintDialogState {
  request: PrintDocumentRequest;
  printers: PrinterDevice[];
  profiles: PrintProfile[];
  templates: PrintTemplate[];
  osPrinters: OsDetectedPrinter[];
  selectedPrinterId: number | null;
  selectedProfileId: number;
  copies: number;
  orientation: 'PORTRAIT' | 'LANDSCAPE';
  unavailableWarning: string | null;
  resolve: (result: PrintDispatchResult) => void;
}

const FALLBACK_PROFILE: PrintProfile = {
  id: 0,
  uuid: 'fallback-a4',
  profileName: 'A4 Standard Fallback',
  printerCategory: 'LASER',
  paperSize: 'A4',
  paperWidth: 210,
  paperHeight: 297,
  orientation: 'PORTRAIT',
  marginTop: 10,
  marginBottom: 10,
  marginLeft: 10,
  marginRight: 10,
  copies: 1,
  scale: 1,
  encoding: 'UTF-8',
  cutAfterPrint: false,
  drawerKick: false,
  barcodeFormat: 'CODE_128',
  isSystemDefault: true
};

@Injectable({ providedIn: 'root' })
export class PrintManagerService {
  private readonly configService = inject(PrintingConfigService);
  private readonly browserAdapter = inject(BrowserPrintAdapter);
  private readonly electronAdapter = inject(ElectronPrintAdapter);
  private readonly toast = inject(ToastService);

  readonly dialogState = signal<PrintDialogState | null>(null);
  readonly printingInProgress = signal(false);

  isElectron(): boolean {
    return this.electronAdapter.isElectron();
  }

  async discoverOsPrinters(): Promise<OsDetectedPrinter[]> {
    return this.electronAdapter.discoverPrinters();
  }

  async print(request: PrintDocumentRequest): Promise<PrintDispatchResult> {
    const [printers, profiles, mappings, templates, osPrinters] = await Promise.all([
      firstValueFrom(this.configService.listPrinters().pipe(catchError(() => of([] as PrinterDevice[])))),
      firstValueFrom(this.configService.listProfiles().pipe(catchError(() => of([] as PrintProfile[])))),
      firstValueFrom(this.configService.listMappings().pipe(catchError(() => of([] as DocumentPrintMapping[])))),
      firstValueFrom(this.configService.listTemplates().pipe(catchError(() => of([] as PrintTemplate[])))),
      this.electronAdapter.discoverPrinters()
    ]);

    const mapping = mappings.find(m => m.documentType === request.documentType && m.isEnabled) ?? null;
    const enabledPrinters = printers.filter(p => p.isEnabled);
    const resolvedProfile =
      (mapping ? profiles.find(p => p.id === mapping.printProfileId) : undefined)
      ?? profiles.find(p => p.isSystemDefault)
      ?? profiles[0]
      ?? FALLBACK_PROFILE;

    // Never route a document to an unrelated printer category (for example, an A4
    // office printer for a thermal receipt). Resolve an appropriate category first.
    const expectedCategory = resolvedProfile.printerCategory;
    const categoryPrinters = enabledPrinters.filter(p => p.printerCategory === expectedCategory);
    const mappedCandidate = mapping?.printerDeviceId
      ? printers.find(p => p.id === mapping.printerDeviceId) ?? null
      : null;
    let mappedPrinter: PrinterDevice | null = mappedCandidate
      ?? categoryPrinters.find(p => p.isDefault)
      ?? categoryPrinters[0]
      ?? null;

    let unavailableWarning = this.checkPrinterAvailability(mappedPrinter, osPrinters);
    if (mappedPrinter && mappedPrinter.printerCategory !== expectedCategory) {
      unavailableWarning = `The mapped printer '${mappedPrinter.printerName}' does not match the '${expectedCategory}' print profile. Correct the document mapping in Settings.`;
      mappedPrinter = null;
    }
    if (unavailableWarning && mappedPrinter) {
      const compatible = categoryPrinters.find(
        p => p.id !== mappedPrinter?.id && !this.checkPrinterAvailability(p, osPrinters)
      ) ?? null;
      mappedPrinter = compatible;
    }

    const copies = mapping?.defaultCopies ?? resolvedProfile.copies ?? 1;

    const shouldShowDialog = Boolean(
      request.forceDialog
      || unavailableWarning
      || (mapping ? (mapping.requirePreview || (mapping.allowManualOverride && !mapping.autoPrint)) : true)
    );

    if (!shouldShowDialog) {
      return this.executePrint(
        request,
        mappedPrinter,
        resolvedProfile,
        templates,
        copies,
        resolvedProfile.orientation,
        Boolean(request.silent ?? mapping?.autoPrint)
      );
    }

    return new Promise<PrintDispatchResult>((resolve) => {
      this.dialogState.set({
        request,
        printers: enabledPrinters,
        profiles: profiles.length ? profiles : [FALLBACK_PROFILE],
        templates,
        osPrinters,
        selectedPrinterId: mappedPrinter?.id ?? null,
        selectedProfileId: resolvedProfile.id,
        copies,
        orientation: resolvedProfile.orientation,
        unavailableWarning,
        resolve
      });
    });
  }

  async confirmDialogPrint(
    printerId: number | null,
    profileId: number,
    copies: number,
    orientation: 'PORTRAIT' | 'LANDSCAPE',
    formatId?: string | null
  ): Promise<void> {
    const state = this.dialogState();
    if (!state) return;

    const chosenFormat = formatId && state.request.formatOptions?.length
      ? state.request.formatOptions.find(opt => opt.id === formatId)
      : state.request.formatOptions?.find(opt => opt.id === state.request.selectedFormatId);
    const effectiveRequest: PrintDocumentRequest = chosenFormat
      ? {
          ...state.request,
          htmlContent: chosenFormat.htmlContent,
          documentNumber: chosenFormat.documentNumber ?? state.request.documentNumber,
          documentTitle: chosenFormat.documentTitle ?? state.request.documentTitle,
          receiptLines: chosenFormat.receiptLines ?? state.request.receiptLines
        }
      : state.request;

    const printer = printerId ? (state.printers.find(p => p.id === printerId) ?? null) : null;
    const profile = state.profiles.find(p => p.id === profileId) ?? state.profiles[0] ?? FALLBACK_PROFILE;

    const warning = printer && printer.printerCategory !== profile.printerCategory
      ? `Selected printer '${printer.printerName}' is ${printer.printerCategory}, but the selected profile requires ${profile.printerCategory}. Choose a matching printer or profile.`
      : this.checkPrinterAvailability(printer, state.osPrinters);
    if (warning) {
      this.dialogState.set({ ...state, unavailableWarning: warning });
      this.toast.error(warning);
      return;
    }

    this.printingInProgress.set(true);
    try {
      const result = await this.executePrint(
        effectiveRequest,
        printer,
        { ...profile, orientation, copies },
        state.templates,
        copies,
        orientation,
        Boolean(state.request.silent)
      );
      if (result.success) {
        this.dialogState.set(null);
        state.resolve(result);
      } else {
        this.dialogState.set({
          ...state,
          unavailableWarning: result.errorMessage || 'Printing failed. Select another printer or retry.'
        });
      }
    } finally {
      this.printingInProgress.set(false);
    }
  }

  cancelDialog(): void {
    const state = this.dialogState();
    if (!state) return;
    this.dialogState.set(null);
    state.resolve({
      success: false,
      status: 'CANCELLED',
      statusMessage: 'Print cancelled'
    });
  }

  buildPreviewHtml(
    request: PrintDocumentRequest,
    profile: PrintProfile,
    templates: PrintTemplate[]
  ): string {
    const template = templates.find(t => t.documentType === request.documentType && t.isDefault && t.isEnabled)
      ?? templates.find(t => t.documentType === request.documentType && t.isEnabled);

    const rawBody = request.renderHtml
      ? request.renderHtml(profile, template)
      : (request.htmlContent || `<div style="padding:12px"><h3>${request.documentTitle}</h3><p>${request.documentNumber ?? ''}</p></div>`);

    // If caller already supplied a complete <!DOCTYPE html> document, inject profile @page overrides cleanly.
    if (/<!doctype html/i.test(rawBody)) {
      return this.injectProfilePageRule(rawBody, profile);
    }
    return wrapHtmlWithPrintProfile(rawBody, request.documentTitle, profile);
  }

  async testPrint(printer: PrinterDevice, profile?: PrintProfile): Promise<PrintDispatchResult> {
    const safeProfile = profile ?? FALLBACK_PROFILE;
    const now = new Date().toLocaleString();
    const html = `
      <div style="padding:12px;border:1px dashed #94a3b8;border-radius:6px;">
        <h2 style="margin:0 0 6px;">Autoparts ERP — Safe Test Print</h2>
        <p style="margin:2px 0;"><strong>Printer:</strong> ${printer.printerName} (${printer.systemPrinterName})</p>
        <p style="margin:2px 0;"><strong>Category:</strong> ${printer.printerCategory} | <strong>Protocol:</strong> ${printer.protocol}</p>
        <p style="margin:2px 0;"><strong>Profile:</strong> ${safeProfile.profileName} (${safeProfile.paperSize})</p>
        <p style="margin:2px 0;"><strong>Timestamp:</strong> ${now}</p>
        <p style="margin:8px 0 0;font-size:11px;color:#475569;">No invoice, sale, purchase, or inventory transaction was created.</p>
      </div>
    `;

    const request: PrintDocumentRequest = {
      documentType: 'TEST_PRINT',
      documentNumber: `TEST-${Date.now()}`,
      documentTitle: `Test Print - ${printer.printerName}`,
      htmlContent: html,
      receiptLines: [
        'AUTOPARTS ERP TEST PRINT',
        `Printer: ${printer.printerName}`,
        `Category: ${printer.printerCategory}`,
        `Time: ${now}`,
        'No business transaction created.'
      ],
      forceDialog: false,
      silent: this.isElectron() && printer.connectionType !== 'BROWSER_DIALOG'
    };

    return this.executePrint(request, printer, safeProfile, [], 1, safeProfile.orientation, Boolean(request.silent));
  }

  private async executePrint(
    request: PrintDocumentRequest,
    printer: PrinterDevice | null,
    profile: PrintProfile,
    templates: PrintTemplate[],
    copies: number,
    orientation: 'PORTRAIT' | 'LANDSCAPE',
    silent: boolean
  ): Promise<PrintDispatchResult> {
    const effectiveProfile: PrintProfile = { ...profile, copies, orientation };
    const html = this.buildPreviewHtml(request, effectiveProfile, templates);
    const env = this.isElectron() ? 'ELECTRON' : 'BROWSER';

    let result: PrintDispatchResult;
    if (this.isElectron()) {
      result = await this.electronAdapter.print(html, printer, effectiveProfile, request, copies, silent);
    } else {
      result = await this.browserAdapter.printHtml(html);
    }

    // Record job history without blocking or disrupting active billing state.
    this.configService.recordPrintJob({
      documentType: request.documentType,
      documentId: request.documentId ?? null,
      documentNumber: request.documentNumber ?? null,
      printerDeviceId: printer?.id ?? null,
      printerNameSnapshot: printer?.printerName ?? (env === 'BROWSER' ? 'Browser Print Dialog' : 'OS Default'),
      printProfileId: effectiveProfile.id > 0 ? effectiveProfile.id : null,
      profileNameSnapshot: effectiveProfile.profileName,
      copies,
      executionEnvironment: env,
      status: result.status,
      errorMessage: result.errorMessage ?? null
    }).pipe(catchError(() => of(null))).subscribe();

    if (result.success) {
      if (result.status !== 'DIALOG_OPENED') {
        this.toast.success(`${DOCUMENT_TYPE_LABELS[request.documentType] ?? request.documentTitle}: ${result.statusMessage}`);
      }
    } else if (result.status !== 'CANCELLED') {
      this.toast.error(result.errorMessage || result.statusMessage);
    }

    return result;
  }

  private checkPrinterAvailability(
    printer: PrinterDevice | null,
    osPrinters: OsDetectedPrinter[]
  ): string | null {
    if (!printer) {
      return null;
    }
    if (!printer.isEnabled) {
      return `Configured printer '${printer.printerName}' is disabled. Select another printer or enable it in Settings.`;
    }
    if (this.isElectron() && (printer.connectionType === 'OS_INSTALLED' || printer.connectionType === 'USB_DRIVER')) {
      const match = osPrinters.find(
        os => os.name.toLowerCase() === printer.systemPrinterName.toLowerCase()
          || os.displayName.toLowerCase() === printer.systemPrinterName.toLowerCase()
      );
      if (!match) {
        return `Configured printer '${printer.printerName}' is unavailable on this workstation. Select another printer or retry.`;
      }
      // On Windows/CUPS, status 0 typically indicates idle/ready; non-zero offline/error flags may vary.
      if (typeof match.status === 'number' && (match.status & 0x00000080) !== 0) {
        return `Configured printer '${printer.printerName}' appears offline. Select another printer or retry.`;
      }
    }
    return null;
  }

  private injectProfilePageRule(html: string, profile: PrintProfile): string {
    if (html.includes('data-thermal-80mm="true"')) {
      const printableWidthMm = Math.max(40, Number(profile.paperWidth || 80) - Number(profile.marginLeft || 2) - Number(profile.marginRight || 2));
      const thermalStyle = `<style>
        @page {
          size: ${profile.paperWidth || 80}mm auto;
          margin: ${profile.marginTop}mm ${profile.marginRight}mm ${profile.marginBottom}mm ${profile.marginLeft}mm;
        }
        html, body {
          width: ${printableWidthMm}mm !important;
          max-width: ${printableWidthMm}mm !important;
          zoom: ${profile.scale || 1};
        }
      </style>`;
      return html.includes('</head>') ? html.replace('</head>', `${thermalStyle}</head>`) : `${thermalStyle}${html}`;
    }
    const isThermal = profile.printerCategory === 'THERMAL'
      || profile.paperSize === 'RECEIPT_58MM'
      || profile.paperSize === 'RECEIPT_80MM';
    const isLabel = profile.printerCategory === 'BARCODE_LABEL'
      || profile.paperSize.startsWith('LABEL_');
    const pageSize = isThermal || isLabel || profile.paperSize === 'CUSTOM'
      ? `${profile.paperWidth}mm ${profile.paperHeight}mm`
      : `${profile.paperSize.toLowerCase()} ${profile.orientation.toLowerCase()}`;
    const pageNumberCss = isThermal || isLabel
      ? ''
      : '@bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 9px; color: #64748b; }';
    const thermalLayoutCss = isThermal ? `
      html, body { width: ${profile.paperWidth}mm !important; max-width: ${profile.paperWidth}mm !important; min-width: 0 !important; margin: 0 !important; padding: 0 !important; overflow-wrap: anywhere; }
      body { zoom: 1 !important; font-size: ${profile.paperWidth <= 60 ? '8px' : '9px'} !important; line-height: 1.25 !important; }
      .copy { width: 100% !important; max-width: 100% !important; min-width: 0 !important; margin: 0 !important; padding: 1.5mm !important; border: 0 !important; page-break-after: auto !important; break-after: auto !important; }
      .doc-header { display: block !important; padding-bottom: 4px !important; }
      .seller-brand { gap: 4px !important; }
      .seller-logo { max-width: 24px !important; max-height: 24px !important; }
      .seller-name { font-size: 11px !important; }
      .seller-meta, .meta-row { font-size: 8px !important; }
      .doc-title-box { min-width: 0 !important; text-align: left !important; margin-top: 4px !important; }
      .doc-title { font-size: 11px !important; }
      .warning-banner { padding: 4px !important; font-size: 8px !important; }
      .meta-grid { display: block !important; margin: 5px 0 !important; }
      .meta-card { padding: 4px !important; margin-bottom: 4px !important; }
      .meta-card-title { font-size: 8px !important; }
      table { width: 100% !important; table-layout: fixed !important; font-size: 8px !important; margin: 5px 0 !important; }
      th, td { padding: 2px 1px !important; font-size: 8px !important; white-space: normal !important; overflow-wrap: anywhere !important; }
      th:nth-child(2), td:nth-child(2), th:nth-child(6), td:nth-child(6), th:nth-child(7), td:nth-child(7), th:nth-child(8), td:nth-child(8), th:nth-child(9), td:nth-child(9) { display: none !important; }
      ${profile.paperWidth <= 60 ? 'th:first-child, td:first-child, th:nth-child(5), td:nth-child(5) { display:none !important; }' : ''}
      .amount-words, .payment-summary, .totals, .terms, .sign { font-size: 8px !important; padding: 4px !important; margin-top: 5px !important; }
      .totals-summary-block { display: block !important; margin-top: 5px !important; }
      .payment-summary, .totals { width: 100% !important; margin: 4px 0 !important; }
      .grand { font-size: 10px !important; }
      .terms, .sign { break-inside: auto !important; page-break-inside: auto !important; }
      .sign { display: block !important; margin-top: 10px !important; }
      .sign span { display: block !important; width: 100% !important; margin-top: 12px !important; }
    ` : '';
    const labelLayoutCss = isLabel ? `
      html, body { width: ${profile.labelWidth ?? profile.paperWidth}mm !important; height: ${profile.labelHeight ?? profile.paperHeight}mm !important; min-width: 0 !important; max-width: ${profile.labelWidth ?? profile.paperWidth}mm !important; max-height: ${profile.labelHeight ?? profile.paperHeight}mm !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; }
      .print-profile-root { width: 100% !important; height: 100% !important; max-height: 100% !important; overflow: hidden !important; break-inside: avoid !important; page-break-inside: avoid !important; }
      .print-profile-root > * { max-width: 100% !important; max-height: 100% !important; box-sizing: border-box !important; }
      img { display: block !important; width: auto !important; max-width: 90% !important; max-height: ${Math.max(8, (profile.labelHeight ?? profile.paperHeight) - 12)}mm !important; object-fit: contain !important; margin: 1mm auto !important; }
      @page { size: ${profile.labelWidth ?? profile.paperWidth}mm ${profile.labelHeight ?? profile.paperHeight}mm; margin: 0 !important; }
    ` : '';
    const styleTag = `<style>
      @page {
        size: ${pageSize};
        margin: ${isLabel ? '0' : `${profile.marginTop}mm ${profile.marginRight}mm ${profile.marginBottom}mm ${profile.marginLeft}mm`};
        ${pageNumberCss}
      }
      body { zoom: ${profile.scale || 1}; }
      * { box-sizing: border-box; }
      thead { display: table-header-group; }
      tfoot { display: table-row-group; }
      tr, .meta-grid, .totals-box, .summary-grid, .signature-block { break-inside: avoid; page-break-inside: avoid; }
      h1, h2, h3, .section-head { break-after: avoid; page-break-after: avoid; }
      ${thermalLayoutCss}
      ${labelLayoutCss}
    </style>`;
    return html.includes('</head>') ? html.replace('</head>', `${styleTag}</head>`) : `${styleTag}${html}`;
  }
}
