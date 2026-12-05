import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { SalesPageComponent } from '../../pages/sales-page/sales-page.component';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { AppValidationMessageComponent } from '../../../../shared/components/app-validation-message/app-validation-message.component';

/**
 * Modal view child for SalesPageComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-sales-create-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppSearchableSelectComponent, AppFormValidationDirective, AppValidationMessageComponent],
  templateUrl: './sales-create-dialog.component.html',
  styleUrls: ['../../pages/sales-page/sales-page.component.scss', './sales-create-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesCreateDialogComponent {
  @Input({ required: true }) vm!: SalesPageComponent;

  barcodeInput = '';
  scanBarcode(): void {
    const code = this.barcodeInput.trim();
    if (!code) return;
    this.vm.scanProductBarcode(code);
    this.barcodeInput = '';
  }

  readonly customerValue = (customer: any) => customer?.uuid ?? null;
  readonly customerDisplay = (customer: any) => customer?.customerName || 'Walk-in customer';
  readonly customerDetail = (customer: any) => [customer?.customerCode, customer?.phone].filter(Boolean).join(' · ');
  readonly customerMeta = () => '';
  readonly walkInCustomerOption = { uuid: '', customerName: 'Walk-in customer', customerCode: 'WALK-IN', phone: '' };

  customerOptions(): any[] {
    return [this.walkInCustomerOption, ...(this.vm.customers() ?? [])];
  }

  readonly productValue = (product: any) => product?.uuid ?? null;
  readonly productDisplay = (product: any) => product?.name || '';
  readonly productDetail = (product: any) => [product?.productCode, product?.partNo].filter(Boolean).join(' · ');
  readonly productMeta = (product: any) =>
    `Stock ${this.vm.availableQuantity(product?.uuid) ?? '—'} ${product?.unit || 'units'} · ₹${Number(product?.sellingPrice ?? 0).toLocaleString('en-IN')} · GST ${product?.gstRate ?? 'N/A'}%`;
}
