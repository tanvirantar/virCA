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
  let message = '';
  try {
    if (typeof value === 'string') message = value;
    else if (value && typeof value === 'object') {
      const item = value as Record<string, unknown>;
      const direct = item.error ?? item.message;
      message = typeof direct === 'string' ? direct : JSON.stringify(value) ?? '';
    } else message = String(value ?? '');
  } catch { message = ''; }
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

export interface RecoveryLedgerEntry {
  toolName: string;
  category: RecoveryCategory;
  fingerprint: string;
  failures: number;
  lastFailure: string;
}

export interface RecoveryLedger {
  entries: RecoveryLedgerEntry[];
}

/**
 * Canonicalizes JSON-like tool arguments without invoking accessors or trusting
 * proxy traps. Ambiguous, cyclic, oversized, or non-plain values are not
 * fingerprinted; callers must not treat them as the same operation.
 */
export function recoveryArgumentFingerprint(value: unknown): string | undefined {
  const active = new WeakSet<object>();
  let visited = 0;
  let characters = 0;
  function encode(input: unknown, depth: number): string | undefined {
    if (++visited > 10_000 || depth > 32) return undefined;
    let part: string | undefined;
    if (input === null) part = 'null';
    else if (typeof input === 'string') part = JSON.stringify(input);
    else if (typeof input === 'boolean') part = input ? 'true' : 'false';
    else if (typeof input === 'number') part = Number.isFinite(input) ? String(input) : undefined;
    else if (typeof input !== 'object' || input === undefined) return undefined;
    else {
      const object = input as object;
      if (active.has(object)) return undefined;
      active.add(object);
      try {
        if (Array.isArray(object)) {
          const length = object.length;
          if (!Number.isSafeInteger(length) || length > 1_000) return undefined;
          const values: string[] = [];
          for (let index = 0; index < length; index++) {
            const descriptor = Object.getOwnPropertyDescriptor(object, String(index));
            if (!descriptor) { values.push('null'); continue; }
            if (!('value' in descriptor)) return undefined;
            const encoded = encode(descriptor.value, depth + 1);
            if (encoded === undefined) return undefined;
            values.push(encoded);
          }
          part = '[' + values.join(',') + ']';
        } else {
          const prototype = Object.getPrototypeOf(object);
          if (prototype !== Object.prototype && prototype !== null) return undefined;
          const keys = Object.keys(object);
          if (keys.length > 1_000) return undefined;
          const values: string[] = [];
          for (const key of keys.sort()) {
            const descriptor = Object.getOwnPropertyDescriptor(object, key);
            if (!descriptor || !('value' in descriptor)) return undefined;
            const encoded = encode(descriptor.value, depth + 1);
            if (encoded === undefined) return undefined;
            values.push(JSON.stringify(key) + ':' + encoded);
          }
          part = '{' + values.join(',') + '}';
        }
      } catch {
        return undefined;
      } finally {
        active.delete(object);
      }
    }
    characters += part.length;
    return characters <= 12_000 ? part : undefined;
  }
  try { return encode(value, 0); } catch { return undefined; }
}

let uncomparableFingerprintSequence = 0;

export function createRecoveryLedger(): RecoveryLedger {
  return { entries: [] };
}

/** Records failures only in the current run; no cross-session learning or sensitive persistence. */
export function recordRecoveryFailure(
  ledger: RecoveryLedger,
  toolName: string,
  args: unknown,
  failure: unknown,
): RecoveryLedgerEntry {
  const category = classifyFailure(failure);
  const fingerprint = recoveryArgumentFingerprint(args) ?? 'uncomparable:' + (++uncomparableFingerprintSequence);
  let entry = ledger.entries.find((item) =>
    item.toolName === toolName && item.category === category && item.fingerprint === fingerprint);
  if (!entry) {
    entry = { toolName, category, fingerprint, failures: 0, lastFailure: '' };
    ledger.entries.push(entry);
  }
  entry.failures++;
  try {
    const detail = failure && typeof failure === 'object'
      ? (failure as any).error ?? (failure as any).message ?? category
      : failure ?? category;
    entry.lastFailure = (typeof detail === 'string' ? detail : String(detail)).slice(0, 300);
  } catch {
    entry.lastFailure = category;
  }
  if (ledger.entries.length > 50) ledger.entries.splice(0, ledger.entries.length - 50);
  return entry;
}

export function recordRecoverySuccess(ledger: RecoveryLedger, toolName: string, args: unknown): void {
  const fingerprint = recoveryArgumentFingerprint(args);\n  if (fingerprint === undefined) return;
  ledger.entries = ledger.entries.filter((item) => !(item.toolName === toolName && item.fingerprint === fingerprint));
}

export function summarizeRecoveryLedger(ledger: RecoveryLedger): string[] {
  return ledger.entries
    .filter((entry) => entry.failures >= 2)
    .map((entry) => entry.toolName + ' repeatedly failed (' + entry.category + ', ' + entry.failures +
      ' attempts). Do not repeat the same arguments; inspect current state and choose a materially different approach.');
}

export interface RecoveryHistoryHint {
  toolName: string;
  category: string;
  failures: number;
}

/**
 * Re-ranks safe inspection alternatives using project recovery history.
 * A previously unreliable tool is deprioritized, never automatically blocked:
 * historical failures may be stale or caused by different arguments.
 */
export function adaptRecoveryStrategies(
  selection: RecoveryStrategySelection,
  history: readonly RecoveryHistoryHint[],
): RecoveryStrategySelection {
  const counts = new Map<string, number>();
  for (const item of history) {
    if (!item || typeof item.toolName !== 'string' || !Number.isInteger(item.failures) || item.failures < 1) continue;
    if (item.category !== selection.category) continue;
    counts.set(item.toolName, Math.max(counts.get(item.toolName) ?? 0, item.failures));
  }
  const alternatives = selection.alternatives.map((item) => {
    const failures = counts.get(item.name) ?? 0;
    return failures >= 2
      ? { ...item, reason: item.reason + '; historically failed ' + failures + ' times for this failure category, so use only if fresh inspection supports it' }
      : item;
  }).sort((a, b) => {
    const aRisk = counts.get(a.name) ?? 0;
    const bRisk = counts.get(b.name) ?? 0;
    return (aRisk >= 2 ? 1 : 0) - (bRisk >= 2 ? 1 : 0) || aRisk - bRisk || a.name.localeCompare(b.name);
  });
  return { ...selection, alternatives };
}
