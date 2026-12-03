import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, finalize, map, of, shareReplay, tap, throwError } from 'rxjs';
import { AuthStateService } from './auth-state.service';
import { API_BASE_URL } from '../../http/api/api-config';

export interface EffectivePermissionsResponse {
  userUuid: string;
  username: string;
  roles: string[];
  permissions: string[];
}

@Injectable({ providedIn: 'root' })
export class PermissionService {
  private readonly authState = inject(AuthStateService);
  private readonly http = inject(HttpClient);
  private inFlightPermissions$: Observable<string[]> | null = null;

  loadCurrentPermissions(force = false): Observable<string[]> {
    if (this.authState.permissionsLoaded() && !force) {
      return of(this.authState.permissions());
    }

    if (this.inFlightPermissions$) {
      return this.inFlightPermissions$;
    }

    this.authState.markPermissionsLoading();

    const request$ = this.http
      .get<EffectivePermissionsResponse>(`${API_BASE_URL}/api/v1/admin/users/me/permissions`)
      .pipe(
        map((response) => {
          if (
            !response ||
            typeof response.userUuid !== 'string' ||
            typeof response.username !== 'string' ||
            !Array.isArray(response.permissions) ||
            !response.permissions.every((permission) => typeof permission === 'string') ||
            !Array.isArray(response.roles) ||
            !response.roles.every((role) => typeof role === 'string')
          ) {
            throw new Error('Invalid permissions API response');
          }

          return response;
        }),

        map((response) => response.permissions),

        tap((permissions) => {
          this.authState.setPermissions(permissions);
          console.debug('[Permissions] loading succeeded');
        }),

        catchError((error) => {
          this.authState.markPermissionsError();

          console.error('[Permissions] loading failed', {
            status: error?.status,
            message: error?.message,
          });

          return throwError(() => error);
        }),

        finalize(() => {
          this.inFlightPermissions$ = null;
        }),

        shareReplay({
          bufferSize: 1,
          refCount: true,
        }),
      );

    this.inFlightPermissions$ = request$;

    return request$;
  }

  hasRole(role: string): boolean {
    return this.authState.hasRole(role);
  }
  hasAnyRole(roles: string[]): boolean {
    return roles.some((role) => this.hasRole(role));
  }
  hasAllRoles(roles: string[]): boolean {
    return roles.every((role) => this.hasRole(role));
  }
  hasPermission(permission: string): boolean {
    return this.authState.hasPermission(permission);
  }
  hasAnyPermission(permissions: string[]): boolean {
    return permissions.some((p) => this.hasPermission(p));
  }
  hasAllPermissions(permissions: string[]): boolean {
    return permissions.every((p) => this.hasPermission(p));
  }
}
