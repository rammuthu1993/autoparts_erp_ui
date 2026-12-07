import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { DashboardService } from '../../services/dashboard.service';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import {
  DashboardSummary, DashboardTrendGroup, DashboardTrends,
  InventoryStock
} from '../../models/dashboard.model';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';

type TrendMetric = 'salesRevenue' | 'collections' | 'netPurchaseValue' | 'expenses' | 'refunds';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, DecimalPipe, AppIconComponent, SkeletonComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent {
  private readonly dashboardService = inject(DashboardService);
  private readonly authState = inject(AuthStateService);
  readonly canViewDashboard = computed(() => this.authState.hasPermission('DASHBOARD.VIEW'));
  readonly canViewSales = computed(() => this.authState.hasPermission('SALES.VIEW'));
  readonly canViewPurchases = computed(() => this.authState.hasPermission('PURCHASES.VIEW'));
  readonly canViewExpenses = computed(() => this.authState.hasPermission('EXPENSES.VIEW'));
  readonly canViewInventory = computed(() => this.authState.hasPermission('INVENTORY.VIEW'));
  readonly canViewFunds = computed(() => this.authState.hasPermission('CASH_REGISTER.VIEW'));
  readonly canViewTrends = computed(() => this.authState.hasPermission('REPORTS.VIEW'));

  private requestSequence = 0;
  private trendSequence = 0;
  private lowStockSequence = 0;

  private readonly today = new Date();
  readonly fromDate = signal(this.toDateInput(new Date(this.today.getFullYear(), this.today.getMonth(), 1)));
  readonly toDate = signal(this.toDateInput(this.today));
  readonly summary = signal<DashboardSummary | null>(null);
  readonly comparison = signal<DashboardSummary | null>(null);
  readonly lowStockItems = signal<InventoryStock[]>([]);
  readonly lowStockTotal = signal(0);
  readonly loading = signal(false);
  readonly trendsLoading = signal(false);
  readonly lowStockLoading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly lowStockError = signal<string | null>(null);
  readonly trendsError = signal<string | null>(null);
  readonly lastUpdated = signal<Date | null>(null);
  readonly trends = signal<DashboardTrends | null>(null);
  readonly trendGroup = signal<DashboardTrendGroup>('MONTH');
  readonly activePreset = signal<string>('MONTH');
  readonly trendMetric = signal<TrendMetric>('salesRevenue');
  readonly compareEnabled = signal(true);

  readonly sales = computed(() => this.summary()?.sales ?? null);
  readonly purchases = computed(() => this.summary()?.purchases ?? null);
  readonly expenses = computed(() => this.summary()?.expenses ?? null);
  readonly funds = computed(() => this.summary()?.funds ?? null);
  readonly actualCollectionChannels = computed(() => {
    const sales = this.sales();
    if (!sales) return [];
    const entries = [
      { label: 'Cash', value: sales.cashCollections },
      { label: 'UPI', value: sales.upiCollections },
      { label: 'Card', value: sales.cardCollections },
      { label: 'Bank', value: sales.bankCollections }
    ];
    const total = entries.reduce((sum, item) => sum + (item.value || 0), 0);
    return entries.map(item => ({ ...item, percent: total > 0 ? Math.round(item.value / total * 100) : 0 }));
  });
  readonly purchaseChannels = computed(() => {
    const purchases = this.purchases();
    if (!purchases) return [];
    const entries = [
      { label: 'Cash', value: purchases.cashPayments },
      { label: 'UPI', value: purchases.upiPayments },
      { label: 'Card', value: purchases.cardPayments },
      { label: 'Bank', value: purchases.bankPayments }
    ];
    const total = entries.reduce((sum, item) => sum + (item.value || 0), 0);
    return entries.map(item => ({ ...item, percent: total > 0 ? Math.round(item.value / total * 100) : 0 }));
  });
  readonly invoiceComparisonText = computed(() => this.comparisonText(
    this.sales()?.invoiceTotal, this.comparison()?.sales?.invoiceTotal
  ));
  readonly collectionComparisonText = computed(() => this.comparisonText(
    this.sales()?.netCollectionTotal, this.comparison()?.sales?.netCollectionTotal
  ));

  private comparisonText(current?: number, previous?: number): string {
    if (current == null || previous == null) return 'Comparison unavailable';
    if (previous === 0) return current === 0 ? 'No change' : 'New activity vs previous period';
    const change = ((current - previous) / Math.abs(previous)) * 100;
    const sign = change > 0 ? '+' : '';
    return `${sign}${change.toFixed(1)}% vs previous period`;
  }

  readonly trendMetricLabel = computed(() => ({
    salesRevenue: 'Sales revenue',
    collections: 'Actual collections',
    netPurchaseValue: 'Net purchase value',
    expenses: 'Expenses',
    refunds: 'Refunds'
  }[this.trendMetric()]));
  readonly trendBars = computed(() => {
    const points = this.trends()?.points ?? [];
    const key = this.trendMetric();
    const max = Math.max(1, ...points.map(point => Number(point[key] ?? 0)));
    return points.map(point => ({
      label: this.periodLabel(point.periodStart),
      value: Number(point[key] ?? 0),
      height: Math.max(2, Number(point[key] ?? 0) / max * 100),
      sales: Number(point.salesRevenue ?? 0),
      collections: Number(point.collections ?? 0)
    }));
  });
  readonly trendTotal = computed(() => this.trendBars().reduce((sum, point) => sum + point.value, 0));

  readonly maxSalesPurchaseTrend = computed(() => {
    const points = this.trends()?.points ?? [];
    return Math.max(0, ...points.flatMap(p => [Number(p.salesRevenue ?? 0), Number(p.netPurchaseValue ?? 0)]));
  });

  readonly donutSegments = computed(() => {
    const sales = this.sales();
    const raw = [
      { label: 'Cash', value: Number(sales?.cashCollections ?? 0), color: '#1677c8' },
      { label: 'UPI', value: Number(sales?.upiCollections ?? 0), color: '#10b981' },
      { label: 'Card', value: Number(sales?.cardCollections ?? 0), color: '#f59e0b' },
      { label: 'Bank', value: Number(sales?.bankCollections ?? 0), color: '#6366f1' }
    ];
    const total = raw.reduce((sum, item) => sum + item.value, 0);
    const circumference = 2 * Math.PI * 52;
    let accumulated = 0;
    return raw.map(item => {
      const percent = total > 0 ? (item.value / total) * 100 : 0;
      const sliceLength = total > 0 ? (item.value / total) * circumference : 0;
      const segment = {
        ...item,
        percent,
        dashArray: `${sliceLength} ${circumference}`,
        dashOffset: -accumulated
      };
      accumulated += sliceLength;
      return segment;
    });
  });

  readonly donutTotal = computed(() => {
    const sales = this.sales();
    return Number(sales?.cashCollections ?? 0) + Number(sales?.upiCollections ?? 0) +
      Number(sales?.cardCollections ?? 0) + Number(sales?.bankCollections ?? 0);
  });

  salesBarHeight(point: any): number {
    const max = this.maxSalesPurchaseTrend();
    return max > 0 ? (Number(point?.salesRevenue ?? 0) / max) * 100 : 0;
  }

  purchaseBarHeight(point: any): number {
    const max = this.maxSalesPurchaseTrend();
    return max > 0 ? (Number(point?.netPurchaseValue ?? 0) / max) * 100 : 0;
  }

  constructor() { if (this.canViewDashboard()) this.loadDashboard(); }

  onFromDateChange(event: Event): void { this.fromDate.set((event.target as HTMLInputElement).value); this.activePreset.set('CUSTOM'); }
  onToDateChange(event: Event): void { this.toDate.set((event.target as HTMLInputElement).value); this.activePreset.set('CUSTOM'); }

  setPreset(preset: string): void {
    this.activePreset.set(preset);
    const end = new Date();
    const start = new Date(end);
    if (preset === 'TODAY') {
      // same date
    } else if (preset === '7D') start.setDate(end.getDate() - 6);
    else if (preset === '30D') start.setDate(end.getDate() - 29);
    else if (preset === '90D') start.setDate(end.getDate() - 89);
    else if (preset === 'WEEK') {
      start.setDate(end.getDate() - ((end.getDay() + 6) % 7));
    } else if (preset === 'MONTH') start.setDate(1);
    else if (preset === 'YEAR') { start.setMonth(0, 1); }
    this.fromDate.set(this.toDateInput(start));
    this.toDate.set(this.toDateInput(end));
    this.loadDashboard();
  }

  setTrendGroup(group: DashboardTrendGroup): void {
    this.trendGroup.set(group);
    this.loadTrends();
  }

  setTrendMetric(metric: TrendMetric): void { this.trendMetric.set(metric); }

  loadDashboard(): void {
    if (!this.canViewDashboard()) return;
    const from = this.fromDate();
    const to = this.toDate();
    if (!from || !to || from > to) {
      this.errorMessage.set('Choose a valid date range. Start date must be before or equal to end date.');
      return;
    }
    const sequence = ++this.requestSequence;
    this.loading.set(true);
    this.errorMessage.set(null);
    this.dashboardService.getSummary(from, to).subscribe({
      next: value => {
        if (sequence !== this.requestSequence) return;
        this.summary.set(value);
        this.lastUpdated.set(new Date());
        this.loading.set(false);
      },
      error: error => {
        if (sequence !== this.requestSequence) return;
        this.loading.set(false);
        if (error?.status !== 403) this.errorMessage.set(error?.error?.message ?? 'Dashboard summary could not be loaded. Check backend connection.');
      }
    });
    if (this.compareEnabled()) this.loadComparison(from, to, sequence);
    if (this.canViewTrends()) this.loadTrends(); else { this.trends.set(null); this.trendsError.set(null); this.trendsLoading.set(false); }
    if (this.canViewInventory()) this.loadLowStock(); else { this.lowStockItems.set([]); this.lowStockTotal.set(0); this.lowStockError.set(null); this.lowStockLoading.set(false); }
  }

  private loadComparison(from: string, to: string, sequence: number): void {
    if (!this.compareEnabled()) { this.comparison.set(null); return; }
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    const previousEnd = new Date(start); previousEnd.setDate(previousEnd.getDate() - 1);
    const previousStart = new Date(previousEnd); previousStart.setDate(previousStart.getDate() - days + 1);
    this.dashboardService.getSummary(this.toDateInput(previousStart), this.toDateInput(previousEnd)).subscribe({
      next: value => { if (sequence === this.requestSequence) this.comparison.set(value); },
      error: () => { if (sequence === this.requestSequence) this.comparison.set(null); }
    });
  }

  private loadTrends(): void {
    if (!this.canViewTrends()) return;
    const sequence = ++this.trendSequence;
    this.trendsLoading.set(true);
    this.trendsError.set(null);
    this.dashboardService.getTrends(this.fromDate(), this.toDate(), this.trendGroup()).subscribe({
      next: value => {
        if (sequence !== this.trendSequence) return;
        this.trends.set(value);
        this.trendsLoading.set(false);
      },
      error: error => {
        if (sequence !== this.trendSequence) return;
        this.trendsLoading.set(false);
        if (error?.status !== 403) this.trendsError.set(error?.error?.message ?? 'Business trends are temporarily unavailable.');
      }
    });
  }

  private loadLowStock(): void {
    if (!this.canViewInventory()) return;
    const sequence = ++this.lowStockSequence;
    this.lowStockLoading.set(true);
    this.lowStockError.set(null);
    this.dashboardService.getLowStock().subscribe({
      next: response => {
        if (sequence !== this.lowStockSequence) return;
        this.lowStockItems.set(response.content ?? []);
        this.lowStockTotal.set(response.totalElements ?? 0);
        this.lowStockLoading.set(false);
      },
      error: error => {
        if (sequence !== this.lowStockSequence) return;
        this.lowStockLoading.set(false);
        if (error?.status !== 403) this.lowStockError.set(error?.error?.message ?? 'Low-stock information is temporarily unavailable.');
      }
    });
  }

  periodLabel(value: string): string {
    const date = new Date(`${value}T00:00:00`);
    if (this.trendGroup() === 'YEAR') return date.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
    if (this.trendGroup() === 'MONTH') return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  }

  private toDateInput(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
