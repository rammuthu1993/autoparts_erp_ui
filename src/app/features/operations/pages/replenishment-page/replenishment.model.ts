export interface ReplenishmentDashboard {
  lowStockProducts: number;
  manualReplenishmentItems: number;
  totalReplenishmentItems: number;
  draftEnquiries: number;
  pendingSupplierResponses: number;
  unavailableProducts: number;
  expectedIncomingQty: number;
  overdueFollowUps: number;
  recentlyReceivedReceipts: number;
}

export interface SupplierOption {
  supplierId: number;
  supplierUuid: string;
  supplierName: string;
  phone?: string;
  email?: string;
  lastPurchasePrice?: number;
}

export interface ReplenishmentItem {
  uuid: string;
  productId: number;
  productUuid: string;
  productName: string;
  productCode: string;
  partNo: string;
  brandName?: string;
  unitName?: string;
  currentStock: number;
  minimumStock: number;
  suggestedQty: number;
  requestedQty: number;
  sourceType: 'LOW_STOCK' | 'MANUAL_SEARCH' | 'UNAVAILABLE_RESTORE' | string;
  preferredSupplierId?: number | null;
  preferredSupplierName?: string | null;
  remarks?: string | null;
  availableSuppliers: SupplierOption[];
  updatedAt: string;
}

export interface SupplierEnquiryItem {
  uuid: string;
  productId: number;
  productUuid: string;
  productName: string;
  productCode: string;
  partNo: string;
  brandName?: string;
  requestedQty: number;
  unitName?: string;
  availabilityStatus: string;
  availableQty?: number | null;
  expectedRestockDate?: string | null;
  alternativeSupplierId?: number | null;
  alternativeSupplierName?: string | null;
  alternativeProductId?: number | null;
  alternativeProductName?: string | null;
  remarks?: string | null;
}

export interface SupplierEnquiry {
  uuid: string;
  enquiryNumber: string;
  supplierId?: number | null;
  supplierName?: string | null;
  supplierPhone?: string | null;
  supplierEmail?: string | null;
  enquiryDate: string;
  status: string;
  pdfFilename?: string | null;
  supplierResponse?: string | null;
  followUpDate?: string | null;
  remarks?: string | null;
  createdBy?: string | null;
  createdAt: string;
  items: SupplierEnquiryItem[];
}

export interface UnavailableProduct {
  uuid: string;
  productId: number;
  productUuid: string;
  productName: string;
  productCode: string;
  partNo: string;
  brandName?: string;
  supplierId?: number | null;
  supplierName?: string | null;
  availabilityStatus: string;
  unavailabilityReason?: string | null;
  reportedDate: string;
  expectedAvailabilityDate?: string | null;
  alternativeSupplierId?: number | null;
  alternativeSupplierName?: string | null;
  alternativeProductId?: number | null;
  alternativeProductName?: string | null;
  nextFollowUpDate?: string | null;
  remarks?: string | null;
  active: boolean;
  updatedAt: string;
}

export interface AvailabilityHistoryItem {
  uuid: string;
  availabilityStatus: string;
  notes?: string | null;
  changedBy?: string | null;
  changedAt: string;
}

export interface OpenPurchaseLine {
  purchaseProductId: number;
  productId: number;
  productUuid: string;
  productName: string;
  productCode: string;
  partNo: string;
  orderedQty: number;
  alreadyReceivedQty: number;
  remainingQty: number;
  purchaseRate: number;
}

export interface OpenPurchaseOrder {
  purchaseId: number;
  purchaseUuid: string;
  purchaseNumber: string;
  supplierId: number;
  supplierName: string;
  supplierInvoiceNo: string;
  purchaseDate: string;
  status: string;
  lines: OpenPurchaseLine[];
}

export interface GoodsReceipt {
  uuid: string;
  receiptNumber: string;
  purchaseNumber: string;
  supplierName: string;
  supplierInvoiceNo: string;
  receivedDate: string;
  receivedBy?: string | null;
  createdAt: string;
}
