/**
 * virCA Correlation Context & AsyncLocalStorage Propagation
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export interface CorrelationContextData {
  correlationId: string;
  traceId?: string | undefined;
  parentSpanId?: string | undefined;
  actorId?: string | undefined;
}

const asyncLocalStorage = new AsyncLocalStorage<Readonly<CorrelationContextData>>();
const MAX_CORRELATION_FIELD_LENGTH = 256;

function validateContext(context: unknown): Readonly<CorrelationContextData> {
  if (!context || typeof context !== 'object' || Array.isArray(context)) throw new TypeError('Correlation context must be an object');
  const value = context as Record<string, unknown>;
  for (const key of ['correlationId', 'traceId', 'parentSpanId', 'actorId']) {
    const field = value[key];
    if (key === 'correlationId' && (typeof field !== 'string' || !field.trim() || field.length > MAX_CORRELATION_FIELD_LENGTH)) throw new TypeError('Correlation ID must be a non-blank string up to 256 characters');
    if (key !== 'correlationId' && field !== undefined && (typeof field !== 'string' || field.length > MAX_CORRELATION_FIELD_LENGTH)) throw new TypeError('Correlation context fields must be strings up to 256 characters');
  }
  return Object.freeze({ correlationId: value.correlationId as string,
    ...(value.traceId === undefined ? {} : { traceId: value.traceId as string }),
    ...(value.parentSpanId === undefined ? {} : { parentSpanId: value.parentSpanId as string }),
    ...(value.actorId === undefined ? {} : { actorId: value.actorId as string }) });
}

/**
 * Executes a function within an explicit correlation context.
 */
export function runWithCorrelation<T>(
  context: CorrelationContextData,
  fn: () => Promise<T> | T,
): Promise<T> | T {
  if (typeof fn !== 'function') throw new TypeError('Correlation callback must be a function');
  return asyncLocalStorage.run(validateContext(context), fn);
}

/**
 * Retrieves the currently active correlation context data, or undefined if outside context.
 */
export function getCorrelationContext(): CorrelationContextData | undefined {
  return asyncLocalStorage.getStore();
}

/**
 * Returns the current correlation ID or a fallback default.
 */
export function getCurrentCorrelationId(fallback = 'orphan_context'): string {
  if (typeof fallback !== 'string' || !fallback.trim() || fallback.length > MAX_CORRELATION_FIELD_LENGTH) throw new TypeError('Correlation fallback must be a non-blank string up to 256 characters');
  const store = asyncLocalStorage.getStore();
  return store?.correlationId ?? fallback;
}
