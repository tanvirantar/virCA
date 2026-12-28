import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<string>();

export function runWithCorrelation<T>(correlationId: string, fn: () => T | Promise<T>): T | Promise<T> {
  return storage.run(correlationId, fn);
}

export function currentCorrelation(): string | undefined {
  return storage.getStore();
}