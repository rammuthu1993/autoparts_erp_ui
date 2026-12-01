import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { AbstractControl } from '@angular/forms';

@Component({
  selector: 'app-validation-message',
  standalone: true,
  template: `
    @if (control && control.touched && control.invalid) {
      <small class="field-error" role="alert">
        {{ message }}
      </small>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppValidationMessageComponent {
  @Input({ required: true }) control!: AbstractControl | null;
  @Input() label = 'This field';
  @Input() requiredMessage = '';
  @Input() patternMessage = '';

  get message(): string {
    const control = this.control;
    if (!control) return '';
    if (control.hasError('required')) return this.requiredMessage || `${this.label} is required.`;
    if (control.hasError('email')) return 'Enter a valid email address.';
    if (control.hasError('min')) return `Value must be ${control.getError('min').min} or greater.`;
    if (control.hasError('max')) return `Value must not exceed ${control.getError('max').max}.`;
    if (control.hasError('minlength')) return `Minimum ${control.getError('minlength').requiredLength} characters required.`;
    if (control.hasError('maxlength')) return `Maximum ${control.getError('maxlength').requiredLength} characters allowed.`;
    if (control.hasError('pattern')) return this.patternMessage || `Invalid ${this.label.toLowerCase()} format.`;
    if (control.hasError('duplicateProduct')) return 'Duplicate products are not allowed.';
    if (control.hasError('insufficientStock')) return 'Requested quantity exceeds available stock.';
    if (control.hasError('exceedsLineValue')) return 'Discount cannot exceed the line amount.';
    return `Please enter a valid ${this.label.toLowerCase()}.`;
  }
}
