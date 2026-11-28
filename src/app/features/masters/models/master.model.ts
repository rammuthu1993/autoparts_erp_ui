export interface PageResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
}

export interface MasterOption { id: number | string; name: string; }
export type MasterType = 'products' | 'categories' | 'brands' | 'customers' | 'suppliers';
export type MasterStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

export interface MasterUsageResponse {
  uuid: string;
  name: string;
  active: boolean;
  totalProducts: number;
  activeProducts: number;
  inactiveProducts: number;
}

export interface CustomerDuplicateWarning {
  uuid: string;
  customerCode: string;
  customerName: string;
  phone?: string;
  email?: string;
  gstin?: string;
  active: boolean;
  matchedFields: string[];
}

export interface PartySummaryResponse {
  uuid: string;
  customerCode?: string;
  customerName?: string;
  supplierCode?: string;
  supplierName?: string;
  active: boolean;
  totalSalesCount?: number;
  totalSalesAmount?: number;
  totalPaymentsReceived?: number;
  totalSalesReturns?: number;
  outstandingReceivable?: number;
  lastSaleDate?: string;
  totalPurchasesCount?: number;
  totalPurchasesAmount?: number;
  totalPaymentsMade?: number;
  totalPurchaseReturns?: number;
  outstandingPayable?: number;
  lastPurchaseDate?: string;
  lastPaymentDate?: string;
  creditLimit?: number;
  availableCredit?: number;
  paymentTermsDays?: number;
}

export interface PartyLedgerSummary {
  openingBalance: number;
  totalSales?: number;
  totalPurchases?: number;
  totalPayments: number;
  totalSalesReturns?: number;
  totalPurchaseReturns?: number;
  closingBalance: number;
}

export interface PartyLedgerEntry {
  transactionUuid: string;
  transactionType: string;
  referenceNumber: string;
  transactionDate: string;
  salesAmount?: number;
  purchaseAmount?: number;
  paymentAmount: number;
  salesReturnAmount?: number;
  purchaseReturnAmount?: number;
  balance: number;
}

export interface PartyLedgerResponse {
  summary: PartyLedgerSummary;
  entries: PartyLedgerEntry[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface MasterField {
  key: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'number' | 'textarea' | 'select';
  required?: boolean;
  options?: MasterOption[];
  placeholder?: string;
  min?: number;
  step?: string;
  maxLength?: number;
  pattern?: string;
  patternMessage?: string;
}

export interface MasterColumn {
  key: string;
  label: string;
  sortable?: boolean;
  sortKey?: string;
}
