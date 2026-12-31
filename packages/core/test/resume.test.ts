import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resumeTask } from '../src/index.js';

describe('resume', () => {
  it('reports completed task', () => {
    const store = { get: () => ({ id: 't1', status: 'completed' }) };
    const s2: any = resumeTask(store as any, 't1');
    assert.equal(s2.completed, true);
    assert.equal(s2.resumable, false);
  });

  it('continues partial task', () => {
    const store = { get: () => ({ id: 't2', status: 'running', completedSteps: ['a'], filesChanged: ['f.ts'] }) };
    const s: any = resumeTask(store as any, 't2');
    assert.equal(s.resumable, true);
    assert.deepEqual(s.completedSteps, ['a']);
  });

  it('missing task reports not found', () => {
    const store = { get: () => null };
    const s: any = resumeTask(store as any, 'nope');
    assert.equal(s.resumable, false);
    assert.match(s.lastError, /not found/);
  });
});

describe('resume continuation', () => {
  it('skips completed steps in runner path', async () => {
    const calls: string[] = [];
    const store = {
      get: () => ({ id: 't2', status: 'running', plan: { steps: [{ id: 'a', status: 'done' }, { id: 'b', status: 'pending' }] }, completedSteps: ['a'] }),
      setResumeState() {},
      setPlan() {},
    };
    const res: any = await resumeTask(store as any, 't2', async (step: any) => { calls.push(step.id); });
    assert.deepEqual(calls, ['b']);
    assert.deepEqual(res.completedSteps, ['a', 'b']);
  });

  it('missing task reports not found', () => {
    const store = { get: () => null };
    const res: any = resumeTask(store as any, 'nope');
    assert.equal(res.resumable, false);
    assert.match(res.lastError, /not found/);
  });

  it('completed task reports completed', () => {
    const store = { get: () => ({ id: 't1', status: 'completed' }) };
    const res: any = resumeTask(store as any, 't1');
    assert.equal(res.completed, true);
  });

  it('status does not execute', async () => {
    const calls: string[] = [];
    const store = {
      get: () => ({ id: 't3', status: 'running', plan: { steps: [{ id: 'a', status: 'pending' }] }, completedSteps: [] }),
      setResumeState() {},
      setPlan() {},
    };
    const res: any = await resumeTask(store as any, 't3', { status: true, runStep: async (s: any) => { calls.push(s.id); } });
    assert.equal(calls.length, 0);
    assert.ok(res);
  });
});
