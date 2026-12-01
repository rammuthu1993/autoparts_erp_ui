import { Directive, ElementRef, HostListener, inject } from '@angular/core';

@Directive({
  selector: 'form[appFormValidation]',
  standalone: true
})
export class AppFormValidationDirective {
  private readonly elementRef = inject(ElementRef<HTMLElement>);

  @HostListener('submit')
  onSubmit(): void {
    queueMicrotask(() => {
      const invalidControl = this.elementRef.nativeElement.querySelector(
        'input.ng-invalid.ng-touched, select.ng-invalid.ng-touched, textarea.ng-invalid.ng-touched, app-searchable-select.ng-invalid.ng-touched, [aria-invalid="true"], .invalid'
      ) as HTMLElement | null;
      invalidControl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      invalidControl?.focus();
    });
  }
}
