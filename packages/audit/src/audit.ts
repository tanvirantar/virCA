import { VirError, generateId, type CorrelationId } from '@virca/core';
import { isSensitiveKey } from '@virca/contracts';

export type AuditOutcome = 'allow' | 'deny' | 'success' | 'failure';

export interface AuditEvent {
  readonly id: string;
  readonly sequence: number;
  readonly time: string;
  readonly actor: string;
  readonly action: string;
  readonly target: string;
  readonly outcome: AuditOutcome;
  readonly correlationId: CorrelationId;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface AuditRecordInput {
  readonly actor: unknown;
  readonly action: unknown;
  readonly target: unknown;
  readonly outcome: unknown;
  readonly correlationId: unknown;
  readonly details?: unknown;
}

export interface AuditLogOptions {
  sink?: (event: AuditEvent) => void;
  clock?: () => number;
  maxEvents?: number;
}

const ALLOWED_INPUT_KEYS = new Set(['actor', 'action', 'target', 'outcome', 'correlationId', 'details']);
const OUTCOMES = new Set<AuditOutcome>(['allow', 'deny', 'success', 'failure']);
const DEFAULT_MAX_EVENTS = 10_000;
const MAX_EVENTS = 100_000;

function fail(message: string): never {
  throw new VirError(message, { code: 'INVALID_AUDIT_EVENT', category: 'validation', retryable: false });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validText(value: unknown, ctx: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength || hasControlCharacters(value)) {
    fail(`${ctx} must be a non-blank string of at most ${maxLength} characters without control characters`);
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}

function cloneDetails(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) fail('details must be a plain object');
  const seen = new WeakSet<object>();
  let nodes = 0;
  const clone = (item: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > 1_000 || depth > 8) fail('details exceed the supported complexity limit');
    if (item === null || typeof item === 'boolean') return item;
    if (typeof item === 'string') {
      if (item.length > 4_096) fail('details contain an oversized string');
      return item;
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail('details contain a non-finite number');
      return item;
    }
    if (typeof item !== 'object') fail('details must contain only JSON-safe values');
    if (seen.has(item)) fail('details must not contain circular references');
    seen.add(item);
    if (Array.isArray(item)) {
      if (item.length > 100) fail('details contain an oversized array');
      const result = item.map((entry) => clone(entry, depth + 1));
      seen.delete(item);
      return result;
    }
    if (!isPlainObject(item)) fail('details must contain only plain objects');
    const keys = Object.keys(item);
    if (keys.length > 100) fail('details contain too many object fields');
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      if (isSensitiveKey(key)) fail('details contains a prohibited sensitive key');
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!descriptor || !('value' in descriptor)) fail('details must not contain accessor properties');
      result[key] = clone(descriptor.value, depth + 1);
    }
    seen.delete(item);
    return result;
  };
  return clone(value, 0) as Record<string, unknown>;
}

export interface AuditLog {
  record(input: AuditRecordInput): AuditEvent;
  list(filter?: { correlationId?: string; actor?: string; action?: string; limit?: number }): readonly AuditEvent[];
}

export function createAuditLog(options: AuditLogOptions = {}): AuditLog {
  const sink = options.sink;
  const clock = options.clock ?? Date.now;
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > MAX_EVENTS) {
    fail(`maxEvents must be an integer between 1 and ${MAX_EVENTS}`);
  }
  const events: AuditEvent[] = [];
  let sequence = 0;

  return {
    record(input: AuditRecordInput): AuditEvent {
      if (!isPlainObject(input)) fail('Audit input must be a plain object');
      for (const key of Object.keys(input)) if (!ALLOWED_INPUT_KEYS.has(key)) fail('Audit input contains unknown field');
      const actor = validText(input.actor, 'actor', 256);
      const action = validText(input.action, 'action', 256);
      const target = validText(input.target, 'target', 1_024);
      if (typeof input.outcome !== 'string' || !OUTCOMES.has(input.outcome as AuditOutcome)) {
        fail('outcome must be one of allow, deny, success, failure');
      }
      const correlationId = validText(input.correlationId, 'correlationId', 256) as CorrelationId;
      const details = cloneDetails(input.details);
      if (sequence >= Number.MAX_SAFE_INTEGER) fail('audit sequence limit reached');
      const timestamp = clock();
      if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 8_640_000_000_000_000) fail('audit clock must return a valid non-negative date timestamp');
      const event: AuditEvent = deepFreeze({
        id: generateId('aud'),
        sequence: sequence + 1,
        time: new Date(timestamp).toISOString(),
        actor, action, target,
        outcome: input.outcome as AuditOutcome,
        correlationId,
        ...(details !== undefined ? { details: deepFreeze(details) } : {}),
      });
      // Commit to memory only after the external sink confirms the event.
      if (sink) sink(event);
      sequence += 1;
      events.push(event);
      if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
      return event;
    },
    list(filter = {}): readonly AuditEvent[] {
      if (!isPlainObject(filter)) fail('Audit filter must be a plain object');
      for (const key of Object.keys(filter)) {
        if (!['correlationId', 'actor', 'action', 'limit'].includes(key)) fail('Audit filter contains unknown field');
      }
      if (filter.correlationId !== undefined) validText(filter.correlationId, 'correlationId filter', 256);
      if (filter.actor !== undefined) validText(filter.actor, 'actor filter', 256);
      if (filter.action !== undefined) validText(filter.action, 'action filter', 256);
      const limit = filter.limit ?? maxEvents;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxEvents) fail('audit list limit is outside the supported range');
      let result = events.slice();
      if (filter.correlationId !== undefined) result = result.filter((e) => e.correlationId === filter.correlationId);
      if (filter.actor !== undefined) result = result.filter((e) => e.actor === filter.actor);
      if (filter.action !== undefined) result = result.filter((e) => e.action === filter.action);
      return Object.freeze(result.slice(-limit));
    },
  };
}
