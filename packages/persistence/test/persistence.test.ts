import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, symlinkSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VirError } from '@virca/core';
import {
  createMemoryStore,
  createFileStore,
  createRepository,
  runMigrations,
  exportSnapshot,
  importSnapshot,
  createSessionStore,
  createTaskStore,
} from '../src/index.js';

describe('@virca/persistence - atomic record CAS', () => {
  it('allows only one file-store writer to advance a revision', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-cas-'));
    try {
      const first = createFileStore({ dir });
      const second = createFileStore({ dir });
      assert.equal(first.compareAndSwap('cas', 'record', null, { revision: 1, value: 'initial' }), true);
      assert.equal(second.compareAndSwap('cas', 'record', 1, { revision: 2, value: 'writer-a' }), true);
      assert.equal(first.compareAndSwap('cas', 'record', 1, { revision: 2, value: 'writer-b' }), false);
      assert.deepEqual(first.get('cas', 'record'), { revision: 2, value: 'writer-a' });
      assert.deepEqual(second.get('cas', 'record'), { revision: 2, value: 'writer-a' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed while another writer holds the collection lock', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-cas-lock-'));
    try {
      const store = createFileStore({ dir });
      const lockPath = join(dir, 'cas.json.lock');
      writeFileSync(lockPath, 'owned-by-another-writer', { flag: 'wx' });
      assert.equal(store.compareAndSwap('cas', 'record', null, { revision: 1 }), false);
      assert.equal(store.get('cas', 'record'), undefined);
      assert.equal(store.compareAndSwap('cas', 'record', null, { revision: 1 }), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('atomically upgrades legacy records with an absent revision', () => {
    const memory = createMemoryStore();
    memory.put('legacy', 'record', { value: 'old' });
    assert.equal(memory.compareAndSwap('legacy', 'record', 0, { revision: 1, value: 'upgraded' }), true);
    assert.deepEqual(memory.get('legacy', 'record'), { revision: 1, value: 'upgraded' });
    assert.equal(memory.compareAndSwap('legacy', 'record', 0, { revision: 1, value: 'stale' }), false);

    const dir = mkdtempSync(join(tmpdir(), 'virca-legacy-cas-'));
    try {
      const fileStore = createFileStore({ dir });
      fileStore.put('legacy', 'record', { value: 'old' });
      assert.equal(fileStore.compareAndSwap('legacy', 'record', 0, { revision: 1, value: 'upgraded' }), true);
      assert.deepEqual(fileStore.get('legacy', 'record'), { revision: 1, value: 'upgraded' });
      assert.equal(fileStore.compareAndSwap('legacy', 'record', 0, { revision: 1, value: 'stale' }), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsafe expected and next CAS revisions in both stores', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-cas-revision-'));
    try {
      for (const store of [createMemoryStore(), createFileStore({ dir })]) {
        assert.throws(() => store.compareAndSwap('cas-safe', 'record', -1, { revision: 0 }),
          (error: unknown) => error instanceof VirError && error.code === 'INVALID_REVISION');
        assert.throws(() => store.compareAndSwap('cas-safe', 'record', 0.5, { revision: 1.5 }),
          (error: unknown) => error instanceof VirError && error.code === 'INVALID_REVISION');
        assert.throws(() => store.compareAndSwap('cas-safe', 'record', null, { revision: Number.MAX_SAFE_INTEGER + 1 }),
          (error: unknown) => error instanceof VirError && error.code === 'INVALID_REVISION');
        assert.equal(store.get('cas-safe', 'record'), undefined);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects revision jumps and malformed CAS values', () => {
    const store = createMemoryStore();
    assert.throws(() => store.compareAndSwap('cas', 'record', null, { revision: 2 }), /increment/);
    assert.equal(store.compareAndSwap('cas', 'record', null, { revision: 1 }), true);
    assert.equal(store.compareAndSwap('cas', 'record', 1, { revision: 3 }), false);
  });
});

describe('@virca/persistence - atomic record deletion', () => {
  it('compareAndDelete removes only the matching revision in memory and file stores', () => {
    const memory = createMemoryStore();
    memory.put('records', 'one', { revision: 1, value: 'keep-until-delete' });
    memory.put('records', 'two', { revision: 1, value: 'other' });
    assert.equal(memory.compareAndDelete('records', 'one', 2), false);
    assert.equal(memory.compareAndDelete('records', 'one', 1), true);
    assert.equal(memory.get('records', 'one'), undefined);
    assert.deepEqual(memory.get('records', 'two'), { revision: 1, value: 'other' });
    assert.equal(memory.compareAndDelete('records', 'two', 1), true);
    assert.deepEqual(memory.collections(), []);

    const dir = mkdtempSync(join(tmpdir(), 'virca-cas-delete-'));
    try {
      const first = createFileStore({ dir });
      const second = createFileStore({ dir });
      first.put('records', 'one', { revision: 1, value: 'one' });
      first.put('records', 'two', { revision: 1, value: 'two' });
      assert.equal(second.compareAndDelete('records', 'one', 2), false);
      assert.equal(second.compareAndDelete('records', 'one', 1), true);
      assert.equal(first.get('records', 'one'), undefined);
      assert.deepEqual(first.get('records', 'two'), { revision: 1, value: 'two' });
      assert.equal(first.compareAndDelete('records', 'two', 1), true);
      assert.deepEqual(first.collections(), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when a file-store collection is locked during compareAndDelete', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-cas-delete-lock-'));
    try {
      const store = createFileStore({ dir });
      store.put('records', 'one', { revision: 1 });
      writeFileSync(join(dir, 'records.json.lock'), 'owned-by-another-writer', { flag: 'wx' });
      assert.equal(store.compareAndDelete('records', 'one', 1), false);
      assert.deepEqual(store.get('records', 'one'), { revision: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('@virca/persistence - RecordStore', () => {
  it('CRUD and list', () => {
    const store = createMemoryStore();
    store.put('items', 'a', { n: 1 });
    assert.deepEqual(store.get('items', 'a'), { n: 1 });
    assert.equal(store.list('items').length, 1);
    store.delete('items', 'a');
    assert.equal(store.get('items', 'a'), undefined);
    assert.equal(store.list('items').length, 0);
  });

  it('collections()', () => {
    const store = createMemoryStore();
    store.put('x', '1', 1);
    store.put('y', '2', 2);
    assert.deepEqual([...store.collections()].sort(), ['x', 'y']);
  });

  it('conflict on duplicate put without replace', () => {
    const store = createMemoryStore();
    store.put('items', 'a', 1);
    assert.throws(() => store.put('items', 'a', 2), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'conflict');
      return true;
    });
    // replace works
    store.put('items', 'a', 2, { replace: true });
    assert.equal(store.get('items', 'a'), 2);
  });

  it('not_found on missing delete', () => {
    const store = createMemoryStore();
    assert.throws(() => store.delete('items', 'missing'), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'not_found');
      return true;
    });
  });

  it('returned values do not alias stored ones', () => {
    const store = createMemoryStore();
    const val = { n: 1, nested: { x: 2 } };
    store.put('items', 'a', val);
    const got = store.get('items', 'a') as { n: number; nested: { x: number } };
    got.n = 999;
    got.nested.x = 999;
    const got2 = store.get('items', 'a') as { n: number; nested: { x: number } };
    assert.equal(got2.n, 1);
    assert.equal(got2.nested.x, 2);
    // list also clones
    const list = store.list('items') as { n: number }[];
    list[0]!.n = 777;
    assert.equal((store.get('items', 'a') as { n: number }).n, 1);
  });

  it('blank id rejected', () => {
    const store = createMemoryStore();
    assert.throws(() => store.put('items', '   ', 1), (err: unknown) => {
      assert(err instanceof VirError);
      return true;
    });
  });

  it('confines file-store collection names to the configured directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-path-'));
    try {
      const store = createFileStore({ dir });
      assert.throws(
        () => store.put('../outside', 'escape', { unsafe: true }),
        (err: unknown) => err instanceof VirError && err.code === 'INVALID_COLLECTION',
      );
      assert.throws(
        () => store.put('nested\\collection', 'escape', { unsafe: true }),
        (err: unknown) => err instanceof VirError && err.code === 'INVALID_COLLECTION',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('file store preserves prototype-sensitive record ids across restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-keys-'));
    try {
      const first = createFileStore({ dir });
      first.put('items', '__proto__', { safe: true });
      first.put('items', 'constructor', { alsoSafe: true });
      const restarted = createFileStore({ dir });
      assert.deepEqual(restarted.get('items', '__proto__'), { safe: true });
      assert.deepEqual(restarted.get('items', 'constructor'), { alsoSafe: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('file store restart persistence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-persist-'));
    try {
      const s1 = createFileStore({ dir });
      s1.put('items', 'a', { n: 42 });
      const s2 = createFileStore({ dir });
      assert.deepEqual(s2.get('items', 'a'), { n: 42 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('file store reports disk write failures without changing in-memory state', () => {
    const root = mkdtempSync(join(tmpdir(), 'virca-persist-failure-'));
    const blocker = join(root, 'not-a-directory');
    try {
      const store = createFileStore({ dir: blocker });
      writeFileSync(blocker, 'file blocks directory creation', 'utf8');
      assert.throws(() => store.put('items', 'a', { n: 1 }), (err: unknown) => {
        assert(err instanceof VirError);
        assert.equal((err as VirError).code, 'STORE_WRITE_FAILED');
        assert.equal((err as VirError).category, 'storage');
        return true;
      });
      assert.equal(store.get('items', 'a'), undefined);
      assert.equal(store.list('items').length, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects symbolic links in the file-store collection directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'virca-store-symlink-'));
    const dir = join(root, 'store');
    const outside = join(root, 'outside.json');
    try {
      mkdirSync(dir);
      writeFileSync(outside, JSON.stringify({ secret: { value: 'outside' } }), 'utf8');
      symlinkSync(outside, join(dir, 'items.json'));
      assert.throws(
        () => createFileStore({ dir }),
        (err: unknown) => err instanceof VirError && err.code === 'INVALID_STORE_FILE',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails closed when the configured store directory cannot be read', () => {
    const root = mkdtempSync(join(tmpdir(), 'virca-store-read-'));
    const blocker = join(root, 'not-a-directory');
    try {
      writeFileSync(blocker, 'not a directory', 'utf8');
      assert.throws(
        () => createFileStore({ dir: blocker }),
        (err: unknown) => err instanceof VirError && err.code === 'STORE_READ_FAILED',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects non-object collection files instead of treating them as empty stores', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-shape-'));
    try {
      for (const invalid of ['null', '[]', '42', '"records"']) {
        writeFileSync(join(dir, 'items.json'), invalid, 'utf8');
        assert.throws(
          () => createFileStore({ dir }),
          (err: unknown) => err instanceof VirError && err.code === 'INVALID_STORE_FILE',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects blank persisted record ids during startup', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-blank-id-'));
    try {
      writeFileSync(join(dir, 'items.json'), JSON.stringify({ '   ': { value: 1 } }), 'utf8');
      assert.throws(
        () => createFileStore({ dir }),
        (err: unknown) => err instanceof VirError && err.code === 'INVALID_STORE_FILE',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('file store invalid JSON gives VirError validation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-persist-'));
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'items.json'), '{bad json', 'utf8');
      assert.throws(() => createFileStore({ dir }), (err: unknown) => {
        assert(err instanceof VirError);
        assert.equal((err as VirError).category, 'validation');
        return true;
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('@virca/persistence - Repository', () => {
  it('schema version round trip', () => {
    const store = createMemoryStore();
    const repo = createRepository<number>({
      store,
      collection: 'items',
      version: 2,
      validate: (v) => {
        if (typeof v !== 'number') throw new VirError('bad', { code: 'BAD', category: 'validation', retryable: false });
        return v;
      },
    });
    assert.equal(repo.readSchemaVersion(), undefined);
    repo.writeSchemaVersion(2);
    assert.equal(repo.readSchemaVersion(), 2);
    assert.equal(repo.version, 2);
  });

  it('validate on put fail-closed', () => {
    const store = createMemoryStore();
    const repo = createRepository<number>({
      store,
      collection: 'items',
      version: 1,
      validate: (v) => {
        if (typeof v !== 'number') throw new VirError('bad', { code: 'BAD', category: 'validation', retryable: false });
        return v;
      },
    });
    assert.throws(() => repo.put('a', 'not-a-number' as unknown as number), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      return true;
    });
  });
});

describe('@virca/persistence - Sessions', () => {\n  it('persists messages and recovers an interrupted session after store restart', () => {\n    const dir = mkdtempSync(join(tmpdir(), 'virca-sessions-'));\n    try {\n      const first = createSessionStore({ store: createFileStore({ dir }), now: () => 100 });\n      first.create({ id: 'session-1', title: 'Repo task' });\n      first.append('session-1', { role: 'user', content: 'Fix the build' });\n      first.append('session-1', { role: 'assistant', content: 'I will inspect the failing package.' });\n      first.interrupt('session-1');\n      const restarted = createSessionStore({ store: createFileStore({ dir }), now: () => 200 });\n      const recovered = restarted.recoverable();\n      assert.equal(recovered.length, 1);\n      assert.equal(recovered[0]!.status, 'interrupted');\n      assert.equal(recovered[0]!.messages.length, 2);\n      assert.equal(recovered[0]!.messages[0]!.content, 'Fix the build');\n      assert.equal(restarted.resume('session-1').status, 'active');\n    } finally {\n      rmSync(dir, { recursive: true, force: true });\n    }\n  });\n\n  it('imports a validated session without overwriting an existing id', () => {
    const source = createSessionStore({ store: createMemoryStore(), now: () => 10 });
    source.create({ id: 'session-export' });
    source.append('session-export', { role: 'user', content: 'portable history' });
    const record = source.get('session-export')!;
    const target = createSessionStore({ store: createMemoryStore() });
    const imported = target.import(record);
    assert.deepEqual(imported, record);
    assert.equal(target.get('session-export')!.messages[0]!.content, 'portable history');
    assert.throws(
      () => target.import(record),
      (err: unknown) => err instanceof VirError && err.code === 'SESSION_CONFLICT',
    );
  });

  it('deletes a session explicitly and reports missing ids', () => {
    const sessions = createSessionStore({ store: createMemoryStore() });
    sessions.create({ id: 'session-delete' });
    assert.equal(sessions.delete('session-delete'), true);
    assert.equal(sessions.get('session-delete'), undefined);
    assert.equal(sessions.delete('session-delete'), false);
  });

  it('does not delete a session that changes concurrently', () => {
    const store = createMemoryStore();
    const sessions = createSessionStore({ store });
    sessions.create({ id: 'session-delete-race' });
    const originalCompareAndDelete = store.compareAndDelete.bind(store);
    const originalCompareAndSwap = store.compareAndSwap.bind(store);
    let injected = false;
    store.compareAndDelete = (collection, id, expectedRevision) => {
      if (!injected) {
        injected = true;
        const current = store.get(collection, id) as any;
        assert.equal(originalCompareAndSwap(collection, id, expectedRevision, {
          ...current, revision: expectedRevision + 1, title: 'newer session data',
        }), true);
      }
      return originalCompareAndDelete(collection, id, expectedRevision);
    };
    assert.throws(
      () => sessions.delete('session-delete-race'),
      (err: unknown) => err instanceof VirError && err.code === 'SESSION_CONFLICT',
    );
    assert.equal(sessions.get('session-delete-race')!.title, 'newer session data');
  });

  it('rejects malformed session imports without writing records', () => {
    const sessions = createSessionStore({ store: createMemoryStore() });
    assert.throws(
      () => sessions.import({ id: 'bad', status: 'active', messages: [], createdAt: 2, updatedAt: 1, revision: 1 } as any),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_SESSION',
    );
    assert.equal(sessions.get('bad'), undefined);
  });

  it('uses revision checks to reject stale writes', () => {\n    const sessions = createSessionStore({ store: createMemoryStore(), now: () => 10 });\n    const created = sessions.create({ id: 'session-2' });\n    sessions.append('session-2', { role: 'user', content: 'first', expectedRevision: created.revision });\n    assert.throws(() => sessions.append('session-2', { role: 'user', content: 'stale', expectedRevision: created.revision }), (err: unknown) => err instanceof VirError && err.code === 'SESSION_CONFLICT');\n    assert.equal(sessions.get('session-2')!.messages.length, 1);\n  });\n\n  it('uses atomic compare-and-swap so concurrent session updates cannot overwrite each other', () => {
    const store = createMemoryStore();
    const sessions = createSessionStore({ store, now: () => 10 });
    sessions.create({ id: 'session-race' });
    const originalCompareAndSwap = store.compareAndSwap.bind(store);
    let injected = false;
    store.compareAndSwap = (collection, id, expectedRevision, value) => {
      if (!injected) {
        injected = true;
        const current = store.get(collection, id) as any;
        assert.equal(originalCompareAndSwap(collection, id, expectedRevision, {
          ...current, revision: expectedRevision! + 1, title: 'concurrent update',
        }), true);
      }
      return originalCompareAndSwap(collection, id, expectedRevision, value);
    };
    assert.throws(
      () => sessions.append('session-race', { role: 'user', content: 'must not overwrite concurrent state' }),
      (err: unknown) => err instanceof VirError && err.code === 'SESSION_CONFLICT',
    );
    const latest = sessions.get('session-race')!;
    assert.equal(latest.title, 'concurrent update');
    assert.equal(latest.messages.length, 0);
    assert.equal(latest.revision, 2);
  });

  it('rejects duplicate message ids and invalid message metadata', () => {
    const store = createMemoryStore();
    const sessions = createSessionStore({ store, now: () => 10, idFactory: () => 'message-fixed' });
    sessions.create({ id: 'session-integrity' });
    sessions.append('session-integrity', { id: 'message-fixed', role: 'user', content: 'first' });
    assert.throws(
      () => sessions.append('session-integrity', { id: 'message-fixed', role: 'assistant', content: 'duplicate' }),
      (err: unknown) => err instanceof VirError && err.code === 'MESSAGE_CONFLICT',
    );
    assert.throws(
      () => sessions.append('session-integrity', { role: 'user', content: 'bad metadata', metadata: [] as unknown as Record<string, unknown> }),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_MESSAGE',
    );
    assert.equal(sessions.get('session-integrity')!.messages.length, 1);
  });

  it('bounds session history and validates message identifiers and metadata', () => {
    const sessions = createSessionStore({ store: createMemoryStore(), now: () => 100 });
    sessions.create({ id: 'bounded-session' });
    assert.throws(
      () => sessions.append('bounded-session', { role: 'user', content: 'x'.repeat(1_048_577) }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_MESSAGE',
    );
    assert.throws(
      () => sessions.append('bounded-session', { role: 'user', content: 'ok', id: 42 as any }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_MESSAGE',
    );
    assert.throws(() => sessions.list({ limit: 1_001 }), (error: unknown) => error instanceof VirError && error.code === 'INVALID_LIMIT');
    assert.equal(sessions.get('bounded-session')!.messages.length, 0);
  });

  it('rejects oversized and non-JSON session metadata on import', () => {
    const sessions = createSessionStore({ store: createMemoryStore() });
    const base = { id: 'import-session', status: 'active', messages: [], createdAt: 1, updatedAt: 1, revision: 1 };
    assert.throws(() => sessions.import({ ...base, metadata: { payload: 'x'.repeat(65_537) } } as any),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_SESSION');
    const circular: any = {}; circular.self = circular;
    assert.throws(() => sessions.import({ ...base, metadata: circular } as any),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_SESSION');
  });

  it('rejects malformed persisted session records', () => {
    const store = createMemoryStore();
    store.put('agent_sessions', 'broken', {
      id: 'broken', status: 'active', messages: [
        { id: 'same', role: 'user', content: 'one', createdAt: 10 },
        { id: 'same', role: 'assistant', content: 'two', createdAt: 10 },
      ],
      createdAt: 10, updatedAt: 10, revision: 2,
    });
    const sessions = createSessionStore({ store });
    assert.throws(() => sessions.get('broken'), (err: unknown) => err instanceof VirError && err.code === 'INVALID_SESSION');
  });

  it('rejects unsafe session identifiers and non-integral timestamps', () => {
    const sessions = createSessionStore({ store: createMemoryStore(), now: () => 10 });
    for (const id of ['../escape', 'nested\\\\session', 'bad' + String.fromCharCode(0) + 'id']) {
      assert.throws(() => sessions.create({ id }), (error: unknown) => error instanceof VirError && error.code === 'INVALID_ID');
    }
    assert.throws(() => sessions.import({
      id: 'fractional-time', status: 'active', messages: [], createdAt: 1.5, updatedAt: 2, revision: 1,
    } as any), (error: unknown) => error instanceof VirError && error.code === 'INVALID_SESSION');
    const invalidClock = createSessionStore({ store: createMemoryStore(), now: () => Number.NaN });
    assert.throws(() => invalidClock.create({ id: 'invalid-clock' }), (error: unknown) => error instanceof VirError && error.code === 'INVALID_SESSION_TIME');
  });

  it('rejects invalid clocks and keeps session timestamps monotonic', () => {
    let clock = 100;
    const sessions = createSessionStore({ store: createMemoryStore(), now: () => clock });
    sessions.create({ id: 'monotonic-session' });
    clock = 50;
    const appended = sessions.append('monotonic-session', { role: 'user', content: 'clock moved backwards' });
    assert.equal(appended.updatedAt, 100);
    assert.equal(appended.messages[0]!.createdAt, 100);
    clock = Number.NaN;
    assert.throws(() => sessions.interrupt('monotonic-session'), (error: unknown) =>
      error instanceof VirError && error.code === 'INVALID_SESSION_TIME');
    assert.equal(sessions.get('monotonic-session')!.status, 'active');
  });

  it('uses atomic absent-record CAS for concurrent session creation', () => {
    const store = createMemoryStore();
    const sessions = createSessionStore({ store });
    const original = store.compareAndSwap.bind(store);
    let injected = false;
    store.compareAndSwap = (collection, id, expectedRevision, value) => {
      if (!injected && expectedRevision === null) {
        injected = true;
        assert.equal(original(collection, id, null, { ...(value as object), title: 'first writer' }), true);
      }
      return original(collection, id, expectedRevision, value);
    };
    assert.throws(() => sessions.create({ id: 'create-race', title: 'second writer' }),
      (error: unknown) => error instanceof VirError && error.code === 'SESSION_CONFLICT');
    assert.equal(sessions.get('create-race')!.title, 'first writer');
  });

  it('uses atomic absent-record CAS for concurrent session imports', () => {
    const store = createMemoryStore();
    const sessions = createSessionStore({ store });
    const original = store.compareAndSwap.bind(store);
    let injected = false;
    store.compareAndSwap = (collection, id, expectedRevision, value) => {
      if (!injected && expectedRevision === null) {
        injected = true;
        assert.equal(original(collection, id, null, { ...(value as object), title: 'existing import' }), true);
      }
      return original(collection, id, expectedRevision, value);
    };
    assert.throws(() => sessions.import({
      id: 'import-race', title: 'incoming import', status: 'active', messages: [],
      createdAt: 1, updatedAt: 1, revision: 1,
    } as any), (error: unknown) => error instanceof VirError && error.code === 'SESSION_CONFLICT');
    assert.equal(sessions.get('import-race')!.title, 'existing import');
  });

  it('rejects malformed creation input and generated message identifiers safely', () => {
    const invalidInput = createSessionStore({ store: createMemoryStore() });
    assert.throws(() => invalidInput.create(null as any),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_SESSION_INPUT');

    const invalidGeneratedId = createSessionStore({
      store: createMemoryStore(), idFactory: () => 'bad\\\\message',
    });
    invalidGeneratedId.create({ id: 'valid-session' });
    assert.throws(() => invalidGeneratedId.append('valid-session', { role: 'user', content: 'hello' }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_MESSAGE');

    const sessions = createSessionStore({ store: createMemoryStore() });
    sessions.create({ id: 'metadata-session' });
    assert.throws(() => sessions.append('metadata-session', {
      role: 'user', content: 'hello', metadata: [] as any,
    }), (error: unknown) => error instanceof VirError && error.code === 'INVALID_SESSION');
    assert.equal(sessions.get('metadata-session')!.messages.length, 0);
  });

  it('bounds session listing and does not silently accept unsafe limits', () => {
    const sessions = createSessionStore({ store: createMemoryStore() });
    assert.throws(() => sessions.list({ limit: Number.MAX_SAFE_INTEGER + 1 }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_LIMIT');
    assert.throws(() => sessions.list({ limit: 1_001 }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_LIMIT');
  });

  it('does not allow appending or resuming a completed session', () => {\n    const sessions = createSessionStore({ store: createMemoryStore() });\n    sessions.create({ id: 'session-3' });\n    sessions.complete('session-3');\n    assert.throws(() => sessions.append('session-3', { role: 'user', content: 'late' }), (err: unknown) => err instanceof VirError && err.code === 'SESSION_COMPLETED');\n    assert.throws(() => sessions.resume('session-3'), (err: unknown) => err instanceof VirError && err.code === 'SESSION_COMPLETED');\n  });\n});\n
describe('@virca/persistence - Tasks', () => {
  it('persists task lifecycle, attempts and recoverable states', () => {
    let time = 100;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time++ });
    const task = store.create({ id: 'task-1', title: 'Implement recovery', maxAttempts: 2 });
    assert.equal(task.status, 'queued');
    const running = store.transition(task.id, { status: 'running', expectedRevision: task.revision });
    assert.equal(running.attempts, 1);
    assert.equal(store.recoverable()[0]!.id, task.id);
    const interrupted = store.transition(task.id, { status: 'interrupted', reason: 'process shutdown' });
    assert.equal(interrupted.status, 'interrupted');
    const queued = store.authorizeRetry(task.id);
    const retry = store.transition(task.id, { status: 'running', expectedRevision: queued.revision });
    assert.equal(retry.attempts, 2);
    const completed = store.transition(task.id, { status: 'completed', result: { ok: true } });
    assert.deepEqual(completed.result, { ok: true });
    assert.equal(store.recoverable().length, 0);
  });

  it('rejects illegal transitions, stale revisions and attempts beyond the limit', () => {
    const store = createTaskStore({ store: createMemoryStore(), now: () => 50 });
    const task = store.create({ id: 'task-guard', title: 'Guard transitions', maxAttempts: 1 });
    const running = store.transition(task.id, { status: 'running' });
    assert.throws(() => store.transition(task.id, { status: 'completed', expectedRevision: task.revision, result: true }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_CONFLICT');
    assert.throws(() => store.transition(task.id, { status: 'running' }),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_TRANSITION');
    const failed = store.transition(task.id, { status: 'failed', error: { message: 'provider unavailable', retryable: true } });
    assert.equal(store.recoverable().some((candidate) => candidate.id === task.id), true);
    const queued = store.authorizeRetry(task.id);
    assert.throws(() => store.transition(task.id, { status: 'running' }),
      (err: unknown) => err instanceof VirError && err.code === 'ATTEMPTS_EXHAUSTED');
    assert.equal(failed.status, 'failed');
    assert.equal(store.recoverable().some((candidate) => candidate.id === task.id), false);
    assert.equal(queued.status, 'queued');
    assert.equal(running.attempts, 1);
  });

  it('converts in-flight tasks to interrupted on startup and requires explicit retry authorization', () => {
    let time = 100;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time++ });
    const running = store.create({ id: 'crash-task', title: 'Task interrupted by process exit' });
    store.transition(running.id, { status: 'running' });
    const completed = store.create({ id: 'finished-task', title: 'Already completed' });
    store.transition(completed.id, { status: 'running' });
    store.transition(completed.id, { status: 'completed', result: { ok: true } });

    const recovered = store.recoverOnStartup();
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0]!.status, 'interrupted');
    assert.equal(store.get(running.id)!.status, 'interrupted');
    assert.equal(store.get(completed.id)!.status, 'completed');
    assert.equal(store.recoverable().some((task) => task.id === running.id), true);
    assert.equal(store.recoverable().some((task) => task.id === completed.id), false);

    assert.throws(() => store.transition(running.id, { status: 'queued', reason: 'resume without review' }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_RETRY_NOT_ALLOWED');
    assert.throws(() => store.transition(running.id, { status: 'running' }),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_TRANSITION');
    const queued = store.authorizeRetry(running.id);
    assert.equal(queued.status, 'queued');
    assert.equal(queued.events.at(-1)?.reason, 'retry explicitly authorized after interruption review');
    const started = store.transition(running.id, { status: 'running' });
    assert.equal(started.attempts, 2);
  });


  it('requires explicit authorization to retry failed tasks and records the review', () => {
    const store = createTaskStore({ store: createMemoryStore(), now: () => 250 });
    const task = store.create({ id: 'reviewed-failure', title: 'Retry only after review' });
    store.transition(task.id, { status: 'running' });
    const failed = store.transition(task.id, { status: 'failed', error: { message: 'temporary worker failure', retryable: true } });
    assert.throws(() => store.transition(task.id, { status: 'queued', reason: 'retry later' }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_RETRY_NOT_ALLOWED');
    assert.throws(() => store.transition(task.id, { status: 'running' }),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_TRANSITION');
    assert.throws(() => store.authorizeRetry(task.id, failed.revision - 1),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_CONFLICT');
    const queued = store.authorizeRetry(task.id, failed.revision);
    assert.equal(queued.status, 'queued');
    assert.equal(queued.events.at(-1)?.reason, 'retry explicitly authorized after failure review');
  });

  it('does not silently authorize a retry when the attempt limit is exhausted', () => {
    const store = createTaskStore({ store: createMemoryStore(), now: () => 200 });
    const task = store.create({ id: 'exhausted-task', title: 'Exhausted', maxAttempts: 1 });
    store.transition(task.id, { status: 'running' });
    store.transition(task.id, { status: 'interrupted' });
    assert.throws(() => store.authorizeRetry(task.id),
      (err: unknown) => err instanceof VirError && err.code === 'ATTEMPTS_EXHAUSTED');
    assert.equal(store.get(task.id)!.status, 'interrupted');
    assert.equal(store.get(task.id)!.attempts, 1);
  });

  it('filters tasks by parent and session without exposing mutable stored state', () => {
    const store = createTaskStore({ store: createMemoryStore(), now: () => 70 });
    const parent = store.create({ id: 'parent', title: 'Parent', sessionId: 's1' });
    store.create({ id: 'child', title: 'Child', parentTaskId: parent.id, sessionId: 's1' });
    store.create({ id: 'other', title: 'Other', sessionId: 's2' });
    assert.equal(store.list({ parentTaskId: parent.id }).length, 1);
    assert.equal(store.list({ sessionId: 's1' }).length, 2);
    const fetched = store.get('child')!;
    fetched.events.push({ id: 'fake', from: null, to: 'queued', at: 70 });
    assert.equal(store.get('child')!.events.length, 1);
  });

  it('enforces parent-child task integrity and exposes a stable task tree', () => {
    let time = 500;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time++ });
    const root = store.create({ id: 'root-task', title: 'Coordinate departments' });
    const research = store.create({ id: 'research-task', title: 'Research', parentTaskId: root.id });
    const implementation = store.create({ id: 'implementation-task', title: 'Implement', parentTaskId: root.id });
    const nested = store.create({ id: 'nested-task', title: 'Inspect source', parentTaskId: research.id });

    assert.deepEqual(store.children(root.id).map((task) => task.id), [research.id, implementation.id]);
    assert.deepEqual(store.tree(root.id).children[0]!.children.map((node) => node.task.id), [nested.id]);
    assert.throws(() => store.create({ id: 'orphan-child', title: 'Orphan', parentTaskId: 'missing-parent' }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_PARENT_NOT_FOUND');
    assert.throws(() => store.create({ id: 'self-parent', title: 'Self parent', parentTaskId: 'self-parent' }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_CONFLICT');

    store.transition(root.id, { status: 'running' });
    assert.throws(() => store.transition(root.id, { status: 'completed', result: { ok: true } }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_CHILDREN_ACTIVE');
    store.transition(research.id, { status: 'running' });
    store.transition(nested.id, { status: 'running' });
    store.transition(nested.id, { status: 'completed', result: { inspected: true } });
    store.transition(research.id, { status: 'completed', result: { findings: 1 } });
    store.transition(implementation.id, { status: 'cancelled', reason: 'not needed' });
    assert.throws(() => store.transition(root.id, { status: 'completed', result: { coordinated: true } }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_CHILDREN_INCOMPLETE');
    const failedParent = store.transition(root.id, {
      status: 'failed', error: { message: 'a child task was cancelled' },
    });
    assert.equal(failedParent.status, 'failed');
    assert.throws(() => store.create({ title: 'Late child', parentTaskId: root.id }),
      (err: unknown) => err instanceof VirError && err.code === 'TASK_PARENT_TERMINAL');
  });

});

describe('@virca/persistence - Migrations', () => {
  it('applied in order', () => {
    const store = createMemoryStore();
    store.put('items', 'a', { n: 1 });
    runMigrations({
      store,
      collection: 'items',
      migrations: [
        { version: 1, up: (s) => (s as { n: number }[]).map((x) => ({ ...x, n: x.n + 1 })) },
        { version: 2, up: (s) => (s as { n: number }[]).map((x) => ({ ...x, n: x.n * 10 })) },
      ],
    });
    const got = store.get('items', 'a') as { n: number };
    assert.equal(got.n, 20);
    assert.equal(store.get('items__schema', 'version'), 2);
  });

  it('failing migration rolls back and keeps old state', () => {
    const store = createMemoryStore();
    store.put('items', 'a', { n: 5 });
    assert.throws(
      () =>
        runMigrations({
          store,
          collection: 'items',
          migrations: [
            { version: 1, up: () => { throw new Error('boom'); } },
          ],
        }),
      (err: unknown) => {
        assert(err instanceof VirError);
        assert.equal((err as VirError).category, 'validation');
        assert((err as VirError).message.includes('version 1'));
        return true;
      },
    );
    const got = store.get('items', 'a') as { n: number };
    assert.equal(got.n, 5);
  });

  it('rejects duplicate output ids before applying a migration', () => {
    const store = createMemoryStore();
    store.put('items', 'first', { id: 'first', value: 1 });
    store.put('items', 'second', { id: 'second', value: 2 });
    assert.throws(
      () => runMigrations({
        store,
        collection: 'items',
        migrations: [{
          version: 1,
          up: () => [{ id: 'same', value: 3 }, { id: 'same', value: 4 }],
        }],
      }),
      (err: unknown) => err instanceof VirError && err.code === 'INVALID_MIGRATION',
    );
    assert.deepEqual(store.get('items', 'first'), { id: 'first', value: 1 });
    assert.deepEqual(store.get('items', 'second'), { id: 'second', value: 2 });
    assert.equal(store.get('items__schema', 'version'), undefined);
  });

  it('refuses to run an older migration set against a newer stored schema', () => {
    const store = createMemoryStore();
    store.put('items', 'existing', { value: 7 });
    store.put('items__schema', 'version', 3);
    assert.throws(
      () => runMigrations({
        store,
        collection: 'items',
        migrations: [{ version: 2, up: (state) => state }],
      }),
      (err: unknown) => err instanceof VirError && err.code === 'SCHEMA_VERSION_AHEAD',
    );
    assert.deepEqual(store.get('items', 'existing'), { value: 7 });
    assert.equal(store.get('items__schema', 'version'), 3);
  });

  it('duplicate versions rejected', () => {
    const store = createMemoryStore();
    assert.throws(
      () =>
        runMigrations({
          store,
          collection: 'items',
          migrations: [
            { version: 1, up: (s) => s },
            { version: 1, up: (s) => s },
          ],
        }),
      (err: unknown) => {
        assert(err instanceof VirError);
        assert.equal((err as VirError).category, 'validation');
        return true;
      },
    );
  });

  it('out-of-order versions rejected', () => {
    const store = createMemoryStore();
    assert.throws(
      () =>
        runMigrations({
          store,
          collection: 'items',
          migrations: [
            { version: 2, up: (s) => s },
            { version: 1, up: (s) => s },
          ],
        }),
      (err: unknown) => {
        assert(err instanceof VirError);
        assert.equal((err as VirError).category, 'validation');
        return true;
      },
    );
  });
});

describe('@virca/persistence - Backup', () => {
  it('rejects duplicate or malformed collection and record identities from custom stores', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-duplicate-identity-'));
    try {
      const cases = [
        { collections: () => ['items', 'items'], ids: () => ['one'], get: () => ({ value: 1 }) },
        { collections: () => ['items'], ids: () => ['one', 'one'], get: () => ({ value: 1 }) },
        { collections: () => ['items'], ids: () => ['  '], get: () => ({ value: 1 }) },
        { collections: () => [42], ids: () => ['one'], get: () => ({ value: 1 }) },
      ];
      for (let index = 0; index < cases.length; index++) {
        assert.throws(
          () => exportSnapshot({
            store: cases[index] as unknown as Parameters<typeof exportSnapshot>[0]['store'],
            path: join(dir, 'invalid-' + index + '.json'),
          }),
          (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to publish a mixed-time snapshot when a record changes during export', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-race-'));
    const file = join(dir, 'snap.json');
    try {
      const backing = createMemoryStore();
      backing.put('items', 'a', { n: 1 });
      let reads = 0;
      const store = {
        ...backing,
        get(collection: string, id: string) {
          reads++;
          const value = backing.get(collection, id);
          return reads === 2 ? { n: 2 } : value;
        },
      };
      assert.throws(() => exportSnapshot({ store, path: file }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED');
      assert.equal(existsSync(file), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('export then import restores everything', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-'));
    const path = join(dir, 'snap.json');
    try {
      const s1 = createMemoryStore();
      s1.put('items', 'a', { n: 7 });
      s1.put('items', 'b', { n: 8 });
      exportSnapshot({ store: s1, path });
      const s2 = createMemoryStore();
      importSnapshot({ store: s2, path });
      assert.equal(s2.list('items').length, 2);
      assert.deepEqual(s2.get('items', 'a'), { n: 7 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails snapshot export rather than silently dropping the reserved formatVersion collection', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-reserved-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const source = createMemoryStore();
      source.put('formatVersion', 'important-record', { value: 'must-not-disappear' });
      assert.throws(
        () => exportSnapshot({ store: source, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(existsSync(snapshotPath), false);
      assert.deepEqual(source.get('formatVersion', 'important-record'), { value: 'must-not-disappear' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails export rather than silently omitting an undefined record value', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-undefined-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const source = createMemoryStore();
      source.put('items', 'undefined-record', undefined);
      assert.throws(
        () => exportSnapshot({ store: source, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(existsSync(snapshotPath), false);
      assert.deepEqual(source.ids('items'), ['undefined-record']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes backup files with owner-only permissions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-private-mode-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const source = createMemoryStore();
      source.put('items', 'private', { secret: 'user data' });
      exportSnapshot({ store: source, path: snapshotPath });
      const mode = statSync(snapshotPath).mode & 0o777;
      if (process.platform !== 'win32') assert.equal(mode, 0o600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects snapshot files containing invalid UTF-8 before changing target data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-invalid-utf8-'));
    const snapshotPath = join(dir, 'invalid-utf8.json');
    try {
      writeFileSync(snapshotPath, Buffer.from([0x7b, 0x22, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x56, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x22, 0x3a, 0x31, 0x2c, 0x22, 0x69, 0x74, 0x65, 0x6d, 0x73, 0x22, 0x3a, 0x7b, 0x22, 0x69, 0x64, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d, 0x7d]));
      const target = createMemoryStore();
      target.put('items', 'existing', { keep: true });
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT',
      );
      assert.deepEqual(target.get('items', 'existing'), { keep: true });
      assert.deepEqual(target.ids('items'), ['existing']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects snapshot files larger than the configured safety ceiling before import', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-size-limit-'));
    const snapshotPath = join(dir, 'oversized.json');
    try {
      writeFileSync(snapshotPath, JSON.stringify({ formatVersion: 1, items: { record: { value: 'x'.repeat(17 * 1024 * 1024) } } }), 'utf8');
      const target = createMemoryStore();
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT',
      );
      assert.deepEqual(target.collections(), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects snapshots exceeding collection and record-count limits before writes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-count-limit-'));
    const snapshotPath = join(dir, 'too-many-collections.json');
    try {
      const snapshot: Record<string, unknown> = { formatVersion: 1 };
      for (let index = 0; index < 257; index++) snapshot[`collection-${index}`] = {};
      writeFileSync(snapshotPath, JSON.stringify(snapshot), 'utf8');
      const target = createMemoryStore();
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT',
      );
      assert.deepEqual(target.collections(), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects exports whose aggregate value count exceeds the import budget', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-export-total-budget-'));
    try {
      const ids = Array.from({ length: 6 }, (_, index) => 'record-' + index);
      const values = new Map<string, Record<string, number>>();
      for (const id of ids) {
        const value: Record<string, number> = {};
        for (let index = 0; index < 17_000; index++) value['field-' + index] = index;
        values.set(id, value);
      }
      const store = {
        collections: () => ['items'],
        ids: () => ids,
        get: (_collection: string, id: string) => values.get(id),
      } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
      assert.throws(
        () => exportSnapshot({ store, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(existsSync(join(dir, 'snapshot.json')), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects non-JSON scalar values instead of silently changing them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-scalar-safety-'));
    try {
      for (const [id, value] of [
        ['bigint', 1n],
        ['function', () => true],
        ['symbol', Symbol('value')],
        ['nan', Number.NaN],
        ['infinity', Number.POSITIVE_INFINITY],
      ] as const) {
        const source = { collections: () => ['items'], ids: () => [id], get: () => ({ value }) } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
        assert.throws(
          () => exportSnapshot({ store: source, path: join(dir, `${id}.json`) }),
          (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects non-plain objects that JSON would serialize lossily', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-object-safety-'));
    try {
      for (const [id, value] of [['date', new Date()], ['map', new Map([['key', 'value']])]] as const) {
        const source = { collections: () => ['items'], ids: () => [id], get: () => ({ value }) } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
        assert.throws(
          () => exportSnapshot({ store: source, path: join(dir, `${id}.json`) }),
          (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects accessors without invoking getters during export', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-accessor-'));
    try {
      let getterCalls = 0;
      const value = Object.defineProperty({}, 'secret', { enumerable: true, get() { getterCalls++; return 'hidden'; } });
      const source = { collections: () => ['items'], ids: () => ['accessor'], get: () => value } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
      assert.throws(
        () => exportSnapshot({ store: source, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(getterCalls, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects arrays with custom prototypes and inherited serialization hooks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-array-prototype-'));
    try {
      let hookCalls = 0;
      const customPrototype = Object.create(Array.prototype) as unknown[];
      Object.defineProperty(customPrototype, 'toJSON', { value() { hookCalls++; return ['rewritten']; } });
      const value = [1];
      Object.setPrototypeOf(value, customPrototype);
      const source = { collections: () => ['items'], ids: () => ['custom-array'], get: () => ({ value }) } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
      assert.throws(
        () => exportSnapshot({ store: source, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(hookCalls, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects sparse arrays and arrays with extra properties', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-array-shape-'));
    try {
      const sparse: unknown[] = [];
      sparse.length = 2;
      const extra: unknown[] & { label?: string } = ['safe'];
      extra.label = 'silently omitted by JSON';
      for (const [id, value] of [['sparse', sparse], ['extra', extra]] as const) {
        const source = { collections: () => ['items'], ids: () => [id], get: () => ({ value }) } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
        assert.throws(
          () => exportSnapshot({ store: source, path: join(dir, `${id}.json`) }),
          (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects symbol-keyed properties and oversized object containers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-object-limits-'));
    try {
      const symbolValue = { visible: true, [Symbol('hidden')]: 'not exported' };
      const largeValue: Record<string, number> = {};
      for (let index = 0; index < 20_001; index++) largeValue[`key-${index}`] = index;
      for (const [id, value] of [['symbol-key', symbolValue], ['large-object', largeValue]] as const) {
        const source = { collections: () => ['items'], ids: () => [id], get: () => value } as unknown as Parameters<typeof exportSnapshot>[0]['store'];
        assert.throws(
          () => exportSnapshot({ store: source, path: join(dir, `${id}.json`) }),
          (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects circular values with a clear export failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-circular-'));
    try {
      const value: Record<string, unknown> = {};
      value['self'] = value;
      const source = createMemoryStore();
      source.put('items', 'circular', value);
      assert.throws(
        () => exportSnapshot({ store: source, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows repeated shared references when every path stays within the depth limit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-shared-safe-'));
    try {
      const shared = { value: 'preserved' };
      const source = createMemoryStore();
      source.put('items', 'shared', { left: shared, right: shared });
      const snapshotPath = join(dir, 'snapshot.json');
      exportSnapshot({ store: source, path: snapshotPath });
      const restored = createMemoryStore();
      importSnapshot({ store: restored, path: snapshotPath });
      assert.deepEqual(restored.get('items', 'shared'), {
        left: { value: 'preserved' },
        right: { value: 'preserved' },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechecks shared object references at their deepest serialized path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-shared-depth-'));
    try {
      const shared: Record<string, unknown> = {};
      let cursor = shared;
      for (let index = 0; index < 63; index++) {
        const next: Record<string, unknown> = {};
        cursor['next'] = next;
        cursor = next;
      }
      const source = createMemoryStore();
      source.put('items', 'shared-depth', { shallow: shared, deep: { a: { b: shared } } });
      assert.throws(
        () => exportSnapshot({ store: source, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects overlong nested property names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-key-length-'));
    try {
      const source = createMemoryStore();
      source.put('items', 'long-key', { ['x'.repeat(513)]: true });
      assert.throws(
        () => exportSnapshot({ store: source, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects excessively nested snapshot values during export', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-depth-limit-'));
    try {
      const source = createMemoryStore();
      let value: Record<string, unknown> = {};
      const root = value;
      for (let index = 0; index < 66; index++) {
        const child: Record<string, unknown> = {};
        value['child'] = child;
        value = child;
      }
      source.put('items', 'deep', root);
      assert.throws(
        () => exportSnapshot({ store: source, path: join(dir, 'snapshot.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails export rather than silently dropping nested undefined values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-nested-undefined-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const source = createMemoryStore();
      source.put('items', 'nested-record', { nested: { value: undefined } });
      assert.throws(
        () => exportSnapshot({ store: source, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(existsSync(snapshotPath), false);
      assert.deepEqual(source.ids('items'), ['nested-record']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects collection names that cannot be restored safely during export', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-unsafe-export-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const source = createMemoryStore();
      source.put('../outside', 'record', { value: 'preserve' });
      assert.throws(
        () => exportSnapshot({ store: source, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED',
      );
      assert.equal(existsSync(snapshotPath), false);
      assert.deepEqual(source.get('../outside', 'record'), { value: 'preserve' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('wraps snapshot collection read failures as SNAPSHOT_EXPORT_FAILED', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-export-read-'));
    try {
      const store = createMemoryStore();
      store.put('items', 'record', { value: 1 });
      const get = store.get.bind(store);
      store.get = (collection, id) => {
        if (collection === 'items' && id === 'record') throw new Error('simulated read failure');
        return get(collection, id);
      };
      assert.throws(
        () => exportSnapshot({ store, path: join(dir, 'snapshot.json') }),
        (err: unknown) => err instanceof VirError && err.code === 'SNAPSHOT_EXPORT_FAILED' && err.category === 'storage',
      );
      assert.deepEqual(store.get('items', 'record'), { value: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects overlong collection names and root structures exceeding the total value budget', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-root-budget-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const target = createMemoryStore();
      target.put('items', 'existing', { keep: true });
      const longCollection = { formatVersion: 1, ['c'.repeat(513)]: {} };
      writeFileSync(snapshotPath, JSON.stringify(longCollection), 'utf8');
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT',
      );
      const tooManyValues: Record<string, unknown> = { formatVersion: 1 };
      const collection: Record<string, unknown> = {};
      for (let index = 0; index < 100_000; index++) collection['record-' + index] = { value: index };
      tooManyValues['items'] = collection;
      writeFileSync(snapshotPath, JSON.stringify(tooManyValues), 'utf8');
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT',
      );
      assert.deepEqual(target.get('items', 'existing'), { keep: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates every snapshot collection before applying any record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-validation-'));
    const snapshotPath = join(dir, 'invalid-late-collection.json');
    try {
      writeFileSync(snapshotPath, JSON.stringify({
        formatVersion: 1,
        items: { added: { value: 1 } },
        broken: 42,
      }), 'utf8');
      const target = createMemoryStore();
      target.put('items', 'existing', { value: 9 });
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (err: unknown) => err instanceof VirError && err.code === 'INVALID_SNAPSHOT',
      );
      assert.deepEqual(target.get('items', 'existing'), { value: 9 });
      assert.equal(target.get('items', 'added'), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsafe collection path segments before applying snapshot records', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-path-validation-'));
    const snapshotPath = join(dir, 'unsafe-collection.json');
    const invalidNames = [
      '.',
      '..',
      'nested/name',
      `nested${String.fromCharCode(92)}name`,
      `bad${String.fromCharCode(0)}name`,
    ];
    try {
      for (const invalidName of invalidNames) {
        writeFileSync(snapshotPath, JSON.stringify({
          formatVersion: 1,
          items: { added: { value: 1 } },
          [invalidName]: { record: { value: 2 } },
        }), 'utf8');
        const target = createMemoryStore();
        target.put('items', 'existing', { value: 9 });
        assert.throws(
          () => importSnapshot({ store: target, path: snapshotPath }),
          (err: unknown) => err instanceof VirError && err.code === 'INVALID_SNAPSHOT',
        );
        assert.deepEqual(target.get('items', 'existing'), { value: 9 });
        assert.equal(target.get('items', 'added'), undefined);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rolls back partial snapshot writes when storage fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-rollback-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      writeFileSync(snapshotPath, JSON.stringify({
        formatVersion: 1,
        items: { first: { value: 1 }, second: { value: 2 } },
      }), 'utf8');
      const target = createMemoryStore();
      target.put('items', 'existing', { value: 9 });
      const put = target.put.bind(target);
      let writes = 0;
      target.put = (collection, id, value, options) => {
        writes++;
        if (writes === 2) throw new Error('simulated storage failure');
        put(collection, id, value, options);
      };
      assert.throws(
        () => importSnapshot({ store: target, path: snapshotPath }),
        (err: unknown) => err instanceof VirError && err.code === 'SNAPSHOT_IMPORT_FAILED',
      );
      assert.deepEqual(target.get('items', 'existing'), { value: 9 });
      assert.equal(target.get('items', 'first'), undefined);
      assert.equal(target.get('items', 'second'), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('round-trips records with prototype-sensitive ids', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-keys-'));
    const snapshotPath = join(dir, 'snapshot.json');
    try {
      const source = createMemoryStore();
      source.put('items', '__proto__', { safe: true });
      source.put('items', 'constructor', { alsoSafe: true });
      exportSnapshot({ store: source, path: snapshotPath });
      const target = createMemoryStore();
      importSnapshot({ store: target, path: snapshotPath });
      assert.deepEqual(target.get('items', '__proto__'), { safe: true });
      assert.deepEqual(target.get('items', 'constructor'), { alsoSafe: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects symlink snapshot imports without reading or changing target data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-symlink-'));
    const realPath = join(dir, 'real-snapshot.json');
    const linkPath = join(dir, 'linked-snapshot.json');
    try {
      writeFileSync(realPath, JSON.stringify({ formatVersion: 1, items: { injected: { value: true } } }), 'utf8');
      symlinkSync(realPath, linkPath);
      const target = createMemoryStore();
      target.put('items', 'existing', { value: 'preserved' });
      assert.throws(
        () => importSnapshot({ store: target, path: linkPath }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT',
      );
      assert.deepEqual(target.get('items', 'existing'), { value: 'preserved' });
      assert.equal(target.get('items', 'injected'), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('invalid JSON file gives clear VirError', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-backup-'));
    const path = join(dir, 'bad.json');
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, '{bad', 'utf8');
      const store = createMemoryStore();
      assert.throws(() => importSnapshot({ store, path }), (err: unknown) => {
        assert(err instanceof VirError);
        assert.equal((err as VirError).category, 'validation');
        return true;
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('@virca/persistence - serialized file-store mutations', () => {
  it('preserves records when independent stale store instances perform puts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-put-race-'));
    try {
      const first = createFileStore({ dir });
      const second = createFileStore({ dir });
      first.put('items', 'first', { value: 1 });
      second.put('items', 'second', { value: 2 });
      const fresh = createFileStore({ dir });
      assert.deepEqual(fresh.get('items', 'first'), { value: 1 });
      assert.deepEqual(fresh.get('items', 'second'), { value: 2 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serializes ordinary puts with CAS and preserves the latest disk revision', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-put-cas-'));
    try {
      const first = createFileStore({ dir });
      const second = createFileStore({ dir });
      assert.equal(first.compareAndSwap('items', 'budget', null, { revision: 1, value: 'initial' }), true);
      assert.equal(second.compareAndSwap('items', 'budget', 1, { revision: 2, value: 'cas-writer' }), true);
      first.put('items', 'unrelated', { value: 'put-writer' });
      const fresh = createFileStore({ dir });
      assert.deepEqual(fresh.get('items', 'budget'), { revision: 2, value: 'cas-writer' });
      assert.deepEqual(fresh.get('items', 'unrelated'), { value: 'put-writer' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses ordinary writes while a collection lock is held', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-held-lock-'));
    try {
      const store = createFileStore({ dir });
      const lockPath = join(dir, 'items.json.lock');
      writeFileSync(lockPath, 'owned-by-another-writer', { flag: 'wx' });
      assert.throws(() => store.put('items', 'record', { value: 1 }),
        (error: unknown) => error instanceof VirError && error.code === 'STORE_LOCKED');
      assert.equal(store.get('items', 'record'), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe('@virca/persistence - fresh reads across file-store instances', () => {
  it('refreshes get/list/ids after another instance writes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-fresh-read-'));
    try {
      const reader = createFileStore({ dir });
      const writer = createFileStore({ dir });
      writer.put('records', 'one', { value: 1 });
      writer.put('records', 'two', { value: 2 });
      assert.deepEqual(reader.get('records', 'one'), { value: 1 });
      assert.deepEqual(reader.list('records'), [{ value: 1 }, { value: 2 }]);
      assert.deepEqual(reader.ids('records').sort(), ['one', 'two']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refreshes collection names and observes external deletion', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-fresh-collections-'));
    try {
      const reader = createFileStore({ dir });
      const writer = createFileStore({ dir });
      writer.put('external', 'item', { value: true });
      assert.deepEqual(reader.collections(), ['external']);
      writer.delete('external', 'item');
      assert.deepEqual(reader.collections(), []);
      assert.equal(reader.get('external', 'item'), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe('@virca/persistence - symlink-safe fresh reads', () => {
  it('rejects a collection file that is a symbolic link', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-store-symlink-'));
    const outside = mkdtempSync(join(tmpdir(), 'virca-store-outside-'));
    try {
      writeFileSync(join(outside, 'records.json'), JSON.stringify({ secret: { value: 'outside' } }));
      symlinkSync(join(outside, 'records.json'), join(dir, 'records.json'));
      const store = createFileStore({ dir });
      assert.throws(() => store.get('records', 'secret'),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_STORE_FILE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
  it('fences worker ownership with renewable leases and reaps stale workers', () => {
    let time = 100;
    const records = createMemoryStore();
    const first = createTaskStore({ store: records, now: () => time });
    const competing = createTaskStore({ store: records, now: () => time });
    const task = first.create({ id: 'leased-worker', title: 'Worker lease', maxAttempts: 3 });
    first.transition(task.id, { status: 'running' });
    const lease = first.claimExecutionLease(task.id, 'worker-a', 1000);
    assert.equal(lease.executionLease?.workerId, 'worker-a');
    assert.ok(lease.executionLease?.token);
    assert.throws(() => competing.claimExecutionLease(task.id, 'worker-b', 1000),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_HELD');
    time = 500;
    const renewed = first.renewExecutionLease(task.id, 'worker-a', lease.executionLease!.token, 1000, lease.revision);
    assert.equal(renewed.executionLease?.expiresAt, 1500);
    assert.throws(() => competing.releaseExecutionLease(task.id, 'worker-b', lease.executionLease!.token),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_LOST');
    time = 1501;
    assert.throws(() => first.claimExecutionLease(task.id, 'replacement-worker', 1000),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_EXPIRED_REQUIRES_REVIEW');
    assert.throws(() => first.releaseExecutionLease(task.id, 'worker-a', lease.executionLease!.token),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_LOST');
    assert.throws(() => first.transition(task.id, {
      status: 'completed', result: { stale: true }, workerId: 'worker-a', leaseToken: lease.executionLease!.token,
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_LOST');
    assert.throws(() => first.transition(task.id, {
      status: 'interrupted', workerId: 'worker-a', leaseToken: lease.executionLease!.token,
      reason: 'stale worker interruption',
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_LOST');
    const reaped = competing.reapExpiredExecutionLeases();
    assert.equal(reaped.length, 1);
    assert.equal(reaped[0]!.status, 'interrupted');
    assert.equal(reaped[0]!.executionLease, undefined);
    assert.throws(() => first.renewExecutionLease(task.id, 'worker-a', lease.executionLease!.token, 1000),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_LEASE_LOST');
    const reviewed = competing.authorizeRetry(task.id);
    const restarted = competing.transition(task.id, { status: 'running', expectedRevision: reviewed.revision });
    assert.equal(restarted.attempts, 2);
    assert.equal(restarted.executionLease, undefined);
  });

  it('atomically starts a queued task with its first worker lease', () => {
    let time = 1000;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time });
    const task = store.create({ id: 'atomic-start', title: 'Atomic lease start', maxAttempts: 2 });
    const started = store.startWithExecutionLease(task.id, 'atomic-worker', 5000, task.revision);
    assert.equal(started.status, 'running');
    assert.equal(started.attempts, 1);
    assert.equal(started.executionLease?.workerId, 'atomic-worker');
    assert.equal(started.executionLease?.expiresAt, 6000);
    assert.equal(started.events.at(-1)?.reason, 'atomically claimed by leased worker');
    assert.throws(() => store.startWithExecutionLease(task.id, 'second-worker', 5000),
      (error: unknown) => error instanceof VirError && error.code === 'LEASE_TASK_NOT_QUEUED');
    time = 1001;
    assert.throws(() => store.startWithExecutionLease(task.id, 'stale-revision-worker', 5000, task.revision),
      (error: unknown) => error instanceof VirError && error.code === 'LEASE_TASK_NOT_QUEUED');
  });

  it('does not interrupt a live worker lease during another process startup recovery', () => {
    let time = 100;
    const backing = createMemoryStore();
    const owner = createTaskStore({ store: backing, now: () => time });
    const secondProcess = createTaskStore({ store: backing, now: () => time });
    const task = owner.create({ id: 'live-lease-startup', title: 'Live lease startup', maxAttempts: 3 });
    const running = owner.startWithExecutionLease(task.id, 'live-owner', 1000, task.revision);
    assert.deepEqual(secondProcess.recoverOnStartup(), []);
    assert.equal(secondProcess.get(task.id)?.executionLease?.workerId, 'live-owner');
    time = 1101;
    const recovered = secondProcess.recoverOnStartup();
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0]!.status, 'interrupted');
    assert.equal(recovered[0]!.executionLease, undefined);
    assert.equal(running.status, 'running');
  });

});

  it('rejects parent completion while any child is failed, cancelled or unfinished', () => {
    const store = createTaskStore({ store: createMemoryStore() });
    const parent = store.create({ id: 'parent-all-children', title: 'Parent' });
    const completed = store.create({ id: 'child-done', title: 'Done', parentTaskId: parent.id });
    const failed = store.create({ id: 'child-failed', title: 'Failed', parentTaskId: parent.id });
    store.transition(parent.id, { status: 'running' });
    store.transition(completed.id, { status: 'running' });
    store.transition(completed.id, { status: 'completed', result: { ok: true } });
    store.transition(failed.id, { status: 'running' });
    store.transition(failed.id, { status: 'failed', error: { message: 'failed' } });
    const currentParent = store.get(parent.id)!;
    assert.throws(() => store.transition(parent.id, {
      status: 'completed', expectedRevision: currentParent.revision, result: { ok: true },
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_CHILDREN_INCOMPLETE');
    assert.equal(store.get(parent.id)?.status, 'running');
  });

  it('blocks child execution and worker outcomes when the parent is not running', () => {
    const store = createTaskStore({ store: createMemoryStore() });
    const parent = store.create({ id: 'parent-gate', title: 'Parent gate' });
    const child = store.create({ id: 'child-gate', title: 'Child gate', parentTaskId: parent.id });
    assert.throws(() => store.transition(child.id, { status: 'running' }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_PARENT_NOT_RUNNING');
    store.transition(parent.id, { status: 'running' });
    const running = store.transition(child.id, { status: 'running' });
    store.transition(parent.id, { status: 'interrupted' });
    assert.throws(() => store.transition(child.id, {
      status: 'completed', expectedRevision: running.revision, result: { ok: true },
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_PARENT_NOT_RUNNING');
    assert.equal(store.get(child.id)?.status, 'running');
  });

  it('fences nested child leases when any ancestor orchestration stops', () => {
    let time = 100;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time });
    const root = store.create({ id: 'lease-root', title: 'Root' });
    const parent = store.create({ id: 'lease-parent', title: 'Parent', parentTaskId: root.id });
    const child = store.create({ id: 'lease-leaf', title: 'Leaf', parentTaskId: parent.id });
    store.transition(root.id, { status: 'running' });
    store.transition(parent.id, { status: 'running' });
    store.transition(child.id, { status: 'running' });
    const leased = store.claimExecutionLease(child.id, 'nested-worker', 5000);
    store.transition(root.id, { status: 'interrupted' });
    time = 200;
    assert.throws(() => store.renewExecutionLease(
      child.id, 'nested-worker', leased.executionLease!.token, 5000, leased.revision,
    ), (error: unknown) => error instanceof VirError && error.code === 'TASK_PARENT_NOT_RUNNING');
    assert.throws(() => store.transition(child.id, {
      status: 'completed', result: { stale: true }, workerId: 'nested-worker',
      leaseToken: leased.executionLease!.token,
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_PARENT_NOT_RUNNING');
    // A worker may still release its lease during shutdown after an ancestor stops.
    assert.equal(store.releaseExecutionLease(child.id, 'nested-worker', leased.executionLease!.token).executionLease, undefined);
  });


describe('@virca/persistence - durable task input and history bounds', () => {
  it('rejects unsafe task, parent, and session identifiers before persistence', () => {
    const store = createTaskStore({ store: createMemoryStore() });
    for (const id of ['../escape', 'nested\\child', 'bad\\u0000id', 'x'.repeat(257)]) {
      assert.throws(() => store.create({ id, title: 'Unsafe id' }), (error: unknown) =>
        error instanceof VirError && error.code === 'INVALID_ID');
    }
    assert.throws(() => store.create({ id: 'child', title: 'Child', parentTaskId: '../parent' }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_ID');
    assert.throws(() => store.create({ id: 'session-child', title: 'Child', sessionId: 'bad\\u0001session' }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_TASK');
  });

  it('bounds task titles and lifecycle reasons without storing partial records', () => {
    const backing = createMemoryStore();
    const store = createTaskStore({ store: backing });
    assert.throws(() => store.create({ id: 'long-title', title: 'x'.repeat(501) }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_TASK');
    const task = store.create({ id: 'bounded-reason', title: 'Bounded reason' });
    store.transition(task.id, { status: 'running' });
    const before = store.get(task.id);
    assert.throws(() => store.transition(task.id, { status: 'failed', error: { message: 'failed' }, reason: 'x'.repeat(2001) }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_TASK_REASON');
    assert.deepEqual(store.get(task.id), before);
  });

  it('rejects oversized task list requests while retaining normal pagination bounds', () => {
    const store = createTaskStore({ store: createMemoryStore() });
    assert.throws(() => store.list({ limit: 1001 }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_LIMIT');
    assert.deepEqual(store.list({ limit: 1 }), []);
  });

  it('keeps task timestamps monotonic when the system clock moves backwards', () => {
    let time = 1000;
    const store = createTaskStore({ store: createMemoryStore(), now: () => time });
    const task = store.create({ id: 'monotonic-task', title: 'Monotonic task' });
    time = 900;
    const running = store.transition(task.id, { status: 'running' });
    assert.equal(running.updatedAt, 1000);
    assert.equal(running.events.at(-1)?.at, 1000);
    time = 800;
    const failed = store.transition(task.id, { status: 'failed', error: { message: 'expected failure' } });
    assert.equal(failed.updatedAt, 1000);
    assert.equal(failed.finishedAt, 1000);
  });

  it('rejects invalid clocks and non-safe persisted timestamps', () => {
    const invalidClock = createTaskStore({ store: createMemoryStore(), now: () => Number.NaN });
    assert.throws(() => invalidClock.create({ title: 'Invalid clock' }),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_CLOCK');
    const backing = createMemoryStore();
    const store = createTaskStore({ store: backing });
    const task = store.create({ id: 'unsafe-time', title: 'Unsafe time' });
    const corrupt = backing.get('agent_tasks', task.id) as Record<string, unknown>;
    corrupt.updatedAt = Number.MAX_SAFE_INTEGER + 1;
    backing.put('agent_tasks', task.id, corrupt);
    assert.throws(() => store.get(task.id),
      (error: unknown) => error instanceof VirError && error.code === 'INVALID_TASK');
  });

  it('stops lifecycle growth before the event history can become unbounded', () => {
    const backing = createMemoryStore();
    const store = createTaskStore({ store: backing });
    const task = store.create({ id: 'event-limit', title: 'Event limit' });
    const current = backing.get('agent_tasks', task.id) as Record<string, unknown>;
    current.events = Array.from({ length: 1000 }, (_, index) => ({
      id: `event-${index}`, from: index === 0 ? null : 'queued', to: 'queued', at: task.createdAt,
    }));
    backing.put('agent_tasks', task.id, current);
    assert.throws(() => store.transition(task.id, { status: 'running' }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_EVENT_LIMIT_REACHED');
    assert.equal(store.get(task.id)?.status, 'queued');
  });
});


describe('@virca/persistence - snapshot restore safety', () => {
  it('rejects unsafe record ids before changing the target store', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-snapshot-id-'));
    const file = join(dir, 'snapshot.json');
    try {
      const store = createMemoryStore();
      store.put('items', 'keep', { value: 'original' });
      writeFileSync(file, JSON.stringify({ formatVersion: 1, items: { '../escape': { value: 'bad' } } }));
      assert.throws(() => importSnapshot({ store, path: file }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT');
      assert.deepEqual(store.get('items', 'keep'), { value: 'original' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects control characters and oversized record ids during restore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-snapshot-id-bounds-'));
    const file = join(dir, 'snapshot.json');
    try {
      const store = createMemoryStore();
      for (const id of ['bad' + String.fromCharCode(1) + 'id', 'x'.repeat(513)]) {
        writeFileSync(file, JSON.stringify({ formatVersion: 1, items: { [id]: { value: 1 } } }));
        assert.throws(() => importSnapshot({ store, path: file }),
          (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT');
      }
      assert.deepEqual(store.collections(), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects a snapshot record with an unsafe array-form id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-snapshot-array-id-'));
    const file = join(dir, 'snapshot.json');
    try {
      const store = createMemoryStore();
      writeFileSync(file, JSON.stringify({ formatVersion: 1, items: [{ id: 'a/b', value: 1 }] }));
      assert.throws(() => importSnapshot({ store, path: file }),
        (error: unknown) => error instanceof VirError && error.code === 'INVALID_SNAPSHOT');
      assert.deepEqual(store.collections(), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('fails preflight before writes when an existing record cannot be captured', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-snapshot-preflight-'));
    const file = join(dir, 'snapshot.json');
    try {
      const backing = createMemoryStore();
      backing.put('items', 'existing', { value: 'before' });
      const store = {
        ...backing,
        get(collection: string, id: string) {
          if (collection === 'items' && id === 'existing') return undefined;
          return backing.get(collection, id);
        },
      };
      writeFileSync(file, JSON.stringify({ formatVersion: 1, items: { added: { value: 'new' } } }));
      assert.throws(() => importSnapshot({ store, path: file }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_IMPORT_PREFLIGHT_FAILED');
      assert.deepEqual(backing.get('items', 'existing'), { value: 'before' });
      assert.equal(backing.get('items', 'added'), undefined);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects duplicate existing record ids during rollback preflight before mutation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-snapshot-budget-'));
    const file = join(dir, 'snapshot.json');
    try {
      const backing = createMemoryStore();
      backing.put('items', 'existing', { value: 'before' });
      const store = {
        ...backing,
        ids(collection: string) {
          return collection === 'items' ? ['existing', 'existing'] : backing.ids(collection);
        },
      };
      writeFileSync(file, JSON.stringify({ formatVersion: 1, items: { added: { value: 'new' } } }));
      assert.throws(() => importSnapshot({ store, path: file }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_IMPORT_PREFLIGHT_FAILED');
      assert.deepEqual(backing.get('items', 'existing'), { value: 'before' });
      assert.equal(backing.get('items', 'added'), undefined);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects exported stores with unsafe record ids instead of creating unrestorable backups', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-snapshot-export-id-'));
    try {
      const backing = createMemoryStore();
      backing.put('items', 'bad/id', { value: 1 });
      assert.throws(() => exportSnapshot({ store: backing, path: join(dir, 'backup.json') }),
        (error: unknown) => error instanceof VirError && error.code === 'SNAPSHOT_EXPORT_FAILED');
      assert.equal(existsSync(join(dir, 'backup.json')), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
