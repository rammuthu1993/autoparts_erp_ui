import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { RouterLink } from '@angular/router';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { AiAssistantService } from '../../services/ai-assistant.service';
import { AiCitation, AiConversation, AiMessage } from '../../models/ai-assistant.model';

interface FailedSubmission {
  conversationId: string | null;
  message: string;
  idempotencyKey: string;
  optimisticMessageId: number;
  retryable: boolean;
}

@Component({
  selector: 'app-ai-assistant',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink, AppTooltipDirective],
  templateUrl: './ai-assistant.component.html',
  styleUrl: './ai-assistant.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AiAssistantComponent implements OnInit {
  private readonly ai = inject(AiAssistantService);
  private readonly authState = inject(AuthStateService);
  private readonly destroyRef = inject(DestroyRef);
  readonly canManageKnowledge = computed(
    () => this.authState.hasRole('ROLE_ADMIN') || this.authState.hasRole('ROLE_MANAGER')
  );
  readonly conversationCanvas = viewChild<ElementRef<HTMLElement>>('conversationCanvas');

  readonly conversations = signal<AiConversation[]>([]);
  readonly historyOpen = signal(false);
  readonly messages = signal<AiMessage[]>([]);
  readonly draft = signal('');
  readonly activeConversationId = signal<string | null>(null);
  readonly conversationSummary = signal<string | null>(null);
  readonly summaryExpanded = signal(false);
  readonly expandedCitationKey = signal<string | null>(null);
  readonly copiedMessageId = signal<number | null>(null);
  readonly loadingHistory = signal(false);
  readonly loadingMessages = signal(false);
  readonly sending = signal(false);
  readonly cancelling = signal(false);
  readonly errorMessage = signal('');
  readonly retryAfterSeconds = signal(0);
  readonly failedSubmission = signal<FailedSubmission | null>(null);
  readonly canRetry = computed(() => {
    const failed = this.failedSubmission();
    return !!failed && failed.retryable && !this.sending() && this.retryAfterSeconds() <= 0;
  });
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalConversations = signal(0);

  private activeChatSub: Subscription | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private userCancelledActiveRequest = false;
  private instantNextScroll = false;

  readonly suggestions = [
    'Which products are running low on stock?',
    'Show the current stock of GAP-000001',
    'What were our sales this month?',
    'Which customers have outstanding balances?',
    'Show recent purchase orders',
    'Compare sales and purchases for this month'
  ];

  constructor() {
    effect(() => {
      this.messages();
      this.sending();
      this.scrollToBottom();
    });
    this.destroyRef.onDestroy(() => {
      this.clearCountdown();
      this.activeChatSub?.unsubscribe();
    });
  }

  ngOnInit(): void {
    this.loadConversations();
  }

  private scrollToBottom(): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    const instant = this.instantNextScroll;
    if (instant) {
      this.instantNextScroll = false;
    }
    requestAnimationFrame(() => {
      const el = this.conversationCanvas()?.nativeElement;
      if (!el) return;
      if (instant) {
        el.scrollTop = el.scrollHeight;
      } else if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      }
    });
  }

  toggleHistory(): void { this.historyOpen.update(open => !open); }

  loadConversations(page = 0): void {
    this.loadingHistory.set(true);
    this.ai.getConversations(page).subscribe({
      next: result => {
        this.conversations.set(result.content ?? []);
        this.page.set(result.page ?? 0);
        this.totalPages.set(result.totalPages ?? 0);
        this.totalConversations.set(result.totalElements ?? 0);
        this.loadingHistory.set(false);
      },
      error: error => {
        this.loadingHistory.set(false);
        this.showNonChatError(error, 'Unable to load conversation history.');
      }
    });
  }

  newConversation(): void {
    if (this.sending()) return;
    this.historyOpen.set(false);
    this.activeConversationId.set(null);
    this.conversationSummary.set(null);
    this.summaryExpanded.set(false);
    this.messages.set([]);
    this.draft.set('');
    this.clearErrorState();
  }

  openConversation(conversation: AiConversation): void {
    if (this.sending()) return;
    this.historyOpen.set(false);
    this.activeConversationId.set(conversation.id);
    this.conversationSummary.set(null);
    this.summaryExpanded.set(false);
    this.messages.set([]);
    this.clearErrorState();
    this.loadingMessages.set(true);
    this.ai.getMessages(conversation.id).subscribe({
      next: result => {
        this.instantNextScroll = true;
        this.messages.set(result.messages ?? []);
        this.conversationSummary.set(result.conversationSummary ?? null);
        this.loadingMessages.set(false);
      },
      error: error => {
        this.loadingMessages.set(false);
        this.showNonChatError(error, 'Unable to load this conversation.');
      }
    });
  }

  useSuggestion(value: string): void {
    this.draft.set(value);
    this.sendMessage();
  }

  sendMessage(): void {
    const message = this.draft().trim();
    if (!message || this.sending()) return;
    if (message.length > 8000) {
      this.errorMessage.set('Your message cannot exceed 8,000 characters.');
      return;
    }

    this.clearErrorState();

    const optimistic: AiMessage = {
      id: Date.now(),
      role: 'USER',
      content: message,
      createdAt: new Date().toISOString()
    };
    this.messages.update(items => [...items, optimistic]);
    this.draft.set('');

    const idempotencyKey = this.generateIdempotencyKey();
    this.executeChatSubmission(
      this.activeConversationId(),
      message,
      idempotencyKey,
      optimistic.id
    );
  }

  retryLastMessage(): void {
    const failed = this.failedSubmission();
    if (!failed || !failed.retryable || this.sending() || this.retryAfterSeconds() > 0) {
      return;
    }
    this.errorMessage.set('');
    this.executeChatSubmission(
      failed.conversationId,
      failed.message,
      failed.idempotencyKey,
      failed.optimisticMessageId
    );
  }

  dismissError(): void {
    this.clearErrorState();
  }

  private executeChatSubmission(
    conversationId: string | null,
    message: string,
    idempotencyKey: string,
    optimisticMessageId: number
  ): void {
    this.sending.set(true);
    this.userCancelledActiveRequest = false;
    this.activeChatSub?.unsubscribe();

    this.activeChatSub = this.ai.chat({
      conversationId,
      message,
      idempotencyKey
    }).subscribe({
      next: response => {
        if (this.userCancelledActiveRequest) {
          return;
        }
        this.activeConversationId.set(response.conversationId);
        const answer: AiMessage = {
          id: Date.now() + 1,
          role: 'ASSISTANT',
          content: response.response || 'The assistant returned an empty response. Please try again.',
          createdAt: response.timestamp || new Date().toISOString(),
          citations: response.citations ?? []
        };
        this.messages.update(items => [...items, answer]);
        this.failedSubmission.set(null);
        this.sending.set(false);
        this.loadConversations();
      },
      error: error => {
        this.sending.set(false);
        if (this.userCancelledActiveRequest) {
          this.failedSubmission.set(null);
          this.errorMessage.set('The AI request was cancelled.');
          return;
        }
        this.handleChatError(error, {
          conversationId,
          message,
          idempotencyKey,
          optimisticMessageId
        });
      }
    });
  }

  cancelGeneration(): void {
    if (!this.sending() || this.cancelling()) return;
    const id = this.activeConversationId();
    this.userCancelledActiveRequest = true;

    if (!id) {
      this.activeChatSub?.unsubscribe();
      this.activeChatSub = null;
      this.sending.set(false);
      this.cancelling.set(false);
      this.failedSubmission.set(null);
      this.errorMessage.set('The AI request was cancelled.');
      return;
    }

    this.cancelling.set(true);
    this.ai.cancel(id).subscribe({
      next: () => {
        this.activeChatSub?.unsubscribe();
        this.activeChatSub = null;
        this.cancelling.set(false);
        this.sending.set(false);
        this.failedSubmission.set(null);
        this.errorMessage.set('The AI request was cancelled.');
      },
      error: error => {
        this.cancelling.set(false);
        this.sending.set(false);
        this.activeChatSub?.unsubscribe();
        this.activeChatSub = null;
        this.failedSubmission.set(null);
        this.showNonChatError(error, 'The request could not be cancelled.');
      }
    });
  }

  renameConversation(conversation: AiConversation, event: Event): void {
    event.stopPropagation();
    const title = window.prompt('Enter a new conversation title', conversation.title)?.trim();
    if (!title || title === conversation.title) return;
    if (title.length > 200) {
      this.errorMessage.set('Conversation title cannot exceed 200 characters.');
      return;
    }
    this.ai.renameConversation(conversation.id, title).subscribe({
      next: updated => {
        this.conversations.update(items => items.map(item => item.id === updated.id ? updated : item));
      },
      error: error => this.showNonChatError(error, 'Unable to rename conversation.')
    });
  }

  archiveConversation(conversation: AiConversation, event: Event): void {
    event.stopPropagation();
    if (!window.confirm(`Archive "${conversation.title}"?`)) return;
    this.ai.archiveConversation(conversation.id).subscribe({
      next: () => {
        this.conversations.update(items => items.filter(item => item.id !== conversation.id));
        if (this.activeConversationId() === conversation.id) this.newConversation();
      },
      error: error => this.showNonChatError(error, 'Unable to archive conversation.')
    });
  }

  previousPage(): void {
    if (this.page() > 0) this.loadConversations(this.page() - 1);
  }

  nextPage(): void {
    if (this.page() + 1 < this.totalPages()) this.loadConversations(this.page() + 1);
  }

  onComposerKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      this.sendMessage();
    }
  }

  trackMessage(_index: number, message: AiMessage): number { return message.id; }

  toggleCitation(messageId: number, index: number): void {
    const key = `${messageId}-${index}`;
    this.expandedCitationKey.set(this.expandedCitationKey() === key ? null : key);
  }

  isCitationExpanded(messageId: number, index: number): boolean {
    return this.expandedCitationKey() === `${messageId}-${index}`;
  }

  private handleChatError(
    error: unknown,
    submission: Omit<FailedSubmission, 'retryable'>
  ): void {
    const httpError = error as HttpErrorResponse;
    const status = httpError?.status;

    if (status === 429) {
      const waitSeconds = this.parseRetryAfterSeconds(httpError);
      this.failedSubmission.set({ ...submission, retryable: true });
      this.startCountdown(waitSeconds);
      return;
    }

    if (status === 504 || (error as { name?: string })?.name === 'TimeoutError') {
      this.failedSubmission.set({ ...submission, retryable: true });
      this.errorMessage.set('The AI assistant timed out waiting for a response. You can retry your message.');
      return;
    }

    if (status === 502 || status === 503 || status === 500) {
      this.failedSubmission.set({ ...submission, retryable: true });
      this.errorMessage.set('The AI provider is temporarily unavailable. Please try again.');
      return;
    }

    if (status === 0) {
      this.failedSubmission.set({ ...submission, retryable: true });
      this.errorMessage.set('Network connection failed. Check your connection and retry.');
      return;
    }

    if (status === 401) {
      this.failedSubmission.set({ ...submission, retryable: false });
      this.errorMessage.set('Your session has expired. Please sign in again.');
      return;
    }

    if (status === 403) {
      this.failedSubmission.set({ ...submission, retryable: false });
      this.errorMessage.set('Your account does not have permission to use the AI Assistant (AI_ASSISTANT.USE).');
      return;
    }

    if (status === 400 || status === 422) {
      this.failedSubmission.set({ ...submission, retryable: false });
      this.errorMessage.set('Your request could not be validated. Please check your message and try again.');
      return;
    }

    if (status === 409) {
      this.failedSubmission.set({ ...submission, retryable: false });
      this.errorMessage.set('Another AI request is already running for this conversation.');
      return;
    }

    this.failedSubmission.set({ ...submission, retryable: true });
    this.errorMessage.set('The AI request could not be completed. You can retry your message.');
  }

  private showNonChatError(error: unknown, fallback: string): void {
    const httpError = error as HttpErrorResponse;
    if (httpError?.status === 401) {
      this.errorMessage.set('Your session has expired. Please sign in again.');
    } else if (httpError?.status === 403) {
      this.errorMessage.set('Your account does not have permission to use the AI Assistant (AI_ASSISTANT.USE).');
    } else if (httpError?.status === 429) {
      const waitSeconds = this.parseRetryAfterSeconds(httpError);
      this.errorMessage.set(`You're sending messages too quickly. Try again in ${waitSeconds} seconds.`);
    } else if (httpError?.status === 409) {
      this.errorMessage.set('Another AI request is already running for this conversation.');
    } else {
      this.errorMessage.set(fallback);
    }
  }

  private parseRetryAfterSeconds(httpError: HttpErrorResponse): number {
    const raw = httpError?.headers?.get?.('Retry-After');
    if (raw) {
      const numeric = Number(raw.trim());
      if (Number.isFinite(numeric) && numeric > 0) {
        return Math.ceil(numeric);
      }
      const parsedDate = Date.parse(raw);
      if (!Number.isNaN(parsedDate)) {
        const diffSeconds = Math.ceil((parsedDate - Date.now()) / 1000);
        if (diffSeconds > 0) {
          return diffSeconds;
        }
      }
    }
    return 15;
  }

  private startCountdown(seconds: number): void {
    this.clearCountdown();
    const safeSeconds = Math.max(1, Math.ceil(seconds));
    this.retryAfterSeconds.set(safeSeconds);
    this.errorMessage.set(this.rateLimitText(safeSeconds));

    this.countdownTimer = setInterval(() => {
      const next = this.retryAfterSeconds() - 1;
      if (next <= 0) {
        this.clearCountdown();
        this.retryAfterSeconds.set(0);
        this.errorMessage.set('You can now retry your message.');
      } else {
        this.retryAfterSeconds.set(next);
        this.errorMessage.set(this.rateLimitText(next));
      }
    }, 1000);
  }

  private rateLimitText(seconds: number): string {
    return `You're sending messages too quickly. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`;
  }

  private clearCountdown(): void {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private clearErrorState(): void {
    this.clearCountdown();
    this.retryAfterSeconds.set(0);
    this.errorMessage.set('');
    this.failedSubmission.set(null);
  }

  copyMessage(message: AiMessage): void {
    if (!message.content || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(message.content).then(() => {
      this.copiedMessageId.set(message.id);
      setTimeout(() => {
        if (this.copiedMessageId() === message.id) {
          this.copiedMessageId.set(null);
        }
      }, 2000);
    }).catch(() => {});
  }

  rateMessage(message: AiMessage, feedback: 'UP' | 'DOWN'): void {
    const convId = this.activeConversationId();
    if (!convId || message.id <= 0 || message.role === 'USER') return;
    this.messages.update(list => list.map(m => m.id === message.id ? { ...m, feedback } : m));
    this.ai.submitMessageFeedback(convId, message.id, feedback).subscribe({
      error: () => {
        this.messages.update(list => list.map(m => m.id === message.id ? { ...m, feedback: null } : m));
      }
    });
  }

  formatMessageHtml(content: string): string {
    if (!content) return '';
    const escaped = content
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const lines = escaped.split(/\r?\n/);
    const out: string[] = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (inOl) { out.push('</ol>'); inOl = false; }
    };

    const inlineFormat = (text: string) =>
      text
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        closeLists();
        continue;
      }
      if (/^---+$/.test(line)) {
        closeLists();
        out.push('<hr>');
        continue;
      }
      const ulMatch = line.match(/^[-•]\s+(.+)$/);
      if (ulMatch) {
        if (inOl) { out.push('</ol>'); inOl = false; }
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push(`<li>${inlineFormat(ulMatch[1])}</li>`);
        continue;
      }
      const olMatch = line.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        if (!inOl) { out.push('<ol>'); inOl = true; }
        out.push(`<li>${inlineFormat(olMatch[1])}</li>`);
        continue;
      }
      closeLists();
      out.push(`<p>${inlineFormat(line)}</p>`);
    }
    closeLists();
    return out.join('');
  }

  private generateIdempotencyKey(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `ai-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  }
}
