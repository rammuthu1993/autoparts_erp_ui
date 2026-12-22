import { inject, Injectable, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

/**
 * Centralized state manager for Sales Billing Focus Mode.
 * Tracks whether Focus Mode is active, whether the billing form has unsaved
 * changes, and coordinates the Stay / Leave confirmation dialog across the
 * layout, sidebar, and route deactivation guard.
 */
@Injectable({ providedIn: 'root' })
export class BillingFocusService {
  readonly isActive = signal(false);
  readonly hasUnsavedChanges = signal(false);
  readonly isEditingDraft = signal(false);
  readonly isSaving = signal(false);
  readonly leaveConfirmOpen = signal(false);

  private pendingResolve: ((allow: boolean) => void) | null = null;
  private allowNextNav = false;
  private lastNavigationTrigger: 'imperative' | 'popstate' | 'hashchange' = 'imperative';

  constructor() {
    const router = inject(Router, { optional: true });
    router?.events.subscribe(event => {
      if (event instanceof NavigationStart) {
        this.lastNavigationTrigger = event.navigationTrigger ?? 'imperative';
      }
    });
  }

  isPopstateNavigation(): boolean {
    return this.lastNavigationTrigger === 'popstate';
  }

  /**
   * Activates Billing Focus Mode for the current billing session.
   */
  activate(editingDraft = false): void {
    this.isActive.set(true);
    this.isEditingDraft.set(editingDraft);
    this.hasUnsavedChanges.set(false);
    this.isSaving.set(false);
    this.leaveConfirmOpen.set(false);
    this.allowNextNav = false;
    this.resolvePending(false);
    this.setDocumentFocusClass(true);
  }

  /**
   * Deactivates Billing Focus Mode and clears all session state to avoid
   * stale locks or memory leaks when leaving Sales Billing.
   */
  deactivate(): void {
    this.isActive.set(false);
    this.isEditingDraft.set(false);
    this.hasUnsavedChanges.set(false);
    this.isSaving.set(false);
    this.leaveConfirmOpen.set(false);
    this.allowNextNav = false;
    this.resolvePending(false);
    this.setDocumentFocusClass(false);
  }

  setDirty(dirty: boolean): void {
    if (this.hasUnsavedChanges() !== dirty) {
      this.hasUnsavedChanges.set(dirty);
    }
  }

  setEditingDraft(editing: boolean): void {
    this.isEditingDraft.set(editing);
  }

  setSaving(saving: boolean): void {
    this.isSaving.set(saving);
  }

  /**
   * Allows a single upcoming route transition to bypass the unsaved-changes
   * prompt (used after successful invoice completion or draft save).
   */
  allowNextNavigation(): void {
    this.allowNextNav = true;
  }

  consumeAllowNextNavigation(): boolean {
    if (!this.allowNextNav) return false;
    this.allowNextNav = false;
    return true;
  }

  /**
   * Asks permission to leave the active billing session.
   * Resolves immediately to `true` when there are no unsaved changes or Focus
   * Mode is inactive, and opens the confirmation dialog otherwise.
   */
  requestLeave(): Promise<boolean> {
    if (!this.isActive() || !this.hasUnsavedChanges()) {
      return Promise.resolve(true);
    }
    if (this.isSaving()) {
      return Promise.resolve(false);
    }
    if (this.pendingResolve) {
      return Promise.resolve(false);
    }
    this.leaveConfirmOpen.set(true);
    return new Promise<boolean>(resolve => {
      this.pendingResolve = resolve;
    });
  }

  confirmLeave(): void {
    this.leaveConfirmOpen.set(false);
    this.hasUnsavedChanges.set(false);
    this.resolvePending(true);
  }

  cancelLeave(): void {
    this.leaveConfirmOpen.set(false);
    this.resolvePending(false);
  }

  private resolvePending(allow: boolean): void {
    const resolver = this.pendingResolve;
    this.pendingResolve = null;
    resolver?.(allow);
  }

  private setDocumentFocusClass(active: boolean): void {
    if (typeof document === 'undefined') return;
    document.documentElement?.classList.toggle('billing-focus-active', active);
    document.body?.classList.toggle('billing-focus-active', active);
  }
}
