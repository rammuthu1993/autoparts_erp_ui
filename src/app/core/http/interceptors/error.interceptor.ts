import { inject } from '@angular/core';
import { HttpContext, HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../../auth/services/auth.service';
import { AuthStateService } from '../../auth/services/auth-state.service';
import { ToastService } from '../../notifications/toast.service';

export const SKIP_AUTH_ERROR_HANDLING = new HttpContextToken<boolean>(() => false);
export const RETRY_AFTER_REFRESH = new HttpContextToken<boolean>(() => false);

const EXCLUDED_REFRESH_PATHS = [
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/forgot-password/',
  '/api/v1/auth/verify-email/confirm'
];

function errorMessage(error: HttpErrorResponse): string {
  if (error.status === 0) return 'Unable to reach the server. Check that the ERP backend is running.';
  const body = error.error as { message?: unknown; detail?: unknown; title?: unknown } | string | null;
  if (typeof body === 'string' && body.trim()) return body;
  if (body && typeof body === 'object') {
    if (typeof body.message === 'string' && body.message.trim()) return body.message;
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail;
    if (typeof body.title === 'string' && body.title.trim()) return body.title;
  }
  if (error.status === 400) return 'Please check the submitted information and try again.';
  if (error.status === 403) return 'You do not have permission to perform this action.';
  if (error.status === 404) return 'The requested record could not be found.';
  if (error.status >= 500) return 'The server could not complete the request. Please try again.';
  return error.message || 'The request could not be completed.';
}

export const errorInterceptor: HttpInterceptorFn = (request, next) => {
  const authService = inject(AuthService);
  const authState = inject(AuthStateService);
  const toast = inject(ToastService);
  const router = inject(Router);

  const isExcludedAuthRequest = EXCLUDED_REFRESH_PATHS.some(path => request.url.includes(path));
  const skipAuthHandling = request.context.get(SKIP_AUTH_ERROR_HANDLING);
  const alreadyRetried = request.context.get(RETRY_AFTER_REFRESH);

  return next(request).pipe(
    catchError((error: HttpErrorResponse) => {
      if (skipAuthHandling) {
        return throwError(() => error);
      }

      // A 403 is an expected authorization outcome for role-based UI. Never
      // turn it into a global toast; feature components decide whether to hide
      // the protected section. Backend authorization remains authoritative.
      if (error.status === 403) {
        return throwError(() => error);
      }

      if (error.status === 401 && !isExcludedAuthRequest && !alreadyRetried) {
        return authService.refresh().pipe(
          switchMap(refreshed => {
            const retriedContext = new HttpContext();
            for (const key of request.context.keys()) {
              retriedContext.set(key, request.context.get(key));
            }
            retriedContext.set(RETRY_AFTER_REFRESH, true);
            const retriedRequest = request.clone({
              context: retriedContext,
              setHeaders: {
                Authorization: `Bearer ${refreshed.accessToken}`
              }
            });
            return next(retriedRequest);
          }),
          catchError((refreshError: HttpErrorResponse) => {
            if (refreshError?.status === 401 || refreshError?.status === 403) {
              authState.clearSession();
              toast.error('Your session has expired. Please sign in again.', 'Session expired');
              const currentUrl = router.url;
              if (!currentUrl.startsWith('/auth/login')) {
                void router.navigate(['/auth/login'], {
                  queryParams: currentUrl && currentUrl !== '/' ? { returnUrl: currentUrl } : undefined
                });
              }
            } else {
              toast.error(errorMessage(refreshError), 'Request failed');
            }
            return throwError(() => refreshError);
          })
        );
      }

      if (error.status === 401 && !isExcludedAuthRequest) {
        authState.clearSession();
        toast.error('Your session has expired. Please sign in again.', 'Session expired');
        const currentUrl = router.url;
        if (!currentUrl.startsWith('/auth/login')) {
          void router.navigate(['/auth/login'], {
            queryParams: currentUrl && currentUrl !== '/' ? { returnUrl: currentUrl } : undefined
          });
        }
      } else if (!isExcludedAuthRequest) {
        toast.error(errorMessage(error), 'Request failed');
      }
      return throwError(() => error);
    })
  );
};
