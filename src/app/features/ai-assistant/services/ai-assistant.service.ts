import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../../core/http/api/api-config';
import { SKIP_GLOBAL_LOADING } from '../../../core/http/interceptors/loading.interceptor';
import { SKIP_GLOBAL_ERROR_TOAST } from '../../../core/http/interceptors/error.interceptor';
import { parseSseErrorEvent } from '../../../core/http/utils/api-error.util';
import {
  AiChatRequest, AiChatResponse, AiConversation, AiConversationMessagesResponse,
  AiPageResponse, KnowledgeDocument, KnowledgeUploadPayload, RagQueryResponse, SseErrorEvent
} from '../models/ai-assistant.model';

@Injectable({ providedIn: 'root' })
export class AiAssistantService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/api/v1/ai`;
  private readonly documentsUrl = `${API_BASE_URL}/api/v1/ai/documents`;

  chat(request: AiChatRequest): Observable<AiChatResponse> {
    let headers = new HttpHeaders();
    if (request.idempotencyKey) {
      headers = headers.set('Idempotency-Key', request.idempotencyKey);
    }
    return this.http.post<AiChatResponse>(`${this.baseUrl}/chat`, {
      conversationId: request.conversationId,
      message: request.message
    }, {
      headers,
      context: new HttpContext()
        .set(SKIP_GLOBAL_LOADING, true)
        .set(SKIP_GLOBAL_ERROR_TOAST, true)
    });
  }

  parseSseError(rawData: unknown): SseErrorEvent {
    return parseSseErrorEvent(rawData);
  }

  getConversations(page = 0, size = 20): Observable<AiPageResponse<AiConversation>> {
    const params = new HttpParams()
      .set('page', page)
      .set('size', size)
      .set('sortBy', 'updatedAt')
      .set('sortDir', 'desc');
    return this.http.get<AiPageResponse<AiConversation>>(`${this.baseUrl}/conversations/paged`, {
      params,
      context: new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true)
    });
  }

  getMessages(conversationId: string): Observable<AiConversationMessagesResponse> {
    return this.http.get<AiConversationMessagesResponse>(
      `${this.baseUrl}/conversations/${conversationId}/messages`,
      { context: new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true) }
    );
  }

  renameConversation(conversationId: string, title: string): Observable<AiConversation> {
    return this.http.patch<AiConversation>(
      `${this.baseUrl}/conversations/${conversationId}/title`,
      { title },
      { context: new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true) }
    );
  }

  archiveConversation(conversationId: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/conversations/${conversationId}`, {
      context: new HttpContext().set(SKIP_GLOBAL_ERROR_TOAST, true)
    });
  }

  cancel(conversationId: string): Observable<void> {
    return this.http.post<void>(
      `${this.baseUrl}/conversations/${conversationId}/cancel`,
      {},
      {
        context: new HttpContext()
          .set(SKIP_GLOBAL_LOADING, true)
          .set(SKIP_GLOBAL_ERROR_TOAST, true)
      }
    );
  }

  submitMessageFeedback(conversationId: string, messageId: number, feedback: 'UP' | 'DOWN'): Observable<void> {
    return this.http.post<void>(
      `${this.baseUrl}/conversations/${conversationId}/messages/${messageId}/feedback`,
      { feedback },
      {
        context: new HttpContext()
          .set(SKIP_GLOBAL_LOADING, true)
          .set(SKIP_GLOBAL_ERROR_TOAST, true)
      }
    );
  }

  uploadKnowledgeDocument(payload: KnowledgeUploadPayload): Observable<KnowledgeDocument> {
    const formData = new FormData();
    formData.append('file', payload.file);
    if (payload.documentCode?.trim()) formData.append('documentCode', payload.documentCode.trim());
    if (payload.title?.trim()) formData.append('title', payload.title.trim());
    if (payload.documentType) formData.append('documentType', payload.documentType);
    if (payload.requiredRole) formData.append('requiredRole', payload.requiredRole);
    if (payload.autoApprove !== undefined) formData.append('autoApprove', String(payload.autoApprove));
    if (payload.effectiveFrom) formData.append('effectiveFrom', payload.effectiveFrom);
    if (payload.effectiveUntil) formData.append('effectiveUntil', payload.effectiveUntil);

    formData.append('async', 'true');
    return this.http.post<KnowledgeDocument>(this.documentsUrl, formData, {
      context: new HttpContext().set(SKIP_GLOBAL_LOADING, true)
    });
  }

  listKnowledgeDocuments(filters: {
    documentType?: string;
    approvalStatus?: string;
    activeOnly?: boolean | null;
    page?: number;
    size?: number;
  } = {}): Observable<AiPageResponse<KnowledgeDocument>> {
    let params = new HttpParams()
      .set('page', filters.page ?? 0)
      .set('size', filters.size ?? 20);
    if (filters.documentType) params = params.set('documentType', filters.documentType);
    if (filters.approvalStatus) params = params.set('approvalStatus', filters.approvalStatus);
    if (filters.activeOnly !== undefined && filters.activeOnly !== null) {
      params = params.set('activeOnly', String(filters.activeOnly));
    }
    return this.http.get<AiPageResponse<KnowledgeDocument>>(this.documentsUrl, { params });
  }

  approveKnowledgeDocument(id: string): Observable<KnowledgeDocument> {
    return this.http.post<KnowledgeDocument>(`${this.documentsUrl}/${id}/approve`, {});
  }

  rejectKnowledgeDocument(id: string): Observable<KnowledgeDocument> {
    return this.http.post<KnowledgeDocument>(`${this.documentsUrl}/${id}/reject`, {});
  }

  deactivateKnowledgeDocument(id: string): Observable<void> {
    return this.http.delete<void>(`${this.documentsUrl}/${id}`);
  }

  queryKnowledgeDocuments(question: string): Observable<RagQueryResponse> {
    return this.http.post<RagQueryResponse>(`${this.documentsUrl}/query`, { question });
  }
}
