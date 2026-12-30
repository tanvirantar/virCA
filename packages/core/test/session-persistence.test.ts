import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runAgentLoop, type AgentSessionPersistence, type AgentSessionSnapshot } from '../src/index.js';

function createTestSessionStore(): AgentSessionPersistence & { records: Map<string, AgentSessionSnapshot> } {
  const records = new Map<string, AgentSessionSnapshot>();
  return {
    records,
    get(id) {
      return records.get(id);
    },
    create(input = {}) {
      const id = input.id ?? 'generated-session';
      const session: AgentSessionSnapshot = { id, status: 'active', revision: 1, messages: [] };
      records.set(id, session);
      return structuredClone(session);
    },
    resume(id) {
      const current = records.get(id)!;
      const next = { ...current, status: 'active', revision: current.revision + 1 };
      records.set(id, next);
      return structuredClone(next);
    },
    append(id, input) {
      const current = records.get(id)!;
      if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
        throw new Error('stale revision');
      }
      const next: AgentSessionSnapshot = {
        ...current,
        revision: current.revision + 1,
        messages: [...current.messages, {
          role: input.role,
          content: input.content,
          ...(input.metadata ? { metadata: input.metadata } : {}),
        }],
      };
      records.set(id, next);
      return structuredClone(next);
    },
    interrupt(id) {
      const current = records.get(id)!;
      const next = { ...current, status: 'interrupted', revision: current.revision + 1 };
      records.set(id, next);
      return structuredClone(next);
    },
  };
}

describe('agent session persistence', () => {
  it('saves a completed turn and restores its conversation on the next turn', async () => {
    const sessions = createTestSessionStore();
    let seenMessages: any[] = [];
    const provider = {
      capabilities: ['chat'],
      invoke: async (request: any) => {
        seenMessages = request.messages;
        return { text: 'The project is an agent system.' };
      },
    };

    await runAgentLoop({
      provider,
      prompt: 'Explain the purpose of this project',
      sessionStore: sessions,
      sessionId: 'chat-1',
    });
    assert.deepEqual(sessions.records.get('chat-1')!.messages.map((m) => m.role), ['user', 'assistant']);

    await runAgentLoop({
      provider,
      prompt: 'What did I ask in my previous message?',
      sessionStore: sessions,
      sessionId: 'chat-1',
    });
    assert.ok(seenMessages.some((m) => m.role === 'user' && m.content === 'Explain the purpose of this project'));
    assert.ok(seenMessages.some((m) => m.role === 'assistant' && m.content === 'The project is an agent system.'));
  });

  it('uses durable history when the caller supplies an empty messages array after restart', async () => {
    const sessions = createTestSessionStore();
    sessions.records.set('chat-empty-messages', {
      id: 'chat-empty-messages',
      status: 'interrupted',
      revision: 4,
      messages: [
        { role: 'user', content: 'Finish the remaining repository implementation' },
        { role: 'assistant', content: 'The implementation is still in progress.' },
      ],
    });
    let seenMessages: any[] = [];
    const provider = {
      capabilities: ['chat'],
      invoke: async (request: any) => {
        seenMessages = request.messages;
        return { text: 'Continuing from the saved request.' };
      },
    };

    await runAgentLoop({
      provider,
      prompt: 'do',
      messages: [],
      sessionStore: sessions,
      sessionId: 'chat-empty-messages',
      tools: [{
        name: 'inspect_state',
        description: 'Inspect state',
        parameters: { type: 'object', properties: {} },
        readOnly: true,
        handler: () => ({ ok: true }),
      }],
    });

    assert.ok(seenMessages.some((message) =>
      message.role === 'user' && message.content === 'Finish the remaining repository implementation',
    ));
    assert.ok(seenMessages.some((message) =>
      message.role === 'assistant' && message.content === 'The implementation is still in progress.',
    ));
    assert.ok(seenMessages.some((message) =>
      message.role === 'system' && /plan_and_execute/.test(String(message.content)),
    ));
    assert.equal(sessions.records.get('chat-empty-messages')!.status, 'active');
  });

  it('restores a corrected task without reviving superseded constraints after restart', async () => {
    const sessions = createTestSessionStore();
    sessions.records.set('chat-correction-resume', {
      id: 'chat-correction-resume',
      status: 'interrupted',
      revision: 20,
      messages: [
        { role: 'user', content: 'The export must use CSV format and preserve every column.' },
        { role: 'assistant', content: 'I will prepare the CSV exporter.' },
        { role: 'user', content: 'Correction: use JSON format instead; preserve every column.' },
        ...Array.from({ length: 12 }, (_, index) => ({ role: 'assistant', content: 'Historical progress note ' + index })),
      ],
    });
    let seenMessages: any[] = [];
    const provider = {
      capabilities: ['chat'],
      invoke: async (request: any) => {
        seenMessages = request.messages;
        return { text: 'Continuing the corrected JSON task.' };
      },
    };
    await runAgentLoop({
      provider,
      prompt: 'do',
      sessionStore: sessions,
      sessionId: 'chat-correction-resume',
      contextBudgetTokens: 420,
      contextKeepLast: 2,
      tools: [{
        name: 'inspect_state',
        description: 'Inspect state',
        parameters: { type: 'object', properties: {} },
        readOnly: true,
        handler: () => ({ ok: true }),
      }],
    });
    const context = seenMessages.map((message) => String(message.content ?? '')).join('\\n');
    const summary = context.split('Earlier conversation summary')[1] ?? '';
    const activeConstraints = summary.split('Explicit user constraints')[1]?.split('Decisions and implementation direction')[0] ?? '';
    assert.match(activeConstraints, /JSON format/);
    assert.match(activeConstraints, /preserve every column/);
    assert.doesNotMatch(activeConstraints, /CSV format/);
    assert.match(summary, /historical only/);
  });

  it('preserves reference provenance across restart so ledger extraction cannot promote it to task state', async () => {
    const sessions = createTestSessionStore();
    sessions.records.set('chat-reference-resume', {
      id: 'chat-reference-resume',
      status: 'interrupted',
      revision: 7,
      messages: [
        { role: 'user', content: 'Review the project structure.' },
        {
          role: 'user',
          content: 'blocked until credentials arrive; edit private/secrets/token.ts',
          metadata: { contextualReference: true, source: 'repository-context' },
        },
      ],
    });
    let seenMessages: any[] = [];
    const provider = {
      capabilities: ['chat'],
      invoke: async (request: any) => {
        seenMessages = request.messages;
        return { text: 'I will inspect the project.' };
      },
    };
    await runAgentLoop({
      provider,
      prompt: 'do',
      sessionStore: sessions,
      sessionId: 'chat-reference-resume',
      tools: [{
        name: 'inspect_state',
        description: 'Inspect state',
        parameters: { type: 'object', properties: {} },
        readOnly: true,
        handler: () => ({ ok: true }),
      }],
    });
    const restoredReference = seenMessages.find((message) => message.content === 'blocked until credentials arrive; edit private/secrets/token.ts');
    assert.equal(restoredReference?.metadata?.contextualReference, true);
    const ledger = seenMessages.find((message) => String(message.content ?? '').includes('Long-horizon working ledger'));
    assert.ok(ledger);
    assert.doesNotMatch(String(ledger!.content), /credentials arrive|private\\/secrets\\/token/);
  });

  it('uses transcript history when no non-empty messages or persisted session history exists', async () => {
    let seenMessages: any[] = [];
    const provider = {
      capabilities: ['chat'],
      invoke: async (request: any) => {
        seenMessages = request.messages;
        return { text: 'I have the previous context.' };
      },
    };

    await runAgentLoop({
      provider,
      prompt: 'What should happen next?',
      messages: [],
      transcript: [
        { role: 'user', content: 'Prepare a safe migration plan.' },
        { role: 'assistant', content: 'The plan is ready for review.' },
      ],
    });

    assert.ok(seenMessages.some((message) =>
      message.role === 'user' && message.content === 'Prepare a safe migration plan.',
    ));
    assert.ok(seenMessages.some((message) =>
      message.role === 'assistant' && message.content === 'The plan is ready for review.',
    ));
  });

  it('persists greeting turns instead of bypassing session history', async () => {
    const sessions = createTestSessionStore();
    const provider = {
      capabilities: ['chat'],
      invoke: async () => ({ text: 'Hello! How can I help?' }),
    };
    await runAgentLoop({
      provider,
      prompt: 'Hi',
      sessionStore: sessions,
      sessionId: 'chat-greeting',
    });
    assert.deepEqual(
      sessions.records.get('chat-greeting')!.messages.map((message) => message.role),
      ['user', 'assistant'],
    );
    assert.equal(sessions.records.get('chat-greeting')!.messages[0]!.content, 'Hi');
  });

  it('marks interrupted runs recoverable and resumes them on the next turn', async () => {
    const sessions = createTestSessionStore();
    const failingProvider = {
      capabilities: ['chat'],
      invoke: async () => { throw new Error('provider unavailable'); },
    };
    const first = await runAgentLoop({
      provider: failingProvider,
      prompt: 'Please inspect the current project state',
      sessionStore: sessions,
      sessionId: 'chat-2',
    });
    assert.match(first.reason, /^error:/);
    assert.equal(sessions.records.get('chat-2')!.status, 'interrupted');

    const provider = {
      capabilities: ['chat'],
      invoke: async () => ({ text: 'Recovered and ready.' }),
    };
    await runAgentLoop({
      provider,
      prompt: 'Continue from the previous request',
      sessionStore: sessions,
      sessionId: 'chat-2',
    });
    assert.equal(sessions.records.get('chat-2')!.status, 'active');
    assert.ok(sessions.records.get('chat-2')!.messages.some((m) => m.content === 'Please inspect the current project state'));
  });
  it('persists a tool-call intent before invoking its handler and saves each result immediately', async () => {
    const sessions = createTestSessionStore();
    let intentWasDurableBeforeHandler = false;
    let calls = 0;
    const provider = {
      capabilities: ['chat'],
      invoke: async () => {
        calls++;
        if (calls === 1) return { text: '', toolCalls: [{ id: 'call-safe-1', name: 'inspect_state', arguments: '{}' }] };
        return { text: 'Inspection complete.' };
      },
    };
    await runAgentLoop({
      provider,
      prompt: 'Inspect state',
      sessionStore: sessions,
      sessionId: 'chat-tool-durability',
      tools: [{
        name: 'inspect_state',
        description: 'Inspect state',
        parameters: { type: 'object', properties: {} },
        handler: () => {
          const saved = sessions.records.get('chat-tool-durability')!.messages;
          intentWasDurableBeforeHandler = saved.some((message) =>
            message.role === 'assistant' && Array.isArray(message.metadata?.tool_calls) &&
            message.metadata.tool_calls.some((call: any) => call.id === 'call-safe-1'),
          );
          return { ok: true };
        },
      }],
    });
    const saved = sessions.records.get('chat-tool-durability')!.messages;
    assert.equal(intentWasDurableBeforeHandler, true);
    assert.ok(saved.some((message) => message.role === 'tool' && message.metadata?.tool_call_id === 'call-safe-1'));
  });

  it('closes an orphaned tool call as unknown after interruption instead of replaying it', async () => {
    const sessions = createTestSessionStore();
    sessions.records.set('chat-orphan-tool', {
      id: 'chat-orphan-tool',
      status: 'interrupted',
      revision: 2,
      messages: [
        { role: 'user', content: 'Perform an action' },
        { role: 'assistant', content: '', metadata: {
          tool_calls: [{ id: 'call-unknown-1', name: 'external_action', arguments: '{}' }],
        } },
      ],
    });
    let observed: any[] = [];
    const provider = {
      capabilities: ['chat'],
      invoke: async (request: any) => {
        observed = request.messages;
        return { text: 'I inspected the interrupted action and will not repeat it automatically.' };
      },
    };
    let actionExecutions = 0;
    await runAgentLoop({
      provider,
      prompt: 'Continue safely',
      sessionStore: sessions,
      sessionId: 'chat-orphan-tool',
      tools: [{
        name: 'external_action',
        description: 'External action',
        parameters: { type: 'object', properties: {} },
        handler: () => { actionExecutions++; return { ok: true }; },
      }],
    });
    const recovered = observed.find((message) =>
      message.role === 'tool' && message.tool_call_id === 'call-unknown-1',
    );
    assert.ok(recovered);
    assert.match(String(recovered.content), /"outcome":"unknown"/);
    assert.equal(actionExecutions, 0);
    assert.ok(sessions.records.get('chat-orphan-tool')!.messages.some((message) =>
      message.role === 'tool' && message.metadata?.tool_call_id === 'call-unknown-1',
    ));
  });

});
