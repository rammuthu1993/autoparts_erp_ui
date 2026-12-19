import { Component, DestroyRef, HostListener, inject, signal } from '@angular/core';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { LoadingService } from './core/loading/loading.service';
import { BillingFocusService } from './core/billing/billing-focus.service';
import { LoaderComponent } from './shared/components/loader/loader.component';
import { ToastComponent } from './shared/components/toast/toast.component';
import { SessionExpiryDialogComponent } from './shared/components/session-expiry-dialog/session-expiry-dialog.component';
import { AuthActivityService } from './core/auth/services/auth-activity.service';
import { SessionExpiryService } from './core/auth/services/session-expiry.service';
import { SessionActivityReporterService } from './core/auth/services/session-activity-reporter.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastComponent, SessionExpiryDialogComponent, LoaderComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  readonly loading = inject(LoadingService);
  readonly billingFocus = inject(BillingFocusService);
  readonly navigating = signal(false);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authActivity = inject(AuthActivityService);
  private readonly sessionExpiry = inject(SessionExpiryService);
  private readonly sessionActivityReporter = inject(SessionActivityReporterService);
  private navTimer: ReturnType<typeof setTimeout> | null = null;
  private navStartedAt = 0;

  @HostListener('document:pointerdown')
  @HostListener('document:keydown')
  @HostListener('document:touchstart')
  @HostListener('document:click')
  onUserActivity(): void {
    this.authActivity.markUserActivity();
    this.sessionExpiry.markUserActivity();
    this.sessionActivityReporter.reportUserActivity();
  }

  constructor() {
    this.router.events.pipe(
      filter(
        event =>
          event instanceof NavigationStart ||
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError
      )
    ).subscribe(event => {
      if (event instanceof NavigationStart) {
        if (this.navTimer) {
          clearTimeout(this.navTimer);
          this.navTimer = null;
        }
        this.navStartedAt = Date.now();
        this.navigating.set(true);
        return;
      }

      this.loading.finishInitialization();
      const elapsed = Date.now() - this.navStartedAt;
      const remaining = Math.max(0, 280 - elapsed);
      this.navTimer = setTimeout(() => {
        this.navigating.set(false);
        this.navTimer = null;
      }, remaining);
    });

    const fallbackTimer = setTimeout(() => {
      this.loading.finishInitialization();
    }, 300);

    this.destroyRef.onDestroy(() => {
      clearTimeout(fallbackTimer);
      if (this.navTimer) {
        clearTimeout(this.navTimer);
      }
    });
  }
}
