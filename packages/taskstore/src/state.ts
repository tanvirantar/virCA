import { VirError } from '@virca/core';

export type TaskState = 'queued' | 'ready' | 'running' | 'blocked' | 'completed' | 'failed' | 'cancelled';

export const ALLOWED_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  queued: ['ready', 'blocked', 'cancelled'],
  ready: ['running', 'blocked', 'cancelled'],
  blocked: ['ready', 'cancelled'],
  running: ['completed', 'failed', 'cancelled', 'blocked'],
  completed: [],
  failed: [],
  cancelled: [],
};

export function canTransition(from: TaskState, to: TaskState): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: TaskState, to: TaskState): void {
  if (!canTransition(from, to)) {
    throw new VirError(`Invalid task transition: ${from} -> ${to}`, {
      code: 'INVALID_TRANSITION',
      category: 'validation',
      retryable: false,
    });
  }
}