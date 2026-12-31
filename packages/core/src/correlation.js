/**
 * virCA Correlation Context & AsyncLocalStorage Propagation
 */
import { AsyncLocalStorage } from 'node:async_hooks';
const asyncLocalStorage = new AsyncLocalStorage();
/**
 * Executes a function within an explicit correlation context.
 */
export function runWithCorrelation(context, fn) {
    return asyncLocalStorage.run(context, fn);
}
/**
 * Retrieves the currently active correlation context data, or undefined if outside context.
 */
export function getCorrelationContext() {
    return asyncLocalStorage.getStore();
}
/**
 * Returns the current correlation ID or a fallback default.
 */
export function getCurrentCorrelationId(fallback = 'orphan_context') {
    const store = asyncLocalStorage.getStore();
    return store?.correlationId ?? fallback;
}
//# sourceMappingURL=correlation.js.map