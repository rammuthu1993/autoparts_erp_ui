export type PrinterCategory = 'THERMAL' | 'LASER' | 'INKJET' | 'BARCODE_LABEL' | 'DOT_MATRIX';
export type ConnectionType = 'OS_INSTALLED' | 'USB_DRIVER' | 'NETWORK' | 'BROWSER_DIALOG';
export type PrinterProtocol = 'OS_DRIVER' | 'ESC_POS' | 'ZPL' | 'TSPL';
export type PaperSize =
  | 'A4'
  | 'A5'
  | 'LETTER'
  | 'LEGAL'
  | 'RECEIPT_58MM'
  | 'RECEIPT_80MM'
  | 'LABEL_50X25MM'
  | 'LABEL_40X30MM'
  | 'LABEL_100X50MM'
  | 'CONTINUOUS_80COL'
  | 'CUSTOM';
export type PrintOrientation = 'PORTRAIT' | 'LANDSCAPE';
export type LayoutType = 'THERMAL_RECEIPT' | 'A4_DOCUMENT' | 'A5_DOCUMENT' | 'BARCODE_LABEL' | 'DOT_MATRIX';
export type ExecutionEnvironment = 'BROWSER' | 'ELECTRON';
export type PrintJobStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'SUBMITTED_TO_OS'
  | 'DIALOG_OPENED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type ErpDocumentType =
  | 'SALES_INVOICE'
  | 'SALES_RETURN'
  | 'PURCHASE_INVOICE'
  | 'PURCHASE_ORDER'
  | 'GRN'
  | 'PRODUCT_BARCODE_LABEL'
  | 'PRODUCT_PRICE_LABEL'
  | 'STOCK_REPORT'
  | 'INVENTORY_REPORT'
  | 'DAILY_CLOSING_REPORT'
  | 'CASH_SESSION_REPORT'
  | 'CUSTOMER_STATEMENT'
  | 'SUPPLIER_STATEMENT'
  | 'PAYMENT_RECEIPT'
  | 'QUOTATION'
  | 'DELIVERY_NOTE';

export interface PrinterDevice {
  id: number;
  uuid: string;
  printerName: string;
  systemPrinterName: string;
  printerCategory: PrinterCategory;
  connectionType: ConnectionType;
  connectionConfig: Record<string, unknown>;
  protocol: PrinterProtocol;
  workstationId?: string | null;
  isDefault: boolean;
  isEnabled: boolean;
  assignedDocumentCount: number;
  lastDetectedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string | null;
  updatedBy?: string | null;
}

export interface PrinterDeviceRequest {
  printerName: string;
  systemPrinterName: string;
  printerCategory: PrinterCategory;
  connectionType: ConnectionType;
  connectionConfig: Record<string, unknown>;
  protocol: PrinterProtocol;
  workstationId?: string | null;
  isDefault: boolean;
  isEnabled: boolean;
  lastDetectedAt?: string | null;
}

export interface PrintProfile {
  id: number;
  uuid: string;
  profileName: string;
  printerCategory: PrinterCategory;
  paperSize: PaperSize;
  paperWidth: number;
  paperHeight: number;
  orientation: PrintOrientation;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  copies: number;
  scale: number;
  encoding: string;
  cutAfterPrint: boolean;
  drawerKick: boolean;
  barcodeFormat?: string | null;
  labelWidth?: number | null;
  labelHeight?: number | null;
  labelGap?: number | null;
  dpi?: number | null;
  headerText?: string | null;
  footerText?: string | null;
  isSystemDefault: boolean;
}

export interface PrintProfileRequest {
  profileName: string;
  printerCategory: PrinterCategory;
  paperSize: PaperSize;
  paperWidth: number;
  paperHeight: number;
  orientation: PrintOrientation;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  copies: number;
  scale: number;
  encoding: string;
  cutAfterPrint: boolean;
  drawerKick: boolean;
  barcodeFormat?: string | null;
  labelWidth?: number | null;
  labelHeight?: number | null;
  labelGap?: number | null;
  dpi?: number | null;
  headerText?: string | null;
  footerText?: string | null;
  isSystemDefault?: boolean;
}

export interface DocumentPrintMapping {
  id: number;
  uuid: string;
  documentType: ErpDocumentType | string;
  printerDeviceId?: number | null;
  printerName?: string | null;
  systemPrinterName?: string | null;
  printerEnabled: boolean;
  printProfileId: number;
  profileName: string;
  defaultCopies: number;
  autoPrint: boolean;
  requirePreview: boolean;
  allowManualOverride: boolean;
  isEnabled: boolean;
}

export interface DocumentPrintMappingRequest {
  documentType: string;
  printerDeviceId: number | null;
  printProfileId: number;
  defaultCopies: number;
  autoPrint: boolean;
  requirePreview: boolean;
  allowManualOverride: boolean;
  isEnabled: boolean;
}

export interface PrintTemplate {
  id: number;
  uuid: string;
  templateName: string;
  documentType: string;
  layoutType: LayoutType;
  templateConfig: Record<string, unknown>;
  isDefault: boolean;
  isEnabled: boolean;
}

export interface PrintTemplateRequest {
  templateName: string;
  documentType: string;
  layoutType: LayoutType;
  templateConfig: Record<string, unknown>;
  isDefault: boolean;
  isEnabled: boolean;
}

export interface PrintJob {
  id: number;
  uuid: string;
  documentType: string;
  documentId?: string | null;
  documentNumber?: string | null;
  printerDeviceId?: number | null;
  printerNameSnapshot?: string | null;
  printProfileId?: number | null;
  profileNameSnapshot?: string | null;
  copies: number;
  executionEnvironment: ExecutionEnvironment;
  status: PrintJobStatus;
  errorMessage?: string | null;
  requestedBy?: string | null;
  requestedAt: string;
  completedAt?: string | null;
}

export interface PrintJobCreateRequest {
  documentType: string;
  documentId?: string | null;
  documentNumber?: string | null;
  printerDeviceId?: number | null;
  printerNameSnapshot?: string | null;
  printProfileId?: number | null;
  profileNameSnapshot?: string | null;
  copies: number;
  executionEnvironment: ExecutionEnvironment;
  status: PrintJobStatus;
  errorMessage?: string | null;
}

export interface OsDetectedPrinter {
  name: string;
  displayName: string;
  description: string;
  status: number;
  isDefault: boolean;
  options?: Record<string, unknown>;
}

export interface DesktopPrintBridge {
  getPrinters: () => Promise<OsDetectedPrinter[]>;
  printHtml: (payload: {
    html: string;
    deviceName?: string;
    silent?: boolean;
    copies?: number;
    landscape?: boolean;
    pageSize?: string | { width: number; height: number };
    margins?: { marginType?: string; top?: number; bottom?: number; left?: number; right?: number };
  }) => Promise<{ success: boolean; failureReason?: string | null }>;
  printRaw: (payload: {
    host: string;
    port: number;
    dataBase64: string;
    protocol: PrinterProtocol;
  }) => Promise<{ success: boolean; failureReason?: string | null }>;
}

export interface PrintFormatOption {
  id: string;
  label: string;
  htmlContent: string;
  documentNumber?: string | null;
  documentTitle?: string;
  receiptLines?: string[];
}

export interface PrintDocumentRequest {
  documentType: ErpDocumentType | string;
  documentId?: string | null;
  documentNumber?: string | null;
  documentTitle: string;
  htmlContent?: string;
  selectedFormatId?: string;
  formatOptions?: PrintFormatOption[];
  /** Optional structured data for thermal/label/dot-matrix formatters */
  receiptLines?: string[];
  labelData?: {
    productName: string;
    productCode: string;
    partNumber?: string;
    barcodeValue: string;
    sellingPrice?: number;
    gstRate?: number;
    barcodeImageDataUrl?: string;
  };
  /** Optional custom builder receiving resolved profile/template */
  renderHtml?: (profile: PrintProfile, template?: PrintTemplate) => string;
  forceDialog?: boolean;
  silent?: boolean;
}

export interface PrintDispatchResult {
  success: boolean;
  status: PrintJobStatus;
  statusMessage: string;
  errorMessage?: string | null;
}

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  SALES_INVOICE: 'Sales Invoice',
  SALES_RETURN: 'Sales Return',
  PURCHASE_INVOICE: 'Purchase Invoice',
  PURCHASE_ORDER: 'Purchase Order',
  GRN: 'Goods Received Document',
  PRODUCT_BARCODE_LABEL: 'Product Barcode Label',
  PRODUCT_PRICE_LABEL: 'Product Price Label',
  STOCK_REPORT: 'Stock Report',
  INVENTORY_REPORT: 'Inventory Report',
  DAILY_CLOSING_REPORT: 'Daily Closing Report',
  CASH_SESSION_REPORT: 'Cash Session Report',
  CUSTOMER_STATEMENT: 'Customer Statement',
  SUPPLIER_STATEMENT: 'Supplier Statement',
  PAYMENT_RECEIPT: 'Payment Receipt',
  QUOTATION: 'Quotation',
  DELIVERY_NOTE: 'Delivery Document'
};

export const PAPER_SIZE_DIMENSIONS: Record<PaperSize, { label: string; width: number; height: number }> = {
  A4: { label: 'A4 (210 × 297 mm)', width: 210, height: 297 },
  A5: { label: 'A5 (148 × 210 mm)', width: 148, height: 210 },
  LETTER: { label: 'Letter (215.9 × 279.4 mm)', width: 215.9, height: 279.4 },
  LEGAL: { label: 'Legal (215.9 × 355.6 mm)', width: 215.9, height: 355.6 },
  RECEIPT_58MM: { label: '58mm Thermal Receipt', width: 58, height: 297 },
  RECEIPT_80MM: { label: '80mm Thermal Receipt', width: 80, height: 297 },
  LABEL_50X25MM: { label: 'Barcode Label (50 × 25 mm)', width: 50, height: 25 },
  LABEL_40X30MM: { label: 'Barcode Label (40 × 30 mm)', width: 40, height: 30 },
  LABEL_100X50MM: { label: 'Barcode Label (100 × 50 mm)', width: 100, height: 50 },
  CONTINUOUS_80COL: { label: 'Dot-Matrix Continuous 80-Col', width: 215.9, height: 279.4 },
  CUSTOM: { label: 'Custom Dimensions', width: 210, height: 297 }
};
