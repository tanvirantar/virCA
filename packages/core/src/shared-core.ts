import { generateId, isValidId } from './id.js';

// Result / error model

export type CoreErrorCategory =
  | 'validation'
  | 'authorization'
  | 'unavailable'
  | 'timeout'
  | 'conflict'
  | 'resource_limit'
  | 'external'
  | 'internal';

export interface CoreError {
  readonly code: string;
  readonly category: CoreErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
  readonly correlationId?: string;
  readonly details?: Record<string, unknown>;
}

export interface CoreResult<T, E = CoreError> {
  readonly ok: boolean;
  readonly value?: T;
  readonly error?: E;
}

export function coreOk<T>(value: T): CoreResult<T, never> {
  return { ok: true, value };
}

export function coreErr<E>(error: E): CoreResult<never, E> {
  return { ok: false, error };
}

export function wrapCoreError(err: unknown, context?: string): CoreError {
  if (typeof err === 'object' && err !== null && 'code' in err && 'category' in err && 'message' in err) {
    return err as CoreError;
  }
  if (err instanceof Error) {
    return {
      code: 'INTERNAL_UNHANDLED_ERROR',
      category: 'internal',
      message: context ? `${context}: ${err.message}` : err.message,
      retryable: false,
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    category: 'internal',
    message: context ? `${context}: ${String(err)}` : String(err),
    retryable: false,
  };
}

export function serializeCoreError(err: CoreError): Record<string, unknown> {
  return {
    code: err.code,
    category: err.category,
    message: err.message,
    retryable: err.retryable,
    correlationId: err.correlationId,
    details: err.details,
  };
}

// Identity / context / correlation

export function generateCorrelationId(): string {
  return generateId('cor');
}

export function validateCorrelationId(id: string): boolean {
  return isValidId(id, 'cor');
}

export interface CoreContext {
  readonly correlationId: string;
  readonly parentCorrelationId?: string;
  readonly actorId?: string;
  readonly traceId?: string;
}

export function createCoreContext(overrides?: Partial<CoreContext>): CoreContext {
  const correlationId = overrides?.correlationId ?? generateCorrelationId();
  const ctx: CoreContext = {
    correlationId,
    ...(overrides?.parentCorrelationId !== undefined ? { parentCorrelationId: overrides.parentCorrelationId } : {}),
    ...(overrides?.actorId !== undefined ? { actorId: overrides.actorId } : {}),
    ...(overrides?.traceId !== undefined ? { traceId: overrides.traceId } : {}),
  };
  return ctx;
}

export function deriveChildContext(parent: CoreContext, overrides?: Partial<CoreContext>): CoreContext {
  const base: Record<string, unknown> = { parentCorrelationId: parent.correlationId };
  if (parent.actorId !== undefined) base.actorId = parent.actorId;
  if (parent.traceId !== undefined) base.traceId = parent.traceId;
  return createCoreContext({ ...(base as Partial<CoreContext>), ...overrides });
}

// Configuration and feature flags

export interface ConfigResolution<T> {
  readonly value: T;
  readonly source: 'default' | 'override';
}

export function resolveConfig<T>(defaultValue: T, override?: T): ConfigResolution<T> {
  if (override !== undefined) return { value: override, source: 'override' };
  return { value: defaultValue, source: 'default' };
}

export interface FeatureFlagContext {
  readonly userId?: string;
  readonly tenant?: string;
  readonly environment?: string;
}

export interface FeatureFlag {
  readonly key: string;
  readonly enabled: boolean;
  readonly rolloutPercentage?: number;
}

export function evaluateFlag(flag: FeatureFlag, context: FeatureFlagContext): boolean {
  if (!flag.enabled) return false;
  if (flag.rolloutPercentage === undefined) return true;
  // deterministic-ish: hash userId or tenant
  const seed = context.userId ?? context.tenant ?? '';
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return (hash % 100) < flag.rolloutPercentage;
}

// Eventing and lifecycle hooks

export interface EventEnvelope<T = unknown> {
  readonly id: string;
  readonly type: string;
  readonly correlationId: string;
  readonly payload: T;
  readonly timestamp: string;
}

export function createEventEnvelope<T>(type: string, correlationId: string, payload: T): EventEnvelope<T> {
  return { id: generateId('evt'), type, correlationId, payload, timestamp: new Date().toISOString() };
}

export type EventHandler<T = unknown> = (event: EventEnvelope<T>) => void | Promise<void>;

export class HookRegistry {
  private readonly handlers = new Map<string, EventHandler[]>();

  register(type: string, handler: EventHandler): void {
    const list = this.handlers.get(type) ?? [];
    list.push(handler);
    this.handlers.set(type, list);
  }

  async dispatch<T>(event: EventEnvelope<T>): Promise<void> {
    const handlers = this.handlers.get(event.type) ?? [];
    for (const h of handlers) {
      await h(event);
    }
  }

  listTypes(): string[] {
    return [...this.handlers.keys()];
  }
}

export interface LifecycleHooks {
  onStart?: () => void | Promise<void>;
  onStop?: () => void | Promise<void>;
}

export async function runLifecycle(hooks: LifecycleHooks, phase: 'start' | 'stop'): Promise<void> {
  if (phase === 'start') await hooks.onStart?.();
  else await hooks.onStop?.();
}

// Observability primitives

export interface LogRecord {
  readonly level: 'debug' | 'info' | 'warn' | 'error';
  readonly message: string;
  readonly correlationId?: string;
  readonly fields?: Record<string, unknown>;
  readonly timestamp: string;
}

const SENSITIVE_KEYS = ['password', 'token', 'secret', 'key', 'authorization'];

function redactFields(fields?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!fields) return undefined;
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s))) {
      result[k] = '[redacted]';
    } else {
      result[k] = v;
    }
  }
  return result;
}

export function buildLogRecord(
  level: LogRecord['level'],
  message: string,
  correlationId?: string,
  fields?: Record<string, unknown>,
): LogRecord {
  const rec: LogRecord = {
    level,
    message,
    ...(correlationId !== undefined ? { correlationId } : {}),
    ...(fields !== undefined && redactFields(fields) !== undefined ? { fields: redactFields(fields)! } : {}),
    timestamp: new Date().toISOString(),
  };
  return rec;
}

export interface SpanRecord {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly startedAt: string;
}

export function buildSpan(name: string, traceId: string, spanId: string, parentSpanId?: string): SpanRecord {
  return {
    name,
    traceId,
    spanId,
    ...(parentSpanId !== undefined ? { parentSpanId } : {}),
    startedAt: new Date().toISOString(),
  };
}

export interface MetricRecord {
  readonly name: string;
  readonly value: number;
  readonly unit?: string;
  readonly tags?: Record<string, string>;
  readonly timestamp: string;
}

export function buildMetric(name: string, value: number, unit?: string, tags?: Record<string, string>): MetricRecord {
  return {
    name,
    value,
    ...(unit !== undefined ? { unit } : {}),
    ...(tags !== undefined ? { tags } : {}),
    timestamp: new Date().toISOString(),
  };
}

// Security and trust boundary

export type TrustLevel = 'trusted' | 'untrusted';

export interface TrustTagged<T> {
  readonly value: T;
  readonly trust: TrustLevel;
}

export function tagTrust<T>(value: T, trust: TrustLevel): TrustTagged<T> {
  return { value, trust };
}

export function checkTrustBoundary(inputTrust: TrustLevel, requiredTrust: TrustLevel): boolean {
  if (requiredTrust === 'trusted') return inputTrust === 'trusted';
  return true;
}

export function propagateTrust<T>(tagged: TrustTagged<T>, transform: (v: T) => T): TrustTagged<T> {
  return { value: transform(tagged.value), trust: tagged.trust };
}

// Dependency and initialization rules

export interface InitModule {
  readonly name: string;
  readonly dependencies: string[];
}

export interface InitValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateInitOrder(modules: readonly InitModule[]): InitValidationResult {
  const errors: string[] = [];
  const names = new Set(modules.map((m) => m.name));
  for (const m of modules) {
    for (const dep of m.dependencies) {
      if (!names.has(dep)) errors.push(`unknown dependency ${dep} for ${m.name}`);
      if (dep === m.name) errors.push(`self dependency ${m.name}`);
    }
  }
  // cycle detection
  const adj = new Map(modules.map((m) => [m.name, m.dependencies]));
  const visited = new Set<string>();
  const stack = new Set<string>();
  const path: string[] = [];
  const cycles: string[][] = [];
  function dfs(node: string): void {
    if (stack.has(node)) {
      const idx = path.indexOf(node);
      cycles.push(path.slice(idx));
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    stack.add(node);
    path.push(node);
    for (const next of adj.get(node) ?? []) dfs(next);
    path.pop();
    stack.delete(node);
  }
  for (const m of modules) dfs(m.name);
  for (const c of cycles) errors.push(`cycle: ${c.join(' -> ')}`);
  // forbidden: core depends on departments? check names
  for (const m of modules) {
    if (m.name === 'core' || m.name === 'shared-core') {
      for (const dep of m.dependencies) {
        if (dep.includes('department') || dep === 'CEO' || dep === 'COO') {
          errors.push(`forbidden dependency ${dep} for ${m.name}`);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}
