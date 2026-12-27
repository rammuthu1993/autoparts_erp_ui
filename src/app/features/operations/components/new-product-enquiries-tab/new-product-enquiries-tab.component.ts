import { CommonModule, DatePipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { debounceTime, distinctUntilChanged, finalize, map, Observable, Subject, Subscription, switchMap, tap } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { ToastService } from '../../../../core/notifications/toast.service';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';

export interface NewProductEnquiryItemDraft {
  key: string;
  existingItemUuid: string | null;
  partNo: string;
  productName: string;
  brandName: string;
  categoryName: string;
  notes: string;
  hasImage: boolean;
  clearImage: boolean;
  imageFile: File | null;
  previewUrl: string | null;
}

export interface NewProductEnquiry {
  uuid: string;
  referenceNumber: string;
  title: string;
  status?: 'DRAFT' | 'SHARED' | 'COMPLETED' | 'CANCELLED';
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  items: Array<{
    uuid: string;
    partNo?: string | null;
    productName: string;
    brandName?: string | null;
    categoryName?: string | null;
    notes?: string | null;
    hasImage: boolean;
    imageFilename?: string | null;
    imageContentType?: string | null;
  }>;
}

@Component({
  selector: 'app-new-product-enquiries-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, AppIconComponent, AppTooltipDirective],
  templateUrl: './new-product-enquiries-tab.component.html',
  styleUrl: './new-product-enquiries-tab.component.scss',
})
export class NewProductEnquiriesTabComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly base = `${API_BASE_URL}/api/v1/inventory/new-product-enquiries`;
  private readonly search$ = new Subject<string>();
  private enquiriesSub?: Subscription;

  readonly editingUuid = signal<string | null>(null);
  readonly activeRefNumber = signal<string>('');
  readonly enquiryTitle = signal<string>('');
  readonly enquiryNotes = signal<string>('');
  readonly draftRows = signal<NewProductEnquiryItemDraft[]>([this.createBlankRow()]);

  readonly enquiries = signal<NewProductEnquiry[]>([]);
  readonly search = signal('');
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly deleteConfirm = signal<NewProductEnquiry | null>(null);

  // Popup modal for viewing clicked image
  readonly popupImageUrl = signal<string | null>(null);
  readonly popupImageTitle = signal<string>('Product Reference Image');

  // Laptop / device camera capture modal
  @ViewChild('cameraVideo') cameraVideoRef?: ElementRef<HTMLVideoElement>;
  readonly cameraTargetRow = signal<NewProductEnquiryItemDraft | null>(null);
  readonly cameraError = signal<string | null>(null);
  readonly cameraReady = signal<boolean>(false);
  private cameraStream: MediaStream | null = null;

  ngOnInit(): void {
    this.search$
      .pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.page.set(0);
        this.loadEnquiries();
      });
    this.loadEnquiries();
  }

  onSearchChange(value: string): void {
    this.search.set(value);
    this.search$.next(value);
  }

  ngOnDestroy(): void {
    this.stopCameraStream();
  }

  async openCameraForRow(row: NewProductEnquiryItemDraft): Promise<void> {
    this.cameraTargetRow.set(row);
    this.cameraError.set(null);
    this.cameraReady.set(false);
    this.stopCameraStream();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.cameraError.set('Camera access is not supported in this browser or context.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      this.cameraStream = stream;
      setTimeout(() => {
        const video = this.cameraVideoRef?.nativeElement;
        if (video && this.cameraStream) {
          video.srcObject = this.cameraStream;
          video.play().then(() => this.cameraReady.set(true)).catch(() => this.cameraReady.set(true));
        }
      }, 0);
    } catch (err: any) {
      this.cameraError.set(
        err?.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access in browser settings or use Upload instead.'
          : 'No usable camera was found on this device.'
      );
    }
  }

  captureCameraPhoto(): void {
    const row = this.cameraTargetRow();
    const video = this.cameraVideoRef?.nativeElement;
    if (!row || !video || !video.videoWidth || !video.videoHeight) {
      this.toast.error('Camera feed is not ready yet.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      blob => {
        if (!blob) {
          this.toast.error('Could not capture photo.');
          return;
        }
        const filename = `camera-${Date.now()}.jpg`;
        const file = new File([blob], filename, { type: 'image/jpeg' });
        row.imageFile = file;
        row.hasImage = true;
        row.clearImage = false;
        row.previewUrl = URL.createObjectURL(blob);
        this.draftRows.set([...this.draftRows()]);
        this.closeCameraModal();
        this.toast.success('Photo captured and attached.');
      },
      'image/jpeg',
      0.9
    );
  }

  closeCameraModal(): void {
    this.stopCameraStream();
    this.cameraTargetRow.set(null);
    this.cameraError.set(null);
    this.cameraReady.set(false);
  }

  private stopCameraStream(): void {
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach(t => t.stop());
      this.cameraStream = null;
    }
  }

  private createBlankRow(): NewProductEnquiryItemDraft {
    return {
      key: `npe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      existingItemUuid: null,
      partNo: '',
      productName: '',
      brandName: '',
      categoryName: '',
      notes: '',
      hasImage: false,
      clearImage: false,
      imageFile: null,
      previewUrl: null,
    };
  }

  trackRow(index: number, row: NewProductEnquiryItemDraft): string {
    return row.key || String(index);
  }

  onRowProductNameChange(index: number, value: string): void {
    const rows = this.draftRows();
    const row = rows[index];
    if (!row) return;
    row.productName = value;
    if (index === rows.length - 1 && value.trim().length > 0) {
      this.draftRows.set([...rows, this.createBlankRow()]);
    }
  }

  addManualRow(): void {
    this.draftRows.set([...this.draftRows(), this.createBlankRow()]);
  }

  removeRow(row: NewProductEnquiryItemDraft): void {
    const remaining = this.draftRows().filter(r => r.key !== row.key);
    this.draftRows.set(remaining.length > 0 ? remaining : [this.createBlankRow()]);
  }

  onRowImageSelected(row: NewProductEnquiryItemDraft, event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.toast.error('Please select a valid image file.');
      return;
    }
    row.imageFile = file;
    row.hasImage = true;
    row.clearImage = false;
    const reader = new FileReader();
    reader.onload = () => {
      row.previewUrl = typeof reader.result === 'string' ? reader.result : null;
      this.draftRows.set([...this.draftRows()]);
    };
    reader.readAsDataURL(file);
  }

  clearRowImage(row: NewProductEnquiryItemDraft): void {
    row.imageFile = null;
    row.previewUrl = null;
    row.hasImage = false;
    row.clearImage = true;
    this.draftRows.set([...this.draftRows()]);
  }

  openImagePopup(url: string | null, title: string): void {
    if (!url) return;
    this.popupImageTitle.set(title || 'Product Reference Image');
    this.popupImageUrl.set(url);
  }

  newEnquiry(): void {
    this.editingUuid.set(null);
    this.activeRefNumber.set('');
    this.enquiryTitle.set('');
    this.enquiryNotes.set('');
    this.draftRows.set([this.createBlankRow()]);
  }

  private buildFormData(): FormData | null {
    const filled = this.draftRows().filter(
      r => r.partNo.trim() || r.productName.trim() || r.brandName.trim() || r.categoryName.trim() || r.notes.trim()
    );
    if (!filled.length) {
      this.toast.error('Enter at least one product name first.');
      return null;
    }
    for (const r of filled) {
      if (!r.productName.trim()) {
        this.toast.error('Product name is required for every filled row.');
        return null;
      }
    }

    const title = this.enquiryTitle().trim() || filled[0].productName.trim();
    const metadata = {
      title,
      notes: this.enquiryNotes().trim() || null,
      editingUuid: this.editingUuid(),
      items: filled.map(r => ({
        key: r.key,
        existingItemUuid: r.existingItemUuid,
        partNo: r.partNo.trim() || null,
        productName: r.productName.trim(),
        brandName: r.brandName.trim() || null,
        categoryName: r.categoryName.trim() || null,
        notes: r.notes.trim() || null,
        clearImage: r.clearImage,
      })),
    };

    const fd = new FormData();
    fd.append('metadata', JSON.stringify(metadata));
    for (const r of filled) {
      if (r.imageFile) {
        fd.append(`image_${r.key}`, r.imageFile);
      }
    }
    return fd;
  }

  private persistCurrentEnquiry(): Observable<NewProductEnquiry> | null {
    const fd = this.buildFormData();
    if (!fd) return null;
    const uuid = this.editingUuid();
    const req$ = uuid
      ? this.http.put<NewProductEnquiry>(`${this.base}/${uuid}`, fd)
      : this.http.post<NewProductEnquiry>(this.base, fd);

    return req$.pipe(
      tap(saved => {
        this.applySavedEnquiry(saved);
        this.loadEnquiries();
      })
    );
  }

  saveEnquiry(): void {
    const save$ = this.persistCurrentEnquiry();
    if (!save$) return;
    this.busy.set(true);
    save$.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: saved => this.toast.success(`Saved enquiry ${saved.referenceNumber}.`),
      error: e => this.toast.error(e?.error?.message || 'Could not save new product enquiry.'),
    });
  }

  private applySavedEnquiry(saved: NewProductEnquiry): void {
    this.editingUuid.set(saved.uuid);
    this.activeRefNumber.set(saved.referenceNumber);
    this.enquiryTitle.set(saved.title || '');
    this.enquiryNotes.set(saved.notes || '');
    const mapped: NewProductEnquiryItemDraft[] = (saved.items ?? []).map(item => ({
      key: item.uuid,
      existingItemUuid: item.uuid,
      partNo: item.partNo || '',
      productName: item.productName,
      brandName: item.brandName || '',
      categoryName: item.categoryName || '',
      notes: item.notes || '',
      hasImage: item.hasImage,
      clearImage: false,
      imageFile: null,
      previewUrl: null,
    }));
    mapped.push(this.createBlankRow());
    this.draftRows.set(mapped);

    // Fetch authenticated images as blob object URLs so <img> renders cleanly
    for (const row of mapped) {
      if (row.hasImage && row.existingItemUuid) {
        this.http.get(`${this.base}/items/${row.existingItemUuid}/image`, { responseType: 'blob' }).subscribe({
          next: blob => {
            row.previewUrl = URL.createObjectURL(blob);
            this.draftRows.set([...this.draftRows()]);
          },
          error: () => {},
        });
      }
    }
  }

  loadEnquiries(): void {
    this.enquiriesSub?.unsubscribe();
    this.loading.set(true);
    let params = new HttpParams().set('page', String(this.page())).set('size', '20');
    if (this.search().trim()) params = params.set('search', this.search().trim());

    this.enquiriesSub = this.http
      .get<{ content: NewProductEnquiry[]; totalPages: number }>(`${this.base}/paged`, { params })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: res => {
          this.enquiries.set(res.content ?? []);
          this.totalPages.set(res.totalPages ?? 0);
        },
        error: () => this.toast.error('Could not load new product enquiries.'),
      });
  }

  editEnquiry(item: NewProductEnquiry): void {
    this.applySavedEnquiry(item);
  }

  confirmDelete(): void {
    const target = this.deleteConfirm();
    if (!target) return;
    this.busy.set(true);
    this.http
      .delete(`${this.base}/${target.uuid}`)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          if (this.editingUuid() === target.uuid) this.newEnquiry();
          this.deleteConfirm.set(null);
          this.toast.success(`Deleted ${target.referenceNumber}.`);
          this.loadEnquiries();
        },
        error: () => this.toast.error('Could not delete enquiry.'),
      });
  }

  viewPdfForCurrent(): void {
    const save$ = this.persistCurrentEnquiry();
    if (!save$) return;
    this.busy.set(true);
    save$
      .pipe(
        switchMap(saved =>
          this.http
            .get(`${this.base}/${saved.uuid}/pdf?inline=true`, { responseType: 'blob' })
            .pipe(map(blob => ({ blob, saved })))
        ),
        finalize(() => this.busy.set(false))
      )
      .subscribe({
        next: ({ blob, saved }) => void this.openPdfPreview(blob, `${saved.referenceNumber}.pdf`),
        error: e => this.toast.error(e?.error?.message || 'Could not save or preview PDF.'),
      });
  }

  downloadPdfForCurrent(): void {
    const save$ = this.persistCurrentEnquiry();
    if (!save$) return;
    this.busy.set(true);
    save$
      .pipe(
        switchMap(saved =>
          this.http
            .get(`${this.base}/${saved.uuid}/pdf?inline=false`, { responseType: 'blob' })
            .pipe(map(blob => ({ blob, saved })))
        ),
        finalize(() => this.busy.set(false))
      )
      .subscribe({
        next: ({ blob, saved }) => {
          const filename = `${saved.referenceNumber}.pdf`;
          this.triggerDownload(blob, filename);
          this.toast.success(`Saved & downloaded ${filename}`);
        },
        error: e => this.toast.error(e?.error?.message || 'Could not save or generate PDF.'),
      });
  }

  shareCurrent(): void {
    const save$ = this.persistCurrentEnquiry();
    if (!save$) return;
    this.busy.set(true);
    save$
      .pipe(
        switchMap(saved =>
          this.http
            .get(`${this.base}/${saved.uuid}/pdf?inline=false`, { responseType: 'blob' })
            .pipe(map(blob => ({ blob, saved })))
        ),
        finalize(() => this.busy.set(false))
      )
      .subscribe({
        next: async ({ blob, saved }) => {
          await this.shareOrDownload(
            blob,
            `${saved.referenceNumber}.pdf`,
            saved.title || this.enquiryTitle() || 'New Product Enquiry'
          );
        },
        error: e => this.toast.error(e?.error?.message || 'Could not save or prepare PDF for sharing.'),
      });
  }

  viewPdfByUuid(uuid: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf?inline=true`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => void this.openPdfPreview(blob, `new-product-enquiry-${uuid.slice(0, 8)}.pdf`),
        error: () => this.toast.error('Could not preview PDF.'),
      });
  }

  private async openPdfPreview(blob: Blob, filename: string): Promise<void> {
    const desktopShare = (globalThis as any)?.desktopShare;
    if (desktopShare && typeof desktopShare.viewPdf === 'function') {
      try {
        const buffer = await blob.arrayBuffer();
        const res = await desktopShare.viewPdf({
          filename,
          bytes: Array.from(new Uint8Array(buffer)),
        });
        if (res?.ok) {
          return;
        }
      } catch {
        // Fall through to browser preview
      }
    }
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  downloadPdfByUuid(uuid: string, filename: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf?inline=false`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: blob => {
          this.triggerDownload(blob, filename);
          this.toast.success(`Downloaded ${filename}`);
        },
        error: () => this.toast.error('Could not download PDF.'),
      });
  }

  shareByUuid(uuid: string, filename: string, title: string): void {
    this.busy.set(true);
    this.http
      .get(`${this.base}/${uuid}/pdf?inline=false`, { responseType: 'blob' })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: async blob => {
          await this.shareOrDownload(blob, filename, title);
        },
        error: () => this.toast.error('Could not prepare PDF for sharing.'),
      });
  }

  updateEnquiryStatus(item: NewProductEnquiry, status: NonNullable<NewProductEnquiry['status']>): void {
    this.http.patch<NewProductEnquiry>(`${this.base}/${item.uuid}/status`, { status }).subscribe({
      next: updated => {
        this.enquiries.set(this.enquiries().map(e => (e.uuid === item.uuid ? updated : e)));
        this.toast.success(`Updated ${item.referenceNumber} status to ${updated.status}.`);
      },
      error: () => this.toast.error('Could not update enquiry status.'),
    });
  }

  private async shareOrDownload(blob: Blob, filename: string, title: string): Promise<void> {
    const file = new File([blob], filename, { type: 'application/pdf' });
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title: `New Product Enquiry — ${title}`,
          text: `New Product Sourcing & Customer Enquiry (${filename})`,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    const desktopShare = (globalThis as any)?.desktopShare;
    if (desktopShare && typeof desktopShare.shareFile === 'function') {
      try {
        const buffer = await blob.arrayBuffer();
        const res = await desktopShare.shareFile({
          filename,
          bytes: Array.from(new Uint8Array(buffer)),
        });
        if (res?.ok) {
          this.toast.success(`Saved ${filename} and opened folder for sharing.`);
          return;
        }
      } catch {
        // Fall through to browser download
      }
    }

    this.triggerDownload(blob, filename);
    this.toast.info('PDF downloaded. Attach it in WhatsApp/Email, or open http://127.0.0.1:4200 on the host PC for native Share.');
  }

  private triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
