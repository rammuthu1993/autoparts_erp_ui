import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { OperationsPageComponent } from '../../pages/operations-page/operations-page.component';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';

/**
 * Modal view child for OperationsPageComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-purchase-draft-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppSearchableSelectComponent, AppFormValidationDirective],
  templateUrl: './purchase-draft-dialog.component.html',
  styleUrls: ['../../pages/operations-page/operations-page.component.scss', './purchase-draft-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseDraftDialogComponent {
  @Input({ required: true }) vm!: OperationsPageComponent;

  barcodeInput = '';
  scanBarcode(): void {
    const code = this.barcodeInput.trim();
    if (!code) return;
    this.vm.scanPurchaseProductBarcode(code);
    this.barcodeInput = '';
  }

  readonly supplierValue = (supplier: any) => supplier?.id ?? null;
  readonly supplierDisplay = (supplier: any) => supplier?.supplierName || '';

  readonly purchaseProductValue = (product: any) => product?.id ?? null;
  readonly purchaseProductDisplay = (product: any) => product?.name || '';
  readonly purchaseProductDetail = (product: any) => [product?.productCode, product?.partNo].filter(Boolean).join(' · ');
  readonly purchaseProductMeta = (product: any) =>
    `Stock ${product?.qty ?? 0} ${product?.unit || 'units'} · ₹${Number(product?.purchasePrice ?? 0).toLocaleString('en-IN')}`;
}
