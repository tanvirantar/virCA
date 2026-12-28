import { VirError } from '@virca/core';
import { validateWorkerResult } from '@virca/contracts';
import type { Worker, WorkerContext } from './types.js';

export type WorkerRunStatus = 'success' | 'failure' | 'timeout' | 'cancelled';

export interface WorkerExecutionResult {
  status: WorkerRunStatus;
  output?: unknown;
  error?: VirError;
  durationMs: number;
}

export interface WorkerEngineOptions {
  registry: { get(id: string): Worker | undefined } | Map<string, Worker> | Record<string, Worker>;
  policy?: { check: (input: { actor: unknown; action: string; resource: string }) => { allowed: boolean; reason: string } };
  audit?: { record: (input: any) => any };
  logger?: { debug?: (...a: unknown[]) => void; info?: (...a: unknown[]) => void; warn?: (...a: unknown[]) => void; error?: (...a: unknown[]) => void };
  clock?: () => number;
}

export interface RunInput {
  workerId: string;
  input: unknown;
  actor: unknown;
  correlationId: string;
  timeoutMs?: number;
}

function lookupWorker(registry: WorkerEngineOptions['registry'], id: string): Worker | undefined {
  if (registry instanceof Map) return registry.get(id);
  if (typeof (registry as { get?: (id: string) => Worker | undefined }).get === 'function') {
    return (registry as { get: (id: string) => Worker | undefined }).get(id);
  }
  return (registry as Record<string, Worker>)[id];
}

function freezeResult(r: WorkerExecutionResult): WorkerExecutionResult {
  return Object.freeze({ ...r }) as WorkerExecutionResult;
}

function deepFreeze(value: unknown): void {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const k of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[k]);
    }
    if (Array.isArray(value)) for (const item of value) deepFreeze(item);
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
          // execute with timeout
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          let timedOut = false;
          const timeoutPromise = new Promise<never>((_, reject) => {
            setTimeout(() => {
              timedOut = true;
              controller.abort();
              reject(new Error('timeout'));
            }, timeoutMs);
          });
          const ctx: WorkerContext = {
            correlationId,
            signal: controller.signal,
            deadline: clock() + timeoutMs,
          };
          if (options.logger) ctx.logger = options.logger;
          try {
            const res = await Promise.race([worker.execute(ctx, input.input), timeoutPromise]);
            // validate output if it looks like a WorkerResult
            if (res && typeof res === 'object' && res !== null && 'status' in (res as Record<string, unknown>)) {
              try {
                validateWorkerResult(res);
              } catch (err) {
                status = 'failure';
                error = err instanceof VirError ? err : new VirError('Malformed worker output', { code: 'INVALID_OUTPUT', category: 'validation', retryable: false, cause: err });
                output = undefined;
                // skip success
                status = 'failure';
              }
            }
            if (status === 'success') {
              output = res;
            }
          } catch (err) {
            if (timedOut || controller.signal.aborted) {
              // distinguish timeout vs cancelled
              if (timedOut) {
                status = 'timeout';
                error = new VirError('Worker timed out', { code: 'TIMEOUT', category: 'timeout', retryable: true });
              } else {
                status = 'cancelled';
                error = new VirError('Worker cancelled', { code: 'CANCELLED', category: 'cancellation', retryable: false });
              }
            } else if (err instanceof Error && err.name === 'AbortError') {
              status = 'cancelled';
              error = new VirError('Worker cancelled', { code: 'CANCELLED', category: 'cancellation', retryable: false });
            } else {
              status = 'failure';
              error = err instanceof VirError ? err : new VirError('Worker execution failed', { code: 'WORKER_ERROR', category: 'execution', retryable: false, cause: err });
            }
          } finally {
            clearTimeout(timer);
          }
          // if malformed output set status failure already
        }
      }
    }

    const durationMs = clock() - start;
    const result: WorkerExecutionResult = { status, durationMs };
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