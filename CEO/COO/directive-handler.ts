import { VirError } from '@virca/core';

export function validateDirectiveInput(input: unknown): void {
  if (!input || typeof input !== 'object') {
    throw new VirError('Invalid directive', { code: 'INVALID_DIRECTIVE', category: 'validation', retryable: false });
  }
}