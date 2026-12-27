import { CommonModule } from '@angular/common';
import { SalesReturnDetailDialogComponent } from '../../components/sales-return-detail-dialog/sales-return-detail-dialog.component';
import { SalesReturnDialogComponent } from '../../components/sales-return-dialog/sales-return-dialog.component';
import { PurchaseReturnDetailDialogComponent } from '../../components/purchase-return-detail-dialog/purchase-return-detail-dialog.component';
import { SupplierCreditDialogComponent } from '../../components/supplier-credit-dialog/supplier-credit-dialog.component';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { catchError, finalize, map, Observable, of } from 'rxjs';
import * as XLSX from 'xlsx';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import { AuthStateService } from '../../../../core/auth/services/auth-state.service';
import { ToastService } from '../../../../core/notifications/toast.service';
import { RemoteSearchService } from '../../../../core/services/remote-search.service';
import { SkeletonComponent } from '../../../../shared/components/skeleton/skeleton.component';
import { AppIconComponent } from '../../../../shared/components/app-icon/app-icon.component';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { PeopleDebtTabComponent } from '../../components/people-debt-tab/people-debt-tab.component';

type Section = 'sales-returns' | 'purchase-returns' | 'expenses' | 'ledgers' | 'people-debt';
@Component({
  selector: 'app-finance-operations',
  standalone: true,
  imports: [CommonModule, FormsModule, SalesReturnDetailDialogComponent, SalesReturnDialogComponent, PurchaseReturnDetailDialogComponent, SupplierCreditDialogComponent, AppSearchableSelectComponent, SkeletonComponent, AppIconComponent, AppTooltipDirective, PeopleDebtTabComponent],
  templateUrl: './finance-operations.component.html',
  styleUrl: './finance-operations.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FinanceOperationsComponent {
  private readonly route=inject(ActivatedRoute); private readonly http=inject(HttpClient); private readonly auth=inject(AuthStateService); private readonly toast=inject(ToastService); private readonly remoteSearch=inject(RemoteSearchService);
  readonly section=signal<Section>('sales-returns'); readonly showSalesReturnModal=signal(false); readonly loading=signal(false); readonly saving=signal(false);
  readonly sales=signal<any[]>([]); readonly purchases=signal<any[]>([]); readonly selectedSale=signal<any>(null); readonly selectedPurchase=signal<any>(null);
  readonly salesReturns=signal<any[]>([]); readonly salesReturnDetail=signal<any>(null); readonly purchaseReturnDetail=signal<any>(null);
  readonly purchaseReturns=signal<any[]>([]); readonly salesReturnHistoryLoading=signal(false); readonly purchaseReturnHistoryLoading=signal(false); readonly previousSalesQty=signal<Record<string,number>>({}); readonly previousPurchaseQty=signal<Record<string,number>>({}); readonly previousPurchaseAmount=signal<Record<string,number>>({});
  readonly expenses=signal<any[]>([]); readonly categories=signal<any[]>([]); readonly expenseLedger=signal<any>(null); readonly ledgerData=signal<any>(null);
  readonly showCategoryDialog=signal(false); readonly editingCategoryUuid=signal<string|null>(null);
  readonly categorySaving=signal(false); readonly categoryForm=signal({name:'',description:''});
  readonly page=signal(0); readonly totalPages=signal(0); readonly search=signal(''); readonly fromDate=signal(this.monthStart()); readonly toDate=signal(this.today());
  readonly returnReason=signal(''); readonly returnNotes=signal(''); readonly returnLines=signal<Record<string,number>>({});
  readonly purchaseReturnAmount=signal<number>(0); readonly immediateRefundAmount=signal<number>(0); readonly refundPaymentMethod=signal('CASH'); readonly refundFundType=signal('PETTY_CASH'); readonly refundReferenceNumber=signal(''); readonly refundNotes=signal('');
  readonly salesReturnAgreedAmount=signal<number>(0); readonly salesReturnAdjustmentReason=signal(''); readonly salesReturnAmountEdited=signal<boolean>(false);
  readonly returnDispositions=signal<Record<string,'RESTOCK'|'QUARANTINE'|'SCRAP'>>({});
  readonly returnConditions=signal<Record<string,string>>({});
  readonly myActiveCashSession=signal<any>(null);
  readonly activeFundSessions=signal<{PETTY_CASH:any;ACCOUNT:any}>({PETTY_CASH:null,ACCOUNT:null});
  readonly salesReturnsRegister=signal<any[]>([]); readonly salesReturnRegSearch=signal(''); readonly salesReturnRegStatus=signal(''); readonly salesReturnRegPage=signal(0); readonly salesReturnRegTotalPages=signal(0);
  readonly purchaseReturnsRegister=signal<any[]>([]); readonly purchaseReturnRegSearch=signal(''); readonly purchaseReturnRegCreditStatus=signal(''); readonly purchaseReturnRegPage=signal(0); readonly purchaseReturnRegTotalPages=signal(0);
  readonly activeCreditForApplication=signal<any>(null); readonly eligibleCreditPurchases=signal<any[]>([]); readonly creditPurchaseSearch=signal(''); readonly creditTargetPurchaseUuid=signal(''); readonly creditApplyAmount=signal(0);
  readonly refundForm=signal({paymentMethod:'CASH',fundType:'PETTY_CASH',amount:0,referenceNumber:'',notes:''});
  readonly expenseForm=signal({categoryUuid:'',expenseDate:this.today(),title:'',description:'',amount:0,paymentMethod:'CASH',fundType:'PETTY_CASH',referenceNumber:'',notes:''});
  readonly ledgerType=signal<'expense'|'purchase'|'customer'|'supplier'|'sales'>('expense');
  readonly ledgerPartyUuid=signal('');
  readonly ledgerFundFilter=signal<''|'PETTY_CASH'|'ACCOUNT'>('');
  readonly ledgerPage=signal(0);
  readonly customers=signal<any[]>([]); readonly suppliers=signal<any[]>([]);
  readonly paymentMethods=['CASH','UPI','CARD','BANK'];
  readonly saleValue = (sale: any) => sale?.uuid ?? '';
  readonly saleDisplay = (sale: any) => sale?.invoiceNumber || 'Unknown invoice';
  readonly saleDetail = (sale: any) => sale?.customerName || 'Walk-in customer';
  readonly saleMeta = (sale: any) => `₹${Number(sale?.grandTotal ?? 0).toLocaleString('en-IN')}`;
  readonly purchaseValue = (purchase: any) => purchase?.uuid ?? '';
  readonly purchaseDisplay = (purchase: any) => purchase?.purchaseNumber || purchase?.supplierInvoiceNo || 'Unknown purchase';
  readonly purchaseDetail = (purchase: any) => purchase?.supplierName || '';
  readonly purchaseMeta = (purchase: any) => `₹${Number(purchase?.grandTotal ?? 0).toLocaleString('en-IN')}`;
  readonly searchReturnSales = (query: string): Observable<any[]> =>
    this.remoteSearch.searchSales<any>(query).pipe(
      map(matches => {
        const byUuid = new Map(this.sales().map(sale => [sale.uuid, sale]));
        matches.forEach(sale => byUuid.set(sale.uuid, sale));
        this.sales.set([...byUuid.values()]);
        return matches;
      })
    );
  readonly searchReturnPurchases = (query: string): Observable<any[]> =>
    this.remoteSearch.searchPurchases<any>(query).pipe(
      map(matches => {
        const byUuid = new Map(this.purchases().map(purchase => [purchase.uuid, purchase]));
        matches.forEach(purchase => byUuid.set(purchase.uuid, purchase));
        this.purchases.set([...byUuid.values()]);
        return matches;
      })
    );
  readonly eligiblePurchaseValue = (purchase: any) => purchase?.uuid ?? '';
  readonly eligiblePurchaseDisplay = (purchase: any) => purchase?.purchaseNumber || 'Unknown purchase';
  readonly eligiblePurchaseDetail = (purchase: any) => purchase?.supplierInvoiceNo ? `Invoice ${purchase.supplierInvoiceNo}` : '';
  readonly eligiblePurchaseMeta = (purchase: any) => `₹${Number(purchase?.grandTotal ?? 0).toLocaleString('en-IN')}`;
  readonly canRefundSales=()=>this.auth.hasPermission('SALES_RETURNS.REFUND');
  readonly canCancelExpense=()=>this.auth.hasPermission('EXPENSES.CANCEL');
  readonly canCreateExpense=()=>this.auth.hasPermission('EXPENSES.CREATE');
  readonly canCreateExpenseCategory=()=>this.auth.hasPermission('EXPENSE_CATEGORIES.CREATE');
  readonly canUpdateExpenseCategory=()=>this.auth.hasPermission('EXPENSE_CATEGORIES.UPDATE');
  readonly canDeactivateExpenseCategory=()=>this.auth.hasPermission('EXPENSE_CATEGORIES.DEACTIVATE');
  readonly canCreateSalesReturn=()=>this.auth.hasPermission('SALES_RETURNS.CREATE');
  readonly canCreatePurchaseReturn=()=>this.auth.hasPermission('PURCHASE_RETURNS.CREATE');
  readonly canViewExpenseLedger=()=>this.auth.hasPermission('EXPENSES.LEDGER_VIEW');
  readonly canViewPurchaseLedger=()=>this.auth.hasPermission('PURCHASES.LEDGER_VIEW');
  readonly canViewCustomerLedger=()=>this.auth.hasPermission('CUSTOMERS.LEDGER_VIEW');
  readonly canViewSupplierLedger=()=>this.auth.hasPermission('SUPPLIERS.LEDGER_VIEW');
  readonly canViewSalesLedger=()=>this.auth.hasPermission('SALES.LEDGER_VIEW');

  returnStatusClass(status?: string | null): string {
    const value = String(status ?? '').toUpperCase();
    if (['COMPLETED', 'ACCEPTED', 'FULLY_REFUNDED', 'CLOSED'].includes(value)) return 'status-success';
    if (['PENDING', 'CREATED', 'PARTIALLY_REFUNDED', 'PROCESSING'].includes(value)) return 'status-warning';
    if (['REJECTED', 'CANCELLED', 'FAILED'].includes(value)) return 'status-danger';
    return 'status-neutral';
  }

  formatReturnStatusLabel(status?: string | null): string {
    const value = String(status ?? 'UNKNOWN').trim().replace(/[_-]+/g, ' ').toLowerCase();
    return value.replace(/\b\w/g, (letter) => letter.toUpperCase());
  }


  constructor(){const initial=this.route.snapshot.data['financeSection'] as Section|undefined;if(initial)this.section.set(initial);this.loadMyActiveCashSession();this.loadSales();this.loadPurchases();this.loadSalesReturnsRegister();this.loadPurchaseReturnsRegister();this.loadExpenses();this.loadCategories();this.loadLedgerParties();}
  loadMyActiveCashSession():void{this.http.get<any[]>(`${API_BASE_URL}/api/v1/cash-registers/sessions/active`).pipe(catchError(()=>of([] as any[]))).subscribe(list=>{const petty=(list??[]).find(s=>(s.fundType??'PETTY_CASH')==='PETTY_CASH')??null;const account=(list??[]).find(s=>s.fundType==='ACCOUNT')??null;this.activeFundSessions.set({PETTY_CASH:petty,ACCOUNT:account});this.myActiveCashSession.set(petty??account);});}
  loadSalesReturnsRegister():void{
    let params=new HttpParams().set('page',String(this.salesReturnRegPage())).set('size','20');
    if(this.salesReturnRegSearch().trim()) params=params.set('search',this.salesReturnRegSearch().trim());
    if(this.salesReturnRegStatus()) params=params.set('status',this.salesReturnRegStatus());
    this.http.get<any>(`${API_BASE_URL}/api/v1/sales/returns/paged`,{params}).pipe(catchError(()=>of({content:[],totalPages:0}))).subscribe(r=>{this.salesReturnsRegister.set(r.content??[]);this.salesReturnRegTotalPages.set(r.totalPages??0);});
  }
  loadPurchaseReturnsRegister():void{
    let params=new HttpParams().set('page',String(this.purchaseReturnRegPage())).set('size','20');
    if(this.purchaseReturnRegSearch().trim()) params=params.set('search',this.purchaseReturnRegSearch().trim());
    if(this.purchaseReturnRegCreditStatus()) params=params.set('creditStatus',this.purchaseReturnRegCreditStatus());
    this.http.get<any>(`${API_BASE_URL}/api/v1/purchase-returns/paged`,{params}).pipe(catchError(()=>of({content:[],totalPages:0}))).subscribe(r=>{this.purchaseReturnsRegister.set(r.content??[]);this.purchaseReturnRegTotalPages.set(r.totalPages??0);});
  }
  private today():string {const d=new Date();return this.date(d);}
  private monthStart():string {const d=new Date();return this.date(new Date(d.getFullYear(),d.getMonth(),1));}
  private date(d:Date):string{return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
  setSection(s:Section):void{this.section.set(s); if(s==='ledgers'){this.ensurePermittedLedgerType();this.loadLedger();} if(s==='expenses'){this.loadExpenses();this.loadCategories();}}
  loadSales():void{this.http.get<any>(`${API_BASE_URL}/api/v1/sales/paged`,{params:{page:0,size:100,sortBy:'id',sortDir:'desc'}}).subscribe({next:r=>this.sales.set(r.content??[]),error:()=>this.toast.error('Unable to load sales for returns.')});}
  loadPurchases():void{this.http.get<any>(`${API_BASE_URL}/api/v1/purchases/paged`,{params:{page:0,size:100,sortBy:'id',sortDir:'desc'}}).subscribe({next:r=>this.purchases.set(r.content??[]),error:()=>this.toast.error('Unable to load purchases for returns.')});}
  selectSale(uuid:string, openModal=true):void{if(!uuid){this.selectedSale.set(null);return;}this.loading.set(true);this.http.get<any>(`${API_BASE_URL}/api/v1/sales/${uuid}`).pipe(finalize(()=>this.loading.set(false))).subscribe({next:s=>{this.selectedSale.set(s);this.showSalesReturnModal.set(openModal);this.returnLines.set({});this.returnReason.set('');this.returnNotes.set('');this.loadSalesReturns(uuid);},error:e=>this.toast.error(e?.error?.message||'Unable to load sale details.')});}
  loadSalesReturns(uuid:string):void{
    this.salesReturnHistoryLoading.set(true);
    this.http.get<any[]>(`${API_BASE_URL}/api/v1/sales/${uuid}/returns`).subscribe({
      next: returns => {
        const values = returns ?? [];
        this.salesReturns.set(values);
        const totals: Record<string,number> = {};
        for (const detail of values) for (const line of detail.products ?? []) {
          const key = line.salesProductUuid;
          if (key) totals[key] = (totals[key] ?? 0) + Number(line.quantity ?? 0);
        }
        this.previousSalesQty.set(totals);
        this.salesReturnHistoryLoading.set(false);
      },
      error: () => { this.salesReturns.set([]); this.previousSalesQty.set({}); this.salesReturnHistoryLoading.set(false); }
    });
  }
  remainingSalesQty(line:any):number{return Math.max(0,Number(line.quantity??0)-Number(this.previousSalesQty()[line.uuid]??0));}
  remainingPurchaseQty(line:any):number{return Math.max(0,Number(line.quantity??0)-Number(this.previousPurchaseQty()[line.uuid]??0));}
  getSelectedReturnQuantity(purchase: any): number {
    return (purchase?.products ?? []).reduce(
      (sum: number, line: any) => sum + (this.returnLines()[line.uuid] ?? 0),
      0
    );
  }
  estimatedPurchaseReturnTotal():number {
    const purchase=this.selectedPurchase(); if(!purchase) return 0;
    let total=0;
    for(const line of purchase.products??[]) {
      const qty=Number(this.returnLines()[line.uuid]??0);
      const originalQty=Number(line.quantity??0);
      if(qty<=0 || originalQty<=0) continue;
      const previousQty=Number(this.previousPurchaseQty()[line.uuid]??0);
      const previousAmount=Number(this.previousPurchaseAmount()[line.uuid]??0);
      const remainingQty=Math.max(0,originalQty-previousQty);
      if(qty>remainingQty) continue;
      const originalLineTotal=Number(line.lineTotal??0);
      const isFinalReturn=Math.abs((previousQty+qty)-originalQty)<0.000001;
      const amount=isFinalReturn
        ? originalLineTotal-previousAmount
        : originalLineTotal*qty/originalQty;
      total+=Math.round((amount+Number.EPSILON)*100)/100;
    }
    return Math.round((total+Number.EPSILON)*100)/100;
  }
  hasInvalidPurchaseReturnQty():boolean {
    const purchase=this.selectedPurchase(); if(!purchase) return false;
    return (purchase.products??[]).some((line:any)=>{
      const qty=Number(this.returnLines()[line.uuid]??0);
      return qty<0 || qty>this.remainingPurchaseQty(line);
    });
  }
  loadPurchaseReturns(uuid:string):void{
    this.purchaseReturnHistoryLoading.set(true);
    this.http.get<any[]>(`${API_BASE_URL}/api/v1/purchases/${uuid}/returns`).subscribe({
      next: returns => {
        this.purchaseReturns.set(returns??[]);
        const totals:Record<string,number>={};
        const returnedAmounts:Record<string,number>={};
        for(const r of returns??[]) for(const line of r.products??[]) {
          const key=line.purchaseProductUuid;
          if(key) {
            totals[key]=(totals[key]??0)+Number(line.quantity??0);
            returnedAmounts[key]=(returnedAmounts[key]??0)+Number(line.lineTotal??0);
          }
        }
        this.previousPurchaseQty.set(totals);
        this.previousPurchaseAmount.set(returnedAmounts);
        this.purchaseReturnHistoryLoading.set(false);
      },
      error:()=>{this.purchaseReturns.set([]);this.previousPurchaseQty.set({});this.previousPurchaseAmount.set({});this.purchaseReturnHistoryLoading.set(false);}
    });
  }
  showPurchaseReturn(uuid:string):void{this.http.get<any>(`${API_BASE_URL}/api/v1/purchase-returns/${uuid}`).subscribe({next:r=>this.purchaseReturnDetail.set(r),error:e=>this.toast.error(e?.error?.message||'Unable to load purchase return.')});}
  setReturnQty(key:string,value:number):void{this.returnLines.update(x=>({...x,[key]:Math.max(0,Number(value)||0)}));}
  setReturnDisposition(key:string,value:'RESTOCK'|'QUARANTINE'|'SCRAP'):void{this.returnDispositions.update(x=>({...x,[key]:value}));}
  setReturnCondition(key:string,value:string):void{this.returnConditions.update(x=>({...x,[key]:value}));}
  estimatedSalesReturnTotal():number{
    const s=this.selectedSale(); if(!s) return 0;
    let total=0;
    for(const p of s.products??[]){
      const qty=Number(this.returnLines()[p.uuid]??0);
      if(qty>0 && Number(p.quantity)>0){
        total += (Number(p.lineTotal)/Number(p.quantity))*qty;
      }
    }
    return Math.round((total+Number.EPSILON)*100)/100;
  }
  hasInvalidSalesReturnQty():boolean{
    const s=this.selectedSale(); if(!s) return false;
    return (s.products??[]).some((p:any)=>Number(this.returnLines()[p.uuid]??0)>this.remainingSalesQty(p));
  }
  calculatedSalesReturnValue(sale:any):number{
    const total=(sale?.products??[]).reduce((sum:number,p:any)=>{
      const qty=Number(this.returnLines()[p.uuid]??0);
      if(qty<=0) return sum;
      const origQty=Number(p.quantity||0);
      const lineTotal=Number(p.lineTotal ?? (origQty*Number(p.unitPrice||0)));
      const unitNet=origQty>0?(lineTotal/origQty):Number(p.unitPrice||0);
      return sum + (unitNet * qty);
    },0);
    return Math.round(total * 100) / 100;
  }
  setSalesReturnAgreedAmount(val:any):void{
    this.salesReturnAmountEdited.set(true);
    this.salesReturnAgreedAmount.set(Math.max(0, Number(val)||0));
  }
  createSalesReturn():void{
    const s=this.selectedSale(),products=(s?.products??[]).filter((p:any)=>Number(this.returnLines()[p.uuid]??0)>0).map((p:any)=>({
      salesProductUuid:p.uuid,
      quantity:Number(this.returnLines()[p.uuid]),
      disposition:this.returnDispositions()[p.uuid]||'RESTOCK',
      conditionNotes:this.returnConditions()[p.uuid]?.trim()||undefined
    }));
    if(!s||!this.returnReason().trim()||!products.length){this.toast.warning('Select a sale, enter a return reason and at least one return quantity.');return;}
    const calcVal=this.calculatedSalesReturnValue(s);
    const agreedVal=this.salesReturnAmountEdited()?Number(this.salesReturnAgreedAmount()||0):calcVal;
    if(!Number.isFinite(agreedVal)||agreedVal<=0||agreedVal>calcVal){this.toast.warning('Agreed return amount must be greater than 0 and not exceed calculated value.');return;}
    const diff=Math.round((calcVal-agreedVal)*100)/100;
    if(diff!==0 && !this.salesReturnAdjustmentReason().trim()){this.toast.warning('Enter an adjustment reason when agreed amount differs from calculated value.');return;}
    const immRefund=Number(this.immediateRefundAmount()||0);
    if(!Number.isFinite(immRefund)||immRefund<0||immRefund>agreedVal){this.toast.warning('Immediate refund must be between 0 and the agreed return amount.');return;}
    this.saving.set(true);this.http.post<any>(`${API_BASE_URL}/api/v1/sales/${s.uuid}/returns`,{
      reason:this.returnReason().trim(),
      notes:this.returnNotes().trim()||undefined,
      products,
      agreedReturnAmount:agreedVal,
      amountAdjustmentReason:diff!==0?this.salesReturnAdjustmentReason().trim():undefined,
      immediateRefundAmount:immRefund,
      refundPaymentMethod:immRefund>0?this.refundPaymentMethod():undefined,
      refundFundType:immRefund>0?this.refundFundType():undefined,
      refundReferenceNumber:immRefund>0?(this.refundReferenceNumber().trim()||undefined):undefined,
      refundNotes:immRefund>0?(this.refundNotes().trim()||undefined):undefined
    }).pipe(finalize(()=>this.saving.set(false))).subscribe({next:r=>{this.toast.success(immRefund>0?'Sales return and immediate refund recorded.':'Sales return created.');this.salesReturnDetail.set(r);this.showSalesReturnModal.set(false);this.loadSalesReturns(s.uuid);this.loadSalesReturnsRegister();this.selectSale(s.uuid,false);if(immRefund>0){this.loadMyActiveCashSession();}},error:e=>this.toast.error(e?.error?.message||'Unable to create sales return.')});
  }
  showSalesReturn(uuid:string):void{
    if (!uuid) {
      this.toast.error('This sales return has no valid identifier.');
      return;
    }
    this.salesReturnDetail.set(null);
    this.loading.set(true);
    this.http.get<any>(`${API_BASE_URL}/api/v1/sales/returns/${uuid}`)
      .pipe(finalize(()=>this.loading.set(false)))
      .subscribe({
        next:r=>{
          if (!r?.uuid) {
            this.toast.error('The server returned an invalid sales return detail.');
            return;
          }
          this.salesReturnDetail.set(r);
        },
        error:e=>this.toast.error(e?.error?.message||'Unable to load sales return details.')
      });
  }
  recordSalesRefund(r:any):void{const f=this.refundForm();if(f.amount<=0){this.toast.warning('Enter a valid refund amount.');return;}this.saving.set(true);this.http.post<any>(`${API_BASE_URL}/api/v1/sales/returns/${r.uuid}/refund`,f).pipe(finalize(()=>this.saving.set(false))).subscribe({next:x=>{this.salesReturnDetail.set(x);this.toast.success('Sales refund recorded.');this.loadSalesReturns(r.saleUuid);this.loadSalesReturnsRegister();this.loadMyActiveCashSession();},error:e=>this.toast.error(e?.error?.message||'Unable to record refund.')});}
  closeSalesReturnModal():void{this.showSalesReturnModal.set(false);}
  formatSalesReturnStatus(status?: string | null): string {
    switch (String(status ?? '').toUpperCase()) {
      case 'REFUNDED': return 'Refunded';
      case 'PARTIALLY_REFUNDED': return 'Partially Refunded';
      case 'ACCEPTED': return 'Accepted';
      case 'CANCELLED': return 'Cancelled';
      default: return status || '—';
    }
  }
  closeSalesReturnDetail():void{this.salesReturnDetail.set(null);}
  closePurchaseReturnDetail():void{this.purchaseReturnDetail.set(null);}
  selectPurchase(uuid:string):void{if(!uuid){this.selectedPurchase.set(null);this.returnLines.set({});this.previousPurchaseQty.set({});this.previousPurchaseAmount.set({});this.purchaseReturns.set([]);return;}this.loading.set(true);this.http.get<any>(`${API_BASE_URL}/api/v1/purchases/${uuid}`).pipe(finalize(()=>this.loading.set(false))).subscribe({next:p=>{this.selectedPurchase.set(p);this.returnLines.set({});this.returnReason.set('');this.returnNotes.set('');this.purchaseReturnAmount.set(0);this.immediateRefundAmount.set(0);this.refundPaymentMethod.set('CASH');this.refundFundType.set('PETTY_CASH');this.refundReferenceNumber.set('');this.refundNotes.set('');this.loadPurchaseReturns(uuid);},error:e=>this.toast.error(e?.error?.message||'Unable to load purchase details.')});}
  createPurchaseReturn():void{
    const p=this.selectedPurchase(),products=(p?.products??[]).filter((x:any)=>Number(this.returnLines()[x.uuid]??0)>0).map((x:any)=>({purchaseProductUuid:x.uuid,quantity:Number(this.returnLines()[x.uuid])}));
    if(!p||!this.returnReason().trim()||!products.length){this.toast.warning('Select a purchase, enter a reason and at least one return quantity.');return;}if(this.hasInvalidPurchaseReturnQty()){this.toast.warning('A return quantity exceeds the remaining received quantity.');return;}
    const returnAmount=Number(this.purchaseReturnAmount());
    const immediateRefundAmount=Number(this.immediateRefundAmount()||0);
    if(!Number.isFinite(returnAmount)||returnAmount<=0){this.toast.warning('Enter a valid manual return amount.');return;}
    if(!Number.isFinite(immediateRefundAmount)||immediateRefundAmount<0||immediateRefundAmount>returnAmount){this.toast.warning('Immediate refund must be between zero and the return amount.');return;}
    this.saving.set(true);this.http.post<any>(`${API_BASE_URL}/api/v1/purchases/${p.uuid}/returns`,{reason:this.returnReason().trim(),notes:this.returnNotes().trim()||undefined,products,returnAmount,immediateRefundAmount,refundPaymentMethod:immediateRefundAmount>0?this.refundPaymentMethod():undefined,refundFundType:immediateRefundAmount>0?this.refundFundType():undefined,refundReferenceNumber:this.refundReferenceNumber().trim()||undefined,refundNotes:this.refundNotes().trim()||undefined}).pipe(finalize(()=>this.saving.set(false))).subscribe({next:r=>{this.purchaseReturnDetail.set(r);this.toast.success(immediateRefundAmount>0?'Purchase return and immediate refund recorded.':'Purchase return created. Supplier credit is available for later settlement.');this.loadPurchaseReturns(p.uuid);this.loadPurchaseReturnsRegister();this.selectPurchase(p.uuid);},error:e=>this.toast.error(e?.error?.message||'Unable to create purchase return.')});
  }
  recordSupplierRefund(credit:any):void{const f=this.refundForm();if(f.amount<=0){this.toast.warning('Enter a valid refund amount.');return;}this.saving.set(true);this.http.post<any>(`${API_BASE_URL}/api/v1/supplier-credits/${credit.uuid}/refunds`,f).pipe(finalize(()=>this.saving.set(false))).subscribe({next:r=>{this.purchaseReturnDetail.update(x=>({...x,supplierCredit:r}));this.toast.success('Supplier refund recorded.');this.loadPurchaseReturnsRegister();this.loadMyActiveCashSession();},error:e=>this.toast.error(e?.error?.message||'Unable to record supplier refund.')});}
  openCreditApplicationModal(credit:any):void{this.activeCreditForApplication.set(credit);this.creditPurchaseSearch.set('');this.creditTargetPurchaseUuid.set('');this.creditApplyAmount.set(Number(credit.remainingAmount??0));this.loadEligiblePurchasesForCredit(credit);}
  closeCreditApplicationModal():void{this.activeCreditForApplication.set(null);}
  loadEligiblePurchasesForCredit(_credit:any):void{
    let params=new HttpParams().set('page','0').set('size','50').set('status','RECEIVED').set('onlyOutstanding','true');
    if(this.creditPurchaseSearch().trim()) params=params.set('search',this.creditPurchaseSearch().trim());
    this.http.get<any>(`${API_BASE_URL}/api/v1/purchases/paged`,{params}).pipe(catchError(()=>of({content:[]}))).subscribe(r=>this.eligibleCreditPurchases.set(r.content??[]));
  }
  remainingCreditAfterApplication(rem:number):number{return Math.max(0,Math.round(((Number(rem||0)-Number(this.creditApplyAmount()||0))+Number.EPSILON)*100)/100);}
  submitApplySupplierCredit(credit:any):void{
    const purchaseUuid=this.creditTargetPurchaseUuid(),amount=Number(this.creditApplyAmount());
    if(!purchaseUuid||!Number.isFinite(amount)||amount<=0)return;
    this.saving.set(true);this.http.post<any>(`${API_BASE_URL}/api/v1/supplier-credits/${credit.uuid}/applications`,{purchaseUuid,amount}).pipe(finalize(()=>this.saving.set(false))).subscribe({next:r=>{this.purchaseReturnDetail.update(x=>x?{...x,supplierCredit:r}:x);this.activeCreditForApplication.set(null);this.toast.success('Supplier credit applied.');this.loadPurchaseReturnsRegister();},error:e=>this.toast.error(e?.error?.message||'Unable to apply supplier credit.')});
  }
  applySupplierCredit(credit:any):void{this.openCreditApplicationModal(credit);}
  loadCategories():void{this.http.get<any>(`${API_BASE_URL}/api/v1/expense-categories/paged`,{params:{page:0,size:100,sortBy:'name',sortDir:'asc'}}).subscribe({next:r=>this.categories.set((r.content??[]).filter((x:any)=>x.active)),error:()=>this.toast.error('Unable to load expense categories.')});}
  openCreateCategory():void{this.editingCategoryUuid.set(null);this.categoryForm.set({name:'',description:''});this.showCategoryDialog.set(true);}
  openEditCategory(category:any):void{this.editingCategoryUuid.set(category.uuid);this.categoryForm.set({name:category.name??'',description:category.description??''});this.showCategoryDialog.set(true);}
  closeCategoryDialog():void{if(!this.categorySaving())this.showCategoryDialog.set(false);}
  setCategory(key:'name'|'description',value:string):void{this.categoryForm.update(x=>({...x,[key]:value}));}
  saveCategory():void{
    const form=this.categoryForm();const name=form.name.trim();
    if(!name){this.toast.warning('Enter an expense category name.');return;}
    if(name.length>100||form.description.length>500){this.toast.warning('Category name must be up to 100 characters and description up to 500 characters.');return;}
    const uuid=this.editingCategoryUuid();const url=uuid?`${API_BASE_URL}/api/v1/expense-categories/${uuid}`:`${API_BASE_URL}/api/v1/expense-categories`;
    this.categorySaving.set(true);
    const request=uuid?this.http.put(url,{name,description:form.description.trim()}):this.http.post(url,{name,description:form.description.trim()});
    request.pipe(finalize(()=>this.categorySaving.set(false))).subscribe({next:()=>{this.toast.success(uuid?'Expense category updated.':'Expense category created.');this.showCategoryDialog.set(false);this.loadCategories();},error:e=>this.toast.error(e?.error?.message||'Unable to save expense category.')});
  }
  deactivateCategory(category:any):void{
    if(!confirm(`Deactivate expense category "${category.name}"? Existing expense history will be preserved.`))return;
    this.http.patch(`${API_BASE_URL}/api/v1/expense-categories/${category.uuid}/deactivate`,{}).subscribe({next:()=>{this.toast.success('Expense category deactivated.');if(this.expenseForm().categoryUuid===category.uuid)this.expenseForm.update(x=>({...x,categoryUuid:''}));this.loadCategories();},error:e=>this.toast.error(e?.error?.message||'Unable to deactivate expense category.')});
  }
  loadExpenses():void{this.loading.set(true);this.http.get<any>(`${API_BASE_URL}/api/v1/expenses/paged`,{params:{page:this.page(),size:20,search:this.search(),sortBy:'id',sortDir:'desc'}}).pipe(finalize(()=>this.loading.set(false))).subscribe({next:r=>{this.expenses.set(r.content??[]);this.totalPages.set(r.totalPages??0);},error:e=>this.toast.error(e?.error?.message||'Unable to load expenses.')});}
  saveExpense():void{const f=this.expenseForm();if(!f.categoryUuid||!f.title.trim()||f.amount<=0){this.toast.warning('Category, title and a positive amount are required.');return;}this.saving.set(true);this.http.post(`${API_BASE_URL}/api/v1/expenses`,f).pipe(finalize(()=>this.saving.set(false))).subscribe({next:()=>{this.toast.success('Expense recorded.');this.expenseForm.set({categoryUuid:'',expenseDate:this.today(),title:'',description:'',amount:0,paymentMethod:'CASH',fundType:'PETTY_CASH',referenceNumber:'',notes:''});this.loadExpenses();this.loadMyActiveCashSession();},error:e=>this.toast.error(e?.error?.message||'Unable to create expense.')});}
  cancelExpense(uuid:string):void{if(!confirm('Cancel this expense? This action is audited.'))return;this.http.patch(`${API_BASE_URL}/api/v1/expenses/${uuid}/cancel`,{}).subscribe({next:()=>{this.toast.success('Expense cancelled.');this.loadExpenses();},error:e=>this.toast.error(e?.error?.message||'Unable to cancel expense.')});}
  loadLedgerParties():void {
    this.http.get<any>(`${API_BASE_URL}/api/v1/customers/paged`,{params:{page:0,size:100,sortBy:'customerName',sortDir:'asc'}})
      .subscribe({next:r=>this.customers.set(r.content??[]),error:()=>this.customers.set([])});
    this.http.get<any>(`${API_BASE_URL}/api/v1/suppliers/paged`,{params:{page:0,size:100,sortBy:'supplierName',sortDir:'asc'}})
      .subscribe({next:r=>this.suppliers.set(r.content??[]),error:()=>this.suppliers.set([])});
  }
  private ensurePermittedLedgerType():void {
    const order: Array<{ type: 'expense'|'purchase'|'customer'|'supplier'|'sales'; allowed: () => boolean }> = [
      { type: 'expense', allowed: this.canViewExpenseLedger },
      { type: 'purchase', allowed: this.canViewPurchaseLedger },
      { type: 'customer', allowed: this.canViewCustomerLedger },
      { type: 'supplier', allowed: this.canViewSupplierLedger },
      { type: 'sales', allowed: this.canViewSalesLedger },
    ];
    const current = order.find(x => x.type === this.ledgerType());
    if (current?.allowed()) return;
    const firstAllowed = order.find(x => x.allowed());
    if (firstAllowed) this.ledgerType.set(firstAllowed.type);
  }
  setLedgerType(type:'expense'|'purchase'|'customer'|'supplier'|'sales'):void {
    this.ledgerType.set(type); this.ledgerPartyUuid.set(''); this.ledgerPage.set(0); this.ledgerData.set(null);
  }
  changeLedgerPage(delta:number):void {
    const next = Math.max(0, this.ledgerPage() + delta);
    if (next === this.ledgerPage()) return;
    this.ledgerPage.set(next);
    this.loadLedger(false);
  }
  loadLedger(resetPage = true):void {
    this.ensurePermittedLedgerType();
    if (resetPage) this.ledgerPage.set(0);
    const from=this.fromDate(),to=this.toDate(),type=this.ledgerType(),party=this.ledgerPartyUuid();
    if(!from||!to||from>to){this.toast.warning('Select a valid date range.');return;}
    let url=''; let params=new HttpParams().set('fromDate',from).set('toDate',to).set('page',String(this.ledgerPage())).set('size','50');
    if (this.ledgerFundFilter()) params = params.set('fundType', this.ledgerFundFilter());
    if(type==='expense') url='/api/v1/expenses/ledger';
    else if(type==='purchase') {url='/api/v1/purchases/ledger'; if(party)params=params.set('supplierUuid',party);}
    else if(type==='customer'&&party) url=`/api/v1/customers/${party}/ledger`;
    else if(type==='supplier'&&party) url=`/api/v1/suppliers/${party}/ledger`;
    else if(type==='sales'&&party) {url='/api/v1/sales-ledger';params=params.set('customerUuid',party);}
    else {this.toast.warning(type==='sales'||type==='customer'?'Select a customer to load this ledger.':'Select a supplier to load this ledger.');return;}
    this.loading.set(true); this.ledgerData.set(null);
    this.http.get<any>(`${API_BASE_URL}${url}`,{params}).pipe(finalize(()=>this.loading.set(false)))
      .subscribe({next:r=>this.ledgerData.set(r),error:e=>this.toast.error(e?.error?.message||'Unable to load ledger. Check your ledger permission and selected party.')});
  }
  ledgerSummaryEntries():any[] {const d=this.ledgerData();return Array.isArray(d?.entries)?d.entries:[];}
  exportLedger():void{const data=this.ledgerData();if(!data){this.toast.warning('Load a ledger first.');return;}const wb=XLSX.utils.book_new();const entries=data.entries??data.transactions??data.items??[];if(Array.isArray(entries)&&entries.length)XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(entries),'Ledger Entries');const summary=data.summary??data;if(summary)XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([summary]),'Summary');if(!wb.SheetNames.length)XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([data]),'Ledger');XLSX.writeFile(wb,`${this.ledgerType()}-ledger-${this.fromDate()}-${this.toDate()}.xlsx`,{compression:true});}
  setSearch(v:string):void{this.search.set(v);this.page.set(0);this.loadExpenses();}
  setRefund(key:string,value:any):void{
    this.refundForm.update(x=>{
      const next = {...x,[key]:value};
      if (key==='paymentMethod') next.fundType = value==='CASH' ? 'PETTY_CASH' : 'ACCOUNT';
      return next;
    });
  }
  setExpense(key:string,value:any):void{
    this.expenseForm.update(x=>{
      const next = {...x,[key]:value};
      if (key==='paymentMethod') next.fundType = value==='CASH' ? 'PETTY_CASH' : 'ACCOUNT';
      return next;
    });
  }
  fundLabel(ft?:string|null):string{return ft==='ACCOUNT'?'Account':(ft==='PETTY_CASH'?'Petty Cash':'—');}
  hasOpenSessionForFund(ft?:string|null):boolean{
    const f = ft==='ACCOUNT'?'ACCOUNT':'PETTY_CASH';
    return Boolean(this.activeFundSessions()[f] ?? (f==='PETTY_CASH' ? this.myActiveCashSession() : null));
  }
  setDate(key:'fromDate'|'toDate',v:string):void{key==='fromDate'?this.fromDate.set(v):this.toDate.set(v);}
}
