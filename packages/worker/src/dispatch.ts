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
  const caps = (actor && typeof actor === 'object' && Array.isArray((actor as { capabilities?: unknown }).capabilities))
    ? ((actor as { capabilities: string[] }).capabilities)
    : [];
  if (!caps.includes('worker:dispatch')) {
    throw new VirError('Dispatch not permitted', { code: 'POLICY_DENIED', category: 'policy' as never, retryable: false });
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
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      const item = items[i] as T;
      results[i] = await fn(item, i);
    }
  });
  await Promise.all(workers);
  return results;
}