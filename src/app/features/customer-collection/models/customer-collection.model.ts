export type CollectionChannel = 'SMS' | 'WHATSAPP';
export type ConsentStatus = 'OPTED_IN' | 'OPTED_OUT' | 'PENDING';
export type CollectionApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'SUPERSEDED';
export type CollectionExecutionStatus =
  | 'ANALYZED'
  | 'DRAFTED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'DISPATCHING'
  | 'COMPLETED'
  | 'PARTIALLY_COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type CollectionNotificationStatus =
  | 'PENDING'
  | 'SENDING'
  | 'ACCEPTED'
  | 'DELIVERED'
  | 'FAILED_TRANSIENT'
  | 'FAILED_TERMINAL'
  | 'CANCELLED'
  | 'SUPPRESSED';

export interface CollectionOverview {
  totalOverdueAmount: number;
  overdueCustomerCount: number;
  overdueInvoiceCount: number;
  pendingApprovalCount: number;
  failedDeliveryCount: number;
  dryRunEnabled: boolean;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
}

export interface CollectionInvoice {
  saleUuid: string;
  invoiceNumber: string;
  saleDate: string;
  dueDate: string | null;
  overdueDays: number;
  grandTotal: number;
  paidAmount: number | null;
  returnCredit: number | null;
  refundDebit: number | null;
  authoritativeOutstanding: number;
  eligible: boolean;
  holdReason: string | null;
}

export interface CollectionCandidate {
  customerUuid: string;
  customerCode: string;
  customerName: string;
  phone: string | null;
  alternatePhone: string | null;
  preferredLanguage: string;
  smsConsentStatus: ConsentStatus;
  whatsappConsentStatus: ConsentStatus;
  totalOutstanding: number;
  overdueInvoiceCount: number;
  maxOverdueDays: number;
  eligibleForAutoReminder: boolean;
  holdReasons: string[];
  invoices: CollectionInvoice[];
  activeExecutionUuid: string | null;
  activeApprovalStatus: CollectionApprovalStatus | null;
}

export interface CollectionAnalyzeResult {
  analyzedCustomers: number;
  createdExecutions: number;
  skippedCooldown: number;
  heldCount: number;
  executionUuids: string[];
}

export interface ReminderDraft {
  approvalUuid: string;
  executionUuid: string;
  customerUuid: string;
  customerName: string;
  version: number;
  status: CollectionApprovalStatus;
  subject: string;
  smsContent: string;
  whatsappContent: string;
  language: string;
  tone: string;
  selectedChannels: string[];
  totalOutstandingSnapshot: number;
  contentHash: string;
  aiGenerated: boolean;
  approvedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface CollectionNotification {
  uuid: string;
  executionUuid: string | null;
  approvalUuid: string | null;
  customerUuid: string;
  customerName: string;
  channel: CollectionChannel;
  recipient: string;
  messageContent: string;
  providerName: string | null;
  providerMessageId: string | null;
  status: CollectionNotificationStatus;
  attemptCount: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  failureReason: string | null;
  timeoutReconcileRequired: boolean;
  createdAt: string;
}

export interface CollectionSettings {
  cooldownDays: number;
  approvalExpiryHours: number;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  dryRun: boolean;
  minOverdueDays: number;
  maxRetryAttempts: number;
}
