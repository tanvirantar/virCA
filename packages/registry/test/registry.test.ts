import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '@virca/persistence';
import { VirError } from '@virca/core';
import {
  createRegistry,
  modelRegistry,
  providerRegistry,
  workerRegistry,
  capabilityRegistry,
  organizationRegistry,
} from '../src/index.js';

describe('@virca/registry - createRegistry', () => {
  it('register and look up by id and key', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const rec = reg.register({ key: 'm1', name: 'Model 1' });
    assert.equal(reg.get(rec.id)?.key, 'm1');
    assert.equal(reg.findByKey('m1')?.id, rec.id);
    assert.equal(rec.status, 'draft');
    assert.equal(rec.revision, 1);
  });

  it('duplicate key rejected', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    reg.register({ key: 'm1', name: 'A' });
    assert.throws(() => reg.register({ key: 'm1', name: 'B' }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'conflict');
      return true;
    });
  });

  it('missing required field rejected with validation', () => {
    const store = createMemoryStore();
    const reg = createRegistry({
      store,
      collection: 'items',
      kind: 'model',
      validate: (r) => {
        if (typeof r.name !== 'string') throw new VirError('missing', { code: 'BAD', category: 'validation', retryable: false });
      },
    });
    assert.throws(() => reg.register({ key: 'm1' }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
  });

  it('invalid transition rejected and retired is final', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const rec = reg.register({ key: 'm1', name: 'A' });
    // draft -> deprecated invalid
    assert.throws(() => reg.setStatus(rec.id, 'deprecated'), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      assert((err as VirError).message.includes('draft -> deprecated'));
      return true;
    });
    reg.setStatus(rec.id, 'active');
    reg.setStatus(reg.get(rec.id)!.id, 'retired');
    const retired = reg.get(rec.id)!;
    assert.equal(retired.status, 'retired');
    assert.throws(() => reg.setStatus(rec.id, 'active'), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
  });

  it('list filtered by status', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const a = reg.register({ key: 'a', name: 'A' });
    reg.register({ key: 'b', name: 'B' });
    reg.setStatus(a.id, 'active');
    assert.equal(reg.list({ status: 'draft' }).length, 1);
    assert.equal(reg.list({ status: 'active' }).length, 1);
    assert.equal(reg.list().length, 2);
  });

  it('revision increments with history length', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const rec = reg.register({ key: 'm1', name: 'A' });
    reg.update(rec.id, { name: 'B' });
    const updated = reg.get(rec.id)!;
    assert.equal(updated.revision, 2);
    assert.equal(reg.history(rec.id).length, 2);
    assert.equal(reg.history(rec.id)[1]!.revision, 2);
  });

  it('returned records are frozen and do not alias stored ones', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const rec = reg.register({ key: 'm1', name: 'A' });
    const got = reg.get(rec.id)!;
    assert.equal(Object.isFrozen(got), true);
    assert.throws(() => {
      (got as Record<string, unknown>).name = 'X';
    });
  });

  it('keys sorted', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    reg.register({ key: 'z', name: 'Z' });
    reg.register({ key: 'a', name: 'A' });
    assert.deepEqual([...reg.keys()], ['a', 'z']);
    assert.deepEqual([...reg.allKeys()], ['a', 'z']);
    assert.deepEqual([...reg.sortedKeys()], ['a', 'z']);
  });
});

describe('@virca/registry - factories', () => {
  it('provider enforces required fields', () => {
    const store = createMemoryStore();
    const reg = providerRegistry(store);
    assert.throws(() => reg.register({ key: 'p1' }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
    const rec = reg.register({ key: 'p1', name: 'P', capabilities: ['x'] });
    assert.equal(rec.kind, 'provider');
  });

  it('worker enforces required fields', () => {
    const store = createMemoryStore();
    const reg = workerRegistry(store);
    assert.throws(() => reg.register({ key: 'w1', name: 'W' }), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
    const rec = reg.register({ key: 'w1', name: 'W', capability: 'c', version: '1.0' });
    assert.equal(rec.kind, 'worker');
  });

  it('model/capability/organization factories', () => {
    const store = createMemoryStore();
    const m = modelRegistry(store).register({ key: 'm', name: 'M' });
    const c = capabilityRegistry(store).register({ key: 'c', name: 'C' });
    const o = organizationRegistry(store).register({ key: 'o', name: 'O' });
    assert.equal(m.kind, 'model');
    assert.equal(c.kind, 'capability');
    assert.equal(o.kind, 'organization');
  });

  it('two registries on one store do not see each other collections', () => {
    const store = createMemoryStore();
    const a = modelRegistry(store);
    const b = providerRegistry(store);
    a.register({ key: 'm1', name: 'M' });
    b.register({ key: 'p1', name: 'P', capabilities: [] });
    assert.equal(a.list().length, 1);
    assert.equal(b.list().length, 1);
    assert.equal(a.findByKey('p1'), undefined);
    assert.equal(b.findByKey('m1'), undefined);
  });
});

describe('@virca/registry - integrity and lifecycle boundaries', () => {
  it('does not allow callers to override identity or lifecycle fields during registration', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    assert.throws(() => reg.register({ key: 'unsafe', id: 'chosen', status: 'active' }));
    assert.equal(reg.list().length, 0);
  });

  it('rejects reserved update fields and leaves the stored record unchanged', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const created = reg.register({ key: 'safe', name: 'Original' });
    assert.throws(() => reg.update(created.id, { id: 'replacement' }));
    assert.throws(() => reg.update(created.id, { status: 'retired' }));
    assert.throws(() => reg.update(created.id, { history: [] }));
    assert.equal(reg.get(created.id)?.name, 'Original');
    assert.equal(reg.get(created.id)?.revision, 1);
  });

  it('rejects accessor and circular input without invoking getters', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    let invoked = false;
    const input: Record<string, unknown> = { key: 'safe' };
    Object.defineProperty(input, 'name', { enumerable: true, get() { invoked = true; return 'unsafe'; } });
    assert.throws(() => reg.register(input));
    assert.equal(invoked, false);
    const circular: Record<string, unknown> = { key: 'cycle' };
    circular.self = circular;
    assert.throws(() => reg.register(circular));
    assert.equal(reg.list().length, 0);
  });

  it('rejects malformed status filters and invalid transitions without mutation', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const created = reg.register({ key: 'safe', name: 'Original' });
    assert.throws(() => reg.list({ status: 'unknown' as any }));
    assert.throws(() => reg.setStatus(created.id, 'unknown' as any));
    assert.equal(reg.get(created.id)?.status, 'draft');
    assert.equal(reg.get(created.id)?.revision, 1);
  });

  it('rejects corrupted persisted records rather than returning partial registry data', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const created = reg.register({ key: 'safe', name: 'Original' });
    store.put('items', created.id, { ...created, revision: 9 }, { replace: true });
    assert.throws(() => reg.get(created.id));
    assert.throws(() => reg.list());
  });

  it('bounds registry history and prevents revision overflow', () => {
    const store = createMemoryStore();
    const reg = createRegistry({ store, collection: 'items', kind: 'model', validate: () => {} });
    const created = reg.register({ key: 'safe', name: 'Original' });
    store.put('items', created.id, { ...created, revision: 1000, history: Array.from({ length: 1000 }, (_, i) => ({
      revision: i + 1, at: new Date(0).toISOString(), changes: {},
    })) }, { replace: true });
    assert.throws(() => reg.update(created.id, { name: 'Next' }));
    assert.equal(reg.get(created.id)?.revision, 1000);
  });
});
