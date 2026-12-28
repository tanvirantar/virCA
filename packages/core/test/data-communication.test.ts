import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEnvelope,
  createEnvelope,
  createStreamState,
  processIncoming,
  PendingRequestTracker,
  matchResponse,
  classifyFailure,
  createDeadLetter,
  IdempotentConsumerGuard,
  tagMessageTrust,
  redactMessagePayload,
  checkMessageTrust,
  buildDataFlowAuditEvent,
  validateDataReference,
  validatePortContract,
} from '../src/index.js';

describe('data communication', () => {
  it('validates envelope', () => {
    const env = createEnvelope({ messageId: 'm', streamId: 's', sequence: 0, type: 't', payload: {}, correlationId: 'c', owner: 'o', schemaVersion: '1' });
    assert.equal(validateEnvelope(env).valid, true);
  });

  it('orders and dedups', () => {
    let state = createStreamState('s');
    const e0 = createEnvelope({ messageId: 'm0', streamId: 's', sequence: 0, type: 't', payload: {}, correlationId: 'c', owner: 'o', schemaVersion: '1' });
    const r0 = processIncoming(state, e0);
    state = r0.state;
    assert.equal(r0.result.delivered.length, 1);
    const dup = processIncoming(state, e0);
    assert.equal(dup.result.accepted, false);
  });

  it('buffers out of order', () => {
    let state = createStreamState('s');
    const e1 = createEnvelope({ messageId: 'm1', streamId: 's', sequence: 1, type: 't', payload: {}, correlationId: 'c', owner: 'o', schemaVersion: '1' });
    const r1 = processIncoming(state, e1);
    state = r1.state;
    assert.equal(r1.result.reason, 'buffered');
    const e0 = createEnvelope({ messageId: 'm0', streamId: 's', sequence: 0, type: 't', payload: {}, correlationId: 'c', owner: 'o', schemaVersion: '1' });
    const r0 = processIncoming(state, e0);
    assert.equal(r0.result.delivered.length, 2);
  });

  it('tracks pending requests', () => {
    const tracker = new PendingRequestTracker();
    tracker.add({ requestId: 'r', correlationId: 'c', createdAt: 0, timeoutMs: 10 });
    assert.equal(tracker.has('r'), true);
    assert.equal(matchResponse('r', 'r'), true);
    const expired = tracker.checkTimeouts(100);
    assert.deepEqual(expired, ['r']);
  });

  it('classifies failure and dead letter', () => {
    assert.equal(classifyFailure('timeout', ['timeout']), 'retryable');
    const dl = createDeadLetter('m', 's', 'err', 3);
    assert.equal(dl.attempts, 3);
  });

  it('idempotent guard', () => {
    const guard = new IdempotentConsumerGuard();
    assert.equal(guard.check('k'), true);
    assert.equal(guard.check('k'), false);
  });

  it('security redaction and trust', () => {
    const tagged = tagMessageTrust(createEnvelope({ messageId: 'm', streamId: 's', sequence: 0, type: 't', payload: {}, correlationId: 'c', owner: 'o', schemaVersion: '1' }), 'trusted');
    assert.equal(checkMessageTrust(tagged.trust, 'trusted'), true);
    const redacted = redactMessagePayload({ password: 'x', a: 1 });
    assert.equal(redacted.password, '[redacted]');
  });

  it('builds audit event', () => {
    const ev = buildDataFlowAuditEvent({ eventId: 'e', type: 'flow', details: { token: 'secret' } });
    assert.equal((ev.details as any).token, '[redacted]');
  });

  it('validates data reference and port', () => {
    assert.equal(validateDataReference({ id: 'i', version: '1', owner: 'o' }).valid, true);
    const contract = { name: 'p', direction: 'in' as const, owner: 'o', requiredFields: ['id'] };
    const adapter = { name: 'p', direction: 'in' as const, owner: 'o', fields: ['id'] };
    assert.equal(validatePortContract(adapter, contract).valid, true);
  });
});
