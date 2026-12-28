import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('provider catalog', () => {
  it('loads all 506 entries with id, name and category', () => {
    const file = path.resolve('packages/cli/src/data/providers.catalog.json');
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 506);
    for (const e of data) {
      assert.ok(e && typeof e.id === 'string' && e.id.length > 0);
      assert.ok(e && typeof e.name === 'string' && e.name.length > 0);
      assert.ok(e && typeof e.category === 'string' && e.category.length > 0);
    }
  });
});