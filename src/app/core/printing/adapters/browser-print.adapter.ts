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

      const waitForPrintResources = async (doc: Document, win: Window): Promise<void> => {
        // Wait for web fonts and images before Chromium calculates physical page breaks.
        const fontSet = (doc as Document & { fonts?: FontFaceSet }).fonts;
        if (fontSet?.ready) {
          await Promise.race([
            fontSet.ready.catch(() => undefined),
            new Promise<void>(resolveFonts => setTimeout(resolveFonts, 5000))
          ]);
        }

        const images = Array.from(doc.images);
        if (images.length) {
          await Promise.race([
            Promise.all(images.map(image => {
              if (image.complete) return Promise.resolve();
              return new Promise<void>(resolveImage => {
                const finish = () => resolveImage();
                image.addEventListener('load', finish, { once: true });
                image.addEventListener('error', finish, { once: true });
              });
            })),
            new Promise<void>(resolveImages => setTimeout(resolveImages, 8000))
          ]);
        }

        // Force a layout read after resources settle, then allow one paint frame.
        void doc.documentElement.scrollHeight;
        await new Promise<void>(resolveFrame => {
          if (typeof win.requestAnimationFrame === 'function') {
            win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolveFrame()));
          } else {
            setTimeout(resolveFrame, 50);
          }
        });
      };

      const triggerPrint = async () => {
        try {
          const win = iframe.contentWindow;
          const printDocument = iframe.contentDocument;
          if (!win || !printDocument) {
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

          await waitForPrintResources(printDocument, win);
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
