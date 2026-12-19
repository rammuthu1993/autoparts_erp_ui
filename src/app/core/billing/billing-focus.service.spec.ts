import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { BillingFocusService } from './billing-focus.service';
import { billingFocusLeaveGuard } from './billing-focus-leave.guard';

describe('BillingFocusService', () => {
  let service: BillingFocusService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(BillingFocusService);
  });

  it('activates and deactivates focus state cleanly', () => {
    expect(service.isActive()).toBe(false);

    service.activate(true);
    expect(service.isActive()).toBe(true);
    expect(service.isEditingDraft()).toBe(true);
    expect(service.hasUnsavedChanges()).toBe(false);

    service.setDirty(true);
    expect(service.hasUnsavedChanges()).toBe(true);

    service.deactivate();
    expect(service.isActive()).toBe(false);
    expect(service.isEditingDraft()).toBe(false);
    expect(service.hasUnsavedChanges()).toBe(false);
    expect(service.leaveConfirmOpen()).toBe(false);
  });

  it('allows leaving immediately when clean or inactive', async () => {
    await expect(service.requestLeave()).resolves.toBe(true);

    service.activate(false);
    await expect(service.requestLeave()).resolves.toBe(true);
    expect(service.leaveConfirmOpen()).toBe(false);
  });

  it('prompts for confirmation when dirty and resolves based on user choice', async () => {
    service.activate(false);
    service.setDirty(true);

    const stayPromise = service.requestLeave();
    expect(service.leaveConfirmOpen()).toBe(true);
    service.cancelLeave();
    await expect(stayPromise).resolves.toBe(false);
    expect(service.leaveConfirmOpen()).toBe(false);
    expect(service.hasUnsavedChanges()).toBe(true);

    const leavePromise = service.requestLeave();
    expect(service.leaveConfirmOpen()).toBe(true);
    service.confirmLeave();
    await expect(leavePromise).resolves.toBe(true);
    expect(service.leaveConfirmOpen()).toBe(false);
    expect(service.hasUnsavedChanges()).toBe(false);
  });

  it('blocks leaving while a save/completion is in progress', async () => {
    service.activate(false);
    service.setDirty(true);
    service.setSaving(true);

    await expect(service.requestLeave()).resolves.toBe(false);
    expect(service.leaveConfirmOpen()).toBe(false);
  });

  it('consumes allowNextNavigation only once', () => {
    service.allowNextNavigation();
    expect(service.consumeAllowNextNavigation()).toBe(true);
    expect(service.consumeAllowNextNavigation()).toBe(false);
  });

  it('resolves pending dialog as false on deactivate (preventing stale state)', async () => {
    service.activate(false);
    service.setDirty(true);
    const pending = service.requestLeave();
    expect(service.leaveConfirmOpen()).toBe(true);

    service.deactivate();
    await expect(pending).resolves.toBe(false);
    expect(service.isActive()).toBe(false);
  });
});

describe('billingFocusLeaveGuard', () => {
  let service: BillingFocusService;
  const dummyRoute = {} as ActivatedRouteSnapshot;
  const dummyState = {} as RouterStateSnapshot;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(BillingFocusService);
  });

  it('allows navigation when focus mode is inactive', () => {
    const result = TestBed.runInInjectionContext(() =>
      billingFocusLeaveGuard({}, dummyRoute, dummyState, dummyState)
    );
    expect(result).toBe(true);
  });

  it('bypasses prompt once after intentional save/complete navigation', () => {
    service.activate(false);
    service.setDirty(true);
    service.allowNextNavigation();

    const first = TestBed.runInInjectionContext(() =>
      billingFocusLeaveGuard({}, dummyRoute, dummyState, dummyState)
    );
    expect(first).toBe(true);

    // Subsequent attempt with dirty state must prompt again
    const second = TestBed.runInInjectionContext(() =>
      billingFocusLeaveGuard({}, dummyRoute, dummyState, dummyState)
    );
    expect(second).toBeInstanceOf(Promise);
    expect(service.leaveConfirmOpen()).toBe(true);
    service.cancelLeave();
  });
});
