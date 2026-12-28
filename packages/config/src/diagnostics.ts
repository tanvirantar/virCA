import { isSensitiveKey } from '@virca/contracts';
import type { AppConfig } from './schema.js';

export function describeConfig(config: AppConfig): Record<string, unknown> {
  const redact = (value: unknown): unknown => {
    if (value === null || value === undefined) return value;
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => redact(item));
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redact(val);
      }
    }
    return out;
  };
  return redact(config) as Record<string, unknown>;
}