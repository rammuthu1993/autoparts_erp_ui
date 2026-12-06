import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import {
  ConnectionType,
  DOCUMENT_TYPE_LABELS,
  DocumentPrintMapping,
  LayoutType,
  OsDetectedPrinter,
  PAPER_SIZE_DIMENSIONS,
  PaperSize,
  PrintJob,
  PrintOrientation,
  PrintProfile,
  PrintProfileRequest,
  PrintTemplate,
  PrinterCategory,
  PrinterDevice,
  PrinterDeviceRequest,
  PrinterProtocol
} from '../../../../core/printing/models/printing.model';
import { PrintManagerService } from '../../../../core/printing/services/print-manager.service';
import { PrintingConfigService } from '../../../../core/printing/services/printing-config.service';

export type PrintingSubTab = 'devices' | 'profiles' | 'mappings' | 'templates' | 'history';

@Component({
  selector: 'app-printing-settings',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './printing-settings.component.html',
  styleUrl: './printing-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PrintingSettingsComponent implements OnInit {
  private readonly configService = inject(PrintingConfigService);
  private readonly printManager = inject(PrintManagerService);
  private readonly authState = inject(AuthStateService);
  private readonly toast = inject(ToastService);

  readonly subTab = signal<PrintingSubTab>('devices');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly discovering = signal(false);
  readonly isElectron = this.printManager.isElectron();

  readonly printers = signal<PrinterDevice[]>([]);
  readonly profiles = signal<PrintProfile[]>([]);
  readonly mappings = signal<DocumentPrintMapping[]>([]);
  readonly templates = signal<PrintTemplate[]>([]);
  readonly osPrinters = signal<OsDetectedPrinter[]>([]);
  readonly jobs = signal<PrintJob[]>([]);
  readonly jobsPage = signal(0);
  readonly jobsTotalPages = signal(0);
  readonly jobsTotalElements = signal(0);

  // Filters
  readonly printerSearch = signal('');
  readonly printerCategoryFilter = signal<string>('');
  readonly jobDocFilter = signal<string>('');
  readonly jobStatusFilter = signal<string>('');

  // Printer Modal
  readonly showPrinterModal = signal(false);
  readonly editingPrinterId = signal<number | null>(null);
  readonly showAdvancedPrinter = signal(false);
  readonly printerForm = signal<{
    printerName: string;
    systemPrinterName: string;
    printerCategory: PrinterCategory;
    connectionType: ConnectionType;
    protocol: PrinterProtocol;
    host: string;
    port: number;
    isDefault: boolean;
    isEnabled: boolean;
  }>({
    printerName: '',
    systemPrinterName: '',
    printerCategory: 'THERMAL',
    connectionType: 'OS_INSTALLED',
    protocol: 'OS_DRIVER',
    host: '',
    port: 9100,
    isDefault: false,
    isEnabled: true
  });

  // Profile Modal
  readonly showProfileModal = signal(false);
  readonly editingProfileId = signal<number | null>(null);
  readonly showAdvancedProfile = signal(false);
  readonly profileForm = signal<PrintProfileRequest>({
    profileName: '',
    printerCategory: 'LASER',
    paperSize: 'A4',
    paperWidth: 210,
    paperHeight: 297,
    orientation: 'PORTRAIT',
    marginTop: 10,
    marginBottom: 10,
    marginLeft: 10,
    marginRight: 10,
    copies: 1,
    scale: 1,
    encoding: 'UTF-8',
    cutAfterPrint: false,
    drawerKick: false,
    barcodeFormat: 'CODE_128',
    labelWidth: 50,
    labelHeight: 25,
    labelGap: 2,
    dpi: 300,
    headerText: '',
    footerText: ''
  });

  // Template Modal
  readonly showTemplateModal = signal(false);
  readonly editingTemplateId = signal<number | null>(null);
  readonly templateForm = signal<{
    templateName: string;
    documentType: string;
    layoutType: LayoutType;
    showLogo: boolean;
    showGstBreakup: boolean;
    showHsnSac: boolean;
    footerText: string;
    isDefault: boolean;
    isEnabled: boolean;
  }>({
    templateName: '',
    documentType: 'SALES_INVOICE',
    layoutType: 'A4_DOCUMENT',
    showLogo: true,
    showGstBreakup: true,
    showHsnSac: true,
    footerText: '',
    isDefault: false,
    isEnabled: true
  });

  // Confirm delete modal
  readonly deleteConfirm = signal<{ kind: 'printer' | 'profile'; id: number; name: string } | null>(null);

  readonly documentTypeEntries = Object.entries(DOCUMENT_TYPE_LABELS).map(([code, label]) => ({ code, label }));
  readonly paperSizeEntries = Object.entries(PAPER_SIZE_DIMENSIONS).map(([code, meta]) => ({
    code: code as PaperSize,
    ...meta
  }));

  readonly canManage = computed(() =>
    this.authState.hasRole('ADMIN') || this.authState.hasPermission('SETTINGS.PRINTING.UPDATE')
  );
  readonly canCreate = computed(() =>
    this.authState.hasRole('ADMIN') || this.authState.hasPermission('SETTINGS.PRINTING.CREATE')
  );
  readonly canDelete = computed(() =>
    this.authState.hasRole('ADMIN') || this.authState.hasPermission('SETTINGS.PRINTING.DELETE')
  );
  readonly canTest = computed(() =>
    this.authState.hasRole('ADMIN') || this.authState.hasPermission('SETTINGS.PRINTING.TEST')
  );

  readonly filteredPrinters = computed(() => {
    const q = this.printerSearch().trim().toLowerCase();
    const cat = this.printerCategoryFilter();
    return this.printers().filter(p => {
      if (cat && p.printerCategory !== cat) return false;
      if (!q) return true;
      return p.printerName.toLowerCase().includes(q)
        || p.systemPrinterName.toLowerCase().includes(q)
        || p.connectionType.toLowerCase().includes(q);
    });
  });

  readonly enabledPrinters = computed(() => this.printers().filter(p => p.isEnabled));
  readonly defaultPrinter = computed(() => this.printers().find(p => p.isDefault) ?? null);

  onQuickDefaultPrinterChange(printerId: number | null): void {
    if (!printerId) return;
    const target = this.printers().find(p => p.id === Number(printerId));
    if (target && !target.isDefault) {
      this.setDefaultPrinter(target);
    }
  }

  ngOnInit(): void {
    this.loadAll();
    this.refreshOsPrinters(true);
  }

  loadAll(): void {
    this.loading.set(true);
    forkJoin({
      printers: this.configService.listPrinters().pipe(catchError(() => of([] as PrinterDevice[]))),
      profiles: this.configService.listProfiles().pipe(catchError(() => of([] as PrintProfile[]))),
      mappings: this.configService.listMappings().pipe(catchError(() => of([] as DocumentPrintMapping[]))),
      templates: this.configService.listTemplates().pipe(catchError(() => of([] as PrintTemplate[])))
    }).subscribe({
      next: ({ printers, profiles, mappings, templates }) => {
        this.printers.set(printers);
        this.profiles.set(profiles);
        this.mappings.set(mappings);
        this.templates.set(templates);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('Failed to load printing configuration.');
      }
    });
    this.loadJobs(0);
  }

  async refreshOsPrinters(silent = false): Promise<void> {
    if (!this.isElectron) {
      if (!silent) {
        this.toast.info('OS printer auto-discovery requires the Windows Electron desktop app. In browser mode, printers are managed via the browser print dialog.');
      }
      return;
    }
    this.discovering.set(true);
    try {
      const detected = await this.printManager.discoverOsPrinters();
      this.osPrinters.set(detected);
      if (!silent) {
        this.toast.success(`Detected ${detected.length} installed operating-system printer(s).`);
      }
    } finally {
      this.discovering.set(false);
    }
  }

  isPrinterDetectedOnline(printer: PrinterDevice): 'online' | 'offline' | 'browser' | 'disabled' {
    if (!printer.isEnabled) return 'disabled';
    if (!this.isElectron || printer.connectionType === 'BROWSER_DIALOG') return 'browser';
    if (printer.connectionType === 'NETWORK') return 'online';
    const match = this.osPrinters().find(
      os => os.name.toLowerCase() === printer.systemPrinterName.toLowerCase()
        || os.displayName.toLowerCase() === printer.systemPrinterName.toLowerCase()
    );
    return match ? 'online' : 'offline';
  }

  openAddPrinter(prefillOs?: OsDetectedPrinter): void {
    this.editingPrinterId.set(null);
    this.showAdvancedPrinter.set(false);
    this.printerForm.set({
      printerName: prefillOs?.displayName || '',
      systemPrinterName: prefillOs?.name || (this.isElectron ? '' : 'Browser System Dialog'),
      printerCategory: 'THERMAL',
      connectionType: this.isElectron ? 'OS_INSTALLED' : 'BROWSER_DIALOG',
      protocol: 'OS_DRIVER',
      host: '',
      port: 9100,
      isDefault: this.printers().length === 0,
      isEnabled: true
    });
    this.showPrinterModal.set(true);
  }

  openEditPrinter(printer: PrinterDevice): void {
    this.editingPrinterId.set(printer.id);
    this.showAdvancedPrinter.set(printer.connectionType === 'NETWORK' || printer.protocol !== 'OS_DRIVER');
    this.printerForm.set({
      printerName: printer.printerName,
      systemPrinterName: printer.systemPrinterName,
      printerCategory: printer.printerCategory,
      connectionType: printer.connectionType,
      protocol: printer.protocol,
      host: String(printer.connectionConfig?.['host'] ?? ''),
      port: Number(printer.connectionConfig?.['port'] ?? 9100),
      isDefault: printer.isDefault,
      isEnabled: printer.isEnabled
    });
    this.showPrinterModal.set(true);
  }

  updatePrinterFormField<K extends keyof ReturnType<typeof this.printerForm>>(
    key: K,
    value: ReturnType<typeof this.printerForm>[K]
  ): void {
    this.printerForm.update(curr => ({ ...curr, [key]: value }));
  }

  savePrinter(): void {
    const form = this.printerForm();
    if (!form.printerName.trim() || !form.systemPrinterName.trim()) {
      this.toast.error('Printer name and operating system printer name are required.');
      return;
    }
    const connectionConfig: Record<string, unknown> = {};
    if (form.connectionType === 'NETWORK') {
      connectionConfig['host'] = form.host.trim();
      connectionConfig['port'] = Number(form.port) || 9100;
    }
    const payload: PrinterDeviceRequest = {
      printerName: form.printerName.trim(),
      systemPrinterName: form.systemPrinterName.trim(),
      printerCategory: form.printerCategory,
      connectionType: form.connectionType,
      connectionConfig,
      protocol: form.protocol,
      workstationId: this.configService.getWorkstationId(),
      isDefault: form.isDefault,
      isEnabled: form.isEnabled,
      lastDetectedAt: this.isElectron ? new Date().toISOString() : null
    };

    this.saving.set(true);
    const id = this.editingPrinterId();
    const req$ = id ? this.configService.updatePrinter(id, payload) : this.configService.createPrinter(payload);
    req$.subscribe({
      next: () => {
        this.saving.set(false);
        this.showPrinterModal.set(false);
        this.toast.success(id ? 'Printer updated.' : 'Printer registered.');
        this.loadAll();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(err?.error?.message || 'Failed to save printer configuration.');
      }
    });
  }

  setDefaultPrinter(printer: PrinterDevice): void {
    this.configService.setDefaultPrinter(printer.id).subscribe({
      next: () => {
        this.toast.success(`'${printer.printerName}' set as default printer.`);
        this.loadAll();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to set default printer.')
    });
  }

  togglePrinterEnabled(printer: PrinterDevice): void {
    this.configService.updatePrinterStatus(printer.id, !printer.isEnabled).subscribe({
      next: () => {
        this.toast.success(`Printer '${printer.printerName}' ${printer.isEnabled ? 'disabled' : 'enabled'}.`);
        this.loadAll();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to update printer status.')
    });
  }

  async testPrinter(printer: PrinterDevice): Promise<void> {
    const matchingProfile = this.profiles().find(p => p.printerCategory === printer.printerCategory) ?? this.profiles()[0];
    await this.printManager.testPrint(printer, matchingProfile);
    this.loadJobs(this.jobsPage());
  }

  // --- Profiles ---

  openAddProfile(): void {
    this.editingProfileId.set(null);
    this.showAdvancedProfile.set(false);
    this.profileForm.set({
      profileName: '',
      printerCategory: 'LASER',
      paperSize: 'A4',
      paperWidth: 210,
      paperHeight: 297,
      orientation: 'PORTRAIT',
      marginTop: 10,
      marginBottom: 10,
      marginLeft: 10,
      marginRight: 10,
      copies: 1,
      scale: 1,
      encoding: 'UTF-8',
      cutAfterPrint: false,
      drawerKick: false,
      barcodeFormat: 'CODE_128',
      labelWidth: 50,
      labelHeight: 25,
      labelGap: 2,
      dpi: 300,
      headerText: '',
      footerText: ''
    });
    this.showProfileModal.set(true);
  }

  openEditProfile(profile: PrintProfile): void {
    this.editingProfileId.set(profile.id);
    this.showAdvancedProfile.set(true);
    this.profileForm.set({
      profileName: profile.profileName,
      printerCategory: profile.printerCategory,
      paperSize: profile.paperSize,
      paperWidth: profile.paperWidth,
      paperHeight: profile.paperHeight,
      orientation: profile.orientation,
      marginTop: profile.marginTop,
      marginBottom: profile.marginBottom,
      marginLeft: profile.marginLeft,
      marginRight: profile.marginRight,
      copies: profile.copies,
      scale: profile.scale,
      encoding: profile.encoding,
      cutAfterPrint: profile.cutAfterPrint,
      drawerKick: profile.drawerKick,
      barcodeFormat: profile.barcodeFormat || 'CODE_128',
      labelWidth: profile.labelWidth ?? 50,
      labelHeight: profile.labelHeight ?? 25,
      labelGap: profile.labelGap ?? 2,
      dpi: profile.dpi ?? 300,
      headerText: profile.headerText || '',
      footerText: profile.footerText || '',
      isSystemDefault: profile.isSystemDefault
    });
    this.showProfileModal.set(true);
  }

  onProfilePaperSizeChange(paperSize: PaperSize): void {
    const dim = PAPER_SIZE_DIMENSIONS[paperSize];
    this.profileForm.update(curr => ({
      ...curr,
      paperSize,
      paperWidth: dim ? dim.width : curr.paperWidth,
      paperHeight: dim ? dim.height : curr.paperHeight
    }));
  }

  updateProfileField<K extends keyof PrintProfileRequest>(key: K, value: PrintProfileRequest[K]): void {
    this.profileForm.update(curr => ({ ...curr, [key]: value }));
  }

  saveProfile(): void {
    const form = this.profileForm();
    if (!form.profileName.trim()) {
      this.toast.error('Profile name is required.');
      return;
    }
    this.saving.set(true);
    const id = this.editingProfileId();
    const req$ = id ? this.configService.updateProfile(id, form) : this.configService.createProfile(form);
    req$.subscribe({
      next: () => {
        this.saving.set(false);
        this.showProfileModal.set(false);
        this.toast.success(id ? 'Print profile updated.' : 'Print profile created.');
        this.loadAll();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(err?.error?.message || 'Failed to save print profile.');
      }
    });
  }

  // --- Mappings ---

  saveMapping(mapping: DocumentPrintMapping): void {
    this.configService.upsertMapping({
      documentType: mapping.documentType,
      printerDeviceId: mapping.printerDeviceId ?? null,
      printProfileId: mapping.printProfileId,
      defaultCopies: Math.max(1, Math.min(20, Number(mapping.defaultCopies) || 1)),
      autoPrint: mapping.autoPrint,
      requirePreview: mapping.requirePreview,
      allowManualOverride: mapping.allowManualOverride,
      isEnabled: mapping.isEnabled
    }).subscribe({
      next: () => {
        this.toast.success(`Mapping saved for ${this.docLabel(mapping.documentType)}.`);
        this.loadAll();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to save document mapping.')
    });
  }

  // --- Templates ---

  openAddTemplate(): void {
    this.editingTemplateId.set(null);
    this.templateForm.set({
      templateName: '',
      documentType: 'SALES_INVOICE',
      layoutType: 'A4_DOCUMENT',
      showLogo: true,
      showGstBreakup: true,
      showHsnSac: true,
      footerText: '',
      isDefault: false,
      isEnabled: true
    });
    this.showTemplateModal.set(true);
  }

  openEditTemplate(tpl: PrintTemplate): void {
    this.editingTemplateId.set(tpl.id);
    this.templateForm.set({
      templateName: tpl.templateName,
      documentType: tpl.documentType,
      layoutType: tpl.layoutType,
      showLogo: tpl.templateConfig?.['showLogo'] !== false,
      showGstBreakup: tpl.templateConfig?.['showGstBreakup'] !== false,
      showHsnSac: tpl.templateConfig?.['showHsnSac'] !== false,
      footerText: String(tpl.templateConfig?.['footerText'] ?? ''),
      isDefault: tpl.isDefault,
      isEnabled: tpl.isEnabled
    });
    this.showTemplateModal.set(true);
  }

  updateTemplateField<K extends keyof ReturnType<typeof this.templateForm>>(
    key: K,
    value: ReturnType<typeof this.templateForm>[K]
  ): void {
    this.templateForm.update(curr => ({ ...curr, [key]: value }));
  }

  saveTemplate(): void {
    const form = this.templateForm();
    if (!form.templateName.trim()) {
      this.toast.error('Template name is required.');
      return;
    }
    const payload = {
      templateName: form.templateName.trim(),
      documentType: form.documentType,
      layoutType: form.layoutType,
      templateConfig: {
        showLogo: form.showLogo,
        showGstBreakup: form.showGstBreakup,
        showHsnSac: form.showHsnSac,
        footerText: form.footerText.trim()
      },
      isDefault: form.isDefault,
      isEnabled: form.isEnabled
    };
    this.saving.set(true);
    const id = this.editingTemplateId();
    const req$ = id ? this.configService.updateTemplate(id, payload) : this.configService.createTemplate(payload);
    req$.subscribe({
      next: () => {
        this.saving.set(false);
        this.showTemplateModal.set(false);
        this.toast.success(id ? 'Template updated.' : 'Template created.');
        this.loadAll();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.error(err?.error?.message || 'Failed to save print template.');
      }
    });
  }

  setDefaultTemplate(tpl: PrintTemplate): void {
    this.configService.setDefaultTemplate(tpl.id).subscribe({
      next: () => {
        this.toast.success(`'${tpl.templateName}' set as default template.`);
        this.loadAll();
      },
      error: (err) => this.toast.error(err?.error?.message || 'Failed to set default template.')
    });
  }

  // --- History ---

  loadJobs(page = 0): void {
    this.configService.listPrintJobs(page, 15, this.jobDocFilter() || undefined, this.jobStatusFilter() || undefined)
      .pipe(catchError(() => of({ content: [], page: 0, size: 15, totalElements: 0, totalPages: 0, first: true, last: true })))
      .subscribe(res => {
        this.jobs.set(res.content);
        this.jobsPage.set(res.page);
        this.jobsTotalPages.set(res.totalPages);
        this.jobsTotalElements.set(res.totalElements);
      });
  }

  async reprintJob(job: PrintJob): Promise<void> {
    await this.printManager.print({
      documentType: job.documentType,
      documentId: job.documentId,
      documentNumber: job.documentNumber,
      documentTitle: `Reprint ${this.docLabel(job.documentType)}`,
      htmlContent: `
        <div style="padding:12px;">
          <h3>Reprint: ${this.docLabel(job.documentType)}</h3>
          <p>Document No: <strong>${job.documentNumber || job.documentId || 'N/A'}</strong></p>
          <p>Original Print Job #${job.id} (${new Date(job.requestedAt).toLocaleString()})</p>
        </div>
      `,
      forceDialog: true
    });
    this.loadJobs(this.jobsPage());
  }

  confirmDelete(): void {
    const target = this.deleteConfirm();
    if (!target) return;
    const req$ = target.kind === 'printer'
      ? this.configService.deletePrinter(target.id)
      : this.configService.deleteProfile(target.id);
    req$.subscribe({
      next: () => {
        this.deleteConfirm.set(null);
        this.toast.success(`${target.kind === 'printer' ? 'Printer' : 'Profile'} '${target.name}' removed.`);
        this.loadAll();
      },
      error: (err) => {
        this.deleteConfirm.set(null);
        this.toast.error(err?.error?.message || 'Delete failed.');
      }
    });
  }

  docLabel(code: string): string {
    return DOCUMENT_TYPE_LABELS[code] ?? code;
  }
}
