import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';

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
type TrendComparison = 'SALES_COLLECTIONS' | 'PURCHASES_SUPPLIER_PAYMENTS' | 'REFUNDS_EXPENSES';
type ReportTab = 'overview' | 'inventory' | 'customers' | 'suppliers' | 'targets' | 'quality' | 'reconciliation' | 'scenario';
@Component({ selector: 'app-reports-page', standalone: true, imports: [CommonModule, FormsModule, CurrencyPipe, DatePipe, DecimalPipe], templateUrl: './reports-page.component.html', styleUrl: './reports-page.component.scss', changeDetection: ChangeDetectionStrategy.OnPush })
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
  private reportRequestSequence = 0;
  readonly trendGroupBy = signal<'DAY'|'WEEK'|'MONTH'|'YEAR'>('DAY');
  readonly trendMetric = signal<TrendMetric>('salesRevenue');
  readonly trendComparison = signal<TrendComparison>('SALES_COLLECTIONS');
  readonly trendComparisons: {key:TrendComparison;label:string;left:string;right:string}[] = [
    {key:'SALES_COLLECTIONS',label:'Sales vs collections',left:'salesRevenue',right:'collections'},
    {key:'PURCHASES_SUPPLIER_PAYMENTS',label:'Purchases vs supplier payments',left:'purchaseValue',right:'supplierPayments'},
    {key:'REFUNDS_EXPENSES',label:'Refunds vs expenses',left:'refunds',right:'expenses'}
  ];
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
  setFrom(v:string):void { this.fromDate.set(v); }
  setTo(v:string):void { this.toDate.set(v); }
  setDatePreset(preset:'TODAY'|'7D'|'30D'|'MONTH'|'YEAR'):void {
    const end=new Date(`${this.today()}T00:00:00`);
    const start=new Date(end);
    if(preset==='7D') start.setDate(start.getDate()-6);
    if(preset==='30D') start.setDate(start.getDate()-29);
    if(preset==='MONTH') start.setDate(1);
    if(preset==='YEAR') { start.setMonth(0,1); }
    this.fromDate.set(this.localDate(start));
    this.toDate.set(this.localDate(end));
    this.applyDates();
  }
  applyDates():void { if(this.fromDate()>this.toDate()){this.toast.warning('From date must be before or equal to To date.');return;} this.load(); }
  private params():HttpParams { return new HttpParams().set('fromDate',this.fromDate()).set('toDate',this.toDate()); }
  load():void {
    const requestSequence=++this.reportRequestSequence;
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
    request.pipe(finalize(()=>{if(requestSequence===this.reportRequestSequence)this.loading.set(false);})).subscribe({next:data=>{if(requestSequence!==this.reportRequestSequence)return;switch(tab){case'overview':this.overview.set(data);break;case'inventory':this.inventory.set(data);break;case'customers':this.customers.set(data);break;case'suppliers':this.suppliers.set(data);break;case'targets':this.targets.set(data);break;case'quality':this.quality.set(data);break;case'reconciliation':this.reconciliation.set(data);break;case'scenario':this.scenario.set(data);break;}},error:e=>{if(requestSequence!==this.reportRequestSequence)return;this.toast.error(e?.error?.message||`Unable to load ${tab} report. Check your report permissions and API response.`);}});
  }
  setTrendGroupBy(value:'DAY'|'WEEK'|'MONTH'|'YEAR'):void { this.trendGroupBy.set(value); this.loadTrends(); }
  setTrendMetric(value:TrendMetric):void { this.trendMetric.set(value); }
  setTrendComparison(value:TrendComparison):void { this.trendComparison.set(value); }
  comparisonSeries():{left:string;right:string;leftLabel:string;rightLabel:string} {
    const selected=this.trendComparisons.find(x=>x.key===this.trendComparison())||this.trendComparisons[0];
    return {left:selected.left,right:selected.right,leftLabel:selected.label.split(' vs ')[0],rightLabel:selected.label.split(' vs ')[1]};
  }
  comparisonValue(point:any,key:string):number { return Number(point?.[key]??0); }
  comparisonMax():number {
    const series=this.comparisonSeries();
    return Math.max(0,...(this.trends()?.points||[]).flatMap((p:any)=>[this.comparisonValue(p,series.left),this.comparisonValue(p,series.right)]));
  }
  comparisonHeight(point:any,key:string):number { const max=this.comparisonMax(); return max>0?Math.max(0,this.comparisonValue(point,key))/max*100:0; }
  comparisonFormat(value:number):string { return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(value); }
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
    const book = XLSX.utils.book_new();
    const add = (name: string, rows: any[]) => {
      if (rows?.length) XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), name.slice(0, 31));
    };
    const flatten = (value: any): any[] => Array.isArray(value) ? value : [];
    const data: any = ({ overview:this.overview(), inventory:this.inventory(), customers:this.customers(), suppliers:this.suppliers(), targets:this.targets(), quality:this.quality(), reconciliation:this.reconciliation(), scenario:this.scenario() } as any)[tab];
    if (!data) { this.toast.warning('Load a report before exporting.'); return; }
    if (tab === 'overview') {
      const r=data;
      add('Sales', [r.sales ?? {}]); add('Purchases', [r.purchases ?? {}]); add('Expenses', [r.expenses ?? {}]);
      if (this.trends()?.points?.length) add('Business trends', this.trends().points);
    } else {
      const rows = data.products ?? data.customers ?? data.suppliers ?? data.targets ?? data.issues ?? data.discrepancies;
      if (Array.isArray(rows)) add(tab, rows);
      else add(tab, [data]);
    }
    if (!book.SheetNames.length) add('Report', [data]);
    XLSX.writeFile(book, `autoparts-${tab}-${this.fromDate()}-to-${this.toDate()}.xlsx`, { compression: true });
  }

  exportCsv(): void {
    const tab=this.activeTab();
    const data:any=({overview:this.overview(),inventory:this.inventory(),customers:this.customers(),suppliers:this.suppliers(),targets:this.targets(),quality:this.quality(),reconciliation:this.reconciliation(),scenario:this.scenario()} as any)[tab];
    if(!data){this.toast.warning('Load a report before exporting.');return;}
    let rows:any[]=[];
    if(tab==='overview') { rows=[{section:'Sales',...(data.sales??{})},{section:'Purchases',...(data.purchases??{})},{section:'Expenses',...(data.expenses??{})}]; if(this.trends()?.points?.length) { const trendCsv=XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(this.trends().points)); const trendBlob=new Blob(['\ufeff',trendCsv],{type:'text/csv;charset=utf-8;'}); const trendUrl=URL.createObjectURL(trendBlob); const trendLink=document.createElement('a'); trendLink.href=trendUrl; trendLink.download=`autoparts-business-trends-${this.fromDate()}-to-${this.toDate()}.csv`; trendLink.click(); URL.revokeObjectURL(trendUrl); } }
    else rows=data.products??data.customers??data.suppliers??data.targets??data.issues??data.discrepancies??[data];
    const csv=XLSX.utils.sheet_to_csv(XLSX.utils.json_to_sheet(rows));
    const blob=new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8;'});
    const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`autoparts-${tab}-${this.fromDate()}-to-${this.toDate()}.csv`; a.click(); URL.revokeObjectURL(url);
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
  trackByKey(_:number,item:any):any { return item.issueKey??item.productId??item.customerId??item.supplierId??item.reference??_; }
}
