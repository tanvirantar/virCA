import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyConversationIntent, formatConversationIntentHint } from '../src/intent.js';

describe('conversation intent classification', () => {
  it('distinguishes information questions from delegated actions', () => {
    assert.equal(classifyConversationIntent('Why does this happen?').intent, 'information');
    assert.equal(classifyConversationIntent('Fix the parser error.').intent, 'delegated_action');
  });

  it('recognizes Bangla and Banglish action and information requests', () => {
    assert.equal(classifyConversationIntent('একটা রিপোর্ট তৈরি করো').intent, 'delegated_action');
    assert.equal(classifyConversationIntent('eta keno hocche?').intent, 'information');
  });

  it('classifies decision requests without confusing them with implementation', () => {
    assert.equal(classifyConversationIntent('Which provider should I choose?').intent, 'decision');
  });

  it('lets a short follow-up inherit an immediately relevant prior task', () => {
    const result = classifyConversationIntent('continue', [
      { role: 'user', content: 'Implement persistent session recovery.' },
      { role: 'assistant', content: 'I will inspect the session store.' },
    ]);
    assert.equal(result.intent, 'delegated_action');
    assert.ok(result.signals.includes('short follow-up inherits prior task context'));
  });

  it('does not over-classify unclear turns or social greetings', () => {
    assert.equal(classifyConversationIntent('hello').intent, 'conversation');
    assert.equal(classifyConversationIntent('that one').intent, 'uncertain');
    assert.equal(classifyConversationIntent('').intent, 'uncertain');
  });

  it('marks its output as advisory rather than authoritative', () => {
    const result = classifyConversationIntent('Build a small CLI.');
    assert.equal(result.advisory, true);
    assert.match(formatConversationIntentHint(result), /ignore it/);
  });
});
