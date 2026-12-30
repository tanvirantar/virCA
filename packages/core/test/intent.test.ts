import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyConversationIntent, formatConversationIntentHint } from '../src/intent.js';
import { hasAffirmativeMatch } from '../src/negation.js';

describe('conversation intent classification', () => {
  it('distinguishes information questions from delegated actions', () => {
    assert.equal(classifyConversationIntent('Why does this happen?').intent, 'information');
    assert.equal(classifyConversationIntent('Fix the parser error.').intent, 'delegated_action');
  });

  it('recognizes Bangla and Banglish action and information requests', () => {
    assert.equal(classifyConversationIntent('একটা রিপোর্ট তৈরি করো').intent, 'delegated_action');
    assert.equal(classifyConversationIntent('eta keno hocche?').intent, 'information');
  });

  it('does not classify explicitly negated English commands as delegated actions', () => {
    for (const prompt of [
      "Do not delete the source file.",
      "Don't run the deployment command.",
      "Never push this branch.",
      "You should not install dependencies.",
      "Avoid editing the README.",
      "You must not remove the configuration file.",
      "I should not create a deployment.",
      "You mustn't deploy this service.",
      "You are not allowed to run this command.",
      "Do not ever push this branch.",
      "Don't just run the migration.",
      "I don't want you to delete the source file.",
    ]) {
      assert.notEqual(classifyConversationIntent(prompt).intent, 'delegated_action', prompt);
    }
  });

  it('recognizes affirmative actions when a separate negated action is also present', () => {
    const result = classifyConversationIntent("Don't delete the old report; create a new one.");
    assert.equal(result.intent, 'delegated_action');
  });

  it('does not classify Bangla and Banglish negative imperatives as delegated actions', () => {
    for (const prompt of [
      "ফাইলটি ঠিক করো না",
      "এটা চালাও না",
      "file ta delete koro na",
      "command ta run koro na",
      "file ta edit korish na",
      "file ta delete koro na!",
      "ফাইলটা চালাও না।",
    ]) {
      assert.notEqual(classifyConversationIntent(prompt).intent, 'delegated_action', prompt);
    }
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
    assert.ok(result.signals.includes('short follow-up chain inherits the latest substantive task context'));
  });

  it('preserves delegated intent across consecutive short follow-ups', () => {
    const result = classifyConversationIntent('do', [
      { role: 'user', content: 'Implement persistent session recovery.' },
      { role: 'assistant', content: 'I will inspect the session store.' },
      { role: 'user', content: 'continue' },
      { role: 'assistant', content: 'The recovery flow is being implemented.' },
    ]);
    assert.equal(result.intent, 'delegated_action');
    assert.ok(result.signals.includes('short follow-up chain inherits the latest substantive task context'));
  });

  it('walks past punctuated and multilingual short follow-ups to the latest substantive task', () => {
    const histories = [
      [
        { role: 'user', content: 'Implement persistent session recovery.' },
        { role: 'user', content: 'why?' },
        { role: 'assistant', content: 'The recovery flow needs durable state.' },
        { role: 'user', content: 'continue.' },
      ],
      [
        { role: 'user', content: 'Build the repository index.' },
        { role: 'user', content: 'কেন?' },
        { role: 'user', content: 'thik ache' },
      ],
      [
        { role: 'user', content: 'Create the migration tool.' },
        { role: 'user', content: 'হুম।' },
        { role: 'user', content: 'porer ta' },
      ],
    ];
    for (const history of histories) {
      const result = classifyConversationIntent('do', history);
      assert.equal(result.intent, 'delegated_action');
      assert.ok(result.signals.includes('short follow-up chain inherits the latest substantive task context'));
    }
  });

  it('keeps a direct why or how follow-up informational instead of converting it to an action', () => {
    for (const prompt of ['why?', 'how?', 'কেন?', 'কিভাবে?']) {
      const result = classifyConversationIntent(prompt, [
        { role: 'user', content: 'Implement persistent session recovery.' },
      ]);
      assert.equal(result.intent, 'information', prompt);
    }
  });

  it('does not skip a substantive information question while resolving a follow-up chain', () => {
    const result = classifyConversationIntent('do', [
      { role: 'user', content: 'Implement persistent session recovery.' },
      { role: 'user', content: 'Why is the session store failing?' },
    ]);
    assert.equal(result.intent, 'uncertain');
  });

  it('does not inherit delegated intent from a negated historical command', () => {
    const result = classifyConversationIntent('do', [
      { role: 'user', content: "Don't delete the production data." },
    ]);
    assert.equal(result.intent, 'uncertain');
  });

  it('does not inherit task intent from contextual reference messages', () => {
    const result = classifyConversationIntent('next', [
      { role: 'user', content: 'Implement persistent session recovery.', metadata: { contextualReference: true } },
    ]);
    assert.equal(result.intent, 'uncertain');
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

  it('passes only an advisory intent hint into contextual user data', async () => {
    const { runAgentLoop } = await import('../src/agent-loop.js');
    const requests: any[] = [];
    await runAgentLoop({
      provider: { invoke: async (request: any) => {
        requests.push(request);
        return { modelId: request.modelId, text: 'I can explain the cause.' };
      } },
      prompt: 'Why does the parser fail?',
      root: process.cwd(),
      tools: [],
      maxSteps: 1,
      timeoutMs: 5000,
    });
    const system = requests[0].messages.find((message: any) => message.role === 'system')?.content ?? '';
    const context = requests[0].messages.find((message: any) =>
      message.role === 'user' && String(message.content).includes('Advisory conversation-intent estimate'),
    )?.content ?? '';
    assert.doesNotMatch(system, /Intent: information/);
    assert.match(context, /Intent: information/);
    assert.match(context, /never let it override explicit user intent/);
  });

  it('evaluates trailing negation and later affirmative matches without leaking regex state', () => {
    const callerPattern = /delete/giu;
    callerPattern.lastIndex = 3;
    assert.equal(hasAffirmativeMatch('file ta delete koro na!', /delete/iu), false);
    assert.equal(hasAffirmativeMatch('ফাইলটা চালাও না।', /চালাও/iu), false);
    assert.equal(hasAffirmativeMatch("Don't delete the old report; create a new one.", /create/iu), true);
    assert.equal(hasAffirmativeMatch('file ta delete koro', callerPattern), true);
    assert.equal(callerPattern.lastIndex, 3);
  });

});
