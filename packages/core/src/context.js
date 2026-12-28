function estimateTokens(text) {
    return Math.ceil((text || '').length / 4);
}
function messageText(m) {
    if (typeof m.content === 'string')
        return m.content;
    try {
        return JSON.stringify(m);
    }
    catch {
        return '';
    }
}
export function trimToolOutputs(messages, options = {}) {
    const maxChars = options.maxToolOutputChars ?? 4000;
    return messages.map((m) => {
        if (m.role !== 'tool' || typeof m.content !== 'string')
            return { ...m };
        if (m.content.length <= maxChars)
            return { ...m };
        const trimmed = m.content.slice(0, maxChars);
        return { ...m, content: `${trimmed}\n...[trimmed] (full output saved to ${options.summaryPath ?? 'disk'})` };
    });
}
export function compactHistory(messages, options = {}) {
    const keepLast = options.keepLast ?? 6;
    if (messages.length <= keepLast + 2)
        return messages.map((m) => ({ ...m }));
    const system = messages.filter((m) => m.role === 'system').slice(0, 1);
    const goalMsg = messages.find((m) => m.role === 'user');
    const tail = messages.slice(-keepLast);
    const middle = messages.slice(system.length + (goalMsg ? 1 : 0), messages.length - keepLast);
    const decisions = [];
    const files = [];
    const errors = [];
    for (const m of middle) {
        const text = messageText(m);
        if (/decid|chose|use /i.test(text))
            decisions.push(text.slice(0, 120));
        const fileMatches = text.match(/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/g);
        if (fileMatches)
            files.push(...fileMatches.slice(0, 5));
        if (/error|fail/i.test(text))
            errors.push(text.slice(0, 120));
    }
    const summary = [
        'Context summary (compacted):',
        `Goal: ${goalMsg ? messageText(goalMsg).slice(0, 300) : '(unknown)'}`,
        `Decisions: ${decisions.slice(0, 5).join('; ') || '(none)'}`,
        `Files changed: ${[...new Set(files)].slice(0, 10).join(', ') || '(none)'}`,
        `Open errors: ${errors.slice(0, 5).join('; ') || '(none)'}`,
        `Next steps: continue from the most recent tool results.`,
    ].join('\n');
    const summaryMsg = { role: 'system', content: summary };
    return [...system, ...(goalMsg ? [goalMsg] : []), summaryMsg, ...tail].map((m) => ({ ...m }));
}
export function manageContext(messages, options = {}) {
    const budget = options.budgetTokens ?? 8000;
    let current = trimToolOutputs(messages, options);
    const totalTokens = () => current.reduce((sum, m) => sum + estimateTokens(messageText(m)), 0);
    if (totalTokens() <= budget)
        return current;
    current = compactHistory(current, options);
    if (totalTokens() <= budget)
        return current;
    // hard trim: keep system + goal + last 3
    const system = current.filter((m) => m.role === 'system').slice(0, 2);
    const goal = current.find((m) => m.role === 'user');
    const tail = current.slice(-3);
    current = [...system, ...(goal ? [goal] : []), ...tail];
    return current.map((m) => ({ ...m }));
}
// Aliases
export const contextManager = manageContext;
export const trimContext = trimToolOutputs;
export const compactContext = compactHistory;
export const manage = manageContext;
//# sourceMappingURL=context.js.map