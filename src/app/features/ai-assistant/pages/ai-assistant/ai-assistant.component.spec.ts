import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AiAssistantComponent } from './ai-assistant.component';
import { AiAssistantService } from '../../services/ai-assistant.service';
import { AiChatResponse } from '../../models/ai-assistant.model';

describe('AiAssistantComponent', () => {
  let aiServiceMock: {
    getConversations: ReturnType<typeof vi.fn>;
    getMessages: ReturnType<typeof vi.fn>;
    chat: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    renameConversation: ReturnType<typeof vi.fn>;
    archiveConversation: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    aiServiceMock = {
      getConversations: vi.fn().mockReturnValue(of({
        content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, first: true, last: true
      })),
      getMessages: vi.fn(),
      chat: vi.fn(),
      cancel: vi.fn().mockReturnValue(of(void 0)),
      renameConversation: vi.fn(),
      archiveConversation: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [AiAssistantComponent],
      providers: [{ provide: AiAssistantService, useValue: aiServiceMock }]
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('preserves original message, shows Retry button on 503, and reuses idempotencyKey', () => {
    aiServiceMock.chat
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })))
      .mockReturnValueOnce(of({
        conversationId: 'conv-1',
        response: 'Stock is 10.',
        timestamp: '2026-12-01T10:00:00Z'
      } satisfies AiChatResponse));

    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.draft.set('Check stock of GAP-1');
    component.sendMessage();
    fixture.detectChanges();

    expect(component.messages().length).toBe(1);
    expect(component.messages()[0].content).toBe('Check stock of GAP-1');
    expect(component.failedSubmission()?.retryable).toBe(true);
    expect(component.canRetry()).toBe(true);
    expect(fixture.nativeElement.querySelector('.retry-button')).toBeTruthy();

    const firstKey = aiServiceMock.chat.mock.calls[0][0].idempotencyKey;
    expect(firstKey).toBeTruthy();

    component.retryLastMessage();
    fixture.detectChanges();

    const secondKey = aiServiceMock.chat.mock.calls[1][0].idempotencyKey;
    expect(secondKey).toBe(firstKey);
    expect(component.messages().length).toBe(2);
    expect(component.messages()[1].content).toBe('Stock is 10.');
    expect(component.failedSubmission()).toBeNull();
  });

  it('handles HTTP 429 with Retry-After countdown and disables retry until elapsed', () => {
    const headers = new HttpHeaders({ 'Retry-After': '18' });
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 429,
      headers,
      error: {
        status: 429,
        code: 'RATE_LIMIT_EXCEEDED',
        error: 'Too Many Requests',
        message: 'Too many AI requests. Please retry after 18 seconds.'
      }
    })));

    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.draft.set('Hello');
    component.sendMessage();
    fixture.detectChanges();

    expect(component.errorMessage()).toBe('Too many AI requests. Please retry after 18 seconds.');
    expect(component.retryAfterSeconds()).toBe(18);
    expect(component.canRetry()).toBe(false);

    vi.advanceTimersByTime(18000);
    fixture.detectChanges();

    expect(component.retryAfterSeconds()).toBe(0);
    expect(component.canRetry()).toBe(true);
  });

  it('displays backend ApiError messages for timeout (504), network failure (0), and does not retry 403', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 504,
      error: {
        status: 504,
        code: 'AI_PROVIDER_TIMEOUT',
        error: 'Gateway Timeout',
        message: 'The AI provider did not respond within the allowed time.'
      }
    })));
    component.draft.set('Timeout test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('The AI provider did not respond within the allowed time.');
    expect(component.failedSubmission()?.retryable).toBe(true);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
    component.draft.set('Network test');
    component.sendMessage();
    expect(component.errorMessage()).toContain('Network connection error');
    expect(component.failedSubmission()?.retryable).toBe(true);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 403,
      error: {
        status: 403,
        code: 'ACCESS_DENIED',
        error: 'Forbidden',
        message: 'You do not have permission to perform this action.'
      }
    })));
    component.draft.set('Forbidden test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('You do not have permission to perform this action.');
    expect(component.failedSubmission()?.retryable).toBe(false);
    expect(component.canRetry()).toBe(false);
  });

  it('prevents duplicate submissions while sending and handles cancellation', () => {
    const pending$ = new Subject<AiChatResponse>();
    aiServiceMock.chat.mockReturnValue(pending$.asObservable());

    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.activeConversationId.set('conv-active');
    component.draft.set('First message');
    component.sendMessage();
    component.draft.set('Second message');
    component.sendMessage();

    expect(aiServiceMock.chat).toHaveBeenCalledTimes(1);

    component.cancelGeneration();
    expect(aiServiceMock.cancel).toHaveBeenCalledWith('conv-active');
    expect(component.sending()).toBe(false);
    expect(component.failedSubmission()).toBeNull();
    expect(component.errorMessage()).toContain('cancelled');
  });

  it('restores conversation summary when opening a conversation and clears it on new chat', () => {
    aiServiceMock.getMessages.mockReturnValueOnce(of({
      conversationId: 'conv-summary',
      messages: [
        { id: 1, role: 'USER', content: 'Sales for November?', createdAt: '2026-12-01T10:00:00Z' }
      ],
      conversationSummary: 'Discussed November sales performance.'
    }));

    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.openConversation({
      id: 'conv-summary',
      title: 'Nov sales',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z'
    });
    fixture.detectChanges();

    expect(component.conversationSummary()).toBe('Discussed November sales performance.');
    expect(fixture.nativeElement.querySelector('.context-summary-banner')).toBeTruthy();

    component.newConversation();
    fixture.detectChanges();
    expect(component.conversationSummary()).toBeNull();
  });

  it('renders verified citations on assistant responses and toggles excerpt preview', () => {
    aiServiceMock.chat.mockReturnValueOnce(of({
      conversationId: 'conv-cite',
      response: 'Returns are allowed within 7 days.',
      timestamp: '2026-12-01T10:00:00Z',
      citations: [{
        documentId: 'doc-1',
        documentCode: 'POL-RET-001',
        title: 'Return Policy',
        version: 1,
        sectionTitle: 'Eligibility',
        pageNumber: 2,
        excerpt: 'Returns require original invoice within 7 days.'
      }]
    } satisfies AiChatResponse));

    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.draft.set('What is the return policy?');
    component.sendMessage();
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector('.citation-pill') as HTMLButtonElement;
    expect(pill).toBeTruthy();
    expect(pill.textContent).toContain('Return Policy v1');
    expect(pill.textContent).toContain('p. 2');
    expect(fixture.nativeElement.querySelector('.citation-excerpt')).toBeNull();

    pill.click();
    fixture.detectChanges();
    const excerpt = fixture.nativeElement.querySelector('.citation-excerpt');
    expect(excerpt?.textContent).toContain('Returns require original invoice within 7 days.');
  });

  it('marks 400, 401, 403, 404, and 422 as non-retryable and extracts safe ApiError messages', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 400,
      error: { status: 400, error: 'Bad Request', message: 'Message must not exceed 8000 characters.' }
    })));
    component.draft.set('Bad request');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Message must not exceed 8000 characters.');
    expect(component.failedSubmission()?.retryable).toBe(false);
    expect(component.canRetry()).toBe(false);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 401,
      error: {
        status: 401,
        code: 'AUTHENTICATION_REQUIRED',
        error: 'Unauthorized',
        message: 'Authentication is required or the access token is invalid.'
      }
    })));
    component.draft.set('Unauthorized');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Authentication is required or the access token is invalid.');
    expect(component.failedSubmission()?.retryable).toBe(false);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 404,
      error: { status: 404, error: 'Not Found', message: 'Conversation not found.' }
    })));
    component.draft.set('Missing conversation');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Conversation not found.');
    expect(component.failedSubmission()?.retryable).toBe(false);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 422,
      error: { status: 422, error: 'Unprocessable Entity', message: 'Unsupported query parameters.' }
    })));
    component.draft.set('Validation error');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Unsupported query parameters.');
    expect(component.failedSubmission()?.retryable).toBe(false);
  });

  it('handles HTTP 409 conflicts according to backend conflict reason', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    // Active execution in progress -> non-retryable
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 409,
      error: {
        status: 409,
        error: 'AI Execution In Progress',
        message: 'An AI request is already running for this conversation.'
      }
    })));
    component.draft.set('In progress test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('An AI request is already running for this conversation.');
    expect(component.failedSubmission()?.retryable).toBe(false);
    expect(component.canRetry()).toBe(false);

    // Idempotency / duplicate conflict -> non-retryable
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 409,
      error: {
        status: 409,
        error: 'Idempotency Conflict',
        message: 'Duplicate idempotency key with different payload.'
      }
    })));
    component.draft.set('Idempotency conflict test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Duplicate idempotency key with different payload.');
    expect(component.failedSubmission()?.retryable).toBe(false);

    // Generic conversation state conflict -> non-retryable
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 409,
      error: { status: 409, error: 'Conflict', message: 'Conversation is archived.' }
    })));
    component.draft.set('Archived test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Conversation is archived.');
    expect(component.failedSubmission()?.retryable).toBe(false);

    // Cancelled execution -> retryable and preserves idempotencyKey
    aiServiceMock.chat
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({
        status: 409,
        error: {
          status: 409,
          code: 'AI_EXECUTION_CANCELLED',
          error: 'AI Execution Cancelled',
          message: 'The AI agent execution was cancelled.'
        }
      })))
      .mockReturnValueOnce(of({
        conversationId: 'conv-1',
        response: 'Completed after cancel retry.',
        timestamp: '2026-12-01T10:00:00Z'
      } satisfies AiChatResponse));
    component.draft.set('Cancelled retry test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('The AI agent execution was cancelled.');
    expect(component.failedSubmission()?.retryable).toBe(true);
    expect(component.canRetry()).toBe(true);

    const firstKey = aiServiceMock.chat.mock.calls[3][0].idempotencyKey;
    component.retryLastMessage();
    expect(aiServiceMock.chat.mock.calls[4][0].idempotencyKey).toBe(firstKey);
    expect(component.messages().at(-1)?.content).toBe('Completed after cancel retry.');
  });

  it('allows retry and preserves idempotencyKey on 500, 502, and RxJS TimeoutError', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 500,
      error: {
        status: 500,
        code: 'INTERNAL_SERVER_ERROR',
        error: 'Internal Server Error',
        message: 'The request could not be completed. Reference: abc-123'
      }
    })));
    component.draft.set('Server error test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('The request could not be completed. Reference: abc-123');
    expect(component.failedSubmission()?.retryable).toBe(true);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 502,
      error: {
        status: 502,
        code: 'AI_PROVIDER_ERROR',
        error: 'AI Provider Error',
        message: 'The AI provider could not complete the request.'
      }
    })));
    component.draft.set('Bad gateway test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('The AI provider could not complete the request.');
    expect(component.failedSubmission()?.retryable).toBe(true);

    const timeoutErr = Object.assign(new Error('Timeout has occurred'), { name: 'TimeoutError' });
    aiServiceMock.chat
      .mockReturnValueOnce(throwError(() => timeoutErr))
      .mockReturnValueOnce(of({
        conversationId: 'conv-1',
        response: 'Recovered from timeout.',
        timestamp: '2026-12-01T10:00:00Z'
      } satisfies AiChatResponse));
    component.draft.set('RxJS timeout test');
    component.sendMessage();
    expect(component.errorMessage()).toContain('timed out');
    expect(component.failedSubmission()?.retryable).toBe(true);

    const keyBeforeRetry = aiServiceMock.chat.mock.calls[2][0].idempotencyKey;
    component.retryLastMessage();
    expect(aiServiceMock.chat.mock.calls[3][0].idempotencyKey).toBe(keyBeforeRetry);
    expect(component.messages().at(-1)?.content).toBe('Recovered from timeout.');
  });

  it('handles malformed, non-JSON, empty, and unsafe backend error responses without inventing business messages', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    // Empty object {} (no message) -> does not invent hardcoded business wording
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 400,
      error: {}
    })));
    component.draft.set('Empty error body');
    component.sendMessage();
    expect(component.errorMessage()).toBe('HTTP 400');

    // HTML error page string
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 502,
      error: '<html><body>502 Bad Gateway</body></html>'
    })));
    component.draft.set('HTML error body');
    component.sendMessage();
    expect(component.errorMessage()).toBe('HTTP 502');

    // SQL / stack trace leak must be sanitized out
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 400,
      error: {
        status: 400,
        code: 'VALIDATION_FAILED',
        correlationId: 'corr-sql-1',
        message: 'PSQLException: SELECT * FROM users WHERE id = 1; at com.autoparts.erp.Repo.find(Repo.java:42)'
      }
    })));
    component.draft.set('SQL leak test');
    component.sendMessage();
    expect(component.errorMessage()).toBe('HTTP 400 (corr-sql-1)');
    expect(component.errorMessage()).not.toContain('PSQLException');
    expect(component.errorMessage()).not.toContain('SELECT');

    // Non-HttpErrorResponse unknown error
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => 'unexpected string failure'));
    component.draft.set('Unknown error');
    component.sendMessage();
    expect(component.errorMessage()).toBe('');
    expect(component.failedSubmission()?.retryable).toBe(true);
  });

  it('uses stable ApiError.code for 409 conflicts and marks 413/415 as non-retryable', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 409,
      error: {
        status: 409,
        code: 'AI_EXECUTION_IN_PROGRESS',
        error: 'AI Execution In Progress',
        message: 'Busy.'
      }
    })));
    component.draft.set('Code 409 in progress');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Busy.');
    expect(component.failedSubmission()?.retryable).toBe(false);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 409,
      error: {
        status: 409,
        code: 'AI_EXECUTION_CANCELLED',
        error: 'AI Execution Cancelled',
        message: 'Cancelled by user.'
      }
    })));
    component.draft.set('Code 409 cancelled');
    component.sendMessage();
    expect(component.errorMessage()).toBe('Cancelled by user.');
    expect(component.failedSubmission()?.retryable).toBe(true);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 413,
      error: {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The uploaded file or request exceeds the maximum allowed size.'
      }
    })));
    component.draft.set('Too large');
    component.sendMessage();
    expect(component.errorMessage()).toBe('The uploaded file or request exceeds the maximum allowed size.');
    expect(component.failedSubmission()?.retryable).toBe(false);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({
      status: 415,
      error: {
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'The request content type is not supported.'
      }
    })));
    component.draft.set('Unsupported media');
    component.sendMessage();
    expect(component.errorMessage()).toBe('The request content type is not supported.');
    expect(component.failedSubmission()?.retryable).toBe(false);
  });
});
