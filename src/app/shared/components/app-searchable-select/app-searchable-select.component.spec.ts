import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AppSearchableSelectComponent } from './app-searchable-select.component';

describe('AppSearchableSelectComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  it('filters options and emits the selected record identifier only', () => {
    TestBed.configureTestingModule({ imports: [AppSearchableSelectComponent] });
    const fixture = TestBed.createComponent(AppSearchableSelectComponent);
    const component = fixture.componentInstance;
    const change = vi.fn();
    component.registerOnChange(change);
    component.options = [
      { id: 12, name: 'Brake Pad', productCode: 'BRK-01', partNo: 'P-100' },
      { id: 18, name: 'Oil Filter', productCode: 'FLT-02', partNo: 'F-200' }
    ];
    component.valueFn = (option) => option.id;
    component.displayFn = (option) => option.name;

    component.onInput('brake');
    expect(component.filteredOptions.map(option => option.id)).toEqual([12]);
    expect(change).toHaveBeenLastCalledWith(null);

    component.selectOption(component.filteredOptions[0]);
    expect(change).toHaveBeenLastCalledWith(12);
    expect(component.searchText).toBe('Brake Pad');
  });


  it('does not truncate locally filtered options to an arbitrary 100 records', () => {
    TestBed.configureTestingModule({ imports: [AppSearchableSelectComponent] });
    const fixture = TestBed.createComponent(AppSearchableSelectComponent);
    const component = fixture.componentInstance;
    component.options = Array.from({ length: 125 }, (_, index) => ({ id: index, name: `Bearing ${index}` }));
    component.onInput('bearing');
    expect(component.filteredOptions).toHaveLength(125);
  });

  it('supports keyboard selection and Escape closing', () => {
    TestBed.configureTestingModule({ imports: [AppSearchableSelectComponent] });
    const fixture = TestBed.createComponent(AppSearchableSelectComponent);
    const component = fixture.componentInstance;
    component.options = [{ uuid: 'p-1', name: 'Bearing' }];
    component.valueFn = (option) => option.uuid;
    component.displayFn = (option) => option.name;
    component.open = true;
    component.onInput('');
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    component.onKeydown(new KeyboardEvent('keydown', { key: 'Enter' }));

    expect(component.searchText).toBe('Bearing');

    component.onKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.open).toBe(false);
  });

  it('closes when clicking outside the control', () => {
    TestBed.configureTestingModule({ imports: [AppSearchableSelectComponent] });
    const fixture = TestBed.createComponent(AppSearchableSelectComponent);
    const component = fixture.componentInstance;
    const outsideElement = document.createElement('button');
    document.body.appendChild(outsideElement);
    const touched = vi.fn();
    component.registerOnTouched(touched);
    component.open = true;

    component.onDocumentClick(new PointerEvent('pointerdown', { bubbles: true }));
    expect(component.open).toBe(false);
    expect(touched).not.toHaveBeenCalled();

    component.onFocus();
    component.onDocumentClick(new PointerEvent('pointerdown', { bubbles: true }));
    expect(touched).toHaveBeenCalledOnce();

    outsideElement.remove();
  });
});
