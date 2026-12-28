/**
 * Generic, model-agnostic tool-calling loop for virCA agents.
 */
import { manageContext } from './context.js';
function parseFallbackToolCalls(text, tools) {
    const calls = [];
    const toolNames = new Set(tools.map((t) => t.name));
    // JSON object form: {"tool":"name","arguments":{...}}
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
        try {
            const parsed = JSON.parse(jsonMatch[0]);
            const name = parsed.tool ?? parsed.name ?? parsed.function;
            if (typeof name === 'string' && toolNames.has(name)) {
                calls.push({
                    id: `fallback-${calls.length + 1}`,
                    name,
                    arguments: JSON.stringify(parsed.arguments ?? parsed.args ?? parsed.parameters ?? {}),
                });
            }
        }
        catch {
            // ignore
        }
    }
    // Fenced form: <tool_call>name {...}</tool_call>
    const fenced = text.match(/<tool_call>([\s\S]*?)<\/tool_call>/g);
    if (fenced) {
        for (const f of fenced) {
            const inner = f.replace(/<\/?tool_call>/g, '').trim();
            const space = inner.indexOf(' ');
            const name = space === -1 ? inner : inner.slice(0, space);
            const argText = space === -1 ? '{}' : inner.slice(space + 1);
            if (toolNames.has(name)) {
                calls.push({ id: `fallback-${calls.length + 1}`, name, arguments: argText || '{}' });
            }
        }
    }
    return calls;
}
export async function runToolLoop(options) {
    const messages = options.messages ? [...options.messages] : [{ role: 'user', content: options.prompt ?? '' }];
    const tools = options.tools ?? [];
    const handlers = options.handlers ?? {};
    const maxRounds = options.maxRounds ?? options.maxToolRounds ?? 5;
    const modelId = options.modelId ?? 'default';
    const correlationId = options.correlationId ?? 'cor';
    let rounds = 0;
    let lastToolCalls = [];
    while (rounds < maxRounds) {
        const managed = manageContext(messages, { budgetTokens: options.contextBudget ?? 8000 });
        messages.length = 0;
        messages.push(...managed);
        const response = await options.invoke({
            modelId,
            prompt: options.prompt ?? '',
            messages,
            tools,
            correlationId,
        });
        const toolCalls = Array.isArray(response?.toolCalls) && response.toolCalls.length > 0
            ? response.toolCalls
            : parseFallbackToolCalls(String(response?.text ?? ''), tools);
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
            let args = {};
            try {
                args = JSON.parse(call.arguments || '{}');
            }
            catch {
                args = {};
            }
            let result;
            try {
                const handler = handlers[call.name];
                if (typeof handler !== 'function') {
                    result = { error: `Unknown tool: ${call.name}` };
                }
                else {
                    result = await handler(args, call);
                }
            }
            catch (err) {
                result = { error: err instanceof Error ? err.message : String(err) };
            }
            const content = typeof result === 'string' ? result : JSON.stringify(result);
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
//# sourceMappingURL=tool-loop.js.map