export interface AiChatRequest {
  conversationId: string | null;
  message: string;
  idempotencyKey?: string;
}

export interface ApiError {
  timestamp?: string;
  status?: number;
  error?: string;
  message?: string;
  path?: string;
}

export interface FailedSubmission {
  conversationId: string | null;
  message: string;
  idempotencyKey: string;
  optimisticMessageId: number;
  retryable: boolean;
}

export interface AiCitation {
  documentId: string;
  documentCode: string;
  title: string;
  version: number;
  sectionTitle: string;
  pageNumber?: number | null;
  excerpt: string;
}

export interface AiChatResponse {
  conversationId: string;
  response: string;
  timestamp: string;
  citations?: AiCitation[];
}

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: number;
  role: 'USER' | 'ASSISTANT' | string;
  content: string;
  createdAt: string;
  citations?: AiCitation[];
  feedback?: 'UP' | 'DOWN' | null;
}

export interface AiConversationMessagesResponse {
  conversationId: string;
  messages: AiMessage[];
  conversationSummary?: string | null;
}

export interface AiPageResponse<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  first: boolean;
  last: boolean;
}

export type KnowledgeDocumentType =
  | 'POLICY'
  | 'MANUAL'
  | 'SOP'
  | 'GUIDELINE'
  | 'HANDBOOK'
  | 'SPECIFICATION'
  | 'FAQ';

export type KnowledgeRequiredRole =
  | 'PUBLIC'
  | 'ROLE_CASHIER'
  | 'ROLE_MANAGER'
  | 'ROLE_ADMIN';

export interface KnowledgeDocument {
  id: string;
  documentCode: string;
  title: string;
  documentType: KnowledgeDocumentType | string;
  contentFormat: string;
  version: number;
  requiredRole: KnowledgeRequiredRole | string;
  active: boolean;
  approvalStatus: 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED' | string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  rejectedBy?: string | null;
  rejectedAt?: string | null;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  ingestionStatus: string;
  ingestionError?: string | null;
  embeddingModel?: string | null;
  embeddingDimensions?: number | null;
  fileName: string;
  fileHashSha256: string;
  fileSizeBytes: number;
  chunkCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeUploadPayload {
  file: File;
  documentCode?: string;
  title?: string;
  documentType?: KnowledgeDocumentType | string;
  requiredRole?: KnowledgeRequiredRole | string;
  autoApprove?: boolean;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
}

export interface RagQueryResponse {
  answer: string;
  citations: AiCitation[];
}
