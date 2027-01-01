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
  command?: string | undefined;
  reason: string;
  createdAt: number;
}

type Notifier = (req: PermissionRequest) => void;
type Logger = (msg: string) => void;

let notifier: Notifier | null = null;
let logger: Logger | null = null;

export function setPermissionLogger(l: Logger | null): void { logger = l; }
const pending = new Map<string, { req: PermissionRequest; resolve: (a: PermissionAnswer) => void; timer: NodeJS.Timeout }>();

export function setPermissionNotifier(n: Notifier | null): void {
  notifier = n;
}

export function getPermissionNotifier(): Notifier | null {
  return notifier;
}

export function listPendingPermissions(): PermissionRequest[] {
  return Array.from(pending.values()).map((p) => p.req);
}

export function resolvePendingPermission(id: string, answer: PermissionAnswer): boolean {
  const p = pending.get(id);
  if (!p) return false;
  clearTimeout(p.timer);
  pending.delete(id);
  if (logger) logger('permission answer: ' + id + ' -> ' + answer);
  p.resolve(answer);
  return true;
}

function timeoutMs(): number { return Number(process.env.VIRCA_PERMISSION_TIMEOUT_MS || 60000); }

export async function requestPermission(ctx: { tool: string; path?: string; command?: string; root?: string; signal?: AbortSignal }): Promise<PermissionAnswer> {
  if (ctx.signal?.aborted) return 'deny';
  const root = ctx.root ?? process.env.VIRCA_ROOT ?? process.cwd();
  const rules = loadPermissionRules(root);
  const decision = checkPermission(rules, ctx);
  if (decision.effect === 'deny') return 'deny';
  if (decision.effect === 'allow') return 'allow';
  // ask
  if (!notifier) {
    // no human available: deny by default
    return 'deny';
  }
  const req: PermissionRequest = {
    id: 'perm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
    tool: ctx.tool,
    path: ctx.path,
    command: ctx.command,
    reason: decision.reason,
    createdAt: Date.now(),
  };
  return new Promise<PermissionAnswer>((resolve) => {
    let timer: NodeJS.Timeout;
    const onAbort = () => resolvePendingPermission(req.id, 'deny');
    const finish = (answer: PermissionAnswer) => {
      ctx.signal?.removeEventListener('abort', onAbort);
      resolve(answer);
    };
    timer = setTimeout(() => {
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
    if (logger) logger('permission requested: ' + req.tool + ' ' + (req.command || req.path || ''));
    try {
      notifier!(req);
    } catch {
      // A notifier failure must not silently approve the requested action.
      resolvePendingPermission(req.id, 'deny');
    }
  });
}

export async function applyAlwaysAllow(ctx: { tool: string; path?: string; command?: string }, reason?: string): Promise<void> {
  const root = process.env.VIRCA_ROOT || process.cwd();
  const rules = loadPermissionRules(root);
  const newRule: any = { effect: 'allow', tool: ctx.tool, reason: reason ?? 'always allowed by user' };
  if (ctx.path) newRule.path = ctx.path;
  if (ctx.command) newRule.command = ctx.command;
  rules.unshift(newRule);
  savePermissionRules(root, rules);
}

export const PERMISSION_TIMEOUT_MS = timeoutMs();