export type FundType = 'PETTY_CASH' | 'ACCOUNT';

export interface Page<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface Product {
  id: number;
  uuid: string;
  productCode: string;
  name: string;
  partNo: string;
  barcode?: string | null;
  purchasePrice: number;
  sellingPrice: number;
  purchasePercentage?: number;
  salesPercentage?: number;
  minimumStock: number;
  qty?: number;
  unit: string;
  active: boolean;
  gstRate?: number | null;
  hsnCode?: string | null;
}

export interface Supplier {
  id: number;
  uuid: string;
  supplierName: string;
  active: boolean;
}

export interface Purchase {
  id: number;
  uuid: string;
  purchaseNumber: string;
  supplierId: number;
  supplierName: string;
  supplierInvoiceNo: string;
  purchaseDate: string;
  status: string;
  returnStatus?: string;
  grandTotal: number;
  paidAmount?: number;
  balanceAmount?: number;
  paymentStatus?: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  notes?: string;
  products: any[];
}

export interface Stock {
  productUuid: string;
  productCode: string;
  partNo: string;
  productName: string;
  quantity: number;
  minimumStock: number;
  unit: string;
  lowStock: boolean;
  brandName?: string | null;
  categoryName?: string | null;
  activeMrpBatchCount?: number;
}

export interface Register {
  uuid: string;
  registerCode: string;
  name: string;
  description?: string;
  active: boolean;
}

export interface Session {
  uuid: string;
  registerUuid: string;
  registerName: string;
  fundType?: FundType;
  openingBalance: number;
  totalCashIn?: number;
  totalCashOut?: number;
  expectedClosingBalance: number;
  actualClosingBalance?: number;
  difference?: number;
  status: string;
  openedAt: string;
  closedAt?: string;
  openedByUsername?: string;
  closedByUsername?: string;
  openingNotes?: string;
  differenceReason?: string;
  lastTransactionAt?: string | null;
}

export interface Closing {
  uuid: string;
  businessDate: string;
  closedAt: string;
  notes?: string;
  summary: any;
}

export interface DailyClosingTransaction {
  timestamp: string;
  transactionNumber: string;
  transactionType: string;
  referenceDocument?: string | null;
  paymentMethod: string;
  cashAccount: string;
  amount: number;
  username: string;
  status: string;
}

export interface PurchaseLineRateHint {
  loading: boolean;
  supplierUuid: string | null;
  supplierName: string | null;
  productUuid: string;
  hasHistory: boolean;
  lastRateExclTax: number | null;
  lastRateInclTax: number | null;
  lastPurchaseDate: string | null;
  lastReceivedAt: string | null;
  lastPurchaseNumber: string | null;
  lastInvoiceNo: string | null;
  weightedAvgExclTax: number | null;
  recentRates: {
    purchaseDate: string;
    purchaseNumber: string;
    supplierInvoiceNo: string;
    rateExclTax: number;
    rateInclTax: number;
    qty: number;
  }[];
  otherSuppliers: {
    supplierUuid: string;
    supplierName: string;
    lastDate: string;
    lastRateExclTax: number;
    weightedAvgExclTax: number;
    lowest: boolean;
  }[];
  manualOverride: boolean;
  expandedCompare: boolean;
}
