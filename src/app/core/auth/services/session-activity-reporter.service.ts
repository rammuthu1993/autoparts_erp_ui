import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { AuthStateService } from './auth-state.service';
import { SKIP_GLOBAL_LOADING } from '../../http/interceptors/loading.interceptor';
import { API_BASE_URL } from '../../http/api/api-config';

/** Reports real user input to the backend at most once per minute. No background timer calls this. */
@Injectable({ providedIn: 'root' })
export class SessionActivityReporterService {
  private readonly http = inject(HttpClient);
  private readonly authState = inject(AuthStateService);
  private lastReportedAt = 0;
  private readonly reportIntervalMs = 60_000;

  reportUserActivity(): void {
    if (!this.authState.isAuthenticated()) return;
    const now = Date.now();
    if (now - this.lastReportedAt < this.reportIntervalMs) return;
    this.lastReportedAt = now;
    this.http.post<void>(`${API_BASE_URL}/api/v1/auth/session/activity`, {}, {
      withCredentials: true,
      headers: { 'X-ERP-User-Activity': 'true' },
      context: new HttpContext().set(SKIP_GLOBAL_LOADING, true)
    }).pipe(catchError(() => of(undefined))).subscribe();
  }
}
