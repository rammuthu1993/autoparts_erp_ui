import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { BillingFocusService } from './billing-focus.service';

export interface BillingFocusDeactivatable {
  canDeactivateBilling?: () => boolean | Promise<boolean>;
}

/**
 * Prevents accidental navigation away from an active Sales Billing session
 * with unsaved changes while respecting intentional saves and cancellations.
 */
export const billingFocusLeaveGuard: CanDeactivateFn<BillingFocusDeactivatable> = component => {
  const billingFocus = inject(BillingFocusService);
  if (!billingFocus.isActive()) {
    return true;
  }
  if (billingFocus.consumeAllowNextNavigation()) {
    return true;
  }
  if (billingFocus.isPopstateNavigation()) {
    return false;
  }
  if (typeof component?.canDeactivateBilling === 'function') {
    return component.canDeactivateBilling();
  }
  return billingFocus.requestLeave();
};
