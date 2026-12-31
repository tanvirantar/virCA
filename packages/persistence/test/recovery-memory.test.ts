import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import { createPersistentRecoveryMemoryStore } from '../src/recovery-memory.js';

describe('persistent recovery memory', () => {
  it('recalls repeated failures across store instances without retaining raw arguments', () => {
    const store = createMemoryStore();
    let now = 1000;
    const first = createPersistentRecoveryMemoryStore({ store, now: () => now });
    first.recordFailure({ projectId: 'project-a', toolName: 'read_file', category: 'not_found', args: { path: 'private/secret.txt' } });
    now += 100;
    first.recordFailure({ projectId: 'project-a', toolName: 'read_file', category: 'not_found', args: { path: 'private/secret.txt' } });
    const second = createPersistentRecoveryMemoryStore({ store, now: () => now });
    const recalled = second.recall({ projectId: 'project-a' });
    assert.equal(recalled.length, 1);
    assert.equal(recalled[0].failures, 2);
    assert.equal(recalled[0].toolName, 'read_file');
    assert.equal(JSON.stringify(store.list('agent_recovery_memory')).includes('private/secret.txt'), false);
  });

  it('isolates projects and clears a matching pattern after success', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 5000 });
    memory.recordFailure({ projectId: 'project-a', toolName: 'write_file', category: 'conflict', args: { path: 'a' } });
    memory.recordFailure({ projectId: 'project-b', toolName: 'write_file', category: 'conflict', args: { path: 'a' } });
    assert.equal(memory.recall({ projectId: 'project-a' }).length, 1);
    assert.equal(memory.recall({ projectId: 'project-b' }).length, 1);
    memory.recordSuccess({ projectId: 'project-a', toolName: 'write_file', args: { path: 'a' } });
    assert.equal(memory.recall({ projectId: 'project-a' }).length, 0);
    assert.equal(memory.recall({ projectId: 'project-b' }).length, 1);
  });

  it('expires old patterns and validates recall limits', () => {
    const store = createMemoryStore();
    let now = 10_000;
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => now });
    memory.recordFailure({ projectId: 'project-a', toolName: 'tool', category: 'timeout', args: {} });
    now += 31 * 24 * 60 * 60 * 1000;
    assert.equal(memory.recall({ projectId: 'project-a' }).length, 0);
    assert.throws(() => memory.recall({ projectId: 'project-a', limit: 101 }));
  });


  it('rejects cyclic, oversized, accessor, and hostile proxy arguments instead of colliding', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 1 });
    const cyclic: any = {}; cyclic.self = cyclic;
    const accessor = Object.defineProperty({}, 'secret', { enumerable: true, get() { throw new Error('getter executed'); } });
    const hostile = new Proxy({}, { ownKeys() { throw new Error('proxy trap'); } });
    const oversized = Array.from({ length: 1001 }, (_, index) => index);
    for (const args of [cyclic, accessor, hostile, oversized]) {
      assert.throws(() => memory.recordFailure({ projectId: 'project-a', toolName: 'tool', category: 'unknown', args }));
    }
    assert.equal(memory.recall({ projectId: 'project-a' }).length, 0);
  });

  it('uses deterministic fingerprints for equivalent argument objects', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 1 });
    memory.recordFailure({ projectId: 'project-a', toolName: 'tool', category: 'validation', args: { a: 1, b: 2 } });
    const entry = memory.recordFailure({ projectId: 'project-a', toolName: 'tool', category: 'validation', args: { b: 2, a: 1 } });
    assert.equal(entry.failures, 2);
  });
  it('rejects unsafe project and tool identifiers before persistence', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 1 });
    for (const projectId of [String.fromCharCode(10) + 'project', 'x'.repeat(201), '   ']) {
      assert.throws(() => memory.recordFailure({ projectId, toolName: 'tool', category: 'unknown', args: {} }));
    }
    for (const toolName of ['tool' + String.fromCharCode(0) + 'name', 'x'.repeat(201), '  ']) {
      assert.throws(() => memory.recordFailure({ projectId: 'project', toolName, category: 'unknown', args: {} }));
    }
    assert.equal(store.ids('agent_recovery_memory').length, 0);
  });

  it('rejects unsafe persisted identifiers and malformed timestamp or counter values', () => {
    const store = createMemoryStore();
    const base = { id: 'recovery_00000000-0000-4000-8000-000000000000', projectId: 'p', toolName: 't',
      category: 'unknown', fingerprint: 'a'.repeat(64), failures: 1, firstSeenAt: 1, lastSeenAt: 1 };
    for (const patch of [
      { projectId: 'bad' + String.fromCharCode(10) + 'project' }, { toolName: 'bad' + String.fromCharCode(0) + 'tool' }, { firstSeenAt: Number.NaN },
      { lastSeenAt: 0 }, { failures: Number.MAX_SAFE_INTEGER + 1 }, { id: '../escape' },
    ]) {
      const candidate = { ...base, ...patch };
      store.put('agent_recovery_memory', 'test-' + store.ids('agent_recovery_memory').length, candidate);
      const memory = createPersistentRecoveryMemoryStore({ store, now: () => 2 });
      assert.throws(() => memory.recall({ projectId: 'p' }));
      store.delete('agent_recovery_memory', store.ids('agent_recovery_memory')[0]!);
    }
  });

  it('rejects duplicate persisted identities instead of recalling ambiguous patterns', () => {
    const store = createMemoryStore();
    const entry = { id: 'recovery_00000000-0000-4000-8000-000000000001', projectId: 'p', toolName: 't',
      category: 'unknown', fingerprint: 'b'.repeat(64), failures: 1, firstSeenAt: 1, lastSeenAt: 1 };
    store.put('agent_recovery_memory', 'a', entry);
    store.put('agent_recovery_memory', 'b', { ...entry, id: 'recovery_00000000-0000-4000-8000-000000000002' });
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 2 });
    assert.throws(() => memory.recall({ projectId: 'p' }), /duplicate identities/i);
  });

  it('keeps last-seen timestamps monotonic when the wall clock moves backwards', () => {
    const store = createMemoryStore();
    let now = 100;
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => now });
    memory.recordFailure({ projectId: 'p', toolName: 't', category: 'timeout', args: { x: 1 } });
    now = 50;
    const updated = memory.recordFailure({ projectId: 'p', toolName: 't', category: 'network', args: { x: 1 } });
    assert.equal(updated.failures, 2);
    assert.equal(updated.lastSeenAt, 100);
  });

  it('rejects unsafe-integer clock values before changing recovery memory', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => Number.MAX_SAFE_INTEGER + 1 });
    assert.throws(() => memory.recordFailure({ projectId: 'p', toolName: 't', category: 'unknown', args: {} }), /safe-integer/i);
    assert.equal(store.ids('agent_recovery_memory').length, 0);
  });

  it('does not treat future-dated records as fresh after a clock rollback', () => {
    const store = createMemoryStore();
    let now = 100;
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => now });
    memory.recordFailure({ projectId: 'p', toolName: 't', category: 'timeout', args: {} });
    now = 50;
    assert.equal(memory.recall({ projectId: 'p' }).length, 0);
  });

  it('uses a stable id tie-breaker for equally ranked recovery patterns', () => {
    const store = createMemoryStore();
    const common = { projectId: 'p', toolName: 't', category: 'unknown', failures: 1, firstSeenAt: 1, lastSeenAt: 1 };
    store.put('agent_recovery_memory', 'one', { ...common, id: 'recovery_00000000-0000-4000-8000-000000000002', fingerprint: 'c'.repeat(64) });
    store.put('agent_recovery_memory', 'two', { ...common, id: 'recovery_00000000-0000-4000-8000-000000000001', fingerprint: 'd'.repeat(64) });
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 2 });
    assert.deepEqual(memory.recall({ projectId: 'p' }).map((item) => item.id), [
      'recovery_00000000-0000-4000-8000-000000000001', 'recovery_00000000-0000-4000-8000-000000000002',
    ]);
  });

  it('propagates storage deletion failures rather than reporting stale recovery data as cleared', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => 10 });
    memory.recordFailure({ projectId: 'p', toolName: 't', category: 'unknown', args: {} });
    store.delete = () => { throw new Error('storage unavailable'); };
    assert.throws(() => memory.recordSuccess({ projectId: 'p', toolName: 't', args: {} }), /storage unavailable/);
  });

});

describe('recovery memory record validation', () => {
  it('rejects invalid categories and invalid clock values before persistence', () => {
    const store = createMemoryStore();
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => Number.NaN });
    assert.throws(() => memory.recordFailure({ projectId: 'project-a', toolName: 'tool', category: 'invalid' as any, args: {} }), /category/i);
    assert.throws(() => memory.recordFailure({ projectId: 'project-a', toolName: 'tool', category: 'timeout', args: {} }), /clock/i);
    assert.equal(store.ids('agent_recovery_memory').length, 0);
  });
});

describe('recovery memory capacity management', () => {
  it('evicts the oldest record while retaining the newest 500 patterns', () => {
    const store = createMemoryStore();
    let now = 1;
    const memory = createPersistentRecoveryMemoryStore({ store, now: () => now++ });
    for (let i = 0; i < 501; i++) {
      memory.recordFailure({ projectId: 'project-a', toolName: 'tool-' + i, category: 'unknown', args: { index: i } });
    }
    const retained = memory.recall({ projectId: 'project-a', limit: 100 });
    assert.equal(store.ids('agent_recovery_memory').length, 500);
    assert.equal(retained.length, 100);
    assert.equal(retained.some((entry) => entry.toolName === 'tool-0'), false);
  });
});
