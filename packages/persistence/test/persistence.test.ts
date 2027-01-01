import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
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
} from '../src/index.js';
import { createSessionStore } from '../src/sessions.js';
import { createSessionStore } from '../src/sessions.js';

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

describe('@virca/persistence - agent sessions', () => {
  it('recovers session messages and lifecycle state from the file store', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-sessions-'));
    try {
      const first = createSessionStore({ store: createFileStore({ dir }), now: () => 100 });
      first.create({ id: 'session-1', title: 'Recovery test' });
      first.append('session-1', { role: 'user', content: 'Continue my work', expectedRevision: 1 });

      const second = createSessionStore({ store: createFileStore({ dir }), now: () => 200 });
      const recovered = second.get('session-1');
      assert.equal(recovered?.status, 'active');
      assert.equal(recovered?.revision, 2);
      assert.equal(recovered?.messages[0]?.content, 'Continue my work');
      second.interrupt('session-1');
      assert.deepEqual(second.recoverable().map((session) => session.id), ['session-1']);
      second.resume('session-1');
      second.complete('session-1');
      assert.equal(second.get('session-1')?.status, 'completed');
      assert.throws(() => second.append('session-1', { role: 'user', content: 'too late' }), (error: unknown) => error instanceof VirError && error.code === 'SESSION_COMPLETED');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects stale session revisions', () => {
    const sessions = createSessionStore({ store: createMemoryStore(), now: () => 100 });
    sessions.create({ id: 'revisioned' });
    sessions.append('revisioned', { role: 'user', content: 'first', expectedRevision: 1 });
    assert.throws(() => sessions.append('revisioned', { role: 'assistant', content: 'stale', expectedRevision: 1 }), (error: unknown) => error instanceof VirError && error.code === 'SESSION_CONFLICT');
  });
});
