import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { AiAssistantService } from '../../services/ai-assistant.service';
import {
  KnowledgeDocument,
  KnowledgeDocumentType,
  KnowledgeRequiredRole,
  RagQueryResponse
} from '../../models/ai-assistant.model';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.pdf', '.txt', '.md', '.markdown', '.csv', '.html', '.htm', '.json'];

@Component({
  selector: 'app-knowledge-base',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink],
  templateUrl: './knowledge-base.component.html',
  styleUrl: './knowledge-base.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class KnowledgeBaseComponent implements OnInit {
  private readonly ai = inject(AiAssistantService);
  private readonly authState = inject(AuthStateService);
  private readonly destroyRef = inject(DestroyRef);
  private pollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.pollTimer !== null) {
        clearTimeout(this.pollTimer);
        this.pollTimer = null;
      }
    });
  }

  readonly isAdmin = computed(() => this.authState.hasRole('ROLE_ADMIN'));
  readonly canManageDocuments = computed(
    () => this.authState.hasRole('ROLE_ADMIN') || this.authState.hasRole('ROLE_MANAGER')
  );

  readonly documentTypes: { value: KnowledgeDocumentType; label: string }[] = [
    { value: 'POLICY', label: 'Policy' },
    { value: 'SOP', label: 'Standard Operating Procedure (SOP)' },
    { value: 'MANUAL', label: 'Manual' },
    { value: 'GUIDELINE', label: 'Guideline' },
    { value: 'HANDBOOK', label: 'Handbook' },
    { value: 'SPECIFICATION', label: 'Specification' },
    { value: 'FAQ', label: 'FAQ' }
  ];

  readonly roleOptions: { value: KnowledgeRequiredRole; label: string }[] = [
    { value: 'PUBLIC', label: 'All Staff (PUBLIC)' },
    { value: 'ROLE_CASHIER', label: 'Cashier & Above (ROLE_CASHIER)' },
    { value: 'ROLE_MANAGER', label: 'Manager & Admin (ROLE_MANAGER)' },
    { value: 'ROLE_ADMIN', label: 'Admin Only (ROLE_ADMIN)' }
  ];

  // Upload form state
  readonly selectedFile = signal<File | null>(null);
  readonly dragOver = signal(false);
  readonly documentCode = signal('');
  readonly title = signal('');
  readonly documentType = signal<KnowledgeDocumentType>('POLICY');
  readonly requiredRole = signal<KnowledgeRequiredRole>('PUBLIC');
  readonly autoApprove = signal(false);
  readonly effectiveFrom = signal('');
  readonly effectiveUntil = signal('');
  readonly uploading = signal(false);
  readonly uploadError = signal('');
  readonly uploadSuccess = signal('');

  // Library state
  readonly documents = signal<KnowledgeDocument[]>([]);
  readonly loadingList = signal(false);
  readonly listError = signal('');
  readonly filterType = signal('');
  readonly filterStatus = signal('');
  readonly filterActive = signal<'all' | 'true' | 'false'>('true');
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);
  readonly busyDocIds = signal<Set<string>>(new Set());

  // Quick RAG verification state
  readonly testQuestion = signal('');
  readonly querying = signal(false);
  readonly queryError = signal('');
  readonly queryResult = signal<RagQueryResponse | null>(null);

  ngOnInit(): void {
    if (this.canManageDocuments()) {
      this.loadDocuments();
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.selectFile(file);
    }
  }

  onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.selectFile(file);
    }
    input.value = '';
  }

  clearFile(): void {
    this.selectedFile.set(null);
    this.uploadError.set('');
  }

  private selectFile(file: File): void {
    this.uploadError.set('');
    this.uploadSuccess.set('');
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt = ALLOWED_EXTENSIONS.some(ext => lowerName.endsWith(ext));
    if (!hasAllowedExt) {
      this.uploadError.set(`Unsupported file type. Allowed formats: ${ALLOWED_EXTENSIONS.join(', ')}`);
      return;
    }
    if (file.size === 0) {
      this.uploadError.set('The selected file is empty.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      this.uploadError.set('File exceeds the 10 MB maximum upload size.');
      return;
    }
    this.selectedFile.set(file);
    if (!this.title().trim()) {
      const base = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      this.title.set(base);
    }
  }

  submitUpload(): void {
    const file = this.selectedFile();
    if (!file || this.uploading()) return;

    this.uploadError.set('');
    this.uploadSuccess.set('');

    const fromIso = this.toIsoOrNull(this.effectiveFrom());
    const untilIso = this.toIsoOrNull(this.effectiveUntil());
    if (fromIso && untilIso && new Date(untilIso).getTime() <= new Date(fromIso).getTime()) {
      this.uploadError.set('Effective Until must be later than Effective From.');
      return;
    }

    this.uploading.set(true);
    this.ai.uploadKnowledgeDocument({
      file,
      documentCode: this.documentCode(),
      title: this.title(),
      documentType: this.documentType(),
      requiredRole: this.requiredRole(),
      autoApprove: this.isAdmin() ? this.autoApprove() : false,
      effectiveFrom: fromIso,
      effectiveUntil: untilIso
    }).subscribe({
      next: doc => {
        this.uploading.set(false);
        this.uploadSuccess.set(
          doc.ingestionStatus === 'COMPLETED'
            ? `Uploaded "${doc.title}" (${doc.documentCode} v${doc.version}) — ${doc.chunkCount} chunks indexed (${doc.approvalStatus}).`
            : `Queued "${doc.title}" (${doc.documentCode} v${doc.version}) for background indexing (${doc.ingestionStatus}).`
        );
        this.selectedFile.set(null);
        this.documentCode.set('');
        this.title.set('');
        this.effectiveFrom.set('');
        this.effectiveUntil.set('');
        this.loadDocuments(0);
      },
      error: (err: HttpErrorResponse) => {
        this.uploading.set(false);
        this.uploadError.set(this.extractErrorMessage(err, 'Failed to upload knowledge document.'));
      }
    });
  }

  loadDocuments(targetPage = this.page()): void {
    this.loadingList.set(true);
    this.listError.set('');
    const activeVal = this.filterActive();
    this.ai.listKnowledgeDocuments({
      documentType: this.filterType() || undefined,
      approvalStatus: this.filterStatus() || undefined,
      activeOnly: activeVal === 'all' ? null : activeVal === 'true',
      page: targetPage,
      size: 10
    }).subscribe({
      next: res => {
        const items = res.content ?? [];
        this.documents.set(items);
        this.page.set(res.page ?? 0);
        this.totalPages.set(res.totalPages ?? 0);
        this.totalElements.set(res.totalElements ?? 0);
        this.loadingList.set(false);
        this.schedulePollIfIngesting(items);
      },
      error: (err: HttpErrorResponse) => {
        this.loadingList.set(false);
        this.listError.set(this.extractErrorMessage(err, 'Unable to load knowledge documents.'));
      }
    });
  }

  applyFilters(): void {
    this.loadDocuments(0);
  }

  resetFilters(): void {
    this.filterType.set('');
    this.filterStatus.set('');
    this.filterActive.set('true');
    this.loadDocuments(0);
  }

  approveDocument(doc: KnowledgeDocument): void {
    this.setDocBusy(doc.id, true);
    this.ai.approveKnowledgeDocument(doc.id).subscribe({
      next: updated => {
        this.setDocBusy(doc.id, false);
        this.documents.update(list => list.map(item => item.id === updated.id ? updated : item));
      },
      error: (err: HttpErrorResponse) => {
        this.setDocBusy(doc.id, false);
        this.listError.set(this.extractErrorMessage(err, 'Failed to approve document.'));
      }
    });
  }

  rejectDocument(doc: KnowledgeDocument): void {
    this.setDocBusy(doc.id, true);
    this.ai.rejectKnowledgeDocument(doc.id).subscribe({
      next: updated => {
        this.setDocBusy(doc.id, false);
        this.documents.update(list => list.map(item => item.id === updated.id ? updated : item));
      },
      error: (err: HttpErrorResponse) => {
        this.setDocBusy(doc.id, false);
        this.listError.set(this.extractErrorMessage(err, 'Failed to reject document.'));
      }
    });
  }

  deactivateDocument(doc: KnowledgeDocument): void {
    this.setDocBusy(doc.id, true);
    this.ai.deactivateKnowledgeDocument(doc.id).subscribe({
      next: () => {
        this.setDocBusy(doc.id, false);
        this.loadDocuments(this.page());
      },
      error: (err: HttpErrorResponse) => {
        this.setDocBusy(doc.id, false);
        this.listError.set(this.extractErrorMessage(err, 'Failed to deactivate document.'));
      }
    });
  }

  runTestQuery(): void {
    const q = this.testQuestion().trim();
    if (!q || this.querying()) return;
    this.querying.set(true);
    this.queryError.set('');
    this.ai.queryKnowledgeDocuments(q).subscribe({
      next: res => {
        this.querying.set(false);
        this.queryResult.set(res);
      },
      error: (err: HttpErrorResponse) => {
        this.querying.set(false);
        this.queryError.set(this.extractErrorMessage(err, 'Knowledge query failed.'));
      }
    });
  }

  isDocBusy(id: string): boolean {
    return this.busyDocIds().has(id);
  }

  formatBytes(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  previousPage(): void {
    if (this.page() > 0) this.loadDocuments(this.page() - 1);
  }

  nextPage(): void {
    if (this.page() + 1 < this.totalPages()) this.loadDocuments(this.page() + 1);
  }

  private schedulePollIfIngesting(items: KnowledgeDocument[]): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    const hasInProgress = items.some(d =>
      ['EXTRACTING', 'CHUNKING', 'EMBEDDING', 'INDEXING'].includes(d.ingestionStatus)
    );
    if (hasInProgress && typeof setTimeout !== 'undefined') {
      this.pollTimer = setTimeout(() => this.loadDocuments(this.page()), 2500);
    }
  }

  private setDocBusy(id: string, busy: boolean): void {
    this.busyDocIds.update(set => {
      const next = new Set(set);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  private toIsoOrNull(localDateTime: string): string | null {
    if (!localDateTime || !localDateTime.trim()) return null;
    const parsed = new Date(localDateTime);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  private extractErrorMessage(err: HttpErrorResponse, fallback: string): string {
    const body = err.error as { message?: string; error?: string } | string | null;
    if (typeof body === 'string' && body.trim()) return body;
    if (body && typeof body === 'object') {
      if (body.message) return body.message;
      if (body.error) return body.error;
    }
    return err.status === 403 ? 'You do not have permission to perform this action.' : fallback;
  }
}
