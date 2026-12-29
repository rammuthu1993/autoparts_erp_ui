import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { SalesPageComponent } from '../../pages/sales-page/sales-page.component';
import { AppSearchableSelectComponent, SearchableSubOption } from '../../../../shared/components/app-searchable-select/app-searchable-select.component';
import { AppFormValidationDirective } from '../../../../shared/directives/app-form-validation.directive';
import { AppTooltipDirective } from '../../../../shared/directives/app-tooltip.directive';
import { AppValidationMessageComponent } from '../../../../shared/components/app-validation-message/app-validation-message.component';

/**
 * Modal view child for SalesPageComponent. The parent owns data loading, permissions, API calls,
 * and modal visibility; this component owns the modal's HTML template.
 */
@Component({
  selector: 'app-sales-create-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, AppSearchableSelectComponent, AppFormValidationDirective, AppTooltipDirective, AppValidationMessageComponent],
  templateUrl: './sales-create-dialog.component.html',
  styleUrls: ['../../pages/sales-page/sales-page.component.scss', './sales-create-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesCreateDialogComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  @Input({ required: true }) vm!: SalesPageComponent;

  barcodeInput = '';
  scanBarcode(): void {
    const code = this.barcodeInput.trim();
    if (!code) return;
    this.vm.scanProductBarcode(code);
    this.barcodeInput = '';
  }

  @HostListener('window:keydown', ['$event'])
  handleBillingShortcut(event: KeyboardEvent): void {
    if (!this.vm?.isBillingPage()) return;

    if (event.key === 'F2') {
      event.preventDefault();
      this.focusProductSearch();
      return;
    }

    if (event.key === 'F4') {
      event.preventDefault();
      this.focusActiveQuantity();
      return;
    }

    if (event.key === 'F8') {
      event.preventDefault();
      this.focusPaymentSection();
      return;
    }

    if (event.key === 'Escape') {
      // Leave Escape untouched if an autocomplete dropdown or confirmation modal already consumed it.
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (this.vm.pendingBillConfirm()) {
        this.vm.cancelPendingBill();
        return;
      }
      if (this.vm.printFormatSale()) {
        this.vm.printFormatSale.set(null);
        return;
      }
      this.vm.closeCreate();
      return;
    }

    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      if (this.vm.saving() || this.vm.pendingBillConfirm()) return;
      event.preventDefault();
      event.stopPropagation();
      const shouldComplete = this.vm.canComplete() && !this.vm.taxPreview().missingTaxProducts.length;
      this.vm.createSale(shouldComplete);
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

  focusPaymentSection(): void {
    const section = this.host.nativeElement.querySelector<HTMLElement>('#sales-payment-section');
    if (!section) return;
    section.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    const control = section.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled])');
    control?.focus();
  }

  readonly customerValue = (customer: any) => customer?.uuid ?? null;
  readonly customerDisplay = (customer: any) => customer?.customerName || 'Walk-in customer';
  readonly customerDetail = (customer: any) => [customer?.customerCode, customer?.phone].filter(Boolean).join(' · ');
  readonly customerMeta = () => '';
  readonly walkInCustomerOption = { uuid: '', customerName: 'Walk-in customer', customerCode: 'WALK-IN', phone: '' };
  private cachedCustomersRef: any[] | null = null;
  private cachedCustomerOptions: any[] = [this.walkInCustomerOption];

  customerOptions(): any[] {
    const list = this.vm?.customers() ?? [];
    if (list !== this.cachedCustomersRef) {
      this.cachedCustomersRef = list;
      this.cachedCustomerOptions = [this.walkInCustomerOption, ...list];
    }
    return this.cachedCustomerOptions;
  }

  readonly productValue = (product: any) => product?.uuid ?? null;
  readonly productDisplay = (product: any) => product?.name || '';
  readonly productInlineDetail = (product: any) => product?.partNo || '';
  readonly productDetail = () => '';
  readonly productMeta = (product: any) =>
    `Stock ${this.vm.availableQuantity(product?.uuid) ?? '—'} ${product?.unit || 'units'} · MRP ₹${Number(product?.sellingPrice ?? 0).toLocaleString('en-IN')} · Sales discount ${Number(product?.salesPercentage ?? 0).toFixed(2)}%`;
  readonly productSubOptions = (product: any) => this.vm.getRecentMrpSubOptions(product);
  onProductSubOptionSelected(index: number, event: { option: any; subOption: SearchableSubOption }): void {
    this.vm.onProductSubOptionSelected(index, event.subOption.value);
  }
}
