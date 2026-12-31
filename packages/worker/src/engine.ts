import { VirError } from '@virca/core';
import { validateWorkerResult } from '@virca/contracts';
import type { Worker, WorkerContext } from './types.js';

export type WorkerRunStatus = 'success' | 'failure' | 'timeout' | 'cancelled';

export interface WorkerExecutionMetrics {
  workerId: string;
  status: WorkerRunStatus;
  durationMs: number;
  /** Provider-reported token usage, when a trusted extractor is configured. */
  tokensUsed?: number;
}

export interface WorkerExecutionResult {
  status: WorkerRunStatus;
  output?: unknown;
  error?: VirError;
  durationMs: number;
  metrics?: WorkerExecutionMetrics;
}

export interface WorkerEngineOptions {
  registry: { get(id: string): Worker | undefined } | Map<string, Worker> | Record<string, Worker>;
  policy?: { check: (input: { actor: unknown; action: string; resource: string }) => { allowed: boolean; reason: string } };
  audit?: { record: (input: any) => any };
  logger?: { debug?: (...a: unknown[]) => void; info?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void; error?: (...a: unknown[]) => void };
  clock?: () => number;
  /** Optional provider-specific usage extractor; never guesses token counts. */
  measureTokens?: (output: unknown) => number | undefined;
  /** Receives one bounded metrics event per worker run; callback failures are isolated. */
  onMetrics?: (metrics: WorkerExecutionMetrics) => void;
}

export interface WorkerLeaseGuard {
  /** Renews and validates ownership of the durable task lease. */
  renew: () => void | Promise<void>;
  /** Heartbeat interval; must be shorter than the lease TTL. */
  intervalMs: number;
}

export interface RunInput {
  workerId: string;
  input: unknown;
  actor: unknown;
  correlationId: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  lease?: WorkerLeaseGuard;
}

function lookupWorker(registry: WorkerEngineOptions['registry'], id: string): Worker | undefined {
  if (registry instanceof Map) return registry.get(id);
  if (typeof (registry as { get?: (id: string) => Worker | undefined }).get === 'function') {
    return (registry as { get: (id: string) => Worker | undefined }).get(id);
  }
  return (registry as Record<string, Worker>)[id];
}

/** Reads only explicit provider-reported usage fields; never estimates from text length. */
export function extractReportedTokenUsage(output: unknown): number | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return undefined;
  const root = output as Record<string, unknown>;
  const candidates: unknown[] = [root.usage, root.tokenUsage, root.token_usage];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const usage = candidate as Record<string, unknown>;
    const totals = [usage.total_tokens, usage.totalTokens, usage.total_token_count, usage.totalTokenCount];
    for (const total of totals) if (typeof total === 'number' && Number.isFinite(total) && total >= 0) return total;
    const pairs = [
      [usage.prompt_tokens, usage.completion_tokens],
      [usage.input_tokens, usage.output_tokens],
      [usage.inputTokens, usage.outputTokens],
    ];
    for (const [input, outputTokens] of pairs) {
      if (typeof input === 'number' && Number.isFinite(input) && input >= 0 &&
          typeof outputTokens === 'number' && Number.isFinite(outputTokens) && outputTokens >= 0) return input + outputTokens;
    }
  }
  return undefined;
}

function freezeResult(r: WorkerExecutionResult): WorkerExecutionResult {
  return Object.freeze({ ...r }) as WorkerExecutionResult;
}

const MAX_OUTPUT_NODES = 10_000;
const MAX_OUTPUT_DEPTH = 16;
const MAX_OUTPUT_ARRAY = 1_000;
const MAX_OUTPUT_KEYS = 256;
const MAX_OUTPUT_STRING = 1_048_576;

function snapshotOutput(value: unknown): unknown {
  const seen = new Set<object>();
  let nodes = 0;
  function visit(input: unknown, depth: number): unknown {
    if (++nodes > MAX_OUTPUT_NODES || depth > MAX_OUTPUT_DEPTH) {
      throw new VirError('Worker output exceeds the supported structure limit', {
        code: 'OUTPUT_LIMIT_EXCEEDED', category: 'validation', retryable: false,
      });
    }
    if (input === undefined || input === null || typeof input === 'boolean') return input;
    if (typeof input === 'string') {
      if (input.length > MAX_OUTPUT_STRING) throw new VirError('Worker output contains an oversized string', {
        code: 'OUTPUT_LIMIT_EXCEEDED', category: 'validation', retryable: false,
      });
      return input;
    }
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) throw new VirError('Worker output contains a non-finite number', {
        code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
      });
      return input;
    }
    if (typeof input !== 'object') throw new VirError('Worker output must contain JSON-safe values', {
      code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
    });
    if (seen.has(input)) throw new VirError('Worker output cannot contain circular references', {
      code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
    });
    seen.add(input);
    try {
      if (Array.isArray(input)) {
        if (input.length > MAX_OUTPUT_ARRAY) throw new VirError('Worker output array is oversized', {
          code: 'OUTPUT_LIMIT_EXCEEDED', category: 'validation', retryable: false,
        });
        const descriptors = Object.getOwnPropertyDescriptors(input);
        const keys = Object.keys(descriptors).filter((key) => key !== 'length');
        if (keys.length !== input.length) throw new VirError('Worker output cannot contain sparse or extended arrays', {
          code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
        });
        const result: unknown[] = [];
        for (let i = 0; i < input.length; i++) {
          const descriptor = descriptors[String(i)];
          if (!descriptor || !('value' in descriptor)) throw new VirError('Worker output cannot contain accessors', {
            code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
          });
          result.push(visit(descriptor.value, depth + 1));
        }
        return Object.freeze(result);
      }
      const prototype = Object.getPrototypeOf(input);
      if (prototype !== Object.prototype && prototype !== null) throw new VirError('Worker output must use plain objects', {
        code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
      });
      const descriptors = Object.getOwnPropertyDescriptors(input);
      const keys = Reflect.ownKeys(descriptors);
      if (keys.length > MAX_OUTPUT_KEYS || keys.some((key) => typeof key !== 'string')) {
        throw new VirError('Worker output contains unsupported or excessive fields', {
          code: 'OUTPUT_LIMIT_EXCEEDED', category: 'validation', retryable: false,
        });
      }
      const result: Record<string, unknown> = {};
      for (const key of keys as string[]) {
        const descriptor = descriptors[key]!;
        if (!descriptor.enumerable || !('value' in descriptor)) throw new VirError('Worker output cannot contain accessors or hidden fields', {
          code: 'INVALID_OUTPUT', category: 'validation', retryable: false,
        });
        result[key] = visit(descriptor.value, depth + 1);
      }
      return Object.freeze(result);
    } finally { seen.delete(input); }
  }
  try { return visit(value, 0); }
  catch (error) {
    if (error instanceof VirError) throw error;
    throw new VirError('Worker output could not be safely inspected', {
      code: 'INVALID_OUTPUT', category: 'validation', retryable: false, cause: error,
    });
  }
}

export function createWorkerEngine(options: WorkerEngineOptions): { run: (input: RunInput) => Promise<WorkerExecutionResult> } {
  const clock = options.clock ?? (() => Date.now());
  const timeoutDefault = 30000;

  async function run(input: RunInput): Promise<WorkerExecutionResult> {
    const start = clock();
    const workerId = input.workerId;
    const correlationId = input.correlationId;
    const timeoutMs = input.timeoutMs ?? timeoutDefault;
    let status: WorkerRunStatus = 'success';
    let output: unknown;
    let error: VirError | undefined;

    const worker = lookupWorker(options.registry, workerId);
    if (!worker) {
      status = 'failure';
      error = new VirError(`Unknown worker: ${workerId}`, { code: 'UNKNOWN_WORKER', category: 'validation', retryable: false });
    } else {
      // validate input
      let inputOk = true;
      try {
        worker.validateInput(input.input);
      } catch (err) {
        inputOk = false;
        status = 'failure';
        error = err instanceof VirError ? err : new VirError('Input validation failed', { code: 'INVALID_INPUT', category: 'validation', retryable: false, cause: err });
      }
      if (inputOk) {
        // policy check
        let allowed = true;
        if (options.policy) {
          try {
            const d = options.policy.check({ actor: input.actor, action: 'worker:run', resource: workerId });
            allowed = d.allowed;
          } catch {
            allowed = false;
          }
        }
        if (!allowed) {
          status = 'failure';
          error = new VirError('Policy denied', { code: 'POLICY_DENIED', category: 'policy' as never, retryable: false });
        } else {
          // Execute with one bounded timer and parent cancellation relay.
          if (input.signal?.aborted) {
            status = 'cancelled';
            error = new VirError('Worker cancelled before execution', { code: 'CANCELLED', category: 'cancellation', retryable: false });
          } else if (input.lease && (!Number.isSafeInteger(input.lease.intervalMs) || input.lease.intervalMs < 100)) {
            status = 'failure';
            error = new VirError('Lease heartbeat interval must be a safe integer of at least 100ms', {
              code: 'INVALID_LEASE_HEARTBEAT', category: 'validation', retryable: false,
            });
          } else if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            status = 'failure';
            error = new VirError('Worker timeout must be a finite positive number', { code: 'INVALID_TIMEOUT', category: 'validation', retryable: false });
          } else {
            const controller = new AbortController();
            let timedOut = false;
            let leaseLost = false;
            let heartbeat: ReturnType<typeof setInterval> | undefined;
            let heartbeatRunning = false;
            let heartbeatPromise: Promise<void> | undefined;
            let rejectAbort: ((reason: Error) => void) | undefined;
            const abortPromise = new Promise<never>((_, reject) => { rejectAbort = reject; });
            const onParentAbort = () => {
              controller.abort(input.signal?.reason);
              rejectAbort?.(Object.assign(new Error('Worker cancelled'), { name: 'AbortError' }));
            };
            input.signal?.addEventListener('abort', onParentAbort, { once: true });
            const timer = setTimeout(() => {
              timedOut = true;
              controller.abort(new Error('Worker timed out'));
              rejectAbort?.(new Error('timeout'));
            }, timeoutMs);
            const ctx: WorkerContext = {
              correlationId,
              signal: controller.signal,
              deadline: clock() + timeoutMs,
            };
            if (options.logger) ctx.logger = options.logger;
            try {
              if (input.signal?.aborted) {
                onParentAbort();
              } else {
                if (input.lease) {
                  try {
                    await Promise.race([Promise.resolve().then(() => input.lease!.renew()), abortPromise]);
                  } catch (err) {
                    if (timedOut || input.signal?.aborted) throw err;
                    leaseLost = true;
                    controller.abort(err);
                    throw new VirError('Worker lease was lost before execution', {
                      code: 'TASK_LEASE_LOST', category: 'conflict', retryable: false, cause: err,
                    });
                  }
                  heartbeat = setInterval(() => {
                    if (heartbeatRunning || leaseLost || controller.signal.aborted) return;
                    heartbeatRunning = true;
                    heartbeatPromise = Promise.resolve().then(() => input.lease!.renew()).catch((err) => {
                      if (!timedOut && !input.signal?.aborted) {
                        leaseLost = true;
                        controller.abort(err);
                        rejectAbort?.(Object.assign(new Error('Worker lease lost'), { name: 'LeaseLostError' }));
                      }
                    }).finally(() => { heartbeatRunning = false; });
                  }, input.lease.intervalMs);
                }
                const res = await Promise.race([worker.execute(ctx, input.input), abortPromise]);
                // Do not accept a fast worker result while a lease renewal is
                // still in flight; confirm ownership once more at handoff.
                if (input.lease) {
                  // Stop scheduling heartbeats before draining the in-flight
                  // renewal, then perform exactly one serialized handoff check.
                  if (heartbeat) {
                    clearInterval(heartbeat);
                    heartbeat = undefined;
                  }
                  if (heartbeatPromise) await Promise.race([heartbeatPromise, abortPromise]);
                  if (leaseLost) throw Object.assign(new Error('Worker lease lost'), { name: 'LeaseLostError' });
                  try {
                    await Promise.race([Promise.resolve().then(() => input.lease!.renew()), abortPromise]);
                  } catch (err) {
                    if (timedOut || input.signal?.aborted) throw err;
                    leaseLost = true;
                    throw Object.assign(new Error('Worker lease lost at result handoff'), { name: 'LeaseLostError', cause: err });
                  }
                }
                // A worker may resolve concurrently with parent cancellation or timeout.
                // Re-check both terminal signals before validating or publishing its output.
                if (timedOut) throw new Error('timeout');
                if (input.signal?.aborted || controller.signal.aborted) {
                  throw Object.assign(new Error('Worker cancelled before result handoff'), { name: 'AbortError' });
                }
                if (res && typeof res === 'object' && res !== null && 'status' in (res as Record<string, unknown>)) {
                  try {
                    validateWorkerResult(res);
                  } catch (err) {
                    status = 'failure';
                    error = err instanceof VirError ? err : new VirError('Malformed worker output', { code: 'INVALID_OUTPUT', category: 'validation', retryable: false, cause: err });
                  }
                }
                if (timedOut) throw new Error('timeout');
                if (input.signal?.aborted || controller.signal.aborted) {
                  throw Object.assign(new Error('Worker cancelled before result publication'), { name: 'AbortError' });
                }
                if (status === 'success') {\n                  try { output = snapshotOutput(res); }\n                  catch (err) {\n                    status = 'failure';\n                    error = err instanceof VirError ? err : new VirError('Worker output could not be safely copied', { code: 'INVALID_OUTPUT', category: 'validation', retryable: false, cause: err });\n                  }\n                }
              }
            } catch (err) {
              if (timedOut) {
                status = 'timeout';
                error = new VirError('Worker timed out', { code: 'TIMEOUT', category: 'timeout', retryable: true });
              } else if (leaseLost || (err instanceof Error && err.name === 'LeaseLostError')) {
                status = 'failure';
                output = undefined;
                error = new VirError('Worker result rejected because durable lease ownership was lost', {
                  code: 'TASK_LEASE_LOST', category: 'conflict', retryable: false, cause: err,
                });
              } else if (input.signal?.aborted || controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
                status = 'cancelled';
                error = new VirError('Worker cancelled', { code: 'CANCELLED', category: 'cancellation', retryable: false });
              } else {
                status = 'failure';
                error = err instanceof VirError ? err : new VirError('Worker execution failed', { code: 'WORKER_ERROR', category: 'execution', retryable: false, cause: err });
              }
            } finally {
              clearTimeout(timer);
              if (heartbeat) clearInterval(heartbeat);
              input.signal?.removeEventListener('abort', onParentAbort);
            }
          }
          // if malformed output set status failure already
        }
      }
    }

    const durationMs = clock() - start;
    const metrics: WorkerExecutionMetrics = { workerId, status, durationMs };
    if (output !== undefined) {
      try {
        const measured = (options.measureTokens ?? extractReportedTokenUsage)(output);
        if (measured !== undefined && Number.isFinite(measured) && measured >= 0) metrics.tokensUsed = measured;
      } catch {
        // Metrics extraction is observational and must not change worker outcome.
      }
    }
    if (options.onMetrics) {
      try { options.onMetrics({ ...metrics }); } catch {
        // Monitoring must never change the execution result.
      }
    }
    const result: WorkerExecutionResult = { status, durationMs, metrics };
    if (output !== undefined) result.output = output;
    if (error) result.error = error;

    // audit
    if (options.audit) {
      try {
        options.audit.record({
          actor: (input.actor && typeof input.actor === 'object' && 'id' in (input.actor as Record<string, unknown>)) ? String((input.actor as Record<string, unknown>).id) : String(input.actor),
          action: 'worker.run',
          target: workerId,
          outcome: status,
          correlationId,
          details: { workerId, actorId: (input.actor && typeof input.actor === 'object' && 'id' in (input.actor as Record<string, unknown>)) ? (input.actor as Record<string, unknown>).id : input.actor, status, durationMs },
        });
      } catch {
        // ignore
      }
    }

    deepFreeze(result);
    return freezeResult(result);
  }

  return { run };
}