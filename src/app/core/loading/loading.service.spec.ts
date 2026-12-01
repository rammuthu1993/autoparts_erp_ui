import { TestBed } from '@angular/core/testing';
import { Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { LoadingService } from './loading.service';

describe('LoadingService', () => {
  let service: LoadingService;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    service = TestBed.inject(LoadingService);
  });

  afterEach(() => {
    service.reset();
    vi.useRealTimers();
  });

  it('tracks initialization state and finishes cleanly', () => {
    expect(service.isInitializing()).toBe(true);
    service.finishInitialization();
    expect(service.isInitializing()).toBe(false);
  });

  it('delays global visibility by 150ms to prevent flicker on fast requests', () => {
    service.show();
    expect(service.isLoading()).toBe(true);
    expect(service.isVisible()).toBe(false);

    vi.advanceTimersByTime(100);
    expect(service.isVisible()).toBe(false);

    vi.advanceTimersByTime(60);
    expect(service.isVisible()).toBe(true);

    service.hide();
    expect(service.isLoading()).toBe(false);
    expect(service.isVisible()).toBe(false);
  });

  it('keeps loader active when overlapping concurrent requests complete out of order', () => {
    service.show();
    service.show();
    vi.advanceTimersByTime(350);
    expect(service.isVisible()).toBe(true);

    service.hide();
    expect(service.isLoading()).toBe(true);
    expect(service.isVisible()).toBe(true);

    service.hide();
    expect(service.isLoading()).toBe(false);
    expect(service.isVisible()).toBe(false);
  });

  it('isolates scoped action keys from global loading state', () => {
    const savingSignal = service.selectLoading('save-invoice');
    expect(savingSignal()).toBe(false);

    service.start('save-invoice');
    expect(savingSignal()).toBe(true);
    expect(service.isLoading()).toBe(false);

    service.stop('save-invoice');
    expect(savingSignal()).toBe(false);
  });

  it('always resets loading state on error or unsubscribe via track()', () => {
    const saveSignal = service.selectLoading('save');
    service.track(throwError(() => new Error('Network failure')), 'save').subscribe({
      error: () => {
        // expected
      }
    });
    expect(saveSignal()).toBe(false);

    const subject = new Subject<void>();
    const sub = service.track(subject.asObservable(), 'save').subscribe();
    expect(saveSignal()).toBe(true);
    sub.unsubscribe();
    expect(saveSignal()).toBe(false);
  });
});
