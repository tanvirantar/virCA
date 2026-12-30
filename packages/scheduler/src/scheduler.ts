import { VirError, generateId } from '@virca/core';
import { currentCorrelation } from '@virca/audit';
import type { Graph } from './graph.js';

export interface RetryPolicy {
  retryable: (error: unknown) => boolean;
  maxAttempts: number;
}

export type SchedulerNodeStateValue = 'pending' | 'ready' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';

export interface SchedulerContext {
  attempt: number;
  signal: AbortSignal;
  idempotencyKey: string;
}

export interface SchedulerNodeState {
  id: string;
  state: SchedulerNodeStateValue;
  attempts: number;
  error?: string;
}

export interface SchedulerSnapshot {
  state: 'idle' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  nodes: SchedulerNodeState[];
}

export interface CreateSchedulerOptions {
  graph: Graph;
  runner: (nodeId: string, context: SchedulerContext) => Promise<unknown>;
  concurrency: number;
  retryPolicy?: RetryPolicy;
  audit?: { record: (input: any) => any };
  clock?: () => number;
  signal?: AbortSignal;
  /** Restore a prior snapshot; interrupted nodes are re-queued with stable idempotency keys. */
  resumeFrom?: SchedulerSnapshot;
  /** Persist an immutable snapshot synchronously after state transitions. */
  onSnapshot?: (snapshot: SchedulerSnapshot) => void;
}

interface InternalNode {
  id: string;
  deps: string[];
  state: SchedulerNodeStateValue;
  attempts: number;
  error?: string;
  idempotencyKey: string;
  controller?: AbortController;
}

export function createScheduler(options: CreateSchedulerOptions): {
  run: () => Promise<SchedulerSnapshot>;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  snapshot: () => SchedulerSnapshot;
} {
  const graph = options.graph;
  const runner = options.runner;
  if (typeof options.runner !== 'function') throw new VirError('Scheduler runner must be a function', { code: 'INVALID_SCHEDULER_RUNNER', category: 'validation', retryable: false });
  if (!Number.isSafeInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 64) {
    throw new VirError('Scheduler concurrency must be an integer between 1 and 64', { code: 'INVALID_CONCURRENCY', category: 'validation', retryable: false });
  }
  const concurrency = options.concurrency;
  const retryPolicy = options.retryPolicy;
  if (retryPolicy && (typeof retryPolicy.retryable !== 'function' || !Number.isSafeInteger(retryPolicy.maxAttempts) || retryPolicy.maxAttempts < 1 || retryPolicy.maxAttempts > 100)) {
    throw new VirError('Retry policy must provide a retryable function and maxAttempts between 1 and 100', { code: 'INVALID_RETRY_POLICY', category: 'validation', retryable: false });
  }
  const audit = options.audit;
  const clock = options.clock ?? (() => Date.now());

  graph.validate();

  const nodes = new Map<string, InternalNode>();
  let runInvoked = false;
  const depsMap = new Map<string, string[]>();
  const dependents = new Map<string, string[]>();

  for (const n of graph.nodes()) {
    depsMap.set(n.id, [...n.dependsOn]);
    dependents.set(n.id, []);
  }
  for (const [id, deps] of depsMap) {
    for (const d of deps) {
      dependents.get(d)!.push(id);
    }
  }
  for (const id of depsMap.keys()) {
    nodes.set(id, {
      id,
      deps: depsMap.get(id) ?? [],
      state: 'pending',
      attempts: 0,
      idempotencyKey: id,
    });
  }

  if (options.resumeFrom) {
    if (!options.resumeFrom || !['idle', 'running', 'paused', 'completed', 'cancelled', 'failed'].includes(options.resumeFrom.state) || !Array.isArray(options.resumeFrom.nodes)) {
      throw new VirError('Scheduler recovery snapshot is malformed', { code: 'INVALID_RECOVERY_SNAPSHOT', category: 'validation', retryable: false });
    }
    const savedById = new Map<string, SchedulerNodeState>();
    for (const item of options.resumeFrom.nodes) {
      if (!item || typeof item.id !== 'string' || !item.id.trim() || savedById.has(item.id) || !nodes.has(item.id) || !['pending', 'ready', 'running', 'completed', 'failed', 'blocked', 'cancelled'].includes(item.state) || !Number.isSafeInteger(item.attempts) || item.attempts < 0 || (item.error !== undefined && typeof item.error !== 'string')) {
        throw new VirError('Scheduler recovery snapshot does not match the execution graph', { code: 'INVALID_RECOVERY_SNAPSHOT', category: 'validation', retryable: false });
      }
      savedById.set(item.id, item);
    }
    if (savedById.size !== nodes.size) {
      throw new VirError('Scheduler recovery snapshot is missing graph nodes', { code: 'INVALID_RECOVERY_SNAPSHOT', category: 'validation', retryable: false });
    }
    for (const [id, node] of nodes) {
      const prior = savedById.get(id)!;
      node.attempts = prior.attempts;
      node.error = prior.error;
      // Running/ready/blocked work is recomputed from dependencies after restart.
      // The same idempotency key lets external runners deduplicate uncertain effects.
      node.state = prior.state === 'running' || prior.state === 'ready' || prior.state === 'blocked'
        ? 'pending'
        : prior.state;
    }
  }

  let overallState: SchedulerSnapshot['state'] = 'idle';
  let paused = false;
  let cancelled = false;
  let runningCount = 0;
  const active = new Map<string, Promise<void>>();
  const readyQueue: string[] = [];
  let resumeResolver: (() => void) | null = null;
  const onParentAbort = () => cancel();
  if (options.signal?.aborted) cancelled = true;
  else options.signal?.addEventListener('abort', onParentAbort, { once: true });

  function auditEvent(action: string, nodeId?: string, details?: Record<string, unknown>): void {
    if (!audit) return;
    try {
      audit.record({
        actor: 'scheduler',
        action,
        target: nodeId ? `node:${nodeId}` : 'scheduler',
        outcome: 'success',
        correlationId: currentCorrelation() ?? generateId('cor'),
        details: { ...details, nodeId, timestamp: clock() },
      });
    } catch {
      // ignore
    }
  }

  function snapshot(): SchedulerSnapshot {
    const ns: SchedulerNodeState[] = [...nodes.values()].map((n) => {
      const s: SchedulerNodeState = { id: n.id, state: n.state, attempts: n.attempts };
      if (n.error !== undefined) s.error = n.error;
      return s;
    });
    const snap = {
      state: overallState,
      nodes: ns.map((n) => Object.freeze({ ...n })),
    };
    Object.freeze(snap.nodes);
    return Object.freeze(snap) as SchedulerSnapshot;
  }

  function publishSnapshot(): void {
    try {
      options.onSnapshot?.(snapshot());
    } catch (err) {
      throw new VirError('Unable to persist scheduler recovery snapshot', {
        code: 'SCHEDULER_CHECKPOINT_FAILED', category: 'execution', retryable: true, cause: err,
      });
    }
  }

  function setState(nodeId: string, next: SchedulerNodeStateValue, error?: string): void {
    const n = nodes.get(nodeId)!;
    n.state = next;
    if (error !== undefined) n.error = error;
    else if (next === 'completed') delete n.error;
    auditEvent(`node.${next}`, nodeId, { state: next, error });
    publishSnapshot();
  }

  function refreshReady(): void {
    for (const n of nodes.values()) {
      if (n.state !== 'pending' && n.state !== 'ready') continue;
      // if already ready, skip
      if (n.state === 'ready') continue;
      const deps = n.deps;
      let blocked = false;
      let allCompleted = true;
      for (const d of deps) {
        const dn = nodes.get(d)!;
        if (dn.state === 'failed' || dn.state === 'cancelled' || dn.state === 'blocked') {
          blocked = true;
          allCompleted = false;
          break;
        }
        if (dn.state !== 'completed') {
          allCompleted = false;
        }
      }
      if (blocked) {
        setState(n.id, 'blocked');
      } else if (allCompleted) {
        setState(n.id, 'ready');
        if (!readyQueue.includes(n.id)) readyQueue.push(n.id);
      }
    }
  }

  function hasUnfinished(): boolean {
    for (const n of nodes.values()) {
      if (n.state === 'pending' || n.state === 'ready' || n.state === 'running') return true;
    }
    return false;
  }

  async function runNode(nodeId: string): Promise<void> {
    const n = nodes.get(nodeId)!;
    n.attempts += 1;
    const attempt = n.attempts;
    const controller = new AbortController();
    n.controller = controller;
    runningCount++;

    const idempotencyKey = n.idempotencyKey;
    const ctx: SchedulerContext = { attempt, signal: controller.signal, idempotencyKey };

    let retry = false;
    try {
      setState(nodeId, 'running');
      await runner(nodeId, ctx);
      // A runner may finish after cancellation if its underlying operation
      // cannot be interrupted. Never report that late result as completed.
      if (cancelled || controller.signal.aborted) {
        setState(nodeId, 'cancelled');
      } else {
        setState(nodeId, 'completed');
      }
    } catch (err) {
      if (err instanceof VirError && err.code === 'SCHEDULER_CHECKPOINT_FAILED') throw err;
      if (cancelled || controller.signal.aborted) {
        setState(nodeId, 'cancelled');
      } else {
        const retryable = retryPolicy ? retryPolicy.retryable(err) : false;
        const canRetry = retryable && attempt < (retryPolicy?.maxAttempts ?? 1);
        if (canRetry) {
          retry = true;
          // reset to pending for retry
          setState(nodeId, 'pending');
          delete n.controller;
          auditEvent('node.retry', nodeId, { attempt });
        } else {
          const code = err instanceof VirError ? err.code : 'ERROR';
          n.error = code;
          setState(nodeId, 'failed', code);
        }
      }
    } finally {
      runningCount--;
      active.delete(nodeId);
      delete n.controller;
    }

    if (retry) {
      // requeue
      if (!readyQueue.includes(nodeId)) readyQueue.push(nodeId);
    }
  }

  async function run(): Promise<SchedulerSnapshot> {
    if (runInvoked) throw new VirError('Scheduler run may only be started once', { code: 'SCHEDULER_ALREADY_STARTED', category: 'conflict', retryable: false });
    runInvoked = true;
    overallState = 'running';
    try {
      publishSnapshot();
      auditEvent('scheduler.started');
      refreshReady();

      while (true) {
        if (cancelled) {
          for (const n of nodes.values()) if (n.state === 'running' && n.controller) n.controller.abort();
          for (const n of nodes.values()) if (n.state === 'pending' || n.state === 'ready') setState(n.id, 'cancelled');
          if (active.size > 0) await Promise.allSettled([...active.values()]);
          for (const n of nodes.values()) if (n.state === 'running') setState(n.id, 'cancelled');
          break;
        }

        if (paused) {
          overallState = 'paused';
          await new Promise<void>((res) => { resumeResolver = res; });
          overallState = 'running';
          continue;
        }

        refreshReady();
        while (runningCount < concurrency && readyQueue.length > 0 && !paused && !cancelled) {
          const nodeId = readyQueue.shift()!;
          const n = nodes.get(nodeId)!;
          if (n.state !== 'ready') continue;
          const p = runNode(nodeId);
          active.set(nodeId, p);
        }

        if (!hasUnfinished()) break;
        if (active.size > 0) await Promise.race([...active.values()]);
        else break;
      }

      overallState = cancelled ? 'cancelled' : 'completed';
      auditEvent('scheduler.finished', undefined, { state: overallState });
      publishSnapshot();
      return snapshot();
    } catch (error) {
      cancelled = true;
      for (const node of nodes.values()) node.controller?.abort(error);
      await Promise.allSettled([...active.values()]);
      overallState = 'failed';
      throw error;
    } finally {
      options.signal?.removeEventListener('abort', onParentAbort);
      if (resumeResolver) {
        resumeResolver();
        resumeResolver = null;
      }
    }
  }

  function pause(): void {
    if (overallState === 'completed' || overallState === 'cancelled' || overallState === 'failed') return;
    paused = true;
    overallState = 'paused';
    auditEvent('scheduler.paused');
  }

  function resume(): void {
    if (overallState === 'completed' || overallState === 'cancelled' || overallState === 'failed') return;
    paused = false;
    overallState = 'running';
    auditEvent('scheduler.resumed');
    if (resumeResolver) {
      resumeResolver();
      resumeResolver = null;
    }
  }

  function cancel(): void {
    if (overallState === 'completed' || overallState === 'cancelled' || overallState === 'failed') return;
    cancelled = true;
    auditEvent('scheduler.cancelled');
    for (const n of nodes.values()) {
      if (n.controller) n.controller.abort();
    }
    if (resumeResolver) {
      resumeResolver();
      resumeResolver = null;
    }
  }

  return { run, pause, resume, cancel, snapshot };
}