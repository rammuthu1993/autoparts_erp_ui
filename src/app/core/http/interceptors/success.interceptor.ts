import { inject } from '@angular/core';
import { HttpContextToken, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { tap } from 'rxjs';
import { ToastService } from '../../notifications/toast.service';
import { extractSuccessMessage, extractSuccessTitle } from '../utils/api-error.util';

export const SKIP_GLOBAL_SUCCESS_TOAST = new HttpContextToken<boolean>(() => false);

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXCLUDED_SUCCESS_PATHS = [
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/ai/chat'
];

export const successInterceptor: HttpInterceptorFn = (request, next) => {
  const toast = inject(ToastService);

  if (
    !MUTATING_METHODS.has(request.method.toUpperCase()) ||
    request.context.get(SKIP_GLOBAL_SUCCESS_TOAST) ||
    EXCLUDED_SUCCESS_PATHS.some(path => request.url.includes(path))
  ) {
    return next(request);
  }

  return next(request).pipe(
    tap(event => {
      if (event instanceof HttpResponse) {
        const message = extractSuccessMessage(event);
        if (message) {
          toast.success(message, extractSuccessTitle(event));
        }
      }
    })
  );
};
