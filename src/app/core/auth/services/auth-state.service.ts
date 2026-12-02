import { Injectable, computed, signal } from '@angular/core';

interface AuthSession {
  accessToken: string;
  refreshToken?: string | null;
  username: string;
  roles: string[];
  permissions: string[];
  permissionsLoaded: boolean;
  expiresAt: number;
}

@Injectable({ providedIn: 'root' })
export class AuthStateService {
  private readonly sessionState = signal<AuthSession | null>(null);
  private readonly initializedState = signal(false);

  readonly currentUser = computed(() => {
    const session = this.sessionState();
    return session ? { username: session.username } : null;
  });
  readonly isAuthenticated = computed(() => this.sessionState() !== null);
  readonly authInitialized = computed(() => this.initializedState());
  readonly roles = computed(() => this.sessionState()?.roles ?? []);
  readonly permissions = computed(() => this.sessionState()?.permissions ?? []);
  readonly permissionsLoaded = computed(() => this.sessionState()?.permissionsLoaded ?? false);

  setSession(response: {
    accessToken: string;
    refreshToken?: string | null;
    username: string;
    expiresInSeconds: number;
  }): void {
    const roles = this.extractRoles(response.accessToken);
    const currentSession = this.sessionState();
    const cachedPermissions =
      currentSession?.username === response.username &&
      currentSession.roles.length === roles.length &&
      roles.every(role => currentSession.roles.includes(role))
        ? currentSession
        : null;

    this.sessionState.set({
      accessToken: response.accessToken,
      refreshToken: response.refreshToken ?? null,
      username: response.username,
      roles,
      permissions: cachedPermissions?.permissions ?? [],
      permissionsLoaded: cachedPermissions?.permissionsLoaded ?? false,
      expiresAt: Date.now() + response.expiresInSeconds * 1000
    });
  }

  markInitialized(): void {
    this.initializedState.set(true);
  }

  isAccessTokenExpiringSoon(leewaySeconds = 10): boolean {
    const session = this.sessionState();
    if (!session) return true;
    return session.expiresAt <= Date.now() + leewaySeconds * 1000;
  }

  setPermissions(permissions: string[]): void {
    this.sessionState.update(session => session
      ? { ...session, permissions: [...new Set(permissions)], permissionsLoaded: true }
      : null);
  }

  getAccessToken(): string | null { return this.sessionState()?.accessToken ?? null; }
  getRefreshToken(): string | null { return this.sessionState()?.refreshToken ?? null; }

  hasRole(role: string): boolean {
    const normalized = role.startsWith('ROLE_') ? role : `ROLE_${role}`;
    return this.roles().includes(normalized);
  }

  hasPermission(permission: string): boolean {
    return this.permissions().includes(permission);
  }

  clearSession(): void { this.sessionState.set(null); }

  private extractRoles(token: string): string[] {
    try {
      const payload = token.split('.')[1];
      if (!payload) return [];
      const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { roles?: string[] };
      return (decoded.roles ?? []).map(role => role.startsWith('ROLE_') ? role : `ROLE_${role}`);
    } catch {
      return [];
    }
  }
}
