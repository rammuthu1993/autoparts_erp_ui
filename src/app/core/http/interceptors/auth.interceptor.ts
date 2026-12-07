import { inject } from '@angular/core';
import { HttpContext, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../../auth/services/auth.service';
import { AuthStateService } from '../../auth/services/auth-state.service';
import { ToastService } from '../../notifications/toast.service';
import { AuthActivityService } from '../../auth/services/auth-activity.service';
import { API_BASE_URL } from '../api/api-config';
import { RETRY_AFTER_REFRESH } from './error.interceptor';

const PUBLIC_AUTH_PATHS = [
  '/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/logout',
  '/api/v1/auth/forgot-password/', '/api/v1/auth/verify-email/confirm'
];

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const authState = inject(AuthStateService);
  const authService = inject(AuthService);
  const toast = inject(ToastService);
  const authActivity = inject(AuthActivityService);
  const apiOrigin = new URL(API_BASE_URL).origin;
  const requestUrl = new URL(request.url, API_BASE_URL);
  if (requestUrl.origin !== apiOrigin) return next(request);

  const isAuthCookieEndpoint = requestUrl.pathname.startsWith('/api/v1/auth/');
  const isPublicAuthRequest = PUBLIC_AUTH_PATHS.some(path => requestUrl.pathname.startsWith(path));
  const token = authState.getAccessToken();
  if (!token || isPublicAuthRequest) {
    return next(isAuthCookieEndpoint ? request.clone({ withCredentials: true }) : request);
  }

  const withBearer = (accessToken: string, markRetried = false) => {
    let context = request.context;
    if (markRetried) {
      context = new HttpContext();
      for (const key of request.context.keys()) context.set(key, request.context.get(key));
      context.set(RETRY_AFTER_REFRESH, true);
    }
    return request.clone({
      context,
      withCredentials: isAuthCookieEndpoint ? true : request.withCredentials,
      setHeaders: {
        Authorization: `Bearer ${accessToken}`,
        ...(authActivity.consumeUserActivity() ? { 'X-ERP-User-Activity': 'true' } : {})
      }
    });
  };

  if (authState.isAccessTokenExpiringSoon() && !request.context.get(RETRY_AFTER_REFRESH)) {
    return authService.refresh().pipe(
      switchMap(refreshed => next(withBearer(refreshed.accessToken, true))),
      catchError((refreshError: HttpErrorResponse) => {
        if (refreshError?.status === 401 || refreshError?.status === 403) {
          authService.clearLocalSession();
          authService.showSessionExpired('Your sign-in session has expired. Please sign in again to continue.');
        } else {
          // Keep the existing access token and UI during network/5xx outages.
          return next(withBearer(token, true));
        }
        return throwError(() => refreshError);
      })
    );
  }
  return next(withBearer(token));
};
