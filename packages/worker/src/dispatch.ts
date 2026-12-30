import { VirError } from '@virca/core';
import type { WorkerExecutionResult, WorkerLeaseGuard } from './engine.js';

export interface DispatchEngine {
  run: (input: { workerId: string; input: unknown; actor: unknown; correlationId: string; timeoutMs?: number; signal?: AbortSignal; lease?: WorkerLeaseGuard }) => Promise<WorkerExecutionResult>;
}

export async function dispatch(
  engine: DispatchEngine,
  workerId: string,
  input: unknown,
  actor: unknown,
  correlationId: string,
  timeoutMs?: number,
  signal?: AbortSignal,
  lease?: WorkerLeaseGuard,
): Promise<WorkerExecutionResult> {
  if (!engine || typeof engine.run !== 'function' || typeof workerId !== 'string' || !workerId.trim() ||
      typeof correlationId !== 'string' || !correlationId.trim()) {
    throw new VirError('A valid dispatch engine, worker ID and correlation ID are required', {
      code: 'INVALID_DISPATCH', category: 'validation', retryable: false,
    });
  }
  const caps = (actor && typeof actor === 'object' && Array.isArray((actor as { capabilities?: unknown }).capabilities))
    ? ((actor as { capabilities: unknown[] }).capabilities)
    : [];
  if (!caps.includes('worker:dispatch')) {
    throw new VirError('Dispatch not permitted', { code: 'POLICY_DENIED', category: 'policy' as never, retryable: false });
  }
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new VirError('Dispatch timeout must be a finite positive number', {
      code: 'INVALID_TIMEOUT', category: 'validation', retryable: false,
    });
  }
  if (signal !== undefined && (typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function')) {
    throw new VirError('Dispatch signal is invalid', { code: 'INVALID_SIGNAL', category: 'validation', retryable: false });
  }
  if (lease !== undefined && (!Number.isSafeInteger(lease.intervalMs) || lease.intervalMs < 100 || typeof lease.renew !== 'function')) {
    throw new VirError('Dispatch lease guard is invalid', {
      code: 'INVALID_LEASE_HEARTBEAT', category: 'validation', retryable: false,
    });
  }
  const req: { workerId: string; input: unknown; actor: unknown; correlationId: string; timeoutMs?: number; signal?: AbortSignal; lease?: WorkerLeaseGuard } = { workerId, input, actor, correlationId };
  if (timeoutMs !== undefined) req.timeoutMs = timeoutMs;
  if (signal !== undefined) req.signal = signal;
  if (lease !== undefined) req.lease = lease;
  return engine.run(req);
}

export async function runBounded<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!Array.isArray(items) || !Number.isSafeInteger(limit) || limit < 1 || typeof fn !== 'function') {
    throw new VirError('runBounded requires an item array, positive safe concurrency limit and callback', {
      code: 'INVALID_BATCH', category: 'validation', retryable: false,
    });
  }
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let failed = false;
  let firstError: unknown;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failed) {
      const i = cursor++;
      if (i >= items.length) return;
      try {
        results[i] = await fn(items[i] as T, i);
      } catch (error) {
        if (!failed) firstError = error;
        failed = true;
        return;
      }
    }
  });
  // Drain all already-started work before propagating the first failure.
  await Promise.all(workers);
  if (failed) throw firstError;
  return results;
}