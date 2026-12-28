import fs from 'node:fs';
import path from 'node:path';
const DEFAULT_RULES = [
    { effect: 'deny', tool: '*', command: 'rm -rf', reason: 'destructive rm -rf' },
    { effect: 'deny', tool: '*', command: 'git push', reason: 'git push denied by default' },
    { effect: 'deny', tool: 'write', path: '..', reason: 'write outside project' },
    { effect: 'deny', tool: 'edit', path: '..', reason: 'edit outside project' },
    { effect: 'deny', tool: 'delete', path: '..', reason: 'delete outside project' },
    { effect: 'allow', tool: 'read', reason: 'reads allowed' },
    { effect: 'allow', tool: 'ls', reason: 'listing allowed' },
    { effect: 'allow', tool: 'grep', reason: 'search allowed' },
    { effect: 'allow', tool: 'find', reason: 'find allowed' },
    { effect: 'ask', tool: 'bash', reason: 'bash requires approval unless allowed' },
    { effect: 'allow', tool: 'write', reason: 'writes inside project allowed' },
    { effect: 'allow', tool: 'edit', reason: 'edits inside project allowed' },
    { effect: 'allow', tool: 'delete', reason: 'deletes inside project allowed' },
];
function globMatch(pattern, value) {
    if (pattern === '*' || pattern === '**')
        return true;
    if (!pattern)
        return true;
    // convert simple glob to regex
    const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    return re.test(value);
}
function commandMatch(ruleCommand, command) {
    try {
        const re = new RegExp(ruleCommand, 'i');
        if (re.test(command))
            return true;
    }
    catch { /* treat as substring */ }
    return command.toLowerCase().includes(ruleCommand.toLowerCase());
}
function ruleMatches(rule, ctx) {
    if (!globMatch(rule.tool, ctx.tool))
        return false;
    if (rule.path && ctx.path) {
        if (!globMatch(rule.path, ctx.path))
            return false;
    }
    else if (rule.path && !ctx.path) {
        return false;
    }
    if (rule.command && ctx.command) {
        if (!commandMatch(rule.command, ctx.command))
            return false;
    }
    else if (rule.command && !ctx.command) {
        return false;
    }
    // if rule has neither path nor command, it matches any for that tool
    return true;
}
export function checkPermission(rules, ctx) {
    // Built-in hard denies
    if (ctx.path && String(ctx.path).includes('..')) {
        return { effect: 'deny', reason: 'path traversal denied' };
    }
    if (ctx.command && /rm\s+-rf/i.test(ctx.command)) {
        return { effect: 'deny', reason: 'destructive rm -rf denied' };
    }
    if (ctx.command && /git\s+push/i.test(ctx.command)) {
        return { effect: 'deny', reason: 'git push denied by default' };
    }
    const effectiveRules = Array.isArray(rules) && rules.length ? rules : DEFAULT_RULES;
    let decision = { effect: 'ask', reason: 'default: ask' };
    // deny wins, then ask, then allow
    const matched = effectiveRules.filter((r) => ruleMatches(r, ctx));
    const denies = matched.filter((r) => r.effect === 'deny');
    if (denies.length) {
        const r = denies[0];
        return { effect: 'deny', rule: r, reason: r.reason ?? 'denied by rule' };
    }
    const nonDeny = matched.filter((r) => r.effect !== 'deny');
    if (nonDeny.length) {
        nonDeny.sort((a, b) => {
            const sa = (a.path ? 1 : 0) + (a.command ? 1 : 0);
            const sb = (b.path ? 1 : 0) + (b.command ? 1 : 0);
            if (sb !== sa)
                return sb - sa;
            const pa = a.effect === 'ask' ? 1 : 0;
            const pb = b.effect === 'ask' ? 1 : 0;
            return pb - pa;
        });
        const r = nonDeny[0];
        return { effect: r.effect, rule: r, reason: r.reason ?? (r.effect === 'ask' ? 'approval required' : 'allowed by rule') };
    }
    return decision;
}
export function defaultPermissionRules() {
    return DEFAULT_RULES.map((r) => ({ ...r }));
}
export function loadPermissionRules(root) {
    const p = path.join(root, '.virca', 'permissions.json');
    try {
        const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (Array.isArray(raw?.rules))
            return raw.rules;
        if (Array.isArray(raw))
            return raw;
    }
    catch { /* fall through */ }
    return defaultPermissionRules();
}
export function savePermissionRules(root, rules) {
    try {
        fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
        fs.writeFileSync(path.join(root, '.virca', 'permissions.json'), JSON.stringify({ rules }, null, 2));
    }
    catch { /* ignore */ }
}
//# sourceMappingURL=permissions.js.map