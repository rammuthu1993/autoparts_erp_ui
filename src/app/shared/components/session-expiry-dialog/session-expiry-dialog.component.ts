import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { SessionExpiryService } from '../../../core/auth/services/session-expiry.service';

@Component({
  selector: 'app-session-expiry-dialog',
  standalone: true,
  templateUrl: './session-expiry-dialog.component.html',
  styleUrl: './session-expiry-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SessionExpiryDialogComponent {
  readonly sessionExpiry = inject(SessionExpiryService);
  private readonly router = inject(Router);

  readonly isLoginPage = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => this.isAuthLoginUrl(event.urlAfterRedirects)),
      startWith(this.isAuthLoginUrl(this.router.url))
    ),
    { initialValue: this.isAuthLoginUrl(this.router.url) }
  );

  stayOnPage(): void {
    this.sessionExpiry.dismiss();
  }

  dismiss(): void {
    this.sessionExpiry.dismiss();
  }

  goToSignIn(): void {
    const notice = this.sessionExpiry.consume();
    const returnUrl = notice?.returnUrl;
    void this.router.navigate(['/auth/login'], {
      queryParams: returnUrl && returnUrl !== '/' ? { returnUrl } : undefined
    });
  }

  private isAuthLoginUrl(url: string): boolean {
    const path = url.split('?')[0].split('#')[0];
    return path === '/auth' || path.startsWith('/auth/login');
  }
}
