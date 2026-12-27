import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { CashRegisterComponent } from '../../pages/cash-register/cash-register.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';

/**
 * Modal view child for CashRegisterComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-open-session-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppFormValidationDirective],
  templateUrl: './open-session-dialog.component.html',
  styleUrl: '../../styles/operations-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpenSessionDialogComponent {
  @Input({ required: true }) vm!: CashRegisterComponent;
  @Input({ required: true }) register!: any;
}
