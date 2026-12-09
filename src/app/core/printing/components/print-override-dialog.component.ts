import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { DOCUMENT_TYPE_LABELS, PrintOrientation } from '../models/printing.model';
import { PrintManagerService } from '../services/print-manager.service';

@Component({
  selector: 'app-print-override-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './print-override-dialog.component.html',
  styleUrl: './print-override-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PrintOverrideDialogComponent {
  readonly printManager = inject(PrintManagerService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly selectedPrinterId = signal<number | null>(null);
  readonly selectedProfileId = signal<number>(0);
  readonly selectedFormatId = signal<string | null>(null);
  readonly copies = signal<number>(1);
  readonly orientation = signal<PrintOrientation>('PORTRAIT');
  readonly showPreview = signal<boolean>(true);

  constructor() {
    effect(() => {
      const state = this.printManager.dialogState();
      if (state) {
        this.selectedPrinterId.set(state.selectedPrinterId);
        this.selectedProfileId.set(state.selectedProfileId);
        this.selectedFormatId.set(state.request.selectedFormatId ?? state.request.formatOptions?.[0]?.id ?? null);
        this.copies.set(state.copies);
        this.orientation.set(state.orientation);
        this.showPreview.set(true);
      }
    });
  }

  readonly effectiveRequest = computed(() => {
    const state = this.printManager.dialogState();
    if (!state) return null;
    const formatId = this.selectedFormatId();
    const chosen = formatId && state.request.formatOptions?.length
      ? state.request.formatOptions.find(opt => opt.id === formatId)
      : null;
    if (!chosen) return state.request;
    return {
      ...state.request,
      htmlContent: chosen.htmlContent,
      documentNumber: chosen.documentNumber ?? state.request.documentNumber,
      documentTitle: chosen.documentTitle ?? state.request.documentTitle,
      receiptLines: chosen.receiptLines ?? state.request.receiptLines
    };
  });

  readonly documentTypeLabel = computed(() => {
    const state = this.printManager.dialogState();
    if (!state) return '';
    return DOCUMENT_TYPE_LABELS[state.request.documentType] ?? state.request.documentType;
  });

  readonly compatibleProfiles = computed(() => {
    const state = this.printManager.dialogState();
    if (!state) return [];
    const isLabelDocument = state.request.documentType === 'PRODUCT_BARCODE_LABEL'
      || state.request.documentType === 'PRODUCT_PRICE_LABEL';
    return state.profiles.filter(profile => {
      const isLabelProfile = profile.printerCategory === 'BARCODE_LABEL'
        || profile.paperSize.startsWith('LABEL_');
      return isLabelDocument ? isLabelProfile : !isLabelProfile;
    });
  });

  readonly selectedProfile = computed(() => {
    const state = this.printManager.dialogState();
    if (!state) return null;
    const available = this.compatibleProfiles();
    const base = available.find(p => p.id === this.selectedProfileId()) ?? available[0];
    if (!base) return null;
    return { ...base, orientation: this.orientation(), copies: this.copies() };
  });

  readonly previewHtml = computed<SafeHtml>(() => {
    const req = this.effectiveRequest();
    const state = this.printManager.dialogState();
    const profile = this.selectedProfile();
    if (!req || !state || !profile || !this.showPreview()) {
      return this.sanitizer.bypassSecurityTrustHtml('');
    }
    const html = this.printManager.buildPreviewHtml(req, profile, state.templates);
    return this.sanitizer.bypassSecurityTrustHtml(html);
  });

  readonly previewSrcDoc = computed<string>(() => {
    const req = this.effectiveRequest();
    const state = this.printManager.dialogState();
    const profile = this.selectedProfile();
    if (!req || !state || !profile || !this.showPreview()) return '';
    return this.printManager.buildPreviewHtml(req, profile, state.templates);
  });

  onProfileChange(profileId: number): void {
    this.selectedProfileId.set(Number(profileId));
    const state = this.printManager.dialogState();
    const match = this.compatibleProfiles().find(p => p.id === Number(profileId));
    if (match) {
      this.orientation.set(match.orientation);
      this.copies.set(match.copies);
    }
  }

  submitPrint(): void {
    this.printManager.confirmDialogPrint(
      this.selectedPrinterId(),
      this.selectedProfileId(),
      Math.max(1, Math.min(20, Number(this.copies()) || 1)),
      this.orientation(),
      this.selectedFormatId()
    );
  }
}
