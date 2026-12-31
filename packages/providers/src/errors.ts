import { VirError } from '@virca/core';

export type ProviderFailureKind = 'rate_limit' | 'timeout' | 'auth' | 'unavailable' | 'bad_request';

function textOf(cause: unknown): string {
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`;
  if (typeof cause === 'string') return cause;
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
}

export function classifyProviderError(cause: unknown): ProviderFailureKind {
  const t = textOf(cause).toLowerCase();
  const code = (cause && typeof cause === 'object' && 'code' in cause) ? String((cause as { code?: unknown }).code).toLowerCase() : '';
  let status = (cause && typeof cause === 'object' && 'status' in cause) ? Number((cause as { status?: unknown }).status) : NaN;
  if (!Number.isFinite(status) && cause && typeof cause === 'object' && 'cause' in cause) {
    const nested = (cause as { cause?: unknown }).cause;
    if (nested && typeof nested === 'object' && 'status' in nested) status = Number((nested as { status?: unknown }).status);
  }
  if (t.includes('timeout') || t.includes('aborted') || t.includes('abort') || code === 'etimedout' || code === 'abort_err') return 'timeout';
  if (status === 429 || t.includes('rate_limit') || t.includes('rate limit') || code === 'rate_limit') return 'rate_limit';
  if (status === 401 || status === 403 || t.includes('auth') || t.includes('unauthorized') || t.includes('forbidden')) return 'auth';
  if (status === 400 || t.includes('bad request') || t.includes('bad_request') || t.includes('invalid request') || t.includes('malformed') || t.includes('validation')) return 'bad_request';
  if ((Number.isFinite(status) && status >= 500 && status <= 599) || t.includes('unavailable') || t.includes('service unavailable')) return 'unavailable';
  // default: provider
  return 'unavailable';
}

export function normalizeProviderError(cause: unknown): VirError {
  const kind = classifyProviderError(cause);
  switch (kind) {
    case 'timeout':
      return new VirError('Provider request timed out', { code: 'TIMEOUT', category: 'timeout', retryable: true, details: { providerError: cause instanceof Error ? cause.message : textOf(cause) }, cause });
    case 'rate_limit':
      return new VirError('Provider rate limited', { code: 'RATE_LIMIT', category: 'provider', retryable: true, details: { providerError: cause instanceof Error ? cause.message : textOf(cause) }, cause });
    case 'auth':
      return new VirError('Provider authentication failed', { code: 'AUTH', category: 'provider', retryable: false, details: { providerError: cause instanceof Error ? cause.message : textOf(cause) }, cause });
    case 'bad_request':
      return new VirError('Provider bad request', { code: 'BAD_REQUEST', category: 'validation', retryable: false, details: { providerError: cause instanceof Error ? cause.message : textOf(cause) }, cause });
    case 'unavailable':
    default:
      return new VirError('Provider unavailable', { code: 'UNAVAILABLE', category: 'provider', retryable: true, details: { providerError: cause instanceof Error ? cause.message : textOf(cause) }, cause });
  }
}