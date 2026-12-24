import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, forkJoin, map, of, switchMap } from 'rxjs';
import { API_BASE_URL } from '../../../core/http/api/api-config';
import {
  CustomerLookup, PageResponse, ProductLookup, ProductRecentMrp, SaleCreateRequest, SalePaymentRequest, SaleResponse,
  SalesCancelRequest, SalesCancellationPreviewResponse, SalesCancellationRefundConfirmRequest,
  SalesCancellationResponse, SalesStatusOption, SalesSummary
} from '../models/sales.model';

@Injectable({ providedIn: 'root' })
export class SalesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/api/v1`;

  list(
    page: number, size: number, search: string, status: string, paymentStatus: string,
    filters: { fromDate?: string; toDate?: string; customerUuid?: string; paymentMethod?: string;
      returnStatus?: string;
      sortBy?: string; sortDir?: string } = {}
  ): Observable<PageResponse<SaleResponse>> {
    let params = new HttpParams()
      .set('page', String(page)).set('size', String(size))
      .set('sortBy', filters.sortBy || 'id').set('sortDir', filters.sortDir || 'desc');
    if (search.trim()) params = params.set('search', search.trim());
    if (status) params = params.set('status', status);
    if (paymentStatus) params = params.set('paymentStatus', paymentStatus);
    if (filters.fromDate) params = params.set('fromDate', filters.fromDate);
    if (filters.toDate) params = params.set('toDate', filters.toDate);
    if (filters.customerUuid) params = params.set('customerUuid', filters.customerUuid);
    if (filters.paymentMethod) params = params.set('paymentMethod', filters.paymentMethod);
    if (filters.returnStatus) params = params.set('returnStatus', filters.returnStatus);
    return this.http.get<PageResponse<SaleResponse>>(`${this.base}/sales/paged`, { params });
  }

  summary(fromDate?: string, toDate?: string): Observable<SalesSummary> {
    let params = new HttpParams();
    if (fromDate) params = params.set('fromDate', fromDate);
    if (toDate) params = params.set('toDate', toDate);
    return this.http.get<SalesSummary>(`${this.base}/sales/summary`, { params });
  }

  statusOptions(): Observable<SalesStatusOption[]> {
    return this.http.get<SalesStatusOption[]>(`${this.base}/sales/status-options`);
  }

  paymentStatusOptions(): Observable<SalesStatusOption[]> {
    return this.http.get<SalesStatusOption[]>(`${this.base}/sales/payment-status-options`);
  }

  get(uuid: string): Observable<SaleResponse> {
    return this.http.get<SaleResponse>(`${this.base}/sales/${uuid}`);
  }

  downloadInvoicePdf(uuid: string, format: 'STANDARD' | 'THERMAL' = 'STANDARD'): Observable<Blob> {
    return this.http.get(`${this.base}/sales/${uuid}/invoice/pdf?format=${format}`, { responseType: 'blob' });
  }

  assignThermalBillNumber(uuid: string): Observable<SaleResponse> {
    return this.http.post<any>(`${this.base}/sales/${uuid}/thermal-bill-number`, {}).pipe(
      // unwrap ApiResponse if needed, or return data
      (source => source as any)
    );
  }

  returns(uuid: string): Observable<any[]> {
    return this.http.get<any[]>(`${this.base}/sales/${uuid}/returns`);
  }

  create(request: SaleCreateRequest): Observable<SaleResponse> {
    return this.http.post<SaleResponse>(`${this.base}/sales`, request);
  }

  updateDraft(uuid: string, request: SaleCreateRequest): Observable<SaleResponse> {
    return this.http.put<SaleResponse>(`${this.base}/sales/${uuid}`, request);
  }

  complete(uuid: string): Observable<SaleResponse> {
    return this.http.post<SaleResponse>(`${this.base}/sales/${uuid}/complete`, {});
  }

  cancel(uuid: string, request: string | SalesCancelRequest): Observable<SaleResponse> {
    const payload: SalesCancelRequest = typeof request === 'string' ? { reason: request } : request;
    return this.http.post<SaleResponse>(`${this.base}/sales/${uuid}/cancel`, payload);
  }

  cancellationPreview(uuid: string): Observable<SalesCancellationPreviewResponse> {
    return this.http.get<SalesCancellationPreviewResponse>(`${this.base}/sales/${uuid}/cancellation-preview`);
  }

  getCancellation(uuid: string): Observable<SalesCancellationResponse> {
    return this.http.get<SalesCancellationResponse>(`${this.base}/sales/${uuid}/cancellation`);
  }

  confirmCancellationRefund(
    saleUuid: string,
    refundUuid: string,
    request: SalesCancellationRefundConfirmRequest
  ): Observable<SalesCancellationResponse> {
    return this.http.post<SalesCancellationResponse>(
      `${this.base}/sales/${saleUuid}/cancellation/refunds/${refundUuid}/confirm`,
      request
    );
  }

  recordPayment(uuid: string, request: SalePaymentRequest): Observable<SaleResponse> {
    return this.http.post<SaleResponse>(`${this.base}/sales/${uuid}/payments`, request);
  }

  stock(page = 0): Observable<PageResponse<{ productUuid: string; quantity: number; unit: string }>> {
    // Backend caps page size at 100; request explicit pages instead of 1000.
    const params = new HttpParams().set('page', String(page)).set('size', '100')
      .set('sortBy', 'productName').set('sortDir', 'asc');
    return this.http.get<PageResponse<{ productUuid: string; quantity: number; unit: string }>>(
      `${this.base}/inventory/stock/paged`, { params }
    );
  }

  productByBarcode(code: string): Observable<ProductLookup> {
    const params = new HttpParams().set('code', code.trim());
    return this.http.get<ProductLookup>(`${this.base}/products/barcode/lookup`, { params });
  }

  recentMrps(productUuid: string): Observable<ProductRecentMrp[]> {
    return this.http.get<ProductRecentMrp[]>(`${this.base}/products/${productUuid}/recent-mrps`);
  }


  /** Server-side product autocomplete. Fetches every matching page, not an initial fixed sample. */
  searchProducts(query: string): Observable<ProductLookup[]> {
    const normalized = query.trim();
    if (!normalized) return of([]);
    const loadPage = (page: number) => this.http.get<PageResponse<ProductLookup>>(
      `${this.base}/products/search`,
      { params: new HttpParams().set('q', normalized).set('page', String(page)).set('size', '100') }
    );
    return loadPage(0).pipe(
      // Fetch every additional page reported by the filtered server-side search.
      map(first => ({ first, pages: Math.max(1, Number(first.totalPages ?? 1)) })),
      // This observable is flattened so stale requests are cancelled by the select component.
      // eslint-disable-next-line rxjs/no-ignored-observable
      switchMap(({ first, pages }) => {
        const remaining = Array.from({ length: pages - 1 }, (_, index) => loadPage(index + 1));
        return remaining.length
          ? forkJoin(remaining).pipe(map(rest => [...(first.content ?? []), ...rest.flatMap(page => page.content ?? [])]))
          : of(first.content ?? []);
      })
    );
  }

  products(search = ''): Observable<PageResponse<ProductLookup>> {
    let params = new HttpParams().set('page', '0').set('size', '200').set('sortBy', 'name').set('sortDir', 'asc');
    if (search) params = params.set('search', search);
    return this.http.get<PageResponse<ProductLookup>>(`${this.base}/products/paged`, { params });
  }

  customers(search = ''): Observable<PageResponse<CustomerLookup>> {
    let params = new HttpParams().set('page', '0').set('size', '200').set('sortBy', 'customerName').set('sortDir', 'asc');
    if (search) params = params.set('search', search);
    return this.http.get<PageResponse<CustomerLookup>>(`${this.base}/customers/paged`, { params });
  }

  cashRegisters(): Observable<{ uuid: string; registerCode: string; name: string; active: boolean }[]> {
    return this.http.get<{ uuid: string; registerCode: string; name: string; active: boolean }[]>(
      `${this.base}/cash-registers`
    );
  }
}
