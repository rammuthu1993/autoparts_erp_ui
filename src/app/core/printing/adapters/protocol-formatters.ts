import { PrintDocumentRequest, PrintProfile } from '../models/printing.model';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildEscPosBase64(lines: string[], options: { cutAfterPrint?: boolean; drawerKick?: boolean; copies?: number }): string {
  const bytes: number[] = [0x1b, 0x40]; // ESC @ Initialize printer
  const copies = Math.max(1, Math.min(20, options.copies ?? 1));

  for (let c = 0; c < copies; c++) {
    for (const line of lines) {
      for (let i = 0; i < line.length; i++) {
        const code = line.charCodeAt(i);
        bytes.push(code <= 0x7f ? code : 0x3f);
      }
      bytes.push(0x0a); // LF
    }
    bytes.push(0x0a, 0x0a, 0x0a);
    if (options.cutAfterPrint) {
      bytes.push(0x1d, 0x56, 0x00); // GS V 0 Full cut
    }
  }
  if (options.drawerKick) {
    bytes.push(0x1b, 0x70, 0x00, 0x19, 0xfa); // ESC p 0
  }

  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}

export function buildZplCommand(
  label: NonNullable<PrintDocumentRequest['labelData']>,
  profile: PrintProfile
): string {
  const dpi = profile.dpi ?? 203;
  const dotsPerMm = dpi / 25.4;
  const widthDots = Math.round((profile.labelWidth ?? profile.paperWidth ?? 50) * dotsPerMm);
  const heightDots = Math.round((profile.labelHeight ?? profile.paperHeight ?? 25) * dotsPerMm);
  const copies = Math.max(1, Math.min(20, profile.copies ?? 1));
  const safeName = (label.productName || '').slice(0, 32);
  const safeCode = (label.productCode || label.barcodeValue || '').slice(0, 28);
  const priceLine = label.sellingPrice !== undefined ? `Rs.${label.sellingPrice.toFixed(2)}` : '';

  return [
    '^XA',
    `^PW${widthDots}`,
    `^LL${heightDots}`,
    '^LH10,10',
    `^FO12,12^A0N,22,22^FD${safeName}^FS`,
    `^FO12,38^A0N,18,18^FDCode: ${safeCode}${label.partNumber ? ' | PN: ' + label.partNumber : ''}^FS`,
    `^FO12,64^BY2,2,48^BCN,48,Y,N,N^FD${label.barcodeValue || safeCode}^FS`,
    priceLine ? `^FO12,132^A0N,20,20^FD${priceLine}^FS` : '',
    `^PQ${copies}`,
    '^XZ'
  ].filter(Boolean).join('\n');
}

export function buildTsplCommand(
  label: NonNullable<PrintDocumentRequest['labelData']>,
  profile: PrintProfile
): string {
  const widthMm = Math.round(profile.labelWidth ?? profile.paperWidth ?? 50);
  const heightMm = Math.round(profile.labelHeight ?? profile.paperHeight ?? 25);
  const gapMm = Math.round(profile.labelGap ?? 2);
  const copies = Math.max(1, Math.min(20, profile.copies ?? 1));
  const safeName = (label.productName || '').replaceAll('"', "'").slice(0, 32);
  const safeCode = (label.barcodeValue || label.productCode || '').replaceAll('"', "'");

  return [
    `SIZE ${widthMm} mm, ${heightMm} mm`,
    `GAP ${gapMm} mm, 0 mm`,
    'DIRECTION 1',
    'CLS',
    `TEXT 16,12,"2",0,1,1,"${safeName}"`,
    `BARCODE 16,44,"128",48,1,0,2,2,"${safeCode}"`,
    label.sellingPrice !== undefined ? `TEXT 16,112,"2",0,1,1,"Rs.${label.sellingPrice.toFixed(2)}"` : '',
    `PRINT ${copies},1`
  ].filter(Boolean).join('\n');
}

export function wrapHtmlWithPrintProfile(bodyHtml: string, title: string, profile: PrintProfile): string {
  const isThermal = profile.printerCategory === 'THERMAL'
    || profile.paperSize === 'RECEIPT_58MM'
    || profile.paperSize === 'RECEIPT_80MM';
  const isDotMatrix = profile.printerCategory === 'DOT_MATRIX'
    || profile.paperSize === 'CONTINUOUS_80COL';
  const isLabel = profile.printerCategory === 'BARCODE_LABEL'
    || profile.paperSize.startsWith('LABEL_');

  const pageSizeCss = isThermal || isLabel || profile.paperSize === 'CUSTOM'
    ? `${profile.paperWidth}mm ${profile.paperHeight}mm`
    : `${profile.paperSize.toLowerCase()} ${profile.orientation.toLowerCase()}`;

  const marginCss = `${profile.marginTop}mm ${profile.marginRight}mm ${profile.marginBottom}mm ${profile.marginLeft}mm`;
  const scaleCss = profile.scale && profile.scale !== 1 ? `zoom: ${profile.scale};` : '';

  const categoryCss = isThermal
    ? `body { font-family: 'Courier New', monospace; font-size: ${profile.paperWidth <= 60 ? '10px' : '11px'}; width: ${Math.max(48, profile.paperWidth - 4)}mm; margin: 0 auto; color: #111; }`
    : isDotMatrix
      ? `body { font-family: 'Courier New', Consolas, monospace; font-size: 12px; line-height: 1.35; color: #000; }`
      : isLabel
        ? `html, body { font-family: Arial, sans-serif; font-size: 9px; width: ${profile.labelWidth ?? profile.paperWidth}mm; height: ${profile.labelHeight ?? profile.paperHeight}mm; max-width: ${profile.labelWidth ?? profile.paperWidth}mm; max-height: ${profile.labelHeight ?? profile.paperHeight}mm; margin: 0; padding: 0; overflow: hidden; color: #111; } .print-profile-root { width: 100%; height: 100%; max-height: 100%; overflow: hidden; break-inside: avoid; page-break-inside: avoid; } .print-profile-root img { display:block; max-width:90%; max-height:${Math.max(8, (profile.labelHeight ?? profile.paperHeight) - 12)}mm; width:auto; height:auto; object-fit:contain; margin:1mm auto; }`
        : `body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; color: #111827; margin: 0; }`;

  const headerHtml = profile.headerText
    ? `<div class="profile-header">${escapeHtml(profile.headerText)}</div>`
    : '';
  const footerHtml = profile.footerText
    ? `<div class="profile-footer">${escapeHtml(profile.footerText)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: ${pageSizeCss}; margin: ${isLabel ? '0' : marginCss}; }
    * { box-sizing: border-box; }
    ${categoryCss}
    .print-profile-root { ${scaleCss} }
    ${isThermal ? 'table { width: 100%; table-layout: fixed; }' : ''}
    .profile-header { text-align: center; font-size: 11px; margin-bottom: 6px; color: #475569; }
    .profile-footer { text-align: center; font-size: 11px; margin-top: 8px; padding-top: 6px; border-top: 1px dashed #cbd5e1; color: #475569; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="print-profile-root">
    ${headerHtml}
    ${bodyHtml}
    ${footerHtml}
  </div>
</body>
</html>`;
}
