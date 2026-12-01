import { Directive, ElementRef, HostListener, Input, OnDestroy, inject } from '@angular/core';

@Directive({
  selector: '[appTooltip]',
  standalone: true
})
export class AppTooltipDirective implements OnDestroy {
  @Input('appTooltip') text = '';
  @Input() appTooltipPosition: 'top' | 'bottom' = 'top';

  private readonly el = inject(ElementRef<HTMLElement>);
  private tooltipEl: HTMLElement | null = null;

  @HostListener('mouseenter')
  @HostListener('focusin')
  onShow(): void {
    const label = this.text?.trim();
    if (!label || this.tooltipEl) return;

    const tip = document.createElement('div');
    tip.className = 'erp-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = label;
    document.body.appendChild(tip);
    this.tooltipEl = tip;

    const rect = this.el.nativeElement.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const gap = 8;

    let top = this.appTooltipPosition === 'bottom'
      ? rect.bottom + gap
      : rect.top - tipRect.height - gap;

    if (top < 6) {
      top = rect.bottom + gap;
    } else if (top + tipRect.height > window.innerHeight - 6) {
      top = rect.top - tipRect.height - gap;
    }

    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));

    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
    requestAnimationFrame(() => tip.classList.add('visible'));
  }

  @HostListener('mouseleave')
  @HostListener('focusout')
  @HostListener('click')
  onHide(): void {
    this.removeTooltip();
  }

  ngOnDestroy(): void {
    this.removeTooltip();
  }

  private removeTooltip(): void {
    if (this.tooltipEl) {
      this.tooltipEl.remove();
      this.tooltipEl = null;
    }
  }
}
