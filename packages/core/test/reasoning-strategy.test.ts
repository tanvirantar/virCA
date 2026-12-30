import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { selectReasoningStrategy, formatReasoningStrategy, adaptReasoningStrategy } from '../src/index.js';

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

  it('does not route explicitly negated actions or debugging commands into execution', () => {
    for (const prompt of [
      'Do not run the deployment command.',
      "I don't want you to delete the source file.",
      'You are not allowed to install dependencies.',
      "Don't debug the production service; just explain the risk.",
    ]) {
      const result = selectReasoningStrategy({ prompt, hasTools: true });
      assert.notEqual(result.strategy, 'plan_and_execute', prompt);
      assert.notEqual(result.strategy, 'debug_hypotheses', prompt);
    }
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

  it('treats short execution confirmations as contextual actions when tools are available', () => {
    for (const prompt of ['do', 'continue', 'next', 'koro', 'chaliye jao']) {
      const result = selectReasoningStrategy({
        prompt,
        hasTools: true,
        history: [
          { role: 'user', content: 'Implement the remaining AI Brain improvements.' },
          { role: 'assistant', content: 'I can continue with the next implementation batch.' },
        ],
      });
      assert.equal(result.strategy, 'plan_and_execute', prompt);
      assert.match(result.rationale, /preceding conversation/i);
    }
  });

  it('recognizes Bangla and expanded Banglish execution confirmations with context', () => {
    for (const prompt of ['হ্যাঁ', 'ঠিক আছে', 'চালিয়ে যাও', 'এটা করো', 'করে ফেলো', 'thik ache', 'eta koro']) {
      const result = selectReasoningStrategy({
        prompt,
        hasTools: true,
        history: [{ role: 'user', content: 'Implement the approved remaining changes.' }],
      });
      assert.equal(result.strategy, 'plan_and_execute', prompt);
    }
  });

  it('routes confirmations when prior context is supplied by a resumed session', () => {
    const restoredSessionHistory = [
      { role: 'user', content: 'Implement the remaining AI Brain improvements.' },
      { role: 'assistant', content: 'The next implementation batch is ready.' },
    ];
    const result = selectReasoningStrategy({
      prompt: 'do',
      hasTools: true,
      history: restoredSessionHistory,
    });
    assert.equal(result.strategy, 'plan_and_execute');
    assert.match(result.guidance.join(' '), /unfinished portion/);
  });

  it('does not treat an isolated short confirmation as authorization to execute', () => {
    assert.notEqual(selectReasoningStrategy({ prompt: 'do', hasTools: true }).strategy, 'plan_and_execute');
    assert.notEqual(selectReasoningStrategy({
      prompt: 'do',
      hasTools: false,
      history: [{ role: 'assistant', content: 'I can implement the next step.' }],
    }).strategy, 'plan_and_execute');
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

describe('adaptive reasoning strategy', () => {
  it('switches to debugging after a tool failure', () => {
    const current = selectReasoningStrategy({ prompt: 'Implement a small feature', hasTools: true });
    const next = adaptReasoningStrategy({ current, latestToolOutcome: { toolName: 'write_file', result: { ok: false, error: 'permission denied' } } });
    assert.equal(next.strategy, 'debug_hypotheses');
    assert.match(next.rationale, /tool outcome failed/i);
  });
  it('uses the shared failure classifier for plain-text adapter errors', () => {
    const current = selectReasoningStrategy({ prompt: 'Implement a feature', hasTools: true });
    for (const result of [
      'Error: permission denied',
      'FAILED - process exited',
      'timeout: operation exceeded limit',
      { status: 'timed_out' },
      { denied: true },
    ]) {
      const next = adaptReasoningStrategy({
        current,
        latestToolOutcome: { toolName: 'run_task', result },
      });
      assert.equal(next.strategy, 'debug_hypotheses', String(result));
    }
  });

  it('switches to debugging for explicit failure status variants', () => {
    const current = selectReasoningStrategy({ prompt: 'Implement a feature', hasTools: true });
    for (const result of [
      { success: false },
      { status: 'failed' },
      { status: 'cancelled' },
      { status: 'timeout' },
      { status: 'aborted' },
      { status: 'interrupted' },
      { status: 'rejected' },
      { status: 'expired' },
      { status: 'rate_limited' },
      { aborted: true },
      { interrupted: true },
      { timedOut: true },
      { isError: true },
    ]) {
      const next = adaptReasoningStrategy({
        current,
        latestToolOutcome: { toolName: 'run_task', result },
      });
      assert.equal(next.strategy, 'debug_hypotheses', JSON.stringify(result));
    }
  });
  it('does not reinterpret a negated latest instruction as a new execution request', () => {
    const current = selectReasoningStrategy({ prompt: 'Explain the architecture' });
    const next = adaptReasoningStrategy({ current, latestUserMessage: "I don't want you to implement anything; explain the design." });
    assert.equal(next, current);
  });

  it('re-evaluates the strategy when the user redirects the task', () => {
    const current = selectReasoningStrategy({ prompt: 'Explain the architecture' });
    const next = adaptReasoningStrategy({ current, latestUserMessage: 'Instead, compare the two architecture options and their trade-offs' });
    assert.equal(next.strategy, 'compare_options');
  });
  it('recognizes Bangla and Banglish corrections when adapting strategy', () => {
    const current = selectReasoningStrategy({ prompt: 'Explain the architecture' });
    const bangla = adaptReasoningStrategy({
      current,
      latestUserMessage: 'না, আমি দুইটি architecture option তুলনা করতে বলেছি',
    });
    assert.equal(bangla.strategy, 'compare_options');

    const banglish = adaptReasoningStrategy({
      current,
      latestUserMessage: 'Na, ami implementation plan ta compare korte bolechi',
    });
    assert.equal(banglish.strategy, 'compare_options');
  });
  it('uses ordinary question routing after a Bangla or Banglish correction', () => {
    const current = selectReasoningStrategy({ prompt: 'Compare the architecture options' });
    const bangla = adaptReasoningStrategy({
      current,
      latestUserMessage: 'না, আমি শুধু সংজ্ঞাটা জানতে চেয়েছি',
    });
    assert.equal(bangla.strategy, 'direct_answer');

    const banglish = adaptReasoningStrategy({
      current,
      latestUserMessage: 'Na, ami sudhu meaning jante cheyechi',
    });
    assert.equal(banglish.strategy, 'direct_answer');
  });
  it('does not switch on irrelevant successful tool output', () => {
    const current = selectReasoningStrategy({ prompt: 'Implement the feature, update all modules', hasTools: true });
    const next = adaptReasoningStrategy({ current, latestToolOutcome: { toolName: 'read_file', result: { ok: true } } });
    assert.equal(next, current);
  });
  it('retains verification mode when new evidence arrives', () => {
    const current = selectReasoningStrategy({ prompt: 'Find the latest release and verify the date' });
    const next = adaptReasoningStrategy({ current, newEvidence: true });
    assert.equal(next.strategy, 'retrieve_and_verify');
    assert.ok(next.confidence >= current.confidence);
  });

  it('routes Bangla and Banglish requests to matching reasoning strategies', () => {
    assert.equal(selectReasoningStrategy({ prompt: 'কেন কাজ করছে না?' }).strategy, 'debug_hypotheses');
    assert.equal(selectReasoningStrategy({ prompt: 'এটা ধাপে ধাপে তৈরি করো' }).strategy, 'plan_and_execute');
    assert.equal(selectReasoningStrategy({ prompt: 'দুটোর মধ্যে কোনটা ভালো? তুলনা করো' }).strategy, 'compare_options');
    assert.equal(selectReasoningStrategy({ prompt: 'সর্বশেষ তথ্য খুঁজে যাচাই করো' }).strategy, 'retrieve_and_verify');
    assert.equal(selectReasoningStrategy({ prompt: 'eta kivabe kaj kore?' }).strategy, 'direct_answer');
    assert.equal(selectReasoningStrategy({ prompt: 'eta thik koro' }).strategy, 'plan_and_execute');
  });
});
