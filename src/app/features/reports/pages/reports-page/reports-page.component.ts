import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';

type TrendMetric =
  | 'salesRevenue'
  | 'invoiceCount'
  | 'averageInvoiceValue'
  | 'collections'
  | 'refunds'
  | 'purchaseValue'
  | 'purchaseCount'
  | 'supplierPayments'
  | 'expenses'
  | 'netCashflow';
type DatePreset = 'TODAY' | '7D' | '30D' | '90D' | 'WEEK' | 'MONTH' | 'YEAR' | 'CUSTOM';
type ReportTab = 'overview' | 'inventory' | 'customers' | 'suppliers' | 'targets' | 'quality' | 'reconciliation' | 'scenario';
@Component({ selector: 'app-reports-page', standalone: true, imports: [CommonModule, FormsModule, CurrencyPipe, DatePipe, DecimalPipe, SkeletonComponent], templateUrl: './reports-page.component.html', styleUrl: './reports-page.component.scss', changeDetection: ChangeDetectionStrategy.OnPush })
export class ReportsPageComponent {
  private readonly http = inject(HttpClient); private readonly auth = inject(AuthStateService); private readonly toast = inject(ToastService);
  readonly canAdvanced = computed(() => this.auth.hasPermission('REPORTS.ADVANCED_VIEW'));
  readonly isAdmin = computed(() => this.auth.hasRole('ADMIN') || this.auth.hasRole('SUPER_ADMIN'));
  readonly tabs: {key: ReportTab; label: string; advanced?: boolean}[] = [
    {key:'overview',label:'Business overview'}, {key:'inventory',label:'Inventory analytics',advanced:true}, {key:'customers',label:'Customer analytics',advanced:true}, {key:'suppliers',label:'Supplier analytics',advanced:true}, {key:'targets',label:'Targets & forecast',advanced:true}, {key:'quality',label:'Data quality',advanced:true}, {key:'reconciliation',label:'Reconciliation',advanced:true}, {key:'scenario',label:'What-if scenario',advanced:true}
  ];
  readonly visibleTabs = computed(() => this.tabs.filter(t => !t.advanced || this.canAdvanced()));
  readonly activeTab = signal<ReportTab>('overview'); readonly loading = signal(false); readonly saving = signal(false);
  readonly trendLoading = signal(false);
  readonly trendError = signal<string | null>(null);
  private trendRequestSequence = 0;
  readonly trendGroupBy = signal<'DAY'|'WEEK'|'MONTH'|'YEAR'>('MONTH');
  readonly activePreset = signal<DatePreset>('MONTH');
  readonly datePresets: { key: Exclude<DatePreset, 'CUSTOM'>; label: string }[] = [
    { key: 'TODAY', label: 'Today' },
    { key: '7D', label: '7 days' },
    { key: '30D', label: '30 days' },
    { key: '90D', label: '90 days' },
    { key: 'WEEK', label: 'This week' },
    { key: 'MONTH', label: 'This month' },
    { key: 'YEAR', label: 'This year' }
  ];
  readonly trendMetric = signal<TrendMetric>('salesRevenue');
  readonly trends = signal<any>(null);
  readonly trendMetrics: {key:TrendMetric;label:string}[] = [
    {key:'salesRevenue',label:'Sales value'},
    {key:'invoiceCount',label:'Invoice count'},
    {key:'averageInvoiceValue',label:'Average invoice value'},
    {key:'collections',label:'Collections received'},
    {key:'refunds',label:'Sales refunds paid'},
    {key:'purchaseValue',label:'Received purchase value'},
    {key:'purchaseCount',label:'Received purchase count'},
    {key:'supplierPayments',label:'Supplier payments'},
    {key:'expenses',label:'Expenses'},
    {key:'netCashflow',label:'Net payment movement (proxy)'}
  ];
  readonly fromDate = signal(this.monthStart()); readonly toDate = signal(this.today());
  readonly overview = signal<any>(null); readonly inventory = signal<any>(null); readonly customers = signal<any>(null); readonly suppliers = signal<any>(null);
  readonly targets = signal<any>(null); readonly quality = signal<any>(null); readonly reconciliation = signal<any>(null); readonly scenario = signal<any>(null);
  readonly issueStatus = signal<Record<string,string>>({}); readonly issueNotes = signal<Record<string,string>>({});
  readonly targetForm = signal({metricKey:'MONTHLY_SALES',periodStart:this.monthStart(),periodEnd:this.today(),targetValue:0,productId:null as number|null,categoryId:null as number|null});
  readonly scenarioForm = signal({sellingPriceChangePercent:0,salesVolumeChangePercent:0,expenseChangePercent:0});
  readonly targetMetrics = ['MONTHLY_SALES','PRODUCT_SALES','CATEGORY_REVENUE','EXPENSE_BUDGET'];
  constructor(){ this.load(); }
  private today(): string { const d=new Date(); return this.localDate(d); }
  private monthStart(): string { const d=new Date(); return this.localDate(new Date(d.getFullYear(),d.getMonth(),1)); }
  private localDate(d:Date):string { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  setTab(tab:ReportTab):void { this.activeTab.set(tab); this.load(); }
  setFrom(v:string):void { this.fromDate.set(v); this.activePreset.set('CUSTOM'); }
  setTo(v:string):void { this.toDate.set(v); this.activePreset.set('CUSTOM'); }
  setPreset(preset: Exclude<DatePreset, 'CUSTOM'>): void {
    const end = new Date(`${this.today()}T00:00:00`);
    const start = new Date(end);
    switch (preset) {
      case 'TODAY': break;
      case '7D': start.setDate(start.getDate() - 6); break;
      case '30D': start.setDate(start.getDate() - 29); break;
      case '90D': start.setDate(start.getDate() - 89); break;
      case 'WEEK': {
        const day = start.getDay();
        const diff = day === 0 ? 6 : day - 1;
        start.setDate(start.getDate() - diff);
        break;
      }
      case 'MONTH': start.setDate(1); break;
      case 'YEAR': start.setMonth(0, 1); break;
    }
    this.activePreset.set(preset);
    this.fromDate.set(this.localDate(start));
    this.toDate.set(this.today());
    this.load();
  }
  applyDates():void { if(this.fromDate()>this.toDate()){this.toast.warning('From date must be before or equal to To date.');return;} this.load(); }
  private params():HttpParams { return new HttpParams().set('fromDate',this.fromDate()).set('toDate',this.toDate()); }
  load():void {
    const tab=this.activeTab(); this.loading.set(true); let request;
    switch(tab){
      case 'overview':
        request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/dashboard`,{params:this.params()});
        // Load the trend series with the overview. Previously this endpoint was
        // called only after changing the interval, leaving the initial chart blank.
        this.loadTrends();
        break;
      case 'inventory': request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/inventory/advanced`,{params:this.params()}); break;
      case 'customers': request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/customers/advanced`,{params:this.params()}); break;
      case 'suppliers': request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/suppliers/advanced`,{params:this.params()}); break;
      case 'targets': request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/targets`,{params:this.params()}); break;
      case 'quality': request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/data-quality`,{params:this.params()}); break;
      case 'reconciliation': request=this.http.get<any>(`${API_BASE_URL}/api/v1/reports/reconciliation`,{params:this.params()}); break;
      case 'scenario': request=this.http.post<any>(`${API_BASE_URL}/api/v1/reports/scenarios`,{fromDate:this.fromDate(),toDate:this.toDate(),...this.scenarioForm()}); break;
    }
    request.pipe(finalize(()=>this.loading.set(false))).subscribe({next:data=>{switch(tab){case'overview':this.overview.set(data);break;case'inventory':this.inventory.set(data);break;case'customers':this.customers.set(data);break;case'suppliers':this.suppliers.set(data);break;case'targets':this.targets.set(data);break;case'quality':this.quality.set(data);break;case'reconciliation':this.reconciliation.set(data);break;case'scenario':this.scenario.set(data);break;}},error:e=>this.toast.error(e?.error?.message||`Unable to load ${tab} report. Check your report permissions and API response.`)});
  }
  setTrendGroupBy(value:'DAY'|'WEEK'|'MONTH'|'YEAR'):void { this.trendGroupBy.set(value); this.loadTrends(); }
  setTrendMetric(value:TrendMetric):void { this.trendMetric.set(value); }
  loadTrends():void {
    if (this.fromDate() > this.toDate()) return;
    const requestSequence = ++this.trendRequestSequence;
    const requestedFrom = this.fromDate();
    const requestedTo = this.toDate();
    const requestedGroup = this.trendGroupBy();
    const params = this.params().set('groupBy', requestedGroup);
    this.trendLoading.set(true);
    this.trendError.set(null);
    this.trends.set(null);
    this.http.get<any>(`${API_BASE_URL}/api/v1/reports/trends`, {params})
      .pipe(finalize(()=>{
        if (requestSequence === this.trendRequestSequence) this.trendLoading.set(false);
      }))
      .subscribe({
        next:data=>{
          if (requestSequence !== this.trendRequestSequence) return;
          if (!data || !Array.isArray(data.points)) {
            this.trends.set(null);
            this.trendError.set('The trend API returned an unexpected response. Refresh the report and try again.');
            return;
          }
          if (data.fromDate !== requestedFrom || data.toDate !== requestedTo ||
              String(data.groupBy || '').toUpperCase() !== requestedGroup) {
            this.trends.set(null);
            this.trendError.set('The trend response does not match the selected dates and interval. Please retry.');
            return;
          }
          this.trends.set(data);
        },
        error:e=>{
          if (requestSequence !== this.trendRequestSequence) return;
          this.trends.set(null);
          this.trendError.set(e?.error?.message || e?.error?.detail ||
            'Unable to load business trends. Check REPORTS.VIEW access and the /api/v1/reports/trends endpoint.');
          this.toast.error(this.trendError() || 'Unable to load business trend analytics.');
        }
      });
  }
  trendValue(point:any):number {
    const m=this.trendMetric();
    if(m==='invoiceCount') return Number(point.invoiceCount||0);
    if(m==='purchaseCount') return Number(point.purchaseCount||0);
    if(m==='averageInvoiceValue') {
      const count=Number(point.invoiceCount||0);
      return count>0 ? Number(point.salesRevenue||0)/count : 0;
    }
    // This is a payment movement proxy across payment methods, not a cash-ledger
    // balance or accounting cash-flow statement.
    if(m==='netCashflow') return Number(point.collections||0)-Number(point.refunds||0)-Number(point.supplierPayments||0)-Number(point.expenses||0);
    return Number(point[m]||0);
  }
  trendMetricIsCount():boolean {
    return this.trendMetric()==='invoiceCount' || this.trendMetric()==='purchaseCount';
  }
  trendDisplayValue(value:number):string {
    if (this.trendMetricIsCount()) return new Intl.NumberFormat('en-IN',{maximumFractionDigits:0}).format(value);
    return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(value);
  }
  trendTooltip(point:any):string {
    return `${this.trendLabel(point.periodStart)} · ${this.trendDisplayValue(this.trendValue(point))}`;
  }
  hasTrendActivity():boolean {
    return (this.trends()?.points||[]).some((point:any)=>Math.abs(this.trendValue(point))>0);
  }
  trendHeadlineValue():number {
    const points=this.trends()?.points||[];
    if(this.trendMetric()==='averageInvoiceValue') {
      const invoices=points.reduce((sum:number,p:any)=>sum+Number(p.invoiceCount||0),0);
      const revenue=points.reduce((sum:number,p:any)=>sum+Number(p.salesRevenue||0),0);
      return invoices>0?revenue/invoices:0;
    }
    return points.reduce((sum:number,p:any)=>sum+this.trendValue(p),0);
  }
  trendPeakPoint():any|null {
    const points=this.trends()?.points||[];
    if(!points.length)return null;
    return points.reduce((peak:any,p:any)=>Math.abs(this.trendValue(p))>Math.abs(this.trendValue(peak))?p:peak,points[0]);
  }
  trendBarHeight(point:any):number {
    const values=(this.trends()?.points||[]).map((x:any)=>Math.abs(this.trendValue(x)));
    const max=Math.max(0,...values);
    return max>0 ? Math.abs(this.trendValue(point))/max*100 : 0;
  }
  applyRecommendedTrendWindow():void {
    const end=new Date(`${this.today()}T00:00:00`);
    const start=new Date(end);
    switch(this.trendGroupBy()) {
      case 'DAY': start.setDate(start.getDate()-29); break;       // 30 daily points
      case 'WEEK': start.setDate(start.getDate()-7*51); break;   // about 52 weekly points
      case 'MONTH': start.setMonth(start.getMonth()-11,1); break;// 12 monthly points
      case 'YEAR': start.setFullYear(start.getFullYear()-4,0,1);break;// 5 yearly points
    }
    this.fromDate.set(this.localDate(start));
    this.toDate.set(this.today());
    this.load();
  }
  trendLabel(value:string):string {
    const d=new Date(`${value}T00:00:00`);
    if(this.trendGroupBy()==='YEAR') return String(d.getFullYear());
    if(this.trendGroupBy()==='MONTH') return d.toLocaleDateString('en-IN',{month:'short',year:'2-digit'});
    if(this.trendGroupBy()==='WEEK') return d.toLocaleDateString('en-IN',{day:'2-digit',month:'short'});
    return d.toLocaleDateString('en-IN',{day:'2-digit',month:'short'});
  }
  trackByPeriod(_:number,point:any):string { return point.periodStart; }

  updateIssue(issue:any):void { const status=this.issueStatus()[issue.issueKey]||issue.resolutionStatus||'OPEN'; const notes=this.issueNotes()[issue.issueKey]??issue.resolutionNotes??''; this.saving.set(true); this.http.patch(`${API_BASE_URL}/api/v1/reports/data-quality/issues/${encodeURIComponent(issue.issueKey)}`,{status,notes}).pipe(finalize(()=>this.saving.set(false))).subscribe({next:()=>{this.toast.success('Issue resolution updated.');this.load();},error:e=>this.toast.error(e?.error?.message||'Unable to update issue resolution.')}); }
  saveTarget():void { const f=this.targetForm(); if(f.periodStart>f.periodEnd||f.targetValue<0){this.toast.warning('Enter a valid target period and non-negative target.');return;} this.saving.set(true); this.http.post(`${API_BASE_URL}/api/v1/reports/targets`,f).pipe(finalize(()=>this.saving.set(false))).subscribe({next:()=>{this.toast.success('Target created.');this.load();},error:e=>this.toast.error(e?.error?.message||'Unable to create target. Admin permission is required.')}); }
  runScenario():void { this.load(); }

  exportExcel(): void {
    const tab = this.activeTab();
    const data = this.activeReportData(tab);
    if (!data) { this.toast.warning('Load a report before exporting.'); return; }

    const book = XLSX.utils.book_new();
    const sheets = this.buildExportSheets(tab, data);
    for (const sheet of sheets) {
      if (sheet.rows.length) {
        this.appendFormattedSheet(book, sheet.name, sheet.rows);
      }
    }
    if (!book.SheetNames.length) {
      this.appendFormattedSheet(book, 'Report', [data]);
    }
    XLSX.writeFile(book, `autoparts-${tab}-${this.fromDate()}-to-${this.toDate()}.xlsx`, { compression: true });
  }

  exportCsv(): void {
    const tab = this.activeTab();
    const data = this.activeReportData(tab);
    if (!data) { this.toast.warning('Load a report before exporting.'); return; }

    const sheets = this.buildExportSheets(tab, data);
    const primarySheet = tab === 'overview'
      ? (sheets.find(s => s.name === 'Trend Series' && s.rows.length) ?? sheets[0])
      : (sheets.find(s => s.name !== 'Summary' && s.rows.length) ?? sheets[0]);
    const rows = primarySheet?.rows?.length ? primarySheet.rows : [data];

    const csv = XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows));
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `autoparts-${tab}-${this.fromDate()}-to-${this.toDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private activeReportData(tab: ReportTab): any {
    return ({
      overview: this.overview(),
      inventory: this.inventory(),
      customers: this.customers(),
      suppliers: this.suppliers(),
      targets: this.targets(),
      quality: this.quality(),
      reconciliation: this.reconciliation(),
      scenario: this.scenario()
    } as Record<ReportTab, any>)[tab];
  }

  private appendFormattedSheet(book: XLSX.WorkBook, name: string, rows: Record<string, any>[]): void {
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const headers = Object.keys(rows[0] ?? {});
    worksheet['!cols'] = headers.map(header => {
      const maxLen = rows.reduce((max, row) => {
        const len = String(row[header] ?? '').length;
        return Math.max(max, len);
      }, header.length);
      return { wch: Math.min(44, Math.max(12, maxLen + 2)) };
    });
    XLSX.utils.book_append_sheet(book, worksheet, name.slice(0, 31));
  }

  private roundExport(value: any, decimals = 2): number {
    const num = Number(value ?? 0);
    if (!Number.isFinite(num)) return 0;
    const factor = 10 ** decimals;
    return Math.round((num + Number.EPSILON) * factor) / factor;
  }

  buildExportSheets(tab: ReportTab, data: any): { name: string; rows: Record<string, any>[] }[] {
    const generatedAt = new Date().toISOString();
    const tabLabel = this.tabs.find(t => t.key === tab)?.label ?? tab;
    const metaRows = (extra: Record<string, any>[] = []): Record<string, any>[] => [
      { Section: 'Report', Metric: 'Report Name', Value: `Autoparts ERP — ${tabLabel}` },
      { Section: 'Report', Metric: 'From Date', Value: this.fromDate() },
      { Section: 'Report', Metric: 'To Date', Value: this.toDate() },
      { Section: 'Report', Metric: 'Generated At', Value: generatedAt },
      ...extra
    ];

    switch (tab) {
      case 'overview': {
        const sales = data.sales ?? {};
        const purchases = data.purchases ?? {};
        const expenses = data.expenses ?? {};
        const netMovement = this.roundExport(
          Number(sales.collectionTotal || 0) - Number(purchases.paymentTotal || 0) - Number(expenses.expenseTotal || 0)
        );
        const summaryRows = metaRows([
          { Section: 'Sales', Metric: 'Completed Sales Total (INR)', Value: this.roundExport(sales.invoiceTotal) },
          { Section: 'Sales', Metric: 'Invoice Count', Value: Number(sales.invoiceCount ?? 0) },
          { Section: 'Sales', Metric: 'Collections Received (INR)', Value: this.roundExport(sales.collectionTotal) },
          { Section: 'Sales', Metric: 'Outstanding Receivable (INR)', Value: this.roundExport(sales.invoiceOutstandingAmount) },
          { Section: 'Sales', Metric: 'Credit-Marked Amount (INR)', Value: this.roundExport(sales.creditCollections) },
          { Section: 'Purchases', Metric: 'Received Purchases Total (INR)', Value: this.roundExport(purchases.purchaseTotal) },
          { Section: 'Purchases', Metric: 'Purchase Record Count', Value: Number(purchases.purchaseCount ?? 0) },
          { Section: 'Purchases', Metric: 'Supplier Payments Made (INR)', Value: this.roundExport(purchases.paymentTotal) },
          { Section: 'Expenses', Metric: 'Total Expenses (INR)', Value: this.roundExport(expenses.expenseTotal) },
          { Section: 'Expenses', Metric: 'Expense Record Count', Value: Number(expenses.expenseCount ?? 0) },
          { Section: 'Cashflow Proxy', Metric: 'Net Payment Movement (INR)', Value: netMovement }
        ]);
        const paymentChannels = this.donutSegments().map(seg => ({
          'Payment Method': seg.label,
          'Collected Amount (INR)': this.roundExport(seg.value),
          'Share (%)': this.roundExport(seg.percent, 1)
        }));
        if (Number(sales.creditCollections || 0) > 0) {
          paymentChannels.push({
            'Payment Method': 'Credit / Uncollected',
            'Collected Amount (INR)': this.roundExport(sales.creditCollections),
            'Share (%)': 0
          });
        }
        const purchaseSplit = [
          { Channel: 'Cash Purchases', 'Amount (INR)': this.roundExport(purchases.cashPayments) },
          { Channel: 'UPI Purchases', 'Amount (INR)': this.roundExport(purchases.upiPayments) },
          { Channel: 'Card Purchases', 'Amount (INR)': this.roundExport(purchases.cardPayments) },
          { Channel: 'Bank Purchases', 'Amount (INR)': this.roundExport(purchases.bankPayments) },
          { Channel: 'Total Expenses', 'Amount (INR)': this.roundExport(expenses.expenseTotal) }
        ];
        const trendRows = (this.trends()?.points ?? []).map((p: any) => ({
          'Period Start': p.periodStart,
          'Sales Value (INR)': this.roundExport(p.salesRevenue),
          'Invoice Count': Number(p.invoiceCount ?? 0),
          'Avg Invoice Value (INR)': this.roundExport(p.averageInvoiceValue),
          'Collections (INR)': this.roundExport(p.collections),
          'Refunds (INR)': this.roundExport(p.refunds),
          'Purchase Value (INR)': this.roundExport(p.purchaseValue),
          'Purchase Count': Number(p.purchaseCount ?? 0),
          'Supplier Payments (INR)': this.roundExport(p.supplierPayments),
          'Expenses (INR)': this.roundExport(p.expenses),
          'Net Payment Movement (INR)': this.roundExport(p.netCashflow)
        }));
        return [
          { name: 'Executive Summary', rows: summaryRows },
          { name: 'Trend Series', rows: trendRows },
          { name: 'Collections By Method', rows: paymentChannels },
          { name: 'Purchases & Expenses', rows: purchaseSplit }
        ];
      }
      case 'inventory': {
        const products = data.products ?? [];
        const totalRevenue = products.reduce((sum: number, p: any) => sum + Number(p?.salesRevenue || 0), 0);
        const totalUnitsSold = products.reduce((sum: number, p: any) => sum + Number(p?.unitsSold || 0), 0);
        const totalOnHand = products.reduce((sum: number, p: any) => sum + Number(p?.onHandQuantity || 0), 0);
        return [
          {
            name: 'Summary',
            rows: metaRows([
              { Section: 'Inventory', Metric: 'Products Analyzed', Value: products.length },
              { Section: 'Inventory', Metric: 'Total On-Hand Qty', Value: this.roundExport(totalOnHand) },
              { Section: 'Inventory', Metric: 'Total Units Sold', Value: this.roundExport(totalUnitsSold) },
              { Section: 'Inventory', Metric: 'Total Sales Revenue (INR)', Value: this.roundExport(totalRevenue) },
              { Section: 'Notice', Metric: 'Valuation Method', Value: data.valuationNotice || 'Based on recorded movement and sales' }
            ])
          },
          {
            name: 'Inventory Analytics',
            rows: products.map((p: any) => ({
              'Product Code': p.productCode ?? '',
              'Product Name': p.productName ?? '',
              'Category': p.category || 'Uncategorized',
              'Unit': p.unit || 'units',
              'On-Hand Qty': this.roundExport(p.onHandQuantity),
              'Units Sold': this.roundExport(p.unitsSold),
              'Sales Revenue (INR)': this.roundExport(p.salesRevenue),
              'ABC Class': p.abcClass ?? 'UNCLASSIFIED',
              'XYZ Class': p.xyzClass ?? 'UNCLASSIFIED',
              'Movement Class': p.movementClass ?? '',
              'Last Sale Date': p.lastSaleDate ?? ''
            }))
          },
          {
            name: 'ABC Distribution',
            rows: this.classCounts(products, 'abcClass').map(x => ({ 'ABC Class': x.label, 'Product Count': x.count }))
          },
          {
            name: 'XYZ Distribution',
            rows: this.classCounts(products, 'xyzClass').map(x => ({ 'XYZ Class': x.label, 'Product Count': x.count }))
          }
        ];
      }
      case 'customers': {
        const customers = data.customers ?? [];
        const totalMonetary = customers.reduce((sum: number, c: any) => sum + Number(c?.monetaryValue || 0), 0);
        const totalInvoices = customers.reduce((sum: number, c: any) => sum + Number(c?.purchaseFrequency || 0), 0);
        return [
          {
            name: 'Summary',
            rows: metaRows([
              { Section: 'Customers', Metric: 'Customers Analyzed', Value: customers.length },
              { Section: 'Customers', Metric: 'Total Completed Invoices', Value: totalInvoices },
              { Section: 'Customers', Metric: 'Total Net Sales (INR)', Value: this.roundExport(totalMonetary) }
            ])
          },
          {
            name: 'Customer RFM',
            rows: customers.map((c: any) => ({
              'Customer Code': c.customerCode ?? '',
              'Customer Name': c.customerName ?? '',
              'Recency (Days)': c.recencyDays ?? '',
              'Invoices': Number(c.purchaseFrequency ?? 0),
              'Net Sales (INR)': this.roundExport(c.monetaryValue),
              'Average Order (INR)': this.roundExport(c.averageOrderValue),
              'R Score': c.recencyScore ?? '',
              'F Score': c.frequencyScore ?? '',
              'M Score': c.monetaryScore ?? '',
              'Segment': c.segment || 'Unclassified',
              'Cohort Month': c.cohortMonth ? String(c.cohortMonth).slice(0, 7) : ''
            }))
          },
          {
            name: 'Segment Breakdown',
            rows: this.segmentCounts(customers).map(x => ({ 'RFM Segment': x.label, 'Customer Count': x.count }))
          },
          {
            name: 'Recency Buckets',
            rows: this.customerRecencyCounts(customers).map(x => ({ 'Recency Bucket': x.label, 'Customer Count': x.count }))
          }
        ];
      }
      case 'suppliers': {
        const suppliers = data.suppliers ?? [];
        const totalPurchase = suppliers.reduce((sum: number, s: any) => sum + Number(s?.purchaseTotal || 0), 0);
        const totalReturned = suppliers.reduce((sum: number, s: any) => sum + Number(s?.returnedAmount || 0), 0);
        return [
          {
            name: 'Summary',
            rows: metaRows([
              { Section: 'Suppliers', Metric: 'Suppliers Analyzed', Value: suppliers.length },
              { Section: 'Suppliers', Metric: 'Total Purchase Value (INR)', Value: this.roundExport(totalPurchase) },
              { Section: 'Suppliers', Metric: 'Total Returned Amount (INR)', Value: this.roundExport(totalReturned) }
            ])
          },
          {
            name: 'Supplier Performance',
            rows: suppliers.map((s: any) => ({
              'Supplier Name': s.supplierName ?? '',
              'Received Orders': Number(s.receivedPurchaseCount ?? 0),
              'Purchase Total (INR)': this.roundExport(s.purchaseTotal),
              'Payment Coverage (%)': this.roundExport(s.paymentCoveragePercentage, 1),
              'Avg Lead Time (Days)': this.roundExport(s.averageLeadTimeDays, 1),
              'Returned Amount (INR)': this.roundExport(s.returnedAmount),
              'Return Rate (%)': this.roundExport(s.returnRatePercentage, 1),
              'Purchase Concentration (%)': this.roundExport(s.purchaseConcentrationPercentage, 1)
            }))
          }
        ];
      }
      case 'targets': {
        const targets = data.targets ?? [];
        return [
          {
            name: 'Summary',
            rows: metaRows([
              { Section: 'Targets', Metric: 'Configured Targets', Value: targets.length },
              { Section: 'Targets', Metric: 'Forecast Definition', Value: data.forecastDefinition ?? '' }
            ])
          },
          {
            name: 'Targets vs Actual',
            rows: targets.map((t: any) => ({
              'Metric Key': t.metricKey ?? '',
              'Dimension': t.dimensionName || 'All',
              'Period Start': t.periodStart ?? '',
              'Period End': t.periodEnd ?? '',
              'Target (INR)': this.roundExport(t.target),
              'Actual (INR)': this.roundExport(t.actual),
              'Variance (INR)': this.roundExport(t.variance),
              'Achievement (%)': t.achievementPercentage == null ? '' : this.roundExport(t.achievementPercentage, 1),
              'Forecasted Achievement (INR)': this.roundExport(t.forecastedAchievement)
            }))
          }
        ];
      }
      case 'quality': {
        const issues = data.issues ?? [];
        return [
          {
            name: 'Summary',
            rows: metaRows([
              { Section: 'Data Quality', Metric: 'Data Quality Score (%)', Value: this.roundExport(data.score) },
              { Section: 'Data Quality', Metric: 'Records Checked', Value: Number(data.recordsChecked ?? 0) },
              { Section: 'Data Quality', Metric: 'Affected Records', Value: Number(data.affectedRecordCount ?? 0) },
              { Section: 'Data Quality', Metric: 'Issues Detected', Value: issues.length },
              { Section: 'Data Quality', Metric: 'Definition', Value: data.metricDefinition ?? '' }
            ])
          },
          {
            name: 'Severity Breakdown',
            rows: this.severityCounts(issues).map(x => ({ Severity: x.label, 'Issue Count': x.count }))
          },
          {
            name: 'Data Quality Issues',
            rows: issues.map((i: any) => ({
              'Issue Key': i.issueKey ?? '',
              'Category': i.category ?? '',
              'Severity': i.severity ?? '',
              'Entity Type': i.entityType ?? '',
              'Reference': i.reference || i.recordId || '',
              'Description': i.description ?? '',
              'Resolution Status': i.resolutionStatus ?? 'OPEN',
              'Resolution Notes': i.resolutionNotes ?? ''
            }))
          }
        ];
      }
      case 'reconciliation': {
        const discrepancies = data.discrepancies ?? [];
        return [
          {
            name: 'Summary',
            rows: metaRows([
              { Section: 'Reconciliation', Metric: 'Discrepancies Identified', Value: discrepancies.length },
              { Section: 'Reconciliation', Metric: 'Definition', Value: data.metricDefinition ?? '' }
            ])
          },
          {
            name: 'Severity Breakdown',
            rows: this.severityCounts(discrepancies).map(x => ({ Severity: x.label, 'Discrepancy Count': x.count }))
          },
          {
            name: 'Reconciliation Items',
            rows: discrepancies.map((d: any) => ({
              'Category': d.category ?? '',
              'Severity': d.severity ?? '',
              'Reference': d.reference || d.recordId || '',
              'Source Amount (INR)': this.roundExport(d.sourceAmount),
              'Compared Amount (INR)': this.roundExport(d.comparisonAmount),
              'Difference (INR)': this.roundExport(d.difference),
              'Details': d.description ?? ''
            }))
          }
        ];
      }
      case 'scenario': {
        const form = this.scenarioForm();
        return [
          {
            name: 'Scenario Analysis',
            rows: metaRows([
              { Section: 'Assumptions', Metric: 'Selling Price Change (%)', Value: Number(form.sellingPriceChangePercent ?? 0) },
              { Section: 'Assumptions', Metric: 'Sales Volume Change (%)', Value: Number(form.salesVolumeChangePercent ?? 0) },
              { Section: 'Assumptions', Metric: 'Expense Change (%)', Value: Number(form.expenseChangePercent ?? 0) },
              { Section: 'Results', Metric: 'Baseline Revenue (INR)', Value: this.roundExport(data.revenueBaseline) },
              { Section: 'Results', Metric: 'Scenario Revenue (INR)', Value: this.roundExport(data.revenueScenario) },
              { Section: 'Results', Metric: 'Revenue Difference (INR)', Value: this.roundExport(data.revenueDifference) },
              { Section: 'Results', Metric: 'Revenue Change (%)', Value: this.roundExport(data.revenuePercentageChange, 1) },
              { Section: 'Results', Metric: 'Baseline Expenses (INR)', Value: this.roundExport(data.expenseBaseline) },
              { Section: 'Results', Metric: 'Scenario Expenses (INR)', Value: this.roundExport(data.expenseScenario) },
              { Section: 'Notes', Metric: 'Definition', Value: `${data.metricDefinition ?? ''} ${data.grossProfitUnavailableReason ?? ''}`.trim() }
            ])
          }
        ];
      }
    }
  }

  setIssueStatus(key:string,value:string):void { this.issueStatus.update(x=>({...x,[key]:value})); }
  setIssueNotes(key:string,value:string):void { this.issueNotes.update(x=>({...x,[key]:value})); }
  updateTarget(key:string,value:any):void { this.targetForm.update(f=>({...f,[key]:value})); }
  updateScenario(key:string,value:any):void { this.scenarioForm.update(f=>({...f,[key]:value})); }
  money(v:any):number { return Number(v??0); }
  barWidth(v:any,max:any):number { const n=Number(v??0),m=Number(max??0); return m>0?Math.max(0,Math.min(100,n/m*100)):0; }
  maxMetric(rows:any[], key:string):number { return Math.max(0,...(rows||[]).map(x=>Number(x?.[key]||0))); }
  segmentCounts(rows:any[]):{label:string;count:number}[] {
    const counts=new Map<string,number>();
    (rows||[]).forEach(x=>counts.set(x.segment||'Unclassified',(counts.get(x.segment||'Unclassified')||0)+1));
    return Array.from(counts.entries()).map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count);
  }
  classCounts(rows:any[], key:'abcClass'|'xyzClass'):{label:string;count:number}[] {
    const counts=new Map<string,number>();
    (rows||[]).forEach(x=>{
      const label=String(x?.[key]||'UNCLASSIFIED');
      counts.set(label,(counts.get(label)||0)+1);
    });
    return Array.from(counts.entries()).map(([label,count])=>({label,count})).sort((a,b)=>a.label.localeCompare(b.label));
  }
  customerRecencyCounts(rows:any[]):{label:string;count:number}[] {
    const buckets=[
      {label:'0–30 days',min:0,max:30},
      {label:'31–60 days',min:31,max:60},
      {label:'61–90 days',min:61,max:90},
      {label:'Over 90 days',min:91,max:Number.POSITIVE_INFINITY},
      {label:'Unknown',min:-1,max:-1}
    ];
    return buckets.map(bucket=>({
      label:bucket.label,
      count:(rows||[]).filter(row=>{
        const value=row.recencyDays==null?-1:Number(row.recencyDays);
        return value>=bucket.min && value<=bucket.max;
      }).length
    })).filter(x=>x.count>0);
  }
  cohortCounts(rows:any[]):{label:string;count:number}[] {
    const counts=new Map<string,number>();
    (rows||[]).forEach(row=>{
      const key=row.cohortMonth ? String(row.cohortMonth).slice(0,7) : 'Unknown';
      counts.set(key,(counts.get(key)||0)+1);
    });
    return Array.from(counts.entries()).map(([label,count])=>({label,count}))
      .sort((a,b)=>a.label.localeCompare(b.label));
  }
  severityCounts(rows:any[]):{label:string;count:number}[] {
    const counts=new Map<string,number>();
    (rows||[]).forEach(x=>counts.set(x.severity||'UNKNOWN',(counts.get(x.severity||'UNKNOWN')||0)+1));
    return Array.from(counts.entries()).map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count);
  }
  topBy(rows:any[], key:string, limit=10):any[] {
    return [...(rows||[])].sort((a,b)=>Number(b?.[key]||0)-Number(a?.[key]||0)).slice(0,limit);
  }
  chartWidth(value:any,max:any):number { const v=Number(value||0),m=Number(max||0); return m>0?Math.max(0,Math.min(100,v/m*100)):0; }
  maxSalesPurchaseTrend(): number {
    const points = this.trends()?.points || [];
    return Math.max(0, ...points.flatMap((p: any) => [Number(p?.salesRevenue || 0), Number(p?.purchaseValue || 0)]));
  }
  salesBarHeight(point: any): number {
    const max = this.maxSalesPurchaseTrend();
    return max > 0 ? (Number(point?.salesRevenue || 0) / max) * 100 : 0;
  }
  purchaseBarHeight(point: any): number {
    const max = this.maxSalesPurchaseTrend();
    return max > 0 ? (Number(point?.purchaseValue || 0) / max) * 100 : 0;
  }
  donutSegments(): { label: string; value: number; percent: number; color: string; dashArray: string; dashOffset: number }[] {
    const sales = this.overview()?.sales;
    const raw = [
      { label: 'Cash', value: Number(sales?.cashCollections || 0), color: '#1677c8' },
      { label: 'UPI', value: Number(sales?.upiCollections || 0), color: '#10b981' },
      { label: 'Card', value: Number(sales?.cardCollections || 0), color: '#f59e0b' },
      { label: 'Bank', value: Number(sales?.bankCollections || 0), color: '#6366f1' }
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
  }
  donutTotal(): number {
    const sales = this.overview()?.sales;
    return Number(sales?.cashCollections || 0) + Number(sales?.upiCollections || 0) + Number(sales?.cardCollections || 0) + Number(sales?.bankCollections || 0);
  }
  trackByKey(_:number,item:any):any { return item.issueKey??item.productId??item.customerId??item.supplierId??item.reference??_; }
}
