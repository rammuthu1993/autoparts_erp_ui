import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import {
  Observable,
  catchError,
  finalize,
  firstValueFrom,
  from,
  map,
  of,
  shareReplay,
  switchMap,
  tap
} from 'rxjs';
import { Router } from '@angular/router';

import { LoginRequest } from '../models/auth-request.model';
import { LoginResponse } from '../models/auth-response.model';
import { AuthStateService } from './auth-state.service';
import { PermissionService } from './permission.service';
import { AUTH_API } from '../../http/api/api-config';
import { SKIP_GLOBAL_LOADING } from '../../http/interceptors/loading.interceptor';
import { SKIP_AUTH_ERROR_HANDLING } from '../../http/interceptors/error.interceptor';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly authState = inject(AuthStateService);
  private readonly permissionService = inject(PermissionService);
  private readonly router = inject(Router);

  private inFlightRefresh$: Observable<LoginResponse> | null = null;

  login(request: LoginRequest): Observable<LoginResponse> {
    return this.http.post<LoginResponse>(AUTH_API.login, request, {
      withCredentials: true,
      context: new HttpContext().set(SKIP_GLOBAL_LOADING, true)
    }).pipe(
      tap(response => this.authState.setSession(response)),
      switchMap(response => this.permissionService.loadCurrentPermissions(true).pipe(
        map(() => response),
        catchError(() => of(response))
      ))
    );
  }

  refresh(): Observable<LoginResponse> {
    if (this.inFlightRefresh$) {
      return this.inFlightRefresh$;
    }

    const context = new HttpContext()
      .set(SKIP_GLOBAL_LOADING, true)
      .set(SKIP_AUTH_ERROR_HANDLING, true);

    const performRefresh = async (): Promise<LoginResponse> => {
      const response = await firstValueFrom(
        this.http.post<LoginResponse>(AUTH_API.refresh, {}, {
          withCredentials: true,
          context
        })
      );
      this.authState.setSession(response);
      return response;
    };

    let refreshPromise: Promise<LoginResponse>;

    // Use an optional local shape because some TypeScript DOM library versions
    // declare Navigator.locks as always present, causing TS2774 for a truthiness
    // check. The runtime feature check remains safe for unsupported browsers.
    const lockManager = typeof navigator !== 'undefined'
      ? (navigator as unknown as {
          locks?: {
            request?: <T>(
              name: string,
              callback: (lock: unknown) => Promise<T>
            ) => Promise<T>;
          };
        }).locks
      : undefined;

    if (typeof lockManager?.request === 'function') {
      refreshPromise = lockManager.request<LoginResponse>(
        'autoparts-erp-refresh-token',
        async () => performRefresh()
      );
    } else {
      // Same-tab calls are deduplicated by inFlightRefresh$ below.
      refreshPromise = performRefresh();
    }

    this.inFlightRefresh$ = from(refreshPromise).pipe(
      shareReplay({ bufferSize: 1, refCount: false }),
      finalize(() => {
        this.inFlightRefresh$ = null;
      })
    );

    return this.inFlightRefresh$;
  }

  initializeSession(): Observable<void> {
    const finish = () => this.authState.markInitialized();

    if (this.authState.isAuthenticated() && !this.authState.isAccessTokenExpiringSoon()) {
      return this.permissionService.loadCurrentPermissions().pipe(
        map(() => undefined),
        catchError(() => of(undefined)),
        finalize(finish)
      );
    }

    return this.refresh().pipe(
      switchMap(() => this.permissionService.loadCurrentPermissions(true).pipe(
        map(() => undefined),
        catchError(() => of(undefined))
      )),
      catchError((error: { status?: number }) => {
        if (error?.status === 401 || error?.status === 403) {
          this.authState.clearSession();
          this.redirectToLogin();
        }
        // Network and 5xx errors are transient: preserve the current UI state
        // and cached permissions. Protected backend APIs remain authoritative.
        return of(undefined);
      }),
      finalize(finish)
    );
  }

  logout(): Observable<void> {
    const context = new HttpContext()
      .set(SKIP_GLOBAL_LOADING, true)
      .set(SKIP_AUTH_ERROR_HANDLING, true);

    return this.http.post<void>(AUTH_API.logout, {}, {
      withCredentials: true,
      context
    }).pipe(
      catchError(() => of(undefined)),
      finalize(() => this.authState.clearSession())
    );
  }

  clearLocalSession(): void {
    this.authState.clearSession();
  }

  redirectToLogin(): void {
    const currentUrl = this.router.url;
    if (!currentUrl.startsWith('/auth/login')) {
      void this.router.navigate(['/auth/login'], {
        queryParams: currentUrl && currentUrl !== '/'
          ? { returnUrl: currentUrl }
          : undefined
      });
    }
  }
}
