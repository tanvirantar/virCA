import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { selectReasoningStrategy, formatReasoningStrategy } from '../src/index.js';

describe('reasoning strategy selection', () => {
  it('selects hypothesis-driven debugging for failures', () => {
    const result = selectReasoningStrategy({ prompt: 'Debug why the test is failing with this error' });
    assert.equal(result.strategy, 'debug_hypotheses');
    assert.ok(result.guidance.some((line) => line.includes('plausible causes')));
  });

  it('selects comparison for explicit trade-offs', () => {
    const result = selectReasoningStrategy({ prompt: 'Compare these options and explain the trade-offs' });
    assert.equal(result.strategy, 'compare_options');
  });

  it('selects retrieval and verification for current factual lookups', () => {
    const result = selectReasoningStrategy({ prompt: 'Find the latest release and verify the date' });
    assert.equal(result.strategy, 'retrieve_and_verify');
  });

  it('selects plan and execute for multi-step implementation work', () => {
    const result = selectReasoningStrategy({ prompt: 'Implement the feature, update every affected module, and test the complete flow', hasTools: true });
    assert.equal(result.strategy, 'plan_and_execute');
  });

  it('selects direct answers for ordinary questions', () => {
    const result = selectReasoningStrategy({ prompt: 'What is a TypeScript interface?' });
    assert.equal(result.strategy, 'direct_answer');
  });

  it('uses conversation history to handle short references without forced clarification', () => {
    const result = selectReasoningStrategy({
      prompt: 'that one',
      history: [{ role: 'user', content: 'Compare both designs' }, { role: 'assistant', content: 'Design A...' }],
    });
    assert.equal(result.strategy, 'direct_answer');
  });

  it('requests clarification when no actionable request exists', () => {
    assert.equal(selectReasoningStrategy({ prompt: '' }).strategy, 'clarify');
  });

  it('formats a compact internal strategy hint', () => {
    const result = selectReasoningStrategy({ prompt: 'Debug this error' });
    const formatted = formatReasoningStrategy(result);
    assert.ok(formatted.includes('debug_hypotheses'));
    assert.ok(formatted.includes('Reassess the approach'));
  });
});
