import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  coreOk,
  coreErr,
  wrapCoreError,
  serializeCoreError,
  generateCorrelationId,
  validateCorrelationId,
  createCoreContext,
  deriveChildContext,
  resolveConfig,
  evaluateFlag,
  createEventEnvelope,
  HookRegistry,
  runLifecycle,
  buildLogRecord,
  buildSpan,
  buildMetric,
  tagTrust,
  checkTrustBoundary,
  propagateTrust,
  validateInitOrder,
} from '../src/index.js';

describe('@virca/core shared core', () => {
  it('creates ok result', () => {
    const r = coreOk(5);
    assert.equal(r.ok, true);
    assert.equal(r.value, 5);
  });

  it('creates err result', () => {
    const r = coreErr({ code: 'E', category: 'validation', message: 'bad', retryable: false });
    assert.equal(r.ok, false);
  });

  it('wraps error', () => {
    const e = wrapCoreError(new Error('boom'), 'ctx');
    assert.equal(e.code, 'INTERNAL_UNHANDLED_ERROR');
  });

  it('serializes error', () => {
    const e = { code: 'E', category: 'validation' as const, message: 'm', retryable: false };
    const s = serializeCoreError(e);
    assert.equal(s.code, 'E');
  });

  it('generates and validates correlation id', () => {
    const id = generateCorrelationId();
    assert.equal(validateCorrelationId(id), true);
  });

  it('creates and derives context', () => {
    const parent = createCoreContext({ actorId: 'u1' });
    const child = deriveChildContext(parent);
    assert.equal(child.parentCorrelationId, parent.correlationId);
    assert.equal(child.actorId, 'u1');
  });

  it('resolves config', () => {
    const r = resolveConfig(10, 20);
    assert.equal(r.value, 20);
    assert.equal(r.source, 'override');
  });

  it('evaluates flag', () => {
    const flag = { key: 'f', enabled: true, rolloutPercentage: 100 };
    assert.equal(evaluateFlag(flag, {}), true);
  });

  it('creates event envelope', () => {
    const e = createEventEnvelope('test', generateCorrelationId(), { a: 1 });
    assert.equal(e.type, 'test');
  });

  it('dispatches hooks', async () => {
    const reg = new HookRegistry();
    let called = false;
    reg.register('t', () => { called = true; });
    await reg.dispatch(createEventEnvelope('t', generateCorrelationId(), {}));
    assert.equal(called, true);
  });

  it('runs lifecycle', async () => {
    let started = false;
    await runLifecycle({ onStart: () => { started = true; } }, 'start');
    assert.equal(started, true);
  });

  it('builds log record', () => {
    const rec = buildLogRecord('info', 'msg', undefined, { password: 'secret' });
    assert.equal((rec.fields as any).password, '[redacted]');
  });

  it('builds span', () => {
    const span = buildSpan('op', 't1', 's1');
    assert.equal(span.name, 'op');
  });

  it('builds metric', () => {
    const m = buildMetric('cpu', 10, 'percent');
    assert.equal(m.value, 10);
  });

  it('tags and checks trust', () => {
    const tagged = tagTrust('data', 'trusted');
    assert.equal(checkTrustBoundary(tagged.trust, 'trusted'), true);
    const propagated = propagateTrust(tagged, (v) => v.toUpperCase());
    assert.equal(propagated.value, 'DATA');
  });

  it('validates init order', () => {
    const result = validateInitOrder([{ name: 'core', dependencies: [] }, { name: 'app', dependencies: ['core'] }]);
    assert.equal(result.valid, true);
    const bad = validateInitOrder([{ name: 'core', dependencies: ['app'] }, { name: 'app', dependencies: ['core'] }]);
    assert.equal(bad.valid, false);
  });
});
