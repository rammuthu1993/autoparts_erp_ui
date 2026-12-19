import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  Input,
  Output,
  EventEmitter,
  forwardRef,
  ViewChild,
  OnChanges,
  SimpleChanges
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

@Component({
  selector: 'app-searchable-select',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './app-searchable-select.component.html',
  styleUrl: './app-searchable-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{
    provide: NG_VALUE_ACCESSOR,
    useExisting: forwardRef(() => AppSearchableSelectComponent),
    multi: true
  }]
})
export class AppSearchableSelectComponent implements ControlValueAccessor, OnChanges {
  @Input() options: any[] = [];
  @Input() placeholder = 'Search and select';
  @Input() disabled = false;
  @Input() loading = false;
  @Input() emptyText = 'No matching records';
  @Input() valueFn: (option: any) => any = option => option?.uuid ?? option?.id ?? null;
  @Input() displayFn: (option: any) => string = option => String(option?.name ?? option?.displayName ?? '');
  @Input() detailFn: (option: any) => string = () => '';
  @Input() metaFn: (option: any) => string = () => '';
  @Input() searchFn: (option: any, query: string) => boolean = (option, query) => {
    const text = [option?.name, option?.displayName, option?.productName, option?.customerName,
      option?.supplierName, option?.productCode, option?.customerCode, option?.supplierCode,
      option?.partNo, option?.sku, option?.barcode, option?.phone, option?.uuid, option?.id]
      .filter(value => value !== null && value !== undefined)
      .join(' ')
      .toLowerCase();
    return text.includes(query.toLowerCase());
  };

  @Output() selectionChange = new EventEmitter<any>();

  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;

  searchText = '';
  open = false;
  activeIndex = -1;
  selectedOption: any = null;
  dropdownStyle: Record<string, string> = {};
  private value: any = null;
  private focused = false;
  private onChange: (value: any) => void = () => {};
  private onTouched: () => void = () => {};

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['options'] && !changes['options'].firstChange) {
      this.writeValue(this.value);
    }
  }

  get filteredOptions(): any[] {
    const query = this.searchText.trim();
    if (!query || (this.selectedOption && query === this.displayFn(this.selectedOption).trim())) {
      return this.options.slice(0, 100);
    }
    return this.options.filter(option => this.searchFn(option, query)).slice(0, 100);
  }

  writeValue(value: any): void {
    this.value = value;
    this.selectedOption = value == null || value === ''
      ? null
      : this.options.find(option => this.valueFn(option) === value) ?? null;
    this.searchText = this.selectedOption ? this.displayFn(this.selectedOption) : '';
    this.open = false;
    this.activeIndex = -1;
    this.cdr.markForCheck();
  }

  registerOnChange(fn: (value: any) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(disabled: boolean): void { this.disabled = disabled; }

  onFocus(): void {
    if (!this.disabled) {
      this.focused = true;
      this.open = true;
      this.scheduleDropdownPositionSync();
    }
  }

  onInput(value: string): void {
    this.searchText = value;
    this.open = true;
    this.activeIndex = -1;
    this.selectedOption = null;
    this.value = null;
    this.onChange(null);
    this.scheduleDropdownPositionSync();
  }

  selectOption(option: any): void {
    if (this.disabled) return;
    this.selectedOption = option;
    this.searchText = this.displayFn(option);
    this.value = this.valueFn(option);
    this.open = false;
    this.activeIndex = -1;
    this.onChange(this.value);
    this.selectionChange.emit(option);
  }

  clear(event?: Event): void {
    event?.stopPropagation();
    this.selectedOption = null;
    this.searchText = '';
    this.value = null;
    this.onChange(null);
    this.selectionChange.emit(null);
    this.open = true;
    this.scheduleDropdownPositionSync();
    queueMicrotask(() => this.searchInput?.nativeElement.focus());
  }

  onTouchedInput(): void {
    this.focused = false;
    this.onTouched();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (this.open) {
        this.open = false;
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      this.open = true;
      this.activeIndex = Math.min(this.activeIndex + 1, this.filteredOptions.length - 1);
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowUp') {
      this.activeIndex = Math.max(this.activeIndex - 1, 0);
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && this.open && this.filteredOptions[this.activeIndex]) {
      this.selectOption(this.filteredOptions[this.activeIndex]);
      event.preventDefault();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onDocumentEscape(event: Event): void {
    if (!this.open) return;
    this.open = false;
    event.preventDefault();
    event.stopPropagation();
  }

  @HostListener('window:resize')
  @HostListener('window:scroll')
  onViewportChange(): void {
    if (this.open) {
      this.updateDropdownPosition();
    }
  }

  private scheduleDropdownPositionSync(): void {
    this.updateDropdownPosition();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (!this.open) return;
        this.updateDropdownPosition();
        this.cdr.markForCheck();
      });
    }
  }

  private updateDropdownPosition(): void {
    const input = this.searchInput?.nativeElement;
    if (!input || typeof input.getBoundingClientRect !== 'function') return;
    const rect = input.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(260, openAbove ? spaceAbove : spaceBelow));
    const minWidth = Math.max(rect.width, 220);
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - minWidth - 8));
    const maxWidth = Math.max(minWidth, Math.min(600, window.innerWidth - left - 12));

    this.dropdownStyle = openAbove
      ? {
          position: 'fixed',
          left: `${left}px`,
          bottom: `${window.innerHeight - rect.top + 4}px`,
          top: 'auto',
          minWidth: `${minWidth}px`,
          width: 'max-content',
          maxWidth: `${maxWidth}px`,
          maxHeight: `${maxHeight}px`
        }
      : {
          position: 'fixed',
          left: `${left}px`,
          top: `${rect.bottom + 4}px`,
          bottom: 'auto',
          minWidth: `${minWidth}px`,
          width: 'max-content',
          maxWidth: `${maxWidth}px`,
          maxHeight: `${maxHeight}px`
        };
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentClick(event: Event): void {
    const target = event.target as Node;
    if (!this.elementRef.nativeElement.contains(target)) {
      this.open = false;
      if (this.focused) {
        this.focused = false;
        this.onTouched();
      }
    }
  }

  constructor(
    private readonly elementRef: ElementRef<HTMLElement>,
    private readonly cdr: ChangeDetectorRef
  ) {}
}
