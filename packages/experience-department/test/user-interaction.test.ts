import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateChannel,
  validateInteractionTransition,
  captureIntent,
  buildClarification,
  buildConfirmation,
  bindApproval,
  isExpired,
  createSession,
  switchSessionSafe,
  isSessionExpired,
  buildProgress,
  buildResponse,
  mapErrorToUser,
  buildCancelRequest,
  checkInteractionAccessibility,
  redactUserMessage,
  validateInteractionContract,
} from '../src/index.js';

describe('user interaction architecture', () => {
  it('validates channel and transition', () => {
    assert.equal(validateChannel({ channelId: 'c', type: 'cli', supportsText: true, supportsKeyboard: true }), true);
    assert.equal(validateInteractionTransition('received', 'intent_resolved').allowed, true);
    assert.equal(validateInteractionTransition('completed', 'executing').allowed, false);
  });

  it('captures intent and clarification', () => {
    const intent = captureIntent('maybe do x or y');
    assert.equal(intent.ambiguous, true);
    assert.ok(buildClarification(intent));
  });

  it('confirmation binding and expiry', () => {
    const req = buildConfirmation('delete', 'file', 'risk', new Date(Date.now() + 10000).toISOString());
    assert.equal(bindApproval({ action: 'delete', target: 'file' }, req), true);
    assert.equal(isExpired(req, new Date(Date.now() - 1000).toISOString()), false);
  });

  it('session handling', () => {
    const s = createSession('s1', 'ctx', new Date(Date.now() + 10000).toISOString());
    assert.equal(switchSessionSafe(s, 's2', new Date().toISOString()), true);
    assert.equal(isSessionExpired(s, new Date(Date.now() + 20000).toISOString()), true);
  });

  it('progress and response', () => {
    const p = buildProgress('executing', 'working', 50, true);
    assert.equal(p.uncertain, true);
    const r = buildResponse('done', 'success', 'detail', ['a']);
    assert.equal(r.status, 'success');
  });

  it('maps error', () => {
    const e = mapErrorToUser('E', 'msg', true, 'retry');
    assert.equal(e.nextStep, 'retry');
  });

  it('cancel request', () => {
    const c = buildCancelRequest('i1', 'user');
    assert.equal(c.interactionId, 'i1');
  });

  it('accessibility and privacy', () => {
    assert.equal(checkInteractionAccessibility({ textFirst: true, keyboardNavigable: true }), true);
    assert.equal(redactUserMessage('password=secret'), '[redacted]=[redacted]');
  });

  it('validates contract', () => {
    const contract = { channelTypes: ['cli'], requiredFields: ['id'], supportsConfirmation: true, supportsCancellation: true, accessibilityRequired: true };
    const adapter = { channelId: 'c', type: 'cli', fields: ['id'], supportsConfirmation: true, supportsCancellation: true, accessibility: { textFirst: true, keyboardNavigable: true } };
    assert.equal(validateInteractionContract(adapter, contract).valid, true);
  });
});
