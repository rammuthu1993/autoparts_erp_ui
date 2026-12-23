import { environment } from '../../../../environments/environment';

interface RuntimeConfig {
  apiBaseUrl?: string;
}

interface DesktopInfo {
  isElectron?: boolean;
  apiBaseUrl?: string;
}

function resolveApiBaseUrl(): string {
  const globalObj = globalThis as {
    __AUTOPARTS_CONFIG__?: RuntimeConfig;
    desktopInfo?: DesktopInfo;
    location?: { protocol?: string };
  };

  const runtimeUrl = globalObj.__AUTOPARTS_CONFIG__?.apiBaseUrl;
  if (typeof runtimeUrl === 'string' && runtimeUrl.trim().length > 0) {
    return runtimeUrl.trim().replace(/\/+$/, '');
  }

  const desktopUrl = globalObj.desktopInfo?.apiBaseUrl;
  if (typeof desktopUrl === 'string' && desktopUrl.trim().length > 0) {
    return desktopUrl.trim().replace(/\/+$/, '');
  }

  if (globalObj.location?.protocol === 'file:') {
    return 'http://127.0.0.1:8080';
  }

  const loc = globalObj.location as { protocol?: string; hostname?: string; port?: string } | undefined;
  if (loc?.hostname && loc?.port === '4200') {
    const protocol = loc.protocol === 'https:' ? 'https:' : 'http:';
    return `${protocol}//${loc.hostname}:8080`;
  }

  return environment.apiBaseUrl.replace(/\/+$/, '');
}

export const API_BASE_URL = resolveApiBaseUrl();

export const AUTH_API = {
  login: `${API_BASE_URL}/api/v1/auth/login`,
  refresh: `${API_BASE_URL}/api/v1/auth/refresh`,
  logout: `${API_BASE_URL}/api/v1/auth/logout`
} as const;
