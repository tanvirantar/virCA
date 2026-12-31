import { containsCredentials, isSensitiveKey } from '@virca/contracts';
import type { AppConfig } from './schema.js';

const MAX_DEPTH = 8;
const MAX_NODES = 2_000;
const MAX_ITEMS = 100;
const MAX_STRING = 8_192;

export function describeConfig(config: AppConfig): Record<string, unknown> {
  const seen = new WeakSet<object>();
  let nodes = 0;
  const redact = (value: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > MAX_NODES || depth > MAX_DEPTH) return '[TRUNCATED]';
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return value;
    if (typeof value === 'string') {
      const bounded = value.length > MAX_STRING ? value.slice(0, MAX_STRING) + '[TRUNCATED]' : value;
      return containsCredentials(bounded) ? '[REDACTED]' : bounded;
    }
    if (typeof value !== 'object') return '[UNSUPPORTED]';
    if (seen.has(value)) return '[CIRCULAR]';
    seen.add(value);
    if (Array.isArray(value)) {
      const result = value.slice(0, MAX_ITEMS).map((item) => redact(item, depth + 1));
      if (value.length > MAX_ITEMS) result.push('[TRUNCATED]');
      seen.delete(value);
      return result;
    }
    const result: Record<string, unknown> = {};
    let count = 0;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (count >= MAX_ITEMS) { result.__truncated = true; break; }
      result[key] = isSensitiveKey(key) ? '[REDACTED]' : redact(item, depth + 1);
      count += 1;
    }
    seen.delete(value);
    return result;
  };
  return redact(config, 0) as Record<string, unknown>;
}
