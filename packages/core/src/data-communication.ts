// Data Flow and Communication Architecture (Plan 5.21)

// 1. Message/event envelope
export interface DataMessageEnvelope<T = unknown> {
  readonly messageId: string;
  readonly streamId: string;
  readonly sequence: number;
  readonly type: string;
  readonly payload: T;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly owner: string;
  readonly schemaVersion: string;
  readonly timestamp: string;
}

export interface EnvelopeValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateEnvelope(input: unknown): EnvelopeValidationResult {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) return { valid: false, errors: ['envelope must be object'] };
  const obj = input as Record<string, unknown>;
  const required = ['messageId', 'streamId', 'sequence', 'type', 'payload', 'correlationId', 'owner', 'schemaVersion'];
  for (const key of required) {
    if (!(key in obj) || obj[key] === undefined || obj[key] === null) errors.push(`missing ${key}`);
  }
  if (typeof obj.sequence !== 'number' || !Number.isInteger(obj.sequence) || obj.sequence < 0) errors.push('invalid sequence');
  if (typeof obj.owner !== 'string' || obj.owner.trim() === '') errors.push('invalid owner');
  return { valid: errors.length === 0, errors };
}

export function createEnvelope<T>(input: Omit<DataMessageEnvelope<T>, 'timestamp'> & { clock?: () => string }): DataMessageEnvelope<T> {
  const timestamp = input.clock ? input.clock() : new Date().toISOString();
  const { clock: _clock, ...rest } = input;
  return { ...rest, timestamp };
}

// 2. Ordering and delivery
export interface StreamOrderState {
  readonly streamId: string;
  readonly lastSequence: number;
  readonly seen: Set<number>;
  readonly buffer: Map<number, DataMessageEnvelope>;
}

export function createStreamState(streamId: string): StreamOrderState {
  return { streamId, lastSequence: -1, seen: new Set(), buffer: new Map() };
}

export interface DeliveryResult {
  readonly accepted: boolean;
  readonly reason?: string;
  readonly delivered: DataMessageEnvelope[];
}

export function processIncoming(state: StreamOrderState, envelope: DataMessageEnvelope): { state: StreamOrderState; result: DeliveryResult } {
  if (state.seen.has(envelope.sequence)) {
    return { state, result: { accepted: false, reason: 'duplicate', delivered: [] } };
  }
  const seen = new Set(state.seen);
  seen.add(envelope.sequence);
  if (envelope.sequence === state.lastSequence + 1) {
    const buffer = new Map(state.buffer);
    const delivered: DataMessageEnvelope[] = [envelope];
    let next = envelope.sequence + 1;
    while (buffer.has(next)) {
      const buffered = buffer.get(next)!;
      delivered.push(buffered);
      buffer.delete(next);
      next += 1;
    }
    const nextState: StreamOrderState = { streamId: state.streamId, lastSequence: next - 1, seen, buffer };
    return { state: nextState, result: { accepted: true, delivered } };
  }
  if (envelope.sequence > state.lastSequence + 1) {
    const buffer = new Map(state.buffer);
    buffer.set(envelope.sequence, envelope);
    const nextState: StreamOrderState = { streamId: state.streamId, lastSequence: state.lastSequence, seen, buffer };
    return { state: nextState, result: { accepted: true, reason: 'buffered', delivered: [] } };
  }
  const buffer = new Map(state.buffer);
  const nextState: StreamOrderState = { streamId: state.streamId, lastSequence: state.lastSequence, seen, buffer };
  return { state: nextState, result: { accepted: false, reason: 'out-of-order', delivered: [] } };
}

// 3. Async request/response
export interface PendingRequest {
  readonly requestId: string;
  readonly correlationId: string;
  readonly createdAt: number;
  readonly timeoutMs: number;
}

export class PendingRequestTracker {
  private readonly pending = new Map<string, PendingRequest>();
  add(req: PendingRequest): void {
    this.pending.set(req.requestId, req);
  }
  resolve(requestId: string): boolean {
    return this.pending.delete(requestId);
  }
  checkTimeouts(now: number): string[] {
    const expired: string[] = [];
    for (const [id, req] of this.pending.entries()) {
      if (now - req.createdAt > req.timeoutMs) {
        expired.push(id);
        this.pending.delete(id);
      }
    }
    return expired;
  }
  has(requestId: string): boolean {
    return this.pending.has(requestId);
  }
  size(): number {
    return this.pending.size;
  }
}

export function matchResponse(requestId: string, responseId: string): boolean {
  return requestId === responseId;
}

// 4. Failure handling
export type RetryableClassification = 'retryable' | 'non-retryable';

export function classifyFailure(errorCode: string, retryableCodes: readonly string[]): RetryableClassification {
  return retryableCodes.includes(errorCode) ? 'retryable' : 'non-retryable';
}

export interface DeadLetterRecord {
  readonly messageId: string;
  readonly streamId: string;
  readonly reason: string;
  readonly attempts: number;
  readonly timestamp: string;
}

export function createDeadLetter(messageId: string, streamId: string, reason: string, attempts: number, clock?: () => string): DeadLetterRecord {
  return { messageId, streamId, reason, attempts, timestamp: clock ? clock() : new Date().toISOString() };
}

export class IdempotentConsumerGuard {
  private readonly seen = new Set<string>();
  check(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
  reset(key: string): void {
    this.seen.delete(key);
  }
}

// 5. Security
export type DataTrustLevel = 'trusted' | 'untrusted';

export interface TrustTaggedMessage<T = unknown> {
  readonly envelope: DataMessageEnvelope<T>;
  readonly trust: DataTrustLevel;
}

export function tagMessageTrust<T>(envelope: DataMessageEnvelope<T>, trust: DataTrustLevel): TrustTaggedMessage<T> {
  return { envelope, trust };
}

const SENSITIVE_KEYS = ['password', 'token', 'secret', 'key', 'authorization'];

export function redactMessagePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s))) out[k] = '[redacted]';
    else out[k] = v;
  }
  return out;
}

export function checkMessageTrust(trust: DataTrustLevel, required: DataTrustLevel): boolean {
  if (required === 'trusted') return trust === 'trusted';
  return true;
}

// 6. Observability
export interface DataFlowAuditEvent {
  readonly eventId: string;
  readonly type: string;
  readonly streamId?: string;
  readonly messageId?: string;
  readonly correlationId?: string;
  readonly timestamp: string;
  readonly details?: Record<string, unknown>;
}

export function buildDataFlowAuditEvent(input: Omit<DataFlowAuditEvent, 'timestamp'> & { clock?: () => string }): DataFlowAuditEvent {
  const timestamp = input.clock ? input.clock() : new Date().toISOString();
  const { clock: _clock, details, ...rest } = input;
  const redacted = details ? redactMessagePayload(details) : undefined;
  return { ...rest, ...(redacted !== undefined ? { details: redacted } : {}), timestamp };
}

// 7. Storage handoff
export interface DataReference {
  readonly id: string;
  readonly version: string;
  readonly owner: string;
  readonly path?: string;
}

export interface DataReferenceValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export function validateDataReference(ref: unknown, expectedOwner?: string): DataReferenceValidationResult {
  const errors: string[] = [];
  if (typeof ref !== 'object' || ref === null) return { valid: false, errors: ['ref must be object'] };
  const obj = ref as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.trim() === '') errors.push('invalid id');
  if (typeof obj.version !== 'string' || obj.version.trim() === '') errors.push('invalid version');
  if (typeof obj.owner !== 'string' || obj.owner.trim() === '') errors.push('invalid owner');
  if (expectedOwner !== undefined && obj.owner !== expectedOwner) errors.push('owner mismatch');
  if (obj.path !== undefined && (typeof obj.path !== 'string' || obj.path.includes('..'))) errors.push('unsafe path');
  return { valid: errors.length === 0, errors };
}

// 8. API contract validation
export interface PortContract {
  readonly name: string;
  readonly direction: 'in' | 'out' | 'bidirectional';
  readonly owner: string;
  readonly requiredFields: string[];
}

export interface PortAdapter {
  readonly name: string;
  readonly direction: 'in' | 'out' | 'bidirectional';
  readonly owner: string;
  readonly fields: string[];
}

export function validatePortContract(adapter: PortAdapter, contract: PortContract): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (adapter.name !== contract.name) errors.push('name mismatch');
  if (adapter.direction !== contract.direction) errors.push('direction mismatch');
  if (adapter.owner !== contract.owner) errors.push('owner mismatch');
  for (const field of contract.requiredFields) {
    if (!adapter.fields.includes(field)) errors.push(`missing field ${field}`);
  }
  return { valid: errors.length === 0, errors };
}
