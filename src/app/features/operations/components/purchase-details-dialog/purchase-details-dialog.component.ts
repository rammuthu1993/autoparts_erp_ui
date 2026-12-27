import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { PurchasesComponent } from '../../pages/purchases/purchases.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';

/**
 * Modal view child for PurchasesComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-purchase-details-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppFormValidationDirective],
  templateUrl: './purchase-details-dialog.component.html',
  styleUrl: '../../styles/operations-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseDetailsDialogComponent {
  @Input({ required: true }) vm!: PurchasesComponent;
  @Input({ required: true }) purchase!: any;
}
