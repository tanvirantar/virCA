import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { VirError } from '@virca/core';
import {
  createLogger,
  runWithCorrelation,
  currentCorrelation,
  createAuditLog,
} from '../src/index.js';

describe('@virca/audit - Logger', () => {
  it('level filtering drops below-level records', () => {
    const sink: Record<string, unknown>[] = [];
    const logger = createLogger({ level: 'warn', sink: (r) => sink.push(r) });
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    assert.equal(sink.length, 2);
    assert.equal(sink[0]!.level, 'warn');
    assert.equal(sink[1]!.level, 'error');
  });

  it('child bindings isolated from parent', () => {
    const sink: Record<string, unknown>[] = [];
    const parent = createLogger({ sink: (r) => sink.push(r), bindings: { a: 1 } });
    const child = parent.child({ b: 2 });
    child.info('msg');
    parent.info('msg2');
    assert.equal(sink[0]!.a, 1);
    assert.equal(sink[0]!.b, 2);
    assert.equal(sink[1]!.a, 1);
    assert.equal(sink[1]!.b, undefined);
  });

  it('redacts sensitive keys and credential strings', () => {
    const secret = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghij';
    const sink: Record<string, unknown>[] = [];
    const logger = createLogger({ sink: (r) => sink.push(r) });
    logger.info('msg', { apiKey: secret, nested: { token: 'x', plain: secret } });
    const out = JSON.stringify(sink);
    assert.equal(out.includes(secret), false);
    assert.equal(sink[0]!.apiKey, '[REDACTED]');
    const nested = sink[0]!.nested as Record<string, unknown>;
    assert.equal(nested.token, '[REDACTED]');
    assert.equal(nested.plain, '[REDACTED]');
  });

  it('default sink writes JSON line to stdout (smoke)', () => {
    // Just ensure createLogger works without sink
    const logger = createLogger({ level: 'error' });
    assert.ok(logger);
  });
});

describe('@virca/audit - Tracing', () => {
  it('correlation survives an await', async () => {
    await runWithCorrelation('cor_123', async () => {
      assert.equal(currentCorrelation(), 'cor_123');
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(currentCorrelation(), 'cor_123');
    });
  });

  it('correlation cleared after throw', () => {
    try {
      runWithCorrelation('cor_999', () => {
        throw new Error('boom');
      });
    } catch {
      // ignore
    }
    assert.equal(currentCorrelation(), undefined);
  });

  it('correlation undefined outside run', () => {
    assert.equal(currentCorrelation(), undefined);
  });
});

describe('@virca/audit - Audit Log', () => {
  function validInput(overrides: Record<string, unknown> = {}): import('../src/audit.js').AuditRecordInput {
    return {
      actor: 'user-1',
      action: 'read',
      target: 'doc-1',
      outcome: 'success',
      correlationId: 'cor_1234567890',
      ...overrides,
    };
  }

  function expectValidationError(fn: () => void, expectedSubstring?: string): void {
    assert.throws(() => fn(), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      if (expectedSubstring) {
        assert(
          (err as VirError).message.includes(expectedSubstring),
          `expected "${(err as VirError).message}" to include "${expectedSubstring}"`,
        );
      }
      return true;
    });
  }

  it('records a valid event with generated id and sequence', () => {
    const log = createAuditLog();
    const ev = log.record(validInput());
    assert.equal(typeof ev.id, 'string');
    assert.equal(ev.sequence, 1);
    assert.equal(ev.actor, 'user-1');
    assert.equal(ev.outcome, 'success');
    assert.equal(Object.isFrozen(ev), true);
  });

  it('sequence increases', () => {
    const log = createAuditLog();
    const e1 = log.record(validInput());
    const e2 = log.record(validInput());
    assert.equal(e1.sequence, 1);
    assert.equal(e2.sequence, 2);
    assert.ok(e2.sequence > e1.sequence);
  });

  it('rejects blank actor', () => {
    const log = createAuditLog();
    expectValidationError(() => log.record(validInput({ actor: '   ' })), 'non-blank');
  });

  it('rejects bad outcome', () => {
    const log = createAuditLog();
    expectValidationError(() => log.record(validInput({ outcome: 'maybe' })), 'outcome');
  });

  it('rejects sensitive key in details', () => {
    const log = createAuditLog();
    expectValidationError(
      () => log.record(validInput({ details: { apiKey: 'secret' } })),
      'sensitive',
    );
  });

  it('rejects unknown extra field', () => {
    const log = createAuditLog();
    expectValidationError(() => log.record({ ...validInput(), extra: 1 } as unknown as import('../src/audit.js').AuditRecordInput), 'unknown field');
  });

  it('stored events are frozen', () => {
    const log = createAuditLog();
    const ev = log.record(validInput());
    assert.equal(Object.isFrozen(ev), true);
    if (ev.details !== undefined) {
      assert.equal(Object.isFrozen(ev.details), true);
    }
  });

  it('filtering by correlationId', () => {
    const log = createAuditLog();
    log.record(validInput({ correlationId: 'cor_aaaaaa' }));
    log.record(validInput({ correlationId: 'cor_bbbbbb' }));
    const filtered = log.list({ correlationId: 'cor_aaaaaa' });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]!.correlationId, 'cor_aaaaaa');
  });

  it('filtering by actor and action', () => {
    const log = createAuditLog();
    log.record(validInput({ actor: 'alice', action: 'read' }));
    log.record(validInput({ actor: 'bob', action: 'write' }));
    assert.equal(log.list({ actor: 'alice' }).length, 1);
    assert.equal(log.list({ action: 'write' }).length, 1);
    assert.equal(log.list({ actor: 'alice', action: 'read' }).length, 1);
  });

  it('list returns sequence order and frozen copies', () => {
    const log = createAuditLog();
    log.record(validInput());
    log.record(validInput());
    const list = log.list();
    assert.equal(list.length, 2);
    assert.equal(list[0]!.sequence, 1);
    assert.equal(list[1]!.sequence, 2);
    assert.equal(Object.isFrozen(list), true);
    assert.equal(Object.isFrozen(list[0]), true);
  });

  it('details is deep-frozen', () => {
    const log = createAuditLog();
    const ev = log.record(validInput({ details: { nested: { x: 1 } } }));
    const details = ev.details as Record<string, unknown>;
    const nested = details.nested as Record<string, unknown>;
    assert.throws(() => {
      (nested as Record<string, unknown>).x = 2;
    });
  });
});