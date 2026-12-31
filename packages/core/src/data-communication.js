// Data Flow and Communication Architecture (Plan 5.21)
export function validateEnvelope(input) {
    const errors = [];
    if (typeof input !== 'object' || input === null)
        return { valid: false, errors: ['envelope must be object'] };
    const obj = input;
    const required = ['messageId', 'streamId', 'sequence', 'type', 'payload', 'correlationId', 'owner', 'schemaVersion'];
    for (const key of required) {
        if (!(key in obj) || obj[key] === undefined || obj[key] === null)
            errors.push(`missing ${key}`);
    }
    if (typeof obj.sequence !== 'number' || !Number.isInteger(obj.sequence) || obj.sequence < 0)
        errors.push('invalid sequence');
    if (typeof obj.owner !== 'string' || obj.owner.trim() === '')
        errors.push('invalid owner');
    return { valid: errors.length === 0, errors };
}
export function createEnvelope(input) {
    const timestamp = input.clock ? input.clock() : new Date().toISOString();
    const { clock: _clock, ...rest } = input;
    return { ...rest, timestamp };
}
export function createStreamState(streamId) {
    return { streamId, lastSequence: -1, seen: new Set(), buffer: new Map() };
}
export function processIncoming(state, envelope) {
    if (state.seen.has(envelope.sequence)) {
        return { state, result: { accepted: false, reason: 'duplicate', delivered: [] } };
    }
    const seen = new Set(state.seen);
    seen.add(envelope.sequence);
    if (envelope.sequence === state.lastSequence + 1) {
        const buffer = new Map(state.buffer);
        const delivered = [envelope];
        let next = envelope.sequence + 1;
        while (buffer.has(next)) {
            const buffered = buffer.get(next);
            delivered.push(buffered);
            buffer.delete(next);
            next += 1;
        }
        const nextState = { streamId: state.streamId, lastSequence: next - 1, seen, buffer };
        return { state: nextState, result: { accepted: true, delivered } };
    }
    if (envelope.sequence > state.lastSequence + 1) {
        const buffer = new Map(state.buffer);
        buffer.set(envelope.sequence, envelope);
        const nextState = { streamId: state.streamId, lastSequence: state.lastSequence, seen, buffer };
        return { state: nextState, result: { accepted: true, reason: 'buffered', delivered: [] } };
    }
    const buffer = new Map(state.buffer);
    const nextState = { streamId: state.streamId, lastSequence: state.lastSequence, seen, buffer };
    return { state: nextState, result: { accepted: false, reason: 'out-of-order', delivered: [] } };
}
export class PendingRequestTracker {
    pending = new Map();
    add(req) {
        this.pending.set(req.requestId, req);
    }
    resolve(requestId) {
        return this.pending.delete(requestId);
    }
    checkTimeouts(now) {
        const expired = [];
        for (const [id, req] of this.pending.entries()) {
            if (now - req.createdAt > req.timeoutMs) {
                expired.push(id);
                this.pending.delete(id);
            }
        }
        return expired;
    }
    has(requestId) {
        return this.pending.has(requestId);
    }
    size() {
        return this.pending.size;
    }
}
export function matchResponse(requestId, responseId) {
    return requestId === responseId;
}
export function classifyFailure(errorCode, retryableCodes) {
    return retryableCodes.includes(errorCode) ? 'retryable' : 'non-retryable';
}
export function createDeadLetter(messageId, streamId, reason, attempts, clock) {
    return { messageId, streamId, reason, attempts, timestamp: clock ? clock() : new Date().toISOString() };
}
export class IdempotentConsumerGuard {
    seen = new Set();
    check(key) {
        if (this.seen.has(key))
            return false;
        this.seen.add(key);
        return true;
    }
    reset(key) {
        this.seen.delete(key);
    }
}
export function tagMessageTrust(envelope, trust) {
    return { envelope, trust };
}
const SENSITIVE_KEYS = ['password', 'token', 'secret', 'key', 'authorization'];
export function redactMessagePayload(payload) {
    const out = {};
    for (const [k, v] of Object.entries(payload)) {
        if (SENSITIVE_KEYS.some((s) => k.toLowerCase().includes(s)))
            out[k] = '[redacted]';
        else
            out[k] = v;
    }
    return out;
}
export function checkMessageTrust(trust, required) {
    if (required === 'trusted')
        return trust === 'trusted';
    return true;
}
export function buildDataFlowAuditEvent(input) {
    const timestamp = input.clock ? input.clock() : new Date().toISOString();
    const { clock: _clock, details, ...rest } = input;
    const redacted = details ? redactMessagePayload(details) : undefined;
    return { ...rest, ...(redacted !== undefined ? { details: redacted } : {}), timestamp };
}
export function validateDataReference(ref, expectedOwner) {
    const errors = [];
    if (typeof ref !== 'object' || ref === null)
        return { valid: false, errors: ['ref must be object'] };
    const obj = ref;
    if (typeof obj.id !== 'string' || obj.id.trim() === '')
        errors.push('invalid id');
    if (typeof obj.version !== 'string' || obj.version.trim() === '')
        errors.push('invalid version');
    if (typeof obj.owner !== 'string' || obj.owner.trim() === '')
        errors.push('invalid owner');
    if (expectedOwner !== undefined && obj.owner !== expectedOwner)
        errors.push('owner mismatch');
    if (obj.path !== undefined && (typeof obj.path !== 'string' || obj.path.includes('..')))
        errors.push('unsafe path');
    return { valid: errors.length === 0, errors };
}
export function validatePortContract(adapter, contract) {
    const errors = [];
    if (adapter.name !== contract.name)
        errors.push('name mismatch');
    if (adapter.direction !== contract.direction)
        errors.push('direction mismatch');
    if (adapter.owner !== contract.owner)
        errors.push('owner mismatch');
    for (const field of contract.requiredFields) {
        if (!adapter.fields.includes(field))
            errors.push(`missing field ${field}`);
    }
    return { valid: errors.length === 0, errors };
}
//# sourceMappingURL=data-communication.js.map