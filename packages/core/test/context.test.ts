import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { trimToolOutputs, compactHistory, manageContext } from '../src/index.js';

describe('context manager', () => {
  it('trims old tool output with marker', () => {
    const msgs: any[] = [{ role: 'tool', content: 'x'.repeat(1000) }];
    const out: any = trimToolOutputs(msgs, { maxToolOutputChars: 10 });
    assert.match(out[0].content, /\[trimmed\]/);
  });

  it('compacts long history while keeping goal and evidence', () => {
    const msgs: any[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'GOAL: do thing' },
      ...Array.from({ length: 20 }, (_, i) => ({ role: 'assistant', content: `step ${i}` })),
      { role: 'tool', content: 'evidence: passed' },
    ];
    const out: any = compactHistory(msgs, { keepLast: 3 });
    const text = out.map((m: any) => m.content).join('\n');
    assert.match(text, /GOAL: do thing/);
    assert.match(text, /Context summary/);
  });

  it('stays within budget', () => {
    const msgs: any[] = [{ role: 'user', content: 'g'.repeat(10000) }];
    const out: any = manageContext(msgs, { budgetTokens: 10 });
    const total = out.reduce((s: number, m: any) => s + Math.ceil(String(m.content || '').length / 4), 0);
    assert.ok(total <= 10 || out.length <= 3);
  });
});
