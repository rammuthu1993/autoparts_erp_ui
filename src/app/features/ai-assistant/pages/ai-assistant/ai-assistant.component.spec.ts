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
    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 429, headers })));

    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.draft.set('Hello');
    component.sendMessage();
    fixture.detectChanges();

    expect(component.errorMessage()).toBe("You're sending messages too quickly. Try again in 18 seconds.");
    expect(component.retryAfterSeconds()).toBe(18);
    expect(component.canRetry()).toBe(false);

    vi.advanceTimersByTime(18000);
    fixture.detectChanges();

    expect(component.retryAfterSeconds()).toBe(0);
    expect(component.canRetry()).toBe(true);
  });

  it('shows meaningful errors for timeout (504), network failure (0), and does not retry 403', () => {
    const fixture = TestBed.createComponent(AiAssistantComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 504 })));
    component.draft.set('Timeout test');
    component.sendMessage();
    expect(component.errorMessage()).toContain('timed out');
    expect(component.failedSubmission()?.retryable).toBe(true);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
    component.draft.set('Network test');
    component.sendMessage();
    expect(component.errorMessage()).toContain('Network connection failed');
    expect(component.failedSubmission()?.retryable).toBe(true);

    aiServiceMock.chat.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 })));
    component.draft.set('Forbidden test');
    component.sendMessage();
    expect(component.errorMessage()).toContain('AI_ASSISTANT.USE');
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
});
