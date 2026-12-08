import { Injectable, signal } from '@angular/core';

export interface SessionExpiryNotice { title: string; message: string; loginMessage: string; returnUrl: string; }

/** Global expiry dialog plus client-side timers; backend remains authoritative. */
@Injectable({ providedIn: 'root' })
export class SessionExpiryService {
  readonly notice = signal<SessionExpiryNotice | null>(null);
  private absoluteExpiryMs: number | null = null;
  private idleExpiryMs: number | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private onExpire: (() => void) | null = null;
  private readonly idleTimeoutMs = 48 * 60 * 60 * 1000;

  setOnExpire(callback: () => void): void { this.onExpire = callback; }

  startPolicy(absoluteExpiresAt?: string | null, idleExpiresAt?: string | null): void {
    this.stopPolicy();
    this.absoluteExpiryMs = absoluteExpiresAt ? Date.parse(absoluteExpiresAt) : null;
    this.idleExpiryMs = idleExpiresAt ? Date.parse(idleExpiresAt) : null;
    if (!Number.isFinite(this.absoluteExpiryMs)) this.absoluteExpiryMs = null;
    if (!Number.isFinite(this.idleExpiryMs)) this.idleExpiryMs = null;
    this.schedule();
  }

  markUserActivity(): void {
    if (this.absoluteExpiryMs === null || this.notice()) return;
    this.idleExpiryMs = Date.now() + this.idleTimeoutMs;
    this.schedule();
  }

  stopPolicy(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.absoluteExpiryMs = null;
    this.idleExpiryMs = null;
  }

  private schedule(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    const deadlines = [this.absoluteExpiryMs, this.idleExpiryMs].filter((v): v is number => v !== null);
    if (!deadlines.length) return;
    const next = Math.min(...deadlines);
    this.expiryTimer = setTimeout(() => {
      this.show(window.location.pathname + window.location.search, 'Your session expired because the idle timeout or maximum session lifetime was reached. Please sign in again.');
      this.stopPolicy();
      this.onExpire?.();
    }, Math.max(0, next - Date.now()));
  }

  show(returnUrl: string, message?: string): void {
    if (this.notice()) return;
    const baseMessage = (message ?? 'Your sign-in session has expired. Your current screen will remain open, but protected actions cannot be completed until you sign in again.').trim();
    const loginMessage = (message ?? 'Your sign-in session has expired. Please sign in again to continue.').trim();
    this.notice.set({
      title: 'Session expired',
      message: `${baseMessage} If you have an unsaved bill, note or save its details before leaving this screen.`.trim(),
      loginMessage,
      returnUrl: returnUrl || '/'
    });
  }

  dismiss(): void { this.notice.set(null); }
  consume(): SessionExpiryNotice | null { const current = this.notice(); this.notice.set(null); return current; }
}
