import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { SessionExpiryService } from '../../../core/auth/services/session-expiry.service';
import { SessionExpiryDialogComponent } from './session-expiry-dialog.component';

@Component({ standalone: true, template: '' })
class DummyComponent {}

describe('SessionExpiryDialogComponent', () => {
  let fixture: ComponentFixture<SessionExpiryDialogComponent>;
  let sessionExpiry: SessionExpiryService;
  let router: Router;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SessionExpiryDialogComponent],
      providers: [
        provideRouter([
          { path: 'operations/sales/billing', component: DummyComponent },
          { path: 'auth/login', component: DummyComponent }
        ])
      ]
    }).compileComponents();

    sessionExpiry = TestBed.inject(SessionExpiryService);
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(SessionExpiryDialogComponent);
  });

  it('shows unsaved-bill message and two actions inside the app', async () => {
    await router.navigateByUrl('/operations/sales/billing');
    sessionExpiry.show('/operations/sales/billing', 'Your sign-in session has expired. Please sign in again to continue.');
    fixture.detectChanges();

    const message = fixture.nativeElement.querySelector('#session-expiry-message')?.textContent?.trim();
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .map(b => b.textContent?.trim());

    expect(message).toContain('unsaved bill');
    expect(buttons).toEqual(['Stay on this page', 'Sign in again']);
  });

  it('shows login-appropriate message and single dismiss action when redirected to login page', async () => {
    sessionExpiry.show('/', 'Your sign-in session has expired. Please sign in again to continue.');
    await router.navigateByUrl('/auth/login?returnUrl=%2Fdashboard');
    fixture.detectChanges();

    const message = fixture.nativeElement.querySelector('#session-expiry-message')?.textContent?.trim();
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>);

    expect(message).toBe('Your sign-in session has expired. Please sign in again to continue.');
    expect(message).not.toContain('unsaved bill');
    expect(buttons.map(b => b.textContent?.trim())).toEqual(['Continue to sign in']);

    buttons[0].click();
    fixture.detectChanges();
    expect(sessionExpiry.notice()).toBeNull();
  });
});
