import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import {
  CollectionCandidate,
  CollectionChannel,
  CollectionNotification,
  CollectionOverview,
  CollectionSettings,
  ConsentStatus,
  ReminderDraft
} from '../../models/customer-collection.model';
import { CustomerCollectionService } from '../../services/customer-collection.service';

type CollectionTab = 'candidates' | 'approvals' | 'history' | 'settings';

@Component({
  selector: 'app-collection-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyPipe, DatePipe],
  templateUrl: './collection-dashboard.component.html',
  styleUrl: './collection-dashboard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CollectionDashboardComponent implements OnInit {
  private readonly service = inject(CustomerCollectionService);
  private readonly authState = inject(AuthStateService);

  readonly activeTab = signal<CollectionTab>('candidates');
  readonly loading = signal(false);
  readonly busyAction = signal<string | null>(null);
  readonly statusMessage = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);

  readonly overview = signal<CollectionOverview | null>(null);
  readonly candidates = signal<CollectionCandidate[]>([]);
  readonly pendingApprovals = signal<ReminderDraft[]>([]);
  readonly notifications = signal<CollectionNotification[]>([]);
  readonly settings = signal<CollectionSettings | null>(null);

  readonly expandedCustomerUuid = signal<string | null>(null);
  readonly editingApproval = signal<ReminderDraft | null>(null);
  readonly editSubject = signal('');
  readonly editSms = signal('');
  readonly editWhatsapp = signal('');
  readonly rejectReason = signal('');
  readonly rejectingUuid = signal<string | null>(null);

  readonly canAnalyze = computed(() => this.authState.hasPermission('CUSTOMER_COLLECTION.ANALYZE'));
  readonly canDraft = computed(() => this.authState.hasPermission('CUSTOMER_COLLECTION.DRAFT'));
  readonly canApprove = computed(() => this.authState.hasPermission('CUSTOMER_COLLECTION.APPROVE'));
  readonly canReject = computed(() => this.authState.hasPermission('CUSTOMER_COLLECTION.REJECT'));
  readonly canRetry = computed(() => this.authState.hasPermission('CUSTOMER_COLLECTION.RETRY'));
  readonly canConfigure = computed(() => this.authState.hasPermission('CUSTOMER_COLLECTION.CONFIGURE'));

  ngOnInit(): void {
    this.refreshAll();
  }

  setTab(tab: CollectionTab): void {
    this.activeTab.set(tab);
    this.clearMessages();
  }

  refreshAll(): void {
    this.loading.set(true);
    this.clearMessages();
    this.service.getOverview().subscribe({
      next: res => this.overview.set(res),
      error: err => this.errorMessage.set(err?.error?.message ?? 'Failed to load collection overview')
    });
    this.service.getCandidates().subscribe({
      next: res => {
        this.candidates.set(res);
        this.loading.set(false);
      },
      error: err => {
        this.errorMessage.set(err?.error?.message ?? 'Failed to load collection candidates');
        this.loading.set(false);
      }
    });
    this.service.getPendingApprovals().subscribe({
      next: res => this.pendingApprovals.set(res),
      error: () => {}
    });
    this.service.getNotifications().subscribe({
      next: res => this.notifications.set(res),
      error: () => {}
    });
    this.service.getSettings().subscribe({
      next: res => this.settings.set(res),
      error: () => {}
    });
  }

  runAnalysis(customerUuid?: string): void {
    this.busyAction.set(customerUuid ?? 'analyze-all');
    this.clearMessages();
    this.service.analyze(customerUuid ? { customerUuid } : {}).subscribe({
      next: res => {
        this.busyAction.set(null);
        this.statusMessage.set(
          `Analysis complete: ${res.createdExecutions} execution(s) created, ${res.skippedCooldown} skipped, ${res.heldCount} held.`
        );
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Collection analysis failed');
      }
    });
  }

  generateDraft(executionUuid: string, language: string): void {
    this.busyAction.set(executionUuid);
    this.clearMessages();
    this.service.generateDraft(executionUuid, { language }).subscribe({
      next: () => {
        this.busyAction.set(null);
        this.statusMessage.set('Reminder draft generated and queued for human approval.');
        this.refreshAll();
        this.activeTab.set('approvals');
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Failed to generate reminder draft');
      }
    });
  }

  toggleConsent(customerUuid: string, channel: CollectionChannel, current: ConsentStatus, language: string): void {
    const next: ConsentStatus = current === 'OPTED_IN' ? 'OPTED_OUT' : 'OPTED_IN';
    this.busyAction.set(`${customerUuid}-${channel}`);
    this.clearMessages();
    this.service.updateConsent(customerUuid, {
      channel,
      consentStatus: next,
      preferredLanguage: language,
      consentSource: 'ERP_DASHBOARD'
    }).subscribe({
      next: () => {
        this.busyAction.set(null);
        this.statusMessage.set(`Updated ${channel} consent to ${next}.`);
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Failed to update customer consent');
      }
    });
  }

  toggleExpand(customerUuid: string): void {
    this.expandedCustomerUuid.set(this.expandedCustomerUuid() === customerUuid ? null : customerUuid);
  }

  startEdit(draft: ReminderDraft): void {
    this.editingApproval.set(draft);
    this.editSubject.set(draft.subject);
    this.editSms.set(draft.smsContent);
    this.editWhatsapp.set(draft.whatsappContent);
  }

  cancelEdit(): void {
    this.editingApproval.set(null);
  }

  saveEdit(): void {
    const current = this.editingApproval();
    if (!current) return;
    this.busyAction.set(current.approvalUuid);
    this.clearMessages();
    this.service.editDraft(current.approvalUuid, {
      subject: this.editSubject(),
      smsContent: this.editSms(),
      whatsappContent: this.editWhatsapp(),
      selectedChannels: current.selectedChannels,
      language: current.language
    }).subscribe({
      next: () => {
        this.busyAction.set(null);
        this.editingApproval.set(null);
        this.statusMessage.set('Draft updated and re-queued for approval.');
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Draft validation failed');
      }
    });
  }

  approveDraft(approvalUuid: string): void {
    this.busyAction.set(approvalUuid);
    this.clearMessages();
    this.service.approve(approvalUuid).subscribe({
      next: () => {
        this.busyAction.set(null);
        this.statusMessage.set('Reminder approved and queued for channel dispatch.');
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Approval failed');
      }
    });
  }

  openReject(approvalUuid: string): void {
    this.rejectingUuid.set(approvalUuid);
    this.rejectReason.set('');
  }

  confirmReject(): void {
    const uuid = this.rejectingUuid();
    if (!uuid) return;
    this.busyAction.set(uuid);
    this.clearMessages();
    this.service.reject(uuid, this.rejectReason()).subscribe({
      next: () => {
        this.busyAction.set(null);
        this.rejectingUuid.set(null);
        this.statusMessage.set('Reminder draft rejected.');
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Rejection failed');
      }
    });
  }

  retryNotification(notificationUuid: string): void {
    this.busyAction.set(notificationUuid);
    this.clearMessages();
    this.service.retryNotification(notificationUuid).subscribe({
      next: () => {
        this.busyAction.set(null);
        this.statusMessage.set('Notification queued for retry.');
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Retry failed');
      }
    });
  }

  saveSettings(): void {
    const current = this.settings();
    if (!current) return;
    this.busyAction.set('settings');
    this.clearMessages();
    this.service.updateSettings(current).subscribe({
      next: updated => {
        this.busyAction.set(null);
        this.settings.set(updated);
        this.statusMessage.set('Collection settings updated.');
        this.refreshAll();
      },
      error: err => {
        this.busyAction.set(null);
        this.errorMessage.set(err?.error?.message ?? 'Failed to update settings');
      }
    });
  }

  private clearMessages(): void {
    this.statusMessage.set(null);
    this.errorMessage.set(null);
  }
}
