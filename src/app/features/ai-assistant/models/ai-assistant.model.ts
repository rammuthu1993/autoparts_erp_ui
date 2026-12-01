export interface AiChatRequest {
  conversationId: string | null;
  message: string;
  idempotencyKey?: string;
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
