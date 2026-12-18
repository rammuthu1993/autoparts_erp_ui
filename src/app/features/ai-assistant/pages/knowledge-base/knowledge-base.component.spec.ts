import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { AiAssistantService } from '../../services/ai-assistant.service';
import { KnowledgeDocument } from '../../models/ai-assistant.model';
import { KnowledgeBaseComponent } from './knowledge-base.component';

describe('KnowledgeBaseComponent', () => {
  const sampleDoc: KnowledgeDocument = {
    id: 'doc-1',
    documentCode: 'WARRANTY_POLICY',
    title: 'Warranty Policy',
    documentType: 'POLICY',
    contentFormat: 'MARKDOWN',
    version: 1,
    requiredRole: 'PUBLIC',
    active: true,
    approvalStatus: 'PENDING_APPROVAL',
    ingestionStatus: 'COMPLETED',
    fileName: 'warranty.md',
    fileHashSha256: 'abc',
    fileSizeBytes: 1024,
    chunkCount: 3,
    createdBy: 'admin',
    createdAt: '2026-12-18T00:00:00Z',
    updatedAt: '2026-12-18T00:00:00Z'
  };

  let aiServiceMock: {
    listKnowledgeDocuments: ReturnType<typeof vi.fn>;
    uploadKnowledgeDocument: ReturnType<typeof vi.fn>;
    approveKnowledgeDocument: ReturnType<typeof vi.fn>;
    rejectKnowledgeDocument: ReturnType<typeof vi.fn>;
    deactivateKnowledgeDocument: ReturnType<typeof vi.fn>;
    queryKnowledgeDocuments: ReturnType<typeof vi.fn>;
  };

  let authStateMock: {
    hasRole: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    aiServiceMock = {
      listKnowledgeDocuments: vi.fn().mockReturnValue(of({
        content: [sampleDoc],
        page: 0,
        size: 10,
        totalElements: 1,
        totalPages: 1,
        first: true,
        last: true
      })),
      uploadKnowledgeDocument: vi.fn().mockReturnValue(of({ ...sampleDoc, version: 2, approvalStatus: 'APPROVED' })),
      approveKnowledgeDocument: vi.fn().mockReturnValue(of({ ...sampleDoc, approvalStatus: 'APPROVED' })),
      rejectKnowledgeDocument: vi.fn().mockReturnValue(of({ ...sampleDoc, approvalStatus: 'REJECTED' })),
      deactivateKnowledgeDocument: vi.fn().mockReturnValue(of(void 0)),
      queryKnowledgeDocuments: vi.fn().mockReturnValue(of({ answer: '12 months warranty.', citations: [] }))
    };

    authStateMock = {
      hasRole: vi.fn((role: string) => role === 'ROLE_ADMIN')
    };

    await TestBed.configureTestingModule({
      imports: [KnowledgeBaseComponent],
      providers: [
        provideRouter([]),
        { provide: AiAssistantService, useValue: aiServiceMock },
        { provide: AuthStateService, useValue: authStateMock }
      ]
    }).compileComponents();
  });

  it('loads documents on init for admin/manager and approves pending document', () => {
    const fixture = TestBed.createComponent(KnowledgeBaseComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    expect(aiServiceMock.listKnowledgeDocuments).toHaveBeenCalledTimes(1);
    expect(component.documents().length).toBe(1);

    component.approveDocument(sampleDoc);
    expect(aiServiceMock.approveKnowledgeDocument).toHaveBeenCalledWith('doc-1');
    expect(component.documents()[0].approvalStatus).toBe('APPROVED');
  });

  it('validates effective date window and uploads selected file with metadata', () => {
    const fixture = TestBed.createComponent(KnowledgeBaseComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    const file = new File(['# Warranty\n12 months'], 'warranty.md', { type: 'text/markdown' });
    component.selectedFile.set(file);
    component.title.set('Warranty Policy');
    component.documentType.set('POLICY');
    component.requiredRole.set('PUBLIC');
    component.autoApprove.set(true);
    component.effectiveFrom.set('2026-12-20T10:00');
    component.effectiveUntil.set('2026-12-19T10:00');

    component.submitUpload();
    expect(component.uploadError()).toContain('Effective Until');
    expect(aiServiceMock.uploadKnowledgeDocument).not.toHaveBeenCalled();

    component.effectiveUntil.set('2027-12-20T10:00');
    component.submitUpload();
    expect(aiServiceMock.uploadKnowledgeDocument).toHaveBeenCalledTimes(1);
    expect(component.uploadSuccess()).toContain('Warranty Policy');
  });
});
