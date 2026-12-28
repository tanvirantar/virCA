import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '@virca/persistence';
import { createEvidenceStore } from '../src/index.js';

describe('@virca/evidence', () => {
  it('records and lists evidence', () => {
    const store = createMemoryStore();
    const c = createEvidenceStore({ store });
    c.record({ taskId: 't1', producedBy: 'tester', summary: 'hello', reference: 'ref', kind: 'log' as any });
    assert.equal(c.list().length, 1);
  });
});
