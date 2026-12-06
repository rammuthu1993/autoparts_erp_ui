import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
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

  stayOnPage(): void {
    this.sessionExpiry.dismiss();
  }

  goToSignIn(): void {
    const notice = this.sessionExpiry.consume();
    const returnUrl = notice?.returnUrl;
    void this.router.navigate(['/auth/login'], {
      queryParams: returnUrl && returnUrl !== '/' ? { returnUrl } : undefined
    });
  }
}
