import { Injectable, Signal, computed, signal } from '@angular/core';
import { Observable, defer, finalize } from 'rxjs';

const VISIBILITY_THRESHOLD_MS = 150;

@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly activeOperations = signal(0);
  private readonly scopedCounts = signal<Record<string, number>>({});
  private readonly thresholdReached = signal(false);
  private readonly initializing = signal(true);
  private thresholdTimer: ReturnType<typeof setTimeout> | null = null;

  /** True when any global operation is active. */
  readonly isLoading = computed(() => this.activeOperations() > 0);

  /** True only after the 300ms threshold elapses while global operations remain active (prevents flicker). */
  readonly isVisible = computed(() => this.activeOperations() > 0 && this.thresholdReached());

  /** True during initial application bootstrap before the first route/auth check settles. */
  readonly isInitializing = this.initializing.asReadonly();

  show(key = 'global'): void {
    if (key === 'global') {
      const nextCount = this.activeOperations() + 1;
      this.activeOperations.set(nextCount);
      if (nextCount === 1 && !this.thresholdTimer) {
        this.thresholdTimer = setTimeout(() => {
          this.thresholdTimer = null;
          if (this.activeOperations() > 0) {
            this.thresholdReached.set(true);
          }
        }, VISIBILITY_THRESHOLD_MS);
      }
      return;
    }

    this.scopedCounts.update((counts) => ({
      ...counts,
      [key]: (counts[key] ?? 0) + 1,
    }));
  }

  hide(key = 'global'): void {
    if (key === 'global') {
      const nextCount = Math.max(0, this.activeOperations() - 1);
      this.activeOperations.set(nextCount);
      if (nextCount === 0) {
        this.clearThresholdTimer();
        this.thresholdReached.set(false);
      }
      return;
    }

    this.scopedCounts.update((counts) => {
      const current = counts[key] ?? 0;
      if (current <= 1) {
        const { [key]: _, ...rest } = counts;
        return rest;
      }
      return { ...counts, [key]: current - 1 };
    });
  }

  start(key = 'global'): void {
    this.show(key);
  }

  stop(key = 'global'): void {
    this.hide(key);
  }

  isKeyLoading(key: string): boolean {
    return (this.scopedCounts()[key] ?? 0) > 0;
  }

  selectLoading(key: string): Signal<boolean> {
    return computed(() => (this.scopedCounts()[key] ?? 0) > 0);
  }

  /** Tracks an Observable with a scoped or global key, always resetting on complete, error, or unsubscribe. */
  track<T>(source$: Observable<T>, key = 'global'): Observable<T> {
    return defer(() => {
      this.show(key);
      return source$.pipe(finalize(() => this.hide(key)));
    });
  }

  finishInitialization(): void {
    this.initializing.set(false);
  }

  reset(): void {
    this.clearThresholdTimer();
    this.activeOperations.set(0);
    this.thresholdReached.set(false);
    this.scopedCounts.set({});
  }

  private clearThresholdTimer(): void {
    if (this.thresholdTimer !== null) {
      clearTimeout(this.thresholdTimer);
      this.thresholdTimer = null;
    }
  }
}

export { LoadingService as LoaderService };
