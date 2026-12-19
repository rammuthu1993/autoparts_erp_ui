import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { debounceTime, distinctUntilChanged, finalize, Subject } from 'rxjs';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { PrintingSettingsComponent } from '../../components/printing-settings/printing-settings.component';
import { ErpTheme, ThemeService } from '../../../../core/theme/theme.service';

type AdminTab = 'users' | 'roles' | 'audit' | 'settings';
type SettingsSection =
  | 'business-profile'
  | 'invoice'
  | 'printing'
  | 'appearance'
  | 'financial-year'
  | 'audit-retention'
  | 'security-policy'
  | 'runtime-status';

interface AuditMetadataResponse {
  actions: string[];
  entityTypes: string[];
}

interface AuditDiffRow {
  field: string;
  status: 'ADDED' | 'REMOVED' | 'CHANGED' | 'UNCHANGED';
  before: string;
  after: string;
}

interface ParsedSnapshot {
  valid: boolean;
  empty: boolean;
  value: unknown;
  formatted: string;
  rawText: string;
}

interface BusinessProfileSettings {
  uuid?: string;
  businessName: string;
  legalName: string;
  gstin: string;
  pan: string;
  registeredAddress: string;
  shopAddress: string;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  phone: string;
  email: string;
  logoUrl: string;
  currency: string;
  timeZone: string;
  updatedAt?: string;
}

interface InvoiceSettings {
  uuid?: string;
  invoicePrefix: string;
  numberPadding: number;
  fyResetPolicy: string;
  printPageSize: string;
  copyCount: number;
  showGstBreakdown: boolean;
  showHsnSac: boolean;
  termsAndConditions: string;
  footerText: string;
  updatedAt?: string;
}

interface FinancialYearSettings {
  uuid?: string;
  fyLabel: string;
  startDate: string;
  endDate: string;
  periodLockDate: string;
  preventLockedPeriodEdits: boolean;
  reopenReason: string;
  lastReopenReason?: string;
  current: boolean;
  updatedAt?: string;
}

interface AuditRetentionSettings {
  uuid?: string;
  retentionDays: number;
  archiveFrequency: string;
  archiveDestination: string;
  lastArchiveAt?: string;
  lastArchiveStatus?: string;
  lastArchiveError?: string;
  updatedAt?: string;
}

interface SecurityPolicyResponse {
  minPasswordLength: number;
  maxPasswordLength: number;
  maxFailedLoginAttempts: number;
  lockDurationSeconds: number;
  jwtExpirationSeconds: number;
  refreshTokenExpirationSeconds: number;
  readOnly: boolean;
  managementNote: string;
}

interface RuntimeStatusResponse {
  applicationName: string;
  activeProfiles: string[];
  databaseConnected: boolean;
  mailEnabled: boolean;
  mailHostConfigured: boolean;
  businessTimeZone: string;
  checkedAt: string;
}

interface RoleSummary {
  uuid: string;
  name: string;
  description?: string | null;
  userCount?: number;
  permissionCount?: number;
  systemRole?: boolean;
  createdAt?: string;
}

interface PermissionItem {
  uuid?: string;
  code: string;
  name: string;
  description?: string | null;
  module: string;
  action: string;
  enabled?: boolean;
}

interface RolePermissionsResponse {
  roleUuid: string;
  roleName: string;
  description?: string | null;
  permissions: PermissionItem[];
}

interface UserEffectivePermissionsResponse {
  userUuid: string;
  username: string;
  roles: string[];
  permissions: string[];
}

interface AdminConfirmState {
  kind: 'user-status' | 'save-role-permissions' | 'discard-settings';
  title: string;
  message: string;
  warning?: string | null;
  confirmLabel: string;
  danger?: boolean;
  payload: unknown;
}

const CRITICAL_ADMIN_PERMISSIONS = [
  'ROLES.PERMISSIONS_ASSIGN',
  'USERS.ROLES_ASSIGN',
  'USERS.STATUS_UPDATE'
];

@Component({
  selector: 'app-administration',
  standalone: true,
  imports: [CommonModule, FormsModule, SkeletonComponent, AppIconComponent, AppTooltipDirective, PrintingSettingsComponent],
  templateUrl: './administration.component.html',
  styleUrl: './administration.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AdministrationComponent {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthStateService);
  private readonly toast = inject(ToastService);
  readonly themeService = inject(ThemeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly search$ = new Subject<string>();

  readonly tab = signal<AdminTab>('users');
  readonly loading = signal(false);
  readonly saving = signal(false);

  // Users state
  readonly users = signal<any[]>([]);
  readonly userStatusFilter = signal<'ALL' | 'ENABLED' | 'DISABLED'>('ALL');
  readonly userRoleFilter = signal<string>('ALL');
  readonly userLockFilter = signal<'ALL' | 'LOCKED' | 'UNLOCKED'>('ALL');
  readonly userVerifiedFilter = signal<'ALL' | 'VERIFIED' | 'UNVERIFIED'>('ALL');
  readonly userSortBy = signal<string>('id');
  readonly userSortDir = signal<'asc' | 'desc'>('asc');

  // Roles & Permissions state
  readonly roles = signal<RoleSummary[]>([]);
  readonly permissions = signal<PermissionItem[]>([]);
  readonly rolePermissions = signal<PermissionItem[]>([]);
  readonly savedRolePermissionCodes = signal<string[]>([]);
  readonly rolePermissionsLoading = signal(false);
  readonly rolePermissionsError = signal<string | null>(null);
  readonly selectedRole = signal<RoleSummary | null>(null);
  readonly permSearch = signal('');
  readonly permModuleFilter = signal('ALL');

  // Audit logs state
  readonly auditLogs = signal<any[]>([]);
  readonly auditMetadata = signal<AuditMetadataResponse>({
    actions: ['CREATE', 'UPDATE', 'DELETE', 'CANCEL', 'APPROVE', 'REFUND', 'ADJUST'],
    entityTypes: []
  });
  readonly auditAction = signal('');
  readonly auditEntity = signal('');
  readonly auditEntityId = signal('');
  readonly auditUsername = signal('');
  readonly auditFromDate = signal('');
  readonly auditToDate = signal('');
  readonly selectedAuditLog = signal<any>(null);
  readonly auditViewMode = signal<'diff' | 'json'>('diff');

  // Settings state
  readonly settingsSection = signal<SettingsSection>('business-profile');
  readonly settingsLoading = signal(false);
  readonly settingsError = signal<string | null>(null);
  readonly settingsEditMode = signal(false);
  readonly businessProfileForm = signal<BusinessProfileSettings>({
    businessName: '', legalName: '', gstin: '', pan: '', registeredAddress: '', shopAddress: '',
    city: '', state: '', stateCode: '', pincode: '', phone: '', email: '', logoUrl: '', currency: 'INR', timeZone: 'Asia/Kolkata'
  });
  readonly savedBusinessProfile = signal<BusinessProfileSettings | null>(null);
  readonly invoiceForm = signal<InvoiceSettings>({
    invoicePrefix: 'INV', numberPadding: 5, fyResetPolicy: 'ANNUAL_FY', printPageSize: 'A4',
    copyCount: 2, showGstBreakdown: true, showHsnSac: true, termsAndConditions: '', footerText: ''
  });
  readonly savedInvoice = signal<InvoiceSettings | null>(null);
  readonly financialYearForm = signal<FinancialYearSettings>({
    fyLabel: '', startDate: '', endDate: '', periodLockDate: '', preventLockedPeriodEdits: true, reopenReason: '', current: true
  });
  readonly savedFinancialYear = signal<FinancialYearSettings | null>(null);
  readonly auditRetentionForm = signal<AuditRetentionSettings>({
    retentionDays: 365, archiveFrequency: 'MONTHLY', archiveDestination: ''
  });
  readonly savedAuditRetention = signal<AuditRetentionSettings | null>(null);
  readonly securityPolicy = signal<SecurityPolicyResponse | null>(null);
  readonly runtimeStatus = signal<RuntimeStatusResponse | null>(null);

  // Shared pagination & search
  readonly page = signal(0);
  readonly totalPages = signal(0);
  readonly totalElements = signal(0);
  readonly search = signal('');

  // Modals & forms
  readonly selectedUser = signal<any>(null);
  readonly userDetails = signal<any>(null);
  readonly userEffectivePermissions = signal<UserEffectivePermissionsResponse | null>(null);
  readonly userPermissionsLoading = signal(false);
  readonly showUserForm = signal(false);
  readonly showPasswordForm = signal(false);
  readonly showRolesModal = signal(false);
  readonly confirmModal = signal<AdminConfirmState | null>(null);

  readonly userForm = signal({
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
    roleNames: ['CASHIER'] as string[]
  });
  readonly editForm = signal({
    username: '',
    email: '',
    clearEmail: false
  });
  readonly passwordForm = signal({ newPassword: '' });

  // Dynamic roles & permissions checks
  readonly roleOptions = computed(() => this.roles().map(r => r.name));
  readonly isAdmin = () => this.auth.hasRole('ADMIN');
  readonly isManager = () => this.auth.hasRole('MANAGER');
  readonly currentUsername = () => this.auth.currentUser()?.username ?? '';
  readonly canUsers = () => this.auth.hasPermission('USERS.VIEW');
  readonly canCreateUser = () => this.isAdmin() && this.auth.hasPermission('USERS.CREATE');
  readonly canUpdateUser = () => this.isAdmin() && this.auth.hasPermission('USERS.UPDATE');
  readonly canUpdateStatus = () => this.isAdmin() && this.auth.hasPermission('USERS.STATUS_UPDATE');
  readonly canAssignRoles = () => this.isAdmin() && this.auth.hasPermission('USERS.ROLES_ASSIGN');
  readonly canAudit = () => this.isAdmin() && this.auth.hasPermission('AUDIT_LOGS.VIEW');
  readonly canRoles = () => this.isAdmin() && this.auth.hasPermission('ROLES.VIEW');
  readonly canAssignRolePermissions = () => this.isAdmin() && this.auth.hasPermission('ROLES.PERMISSIONS_ASSIGN');
  readonly canSettingsView = (section: SettingsSection): boolean => {
    if (!this.isAdmin()) return false;
    switch (section) {
      case 'business-profile': return this.auth.hasPermission('SETTINGS.BUSINESS_PROFILE.VIEW');
      case 'invoice': return this.auth.hasPermission('SETTINGS.INVOICE.VIEW');
      case 'printing': return this.isAdmin() || this.auth.hasPermission('SETTINGS.PRINTING.VIEW');
      case 'appearance': return true;
      case 'financial-year': return this.auth.hasPermission('SETTINGS.FINANCIAL_YEAR.VIEW');
      case 'audit-retention': return this.auth.hasPermission('SETTINGS.AUDIT_RETENTION.VIEW');
      case 'security-policy': return this.auth.hasPermission('SETTINGS.SECURITY_POLICY.VIEW');
      case 'runtime-status': return this.auth.hasPermission('SETTINGS.RUNTIME.VIEW');
    }
  };
  readonly canSettingsUpdate = (section: SettingsSection): boolean => {
    if (!this.isAdmin()) return false;
    switch (section) {
      case 'business-profile': return this.auth.hasPermission('SETTINGS.BUSINESS_PROFILE.UPDATE');
      case 'invoice': return this.auth.hasPermission('SETTINGS.INVOICE.UPDATE');
      case 'financial-year': return this.auth.hasPermission('SETTINGS.FINANCIAL_YEAR.UPDATE');
      case 'audit-retention': return this.auth.hasPermission('SETTINGS.AUDIT_RETENTION.UPDATE');
      default: return false;
    }
  };

  readonly auditDateError = computed(() => {
    const from = this.auditFromDate();
    const to = this.auditToDate();
    return Boolean(from && to && from > to);
  });

  readonly selectedAuditOldSnapshot = computed(() => this.parseAuditSnapshot(this.selectedAuditLog()?.oldValues));
  readonly selectedAuditNewSnapshot = computed(() => this.parseAuditSnapshot(this.selectedAuditLog()?.newValues));
  readonly selectedAuditDiffRows = computed<AuditDiffRow[]>(() =>
    this.computeAuditDiff(this.selectedAuditOldSnapshot(), this.selectedAuditNewSnapshot())
  );

  readonly hasUnsavedSettingsChanges = computed(() => {
    if (!this.settingsEditMode()) return false;
    switch (this.settingsSection()) {
      case 'business-profile':
        return JSON.stringify(this.businessProfileForm()) !== JSON.stringify(this.savedBusinessProfile());
      case 'invoice':
        return JSON.stringify(this.invoiceForm()) !== JSON.stringify(this.savedInvoice());
      case 'financial-year':
        return JSON.stringify(this.financialYearForm()) !== JSON.stringify(this.savedFinancialYear());
      case 'audit-retention':
        return JSON.stringify(this.auditRetentionForm()) !== JSON.stringify(this.savedAuditRetention());
      default:
        return false;
    }
  });

  readonly isPeriodLockReopen = computed(() => {
    const savedDate = this.savedFinancialYear()?.periodLockDate || '';
    const currentDate = this.financialYearForm().periodLockDate || '';
    if (!savedDate) return false;
    return !currentDate || currentDate < savedDate;
  });

  readonly modules = computed(() =>
    [...new Set(this.permissions().map(p => p.module).filter(Boolean))].sort()
  );

  readonly filteredModules = computed(() => {
    const modFilter = this.permModuleFilter();
    const term = this.permSearch().trim().toLowerCase();
    return this.modules().filter(mod => {
      if (modFilter !== 'ALL' && mod !== modFilter) return false;
      if (!term) return true;
      return this.permissionsForModule(mod).length > 0;
    });
  });

  readonly hasUnsavedRoleChanges = computed(() => {
    if (!this.selectedRole()) return false;
    const current = [...new Set(this.rolePermissions().map(p => p.code))].sort();
    const saved = [...new Set(this.savedRolePermissionCodes())].sort();
    return current.length !== saved.length || current.some((code, idx) => code !== saved[idx]);
  });

  constructor() {
    const t = this.route.snapshot.data['adminTab'] as AdminTab | undefined;
    if (t) this.tab.set(t);

    this.search$.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(value => {
      this.search.set(value);
      this.page.set(0);
      this.tab() === 'audit' ? this.loadAudit() : this.loadUsers();
    });

    this.loadForTab();
  }

  private loadForTab(): void {
    switch (this.tab()) {
      case 'users':
        this.loadUsers();
        this.loadRoles(false);
        break;
      case 'roles':
        this.loadRoles(true);
        this.loadPermissions();
        break;
      case 'audit':
        this.loadAuditMetadata();
        this.loadAudit();
        break;
      case 'settings':
        this.loadSettingsSection(this.settingsSection());
        break;
    }
  }

  setTab(t: AdminTab): void {
    if (this.tab() === 'settings' && t !== 'settings' && this.hasUnsavedSettingsChanges()) {
      this.confirmModal.set({
        kind: 'discard-settings',
        title: 'Discard unsaved settings changes?',
        message: 'You have unsaved edits in the current settings section. Switching tabs will discard them.',
        confirmLabel: 'Discard changes',
        danger: true,
        payload: { nextTab: t }
      });
      return;
    }
    this.settingsEditMode.set(false);
    this.tab.set(t);
    this.page.set(0);
    this.search.set('');
    this.loadForTab();
  }

  loadUsers(): void {
    this.loading.set(true);
    let params = new HttpParams()
      .set('page', String(this.page()))
      .set('size', '20')
      .set('sortBy', this.userSortBy())
      .set('sortDir', this.userSortDir())
      .set('status', this.userStatusFilter());

    if (this.search().trim()) params = params.set('search', this.search().trim());
    if (this.userRoleFilter() !== 'ALL') params = params.set('role', this.userRoleFilter());
    if (this.userVerifiedFilter() !== 'ALL') {
      params = params.set('emailVerified', String(this.userVerifiedFilter() === 'VERIFIED'));
    }
    if (this.userLockFilter() !== 'ALL') {
      params = params.set('locked', String(this.userLockFilter() === 'LOCKED'));
    }

    this.http.get<any>(`${API_BASE_URL}/api/v1/admin/users/paged`, { params }).pipe(
      finalize(() => this.loading.set(false))
    ).subscribe({
      next: r => {
        this.users.set(r.content ?? []);
        this.totalPages.set(r.totalPages ?? 0);
        this.totalElements.set(r.totalElements ?? 0);
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to load users.')
    });
  }

  loadRoles(autoSelectFirst = false): void {
    this.http.get<RoleSummary[]>(`${API_BASE_URL}/api/v1/admin/roles`).subscribe({
      next: r => {
        const list = r ?? [];
        this.roles.set(list);
        if (autoSelectFirst && list.length > 0 && !this.selectedRole()) {
          this.selectRole(list[0]);
        }
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to load roles.')
    });
  }

  loadPermissions(): void {
    this.http.get<PermissionItem[]>(`${API_BASE_URL}/api/v1/admin/permissions`).subscribe({
      next: r => this.permissions.set(r ?? []),
      error: e => this.toast.error(e?.error?.message || 'Unable to load permissions.')
    });
  }

  loadAuditMetadata(): void {
    this.http.get<AuditMetadataResponse>(`${API_BASE_URL}/api/v1/admin/audit-logs/metadata`).subscribe({
      next: meta => {
        if (meta) {
          this.auditMetadata.set({
            actions: meta.actions?.length ? meta.actions : ['CREATE', 'UPDATE', 'DELETE', 'CANCEL', 'APPROVE', 'REFUND', 'ADJUST'],
            entityTypes: meta.entityTypes ?? []
          });
        }
      },
      error: () => { /* keep default action list if metadata endpoint is unavailable */ }
    });
  }

  loadAudit(): void {
    if (this.auditDateError()) {
      this.toast.warning('From date cannot be after To date.');
      return;
    }
    this.loading.set(true);
    let p = new HttpParams()
      .set('page', String(this.page()))
      .set('size', '20')
      .set('sortBy', 'createdAt')
      .set('sortDir', 'desc');
    if (this.search().trim()) p = p.set('search', this.search().trim());
    if (this.auditAction()) p = p.set('action', this.auditAction());
    if (this.auditEntity().trim()) p = p.set('entityType', this.auditEntity().trim());
    if (this.auditEntityId().trim()) p = p.set('entityId', this.auditEntityId().trim());
    if (this.auditUsername().trim()) p = p.set('username', this.auditUsername().trim());
    if (this.auditFromDate()) p = p.set('fromDate', this.auditFromDate());
    if (this.auditToDate()) p = p.set('toDate', this.auditToDate());

    this.http.get<any>(`${API_BASE_URL}/api/v1/admin/audit-logs/paged`, { params: p }).pipe(
      finalize(() => this.loading.set(false))
    ).subscribe({
      next: r => {
        this.auditLogs.set(r.content ?? []);
        this.totalPages.set(r.totalPages ?? 0);
        this.totalElements.set(r.totalElements ?? 0);
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to load audit logs.')
    });
  }

  setSearch(v: string): void {
    this.search$.next(v);
  }

  clearUserFilters(): void {
    this.search.set('');
    this.userStatusFilter.set('ALL');
    this.userRoleFilter.set('ALL');
    this.userLockFilter.set('ALL');
    this.userVerifiedFilter.set('ALL');
    this.page.set(0);
    this.loadUsers();
  }

  sortUsers(column: string): void {
    if (this.userSortBy() === column) {
      this.userSortDir.set(this.userSortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.userSortBy.set(column);
      this.userSortDir.set('asc');
    }
    this.page.set(0);
    this.loadUsers();
  }

  clearAuditFilters(): void {
    this.search.set('');
    this.auditAction.set('');
    this.auditEntity.set('');
    this.auditEntityId.set('');
    this.auditUsername.set('');
    this.auditFromDate.set('');
    this.auditToDate.set('');
    this.page.set(0);
    this.loadAudit();
  }

  exportAuditExcel(): void {
    const rows = this.auditLogs().map(a => ({
      Timestamp: a.createdAt,
      User: a.username || 'System',
      Action: a.action,
      Entity: a.entityType,
      'Entity ID': a.entityId || '',
      Description: a.description || ''
    }));
    if (!rows.length) {
      this.toast.info('No audit events to export.');
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Audit Logs');
    XLSX.writeFile(wb, 'audit-logs-export.xlsx');
    this.toast.success('Audit logs exported to Excel.');
  }

  changePage(d: number): void {
    const n = this.page() + d;
    if (n >= 0 && n < this.totalPages()) {
      this.page.set(n);
      this.tab() === 'audit' ? this.loadAudit() : this.loadUsers();
    }
  }

  canResetPasswordFor(u: any): boolean {
    if (!this.auth.hasPermission('USERS.RESET_PASSWORD')) return false;
    if (u.username === this.currentUsername()) return false;
    if (this.isAdmin()) return true;
    if (this.isManager()) {
      const roles: string[] = (u.roles ?? []).map((r: string) => r.replace('ROLE_', '').toUpperCase());
      return !roles.includes('ADMIN') && !roles.includes('MANAGER');
    }
    return false;
  }

  isSelfUser(u: any): boolean {
    return u.username === this.currentUsername();
  }

  openUserDetails(u: any): void {
    this.userDetails.set(u);
    this.userEffectivePermissions.set(null);
    this.userPermissionsLoading.set(true);
    this.http.get<UserEffectivePermissionsResponse>(`${API_BASE_URL}/api/v1/admin/users/${u.uuid}/permissions`).pipe(
      finalize(() => this.userPermissionsLoading.set(false))
    ).subscribe({
      next: res => this.userEffectivePermissions.set(res),
      error: () => this.userEffectivePermissions.set(null)
    });
  }

  closeUserDetails(): void {
    this.userDetails.set(null);
    this.userEffectivePermissions.set(null);
  }

  openCreateUser(): void {
    this.selectedUser.set(null);
    const defaultRole = this.roleOptions().includes('CASHIER')
      ? ['CASHIER']
      : (this.roleOptions().length ? [this.roleOptions()[0]] : []);
    this.userForm.set({ username: '', email: '', password: '', confirmPassword: '', roleNames: defaultRole });
    this.showUserForm.set(true);
  }

  toggleCreateRole(role: string, checked: boolean): void {
    this.userForm.update(f => ({
      ...f,
      roleNames: checked ? [...new Set([...f.roleNames, role])] : f.roleNames.filter(x => x !== role)
    }));
  }

  createUser(): void {
    const f = this.userForm();
    if (!f.username.trim() || !f.email.trim() || f.password.length < 6 || !f.roleNames.length) {
      this.toast.warning('Enter username, email, password (minimum 6 characters) and at least one role.');
      return;
    }
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(f.email.trim())) {
      this.toast.warning('Enter a valid email address (e.g. name@example.com).');
      return;
    }
    if (f.password !== f.confirmPassword) {
      this.toast.warning('Password and confirm password do not match.');
      return;
    }
    this.saving.set(true);
    this.http.post(`${API_BASE_URL}/api/v1/admin/users`, {
      username: f.username.trim(),
      email: f.email.trim(),
      password: f.password,
      roleNames: f.roleNames
    }).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.toast.success('User created.');
        this.showUserForm.set(false);
        this.loadUsers();
        this.loadRoles(false);
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to create user.')
    });
  }

  editUser(u: any): void {
    this.selectedUser.set(u);
    this.editForm.set({ username: u.username, email: u.email ?? '', clearEmail: false });
    this.showUserForm.set(true);
  }

  saveUser(): void {
    const u = this.selectedUser();
    const f = this.editForm();
    if (!u || !f.username.trim()) {
      this.toast.warning('Username is required.');
      return;
    }
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!f.clearEmail && f.email.trim() && !emailRegex.test(f.email.trim())) {
      this.toast.warning('Enter a valid email address (e.g. name@example.com).');
      return;
    }
    this.saving.set(true);
    const payload = f.clearEmail
      ? { username: f.username.trim(), email: '', clearEmail: true }
      : { username: f.username.trim(), email: f.email.trim(), clearEmail: false };

    this.http.put(`${API_BASE_URL}/api/v1/admin/users/${u.uuid}`, payload).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: () => {
        this.toast.success('User details updated.');
        this.showUserForm.set(false);
        this.selectedUser.set(null);
        this.loadUsers();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to update user.')
    });
  }

  requestStatusChange(u: any, enabled: boolean): void {
    this.confirmModal.set({
      kind: 'user-status',
      title: `${enabled ? 'Enable' : 'Disable'} account "${u.username}"?`,
      message: enabled
        ? `Enabling "${u.username}" allows the user to sign in again with their assigned roles.`
        : `Disabling "${u.username}" blocks sign-in and revokes all active refresh tokens immediately.`,
      warning: !enabled && (u.roles ?? []).some((r: string) => r.replace('ROLE_', '') === 'ADMIN')
        ? 'The backend protects against disabling the last active administrator.'
        : null,
      confirmLabel: enabled ? 'Enable account' : 'Disable account',
      danger: !enabled,
      payload: { user: u, enabled }
    });
  }

  unlockUser(u: any): void {
    this.saving.set(true);
    this.http.post(`${API_BASE_URL}/api/v1/admin/users/${u.uuid}/unlock`, {}).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: () => {
        this.toast.success(`Account "${u.username}" unlocked.`);
        this.loadUsers();
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to unlock account.')
    });
  }

  assignRoles(u: any): void {
    this.selectedUser.set(u);
    this.userForm.set({
      username: u.username,
      email: u.email ?? '',
      password: '',
      confirmPassword: '',
      roleNames: (u.roles ?? []).map((x: string) => x.replace('ROLE_', ''))
    });
    this.showRolesModal.set(true);
  }

  saveRoles(): void {
    const u = this.selectedUser();
    const roles = this.userForm().roleNames;
    if (!u || !roles.length) return;
    this.saving.set(true);
    this.http.put(`${API_BASE_URL}/api/v1/admin/users/${u.uuid}/roles`, { roleNames: roles }).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: () => {
        this.toast.success('User roles updated.');
        this.showRolesModal.set(false);
        this.loadUsers();
        this.loadRoles(false);
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to update roles.')
    });
  }

  openPassword(u: any): void {
    this.selectedUser.set(u);
    this.passwordForm.set({ newPassword: '' });
    this.showPasswordForm.set(true);
  }

  resetPassword(): void {
    const u = this.selectedUser();
    const password = this.passwordForm().newPassword;
    if (!u || password.length < 6) {
      this.toast.warning('Password must contain at least 6 characters.');
      return;
    }
    this.saving.set(true);
    this.http.patch(`${API_BASE_URL}/api/v1/admin/users/${u.uuid}/password`, { newPassword: password }).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: () => {
        this.toast.success('Password reset completed. All active refresh tokens were revoked.');
        this.showPasswordForm.set(false);
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to reset password.')
    });
  }

  selectRole(role: RoleSummary): void {
    this.selectedRole.set(role);
    this.rolePermissionsLoading.set(true);
    this.rolePermissionsError.set(null);
    this.http.get<RolePermissionsResponse>(`${API_BASE_URL}/api/v1/admin/roles/${role.uuid}/permissions`).pipe(
      finalize(() => this.rolePermissionsLoading.set(false))
    ).subscribe({
      next: r => {
        const perms = r.permissions ?? [];
        this.rolePermissions.set(perms);
        this.savedRolePermissionCodes.set(perms.map(p => p.code));
      },
      error: e => {
        this.rolePermissionsError.set(e?.error?.message || 'Unable to load role permissions.');
        this.rolePermissions.set([]);
        this.savedRolePermissionCodes.set([]);
      }
    });
  }

  retryLoadRolePermissions(): void {
    const role = this.selectedRole();
    if (role) this.selectRole(role);
  }

  permissionsForModule(module: string): PermissionItem[] {
    const term = this.permSearch().trim().toLowerCase();
    return this.permissions().filter(p => {
      if (p.module !== module) return false;
      if (!term) return true;
      return (p.name?.toLowerCase().includes(term) ||
        p.code?.toLowerCase().includes(term) ||
        p.description?.toLowerCase().includes(term));
    });
  }

  assignedCountInModule(module: string): number {
    const assigned = new Set(this.rolePermissions().map(p => p.code));
    return this.permissions().filter(p => p.module === module && assigned.has(p.code)).length;
  }

  totalCountInModule(module: string): number {
    return this.permissions().filter(p => p.module === module).length;
  }

  isProtectedAdminPermission(code: string): boolean {
    return this.selectedRole()?.name === 'ADMIN' && CRITICAL_ADMIN_PERMISSIONS.includes(code);
  }

  togglePermission(code: string, checked: boolean): void {
    if (!checked && this.isProtectedAdminPermission(code)) {
      this.toast.warning(`${code} is a protected ADMIN permission and cannot be removed.`);
      return;
    }
    this.rolePermissions.update(list =>
      checked
        ? [...list.filter(p => p.code !== code), this.permissions().find(p => p.code === code)].filter((x): x is PermissionItem => !!x)
        : list.filter(p => p.code !== code)
    );
  }

  selectAllInModule(module: string): void {
    const modulePerms = this.permissions().filter(p => p.module === module);
    this.rolePermissions.update(list => {
      const existing = new Map(list.map(p => [p.code, p]));
      modulePerms.forEach(p => existing.set(p.code, p));
      return [...existing.values()];
    });
  }

  clearModulePermissions(module: string): void {
    this.rolePermissions.update(list =>
      list.filter(p => p.module !== module || this.isProtectedAdminPermission(p.code))
    );
  }

  discardRolePermissions(): void {
    const saved = new Set(this.savedRolePermissionCodes());
    this.rolePermissions.set(this.permissions().filter(p => saved.has(p.code)));
  }

  saveRolePermissions(): void {
    const role = this.selectedRole();
    if (!role) return;
    const permissionCodes = this.rolePermissions().map(p => p.code);
    if (role.name === 'ADMIN' && !CRITICAL_ADMIN_PERMISSIONS.every(c => permissionCodes.includes(c))) {
      this.toast.warning('Critical administrative permissions cannot be removed from the ADMIN role.');
      return;
    }

    const isClearingAll = permissionCodes.length === 0;
    this.confirmModal.set({
      kind: 'save-role-permissions',
      title: isClearingAll
        ? `Remove all permissions from "${role.name}"?`
        : `Save permission changes for "${role.name}"?`,
      message: isClearingAll
        ? `You are about to save an empty permission set (0 permissions) for "${role.name}". Users who only hold this role will lose access to protected modules.`
        : `Assign ${permissionCodes.length} permission(s) to "${role.name}". Active permission caches will be refreshed immediately.`,
      warning: isClearingAll ? 'Confirm only if you intentionally want this role to have zero permissions.' : null,
      confirmLabel: isClearingAll ? 'Confirm 0 permissions' : 'Save permissions',
      danger: isClearingAll,
      payload: { role, permissionCodes }
    });
  }

  executeConfirmModal(): void {
    const modal = this.confirmModal();
    if (!modal || this.saving()) return;
    this.saving.set(true);

    if (modal.kind === 'user-status') {
      const { user, enabled } = modal.payload as { user: any; enabled: boolean };
      this.http.patch(`${API_BASE_URL}/api/v1/admin/users/${user.uuid}/status`, { enabled }).pipe(
        finalize(() => this.saving.set(false))
      ).subscribe({
        next: () => {
          this.confirmModal.set(null);
          this.toast.success(`User "${user.username}" ${enabled ? 'enabled' : 'disabled'}.`);
          this.loadUsers();
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to update user status.')
      });
    } else if (modal.kind === 'save-role-permissions') {
      const { role, permissionCodes } = modal.payload as { role: RoleSummary; permissionCodes: string[] };
      this.http.put<RolePermissionsResponse>(
        `${API_BASE_URL}/api/v1/admin/roles/${role.uuid}/permissions`,
        { permissionCodes }
      ).pipe(
        finalize(() => this.saving.set(false))
      ).subscribe({
        next: r => {
          this.confirmModal.set(null);
          const perms = r.permissions ?? [];
          this.rolePermissions.set(perms);
          this.savedRolePermissionCodes.set(perms.map(p => p.code));
          this.toast.success(`Permissions updated for ${role.name}.`);
          this.loadRoles(false);
        },
        error: e => this.toast.error(e?.error?.message || 'Unable to save role permissions.')
      });
    } else if (modal.kind === 'discard-settings') {
      const payload = modal.payload as { nextTab?: AdminTab; nextSection?: SettingsSection };
      this.saving.set(false);
      this.confirmModal.set(null);
      this.cancelSettingsEdit();
      if (payload.nextTab) {
        this.tab.set(payload.nextTab);
        this.page.set(0);
        this.search.set('');
        this.loadForTab();
      } else if (payload.nextSection) {
        this.settingsSection.set(payload.nextSection);
        this.loadSettingsSection(payload.nextSection);
      }
    }
  }

  hasPermission(code: string): boolean {
    return this.rolePermissions().some(p => p.code === code);
  }

  closeUser(): void {
    this.showUserForm.set(false);
    this.selectedUser.set(null);
  }

  openAuditViewer(log: any): void {
    this.auditViewMode.set('diff');
    this.selectedAuditLog.set(log);
  }

  summarizeAuditChanges(log: any): string {
    const oldSnap = this.parseAuditSnapshot(log?.oldValues);
    const newSnap = this.parseAuditSnapshot(log?.newValues);
    if (oldSnap.empty && newSnap.empty) return 'No payload';
    if (!oldSnap.valid || !newSnap.valid) return 'Raw JSON payload';
    if (oldSnap.empty && !newSnap.empty) return 'Created snapshot';
    if (!oldSnap.empty && newSnap.empty) return 'Removed snapshot';
    const rows = this.computeAuditDiff(oldSnap, newSnap);
    const changed = rows.filter(r => r.status === 'CHANGED').length;
    const added = rows.filter(r => r.status === 'ADDED').length;
    const removed = rows.filter(r => r.status === 'REMOVED').length;
    const parts: string[] = [];
    if (changed) parts.push(`${changed} changed`);
    if (added) parts.push(`${added} added`);
    if (removed) parts.push(`${removed} removed`);
    return parts.length ? parts.join(', ') : `${rows.length} unchanged`;
  }

  parseAuditSnapshot(raw: unknown): ParsedSnapshot {
    if (raw === null || raw === undefined || raw === '') {
      return { valid: true, empty: true, value: null, formatted: '', rawText: '' };
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) {
        return { valid: true, empty: true, value: null, formatted: '', rawText: '' };
      }
      try {
        const parsed = JSON.parse(trimmed);
        return { valid: true, empty: false, value: parsed, formatted: JSON.stringify(parsed, null, 2), rawText: raw };
      } catch {
        return { valid: false, empty: false, value: null, formatted: raw, rawText: raw };
      }
    }
    return { valid: true, empty: false, value: raw, formatted: JSON.stringify(raw, null, 2), rawText: JSON.stringify(raw) };
  }

  private flattenAuditObject(value: unknown, prefix = ''): Map<string, unknown> {
    const result = new Map<string, unknown>();
    if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) {
      result.set(prefix || '(value)', value);
      return result;
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length && prefix) {
      result.set(prefix, {});
      return result;
    }
    for (const [key, val] of entries) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        for (const [childKey, childVal] of this.flattenAuditObject(val, path)) {
          result.set(childKey, childVal);
        }
      } else {
        result.set(path, val);
      }
    }
    return result;
  }

  computeAuditDiff(oldSnap: ParsedSnapshot, newSnap: ParsedSnapshot): AuditDiffRow[] {
    if (!oldSnap.valid || !newSnap.valid) return [];
    const oldMap = oldSnap.empty ? new Map<string, unknown>() : this.flattenAuditObject(oldSnap.value);
    const newMap = newSnap.empty ? new Map<string, unknown>() : this.flattenAuditObject(newSnap.value);
    const keys = [...new Set([...oldMap.keys(), ...newMap.keys()])].sort();
    return keys.map(field => {
      const hasOld = oldMap.has(field);
      const hasNew = newMap.has(field);
      const oldVal = hasOld ? oldMap.get(field) : undefined;
      const newVal = hasNew ? newMap.get(field) : undefined;
      const before = hasOld ? this.formatDiffValue(oldVal) : '—';
      const after = hasNew ? this.formatDiffValue(newVal) : '—';
      let status: AuditDiffRow['status'] = 'UNCHANGED';
      if (!hasOld && hasNew) status = 'ADDED';
      else if (hasOld && !hasNew) status = 'REMOVED';
      else if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) status = 'CHANGED';
      return { field, status, before, after };
    });
  }

  private formatDiffValue(val: unknown): string {
    if (val === null) return 'null';
    if (val === undefined) return '—';
    if (typeof val === 'string') return val;
    return JSON.stringify(val);
  }

  buildAuditEventEnvelope(log: any): string {
    const oldSnap = this.parseAuditSnapshot(log?.oldValues);
    const newSnap = this.parseAuditSnapshot(log?.newValues);
    return JSON.stringify({
      uuid: log?.uuid ?? null,
      createdAt: log?.createdAt ?? null,
      username: log?.username ?? null,
      userId: log?.userId ?? null,
      action: log?.action ?? null,
      entityType: log?.entityType ?? null,
      entityId: log?.entityId ?? null,
      description: log?.description ?? null,
      oldValues: oldSnap.empty ? null : (oldSnap.valid ? oldSnap.value : oldSnap.rawText),
      newValues: newSnap.empty ? null : (newSnap.valid ? newSnap.value : newSnap.rawText)
    }, null, 2);
  }

  async copyAuditJson(log: any): Promise<void> {
    const text = this.buildAuditEventEnvelope(log);
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.toast.success('Audit event JSON copied to clipboard.');
        return;
      }
    } catch { /* fall through */ }
    this.toast.info('Clipboard unavailable in this browser context.');
  }

  downloadAuditJson(log: any): void {
    const text = this.buildAuditEventEnvelope(log);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-event-${log?.uuid || 'event'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  openAuditRawJson(log: any): void {
    const text = this.buildAuditEventEnvelope(log);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  selectSettingsSection(section: SettingsSection): void {
    if (section === this.settingsSection()) return;
    if (this.hasUnsavedSettingsChanges()) {
      this.confirmModal.set({
        kind: 'discard-settings',
        title: 'Discard unsaved settings changes?',
        message: 'You have unsaved edits in the current settings section. Switching sections will discard them.',
        confirmLabel: 'Discard changes',
        danger: true,
        payload: { nextSection: section }
      });
      return;
    }
    this.settingsEditMode.set(false);
    this.settingsSection.set(section);
    this.loadSettingsSection(section);
  }

  loadSettingsSection(section: SettingsSection): void {
    if (!this.canSettingsView(section)) {
      this.settingsError.set('You do not have permission to view this settings section.');
      return;
    }
    if (section === 'printing' || section === 'appearance') {
      this.settingsError.set(null);
      this.settingsLoading.set(false);
      return;
    }
    this.settingsError.set(null);
    this.settingsLoading.set(true);
    const url = `${API_BASE_URL}/api/v1/admin/settings/${section}`;
    this.http.get<any>(url).pipe(
      finalize(() => this.settingsLoading.set(false))
    ).subscribe({
      next: res => {
        if (section === 'business-profile') {
          const normalized: BusinessProfileSettings = {
            uuid: res?.uuid,
            businessName: res?.businessName ?? '',
            legalName: res?.legalName ?? '',
            gstin: res?.gstin ?? '',
            pan: res?.pan ?? '',
            registeredAddress: res?.registeredAddress ?? '',
            shopAddress: res?.shopAddress ?? '',
            city: res?.city ?? '',
            state: res?.state ?? '',
            stateCode: res?.stateCode ?? '',
            pincode: res?.pincode ?? '',
            phone: res?.phone ?? '',
            email: res?.email ?? '',
            logoUrl: res?.logoUrl ?? '',
            currency: res?.currency ?? 'INR',
            timeZone: res?.timeZone ?? 'Asia/Kolkata',
            updatedAt: res?.updatedAt
          };
          this.savedBusinessProfile.set(normalized);
          this.businessProfileForm.set({ ...normalized });
        } else if (section === 'invoice') {
          const normalized: InvoiceSettings = {
            uuid: res?.uuid,
            invoicePrefix: res?.invoicePrefix ?? 'INV',
            numberPadding: Number(res?.numberPadding ?? 5),
            fyResetPolicy: res?.fyResetPolicy ?? 'ANNUAL_FY',
            printPageSize: res?.printPageSize ?? 'A4',
            copyCount: Number(res?.copyCount ?? 2),
            showGstBreakdown: Boolean(res?.showGstBreakdown ?? true),
            showHsnSac: Boolean(res?.showHsnSac ?? true),
            termsAndConditions: res?.termsAndConditions ?? '',
            footerText: res?.footerText ?? '',
            updatedAt: res?.updatedAt
          };
          this.savedInvoice.set(normalized);
          this.invoiceForm.set({ ...normalized });
        } else if (section === 'financial-year') {
          const normalized: FinancialYearSettings = {
            uuid: res?.uuid,
            fyLabel: res?.fyLabel ?? '',
            startDate: res?.startDate ?? '',
            endDate: res?.endDate ?? '',
            periodLockDate: res?.periodLockDate ?? '',
            preventLockedPeriodEdits: Boolean(res?.preventLockedPeriodEdits ?? true),
            reopenReason: '',
            lastReopenReason: res?.lastReopenReason ?? '',
            current: Boolean(res?.current ?? true),
            updatedAt: res?.updatedAt
          };
          this.savedFinancialYear.set(normalized);
          this.financialYearForm.set({ ...normalized });
        } else if (section === 'audit-retention') {
          const normalized: AuditRetentionSettings = {
            uuid: res?.uuid,
            retentionDays: Number(res?.retentionDays ?? 365),
            archiveFrequency: res?.archiveFrequency ?? 'MONTHLY',
            archiveDestination: res?.archiveDestination ?? '',
            lastArchiveAt: res?.lastArchiveAt,
            lastArchiveStatus: res?.lastArchiveStatus,
            lastArchiveError: res?.lastArchiveError,
            updatedAt: res?.updatedAt
          };
          this.savedAuditRetention.set(normalized);
          this.auditRetentionForm.set({ ...normalized });
        } else if (section === 'security-policy') {
          this.securityPolicy.set(res as SecurityPolicyResponse);
        } else if (section === 'runtime-status') {
          this.runtimeStatus.set(res as RuntimeStatusResponse);
        }
      },
      error: e => {
        const msg = e?.error?.message || 'Unable to load settings.';
        this.settingsError.set(msg);
        this.toast.error(msg);
      }
    });
  }

  startSettingsEdit(): void {
    this.settingsEditMode.set(true);
  }

  cancelSettingsEdit(): void {
    this.settingsEditMode.set(false);
    const bp = this.savedBusinessProfile();
    if (bp) this.businessProfileForm.set({ ...bp });
    const inv = this.savedInvoice();
    if (inv) this.invoiceForm.set({ ...inv });
    const fy = this.savedFinancialYear();
    if (fy) this.financialYearForm.set({ ...fy });
    const ar = this.savedAuditRetention();
    if (ar) this.auditRetentionForm.set({ ...ar });
  }

  isValidEmail(value: string | null | undefined): boolean {
    const trimmed = value?.trim();
    if (!trimmed) return true;
    return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed);
  }

  selectTheme(next: ErpTheme): void {
    this.themeService.setTheme(next);
  }

  saveCurrentSettings(): void {
    const section = this.settingsSection();
    if (!this.canSettingsUpdate(section) || this.saving()) return;

    let payload: unknown;
    if (section === 'business-profile') {
      const f = this.businessProfileForm();
      if (!f.businessName.trim()) {
        this.toast.warning('Business name is required.');
        return;
      }
      const phone = f.phone?.trim();
      const indianPhoneRegex = /^(?:(?:\+91[\s-]?|91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}|(?:\+91[\s-]?|91[\s-]?|0)[1-9]\d{1,3}[\s-]?\d{6,8}|(?:\+91[\s-]?|91[\s-]?)?\(0[1-9]\d{1,3}\)[\s-]?\d{6,8})$/;
      if (phone && !indianPhoneRegex.test(phone)) {
        this.toast.warning('Enter a valid Indian mobile (e.g. 9876543210) or landline (e.g. 044-23456789).');
        return;
      }
      const email = f.email?.trim();
      const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
      if (email && !emailRegex.test(email)) {
        this.toast.warning('Enter a valid email address (e.g. name@example.com).');
        return;
      }
      if (f.gstin.trim() && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(f.gstin.trim())) {
        this.toast.warning('GSTIN must be a valid 15-character uppercase GSTIN.');
        return;
      }
      payload = f;
    } else if (section === 'invoice') {
      const f = this.invoiceForm();
      if (!f.invoicePrefix.trim()) {
        this.toast.warning('Invoice prefix is required.');
        return;
      }
      if (f.numberPadding < 4 || f.numberPadding > 10) {
        this.toast.warning('Number padding must be between 4 and 10.');
        return;
      }
      if (f.copyCount < 1 || f.copyCount > 5) {
        this.toast.warning('Copy count must be between 1 and 5.');
        return;
      }
      payload = f;
    } else if (section === 'financial-year') {
      const f = this.financialYearForm();
      if (!f.fyLabel.trim() || !f.startDate || !f.endDate) {
        this.toast.warning('Financial year label, start date, and end date are required.');
        return;
      }
      if (f.startDate > f.endDate) {
        this.toast.warning('Financial year start date cannot be after end date.');
        return;
      }
      if (this.isPeriodLockReopen() && !f.reopenReason.trim()) {
        this.toast.warning('Reopen reason is required when moving period lock date earlier or clearing it.');
        return;
      }
      payload = { ...f, periodLockDate: f.periodLockDate || null };
    } else if (section === 'audit-retention') {
      const f = this.auditRetentionForm();
      if (f.retentionDays < 30 || f.retentionDays > 3650) {
        this.toast.warning('Retention days must be between 30 and 3650.');
        return;
      }
      if (!f.archiveDestination.trim()) {
        this.toast.warning('Archive destination is required.');
        return;
      }
      payload = f;
    } else {
      return;
    }

    this.saving.set(true);
    this.http.put<any>(`${API_BASE_URL}/api/v1/admin/settings/${section}`, payload).pipe(
      finalize(() => this.saving.set(false))
    ).subscribe({
      next: res => {
        this.settingsEditMode.set(false);
        this.toast.success('Settings saved.');
        if (section === 'business-profile') {
          this.savedBusinessProfile.set({ ...this.businessProfileForm(), ...res });
          this.businessProfileForm.set({ ...this.businessProfileForm(), ...res });
        } else if (section === 'invoice') {
          this.savedInvoice.set({ ...this.invoiceForm(), ...res });
          this.invoiceForm.set({ ...this.invoiceForm(), ...res });
        } else if (section === 'financial-year') {
          const updated: FinancialYearSettings = {
            ...this.financialYearForm(),
            ...res,
            periodLockDate: res?.periodLockDate ?? '',
            reopenReason: '',
            lastReopenReason: res?.lastReopenReason ?? ''
          };
          this.savedFinancialYear.set(updated);
          this.financialYearForm.set({ ...updated });
        } else if (section === 'audit-retention') {
          this.savedAuditRetention.set({ ...this.auditRetentionForm(), ...res });
          this.auditRetentionForm.set({ ...this.auditRetentionForm(), ...res });
        }
      },
      error: e => this.toast.error(e?.error?.message || 'Unable to save settings.')
    });
  }

  formatJson(raw: unknown): string {
    if (!raw) return '—';
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return JSON.stringify(parsed, null, 2);
    } catch {
      return String(raw);
    }
  }
}
