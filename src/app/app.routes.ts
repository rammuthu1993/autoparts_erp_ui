import { Routes } from '@angular/router';
import { AuthLayoutComponent } from './layout/auth-layout/auth-layout.component';
import { MainLayoutComponent } from './layout/main-layout/main-layout.component';
import { authGuard } from './core/auth/guards/auth.guard';
import { guestGuard } from './core/auth/guards/guest.guard';
import { permissionGuard } from './core/auth/guards/permission.guard';
import { billingFocusLeaveGuard } from './core/billing/billing-focus-leave.guard';

export const routes: Routes = [
  {
    path: 'auth', component: AuthLayoutComponent, canActivate: [guestGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'login' },
      { path: 'login', loadComponent: () => import('./features/auth/pages/login/login.component').then(m => m.LoginComponent) }
    ]
  },
  {
    path: '', component: MainLayoutComponent, canActivate: [authGuard],
    children: [
      { path: 'dashboard', canActivate: [permissionGuard], data: { permissions: ['DASHBOARD.VIEW'] },
        loadComponent: () => import('./features/dashboard/pages/dashboard/dashboard.component').then(m => m.DashboardComponent) },

      { path: 'masters/products/new', canActivate: [permissionGuard], data: { permissions: ['PRODUCTS.CREATE'] },
        loadComponent: () => import('./features/masters/pages/product-create-page/product-create-page.component').then(m => m.ProductCreatePageComponent) },
      { path: 'masters/products', canActivate: [permissionGuard], data: { masterType: 'products', permissions: ['PRODUCTS.VIEW'] },
        loadComponent: () => import('./features/masters/pages/products-page/products-page.component').then(m => m.ProductsPageComponent) },
      { path: 'masters/categories', canActivate: [permissionGuard], data: { masterType: 'categories', permissions: ['CATEGORIES.VIEW'] },
        loadComponent: () => import('./features/masters/pages/categories-page/categories-page.component').then(m => m.CategoriesPageComponent) },
      { path: 'masters/brands', canActivate: [permissionGuard], data: { masterType: 'brands', permissions: ['BRANDS.VIEW'] },
        loadComponent: () => import('./features/masters/pages/brands-page/brands-page.component').then(m => m.BrandsPageComponent) },
      { path: 'masters/customers', canActivate: [permissionGuard], data: { masterType: 'customers', permissions: ['CUSTOMERS.VIEW'] },
        loadComponent: () => import('./features/masters/pages/customers-page/customers-page.component').then(m => m.CustomersPageComponent) },
      { path: 'masters/suppliers', canActivate: [permissionGuard], data: { masterType: 'suppliers', permissions: ['SUPPLIERS.VIEW'] },
        loadComponent: () => import('./features/masters/pages/suppliers-page/suppliers-page.component').then(m => m.SuppliersPageComponent) },

      { path: 'operations/sales', canActivate: [permissionGuard], data: { permissions: ['SALES.VIEW'] },
        loadComponent: () => import('./features/sales/pages/sales-page/sales-page.component').then(m => m.SalesPageComponent) },
      { path: 'operations/sales/billing', canActivate: [permissionGuard], canDeactivate: [billingFocusLeaveGuard], data: { permissions: ['SALES.VIEW', 'SALES.CREATE'] },
        loadComponent: () => import('./features/sales/pages/sales-page/sales-page.component').then(m => m.SalesPageComponent) },
      { path: 'operations/purchases/new', canActivate: [permissionGuard], canDeactivate: [billingFocusLeaveGuard], data: { permissions: ['PURCHASES.CREATE', 'PURCHASES.UPDATE'] },
        loadComponent: () => import('./features/operations/pages/purchase-entry/purchase-entry.component').then(m => m.PurchaseEntryComponent) },
      { path: 'operations/purchases/intelligence', canActivate: [permissionGuard], data: { permissions: ['PURCHASES.VIEW'] },
        loadComponent: () => import('./features/operations/pages/purchase-intelligence/purchase-intelligence.component').then(m => m.PurchaseIntelligenceComponent) },
      { path: 'operations/purchases', canActivate: [permissionGuard], data: { permissions: ['PURCHASES.VIEW'] },
        loadComponent: () => import('./features/operations/pages/purchases/purchases.component').then(m => m.PurchasesComponent) },
      { path: 'operations/inventory/velocity', canActivate: [permissionGuard], data: { permissions: ['INVENTORY.VIEW'] },
        loadComponent: () => import('./features/operations/pages/stock-velocity/stock-velocity.component').then(m => m.StockVelocityComponent) },
      { path: 'operations/inventory', canActivate: [permissionGuard], data: { permissions: ['INVENTORY.VIEW'] },
        loadComponent: () => import('./features/operations/pages/inventory/inventory.component').then(m => m.InventoryComponent) },
      { path: 'operations/cash-register', canActivate: [permissionGuard], data: { permissions: ['CASH_REGISTER.VIEW'] },
        loadComponent: () => import('./features/operations/pages/cash-register/cash-register.component').then(m => m.CashRegisterComponent) },
      { path: 'operations/daily-closing', canActivate: [permissionGuard], data: { permissions: ['DAILY_CLOSING.VIEW'] },
        loadComponent: () => import('./features/operations/pages/daily-closing/daily-closing.component').then(m => m.DailyClosingComponent) },

      { path: 'finance/sales-returns', canActivate: [permissionGuard], data: { permissions: ['SALES_RETURNS.VIEW'], financeSection: 'sales-returns' },
        loadComponent: () => import('./features/finance/pages/finance-operations/finance-operations.component').then(m => m.FinanceOperationsComponent) },
      { path: 'finance/purchase-returns', canActivate: [permissionGuard], data: { permissions: ['PURCHASE_RETURNS.VIEW'], financeSection: 'purchase-returns' },
        loadComponent: () => import('./features/finance/pages/finance-operations/finance-operations.component').then(m => m.FinanceOperationsComponent) },
      { path: 'finance/expenses', canActivate: [permissionGuard], data: { permissions: ['EXPENSES.VIEW'], financeSection: 'expenses' },
        loadComponent: () => import('./features/finance/pages/finance-operations/finance-operations.component').then(m => m.FinanceOperationsComponent) },
      { path: 'finance/ledgers', canActivate: [permissionGuard], data: { permissions: ['EXPENSES.LEDGER_VIEW', 'PURCHASES.LEDGER_VIEW', 'CUSTOMERS.LEDGER_VIEW', 'SUPPLIERS.LEDGER_VIEW', 'SALES.LEDGER_VIEW'], financeSection: 'ledgers' },
        loadComponent: () => import('./features/finance/pages/finance-operations/finance-operations.component').then(m => m.FinanceOperationsComponent) },
      { path: 'finance/customer-collection', canActivate: [permissionGuard], data: { permissions: ['CUSTOMER_COLLECTION.VIEW'] },
        loadComponent: () => import('./features/customer-collection/pages/collection-dashboard/collection-dashboard.component').then(m => m.CollectionDashboardComponent) },

      { path: 'masters/tax-setup', canActivate: [permissionGuard], data: { permissions: ['TAX_RATES.VIEW'] },
        loadComponent: () => import('./features/tax/pages/tax-setup/tax-setup.component').then(m => m.TaxSetupComponent) },

      { path: 'admin/users', canActivate: [permissionGuard], data: { adminTab: 'users', permissions: ['USERS.VIEW'] },
        loadComponent: () => import('./features/administration/pages/administration/administration.component').then(m => m.AdministrationComponent) },
      { path: 'admin/roles', canActivate: [permissionGuard], data: { adminTab: 'roles', permissions: ['ROLES.VIEW'] },
        loadComponent: () => import('./features/administration/pages/administration/administration.component').then(m => m.AdministrationComponent) },
      { path: 'admin/audit-logs', canActivate: [permissionGuard], data: { adminTab: 'audit', permissions: ['AUDIT_LOGS.VIEW'] },
        loadComponent: () => import('./features/administration/pages/administration/administration.component').then(m => m.AdministrationComponent) },
      { path: 'admin/settings', canActivate: [permissionGuard], data: { adminTab: 'settings', permissions: ['USERS.VIEW'] },
        loadComponent: () => import('./features/administration/pages/administration/administration.component').then(m => m.AdministrationComponent) },

      { path: 'reports', canActivate: [permissionGuard], data: { permissions: ['REPORTS.VIEW'] },
        loadComponent: () => import('./features/reports/pages/reports-page/reports-page.component').then(m => m.ReportsPageComponent) },

      { path: 'ai-assistant', canActivate: [permissionGuard], data: { permissions: ['AI_ASSISTANT.USE'] },
        loadComponent: () => import('./features/ai-assistant/pages/ai-assistant/ai-assistant.component').then(m => m.AiAssistantComponent) },

      { path: 'ai-assistant/knowledge', canActivate: [permissionGuard], data: { permissions: ['AI_ASSISTANT.USE'] },
        loadComponent: () => import('./features/ai-assistant/pages/knowledge-base/knowledge-base.component').then(m => m.KnowledgeBaseComponent) },

      { path: 'admin/ai-evaluation', canActivate: [permissionGuard], data: { permissions: ['USERS.VIEW', 'AI_ASSISTANT.USE'] },
        loadComponent: () => import('./features/ai-evaluation/pages/ai-evaluation/ai-evaluation.component').then(m => m.AiEvaluationComponent) },

      { path: 'admin/ai-monitoring', canActivate: [permissionGuard], data: { permissions: ['USERS.VIEW', 'AI_ASSISTANT.USE'] },
        loadComponent: () => import('./features/ai-monitoring/pages/ai-monitoring/ai-monitoring.component').then(m => m.AiMonitoringComponent) },

      { path: 'access-denied', loadComponent: () => import('./shared/pages/access-denied/access-denied.component').then(m => m.AccessDeniedComponent) },
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' }
    ]
  },
  { path: '**', redirectTo: 'dashboard' }
];
