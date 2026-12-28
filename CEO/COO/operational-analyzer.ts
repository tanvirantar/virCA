import { VirError } from '@virca/core';

export function validateWorkPackages(input: { objective: string; workPackages: unknown }): void {
  if (typeof input.objective !== 'string' || input.objective.trim().length === 0) {
    throw new VirError('Objective must be non-blank', { code: 'INVALID_OBJECTIVE', category: 'validation', retryable: false });
  }
  if (!Array.isArray(input.workPackages)) {
    throw new VirError('workPackages must be an array', { code: 'INVALID_INPUT', category: 'validation', retryable: false });
  }
}

export function classifyTask(workPackages: unknown[]): string {
  if (!Array.isArray(workPackages)) return 'single-domain';
  if (workPackages.length <= 1) return 'single-domain';
  return 'multi-domain';
}