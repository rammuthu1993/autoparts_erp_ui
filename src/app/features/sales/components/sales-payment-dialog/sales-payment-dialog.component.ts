import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { SalesPageComponent } from '../../pages/sales-page/sales-page.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';

/**
 * Modal view child for SalesPageComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-sales-payment-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppFormValidationDirective],
  templateUrl: './sales-payment-dialog.component.html',
  styleUrl: '../../pages/sales-page/sales-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesPaymentDialogComponent {
  @Input({ required: true }) vm!: SalesPageComponent;
  @Input({ required: true }) sale!: any;
}
