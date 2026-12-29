export type RecoveryCategory =
  | 'permission'
  | 'not_found'
  | 'conflict'
  | 'timeout'
  | 'rate_limit'
  | 'network'
  | 'validation'
  | 'unknown';

export interface FailureRecoveryAdvice {
  category: RecoveryCategory;
  retrySafe: false;
  guidance: string[];
}

export function classifyFailure(value: unknown): RecoveryCategory {
  const message = typeof value === 'string'
    ? value
    : value && typeof value === 'object'
      ? String((value as any).error ?? (value as any).message ?? JSON.stringify(value))
      : String(value ?? '');
  const lower = message.toLowerCase();
  if (/permission|denied|not authorized|forbidden|approval required/.test(lower)) return 'permission';
  if (/not found|enoent|does not exist|unknown file|unknown tool/.test(lower)) return 'not_found';
  if (/conflict|revision|already exists|stale|out of date/.test(lower)) return 'conflict';
  if (/timeout|timed out|deadline/.test(lower)) return 'timeout';
  if (/rate.?limit|too many requests|429/.test(lower)) return 'rate_limit';
  if (/network|econn|socket|fetch failed|connection/.test(lower)) return 'network';
  if (/invalid|validation|malformed|must be|expected /.test(lower)) return 'validation';
  return 'unknown';
}

/**
 * Provides a recovery path but never authorizes automatic retries. The caller
 * must inspect state and obtain fresh permission where needed before acting.
 */
export function adviseFailureRecovery(value: unknown): FailureRecoveryAdvice {
  const category = classifyFailure(value);
  const guidance: Record<RecoveryCategory, string[]> = {
    permission: ['Do not retry or bypass the permission decision.', 'Explain the denied action and request explicit approval only if it is still needed.'],
    not_found: ['Re-check the exact path, identifier, and repository root using read-only inspection.', 'If the target is absent, choose an existing valid target or ask for the missing information.'],
    conflict: ['Reload the current state and compare revisions before changing anything.', 'Reconcile concurrent changes; do not overwrite stale data blindly.'],
    timeout: ['Check whether the operation completed before the timeout.', 'Retry only after confirming its outcome and using a bounded timeout.'],
    rate_limit: ['Wait for the provider or service retry window.', 'Reduce request frequency and preserve the current task state.'],
    network: ['Check connectivity and whether the remote operation may already have succeeded.', 'Retry only after determining whether the operation is safe and idempotent.'],
    validation: ['Read the validation error and correct the input against the declared schema.', 'Do not repeat the same malformed request.'],
    unknown: ['Inspect the exact error and relevant state with read-only tools.', 'Choose a materially different approach; do not repeat the same failed action unchanged.'],
  };
  return { category, retrySafe: false, guidance: guidance[category] };
}

export const planFailureRecovery = adviseFailureRecovery;
