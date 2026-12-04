import { Injectable, computed, signal } from '@angular/core';

interface AuthSession {
  accessToken: string;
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

  setSession(response: {
    accessToken: string;
    username: string;
    expiresInSeconds: number;
  }): void {
    this.permissionStatusState.set('loading');
    this.permissionErrorState.set(null);
    this.sessionState.set({
      accessToken: response.accessToken,
      username: response.username,
      roles: this.extractRoles(response.accessToken),
      permissions: [],
      permissionsLoaded: false,
      expiresAt: Date.now() + response.expiresInSeconds * 1000
    });
  }

  refreshSession(response: {
    accessToken: string;
    username: string;
    expiresInSeconds: number;
  }): void {
    const current = this.sessionState();
    if (!current || current.username !== response.username) {
      this.setSession(response);
      return;
    }

    this.sessionState.set({
      ...current,
      accessToken: response.accessToken,
      roles: this.extractRoles(response.accessToken),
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
    this.permissionStatusState.set('loaded');
    this.permissionErrorState.set(null);
    this.sessionState.update(session => session
      ? { ...session, permissions: [...new Set(permissions)], permissionsLoaded: true }
      : null);
  }

  getAccessToken(): string | null { return this.sessionState()?.accessToken ?? null; }

  hasRole(role: string): boolean {
    const normalized = role.startsWith('ROLE_') ? role : `ROLE_${role}`;
    return this.roles().includes(normalized);
  }

  hasPermission(permission: string): boolean {
    return this.permissions().includes(permission);
  }

  clearSession(): void {
    this.sessionState.set(null);
    this.permissionStatusState.set('loading');
    this.permissionErrorState.set(null);
  }

  markPermissionsLoading(): void {
    this.permissionStatusState.set('loading');
    this.permissionErrorState.set(null);
  }

  markPermissionsLoaded(): void {
    this.permissionStatusState.set('loaded');
    this.permissionErrorState.set(null);
  }

  markPermissionsError(message = 'Unable to load menu permissions.'): void {
    this.permissionStatusState.set('error');
    this.permissionErrorState.set(message);
  }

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
