import { inject } from '@angular/core';
import { HttpInterceptorFn } from '@angular/common/http';

import { AuthStateService } from '../../auth/services/auth-state.service';
import { API_BASE_URL } from '../api/api-config';

const PUBLIC_AUTH_PATHS = [
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/forgot-password/',
  '/api/v1/auth/verify-email/confirm'
];

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const authState = inject(AuthStateService);

  const apiOrigin = new URL(API_BASE_URL).origin;
  const requestUrl = new URL(request.url, API_BASE_URL);

  if (requestUrl.origin !== apiOrigin) {
    return next(request);
  }

  const isAuthCookieEndpoint = requestUrl.pathname.startsWith('/api/v1/auth/');
  const isPublicAuthRequest = PUBLIC_AUTH_PATHS.some(path => requestUrl.pathname.startsWith(path));

  const token = authState.getAccessToken();
  if (!token || isPublicAuthRequest) {
    return next(isAuthCookieEndpoint ? request.clone({ withCredentials: true }) : request);
  }

  const authenticatedRequest = request.clone({
    withCredentials: isAuthCookieEndpoint ? true : request.withCredentials,
    setHeaders: {
      Authorization: `Bearer ${token}`
    }
  });

  return next(authenticatedRequest);
};
