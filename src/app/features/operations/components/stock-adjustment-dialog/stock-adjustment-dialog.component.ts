import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { OperationsPageComponent } from '../../pages/operations-page/operations-page.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';

/**
 * Modal view child for OperationsPageComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-stock-adjustment-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppFormValidationDirective, AppSearchableSelectComponent],
  templateUrl: './stock-adjustment-dialog.component.html',
  styleUrl: '../../pages/operations-page/operations-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockAdjustmentDialogComponent {
  @Input({ required: true }) vm!: OperationsPageComponent;
  @Input() stock: any | null = null;

  readonly stockValue = (p: any): string => p?.productUuid ?? '';
  readonly stockDisplay = (p: any): string => p ? `${p.productCode} · ${p.productName}` : '';
  readonly stockDetail = (p: any): string => p ? `Available: ${p.quantity} ${p.unit || 'units'}` : '';
  readonly stockMeta = (p: any): string => p?.partNo ? `Part No: ${p.partNo}` : '';
}
