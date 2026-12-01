import { ChangeDetectionStrategy, Component, Input, computed } from '@angular/core';

@Component({
  selector: 'app-skeleton',
  standalone: true,
  template: `
    @switch (variant) {
      @case ('dashboard') {
        <div class="sk-stack" role="status" aria-label="Loading dashboard">
          <div class="sk-kpi-grid">
            @for (item of kpiIndices; track item) {
              <div class="sk-card">
                <div class="sk-row">
                  <span class="sk-box sk-icon"></span>
                  <span class="sk-line sk-w-45"></span>
                </div>
                <span class="sk-line sk-h-lg sk-w-60"></span>
                <div class="sk-row sk-between sk-divider">
                  <span class="sk-line sk-w-35"></span>
                  <span class="sk-line sk-w-25"></span>
                </div>
              </div>
            }
          </div>
          <div class="sk-card sk-chart-card">
            <div class="sk-row sk-between">
              <span class="sk-line sk-h-md sk-w-30"></span>
              <span class="sk-line sk-h-md sk-w-25"></span>
            </div>
            <div class="sk-bars">
              @for (b of barIndices; track b) {
                <span class="sk-bar" [style.height.%]="35 + ((b * 19) % 55)"></span>
              }
            </div>
          </div>
        </div>
      }
      @case ('kpi-grid') {
        <div class="sk-kpi-grid" role="status" aria-label="Loading summary">
          @for (item of countIndices; track item) {
            <div class="sk-card">
              <span class="sk-line sk-w-45"></span>
              <span class="sk-line sk-h-lg sk-w-60"></span>
              <span class="sk-line sk-w-35"></span>
            </div>
          }
        </div>
      }
      @case ('cards') {
        <div class="sk-cards-grid" role="status" aria-label="Loading cards">
          @for (item of countIndices; track item) {
            <div class="sk-card">
              <div class="sk-row sk-between">
                <span class="sk-box sk-icon"></span>
                <span class="sk-line sk-w-25"></span>
              </div>
              <span class="sk-line sk-h-md sk-w-55"></span>
              <span class="sk-line sk-w-75"></span>
              <span class="sk-line sk-w-45"></span>
            </div>
          }
        </div>
      }
      @case ('table') {
        <div class="sk-table-card" role="status" aria-label="Loading table">
          <div class="sk-table-head">
            @for (col of colIndices; track col) {
              <span class="sk-line sk-h-sm"></span>
            }
          </div>
          @for (row of rowIndices; track row) {
            <div class="sk-table-row">
              @for (col of colIndices; track col) {
                <span class="sk-line" [class.sk-w-75]="col === 0" [class.sk-w-60]="col > 0"></span>
              }
            </div>
          }
        </div>
      }
      @case ('circle') {
        <span class="sk-box sk-circle" [style.width]="width" [style.height]="height" aria-hidden="true"></span>
      }
      @default {
        <span class="sk-line" [style.width]="width" [style.height]="height" aria-hidden="true"></span>
      }
    }
  `,
  styles: [`
    :host {
      display: block;
    }

    .sk-stack {
      display: grid;
      gap: 16px;
    }

    .sk-kpi-grid,
    .sk-cards-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
    }

    .sk-card {
      display: grid;
      gap: 12px;
      padding: 16px 18px;
      border: 1px solid var(--erp-border, #e5e7eb);
      border-radius: var(--erp-radius-md, 8px);
      background: var(--erp-surface, #ffffff);
    }

    .sk-chart-card {
      padding: 18px 20px;
    }

    .sk-bars {
      display: flex;
      align-items: flex-end;
      gap: 10px;
      height: 150px;
      padding-top: 12px;
      border-bottom: 1px solid var(--erp-border, #e5e7eb);
    }

    .sk-bar {
      flex: 1;
      border-radius: 4px 4px 0 0;
    }

    .sk-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .sk-between {
      justify-content: space-between;
    }

    .sk-divider {
      padding-top: 10px;
      border-top: 1px solid var(--erp-surface-hover, #f3f4f6);
    }

    .sk-table-card {
      overflow: hidden;
      border: 1px solid var(--erp-border, #e5e7eb);
      border-radius: var(--erp-radius-md, 8px);
      background: var(--erp-surface, #ffffff);
    }

    .sk-table-head,
    .sk-table-row {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      gap: 16px;
      padding: 12px 16px;
      align-items: center;
    }

    .sk-table-head {
      background: var(--erp-surface-subtle, #f9fafb);
      border-bottom: 1px solid var(--erp-border, #e5e7eb);
    }

    .sk-table-row {
      border-bottom: 1px solid var(--erp-surface-hover, #f3f4f6);
    }

    .sk-table-row:last-child {
      border-bottom: 0;
    }

    .sk-line,
    .sk-box,
    .sk-bar {
      display: block;
      border-radius: 5px;
      background: linear-gradient(90deg, #eef0f3 25%, #f7f8fa 50%, #eef0f3 75%);
      background-size: 200% 100%;
      animation: erp-shimmer 1.4s ease-in-out infinite;
    }

    .sk-line {
      height: 12px;
    }

    .sk-h-sm { height: 10px; }
    .sk-h-md { height: 16px; }
    .sk-h-lg { height: 26px; }

    .sk-w-25 { width: 25%; }
    .sk-w-30 { width: 30%; }
    .sk-w-35 { width: 35%; }
    .sk-w-45 { width: 45%; }
    .sk-w-55 { width: 55%; }
    .sk-w-60 { width: 60%; }
    .sk-w-75 { width: 75%; }

    .sk-icon {
      width: 32px;
      height: 32px;
      border-radius: 6px;
      flex-shrink: 0;
    }

    .sk-circle {
      border-radius: 50%;
    }

    @keyframes erp-shimmer {
      0% { background-position: 200% 0; }
      100% { background-position: -200% 0; }
    }

    @media (max-width: 960px) {
      .sk-kpi-grid,
      .sk-cards-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 560px) {
      .sk-kpi-grid,
      .sk-cards-grid {
        grid-template-columns: 1fr;
      }

      .sk-table-head,
      .sk-table-row {
        gap: 10px;
        padding: 10px 12px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .sk-line,
      .sk-box,
      .sk-bar {
        animation: none;
        background: #eef0f3;
      }
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SkeletonComponent {
  @Input() variant: 'line' | 'rect' | 'circle' | 'kpi-grid' | 'table' | 'cards' | 'dashboard' = 'line';
  @Input() rows = 6;
  @Input() columns = 5;
  @Input() count = 3;
  @Input() width = '100%';
  @Input() height = '12px';

  get kpiIndices(): number[] {
    return Array.from({ length: 6 }, (_, i) => i);
  }

  get barIndices(): number[] {
    return Array.from({ length: 12 }, (_, i) => i);
  }

  get rowIndices(): number[] {
    return Array.from({ length: this.rows }, (_, i) => i);
  }

  get colIndices(): number[] {
    return Array.from({ length: this.columns }, (_, i) => i);
  }

  get countIndices(): number[] {
    return Array.from({ length: this.count }, (_, i) => i);
  }
}
