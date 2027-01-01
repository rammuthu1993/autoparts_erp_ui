import { inject } from '@angular/core';
import { HttpContext, HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../../auth/services/auth.service';
import { ToastService } from '../../notifications/toast.service';
import {
  resolveBackendErrorMessage,
  resolveBackendErrorTitle,
  resolveUserErrorMessage
} from '../utils/api-error.util';

export const SKIP_AUTH_ERROR_HANDLING = new HttpContextToken<boolean>(() => false);
export const SKIP_GLOBAL_ERROR_TOAST = new HttpContextToken<boolean>(() => false);
export const RETRY_AFTER_REFRESH = new HttpContextToken<boolean>(() => false);

const EXCLUDED_REFRESH_PATHS = [
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/forgot-password/',
  '/api/v1/auth/verify-email/confirm'
];

export const errorInterceptor: HttpInterceptorFn = (request, next) => {
  const authService = inject(AuthService);
  const toast = inject(ToastService);

  const isExcludedAuthRequest = EXCLUDED_REFRESH_PATHS.some(path => request.url.includes(path));
  const skipAuthHandling = request.context.get(SKIP_AUTH_ERROR_HANDLING);
  const skipGlobalToast = request.context.get(SKIP_GLOBAL_ERROR_TOAST);
  const alreadyRetried = request.context.get(RETRY_AFTER_REFRESH);

  return next(request).pipe(
    catchError((error: unknown) => {
      if (skipAuthHandling) {
        return throwError(() => error);
      }

      const status = error instanceof HttpErrorResponse ? error.status : -1;

      // A 403 is an expected authorization outcome for role-based UI. Never
      // turn it into a global toast; feature components decide whether to hide
      // the protected section. Backend authorization remains authoritative.
      if (status === 403) {
        return throwError(() => error);
      }

      if (status === 401 && !isExcludedAuthRequest && !alreadyRetried) {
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
          catchError((refreshError: unknown) => {
            const refreshStatus = refreshError instanceof HttpErrorResponse ? refreshError.status : -1;
            if (refreshStatus === 401 || refreshStatus === 403) {
              authService.clearLocalSession();
              authService.showSessionExpired(resolveBackendErrorMessage(refreshError) ?? '');
            } else if (!skipGlobalToast) {
              toast.error(resolveUserErrorMessage(refreshError), resolveBackendErrorTitle(refreshError));
            }
            return throwError(() => refreshError);
          })
        );
      }

      if (status === 401 && !isExcludedAuthRequest) {
        authService.clearLocalSession();
        authService.showSessionExpired(resolveBackendErrorMessage(error) ?? '');
      } else if (!isExcludedAuthRequest && !skipGlobalToast) {
        toast.error(resolveUserErrorMessage(error), resolveBackendErrorTitle(error));
      }
      return throwError(() => error);
    })
  );
};
