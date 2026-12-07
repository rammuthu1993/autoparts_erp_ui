export interface DashboardSummary {
  fromDate: string;
  toDate: string;
  sales: SalesSummary;
  purchases: PurchaseSummary;
  expenses: ExpenseSummary;
  funds?: FundSummary | null;
}

export interface FundBreakdown {
  currentBalance: number;
  openingBalance: number;
  totalIn: number;
  totalOut: number;
  salesIn: number;
  purchaseOut: number;
  expenseOut: number;
  refundOut: number;
  manualIn: number;
  manualOut: number;
  transferIn: number;
  transferOut: number;
  sessionOpen: boolean;
}

export interface FundSummary {
  pettyCash: FundBreakdown;
  account: FundBreakdown;
  combinedBalance: number;
  totalTransfers: number;
}

export interface SalesSummary {
  invoiceCount: number;
  outstandingInvoiceCount: number;
  invoiceTotal: number;
  invoicePaidAmount: number;
  invoiceOutstandingAmount: number;
  collectionTotal: number;
  refundTotal: number;
  netCollectionTotal: number;
  cashCollections: number;
  upiCollections: number;
  cardCollections: number;
  bankCollections: number;
  creditCollections: number;
}

export interface PurchaseSummary {
  purchaseCount: number;
  purchaseTotal: number;
  purchaseReturnTotal: number;
  netPurchaseTotal: number;
  paymentTotal: number;
  cashPayments: number;
  upiPayments: number;
  cardPayments: number;
  bankPayments: number;
}

export interface ExpenseSummary {
  expenseCount: number;
  expenseTotal: number;
  cashExpenses: number;
  upiExpenses: number;
  cardExpenses: number;
  bankExpenses: number;
}

export interface InventoryStock {
  productUuid: string;
  productCode: string;
  partNo: string;
  productName: string;
  quantity: number;
  minimumStock: number;
  unit: string;
  lowStock: boolean;
}

export interface PageResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
}


export type DashboardTrendGroup = 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';

export interface DashboardTrendPoint {
  periodStart: string;
  invoiceCount: number;
  salesRevenue: number;
  collections: number;
  refunds: number;
  purchaseCount: number;
  purchaseValue: number;
  purchaseReturns: number;
  netPurchaseValue: number;
  supplierPayments: number;
  expenses: number;
}

export interface DashboardTrends {
  fromDate: string;
  toDate: string;
  groupBy: DashboardTrendGroup;
  points: DashboardTrendPoint[];
}
