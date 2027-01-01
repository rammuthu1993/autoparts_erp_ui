import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { ApiError, ApiFieldError, SseErrorEvent } from '../models/api-error.model';

const UNSAFE_MESSAGE_PATTERNS: RegExp[] = [
  /\b(select|insert|update|delete|drop|alter|create)\s+.+\bfrom\b/i,
  /\b(sql|sqlexception|jdbc|hibernate|psqlexception|ora-\d+|constraintviolation)\b/i,
  /\b(exception|stacktrace|caused by:|nullpointerexception|illegalargumentexception|dataaccessexception)\b/i,
  /\b(com\.autoparts\.|org\.springframework\.|java\.lang\.|at\s+[a-z0-9_.]+\()/i,
  /<(!doctype|html|body|script)\b/i
];

export function isHttpErrorResponse(error: unknown): error is HttpErrorResponse {
  return error instanceof HttpErrorResponse;
}

export function isTimeoutError(error: unknown): boolean {
  if (error instanceof HttpErrorResponse) {
    return false;
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name: unknown }).name === 'TimeoutError'
  );
}

export function sanitizeBackendMessage(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!normalized || normalized.length > 300) {
    return null;
  }
  if (UNSAFE_MESSAGE_PATTERNS.some(pattern => pattern.test(normalized))) {
    return null;
  }
  return normalized;
}

export function extractApiError(body: unknown, fallbackStatus = 0): ApiError | null {
  let parsed: unknown = body;
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed.startsWith('{')) {
      return null;
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const hasKnownField =
    typeof record['code'] === 'string' ||
    typeof record['message'] === 'string' ||
    typeof record['error'] === 'string' ||
    typeof record['status'] === 'number';

  if (!hasKnownField) {
    return null;
  }

  const fieldErrors = Array.isArray(record['fieldErrors'])
    ? record['fieldErrors']
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .map((item): ApiFieldError | null => {
          const field = typeof item['field'] === 'string' ? item['field'].trim() : '';
          const message = sanitizeBackendMessage(item['message']);
          return field && message ? { field, message } : null;
        })
        .filter((item): item is ApiFieldError => item !== null)
    : undefined;

  return {
    timestamp: typeof record['timestamp'] === 'string' ? record['timestamp'] : undefined,
    status: typeof record['status'] === 'number' ? record['status'] : fallbackStatus,
    code: typeof record['code'] === 'string' ? record['code'].trim() : '',
    error: typeof record['error'] === 'string' ? record['error'].trim() : '',
    message: typeof record['message'] === 'string' ? record['message'] : '',
    path: typeof record['path'] === 'string' ? record['path'] : undefined,
    correlationId: typeof record['correlationId'] === 'string' ? record['correlationId'] : undefined,
    fieldErrors: fieldErrors && fieldErrors.length > 0 ? fieldErrors : undefined
  };
}

export function mapFieldErrorsToRecord(apiError: ApiError | null): Record<string, string> {
  const mapped: Record<string, string> = {};
  if (!apiError?.fieldErrors) {
    return mapped;
  }
  for (const item of apiError.fieldErrors) {
    if (item.field && item.message && !(item.field in mapped)) {
      mapped[item.field] = item.message;
    }
  }
  return mapped;
}

export function parseRetryAfterSeconds(httpError: HttpErrorResponse, defaultSeconds = 15): number {
  const raw = httpError?.headers?.get?.('Retry-After');
  if (raw) {
    const numeric = Number(raw.trim());
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.ceil(numeric);
    }
    const parsedDate = Date.parse(raw);
    if (!Number.isNaN(parsedDate)) {
      const diffSeconds = Math.ceil((parsedDate - Date.now()) / 1000);
      if (diffSeconds > 0) {
        return diffSeconds;
      }
    }
  }
  return defaultSeconds;
}

export function parseSseErrorEvent(rawData: unknown): SseErrorEvent {
  let parsed: unknown = rawData;
  if (typeof rawData === 'string') {
    const trimmed = rawData.trim();
    if (trimmed.startsWith('{')) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = null;
      }
    } else {
      parsed = null;
    }
  }

  if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
    const rec = parsed as Record<string, unknown>;
    const code = typeof rec['code'] === 'string' && rec['code'].trim()
      ? rec['code'].trim()
      : 'INTERNAL_SERVER_ERROR';
    const safeMsg = sanitizeBackendMessage(rec['message']) ?? '';
    if (!safeMsg && typeof console !== 'undefined') {
      console.warn(`API contract violation: SSE error event missing safe message for code=${code}`);
    }
    const correlationId = typeof rec['correlationId'] === 'string' ? rec['correlationId'] : undefined;
    return { code, message: safeMsg, correlationId };
  }

  return {
    code: 'INTERNAL_SERVER_ERROR',
    message: ''
  };
}

export function extractSuccessMessage(response: unknown): string | null {
  if (response instanceof HttpResponse) {
    const headerMsg = sanitizeBackendMessage(response.headers.get('X-Success-Message'));
    if (headerMsg) {
      return headerMsg;
    }
    return extractSuccessMessage(response.body);
  }
  if (typeof response === 'object' && response !== null && !Array.isArray(response)) {
    const record = response as Record<string, unknown>;
    if (typeof record['message'] === 'string') {
      return sanitizeBackendMessage(record['message']);
    }
  }
  return null;
}

export function extractSuccessTitle(response: unknown): string {
  if (response instanceof HttpResponse) {
    const headerTitle = sanitizeBackendMessage(response.headers.get('X-Success-Title'));
    if (headerTitle) {
      return headerTitle;
    }
    return extractSuccessTitle(response.body);
  }
  if (typeof response === 'object' && response !== null && !Array.isArray(response)) {
    const record = response as Record<string, unknown>;
    if (typeof record['title'] === 'string') {
      return sanitizeBackendMessage(record['title']) ?? '';
    }
  }
  return '';
}

/**
 * Extracts the safe public message from a backend ApiError response.
 * Never invents hardcoded business messages on the frontend.
 */
export function resolveBackendErrorMessage(error: unknown): string | null {
  if (!isHttpErrorResponse(error) || error.status === 0) {
    return null;
  }
  const apiError = extractApiError(error.error, error.status);
  const firstFieldError = apiError?.fieldErrors?.[0]?.message ?? null;
  const safeMessage = firstFieldError ?? sanitizeBackendMessage(apiError?.message);
  if (!safeMessage && apiError?.code && typeof console !== 'undefined') {
    console.warn(`API contract violation: backend returned code=${apiError.code} without a safe message.`);
  }
  return safeMessage;
}

/**
 * Transport-only message strategy used strictly when the backend is unreachable
 * (HTTP status 0 or client-side TimeoutError) and no backend response exists.
 */
export function resolveTransportErrorMessage(error: unknown): string | null {
  if (isTimeoutError(error)) {
    return 'Request timed out before receiving a server response.';
  }
  if (isHttpErrorResponse(error) && error.status === 0) {
    return 'Network connection error: server unreachable.';
  }
  return null;
}

export function resolveBackendErrorTitle(error: unknown): string {
  if (!isHttpErrorResponse(error) || error.status === 0) {
    return '';
  }
  const apiError = extractApiError(error.error, error.status);
  return sanitizeBackendMessage(apiError?.error) ?? '';
}

export function resolveUserErrorMessage(error: unknown): string {
  const backendMessage = resolveBackendErrorMessage(error);
  if (backendMessage) {
    return backendMessage;
  }
  const transportMessage = resolveTransportErrorMessage(error);
  if (transportMessage) {
    return transportMessage;
  }
  if (isHttpErrorResponse(error)) {
    const apiError = extractApiError(error.error, error.status);
    if (apiError?.correlationId) {
      return `HTTP ${error.status} (${apiError.correlationId})`;
    }
    return `HTTP ${error.status}`;
  }
  return '';
}
