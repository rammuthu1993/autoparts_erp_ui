import { Injectable } from '@angular/core';
import {
  DesktopPrintBridge,
  OsDetectedPrinter,
  PrintDispatchResult,
  PrintDocumentRequest,
  PrintProfile,
  PrinterDevice
} from '../models/printing.model';
import { buildEscPosBase64, buildTsplCommand, buildZplCommand } from './protocol-formatters';

declare global {
  interface Window {
    desktopInfo?: { isElectron: boolean; platform: string };
    desktopPrint?: DesktopPrintBridge;
  }
}

@Injectable({ providedIn: 'root' })
export class ElectronPrintAdapter {
  isElectron(): boolean {
    return typeof window !== 'undefined' && Boolean(window.desktopInfo?.isElectron && window.desktopPrint);
  }

  async discoverPrinters(): Promise<OsDetectedPrinter[]> {
    if (!this.isElectron() || !window.desktopPrint) {
      return [];
    }
    try {
      const printers = await window.desktopPrint.getPrinters();
      return Array.isArray(printers) ? printers : [];
    } catch {
      return [];
    }
  }

  async print(
    html: string,
    printer: PrinterDevice | null,
    profile: PrintProfile,
    request: PrintDocumentRequest,
    copies: number,
    silent: boolean
  ): Promise<PrintDispatchResult> {
    if (!this.isElectron() || !window.desktopPrint) {
      return {
        success: false,
        status: 'FAILED',
        statusMessage: 'Electron bridge unavailable',
        errorMessage: 'Desktop print bridge is not available in this environment.'
      };
    }

    // Raw TCP dispatch for configured NETWORK printers with ESC/POS, ZPL, or TSPL protocols.
    if (printer && printer.connectionType === 'NETWORK' && printer.protocol !== 'OS_DRIVER') {
      const host = String(printer.connectionConfig?.['host'] ?? '').trim();
      const port = Number(printer.connectionConfig?.['port'] ?? 9100);
      if (host) {
        const rawBase64 = this.buildRawPayloadBase64(printer.protocol, profile, request, copies);
        if (rawBase64) {
          const rawResult = await window.desktopPrint.printRaw({
            host,
            port,
            dataBase64: rawBase64,
            protocol: printer.protocol
          });
          return rawResult.success
            ? { success: true, status: 'SUBMITTED_TO_OS', statusMessage: `Sent ${printer.protocol} job to ${host}:${port}` }
            : { success: false, status: 'FAILED', statusMessage: 'Network print failed', errorMessage: rawResult.failureReason };
        }
      }
    }

    const pageSize = this.resolveElectronPageSize(profile);
    const result = await window.desktopPrint.printHtml({
      html,
      deviceName: printer?.systemPrinterName || undefined,
      silent: Boolean(silent && printer?.systemPrinterName),
      copies,
      landscape: profile.orientation === 'LANDSCAPE',
      pageSize,
      margins: { marginType: 'custom', top: profile.marginTop, bottom: profile.marginBottom, left: profile.marginLeft, right: profile.marginRight }
    });

    if (result.success) {
      return {
        success: true,
        status: silent && printer?.systemPrinterName ? 'COMPLETED' : 'SUBMITTED_TO_OS',
        statusMessage: silent && printer?.systemPrinterName
          ? `Printed to ${printer.printerName}`
          : 'Submitted to operating system print dialog'
      };
    }

    return {
      success: false,
      status: 'FAILED',
      statusMessage: 'Print failed',
      errorMessage: result.failureReason || 'Operating system rejected the print job.'
    };
  }

  private buildRawPayloadBase64(
    protocol: PrinterDevice['protocol'],
    profile: PrintProfile,
    request: PrintDocumentRequest,
    copies: number
  ): string | null {
    if (protocol === 'ESC_POS') {
      const lines = request.receiptLines?.length
        ? request.receiptLines
        : [request.documentTitle, request.documentNumber ? `Doc: ${request.documentNumber}` : ''];
      return buildEscPosBase64(lines, {
        cutAfterPrint: profile.cutAfterPrint,
        drawerKick: profile.drawerKick,
        copies
      });
    }
    if (protocol === 'ZPL' && request.labelData) {
      const zpl = buildZplCommand(request.labelData, { ...profile, copies });
      return btoa(zpl);
    }
    if (protocol === 'TSPL' && request.labelData) {
      const tspl = buildTsplCommand(request.labelData, { ...profile, copies });
      return btoa(tspl);
    }
    return null;
  }

  private resolveElectronPageSize(profile: PrintProfile): string | { width: number; height: number } {
    switch (profile.paperSize) {
      case 'A4':
      case 'A5':
      case 'LETTER':
      case 'LEGAL':
        return profile.paperSize === 'LETTER' ? 'Letter' : profile.paperSize === 'LEGAL' ? 'Legal' : profile.paperSize;
      default:
        // Electron expects microns for custom pageSize objects.
        return {
          width: Math.round(profile.paperWidth * 1000),
          height: Math.round(profile.paperHeight * 1000)
        };
    }
  }
}
