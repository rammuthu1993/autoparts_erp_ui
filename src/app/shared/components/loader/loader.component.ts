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
          <div class="brand-ring-loader" [class]="'brand-ring-loader ring-' + size" aria-hidden="true">
            <span class="brand-ring-track"></span>
            <span class="brand-ring-arc"></span>
            <span class="brand-ring-arc-secondary"></span>
            <div class="brand-icon-frame">
              <img
                class="brand-center-image"
                [src]="brandImageUrl || defaultBrandImageUrl"
                alt=""
              />
            </div>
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
      background: rgba(247, 248, 250, 0.84);
      backdrop-filter: blur(4px);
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
      gap: 16px;
      text-align: center;
    }

    .brand-ring-loader {
      position: relative;
      display: grid;
      place-items: center;
      width: 84px;
      height: 84px;
      border-radius: 50%;
      filter: drop-shadow(0 6px 18px rgba(15, 23, 42, 0.08));
    }

    .ring-xs { width: 44px; height: 44px; }
    .ring-sm { width: 58px; height: 58px; }
    .ring-md { width: 72px; height: 72px; }
    .ring-lg { width: 84px; height: 84px; }

    .brand-ring-track,
    .brand-ring-arc,
    .brand-ring-arc-secondary {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      pointer-events: none;
    }

    .brand-ring-track {
      border: 3px solid rgba(22, 119, 200, 0.14);
    }

    .brand-ring-arc {
      border: 3px solid transparent;
      border-top-color: var(--erp-primary, #1677c8);
      border-right-color: #0ea5e9;
      animation: erp-loader-spin 0.95s cubic-bezier(0.55, 0.25, 0.35, 0.75) infinite;
    }

    .brand-ring-arc-secondary {
      inset: 4px;
      border: 2px solid transparent;
      border-bottom-color: rgba(249, 115, 22, 0.85);
      animation: erp-loader-spin-reverse 1.6s linear infinite;
    }

    .brand-icon-frame {
      position: relative;
      z-index: 1;
      width: calc(100% - 16px);
      height: calc(100% - 16px);
      border-radius: 50%;
      padding: 3px;
      background: #ffffff;
      box-shadow:
        inset 0 0 0 1px rgba(15, 23, 42, 0.08),
        0 2px 8px rgba(15, 23, 42, 0.08);
      display: grid;
      place-items: center;
      overflow: hidden;
    }

    .brand-center-image {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      object-fit: cover;
      object-position: center;
      display: block;
    }

    .ring-xs .brand-ring-track,
    .ring-xs .brand-ring-arc { border-width: 2px; }
    .ring-xs .brand-ring-arc-secondary { inset: 3px; border-width: 1.5px; }
    .ring-xs .brand-icon-frame { width: calc(100% - 10px); height: calc(100% - 10px); padding: 2px; }

    .ring-sm .brand-ring-track,
    .ring-sm .brand-ring-arc { border-width: 2.5px; }
    .ring-sm .brand-icon-frame { width: calc(100% - 12px); height: calc(100% - 12px); padding: 2px; }

    .zoho-ring-badge {
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      border: 2.5px solid #e2e8f0;
      border-radius: 50%;
      background: transparent;
    }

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
      color: var(--erp-text-secondary, #475569);
      font-size: 13px;
      font-weight: 500;
      letter-spacing: 0.01em;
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

    @keyframes erp-loader-spin-reverse {
      to {
        transform: rotate(-360deg);
      }
    }

    @keyframes loader-fade-in {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @media (prefers-reduced-motion: reduce) {
      .brand-ring-arc,
      .brand-ring-arc-secondary,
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
  readonly defaultBrandImageUrl = './images/autoparts-erp-icon.jpg';

  @Input() variant: 'inline' | 'block' | 'init' | 'overlay' = 'inline';
  @Input() size: 'xs' | 'sm' | 'md' | 'lg' = 'lg';
  @Input() tone: 'primary' | 'light' = 'primary';
  @Input() label = '';
  @Input() brandImageUrl = '';
}
