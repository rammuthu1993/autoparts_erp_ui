import { Component, DestroyRef, inject, signal } from '@angular/core';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { LoadingService } from './core/loading/loading.service';
import { LoaderComponent } from './shared/components/loader/loader.component';
import { ToastComponent } from './shared/components/toast/toast.component';
import { SessionExpiryDialogComponent } from './shared/components/session-expiry-dialog/session-expiry-dialog.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastComponent, SessionExpiryDialogComponent, LoaderComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  readonly loading = inject(LoadingService);
  readonly navigating = signal(false);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private navTimer: ReturnType<typeof setTimeout> | null = null;
  private navStartedAt = 0;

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
