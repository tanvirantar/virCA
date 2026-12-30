import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCorrelationContext, getCurrentCorrelationId, runWithCorrelation } from '../src/correlation.js';

describe('correlation context integrity', () => {
  it('validates identifiers and callbacks', () => {
    assert.throws(() => runWithCorrelation({ correlationId: '' }, () => undefined), /Correlation ID/i);
    assert.throws(() => runWithCorrelation({ correlationId: 'x'.repeat(257) }, () => undefined), /Correlation ID/i);
    assert.throws(() => runWithCorrelation({ correlationId: 'ok', traceId: 42 } as any, () => undefined), /fields must be strings/i);
    assert.throws(() => runWithCorrelation({ correlationId: 'ok' }, null as any), /callback must be a function/i);
  });

  it('keeps a frozen snapshot across asynchronous work', async () => {
    const context: any = { correlationId: 'original', traceId: 'trace-a' };
    const pending = runWithCorrelation(context, async () => {
      await Promise.resolve();
      return getCorrelationContext();
    });
    context.correlationId = 'mutated';
    const active = await pending;
    assert.equal(active?.correlationId, 'original');
    assert.equal(Object.isFrozen(active), true);
    assert.equal(getCurrentCorrelationId('fallback'), 'fallback');
  });
});
