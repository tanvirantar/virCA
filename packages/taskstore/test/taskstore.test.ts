import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VirError } from '@virca/core';
import { createMemoryStore, createFileStore } from '@virca/persistence';
import { createTaskStore } from '../src/index.js';
import { canTransition, assertTransition, ALLOWED_TRANSITIONS } from '../src/state.js';

describe('@virca/taskstore - state', () => {
  it('stores detached snapshots for verification reports and plans', () => {
    const store = createMemoryStore();
    const tasks = createTaskStore({ store });
    const task = tasks.create({ assignmentId: 'snapshot-isolation', department: 'quality', capability: 'verify', correlationId: 'snapshot-isolation' });
    const report = { status: 'passed', commands: [{ name: 'typecheck', output: { lines: ['ok'] } }] };
    tasks.setVerification(task.id, report);
    report.commands[0].output.lines[0] = 'mutated outside store';
    const afterReportMutation = tasks.get(task.id)!;
    assert.equal((afterReportMutation.verification as any).commands[0].output.lines[0], 'ok');
    assert.equal((afterReportMutation.checks as any)[0].output.lines[0], 'ok');

    const plan = { status: 'active', goal: 'ship safely', steps: [{ id: 'step-1', notes: ['inspect'] }] };
    tasks.setPlan(task.id, plan);
    plan.steps[0].notes[0] = 'mutated outside store';
    const afterPlanMutation = tasks.get(task.id)!;
    assert.equal((afterPlanMutation.plan as any).steps[0].notes[0], 'inspect');
  });

  it('valid transitions', () => {
    assert.equal(canTransition('queued', 'ready'), true);
    assert.equal(canTransition('running', 'completed'), true);
  });
  it('invalid transition rejected', () => {
    assert.throws(() => assertTransition('completed', 'running'), (err: unknown) => {
      assert(err instanceof VirError);
      assert.equal((err as VirError).category, 'validation');
      assert((err as VirError).message.includes('completed'));
      assert((err as VirError).message.includes('running'));
      return true;
    });
  });
  it('terminal states never transition', () => {
    for (const t of ['completed', 'failed', 'cancelled'] as const) {
      assert.equal(ALLOWED_TRANSITIONS[t].length, 0);
    }
  });
  it('every invalid transition rejected', () => {
    const states = Object.keys(ALLOWED_TRANSITIONS) as (keyof typeof ALLOWED_TRANSITIONS)[];
    for (const from of states) {
      for (const to of states) {
        if (!ALLOWED_TRANSITIONS[from].includes(to as never)) {
          assert.throws(() => assertTransition(from as never, to as never), VirError);
        }
      }
    }
  });
});

describe('@virca/taskstore - store', () => {

  it('rejects stale task updates instead of overwriting a newer revision', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing, clock: () => 1000 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    assert.equal(task.revision, 1);

    const staleWriter = {
      ...backing,
      compareAndSwap() {
        // Simulate another process winning the CAS after this writer read its record.
        return false;
      },
    };
    const staleStore = createTaskStore({ store: staleWriter, clock: () => 2000 });
    ts.setState(task.id, 'ready');
    assert.throws(() => staleStore.setState(task.id, 'ready'), (error: unknown) => {
      assert(error instanceof VirError);
      assert.equal((error as VirError).code, 'TASK_REVISION_CONFLICT');
      return true;
    });
    assert.equal(ts.get(task.id)?.state, 'ready');
    assert.equal(ts.get(task.id)?.revision, 2);
  });

  it('increments task revisions for every persisted mutation', () => {
    const ts = createTaskStore({ store: createMemoryStore(), clock: () => 1000 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    const ready = ts.setState(task.id, 'ready');
    const running = ts.setState(task.id, 'running');
    const progress = ts.recordProgress(task.id, 'working');
    assert.equal(ready.revision, 2);
    assert.equal(running.revision, 3);
    assert.equal(progress.revision, 4);
  });

  it('upgrades legacy task records without revisions on first successful mutation', () => {
    const backing = createMemoryStore();
    backing.put('tasks', 'legacy-task', {
      id: 'legacy-task',
      assignmentId: 'legacy-assignment',
      department: 'engineering',
      capability: 'build',
      state: 'queued',
      correlationId: 'legacy-correlation',
      createdAt: 1,
      updatedAt: 1,
      attempts: 0,
      progress: [],
    });
    const ts = createTaskStore({ store: backing, clock: () => 2 });
    const updated = ts.setState('legacy-task', 'ready');
    assert.equal(updated.state, 'ready');
    assert.equal(updated.revision, 1);
    assert.equal(ts.get('legacy-task')?.revision, 1);
  });

  it('rejects persisted task records with invalid identity or state shape', () => {
    const backing = createMemoryStore();
    backing.put('tasks', 'null-record', null);
    backing.put('tasks', 'wrong-id', {
      id: 'different-id',
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'queued',
      correlationId: 'wrong-id',
      createdAt: 1,
      updatedAt: 1,
      attempts: 0,
      progress: [],
    });
    backing.put('tasks', 'unknown-state', {
      id: 'unknown-state',
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'finished',
      correlationId: 'unknown-state',
      createdAt: 1,
      updatedAt: 1,
      attempts: 0,
      progress: [],
    });
    const tasks = createTaskStore({ store: backing });
    const isInvalidRecord = (error: unknown) =>
      error instanceof VirError &&
      error.code === 'TASK_RECORD_INVALID' &&
      error.category === 'storage' &&
      error.retryable === false;

    assert.throws(() => tasks.get('null-record'), isInvalidRecord);
    assert.throws(() => tasks.get('wrong-id'), isInvalidRecord);
    assert.throws(() => tasks.get('unknown-state'), isInvalidRecord);
  });

  it('rejects malformed and exhausted task revisions without mutating records', () => {
    const seed = (revision: number) => ({
      id: 'revision-task',
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'queued',
      correlationId: 'revision-task',
      createdAt: 1,
      updatedAt: 1,
      attempts: 0,
      progress: [],
      revision,
    });

    const malformedBacking = createMemoryStore();
    malformedBacking.put('tasks', 'revision-task', seed(1.5));
    const malformedTasks = createTaskStore({ store: malformedBacking });
    assert.throws(() => malformedTasks.setState('revision-task', 'ready'), (error: unknown) =>
      error instanceof VirError &&
      error.code === 'TASK_REVISION_METADATA_INVALID' &&
      error.category === 'storage');
    assert.throws(() => malformedTasks.get('revision-task'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_REVISION_METADATA_INVALID');
    assert.throws(() => malformedTasks.list(), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_REVISION_METADATA_INVALID');
    assert.equal((malformedBacking.get('tasks', 'revision-task') as any).state, 'queued');

    const exhaustedBacking = createMemoryStore();
    exhaustedBacking.put('tasks', 'revision-task', seed(Number.MAX_SAFE_INTEGER));
    const exhaustedTasks = createTaskStore({ store: exhaustedBacking });
    assert.throws(() => exhaustedTasks.setState('revision-task', 'ready'), (error: unknown) =>
      error instanceof VirError &&
      error.code === 'TASK_REVISION_EXHAUSTED' &&
      error.category === 'storage');
    assert.equal((exhaustedBacking.get('tasks', 'revision-task') as any).state, 'queued');
    assert.equal((exhaustedBacking.get('tasks', 'revision-task') as any).revision, Number.MAX_SAFE_INTEGER);
  });

  it('returns typed storage errors when persisted task records cannot be cloned', () => {
    const backing = createMemoryStore();
    backing.put('tasks', 'uncloneable-task', {
      id: 'uncloneable-task',
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'queued',
      correlationId: 'uncloneable',
      createdAt: 1,
      updatedAt: 1,
      attempts: 0,
      progress: [],
      invalidRuntimeValue: () => undefined,
    });
    const ts = createTaskStore({ store: backing });
    const isTypedStorageError = (error: unknown) =>
      error instanceof VirError &&
      error.code === 'TASK_RECORD_NOT_CLONEABLE' &&
      error.category === 'storage' &&
      error.retryable === false;

    assert.throws(() => ts.get('uncloneable-task'), isTypedStorageError);
    assert.throws(() => ts.setState('uncloneable-task', 'ready'), isTypedStorageError);
    assert.throws(() => ts.list(), isTypedStorageError);
    assert.equal((backing.get('tasks', 'uncloneable-task') as any).state, 'queued');
  });

  it('uses typed clone errors for corrupt parent and dependency graph records', () => {
    const backing = createMemoryStore();
    const invalid = (id: string) => ({
      id,
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'running',
      correlationId: id,
      createdAt: 1,
      updatedAt: 1,
      attempts: 1,
      progress: [],
      invalidRuntimeValue: () => undefined,
    });
    backing.put('tasks', 'bad-parent', invalid('bad-parent'));
    backing.put('tasks', 'bad-dependency', invalid('bad-dependency'));
    const tasks = createTaskStore({ store: backing });
    const isTypedStorageError = (error: unknown) =>
      error instanceof VirError &&
      error.code === 'TASK_RECORD_NOT_CLONEABLE' &&
      error.category === 'storage';

    assert.throws(() => tasks.create({
      assignmentId: 'child-parent',
      parentTaskId: 'bad-parent',
      department: 'engineering',
      capability: 'build',
      correlationId: 'child-parent',
    }), isTypedStorageError);

    assert.throws(() => tasks.create({
      assignmentId: 'child-dependency',
      dependsOnTaskIds: ['bad-dependency'],
      department: 'engineering',
      capability: 'build',
      correlationId: 'child-dependency',
    }), isTypedStorageError);
  });

  it('uses typed clone errors for corrupt retry and startup recovery records', () => {
    const backing = createMemoryStore();
    backing.put('tasks', 'bad-retry-dependency', {
      id: 'bad-retry-dependency',
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'completed',
      correlationId: 'bad-retry-dependency',
      createdAt: 1,
      updatedAt: 1,
      attempts: 1,
      progress: [],
      invalidRuntimeValue: () => undefined,
    });
    backing.put('tasks', 'retry-parent', {
      id: 'retry-parent',
      assignmentId: 'legacy',
      department: 'engineering',
      capability: 'build',
      state: 'failed',
      correlationId: 'retry-parent',
      createdAt: 1,
      updatedAt: 1,
      attempts: 1,
      dependsOnTaskIds: ['bad-retry-dependency'],
      progress: [],
    });
    const tasks = createTaskStore({ store: backing });
    const isTypedStorageError = (error: unknown) =>
      error instanceof VirError &&
      error.code === 'TASK_RECORD_NOT_CLONEABLE' &&
      error.category === 'storage';

    assert.throws(() => tasks.authorizeRecoveryRetry('retry-parent'), isTypedStorageError);
    assert.equal((backing.get('tasks', 'retry-parent') as any).state, 'failed');
    assert.throws(() => tasks.recoverOnStartup(), isTypedStorageError);
  });

  it('created task is queued', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    assert.equal(t.state, 'queued');
    assert.equal(t.createdAt, 1000);
  });

  it('progress only while running', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    assert.throws(() => ts.recordProgress(t.id, 'msg'), (err: unknown) => err instanceof VirError);
    ts.setState(t.id, 'ready');
    ts.setState(t.id, 'running');
    const updated = ts.recordProgress(t.id, 'msg');
    assert.equal(updated.progress.length, 1);
    assert.equal(updated.progress[0]!.message, 'msg');
  });

  it('bounds progress message size and per-task history growth', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing });
    const task = ts.create({ assignmentId: 'bounded-progress', department: 'engineering', capability: 'build', correlationId: 'progress' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    assert.throws(() => ts.recordProgress(task.id, 'x'.repeat(8_193)), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_PROGRESS_MESSAGE_INVALID');
    const record = backing.get('tasks', task.id) as any;
    record.progress = Array.from({ length: 10_000 }, (_, index) => ({ at: index, message: 'event' }));
    backing.put('tasks', task.id, record);
    assert.throws(() => ts.recordProgress(task.id, 'one more event'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_PROGRESS_LIMIT_REACHED');
    assert.equal((backing.get('tasks', task.id) as any).progress.length, 10_000);
  });

  it('bounds total progress text and fails clearly on corrupt stored history', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing });
    const task = ts.create({ assignmentId: 'progress-size', department: 'engineering', capability: 'build', correlationId: 'progress-size' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    const stored = backing.get('tasks', task.id) as any;
    stored.progress = [{ at: 1, message: 'x'.repeat(1_048_576) }];
    backing.put('tasks', task.id, stored);
    assert.throws(() => ts.recordProgress(task.id, 'y'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_PROGRESS_SIZE_LIMIT_REACHED');
    const corrupt = backing.get('tasks', task.id) as any;
    corrupt.progress = null;
    backing.put('tasks', task.id, corrupt);
    assert.throws(() => ts.recordProgress(task.id, 'new event'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_PROGRESS_HISTORY_INVALID');
  });

  it('result only while running', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    assert.throws(() => ts.setResult(t.id, { x: 1 }), (err: unknown) => err instanceof VirError);
    ts.setState(t.id, 'ready');
    ts.setState(t.id, 'running');
    const updated = ts.setResult(t.id, { x: 1 });
    assert.deepEqual(updated.result, { x: 1 });
  });

  it('setError only while running', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    assert.throws(() => ts.setError(t.id, new Error('x')), (err: unknown) => err instanceof VirError);
  });

  it('attempts bumps on entering running', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.setState(t.id, 'ready');
    const r = ts.setState(t.id, 'running');
    assert.equal(r.attempts, 1);
    assert.equal(r.updatedAt, 1000);
  });

  it('timestamps from injected clock', () => {
    let now = 5000;
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => now });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    assert.equal(t.createdAt, 5000);
    now = 6000;
    const t2 = ts.setState(t.id, 'ready');
    assert.equal(t2.updatedAt, 6000);
  });

  it('filtering by state, department, correlationId', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.create({ assignmentId: 'a2', department: 'd2', capability: 'cap', correlationId: 'c2' });
    assert.equal(ts.list({ department: 'd1' }).length, 1);
    assert.equal(ts.list({ correlationId: 'c2' }).length, 1);
    assert.equal(ts.list({ state: 'queued' }).length, 2);
  });

  it('second store instance sees persisted tasks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'virca-task-'));
    try {
      const s1 = createFileStore({ dir });
      const ts1 = createTaskStore({ store: s1, clock: () => 1000 });
      const t = ts1.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
      const s2 = createFileStore({ dir });
      const ts2 = createTaskStore({ store: s2, clock: () => 2000 });
      assert.equal(ts2.get(t.id)?.assignmentId, 'a1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });


  it('retries startup recovery against a newer running revision without losing progress', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing, clock: () => 1000 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');

    let raced = false;
    const racingStore = {
      ...backing,
      compareAndSwap(collection: string, id: string, expectedRevision: number | null, value: unknown) {
        if (!raced && collection === 'tasks' && id === task.id && expectedRevision !== null) {
          raced = true;
          const current = backing.get(collection, id) as any;
          const concurrent = { ...current, revision: current.revision + 1, progress: [...current.progress, { at: 1500, message: 'worker checkpoint' }] };
          backing.compareAndSwap(collection, id, current.revision, concurrent);
          return false;
        }
        return backing.compareAndSwap(collection, id, expectedRevision, value);
      },
    };
    const recovering = createTaskStore({ store: racingStore, clock: () => 2000 });
    assert.deepEqual(recovering.recoverOnStartup(), [task.id]);
    const recovered = ts.get(task.id)!;
    assert.equal(recovered.state, 'blocked');
    assert.equal(recovered.revision, 5);
    assert.deepEqual(recovered.progress.map((entry) => entry.message), [
      'worker checkpoint',
      'recovered on startup; task is blocked pending explicit resume',
    ]);
  });

  it('continues recovering independent tasks when one task remains contended', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing, clock: () => 1000 });
    const contended = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    const recoverable = ts.create({ assignmentId: 'a2', department: 'd1', capability: 'cap', correlationId: 'c1' });
    for (const task of [contended, recoverable]) {
      ts.setState(task.id, 'ready');
      ts.setState(task.id, 'running');
    }
    let rejected = 0;
    const racingStore = {
      ...backing,
      compareAndSwap(collection: string, id: string, expectedRevision: number | null, value: unknown) {
        if (collection === 'tasks' && id === contended.id && expectedRevision !== null) {
          rejected += 1;
          return false;
        }
        return backing.compareAndSwap(collection, id, expectedRevision, value);
      },
    };
    const recovering = createTaskStore({ store: racingStore, clock: () => 2000 });
    assert.throws(() => recovering.recoverOnStartup(), (error: unknown) => {
      assert(error instanceof VirError);
      assert.equal((error as VirError).code, 'TASK_RECOVERY_CONTENTION');
      assert.deepEqual((error as VirError).details, {
        taskIds: [contended.id],
        recoveredTaskIds: [recoverable.id],
        attemptsPerTask: 3,
      });
      return true;
    });
    assert.equal(rejected, 3);
    assert.equal(ts.get(contended.id)?.state, 'running');
    assert.equal(ts.get(recoverable.id)?.state, 'blocked');
  });

  it('does not interrupt a task that became terminal after startup snapshot', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing, clock: () => 1000 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    const snapshot = backing.list('tasks')[0] as any;
    ts.setState(task.id, 'completed');
    const racingStore = {
      ...backing,
      list: () => [snapshot],
    };
    const recovering = createTaskStore({ store: racingStore, clock: () => 2000 });
    assert.deepEqual(recovering.recoverOnStartup(), []);
    assert.equal(ts.get(task.id)?.state, 'completed');
  });

  it('preserves recovery authorization when a resumed runtime refreshes its checkpoint', () => {
    const ts = createTaskStore({ store: createMemoryStore(), clock: () => 1234 });
    const task = ts.create({ assignmentId: 'assignment-1', department: 'engineering', capability: 'build', correlationId: 'cor-1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    ts.setResumeState(task.id, { goal: 'Implement the JSON export', plan: { id: 'plan-1' }, completedSteps: ['inspect'] });
    ts.recoverOnStartup();
    const authorized = ts.authorizeRecoveryRetry(task.id);
    assert.equal((authorized.resumeState as any).recovery.decision, 'retry');
    ts.setResumeState(task.id, {
      goal: 'Implement the JSON export',
      plan: { id: 'plan-1', status: 'active' },
      completedSteps: ['inspect'],
      filesChanged: ['src/export.ts'],
      resumable: true,
    });
    const resumed = ts.get(task.id)!;
    assert.equal((resumed.resumeState as any).recovery.decision, 'retry');
    assert.equal((resumed.resumeState as any).recovery.authorizedAt, 1234);
    assert.deepEqual((resumed.resumeState as any).completedSteps, ['inspect']);
    assert.deepEqual((resumed.resumeState as any).filesChanged, ['src/export.ts']);
  });

  it('clears stale errors and records verification state in checkpoint updates', () => {
    const ts = createTaskStore({ store: createMemoryStore(), clock: () => 4567 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'build', correlationId: 'c1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    ts.setResumeState(task.id, { lastError: 'previous failure', verificationStatus: 'failed', recovery: { decision: 'retry' } });
    const updated = ts.setResumeState(task.id, { lastError: null, verificationStatus: 'passed', completedSteps: ['change', 'verify'] });
    assert.equal(updated.lastError, undefined);
    assert.equal(updated.verificationStatus, 'passed');
    assert.deepEqual((updated.resumeState as any).recovery, { decision: 'retry' });
    assert.deepEqual((updated.resumeState as any).completedSteps, ['change', 'verify']);
  });

  it('rejects uncloneable resume checkpoint payloads with a typed validation error', () => {
    const ts = createTaskStore({ store: createMemoryStore(), clock: () => 7891 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'build', correlationId: 'c1' });
    assert.throws(() => ts.setResumeState(task.id, { completedSteps: ['inspect'], callback: () => undefined }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_RESUME_STATE_NOT_CLONEABLE' && error.category === 'validation');
    const stored = ts.get(task.id)!;
    assert.equal(stored.revision, task.revision);
    assert.equal(stored.resumeState, undefined);
  });

  it('isolates nested resume checkpoint metadata from caller mutations', () => {
    const ts = createTaskStore({ store: createMemoryStore(), clock: () => 7890 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'build', correlationId: 'c1' });
    const completedSteps = ['inspect'];
    const filesChanged = [{ path: 'src/a.ts', lines: [1, 2] }];
    const pendingApprovals = [{ tool: 'write', args: { path: 'src/a.ts' } }];
    const state = {
      completedSteps,
      filesChanged,
      pendingApprovals,
      plan: { steps: [{ id: 'step-1', metadata: { owner: 'worker' } }] },
    };
    ts.setResumeState(task.id, state);
    completedSteps.push('mutated');
    filesChanged[0]!.lines.push(3);
    pendingApprovals[0]!.args.path = 'src/other.ts';
    state.plan.steps[0]!.metadata.owner = 'caller';
    const stored = ts.get(task.id)!;
    assert.deepEqual(stored.completedSteps, ['inspect']);
    assert.deepEqual(stored.filesChanged, [{ path: 'src/a.ts', lines: [1, 2] }]);
    assert.deepEqual(stored.pendingApprovals, [{ tool: 'write', args: { path: 'src/a.ts' } }]);
    assert.deepEqual((stored.resumeState as any).plan.steps[0].metadata, { owner: 'worker' });
  });

  it('only reopens completed tasks when verification recovery is explicitly pending', () => {
    const ts = createTaskStore({ store: createMemoryStore(), clock: () => 5678 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'build', correlationId: 'c1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    ts.setResult(task.id, { ok: true });
    ts.setResumeState(task.id, { resumable: true, verificationStatus: 'passed' });
    ts.setState(task.id, 'completed');
    assert.throws(() => ts.reopen(task.id), VirError);
    const recoveryTasks = createTaskStore({ store: createMemoryStore(), clock: () => 5679 });
    const recoverable = recoveryTasks.create({ assignmentId: 'a2', department: 'd1', capability: 'build', correlationId: 'c2' });
    recoveryTasks.setState(recoverable.id, 'ready');
    recoveryTasks.setState(recoverable.id, 'running');
    recoveryTasks.setResult(recoverable.id, { ok: true });
    recoveryTasks.setResumeState(recoverable.id, { resumable: true, verificationStatus: 'unknown' });
    recoveryTasks.setState(recoverable.id, 'completed');
    const reopened = recoveryTasks.reopen(recoverable.id);
    assert.equal(reopened.state, 'ready');
  });

  it('requires every parent task to remain running before a child can start', () => {
    const ts = createTaskStore({ store: createMemoryStore() });
    const root = ts.create({ assignmentId: 'root', department: 'engineering', capability: 'orchestrate', correlationId: 'hierarchy' });
    const child = ts.create({ assignmentId: 'child', parentTaskId: root.id, department: 'engineering', capability: 'build', correlationId: 'hierarchy' });
    ts.setState(child.id, 'ready');
    assert.throws(() => ts.setState(child.id, 'running'), (err: unknown) =>
      err instanceof VirError && err.code === 'TASK_PARENT_NOT_RUNNING');
    ts.setState(root.id, 'ready');
    ts.setState(root.id, 'running');
    assert.equal(ts.setState(child.id, 'running').state, 'running');
  });

  it('fences child progress and result writes after an ancestor stops', () => {
    const ts = createTaskStore({ store: createMemoryStore() });
    const root = ts.create({ assignmentId: 'root', department: 'engineering', capability: 'orchestrate', correlationId: 'hierarchy' });
    const child = ts.create({ assignmentId: 'child', parentTaskId: root.id, department: 'engineering', capability: 'build', correlationId: 'hierarchy' });
    ts.setState(root.id, 'ready');
    ts.setState(root.id, 'running');
    ts.setState(child.id, 'ready');
    ts.setState(child.id, 'running');
    ts.setState(root.id, 'failed');
    assert.throws(() => ts.recordProgress(child.id, 'late progress'), (err: unknown) =>
      err instanceof VirError && err.code === 'TASK_PARENT_NOT_RUNNING');
    assert.throws(() => ts.setResult(child.id, { ok: true }), (err: unknown) =>
      err instanceof VirError && err.code === 'TASK_PARENT_NOT_RUNNING');
    // A child may still record its own failure to settle the interrupted work.
    assert.equal(ts.setState(child.id, 'failed').state, 'failed');
  });

  it('blocks dependent tasks until all prerequisite tasks complete', () => {
    const ts = createTaskStore({ store: createMemoryStore() });
    const prerequisite = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'build', correlationId: 'c1' });
    const dependent = ts.create({ assignmentId: 'a2', department: 'd1', capability: 'test', correlationId: 'c2', dependsOnTaskIds: [prerequisite.id] });
    ts.setState(dependent.id, 'ready');
    assert.throws(() => ts.setState(dependent.id, 'running'), (err: unknown) =>
      err instanceof VirError && err.code === 'TASK_DEPENDENCIES_NOT_MET');
    ts.setState(prerequisite.id, 'ready');
    ts.setState(prerequisite.id, 'running');
    ts.setState(prerequisite.id, 'completed');
    assert.equal(ts.setState(dependent.id, 'running').state, 'running');
  });

  it('prevents a parent from completing while child tasks remain unfinished', () => {
    const ts = createTaskStore({ store: createMemoryStore() });
    const parent = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'release', correlationId: 'c1' });
    const child = ts.create({ assignmentId: 'a2', department: 'd1', capability: 'build', correlationId: 'c2', parentTaskId: parent.id });
    ts.setState(parent.id, 'ready');
    ts.setState(parent.id, 'running');
    assert.throws(() => ts.setState(parent.id, 'completed'), (err: unknown) =>
      err instanceof VirError && err.code === 'TASK_CHILDREN_NOT_COMPLETE');
    ts.setState(child.id, 'ready');
    ts.setState(child.id, 'running');
    ts.setState(child.id, 'completed');
    assert.equal(ts.setState(parent.id, 'completed').state, 'completed');
  });

  it('rejects empty task metadata and malformed dependency input', () => {
    const ts = createTaskStore({ store: createMemoryStore() });
    assert.throws(() => ts.create({ assignmentId: ' ', department: 'engineering', capability: 'build', correlationId: 'c1' }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_INVALID_INPUT');
    assert.throws(() => ts.create({ assignmentId: 'a1', department: 'engineering', capability: 'build', correlationId: 'c1', dependsOnTaskIds: ['  '] }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_INVALID_INPUT');
    assert.throws(() => ts.create({ assignmentId: 'a1', department: 'engineering', capability: 'build', correlationId: 'c1', dependsOnTaskIds: Array.from({ length: 257 }, (_, i) => `task-${i}`) }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_TOO_MANY_DEPENDENCIES');
  });

  it('rejects missing task dependencies when creating a task', () => {
    const ts = createTaskStore({ store: createMemoryStore() });
    assert.throws(() => ts.create({
      assignmentId: 'a1', department: 'd1', capability: 'build', correlationId: 'c1',
      dependsOnTaskIds: ['missing-task'],
    }), (err: unknown) => err instanceof VirError && err.code === 'TASK_DEPENDENCY_NOT_FOUND');
  });

  it('rejects a dependency whose existing prerequisite graph contains a cycle', () => {
    const backing = createMemoryStore();
    backing.put('tasks', 'dependency-a', {
      id: 'dependency-a', dependsOnTaskIds: ['dependency-b'], state: 'queued', progress: [],
    });
    backing.put('tasks', 'dependency-b', {
      id: 'dependency-b', dependsOnTaskIds: ['dependency-a'], state: 'queued', progress: [],
    });
    const ts = createTaskStore({ store: backing });
    assert.throws(() => ts.create({
      assignmentId: 'new', department: 'engineering', capability: 'build', correlationId: 'cycle',
      dependsOnTaskIds: ['dependency-a'],
    }), (err: unknown) => err instanceof VirError && err.code === 'TASK_DEPENDENCY_CYCLE');
  });

  it('bounds ancestor checks and rejects corrupt legacy dependency metadata', () => {
    const deep = createMemoryStore();
    for (let i = 0; i < 258; i += 1) {
      deep.put('tasks', `deep-${i}`, { id: `deep-${i}`, parentTaskId: i === 257 ? undefined : `deep-${i + 1}`, state: 'running', progress: [] });
    }
    const deepTasks = createTaskStore({ store: deep });
    assert.throws(() => deepTasks.create({ assignmentId: 'child', parentTaskId: 'deep-0', department: 'engineering', capability: 'build', correlationId: 'deep' }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_HIERARCHY_TOO_DEEP');

    const corrupt = createMemoryStore();
    corrupt.put('tasks', 'corrupt-dependency', { id: 'corrupt-dependency', dependsOnTaskIds: 'not-an-array', state: 'completed', progress: [] });
    const corruptTasks = createTaskStore({ store: corrupt });
    assert.throws(() => corruptTasks.create({ assignmentId: 'child', department: 'engineering', capability: 'build', correlationId: 'corrupt', dependsOnTaskIds: ['corrupt-dependency'] }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_DEPENDENCY_METADATA_INVALID');
  });

  it('rejects descendants beneath a terminal grandparent in legacy hierarchies', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing });
    const root = ts.create({ assignmentId: 'root', department: 'engineering', capability: 'orchestrate', correlationId: 'terminal-ancestor' });
    const parent = ts.create({ assignmentId: 'parent', parentTaskId: root.id, department: 'engineering', capability: 'orchestrate', correlationId: 'terminal-ancestor' });
    const storedRoot = backing.get('tasks', root.id) as any;
    storedRoot.state = 'completed';
    backing.put('tasks', root.id, storedRoot);
    assert.throws(() => ts.create({
      assignmentId: 'grandchild', parentTaskId: parent.id, department: 'engineering', capability: 'build', correlationId: 'terminal-ancestor',
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_PARENT_TERMINAL');
  });

  it('rejects a child when an existing ancestor chain is cyclic or broken', () => {
    const cyclic = createMemoryStore();
    cyclic.put('tasks', 'parent-a', { id: 'parent-a', parentTaskId: 'parent-b', state: 'running', progress: [] });
    cyclic.put('tasks', 'parent-b', { id: 'parent-b', parentTaskId: 'parent-a', state: 'running', progress: [] });
    const cyclicTasks = createTaskStore({ store: cyclic });
    assert.throws(() => cyclicTasks.create({
      assignmentId: 'child', parentTaskId: 'parent-a', department: 'engineering', capability: 'build', correlationId: 'cycle',
    }), (err: unknown) => err instanceof VirError && err.code === 'TASK_HIERARCHY_CYCLE');

    const broken = createMemoryStore();
    broken.put('tasks', 'orphan-parent', { id: 'orphan-parent', parentTaskId: 'missing-ancestor', state: 'running', progress: [] });
    const brokenTasks = createTaskStore({ store: broken });
    assert.throws(() => brokenTasks.create({
      assignmentId: 'child', parentTaskId: 'orphan-parent', department: 'engineering', capability: 'build', correlationId: 'broken',
    }), (err: unknown) => err instanceof VirError && err.code === 'TASK_PARENT_NOT_FOUND');
  });

  it('requires explicit retry authorization for an interrupted task', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    ts.recoverOnStartup();
    assert.throws(() => ts.authorizeRecoveryRetry('missing'), VirError);
    assert.throws(() => ts.authorizeRecoveryRetry(task.id), (err: unknown) =>
      err instanceof VirError && err.code === 'RECOVERY_NOT_PENDING');
    const authorized = ts.authorizeRecoveryRetry(task.id);
    assert.equal((authorized.resumeState as any).recovery.decision, 'retry');
    assert.equal((authorized.resumeState as any).recovery.authorizedAt, 1000);
    assert.equal(authorized.state, 'ready');
  });

  it('rejects malformed legacy dependencies and exhausted attempt counters before starting', () => {
    const dependencyStore = createMemoryStore();
    const dependencyTasks = createTaskStore({ store: dependencyStore });
    const dependencyTask = dependencyTasks.create({ assignmentId: 'legacy-deps', department: 'engineering', capability: 'build', correlationId: 'start-validation' });
    const dependencyRecord = dependencyStore.get('tasks', dependencyTask.id) as any;
    dependencyRecord.dependsOnTaskIds = 'broken';
    dependencyStore.put('tasks', dependencyTask.id, dependencyRecord);
    dependencyTasks.setState(dependencyTask.id, 'ready');
    assert.throws(() => dependencyTasks.setState(dependencyTask.id, 'running'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_DEPENDENCY_METADATA_INVALID');
    assert.equal(dependencyTasks.get(dependencyTask.id)?.state, 'ready');

    const attemptsStore = createMemoryStore();
    const attemptsTasks = createTaskStore({ store: attemptsStore });
    const attemptsTask = attemptsTasks.create({ assignmentId: 'exhausted-attempts', department: 'engineering', capability: 'build', correlationId: 'start-validation' });
    attemptsTasks.setState(attemptsTask.id, 'ready');
    const attemptsRecord = attemptsStore.get('tasks', attemptsTask.id) as any;
    attemptsRecord.attempts = Number.MAX_SAFE_INTEGER;
    attemptsStore.put('tasks', attemptsTask.id, attemptsRecord);
    assert.throws(() => attemptsTasks.setState(attemptsTask.id, 'running'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_ATTEMPT_LIMIT_REACHED');
    assert.equal(attemptsTasks.get(attemptsTask.id)?.state, 'ready');
  });

  it('rejects corrupt retry dependency and attempt metadata without changing task state', () => {
    const dependencyStore = createMemoryStore();
    const dependencyTasks = createTaskStore({ store: dependencyStore });
    const dependencyTask = dependencyTasks.create({ assignmentId: 'bad-deps', department: 'engineering', capability: 'build', correlationId: 'retry-metadata' });
    dependencyTasks.setState(dependencyTask.id, 'ready');
    dependencyTasks.setState(dependencyTask.id, 'running');
    dependencyTasks.setState(dependencyTask.id, 'failed');
    const corruptDependencies = dependencyStore.get('tasks', dependencyTask.id) as any;
    corruptDependencies.dependsOnTaskIds = 'not-an-array';
    dependencyStore.put('tasks', dependencyTask.id, corruptDependencies);
    assert.throws(() => dependencyTasks.authorizeRecoveryRetry(dependencyTask.id), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_DEPENDENCY_METADATA_INVALID');
    assert.equal(dependencyTasks.get(dependencyTask.id)?.state, 'failed');

    const attemptsStore = createMemoryStore();
    const attemptsTasks = createTaskStore({ store: attemptsStore });
    const attemptsTask = attemptsTasks.create({ assignmentId: 'bad-attempts', department: 'engineering', capability: 'build', correlationId: 'retry-metadata' });
    attemptsTasks.setState(attemptsTask.id, 'ready');
    attemptsTasks.setState(attemptsTask.id, 'running');
    attemptsTasks.setState(attemptsTask.id, 'failed');
    const corruptAttempts = attemptsStore.get('tasks', attemptsTask.id) as any;
    corruptAttempts.attempts = Number.NaN;
    attemptsStore.put('tasks', attemptsTask.id, corruptAttempts);
    assert.throws(() => attemptsTasks.authorizeRecoveryRetry(attemptsTask.id), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_ATTEMPT_METADATA_INVALID');
    assert.equal(attemptsTasks.get(attemptsTask.id)?.state, 'failed');
  });

  it('requires explicit authorization before retrying a failed task', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 2000 });
    const task = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    ts.setState(task.id, 'failed');
    const authorized = ts.authorizeRecoveryRetry(task.id);
    assert.equal((authorized.resumeState as any).recovery.status, 'failed');
    assert.equal((authorized.resumeState as any).recovery.decision, 'retry');
    assert.equal(authorized.state, 'ready');
  });

  it('rejects malformed legacy progress entries before appending', () => {
    const backing = createMemoryStore();
    const ts = createTaskStore({ store: backing });
    const task = ts.create({ assignmentId: 'legacy-progress', department: 'engineering', capability: 'build', correlationId: 'legacy-progress' });
    ts.setState(task.id, 'ready');
    ts.setState(task.id, 'running');
    const record = backing.get('tasks', task.id) as any;
    record.progress = [{ at: Number.NaN, message: 'legacy event' }];
    backing.put('tasks', task.id, record);
    assert.throws(() => ts.recordProgress(task.id, 'new event'), (error: unknown) =>
      error instanceof VirError && error.code === 'TASK_PROGRESS_HISTORY_INVALID');
    assert.equal((backing.get('tasks', task.id) as any).progress[0].message, 'legacy event');
  });

  it('recovers tasks without exceeding progress limits or rewriting malformed history', () => {
    const fullStore = createMemoryStore();
    const fullTasks = createTaskStore({ store: fullStore, clock: () => 3000 });
    const full = fullTasks.create({ assignmentId: 'full-progress', department: 'engineering', capability: 'build', correlationId: 'recovery' });
    fullTasks.setState(full.id, 'ready');
    fullTasks.setState(full.id, 'running');
    const fullRecord = fullStore.get('tasks', full.id) as any;
    fullRecord.progress = Array.from({ length: 10_000 }, (_, index) => ({ at: index, message: 'event' }));
    fullStore.put('tasks', full.id, fullRecord);
    fullTasks.recoverOnStartup();
    const recoveredFull = fullTasks.get(full.id)!;
    assert.equal(recoveredFull.state, 'blocked');
    assert.equal(recoveredFull.progress.length, 10_000);
    assert.match((recoveredFull.resumeState as any).recovery.progressNotice, /history was preserved/);

    const malformedStore = createMemoryStore();
    const malformedTasks = createTaskStore({ store: malformedStore, clock: () => 4000 });
    const malformed = malformedTasks.create({ assignmentId: 'malformed-progress', department: 'engineering', capability: 'build', correlationId: 'recovery' });
    malformedTasks.setState(malformed.id, 'ready');
    malformedTasks.setState(malformed.id, 'running');
    const malformedRecord = malformedStore.get('tasks', malformed.id) as any;
    malformedRecord.progress = null;
    malformedStore.put('tasks', malformed.id, malformedRecord);
    malformedTasks.recoverOnStartup();
    const recoveredMalformed = malformedTasks.get(malformed.id)!;
    assert.equal(recoveredMalformed.state, 'blocked');
    assert.equal(recoveredMalformed.progress, null);
    assert.match((recoveredMalformed.resumeState as any).recovery.progressNotice, /malformed/);
  });

  it('recoverOnStartup moves running tasks to blocked', () => {
    const store = createMemoryStore();
    const ts = createTaskStore({ store, clock: () => 1000 });
    const t = ts.create({ assignmentId: 'a1', department: 'd1', capability: 'cap', correlationId: 'c1' });
    ts.setState(t.id, 'ready');
    ts.setState(t.id, 'running');
    const recovered = ts.recoverOnStartup();
    assert.deepEqual(recovered, [t.id]);
    const updated = ts.get(t.id)!;
    assert.equal(updated.state, 'blocked');
    assert.equal(updated.resumable, true);
    assert.deepEqual((updated.resumeState as any).recovery, {
      status: 'interrupted',
      recoveredAt: 1000,
      previousState: 'running',
      attempts: 1,
      progressCount: 0,
    });
    assert.match(updated.progress[updated.progress.length - 1]!.message, /blocked pending explicit resume/);
    // Recovery is idempotent: a second startup scan does not rewrite the task.
    assert.deepEqual(ts.recoverOnStartup(), []);
    assert.deepEqual(ts.get(t.id), updated);
  });
});

describe('@virca/taskstore - durable input and recovery integrity', () => {
  it('rejects unsafe task identifiers before storage lookup', () => {
    const tasks = createTaskStore({ store: createMemoryStore() });
    for (const id of ['../escape', 'nested\\task', 'bad\\u0000id', 'x'.repeat(257)]) {
      assert.throws(() => tasks.get(id), (error: unknown) =>
        error instanceof VirError && error.code === 'TASK_INVALID_INPUT');
    }
  });

  it('rejects malformed required metadata and duplicate dependency IDs', () => {
    const tasks = createTaskStore({ store: createMemoryStore() });
    assert.throws(() => tasks.create({
      assignmentId: 'a'.repeat(513), department: 'engineering', capability: 'build', correlationId: 'c',
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_INVALID_INPUT');
    assert.throws(() => tasks.create({
      assignmentId: 'valid', department: 'engineering', capability: 'build', correlationId: 'c',
      dependsOnTaskIds: ['same', 'same'],
    }), (error: unknown) => error instanceof VirError && error.code === 'TASK_INVALID_INPUT');
  });

  it('rejects invalid clock readings without creating or mutating tasks', () => {
    const backing = createMemoryStore();
    let time = 100;
    const tasks = createTaskStore({ store: backing, clock: () => time });
    const task = tasks.create({ assignmentId: 'clock-check', department: 'engineering', capability: 'build', correlationId: 'clock-check' });
    time = Number.NaN;
    assert.throws(() => tasks.setState(task.id, 'ready'),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_CLOCK_INVALID');
    assert.equal(tasks.get(task.id)?.state, 'queued');
    const invalid = createTaskStore({ store: createMemoryStore(), clock: () => Number.POSITIVE_INFINITY });
    assert.throws(() => invalid.create({ assignmentId: 'invalid-clock', department: 'engineering', capability: 'build', correlationId: 'invalid-clock' }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_CLOCK_INVALID');
  });

  it('keeps lifecycle and progress timestamps monotonic and internally consistent', () => {
    let time = 1000;
    const tasks = createTaskStore({ store: createMemoryStore(), clock: () => time });
    const task = tasks.create({ assignmentId: 'monotonic', department: 'engineering', capability: 'build', correlationId: 'monotonic' });
    time = 900;
    const ready = tasks.setState(task.id, 'ready');
    assert.equal(ready.updatedAt, 1000);
    time = 800;
    const running = tasks.setState(task.id, 'running');
    assert.equal(running.updatedAt, 1000);
    time = 700;
    const progress = tasks.recordProgress(task.id, 'checkpoint');
    assert.equal(progress.progress.at(-1)?.at, 1000);
    assert.equal(progress.updatedAt, 1000);
  });

  it('fails closed for persisted unsafe timestamps and attempt counters', () => {
    const backing = createMemoryStore();
    const tasks = createTaskStore({ store: backing, clock: () => 100 });
    const task = tasks.create({ assignmentId: 'corrupt-clock', department: 'engineering', capability: 'build', correlationId: 'corrupt-clock' });
    const corrupt = backing.get('tasks', task.id) as Record<string, unknown>;
    corrupt.updatedAt = Number.MAX_SAFE_INTEGER + 1;
    backing.put('tasks', task.id, corrupt);
    assert.throws(() => tasks.get(task.id),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_RECORD_INVALID');
  });

  it('rejects progress entries outside the task lifetime or with unsafe timestamps', () => {
    const backing = createMemoryStore();
    const tasks = createTaskStore({ store: backing, clock: () => 100 });
    const task = tasks.create({ assignmentId: 'progress-time', department: 'engineering', capability: 'build', correlationId: 'progress-time' });
    const corrupt = backing.get('tasks', task.id) as Record<string, any>;
    corrupt.progress = [{ at: Number.MAX_SAFE_INTEGER + 1, message: 'bad' }];
    backing.put('tasks', task.id, corrupt);
    assert.throws(() => tasks.get(task.id),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_PROGRESS_HISTORY_INVALID');
  });

  it('rejects oversized aggregate progress history on read, not only on append', () => {
    const backing = createMemoryStore();
    const tasks = createTaskStore({ store: backing, clock: () => 100 });
    const task = tasks.create({ assignmentId: 'progress-total', department: 'engineering', capability: 'build', correlationId: 'progress-total' });
    const corrupt = backing.get('tasks', task.id) as Record<string, any>;
    corrupt.progress = [{ at: task.createdAt, message: 'x'.repeat(1_048_577) }];
    backing.put('tasks', task.id, corrupt);
    assert.throws(() => tasks.get(task.id),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_PROGRESS_HISTORY_INVALID');
  });

  it('rejects unsafe persisted dependency identifiers and duplicate dependencies', () => {
    const backing = createMemoryStore();
    const tasks = createTaskStore({ store: backing });
    const task = tasks.create({ assignmentId: 'dependency-integrity', department: 'engineering', capability: 'build', correlationId: 'dependency-integrity' });
    const corrupt = backing.get('tasks', task.id) as Record<string, any>;
    corrupt.dependsOnTaskIds = ['../outside'];
    backing.put('tasks', task.id, corrupt);
    assert.throws(() => tasks.get(task.id),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_DEPENDENCY_METADATA_INVALID');
  });

  it('validates state filters rather than silently returning confusing empty lists', () => {
    const tasks = createTaskStore({ store: createMemoryStore() });
    assert.throws(() => tasks.list({ state: 'unknown' as never }),
      (error: unknown) => error instanceof VirError && error.code === 'TASK_INVALID_INPUT');
  });

  it('keeps failed recovery authorization from partially changing a task', () => {
    const backing = createMemoryStore();
    const tasks = createTaskStore({ store: backing, clock: () => 100 });
    const task = tasks.create({ assignmentId: 'retry-safe', department: 'engineering', capability: 'build', correlationId: 'retry-safe' });
    const before = tasks.get(task.id);
    assert.throws(() => tasks.authorizeRecoveryRetry(task.id),
      (error: unknown) => error instanceof VirError && error.code === 'RECOVERY_NOT_PENDING');
    assert.deepEqual(tasks.get(task.id), before);
  });
});
