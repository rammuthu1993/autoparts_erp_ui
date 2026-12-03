import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, finalize, map, shareReplay, tap, throwError } from 'rxjs';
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
      return new Observable(subscriber => {
        subscriber.next(this.authState.permissions());
        subscriber.complete();
      });
    }
    if (this.inFlightPermissions$) {
      return this.inFlightPermissions$;
    }

    this.authState.markPermissionsLoading();

    this.inFlightPermissions$ = this.http.get<EffectivePermissionsResponse>(
      `${API_BASE_URL}/api/v1/admin/users/me/permissions`
    ).pipe(
      map(response => response.permissions ?? []),
      tap(permissions => {
        this.authState.setPermissions(permissions);
        console.debug('[Permissions] loading succeeded');
      }),
      catchError(error => {
        this.authState.markPermissionsError();
        console.warn('[Permissions] loading failed');
        return throwError(() => error);
      }),
      finalize(() => {
        this.inFlightPermissions$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    console.debug('[Permissions] loading started');
    return this.inFlightPermissions$;
  }

  hasRole(role: string): boolean { return this.authState.hasRole(role); }
  hasAnyRole(roles: string[]): boolean { return roles.some(role => this.hasRole(role)); }
  hasAllRoles(roles: string[]): boolean { return roles.every(role => this.hasRole(role)); }
  hasPermission(permission: string): boolean { return this.authState.hasPermission(permission); }
  hasAnyPermission(permissions: string[]): boolean { return permissions.some(p => this.hasPermission(p)); }
  hasAllPermissions(permissions: string[]): boolean { return permissions.every(p => this.hasPermission(p)); }
}
