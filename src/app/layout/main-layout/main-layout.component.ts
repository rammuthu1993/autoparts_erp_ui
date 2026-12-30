import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/services/auth.service';
import { AuthStateService } from '../../core/auth/services/auth-state.service';
import { PermissionService } from '../../core/auth/services/permission.service';
import { AppIconComponent } from '../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../shared/directives/app-tooltip.directive';
import { PrintOverrideDialogComponent } from '../../core/printing/components/print-override-dialog.component';
import { BillingFocusService } from '../../core/billing/billing-focus.service';
import { ThemeService } from '../../core/theme/theme.service';

interface NavigationItem {
  label: string;
  icon: string;
  route?: string;
  implemented: boolean;
  permission?: string;
  badge?: string;
}

interface NavigationGroup {
  label: string;
  items: NavigationItem[];
}

interface BreadcrumbSegment {
  label: string;
  route?: string;
}

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AppIconComponent, AppTooltipDirective, PrintOverrideDialogComponent],
  templateUrl: './main-layout.component.html',
  styleUrl: './main-layout.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MainLayoutComponent {
  private readonly authService = inject(AuthService);
  private readonly authState = inject(AuthStateService);
  private readonly permissionService = inject(PermissionService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly elementRef = inject(ElementRef<HTMLElement>);
  private readonly billingFocus = inject(BillingFocusService);
  private readonly themeService = inject(ThemeService);

  private readonly SIDEBAR_PINNED_KEY = 'autoparts_erp_sidebar_pinned';

  readonly billingFocusActive = this.billingFocus.isActive;
  readonly billingFocusDirty = this.billingFocus.hasUnsavedChanges;
  readonly billingFocusSaving = this.billingFocus.isSaving;
  readonly billingFocusLeaveOpen = this.billingFocus.leaveConfirmOpen;

  readonly mobileExpanded = signal(false);
  readonly sidebarPinned = signal(this.readPinnedState());
  readonly theme = this.themeService.theme;
  readonly userMenuOpen = signal(false);
  readonly isLoggingOut = signal(false);
  readonly isRefreshing = signal(false);
  readonly retryingPermissions = signal(false);
  readonly permissionStatus = this.authState.permissionStatus;
  readonly permissionError = this.authState.permissionError;
  readonly permissionsLoaded = this.authState.permissionsLoaded;
  readonly currentUrl = signal(this.router.url);
  readonly navigationCount = signal(0);
  readonly collapsedGroups = signal<Record<string, boolean>>({});

  readonly navigation: NavigationGroup[] = [
    {
      label: 'WORKSPACE',
      items: [
        { label: 'Dashboard', icon: 'dashboard', route: '/dashboard', implemented: true, permission: 'DASHBOARD.VIEW' }
      ]
    },
    {
      label: 'OPERATIONS',
      items: [
        { label: 'Sales', icon: 'receipt', route: '/operations/sales', implemented: true, permission: 'SALES.VIEW' },
        { label: 'Sales Billing', icon: 'file-plus', route: '/operations/sales/billing', implemented: true, permission: 'SALES.CREATE' },
        { label: 'Purchases', icon: 'shopping-cart', route: '/operations/purchases', implemented: true, permission: 'PURCHASES.VIEW' },
        { label: 'Purchase Entry', icon: 'file-plus', route: '/operations/purchases/new', implemented: true, permission: 'PURCHASES.CREATE' },
        { label: 'Purchase Intelligence', icon: 'file-chart', route: '/operations/purchases/intelligence', implemented: true, permission: 'PURCHASES.VIEW' },
        { label: 'Inventory', icon: 'warehouse', route: '/operations/inventory', implemented: true, permission: 'INVENTORY.VIEW' },
        { label: 'Stock Velocity', icon: 'chart', route: '/operations/inventory/velocity', implemented: true, permission: 'INVENTORY.VIEW' },
        { label: 'Cash Register', icon: 'wallet', route: '/operations/cash-register', implemented: true, permission: 'CASH_REGISTER.VIEW' },
        { label: 'Daily Closing', icon: 'calendar', route: '/operations/daily-closing', implemented: true, permission: 'DAILY_CLOSING.VIEW' },
        { label: 'Sales Returns', icon: 'receipt', route: '/finance/sales-returns', implemented: true, permission: 'SALES_RETURNS.VIEW' },
        { label: 'Purchase Returns', icon: 'truck', route: '/finance/purchase-returns', implemented: true, permission: 'PURCHASE_RETURNS.VIEW' }
      ]
    },
    {
      label: 'MASTERS',
      items: [
        { label: 'Categories', icon: 'tag', route: '/masters/categories', implemented: true, permission: 'CATEGORIES.VIEW' },
        { label: 'Brands', icon: 'tag', route: '/masters/brands', implemented: true, permission: 'BRANDS.VIEW' },
        { label: 'Customers', icon: 'users', route: '/masters/customers', implemented: true, permission: 'CUSTOMERS.VIEW' },
        { label: 'Suppliers', icon: 'truck', route: '/masters/suppliers', implemented: true, permission: 'SUPPLIERS.VIEW' },
        { label: 'Tax Setup', icon: 'receipt', route: '/masters/tax-setup', implemented: true, permission: 'TAX_RATES.VIEW' }
      ]
    },
    {
      label: 'FINANCE',
      items: [
        { label: 'Ledgers', icon: 'file-chart', route: '/finance/ledgers', implemented: true, permission: 'EXPENSES.LEDGER_VIEW' },
        { label: 'Expenses', icon: 'wallet', route: '/finance/expenses', implemented: true, permission: 'EXPENSES.VIEW' },
        { label: 'Customer Collection', icon: 'wallet', route: '/finance/customer-collection', implemented: true, permission: 'CUSTOMER_COLLECTION.VIEW' }
      ]
    },
    {
      label: 'INSIGHTS',
      items: [
        { label: 'Reports & Analytics', icon: 'chart', route: '/reports', implemented: true, permission: 'REPORTS.VIEW' }
      ]
    },
    {
      label: 'ADMINISTRATION',
      items: [
        { label: 'Users', icon: 'users', route: '/admin/users', implemented: true, permission: 'USERS.VIEW' },
        { label: 'Roles & Permissions', icon: 'shield', route: '/admin/roles', implemented: true, permission: 'ROLES.VIEW' },
        { label: 'Audit Logs', icon: 'file-chart', route: '/admin/audit-logs', implemented: true, permission: 'AUDIT_LOGS.VIEW' },
        { label: 'Settings', icon: 'settings', route: '/admin/settings', implemented: true, permission: 'USERS.VIEW' }
      ]
    },
    {
      label: 'INTELLIGENCE',
      items: [
        { label: 'AI Assistant', icon: 'brain', route: '/ai-assistant', implemented: true, permission: 'AI_ASSISTANT.USE', badge: 'AI' },
        { label: 'Knowledge Base', icon: 'file-chart', route: '/ai-assistant/knowledge', implemented: true, permission: 'AI_ASSISTANT.USE' }
      ]
    }
  ];

  readonly visibleNavigation = computed(() =>
    this.authState.permissionsLoaded()
      ? this.navigation
          .map(group => ({
            ...group,
            items: group.items.filter(item => !item.permission || this.authState.hasPermission(item.permission))
          }))
          .filter(group => group.items.length > 0)
      : []
  );

  readonly username = this.authState.currentUser;
  readonly roles = this.authState.roles;
  readonly canAccessSettings = computed(() => this.authState.hasPermission('USERS.VIEW'));
  readonly canAccessDashboard = computed(() => this.authState.hasPermission('DASHBOARD.VIEW'));
  readonly canAccessAi = computed(() => this.authState.hasPermission('AI_ASSISTANT.USE'));
  readonly canGoBack = computed(() => {
    if (this.navigationCount() > 0) return true;
    if (typeof window !== 'undefined' && window.history.length > 1) return true;
    const url = this.currentUrl().split('?')[0];
    return this.canAccessDashboard() && url !== '/dashboard';
  });

  readonly formattedRoles = computed(() => {
    const raw = this.roles();
    if (!raw.length) return 'Authenticated user';
    return raw
      .map(role => role.replace(/^ROLE_/, '').replace(/_/g, ' '))
      .join(' · ');
  });

  readonly breadcrumbs = computed<BreadcrumbSegment[]>(() => {
    const url = this.currentUrl().split('?')[0];
    const trail: BreadcrumbSegment[] = [
      { label: 'Workspace', route: this.canAccessDashboard() ? '/dashboard' : undefined }
    ];

    for (const group of this.navigation) {
      const exactMatch = group.items.find(item => item.route === url);
      const prefixMatch = !exactMatch
        ? group.items.find(item => item.route && url.startsWith(item.route + '/'))
        : undefined;
      const match = exactMatch ?? prefixMatch;

      if (match) {
        const groupLabel = group.label.charAt(0) + group.label.slice(1).toLowerCase();
        const firstAccessibleInGroup = group.items.find(
          i => i.implemented && i.route && (!i.permission || this.authState.hasPermission(i.permission))
        );

        if (group.label !== 'WORKSPACE') {
          trail.push({
            label: groupLabel,
            route: firstAccessibleInGroup?.route !== match.route ? firstAccessibleInGroup?.route : undefined
          });
        }

        // If sub-route (e.g. /operations/sales/billing or /masters/products/new), include parent item
        const parentItem = group.items.find(
          item => item !== match && item.route && match.route?.startsWith(item.route + '/')
        );
        if (parentItem && (!parentItem.permission || this.authState.hasPermission(parentItem.permission))) {
          trail.push({ label: parentItem.label, route: parentItem.route });
        }

        trail.push({ label: match.label });
        return trail;
      }
    }

    return trail;
  });

  constructor() {
    this.ensureActiveGroupExpanded(this.currentUrl());
    this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        this.currentUrl.set(event.urlAfterRedirects);
        this.navigationCount.update(count => count + 1);
        this.ensureActiveGroupExpanded(event.urlAfterRedirects);
        this.mobileExpanded.set(false);
        this.userMenuOpen.set(false);
      }
    });
  }

  get displayName(): string {
    return this.username()?.username ?? 'ERP User';
  }

  get initials(): string {
    return this.displayName.slice(0, 2).toUpperCase();
  }

  private readPinnedState(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(this.SIDEBAR_PINNED_KEY) === 'true';
    } catch {
      return false;
    }
  }

  isGroupExpanded(group: NavigationGroup): boolean {
    if (group.label === 'WORKSPACE') return true;
    return !this.collapsedGroups()[group.label];
  }

  toggleGroup(label: string): void {
    if (label === 'WORKSPACE') return;
    this.collapsedGroups.update(current => ({
      ...current,
      [label]: !current[label]
    }));
  }

  private ensureActiveGroupExpanded(url: string): void {
    const cleanUrl = url.split('?')[0];
    const activeGroup = this.navigation.find(group =>
      group.items.some(item => item.route && (cleanUrl === item.route || cleanUrl.startsWith(item.route + '/')))
    );
    if (activeGroup && this.collapsedGroups()[activeGroup.label]) {
      this.collapsedGroups.update(current => ({
        ...current,
        [activeGroup.label]: false
      }));
    }
  }

  goBack(): void {
    if (this.billingFocus.isActive()) return;
    if (this.navigationCount() > 0 || (typeof window !== 'undefined' && window.history.length > 1)) {
      this.location.back();
      return;
    }
    if (this.canAccessDashboard() && this.currentUrl().split('?')[0] !== '/dashboard') {
      this.router.navigate(['/dashboard']);
    }
  }

  toggleSidebar(): void {
    if (this.billingFocus.isActive()) return;
    if (typeof window !== 'undefined' && window.innerWidth <= 640) {
      this.mobileExpanded.update(value => !value);
      return;
    }
    this.sidebarPinned.update(value => {
      const next = !value;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(this.SIDEBAR_PINNED_KEY, String(next));
        }
      } catch {
        // Ignore storage errors in restricted environments
      }
      return next;
    });
  }

  onSidebarInteraction(event: Event): void {
    if (!this.billingFocus.isActive()) return;
    event.preventDefault();
    event.stopPropagation();
  }

  exitBillingFocus(): void {
    if (this.billingFocus.isSaving()) return;
    if (this.isProductCreateFocus()) {
      const returnToInventory = this.currentUrl().includes('returnTo=inventory');
      this.router.navigate([returnToInventory ? '/operations/inventory' : '/masters/products']);
      return;
    }
    const isPurchase = this.currentUrl().startsWith('/operations/purchases');
    this.router.navigate([isPurchase ? '/operations/purchases' : '/operations/sales']);
  }

  private isProductCreateFocus(): boolean {
    return this.currentUrl().split('?')[0].startsWith('/masters/products/new');
  }

  get focusExitLabel(): string {
    if (this.isProductCreateFocus()) return 'Exit Add Products';
    return this.currentUrl().startsWith('/operations/purchases') ? 'Exit Purchase' : 'Exit Billing';
  }

  get focusLeaveTitle(): string {
    if (this.isProductCreateFocus()) return 'Leave Add Products?';
    return this.currentUrl().startsWith('/operations/purchases') ? 'Leave Purchase Entry?' : 'Leave Sales Billing?';
  }

  get focusLeaveDescription(): string {
    if (this.isProductCreateFocus()) {
      return 'You have unsaved product entries. If you leave now, your entered rows will be lost.';
    }
    return 'You have unsaved changes in the active session. If you leave now, unsaved changes will be lost. Save as a draft first if you want to resume later.';
  }

  get focusLeaveStayLabel(): string {
    if (this.isProductCreateFocus()) return 'Stay on Add Products';
    return this.currentUrl().startsWith('/operations/purchases') ? 'Stay on Purchase' : 'Stay on Billing';
  }

  get focusLeaveConfirmLabel(): string {
    if (this.isProductCreateFocus()) return 'Leave Add Products';
    return this.currentUrl().startsWith('/operations/purchases') ? 'Leave Purchase' : 'Leave Billing';
  }

  stayOnBilling(): void {
    this.billingFocus.cancelLeave();
  }

  confirmLeaveBilling(): void {
    this.billingFocus.confirmLeave();
  }

  closeMobileSidebar(): void {
    this.mobileExpanded.set(false);
  }

  toggleUserMenu(): void {
    this.userMenuOpen.update(value => !value);
  }

  closeUserMenu(): void {
    this.userMenuOpen.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.userMenuOpen()) return;
    const target = event.target as Node | null;
    if (target && !this.elementRef.nativeElement.contains(target)) {
      this.userMenuOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscapeKey(event?: Event): void {
    if (this.billingFocus.leaveConfirmOpen()) {
      event?.preventDefault();
      event?.stopPropagation();
      this.billingFocus.cancelLeave();
      return;
    }
    if (this.userMenuOpen()) {
      this.userMenuOpen.set(false);
    }
    if (this.mobileExpanded()) {
      this.mobileExpanded.set(false);
    }
  }

  retryPermissions(): void {
    if (this.retryingPermissions()) return;
    this.retryingPermissions.set(true);
    console.debug('[Permissions] retry started');
    this.permissionService.loadCurrentPermissions(true).subscribe({
      next: () => {
        console.debug('[Permissions] retry succeeded');
      },
      error: () => {
        console.warn('[Permissions] retry failed');
        this.retryingPermissions.set(false);
      },
      complete: () => {
        this.retryingPermissions.set(false);
      }
    });
  }

  refreshCurrentPage(): void {
    if (this.isRefreshing()) return;
    this.isRefreshing.set(true);

    // Reload the current ERP view and its data from the server.
    // The browser/Electron runtime keeps the current URL and query parameters.
    if (typeof window !== 'undefined') {
      window.location.reload();
    } else {
      this.isRefreshing.set(false);
    }
  }

  logout(): void {
    if (this.isLoggingOut()) return;
    this.userMenuOpen.set(false);
    this.isLoggingOut.set(true);
    this.authService.logout().subscribe({
      next: () => this.router.navigate(['/auth/login']),
      error: () => this.router.navigate(['/auth/login']),
      complete: () => this.isLoggingOut.set(false)
    });
  }
}
