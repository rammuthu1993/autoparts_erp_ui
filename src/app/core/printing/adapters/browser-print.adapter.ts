import { Injectable } from '@angular/core';
import { PrintDispatchResult } from '../models/printing.model';

@Injectable({ providedIn: 'root' })
export class BrowserPrintAdapter {
  async printHtml(html: string): Promise<PrintDispatchResult> {
    if (typeof document === 'undefined') {
      return {
        success: false,
        status: 'FAILED',
        statusMessage: 'Browser print unavailable',
        errorMessage: 'Document environment is not available.'
      };
    }

    return new Promise<PrintDispatchResult>((resolve) => {
      const iframe = document.createElement('iframe');
      // Give the frame a real offscreen layout box so Chromium snapshots the full page instead of a 0x0 blank page.
      iframe.style.position = 'fixed';
      iframe.style.left = '-10000px';
      iframe.style.top = '0';
      iframe.style.width = '1000px';
      iframe.style.height = '1200px';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';
      iframe.style.border = '0';
      iframe.setAttribute('aria-hidden', 'true');

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        iframe.remove();
      };

      const triggerPrint = () => {
        try {
          const win = iframe.contentWindow;
          if (!win) {
            cleanup();
            resolve({
              success: false,
              status: 'FAILED',
              statusMessage: 'Print failed',
              errorMessage: 'Unable to access browser print frame.'
            });
            return;
          }

          win.onafterprint = () => cleanup();
          setTimeout(cleanup, 60_000);

          setTimeout(() => {
            try {
              win.focus();
              win.print();
              resolve({
                success: true,
                status: 'DIALOG_OPENED',
                statusMessage: 'Print dialog opened'
              });
            } catch (err: any) {
              cleanup();
              resolve({
                success: false,
                status: 'FAILED',
                statusMessage: 'Browser print failed',
                errorMessage: err?.message || 'Browser print dialog could not be opened.'
              });
            }
          }, 120);
        } catch (err: any) {
          cleanup();
          resolve({
            success: false,
            status: 'FAILED',
            statusMessage: 'Browser print failed',
            errorMessage: err?.message || 'Browser print dialog could not be opened.'
          });
        }
      };

      document.body.appendChild(iframe);
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (doc) {
        doc.open();
        doc.write(html);
        doc.close();
        triggerPrint();
      } else {
        iframe.onload = triggerPrint;
        iframe.srcdoc = html;
      }
    });
  }
}
