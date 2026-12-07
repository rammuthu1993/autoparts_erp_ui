import { ChangeDetectionStrategy, Component, EventEmitter, HostListener, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface BillConfirmField {
  label: string;
  value: string;
  emphasis?: boolean;
}

export interface BillConfirmSummary {
  title: string;
  subtitle: string;
  badgeText: string;
  badgeTone: 'draft' | 'complete';
  confirmLabel: string;
  cancelLabel?: string;
  impactNote: string;
  fields: BillConfirmField[];
  subtotal: number;
  discount: number;
  taxableAmount: number;
  gstAmount: number;
  grandTotal: number;
  extraFinancials?: BillConfirmField[];
}

@Component({
  selector: 'app-bill-confirm-dialog',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './bill-confirm-dialog.component.html',
  styleUrl: './bill-confirm-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillConfirmDialogComponent {
  @Input({ required: true }) summary!: BillConfirmSummary;
  @Input() busy = false;
  @Output() confirmed = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (!this.busy) {
      this.cancelled.emit();
    }
  }

  money(value: number | null | undefined): string {
    return `₹${Number(value ?? 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
}
