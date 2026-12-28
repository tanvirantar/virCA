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
});
