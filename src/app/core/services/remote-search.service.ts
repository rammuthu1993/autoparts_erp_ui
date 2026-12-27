import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { forkJoin, map, Observable, of, switchMap } from 'rxjs';
import { API_BASE_URL } from '../http/api/api-config';

interface PagedResult<T> {
  content?: T[];
  totalPages?: number;
}

/**
 * Shared server-side autocomplete search helper matching the Sales Billing
 * product search behavior: queries all matching pages without an initial
 * fixed sample so large catalogs remain completely searchable.
 */
@Injectable({ providedIn: 'root' })
export class RemoteSearchService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/api/v1`;

  searchProducts<T extends { active?: boolean }>(query: string, includeInactive = false): Observable<T[]> {
    return this.fetchAllMatchingPages<T>(
      query,
      (normalized, page) => this.http.get<PagedResult<T>>(`${this.base}/products/search`, {
        params: new HttpParams().set('q', normalized).set('page', String(page)).set('size', '100'),
      }),
      includeInactive
    );
  }

  searchSuppliers<T extends { active?: boolean }>(query: string, includeInactive = false): Observable<T[]> {
    return this.fetchAllMatchingPages<T>(
      query,
      (normalized, page) => this.http.get<PagedResult<T>>(`${this.base}/suppliers/paged`, {
        params: new HttpParams()
          .set('search', normalized)
          .set('page', String(page))
          .set('size', '100')
          .set('sortBy', 'supplierName')
          .set('sortDir', 'asc'),
      }),
      includeInactive
    );
  }

  searchCustomers<T extends { active?: boolean }>(query: string, includeInactive = false): Observable<T[]> {
    return this.fetchAllMatchingPages<T>(
      query,
      (normalized, page) => this.http.get<PagedResult<T>>(`${this.base}/customers/paged`, {
        params: new HttpParams()
          .set('search', normalized)
          .set('page', String(page))
          .set('size', '100')
          .set('sortBy', 'customerName')
          .set('sortDir', 'asc'),
      }),
      includeInactive
    );
  }

  searchSales<T extends { active?: boolean }>(query: string): Observable<T[]> {
    return this.fetchAllMatchingPages<T>(
      query,
      (normalized, page) => this.http.get<PagedResult<T>>(`${this.base}/sales/paged`, {
        params: new HttpParams()
          .set('search', normalized)
          .set('page', String(page))
          .set('size', '100')
          .set('sortBy', 'id')
          .set('sortDir', 'desc'),
      }),
      true
    );
  }

  searchPurchases<T extends { active?: boolean }>(query: string): Observable<T[]> {
    return this.fetchAllMatchingPages<T>(
      query,
      (normalized, page) => this.http.get<PagedResult<T>>(`${this.base}/purchases/paged`, {
        params: new HttpParams()
          .set('search', normalized)
          .set('page', String(page))
          .set('size', '100')
          .set('sortBy', 'id')
          .set('sortDir', 'desc'),
      }),
      true
    );
  }

  private fetchAllMatchingPages<T extends { active?: boolean }>(
    query: string,
    loadPage: (normalized: string, page: number) => Observable<PagedResult<T>>,
    includeInactive: boolean
  ): Observable<T[]> {
    const normalized = query.trim();
    if (!normalized) return of([]);

    return loadPage(normalized, 0).pipe(
      map(first => ({ first, pages: Math.max(1, Number(first?.totalPages ?? 1)) })),
      switchMap(({ first, pages }) => {
        const remaining = Array.from({ length: pages - 1 }, (_, index) => loadPage(normalized, index + 1));
        return remaining.length
          ? forkJoin(remaining).pipe(
              map(rest => [...(first?.content ?? []), ...rest.flatMap(page => page?.content ?? [])])
            )
          : of(first?.content ?? []);
      }),
      map(items => (includeInactive ? items : items.filter(item => item?.active !== false)))
    );
  }
}
