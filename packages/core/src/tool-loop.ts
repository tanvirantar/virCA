/**
 * Generic, model-agnostic tool-calling loop for virCA agents.
 */

import { manageContext } from './context.js';

const MAX_TOOL_LOOP_ROUNDS = 20;
const MAX_TOOL_CALLS_PER_ROUND = 32;
const MAX_TOOL_ARGUMENT_BYTES = 64 * 1024;
const MAX_FALLBACK_TEXT_BYTES = 64 * 1024;

export interface ToolDefinition {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ToolLoopOptions {
  invoke: (request: any) => Promise<any>;
  modelId?: string;
  correlationId?: string;
  prompt?: string;
  messages?: any[];
  tools: ToolDefinition[];
  handlers: Record<string, (args: any, call: ToolCall) => unknown | Promise<unknown>>;
  maxRounds?: number;
  maxToolRounds?: number;
  root?: string;
  contextBudget?: number;
}

export interface ToolLoopResult {
  text: string;
  messages: any[];
  toolCalls: ToolCall[];
  rounds: number;
  finished: boolean;
}

export function parseFallbackToolCalls(text: string, tools: ToolDefinition[]): ToolCall[] {
  const calls: ToolCall[] = [];
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_FALLBACK_TEXT_BYTES) return calls;
  const toolNames = new Set(tools.map((t) => t.name));
  const has = (n: string) => toolNames.has(n);
  const push = (name: string, args: any) => {
    if (calls.length >= MAX_TOOL_CALLS_PER_ROUND) return;
    let resolved = name;
    let resolvedArgs = args ?? {};
    if (!has(resolved) && has('run_command')) {
      const shellish = new Set(['ls','cd','pwd','cat','find','grep','mkdir','rm','cp','mv','echo','head','tail','wc']);
      if (shellish.has(resolved)) {
        const cmd = typeof resolvedArgs === 'string' ? resolvedArgs : (resolvedArgs?.command ?? resolvedArgs?.path ?? '');
        resolved = 'run_command';
        resolvedArgs = { command: String(resolved).concat(cmd ? ' ' + (typeof cmd === 'string' ? cmd : JSON.stringify(cmd)) : '') };
        // rebuild command properly
        resolvedArgs = { command: (String(name) + (cmd ? ' ' + String(cmd) : '')).trim() };
      }
    }
    if (!has(resolved)) return;
    let argStr = '{}';
    try {
      if (typeof resolvedArgs === 'string') {
        JSON.parse(resolvedArgs);
        argStr = resolvedArgs;
      } else {
        argStr = JSON.stringify(resolvedArgs ?? {});
        if (argStr === undefined) return;
      }
      if (Buffer.byteLength(argStr, 'utf8') > MAX_TOOL_ARGUMENT_BYTES) return;
    } catch {
      argStr = JSON.stringify({ raw: String(resolvedArgs ?? '') });
    }
    calls.push({ id: `fallback-${calls.length + 1}`, name: resolved, arguments: argStr });
  };

  // Try all fenced tool_call blocks first
  const fenced = text.match(/<tool_call>[\s\S]*?<\/tool_call>/g) || [];
  for (const f of fenced) {
    const inner = f.replace(/<\/?tool_call>/g, '').trim();
    // JSON form
    const jm = inner.match(/^\{[\s\S]*\}$/);
    if (jm) {
      try {
        const parsed = JSON.parse(jm[0]);
        const name = parsed.name ?? parsed.tool ?? parsed.function ?? parsed.command;
        if (typeof name === 'string') {
          push(name, parsed.arguments ?? parsed.args ?? parsed.parameters ?? parsed);
          continue;
        }
      } catch {}
    }
    // name {json} form
    const m = inner.match(/^([A-Za-z0-9_-]+)\s+(\{[\s\S]*\})$/);
    if (m) {
      try {
        const args = JSON.parse(m[2]!);
        push(m[1]!, args);
        continue;
      } catch {}
    }
    // name rest form
    const sp = inner.indexOf(' ');
    if (sp > 0) {
      const name = inner.slice(0, sp);
      const rest = inner.slice(sp + 1).trim();
      push(name, rest ? { command: rest } : {});
    } else if (inner) {
      push(inner, {});
    }
  }

  // Bare JSON object anywhere
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch && calls.length === 0) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const name = parsed.name ?? parsed.tool ?? parsed.function ?? parsed.command;
      if (typeof name === 'string') {
        push(name, parsed.arguments ?? parsed.args ?? parsed.parameters ?? parsed);
      }
    } catch {}
  }

  // XML-ish variants: <tool name="...">{...}</tool>
  const xml = text.match(/<tool\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/tool>/g) || [];
  for (const x of xml) {
    const m = x.match(/<tool\s+name=["']([^"']+)["']\s*>([\s\S]*?)<\/tool>/);
    if (!m) continue;
    const name = m[1]!;
    let args: any = {};
    try { args = JSON.parse(m[2]!.trim()); } catch { args = { raw: m[2]!.trim() }; }
    push(name, args);
  }

  return calls;
}

export async function runToolLoop(options: ToolLoopOptions): Promise<ToolLoopResult> {
  const messages = options.messages ? [...options.messages] : [{ role: 'user', content: options.prompt ?? '' }];
  const tools = options.tools ?? [];
  const handlers = options.handlers ?? {};
  const maxRounds = options.maxRounds ?? options.maxToolRounds ?? 5;
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1 || maxRounds > MAX_TOOL_LOOP_ROUNDS) {
    throw new Error(`maxRounds must be an integer between 1 and ${MAX_TOOL_LOOP_ROUNDS}`);
  }
  const contextBudget = options.contextBudget ?? 8000;
  if (!Number.isSafeInteger(contextBudget) || contextBudget < 256 || contextBudget > 1_000_000) {
    throw new Error('contextBudget must be an integer between 256 and 1000000');
  }
  const toolNames = new Set<string>();
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || !tool.name.trim() || toolNames.has(tool.name)) {
      throw new Error('Tool definitions must have unique non-empty names');
    }
    toolNames.add(tool.name);
  }
  const modelId = options.modelId ?? 'default';
  const correlationId = options.correlationId ?? 'cor';

  let rounds = 0;
  let lastToolCalls: ToolCall[] = [];

  while (rounds < maxRounds) {
    const managed = manageContext(messages as any, { budgetTokens: contextBudget });
    messages.length = 0;
    messages.push(...managed);
    const response = await options.invoke({
      modelId,
      prompt: options.prompt ?? '',
      messages,
      tools,
      correlationId,
    });

    const rawToolCalls = Array.isArray(response?.toolCalls) && response.toolCalls.length > 0
      ? response.toolCalls.slice(0, MAX_TOOL_CALLS_PER_ROUND)
      : parseFallbackToolCalls(String(response?.text ?? ''), tools);
    const seenCallIds = new Set<string>();
    const toolCalls: ToolCall[] = rawToolCalls.filter((call: any) => {
      if (!call || typeof call.id !== 'string' || !call.id.trim() ||
          typeof call.name !== 'string' || !call.name.trim() ||
          typeof call.arguments !== 'string' ||
          Buffer.byteLength(call.arguments, 'utf8') > MAX_TOOL_ARGUMENT_BYTES ||
          seenCallIds.has(call.id)) return false;
      seenCallIds.add(call.id);
      return true;
    });

    if (!toolCalls || toolCalls.length === 0) {
      return {
        text: String(response?.text ?? ''),
        messages,
        toolCalls: [],
        rounds,
        finished: true,
      };
    }

    lastToolCalls = toolCalls;
    messages.push({ role: 'assistant', content: String(response?.text ?? ''), tool_calls: toolCalls });

    for (const call of toolCalls) {
      let args: unknown;
      let argumentError: string | undefined;
      try {
        args = JSON.parse(call.arguments);
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          argumentError = 'tool arguments must be a JSON object';
        }
      } catch {
        argumentError = 'tool arguments contain malformed JSON';
      }
      let result: unknown;
      if (argumentError) {
        result = { ok: false, code: 'INVALID_TOOL_ARGUMENTS', error: argumentError };
      } else {
        try {
          const handler = handlers[call.name];
          if (typeof handler !== 'function') {
            result = { ok: false, code: 'UNKNOWN_TOOL', error: `Unknown tool: ${call.name}` };
          } else {
            result = await handler(args, call);
          }
        } catch (err) {
          result = { ok: false, code: 'TOOL_EXECUTION_FAILED', error: err instanceof Error ? err.message : String(err) };
        }
      }
      let content: string;
      try {
        content = typeof result === 'string' ? result : JSON.stringify(result) ?? 'null';
      } catch {
        content = JSON.stringify({ ok: false, code: 'TOOL_RESULT_SERIALIZATION_FAILED', error: 'Tool result could not be serialized' });
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }

    rounds++;
  }

  // Max rounds reached: do one final call without tools.
  const final = await options.invoke({
    modelId,
    prompt: options.prompt ?? '',
    messages,
    tools: [],
    correlationId,
  });
  return {
    text: String(final?.text ?? ''),
    messages,
    toolCalls: lastToolCalls,
    rounds,
    finished: false,
  };
}

// Aliases
export const toolLoop = runToolLoop;
export const agentToolLoop = runToolLoop;
export const runAgentWithTools = runToolLoop;
export const runToolCallingLoop = runToolLoop;
