import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import {
  Observable,
  catchError,
  finalize,
  map,
  of,
  shareReplay,
  switchMap,
  tap
} from 'rxjs';

import { LoginRequest, RefreshTokenRequest } from '../models/auth-request.model';
import { LoginResponse } from '../models/auth-response.model';
import { AuthStateService } from './auth-state.service';
import { PermissionService } from './permission.service';
import { AUTH_API } from '../../http/api/api-config';
import { SKIP_GLOBAL_LOADING } from '../../http/interceptors/loading.interceptor';
import { SKIP_AUTH_ERROR_HANDLING } from '../../http/interceptors/error.interceptor';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly authState = inject(AuthStateService);
  private readonly permissionService = inject(PermissionService);
  private inFlightRefresh$: Observable<LoginResponse> | null = null;

  login(request: LoginRequest): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(
        AUTH_API.login,
        request,
        {
          withCredentials: true,
          context: new HttpContext().set(SKIP_GLOBAL_LOADING, true)
        }
      )
      .pipe(
        tap(response => this.authState.setSession(response)),
        switchMap(response =>
          this.permissionService.loadCurrentPermissions(true).pipe(
            map(() => response),
            catchError(() => of(response))
          )
        )
      );
  }

  refresh(): Observable<LoginResponse> {
    if (this.inFlightRefresh$) {
      return this.inFlightRefresh$;
    }

    const refreshToken = this.authState.getRefreshToken();
    const request: RefreshTokenRequest = refreshToken ? { refreshToken } : {};

    const context = new HttpContext()
      .set(SKIP_GLOBAL_LOADING, true)
      .set(SKIP_AUTH_ERROR_HANDLING, true);

    this.inFlightRefresh$ = this.http
      .post<LoginResponse>(AUTH_API.refresh, request, {
        withCredentials: true,
        context
      })
      .pipe(
        tap(response => this.authState.setSession(response)),
        shareReplay({ bufferSize: 1, refCount: false }),
        finalize(() => {
          this.inFlightRefresh$ = null;
        })
      );

    return this.inFlightRefresh$;
  }

  initializeSession(): Observable<void> {
    if (this.authState.isAuthenticated() && !this.authState.isAccessTokenExpiringSoon()) {
      return this.permissionService.loadCurrentPermissions().pipe(
        map(() => undefined),
        catchError(() => of(undefined)),
        finalize(() => this.authState.markInitialized())
      );
    }

    return this.refresh().pipe(
      switchMap(() =>
        this.permissionService.loadCurrentPermissions(true).pipe(
          map(() => undefined),
          catchError(() => of(undefined))
        )
      ),
      catchError((error: { status?: number }) => {
        // Clear session only when refresh is explicitly rejected (401/403).
        // Transient network/server outages (0 / 5xx) should not wipe a potentially valid cookie session.
        if (error?.status === 401 || error?.status === 403) {
          this.authState.clearSession();
        }
        return of(undefined);
      }),
      finalize(() => this.authState.markInitialized())
    );
  }

  logout(): Observable<void> {
    const refreshToken = this.authState.getRefreshToken();
    const body: RefreshTokenRequest = refreshToken ? { refreshToken } : {};
    const context = new HttpContext()
      .set(SKIP_GLOBAL_LOADING, true)
      .set(SKIP_AUTH_ERROR_HANDLING, true);

    return this.http
      .post<void>(AUTH_API.logout, body, {
        withCredentials: true,
        context
      })
      .pipe(
        catchError(() => of(undefined)),
        finalize(() => this.authState.clearSession())
      );
  }

  clearLocalSession(): void {
    this.authState.clearSession();
  }
}
