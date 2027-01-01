/**
 * Async permission gate for virCA.
 *
 * Allows a tool call to pause and wait for a human answer (web card or
 * TUI prompt) before continuing the same run. Sync paths that cannot
 * wait keep using checkPermission directly.
 */

import { checkPermission, loadPermissionRules, savePermissionRules } from './permissions.js';

export type PermissionAnswer = 'allow' | 'deny' | 'always';

export interface PermissionRequest {
  id: string;
  tool: string;
  path?: string | undefined;
  paths?: string[] | undefined;
  command?: string | undefined;
  reason: string;
  createdAt: number;
}

export type PermissionNotifier = (req: PermissionRequest) => void;
type Logger = (msg: string) => void;

let notifier: PermissionNotifier | null = null;
let logger: Logger | null = null;

export function setPermissionLogger(l: Logger | null): void { logger = l; }
const pending = new Map<string, { req: PermissionRequest; resolve: (a: PermissionAnswer) => void; timer: NodeJS.Timeout }>();

export function setPermissionNotifier(n: PermissionNotifier | null): void {
  notifier = n;
}

export function getPermissionNotifier(): PermissionNotifier | null {
  return notifier;
}

export function listPendingPermissions(): PermissionRequest[] {
  return Array.from(pending.values()).map((p) => p.req);
}

export function resolvePendingPermission(id: string, answer: PermissionAnswer, root?: string): boolean {
  const p = pending.get(id);
  if (!p) return false;
  if (answer === 'always') {
    try { persistAlwaysAllow(p.req, 'always allowed by user', root); }
    catch (error) {
      if (logger) logger('could not persist always-allow permission: ' + String(error));
      return false;
    }
  }
  clearTimeout(p.timer);
  pending.delete(id);
  if (logger) logger('permission answer: ' + id + ' -> ' + answer);
  p.resolve(answer);
  return true;
}

function timeoutMs(): number { return Number(process.env.VIRCA_PERMISSION_TIMEOUT_MS || 60000); }

export async function requestPermission(ctx: { tool: string; path?: string; paths?: string[]; command?: string; root?: string; signal?: AbortSignal }, notify: PermissionNotifier | null = notifier): Promise<PermissionAnswer> {
  if (ctx.signal?.aborted) return 'deny';
  const root = ctx.root ?? process.env.VIRCA_ROOT ?? process.cwd();
  const rules = loadPermissionRules(root);
  const decision = checkPermission(rules, ctx);
  if (decision.effect === 'deny') return 'deny';
  if (decision.effect === 'allow') return 'allow';
  // ask
  if (!notify) {
    // no human available: deny by default
    return 'deny';
  }
  const paths = [...new Set([...(ctx.path ? [ctx.path] : []), ...(ctx.paths ?? [])])];
  const req: PermissionRequest = {
    id: 'perm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    tool: ctx.tool,
    path: ctx.path ?? (paths.join(', ') || undefined),
    ...(paths.length ? { paths } : {}),
    command: ctx.command,
    reason: decision.reason,
    createdAt: Date.now(),
  };
  return new Promise<PermissionAnswer>((resolve) => {
    const onAbort = () => resolvePendingPermission(req.id, 'deny');
    const finish = (answer: PermissionAnswer) => {
      ctx.signal?.removeEventListener('abort', onAbort);
      resolve(answer);
    };
    const timer = setTimeout(() => {
      if (pending.has(req.id)) {
        pending.delete(req.id);
        if (logger) logger('permission auto-denied (timeout): ' + req.id);
        finish('deny');
      }
    }, timeoutMs());
    pending.set(req.id, { req, resolve: finish, timer });
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    if (ctx.signal?.aborted) {
      onAbort();
      return;
    }
    if (logger) logger('permission requested: ' + req.tool + ' ' + (req.command || req.path || paths.join(', ')));
    try {
      notify(req);
    } catch {
      // A notifier failure must not silently approve the requested action.
      resolvePendingPermission(req.id, 'deny');
    }
  });
}

function persistAlwaysAllow(ctx: { tool: string; path?: string | undefined; paths?: string[] | undefined; command?: string | undefined }, reason?: string, root?: string): void {
  const permissionRoot = root ?? process.env.VIRCA_ROOT ?? process.cwd();
  const rules = loadPermissionRules(permissionRoot);
  const paths = [...new Set(ctx.paths?.length ? ctx.paths : (ctx.path ? [ctx.path] : []))];
  const newRules: any[] = paths.length
    ? paths.map((path) => ({ effect: 'allow', tool: ctx.tool, path, reason: reason ?? 'always allowed by user' }))
    : [{ effect: 'allow', tool: ctx.tool, reason: reason ?? 'always allowed by user' }];
  if (ctx.command) {
    const escaped = ctx.command.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');
    for (const rule of newRules) {
      rule.command = '^' + escaped + '$';
      rule.commandMatchMode = 'exact';
    }
  }
  rules.unshift(...newRules);
  savePermissionRules(permissionRoot, rules);
  const persisted = loadPermissionRules(permissionRoot);
  if (JSON.stringify(persisted.slice(0, newRules.length)) !== JSON.stringify(newRules)) {
    throw new Error('permission rule could not be saved');
  }
}

export async function applyAlwaysAllow(ctx: { tool: string; path?: string; paths?: string[]; command?: string; root?: string }, reason?: string): Promise<void> {
  persistAlwaysAllow(ctx, reason, ctx.root);
}

export const PERMISSION_TIMEOUT_MS = timeoutMs();;
      rule.commandMatchMode = 'exact';
    }
  }
  rules.unshift(...newRules);
  savePermissionRules(permissionRoot, rules);
  const persisted = loadPermissionRules(permissionRoot);
  if (JSON.stringify(persisted.slice(0, newRules.length)) !== JSON.stringify(newRules)) {
    throw new Error('permission rule could not be saved');
  }
}

export async function applyAlwaysAllow(ctx: { tool: string; path?: string; paths?: string[]; command?: string; root?: string }, reason?: string): Promise<void> {
  persistAlwaysAllow(ctx, reason, ctx.root);
}

export const PERMISSION_TIMEOUT_MS = timeoutMs();