import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-access-denied',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="denied">
      <div class="code">403</div>
      <h1>Access restricted</h1>
      <p>Your account does not have permission to open this page.</p>
      <a routerLink="/dashboard">Return to dashboard</a>
    </section>
  `,
  styles: [`
    .denied{min-height:55vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:var(--erp-text-primary)}
    .code{font-size:56px;font-weight:700;color:var(--erp-border-strong);letter-spacing:-0.04em}
    h1{margin:4px 0 6px;font-size:22px;font-weight:700}p{color:var(--erp-text-secondary);font-size:13px}
    a{margin-top:12px;padding:8px 16px;border-radius:var(--erp-radius-sm);background:var(--erp-primary);color:#fff;font-size:13px;font-weight:600;text-decoration:none}
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AccessDeniedComponent {}
