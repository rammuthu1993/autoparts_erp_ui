import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  OnDestroy,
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
import { isObservable, Observable, Subscription, timer } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { AppTooltipDirective } from '../../directives/app-tooltip.directive';

export interface SearchableSubOption {
  label: string;
  badge?: string;
  meta?: string;
  value: any;
}

@Component({
  selector: 'app-searchable-select',
  standalone: true,
  imports: [CommonModule, AppTooltipDirective],
  templateUrl: './app-searchable-select.component.html',
  styleUrl: './app-searchable-select.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{
    provide: NG_VALUE_ACCESSOR,
    useExisting: forwardRef(() => AppSearchableSelectComponent),
    multi: true
  }]
})
export class AppSearchableSelectComponent implements ControlValueAccessor, OnChanges, OnDestroy {
  @Input() options: any[] = [];
  @Input() placeholder = 'Search and select';
  @Input() disabled = false;
  @Input() loading = false;
  /** Optional server-side search. When supplied, no options are loaded until the user types. */
  @Input() remoteSearchFn?: (query: string) => Observable<any[]>;
  @Input() minimumSearchLength = 1;
  @Input() emptyText = 'No matching records';
  @Input() valueFn: (option: any) => any = option => option?.uuid ?? option?.id ?? null;
  @Input() displayFn: (option: any) => string = option => String(option?.name ?? option?.displayName ?? '');
  @Input() inlineDetailFn: (option: any) => string = () => '';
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

  @Input() subOptionsEnabled = false;
  @Input() subOptionsEmptyText = 'No previous MRPs found';
  @Input() subOptionsFn?: (option: any) => Observable<SearchableSubOption[]> | SearchableSubOption[];

  @Output() selectionChange = new EventEmitter<any>();
  @Output() subOptionSelected = new EventEmitter<{ option: any; subOption: SearchableSubOption }>();

  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild('suggestionsList') suggestionsList?: ElementRef<HTMLDivElement>;

  searchText = '';
  open = false;
  activeIndex = -1;
  selectedOption: any = null;
  dropdownStyle: Record<string, string> = {};
  expandedOptionKey: string | null = null;
  subOptionsLoadingKey: string | null = null;
  subOptionsByKey: Record<string, SearchableSubOption[]> = {};
  private value: any = null;
  private focused = false;
  private remoteSearchSubscription?: Subscription;
  private remoteOptions: any[] = [];
  private remoteLoading = false;
  private onChange: (value: any) => void = () => {};
  private onTouched: () => void = () => {};

  ngOnDestroy(): void {
    this.remoteSearchSubscription?.unsubscribe();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['options'] && !changes['options'].firstChange && !this.open && !this.focused) {
      this.writeValue(this.value);
    }
  }

  get filteredOptions(): any[] {
    if (this.remoteSearchFn) return this.remoteOptions;
    const query = this.searchText.trim();
    if (!query || (this.selectedOption && query === this.displayFn(this.selectedOption).trim())) {
      return this.options;
    }
    return this.options.filter(option => this.searchFn(option, query));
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
    if (this.remoteSearchFn) {
      this.remoteSearchSubscription?.unsubscribe();
      this.remoteOptions = [];
      const query = value.trim();
      this.remoteLoading = query.length >= this.minimumSearchLength;
      if (query.length >= this.minimumSearchLength) {
        this.remoteSearchSubscription = timer(250).pipe(
          switchMap(() => this.remoteSearchFn!(query))
        ).subscribe({
          next: options => {
            this.remoteOptions = options ?? [];
            this.remoteLoading = false;
            this.cdr.markForCheck();
            this.scheduleDropdownPositionSync();
          },
          error: () => { this.remoteOptions = []; this.remoteLoading = false; this.cdr.markForCheck(); }
        });
      } else { this.remoteLoading = false; }
    }
    this.open = true;
    this.activeIndex = -1;
    this.selectedOption = null;
    this.value = null;
    this.onChange(null);
    this.scheduleDropdownPositionSync();
  }

  selectOption(option: any): void {
    if (this.disabled) return;
    this.remoteSearchSubscription?.unsubscribe();
    this.remoteLoading = false;
    this.selectedOption = option;
    this.searchText = this.displayFn(option);
    this.value = this.valueFn(option);
    this.open = false;
    this.activeIndex = -1;
    this.expandedOptionKey = null;
    this.onChange(this.value);
    this.selectionChange.emit(option);
  }

  optionKey(option: any): string {
    const val = this.valueFn(option);
    return val != null ? String(val) : this.displayFn(option);
  }

  isOptionExpanded(option: any): boolean {
    return this.expandedOptionKey !== null && this.expandedOptionKey === this.optionKey(option);
  }

  getSubOptions(option: any): SearchableSubOption[] {
    return this.subOptionsByKey[this.optionKey(option)] ?? [];
  }

  toggleSubOptions(option: any, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.subOptionsEnabled || !this.subOptionsFn) return;

    const key = this.optionKey(option);
    if (this.expandedOptionKey === key) {
      this.expandedOptionKey = null;
      this.cdr.markForCheck();
      return;
    }

    this.expandedOptionKey = key;
    const result = this.subOptionsFn(option);
    if (isObservable(result)) {
      this.subOptionsLoadingKey = key;
      this.cdr.markForCheck();
      result.subscribe({
        next: items => {
          this.subOptionsByKey = { ...this.subOptionsByKey, [key]: items ?? [] };
          if (this.subOptionsLoadingKey === key) {
            this.subOptionsLoadingKey = null;
          }
          this.cdr.markForCheck();
        },
        error: () => {
          this.subOptionsByKey = { ...this.subOptionsByKey, [key]: [] };
          if (this.subOptionsLoadingKey === key) {
            this.subOptionsLoadingKey = null;
          }
          this.cdr.markForCheck();
        }
      });
    } else {
      this.subOptionsByKey = { ...this.subOptionsByKey, [key]: result ?? [] };
      this.subOptionsLoadingKey = null;
      this.cdr.markForCheck();
    }
  }

  selectSubOption(option: any, subOption: SearchableSubOption, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.selectOption(option);
    this.subOptionSelected.emit({ option, subOption });
  }

  clear(event?: Event): void {
    event?.stopPropagation();
    this.remoteSearchSubscription?.unsubscribe();
    this.remoteOptions = [];
    this.remoteLoading = false;
    this.selectedOption = null;
    this.searchText = '';
    this.value = null;
    this.onChange(null);
    this.selectionChange.emit(null);
    this.open = true;
    this.scheduleDropdownPositionSync();
    queueMicrotask(() => this.searchInput?.nativeElement.focus());
  }

  get isLoading(): boolean { return this.loading || this.remoteLoading; }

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
    const maxViewportWidth = Math.max(minWidth, window.innerWidth - 16);
    const measuredWidth = this.suggestionsList?.nativeElement
      ? Math.ceil(this.suggestionsList.nativeElement.scrollWidth) + 2
      : minWidth;
    const targetWidth = Math.min(Math.max(minWidth, measuredWidth), maxViewportWidth);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - targetWidth - 8));
    const maxWidth = Math.max(minWidth, window.innerWidth - left - 8);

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
