import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime } from '@virca/runtime';

describe('integration: durability across restarts', () => {
  it('tasks visible to second instance and interrupted running task blocked', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-dur-'));
    const storeDir = path.join(dir, 'store');
    fs.mkdirSync(storeDir, { recursive: true });

    const config: any = {
      profile: 'test',
      persistence: { driver: 'file', dir: storeDir },
      logging: { level: 'info' },
      limits: { maxTaskConcurrency: 1, maxQueueDepth: 10, defaultTimeoutMs: 30000 },
      providers: {},
      org: { enabledDepartments: [] },
    };

    const rt1 = createRuntime({ config });
    const task = rt1.taskStore.create({ assignmentId: 'a1', department: 'Engineering', capability: 'process', correlationId: 'cor1' });
    rt1.taskStore.setState(task.id, 'ready');
    rt1.taskStore.setState(task.id, 'running');

    // second instance
    const rt2 = createRuntime({ config });
    const listed = rt2.taskStore.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0]!.id, task.id);

    const recovered = rt2.taskStore.recoverOnStartup();
    assert.deepEqual(recovered, [task.id]);
    const after = rt2.taskStore.get(task.id);
    assert.equal(after!.state, 'blocked');
  });
});
