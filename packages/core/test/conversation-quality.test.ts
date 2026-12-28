import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgentLoop } from '../src/index.js';

describe('conversation quality routing', () => {
  it('sends short follow-up turns to the model instead of keyword-only clarification', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-conversation-'));
    let observed: any;
    const provider = {
      invoke: async (request: any) => {
        observed = request;
        return { modelId: request.modelId, text: 'Because the earlier step changed the result.' };
      },
    };

    const result = await runAgentLoop({
      provider,
      root,
      prompt: 'why?',
      maxSteps: 1,
      timeoutMs: 5000,
    });

    assert.equal(result.finalText, 'Because the earlier step changed the result.');
    assert.ok(observed, 'provider should receive a short conversational turn');
    assert.ok(observed.messages.some((message: any) => message.role === 'user' && message.content === 'why?'));
  });

  it('preserves caller system instructions while adding conversation guidance', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'virca-conversation-system-'));
    let systemContent = '';
    const provider = {
      invoke: async (request: any) => {
        systemContent = request.messages.find((message: any) => message.role === 'system')?.content ?? '';
        return { modelId: request.modelId, text: 'Understood.' };
      },
    };

    await runAgentLoop({
      provider,
      root,
      prompt: 'continue',
      messages: [{ role: 'system', content: 'Keep responses suitable for this application.' }],
      maxSteps: 1,
      timeoutMs: 5000,
    });

    assert.ok(systemContent.includes('Keep responses suitable for this application.'));
    assert.ok(systemContent.includes('Conversation quality and interaction contract:'));
    assert.ok(systemContent.includes('Bangla, Banglish'));
  });
});
