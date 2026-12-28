import type { CorrelationId } from '@virca/core';

export interface WorkerContext {
  correlationId: CorrelationId | string;
  logger?: {
    debug?: (...args: unknown[]) => void;
    info?: (...args: unknown[]) => void;
    warn?: (...args: unknown[]) => void;
    error?: (...args: unknown[]) => void;
  };
  signal?: AbortSignal;
  deadline?: number;
  invokeProvider?: (request: unknown) => Promise<unknown>;
  invokeWorker?: (workerId: string, input: unknown) => Promise<unknown>;
}

export interface Worker {
  id: string;
  name: string;
  capability: string;
  validateInput(input: unknown): void;
  execute(context: WorkerContext, input: unknown): Promise<unknown>;
}