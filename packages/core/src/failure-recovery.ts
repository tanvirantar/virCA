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
export interface RecoveryStrategyCandidate {
  name: string;
  description?: string;
  readOnly?: boolean;
  needsPermission?: boolean;
  destructive?: boolean;
}

export interface RecoveryStrategySelection {
  category: RecoveryCategory;
  inspectFirst: true;
  automaticExecutionAllowed: false;
  alternatives: Array<{ name: string; reason: string }>;
  blocked: Array<{ name: string; reason: string }>;
}

const CATEGORY_HINTS: Record<RecoveryCategory, string[]> = {
  permission: ['inspect', 'read', 'list', 'status'],
  not_found: ['list', 'glob', 'grep', 'read', 'search', 'inspect'],
  conflict: ['read', 'status', 'diff', 'inspect', 'git'],
  timeout: ['status', 'read', 'inspect'],
  rate_limit: ['status', 'read', 'inspect'],
  network: ['status', 'read', 'inspect'],
  validation: ['read', 'inspect', 'schema', 'help'],
  unknown: ['read', 'inspect', 'list', 'status'],
};

/**
 * Ranks already-available alternatives for model consideration. It never
 * executes a candidate, grants permission, or treats a write as a safe retry.
 */
export function selectRecoveryStrategies(
  failure: unknown,
  attemptedToolName: string,
  candidates: readonly RecoveryStrategyCandidate[],
): RecoveryStrategySelection {
  const category = classifyFailure(failure);
  const hints = CATEGORY_HINTS[category];
  const alternatives: RecoveryStrategySelection['alternatives'] = [];
  const blocked: RecoveryStrategySelection['blocked'] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const name = typeof candidate?.name === 'string' ? candidate.name.trim() : '';
    if (!name || name === attemptedToolName || seen.has(name)) continue;
    seen.add(name);
    if (candidate.destructive) {
      blocked.push({ name, reason: 'destructive alternatives are not suggested for automatic recovery' });
      continue;
    }
    if (candidate.needsPermission) {
      blocked.push({ name, reason: 'requires a fresh explicit permission decision' });
      continue;
    }
    const searchable = (name + ' ' + String(candidate.description ?? '')).toLowerCase();
    const matched = hints.filter((hint) => searchable.includes(hint));
    if (candidate.readOnly === true && matched.length > 0) {
      alternatives.push({ name, reason: 'read-only inspection relevant to ' + category + ' failure' });
    }
  }
  alternatives.sort((a, b) => {
    const aIndex = hints.findIndex((hint) => (a.name + ' ' + a.reason).toLowerCase().includes(hint));
    const bIndex = hints.findIndex((hint) => (b.name + ' ' + b.reason).toLowerCase().includes(hint));
    return aIndex - bIndex || a.name.localeCompare(b.name);
  });
  return { category, inspectFirst: true, automaticExecutionAllowed: false, alternatives: alternatives.slice(0, 5), blocked };
}

export const chooseRecoveryStrategy = selectRecoveryStrategies;
