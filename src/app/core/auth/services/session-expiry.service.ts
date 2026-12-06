import { Injectable, signal } from '@angular/core';

export interface SessionExpiryNotice {
  title: string;
  message: string;
  returnUrl: string;
}

/**
 * Global, de-duplicated session-expiry notice.
 * The current route is deliberately not changed until the user chooses
 * to sign in, so an in-progress billing screen is not destroyed unexpectedly.
 */
@Injectable({ providedIn: 'root' })
export class SessionExpiryService {
  readonly notice = signal<SessionExpiryNotice | null>(null);

  show(returnUrl: string, message = 'Your sign-in session has expired. Your current screen will remain open, but protected actions cannot be completed until you sign in again.'): void {
    if (this.notice()) return;
    this.notice.set({
      title: 'Session expired',
      message: `${message} If you have an unsaved bill, note or save its details before leaving this screen.`
        .trim(),
      returnUrl: returnUrl || '/'
    });
  }

  dismiss(): void {
    this.notice.set(null);
  }

  consume(): SessionExpiryNotice | null {
    const current = this.notice();
    this.notice.set(null);
    return current;
  }
}
