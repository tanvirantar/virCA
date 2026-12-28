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

const asyncLocalStorage = new AsyncLocalStorage<CorrelationContextData>();

/**
 * Executes a function within an explicit correlation context.
 */
export function runWithCorrelation<T>(
  context: CorrelationContextData,
  fn: () => Promise<T> | T,
): Promise<T> | T {
  return asyncLocalStorage.run(context, fn);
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
  const store = asyncLocalStorage.getStore();
  return store?.correlationId ?? fallback;
}
