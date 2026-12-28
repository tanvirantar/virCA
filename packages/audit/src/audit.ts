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

const ALLOWED_INPUT_KEYS = new Set(['actor', 'action', 'target', 'outcome', 'correlationId', 'details']);
const OUTCOMES = new Set<AuditOutcome>(['allow', 'deny', 'success', 'failure']);

function fail(message: string): never {
  throw new VirError(message, {
    code: 'INVALID_AUDIT_EVENT',
    category: 'validation',
    retryable: false,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function nonBlankString(value: unknown, ctx: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(`${ctx} must be a non-blank string`);
  }
  return value;
}

function validateDetails(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) fail('details must be a plain object');
  for (const key of Object.keys(value)) {
    if (isSensitiveKey(key)) fail('details contains a prohibited sensitive key');
  }
  // deep freeze copy
  return value as Record<string, unknown>;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return Object.freeze(value);
}

export interface AuditLog {
  record(input: AuditRecordInput): AuditEvent;
  list(filter?: {
    correlationId?: string;
    actor?: string;
    action?: string;
  }): readonly AuditEvent[];
}

export function createAuditLog(options: { sink?: (event: AuditEvent) => void } = {}): AuditLog {
  const sink = options.sink;
  const events: AuditEvent[] = [];
  let sequence = 0;

  return {
    record(input: AuditRecordInput): AuditEvent {
      if (!isPlainObject(input)) fail('Audit input must be a plain object');
      for (const key of Object.keys(input)) {
        if (!ALLOWED_INPUT_KEYS.has(key)) fail('Audit input contains unknown field');
      }
      const actor = nonBlankString(input['actor'], 'actor');
      const action = nonBlankString(input['action'], 'action');
      const target = nonBlankString(input['target'], 'target');
      const outcomeRaw = input['outcome'];
      if (typeof outcomeRaw !== 'string' || !OUTCOMES.has(outcomeRaw as AuditOutcome)) {
        fail('outcome must be one of allow, deny, success, failure');
      }
      const outcome = outcomeRaw as AuditOutcome;
      const correlationIdRaw = input['correlationId'];
      if (typeof correlationIdRaw !== 'string' || correlationIdRaw.trim().length === 0) {
        fail('correlationId must be a non-blank string');
      }
      const correlationId = correlationIdRaw as CorrelationId;
      const details = validateDetails(input['details']);

      sequence += 1;
      const event: AuditEvent = {
        id: generateId('aud'),
        sequence,
        time: new Date().toISOString(),
        actor,
        action,
        target,
        outcome,
        correlationId,
        ...(details !== undefined ? { details: deepFreeze({ ...details }) } : {}),
      };
      const frozen = deepFreeze({ ...event }) as AuditEvent;
      events.push(frozen);
      if (sink) sink(frozen);
      return frozen;
    },
    list(filter = {}): readonly AuditEvent[] {
      let result = events.slice();
      if (filter.correlationId !== undefined) {
        result = result.filter((e) => e.correlationId === filter.correlationId);
      }
      if (filter.actor !== undefined) {
        result = result.filter((e) => e.actor === filter.actor);
      }
      if (filter.action !== undefined) {
        result = result.filter((e) => e.action === filter.action);
      }
      // return frozen copies in sequence order
      return Object.freeze(result.map((e) => deepFreeze({ ...e }))) as readonly AuditEvent[];
    },
  };
}