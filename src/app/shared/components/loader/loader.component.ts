import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

@Component({
  selector: 'app-loader',
  standalone: true,
  template: `
    @if (variant === 'init' || variant === 'overlay') {
      <div
        class="ring-overlay"
        [class.is-init]="variant === 'init'"
        role="status"
        aria-live="polite"
        [attr.aria-label]="label || 'Preparing your workspace...'"
      >
        <div class="ring-stack">
          @if (brandImageUrl) {
            <img class="brand-image" [src]="brandImageUrl" alt="" />
          }

          <!-- Previous orbiting-dot loader (commented out per request)
          <div class="orbit-loader" [class]="'orbit-loader orbit-' + size" aria-hidden="true">
            <svg viewBox="0 0 64 64" class="orbit-svg">
              <circle class="orbit-ring" cx="32" cy="32" r="24" />
              <circle class="orbit-dot-cutout" cx="49" cy="15" r="7.5" />
              <circle class="orbit-dot" cx="49" cy="15" r="4.8" />
            </svg>
          </div>
          -->

          <div class="zoho-ring-badge" [class]="'zoho-ring-badge badge-' + size" aria-hidden="true">
            <span class="zoho-ring-spinner"></span>
          </div>

          @if (label) {
            <p class="ring-label">{{ label }}</p>
          }
        </div>
      </div>
    } @else if (variant === 'block') {
      <div class="block-loader" role="status" aria-live="polite">
        <div class="zoho-ring-badge badge-sm" aria-hidden="true">
          <span class="zoho-ring-spinner"></span>
        </div>
        @if (label) {
          <span class="block-label">{{ label }}</span>
        }
      </div>
    } @else {
      <span
        class="inline-loader"
        role="status"
        aria-live="polite"
        [attr.aria-label]="label || 'Loading'"
      >
        <span [class]="'spinner spinner-' + size + ' spinner-' + tone" aria-hidden="true"></span>
        @if (label) {
          <span>{{ label }}</span>
        }
      </span>
    }
  `,
  styles: [`
    :host {
      display: contents;
    }

    .ring-overlay {
      position: fixed;
      inset: 0;
      z-index: 2500;
      display: grid;
      place-items: center;
      background: rgba(247, 248, 250, 0.88);
      backdrop-filter: blur(2px);
      animation: loader-fade-in 140ms ease-out;
    }

    .ring-overlay.is-init {
      background: var(--erp-bg, #f7f8fa);
      backdrop-filter: none;
    }

    .ring-stack {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
      text-align: center;
    }

    .brand-image {
      max-height: 40px;
      width: auto;
      object-fit: contain;
    }

    .zoho-ring-badge {
      display: grid;
      place-items: center;
      width: 56px;
      height: 56px;
      border: 3px solid #e2e8f0;
      border-radius: 50%;
      background: transparent;
    }

    .badge-xs { width: 30px; height: 30px; border-width: 2px; }
    .badge-sm { width: 40px; height: 40px; border-width: 2.5px; }
    .badge-md { width: 48px; height: 48px; border-width: 3px; }
    .badge-lg { width: 56px; height: 56px; border-width: 3px; }

    .zoho-ring-spinner {
      width: 46%;
      height: 46%;
      border: 2.5px solid #cfe2f7;
      border-top-color: var(--erp-primary, #1677c8);
      border-right-color: var(--erp-primary, #1677c8);
      border-radius: 50%;
      animation: erp-loader-spin 0.75s linear infinite;
    }

    .ring-label {
      margin: 0;
      color: var(--erp-text-secondary, #6b7280);
      font-size: 13px;
      font-weight: 400;
    }

    /* Previous orbiting-dot loader styles (commented out per request)
    .orbit-loader { display: grid; place-items: center; width: 56px; height: 56px; }
    .orbit-svg { width: 100%; height: 100%; animation: erp-loader-spin 1s linear infinite; transform-origin: center; }
    .orbit-ring { fill: none; stroke: #0f172a; stroke-width: 6.5; }
    .orbit-dot-cutout { fill: var(--erp-bg, #f7f8fa); }
    .orbit-dot { fill: #00b89f; }
    */

    .block-loader {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 32px 16px;
      color: var(--erp-text-secondary, #6b7280);
      font-size: 13px;
    }

    .inline-loader {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      vertical-align: middle;
    }

    .spinner {
      display: inline-block;
      border-radius: 50%;
      border-style: solid;
      flex-shrink: 0;
      animation: erp-loader-spin 0.7s linear infinite;
    }

    .spinner-xs { width: 13px; height: 13px; border-width: 1.75px; }
    .spinner-sm { width: 15px; height: 15px; border-width: 2px; }
    .spinner-md { width: 20px; height: 20px; border-width: 2px; }
    .spinner-lg { width: 26px; height: 26px; border-width: 2.5px; }

    .spinner-primary {
      border-color: #dbeafe;
      border-top-color: var(--erp-primary, #1677c8);
    }

    .spinner-light {
      border-color: rgba(255, 255, 255, 0.35);
      border-top-color: #ffffff;
    }

    @keyframes erp-loader-spin {
      to {
        transform: rotate(360deg);
      }
    }

    @keyframes loader-fade-in {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @media (prefers-reduced-motion: reduce) {
      .zoho-ring-spinner,
      .spinner {
        animation: none;
      }

      .ring-overlay {
        animation: none;
      }
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LoaderComponent {
  @Input() variant: 'inline' | 'block' | 'init' | 'overlay' = 'inline';
  @Input() size: 'xs' | 'sm' | 'md' | 'lg' = 'lg';
  @Input() tone: 'primary' | 'light' = 'primary';
  @Input() label = '';
  @Input() brandImageUrl = '';
}
