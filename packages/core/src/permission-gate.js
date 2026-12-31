/**
 * Async permission gate for virCA.
 *
 * Allows a tool call to pause and wait for a human answer (web card or
 * TUI prompt) before continuing the same run. Sync paths that cannot
 * wait keep using checkPermission directly.
 */
import { checkPermission, loadPermissionRules, savePermissionRules } from './permissions.js';
let notifier = null;
let logger = null;
export function setPermissionLogger(l) { logger = l; }
const pending = new Map();
export function setPermissionNotifier(n) {
    notifier = n;
}
export function getPermissionNotifier() {
    return notifier;
}
export function listPendingPermissions() {
    return Array.from(pending.values()).map((p) => p.req);
}
export function resolvePendingPermission(id, answer) {
    const p = pending.get(id);
    if (!p)
        return false;
    clearTimeout(p.timer);
    pending.delete(id);
    if (logger)
        logger('permission answer: ' + id + ' -> ' + answer);
    p.resolve(answer);
    return true;
}
function timeoutMs() { return Number(process.env.VIRCA_PERMISSION_TIMEOUT_MS || 60000); }
export async function requestPermission(ctx) {
    const root = process.env.VIRCA_ROOT || process.cwd();
    const rules = loadPermissionRules(root);
    const decision = checkPermission(rules, ctx);
    if (decision.effect === 'deny')
        return 'deny';
    if (decision.effect === 'allow')
        return 'allow';
    // ask
    if (!notifier) {
        // no human available: deny by default
        return 'deny';
    }
    const req = {
        id: 'perm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        tool: ctx.tool,
        path: ctx.path,
        command: ctx.command,
        reason: decision.reason,
        createdAt: Date.now(),
    };
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            if (pending.has(req.id)) {
                pending.delete(req.id);
                if (logger)
                    logger('permission auto-denied (timeout): ' + req.id);
                resolve('deny');
            }
        }, timeoutMs());
        pending.set(req.id, { req, resolve, timer });
        if (logger)
            logger('permission requested: ' + req.tool + ' ' + (req.command || req.path || ''));
        try {
            notifier(req);
        }
        catch { }
    });
}
export async function applyAlwaysAllow(ctx, reason) {
    const root = process.env.VIRCA_ROOT || process.cwd();
    const rules = loadPermissionRules(root);
    const newRule = { effect: 'allow', tool: ctx.tool, reason: reason ?? 'always allowed by user' };
    if (ctx.path)
        newRule.path = ctx.path;
    if (ctx.command)
        newRule.command = ctx.command;
    rules.unshift(newRule);
    savePermissionRules(root, rules);
}
export const PERMISSION_TIMEOUT_MS = timeoutMs();
//# sourceMappingURL=permission-gate.js.map