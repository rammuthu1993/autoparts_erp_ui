import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../../../core/http/api/api-config';
import {
  AvailabilityHistoryItem,
  GoodsReceipt,
  OpenPurchaseOrder,
  ReplenishmentDashboard,
  ReplenishmentItem,
  SupplierEnquiry,
  UnavailableProduct,
} from './replenishment.model';

export interface PageResult<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

@Injectable({ providedIn: 'root' })
export class ReplenishmentService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/api/v1/replenishment`;

  getDashboard(): Observable<ReplenishmentDashboard> {
    return this.http.get<ReplenishmentDashboard>(`${this.base}/dashboard`);
  }

  listItems(query: {
    search?: string;
    sourceType?: string;
    supplierId?: number | null;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    size?: number;
  }): Observable<PageResult<ReplenishmentItem>> {
    let params = new HttpParams()
      .set('page', String(query.page ?? 0))
      .set('size', String(query.size ?? 20))
      .set('sortBy', query.sortBy ?? 'productName')
      .set('sortDir', query.sortDir ?? 'asc');
    if (query.search?.trim()) params = params.set('search', query.search.trim());
    if (query.sourceType) params = params.set('sourceType', query.sourceType);
    if (query.supplierId !== null && query.supplierId !== undefined) {
      params = params.set('supplierId', String(query.supplierId));
    }
    return this.http.get<PageResult<ReplenishmentItem>>(`${this.base}/items`, { params });
  }

  addLowStock(productUuids: string[] = [], includeAllLowStock = true): Observable<{ added: number }> {
    return this.http.post<{ added: number }>(`${this.base}/items/add-low-stock`, {
      productUuids,
      includeAllLowStock,
    });
  }

  addManualProduct(payload: {
    productUuid: string;
    requestedQty?: number;
    supplierId?: number | null;
    remarks?: string;
    sourceType?: string;
  }): Observable<ReplenishmentItem> {
    return this.http.post<ReplenishmentItem>(`${this.base}/items`, payload);
  }

  updateItem(
    uuid: string,
    payload: { requestedQty?: number; supplierId?: number | null; clearSupplier?: boolean; remarks?: string }
  ): Observable<ReplenishmentItem> {
    return this.http.patch<ReplenishmentItem>(`${this.base}/items/${uuid}`, payload);
  }

  deleteItem(uuid: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/items/${uuid}`);
  }

  bulkDelete(itemUuids: string[]): Observable<{ deleted: number }> {
    return this.http.post<{ deleted: number }>(`${this.base}/items/bulk-delete`, { itemUuids });
  }

  generateEnquiries(payload: {
    itemUuids?: string[];
    followUpDate?: string | null;
    remarks?: string;
  }): Observable<SupplierEnquiry[]> {
    return this.http.post<SupplierEnquiry[]>(`${this.base}/enquiries/generate`, payload);
  }

  listEnquiries(query: {
    status?: string;
    search?: string;
    page?: number;
    size?: number;
  }): Observable<PageResult<SupplierEnquiry>> {
    let params = new HttpParams()
      .set('page', String(query.page ?? 0))
      .set('size', String(query.size ?? 20));
    if (query.status) params = params.set('status', query.status);
    if (query.search?.trim()) params = params.set('search', query.search.trim());
    return this.http.get<PageResult<SupplierEnquiry>>(`${this.base}/enquiries/paged`, { params });
  }

  downloadEnquiryPdf(uuid: string): Observable<Blob> {
    return this.http.get(`${this.base}/enquiries/${uuid}/pdf`, { responseType: 'blob' });
  }

  updateEnquiryStatus(
    uuid: string,
    payload: { status: string; supplierResponse?: string; followUpDate?: string | null; remarks?: string }
  ): Observable<SupplierEnquiry> {
    return this.http.patch<SupplierEnquiry>(`${this.base}/enquiries/${uuid}/status`, payload);
  }

  updateItemAvailability(
    enquiryUuid: string,
    itemUuid: string,
    payload: {
      availabilityStatus: string;
      availableQty?: number | null;
      expectedRestockDate?: string | null;
      alternativeSupplierId?: number | null;
      alternativeProductId?: number | null;
      unavailabilityReason?: string;
      nextFollowUpDate?: string | null;
      remarks?: string;
    }
  ): Observable<SupplierEnquiry> {
    return this.http.patch<SupplierEnquiry>(
      `${this.base}/enquiries/${enquiryUuid}/items/${itemUuid}/availability`,
      payload
    );
  }

  listUnavailable(query: {
    status?: string;
    supplierId?: number | null;
    search?: string;
    page?: number;
    size?: number;
  }): Observable<PageResult<UnavailableProduct>> {
    let params = new HttpParams()
      .set('page', String(query.page ?? 0))
      .set('size', String(query.size ?? 20));
    if (query.status) params = params.set('status', query.status);
    if (query.supplierId) params = params.set('supplierId', String(query.supplierId));
    if (query.search?.trim()) params = params.set('search', query.search.trim());
    return this.http.get<PageResult<UnavailableProduct>>(`${this.base}/unavailable/paged`, { params });
  }

  createUnavailable(payload: {
    productUuid: string;
    supplierId?: number | null;
    availabilityStatus: string;
    unavailabilityReason?: string;
    expectedAvailabilityDate?: string | null;
    alternativeSupplierId?: number | null;
    nextFollowUpDate?: string | null;
    remarks?: string;
  }): Observable<UnavailableProduct> {
    return this.http.post<UnavailableProduct>(`${this.base}/unavailable`, payload);
  }

  updateUnavailable(
    uuid: string,
    payload: {
      availabilityStatus: string;
      unavailabilityReason?: string;
      expectedAvailabilityDate?: string | null;
      alternativeSupplierId?: number | null;
      nextFollowUpDate?: string | null;
      remarks?: string;
    }
  ): Observable<UnavailableProduct> {
    return this.http.patch<UnavailableProduct>(`${this.base}/unavailable/${uuid}`, payload);
  }

  restoreUnavailable(uuid: string): Observable<void> {
    return this.http.post<void>(`${this.base}/unavailable/${uuid}/restore`, {});
  }

  getAvailabilityHistory(uuid: string): Observable<AvailabilityHistoryItem[]> {
    return this.http.get<AvailabilityHistoryItem[]>(`${this.base}/unavailable/${uuid}/history`);
  }

  listOpenPurchases(supplierId?: number | null): Observable<OpenPurchaseOrder[]> {
    let params = new HttpParams();
    if (supplierId) params = params.set('supplierId', String(supplierId));
    return this.http.get<OpenPurchaseOrder[]>(`${this.base}/receiving/open-purchases`, { params });
  }

  receiveGoods(payload: {
    purchaseUuid: string;
    supplierInvoiceNo: string;
    receivedDate: string;
    notes?: string;
    lines: Array<{
      purchaseProductId: number;
      receivedQty: number;
      damagedQty?: number;
      rejectedQty?: number;
      purchaseRate?: number;
      remarks?: string;
    }>;
  }): Observable<GoodsReceipt> {
    return this.http.post<GoodsReceipt>(`${this.base}/receiving/receive`, payload);
  }

  listRecentReceipts(): Observable<GoodsReceipt[]> {
    return this.http.get<GoodsReceipt[]>(`${this.base}/receiving/recent`);
  }

  /**
   * Share PDF using native browser/OS share sheet when file sharing is supported,
   * falling back reliably to direct PDF download when unsupported.
   */
  async shareOrDownloadPdf(
    blob: Blob,
    filename: string,
    title: string,
    text: string
  ): Promise<'shared' | 'downloaded' | 'cancelled'> {
    const file = new File([blob], filename, { type: 'application/pdf' });
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
      try {
        await nav.share({ files: [file], title, text });
        return 'shared';
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return 'cancelled';
        }
        this.triggerDownload(blob, filename);
        return 'downloaded';
      }
    }
    this.triggerDownload(blob, filename);
    return 'downloaded';
  }

  triggerDownload(blob: Blob, filename: string): void {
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
