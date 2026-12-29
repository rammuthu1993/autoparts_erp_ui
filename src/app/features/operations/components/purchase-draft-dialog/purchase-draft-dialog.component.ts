import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { PurchaseEntryComponent } from '../../pages/purchase-entry/purchase-entry.component';
import { AppSearchableSelectComponent } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';

/**
 * Modal view child for PurchaseEntryComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-purchase-draft-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppSearchableSelectComponent, AppFormValidationDirective],
  templateUrl: './purchase-draft-dialog.component.html',
  styleUrls: ['../../styles/operations-shared.scss', './purchase-draft-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseDraftDialogComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  @Input({ required: true }) vm!: PurchaseEntryComponent;

  barcodeInput = '';
  scanBarcode(): void {
    const code = this.barcodeInput.trim();
    if (!code) return;
    this.vm.scanPurchaseProductBarcode(code);
    this.barcodeInput = '';
  }

  @HostListener('window:keydown', ['$event'])
  handlePurchaseShortcut(event: KeyboardEvent): void {
    if (!this.vm?.purchaseEntryPage()) return;

    if (event.key === 'F2') {
      event.preventDefault();
      event.stopPropagation();
      this.focusProductSearch();
      return;
    }

    if (event.key === 'F4') {
      event.preventDefault();
      event.stopPropagation();
      this.focusActiveQuantity();
      return;
    }

    if (event.key === 'F8') {
      event.preventDefault();
      event.stopPropagation();
      this.focusPurchaseInvoiceOrPrice();
      return;
    }

    if (event.key === 'Escape') {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (this.vm.pendingBillConfirm()) {
        this.vm.cancelPendingBill();
        return;
      }
      this.vm.closePurchaseForm();
      return;
    }

    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      if (this.vm.saving() || this.vm.pendingBillConfirm()) return;
      event.preventDefault();
      event.stopPropagation();
      this.vm.createPurchase();
    }
  }

  focusProductSearch(): void {
    const root = this.host.nativeElement;
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.billing-items-table tbody tr'));
    const emptyRow = rows.find(row => !row.classList.contains('is-active-row'));
    const targetRow = emptyRow ?? rows[rows.length - 1];
    const input = targetRow?.querySelector<HTMLInputElement>('td.col-product input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  focusActiveQuantity(): void {
    const root = this.host.nativeElement;
    const activeRows = Array.from(root.querySelectorAll<HTMLElement>('.billing-items-table tbody tr.is-active-row'));
    const allRows = Array.from(root.querySelectorAll<HTMLElement>('.billing-items-table tbody tr'));
    const targetRow = activeRows[activeRows.length - 1] ?? allRows[0];
    const input = targetRow?.querySelector<HTMLInputElement>('td.col-qty input');
    if (input) {
      input.focus();
      input.select();
    }
  }

  focusPurchaseInvoiceOrPrice(): void {
    const root = this.host.nativeElement;
    const activeRows = Array.from(root.querySelectorAll<HTMLElement>('.billing-items-table tbody tr.is-active-row'));
    const targetRow = activeRows[activeRows.length - 1];
    const priceInput = targetRow?.querySelector<HTMLInputElement>('td.col-price input');
    if (priceInput) {
      priceInput.focus();
      priceInput.select();
      return;
    }
    const invoiceInput = root.querySelector<HTMLInputElement>('input[formControlName="supplierInvoiceNo"]');
    invoiceInput?.focus();
    invoiceInput?.select();
  }

  readonly supplierValue = (supplier: any) => supplier?.id ?? null;
  readonly supplierDisplay = (supplier: any) => supplier?.supplierName || '';

  readonly purchaseProductValue = (product: any) => product?.id ?? null;
  readonly purchaseProductDisplay = (product: any) => product?.name || '';
  readonly purchaseProductInlineDetail = (product: any) => product?.partNo || '';
  readonly purchaseProductDetail = (product: any) => product?.productCode || '';
  readonly purchaseProductMeta = (product: any) =>
    `Stock ${product?.qty ?? 0} ${product?.unit || 'units'} · ₹${Number(product?.purchasePrice ?? 0).toLocaleString('en-IN')}`;
}
