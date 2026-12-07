import { Injectable, computed, signal } from '@angular/core';

interface AuthSession {
  accessToken: string;
  username: string;
  roles: string[];
  permissions: string[];
  permissionsLoaded: boolean;
  expiresAt: number;
}

interface CachedPermissions {
  username: string;
  permissions: string[];
  savedAt: number;
}

const PERMISSIONS_CACHE_KEY = 'autoparts.auth.permissions.v1';
const PERMISSIONS_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

@Injectable({ providedIn: 'root' })
export class AuthStateService {
  private readonly sessionState = signal<AuthSession | null>(null);
  private readonly initializedState = signal(false);
  private readonly permissionStatusState = signal<'loading' | 'loaded' | 'error'>('loading');
  private readonly permissionErrorState = signal<string | null>(null);

  readonly currentUser = computed(() => {
    const session = this.sessionState();
    return session ? { username: session.username } : null;
  });
  readonly isAuthenticated = computed(() => this.sessionState() !== null);
  readonly authInitialized = computed(() => this.initializedState());
  readonly roles = computed(() => this.sessionState()?.roles ?? []);
  readonly permissions = computed(() => this.sessionState()?.permissions ?? []);
  readonly permissionsLoaded = computed(() => this.sessionState()?.permissionsLoaded ?? false);
  readonly permissionStatus = computed(() => this.permissionStatusState());
  readonly permissionError = computed(() => this.permissionErrorState());

  setSession(response: { accessToken: string; username: string; expiresInSeconds: number; absoluteExpiresAt?: string | null; idleExpiresAt?: string | null }): void {
    const previous = this.sessionState();
    const sameUser = !!previous && previous.username.toLowerCase() === response.username.toLowerCase();
    const cached = sameUser ? null : this.readCachedPermissions(response.username);
    const permissions = sameUser
      ? previous.permissions
      : cached?.permissions ?? [];
    const permissionsLoaded = sameUser ? previous.permissionsLoaded : !!cached;

    // Token rotation must not clear permissions already loaded for the same user.
    this.sessionState.set({
      accessToken: response.accessToken,
      username: response.username,
      roles: this.extractRoles(response.accessToken),
      permissions,
      permissionsLoaded,
      expiresAt: Date.now() + response.expiresInSeconds * 1000
    });
    this.permissionStatusState.set(permissionsLoaded ? 'loaded' : 'loading');
    this.permissionErrorState.set(null);
  }

  markInitialized(): void { this.initializedState.set(true); }

  isAccessTokenExpiringSoon(leewaySeconds = 10): boolean {
    const session = this.sessionState();
    if (!session) return true;
    return session.expiresAt <= Date.now() + leewaySeconds * 1000;
  }

  setPermissions(permissions: string[]): void {
    const normalized = [...new Set(permissions)];
    this.sessionState.update(session => session
      ? { ...session, permissions: normalized, permissionsLoaded: true }
      : null);
    const username = this.sessionState()?.username;
    if (username) this.writeCachedPermissions(username, normalized);
    this.permissionStatusState.set('loaded');
    this.permissionErrorState.set(null);
  }

  getAccessToken(): string | null { return this.sessionState()?.accessToken ?? null; }
  getMillisecondsUntilExpiry(): number {
    const session = this.sessionState();
    return session ? Math.max(0, session.expiresAt - Date.now()) : 0;
  }

  hasRole(role: string): boolean {
    const normalized = role.startsWith('ROLE_') ? role : `ROLE_${role}`;
    return this.roles().includes(normalized);
  }

  hasPermission(permission: string): boolean { return this.permissions().includes(permission); }

  clearSession(): void {
    const username = this.sessionState()?.username;
    this.sessionState.set(null);
    this.permissionStatusState.set('loading');
    this.permissionErrorState.set(null);
    // A definitive logout/expired refresh must not leave permissions for a later user.
    this.removeCachedPermissions(username);
  }

  markPermissionsLoading(): void {
    // Keep a previously loaded menu available while permissions are revalidated.
    if (!this.permissionsLoaded()) this.permissionStatusState.set('loading');
    this.permissionErrorState.set(null);
  }

  markPermissionsLoaded(): void {
    this.permissionStatusState.set('loaded');
    this.permissionErrorState.set(null);
  }

  markPermissionsError(message = 'Unable to refresh menu permissions.'): void {
    // If we have a successful prior permission set, preserve it on transient API errors.
    this.permissionStatusState.set(this.permissionsLoaded() ? 'loaded' : 'error');
    this.permissionErrorState.set(message);
  }

  private readCachedPermissions(username: string): CachedPermissions | null {
    try {
      const raw = sessionStorage.getItem(PERMISSIONS_CACHE_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw) as CachedPermissions;
      if (value.username?.toLowerCase() !== username.toLowerCase() ||
          !Array.isArray(value.permissions) ||
          !value.permissions.every(permission => typeof permission === 'string') ||
          Date.now() - value.savedAt > PERMISSIONS_CACHE_MAX_AGE_MS) return null;
      return value;
    } catch { return null; }
  }

  private writeCachedPermissions(username: string, permissions: string[]): void {
    try {
      sessionStorage.setItem(PERMISSIONS_CACHE_KEY, JSON.stringify({ username, permissions, savedAt: Date.now() }));
    } catch { /* Storage may be disabled; in-memory permissions remain usable. */ }
  }

  private removeCachedPermissions(username?: string): void {
    try {
      const raw = sessionStorage.getItem(PERMISSIONS_CACHE_KEY);
      if (!raw) return;
      const value = JSON.parse(raw) as CachedPermissions;
      if (!username || value.username?.toLowerCase() === username.toLowerCase()) {
        sessionStorage.removeItem(PERMISSIONS_CACHE_KEY);
      }
    } catch {
      try { sessionStorage.removeItem(PERMISSIONS_CACHE_KEY); } catch { /* no-op */ }
    }
  }

  private extractRoles(token: string): string[] {
    try {
      const payload = token.split('.')[1];
      if (!payload) return [];
      const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = JSON.parse(atob(normalized)) as { roles?: string[] };
      return (decoded.roles ?? []).map(role => role.startsWith('ROLE_') ? role : `ROLE_${role}`);
    } catch { return []; }
  }
}
