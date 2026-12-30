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
