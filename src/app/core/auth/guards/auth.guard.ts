import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthStateService } from '../services/auth-state.service';

export const authGuard: CanActivateFn = (_route, state) => {
  const authState = inject(AuthStateService);
  const router = inject(Router);

  if (authState.isAuthenticated()) {
    return true;
  }

  const returnUrl = state?.url;
  return router.createUrlTree(['/auth/login'], {
    queryParams: returnUrl && returnUrl !== '/' && !returnUrl.startsWith('/auth/')
      ? { returnUrl }
      : undefined
  });
};
