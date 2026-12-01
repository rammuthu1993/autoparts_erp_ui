import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthStateService } from '../services/auth-state.service';

function safeReturnUrl(candidate: string | null | undefined): string {
  if (!candidate || !candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/auth/')) {
    return '/dashboard';
  }
  return candidate;
}

export const guestGuard: CanActivateFn = route => {
  const authState = inject(AuthStateService);
  const router = inject(Router);

  if (!authState.isAuthenticated()) {
    return true;
  }

  const target = safeReturnUrl(route?.queryParamMap?.get('returnUrl'));
  return router.parseUrl(target);
};
