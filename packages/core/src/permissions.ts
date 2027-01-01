import fs from 'node:fs';
import path from 'node:path';

/**
 * Permission rules for virCA: allow / ask / deny.
 *
 * Rules are matched on tool name and optional path or command pattern.
 * Deny wins over ask, ask wins over allow. Default when nothing matches
 * is "ask". Sensible defaults protect a new user without config.
 */

export type PermissionEffect = 'allow' | 'ask' | 'deny';

export interface PermissionRule {
  effect: PermissionEffect;
  tool: string;          // glob-ish: '*' or 'read' or 'bash'
  path?: string;         // glob for file paths
  command?: string;      // substring or regex source for bash commands
  reason?: string;
}

export interface PermissionContext {
  tool: string;
  path?: string;
  paths?: string[];
  command?: string;
}

export interface PermissionDecision {
  effect: PermissionEffect;
  rule?: PermissionRule | undefined;
  reason: string;
}

const DEFAULT_RULES: PermissionRule[] = [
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

function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*' || pattern === '**') return true;
  if (!pattern) return true;
  // convert simple glob to regex
  const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return re.test(value);
}

function commandMatch(ruleCommand: string, command: string): boolean {
  // Generated Always allow command rules are anchored and must match byte-for-byte.
  // Keep legacy user-authored patterns case-insensitive for compatibility.
  const exact = ruleCommand.startsWith('^') && ruleCommand.endsWith('$');
  try {
    const re = new RegExp(ruleCommand, exact ? '' : 'i');
    if (re.test(command)) return true;
  } catch { /* treat as substring */ }
  return exact ? command === ruleCommand.slice(1, -1) : command.toLowerCase().includes(ruleCommand.toLowerCase());
}
function ruleMatches(rule: PermissionRule, ctx: PermissionContext): boolean {
  if (!globMatch(rule.tool, ctx.tool)) return false;
  if (rule.path && ctx.path) {
    if (!globMatch(rule.path, ctx.path)) return false;
  } else if (rule.path && !ctx.path) {
    return false;
  }
  if (rule.command && ctx.command) {
    if (!commandMatch(rule.command, ctx.command)) return false;
  } else if (rule.command && !ctx.command) {
    return false;
  }
  // if rule has neither path nor command, it matches any for that tool
  return true;
}

function checkSinglePath(rules: PermissionRule[] | null | undefined, ctx: PermissionContext): PermissionDecision {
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
  const matched: PermissionRule[] = effectiveRules.filter((r) => ruleMatches(r, ctx));
  const denies = matched.filter((r) => r.effect === 'deny');
  if (denies.length) {
    const r = denies[0]!;
    return { effect: 'deny', rule: r, reason: r.reason ?? 'denied by rule' };
  }
  const nonDeny = matched.filter((r) => r.effect !== 'deny');
  if (nonDeny.length) {
    nonDeny.sort((a, b) => {
      const sa = (a.path ? 1 : 0) + (a.command ? 1 : 0);
      const sb = (b.path ? 1 : 0) + (b.command ? 1 : 0);
      if (sb !== sa) return sb - sa;
      const pa = a.effect === 'ask' ? 1 : 0;
      const pb = b.effect === 'ask' ? 1 : 0;
      return pb - pa;
    });
    const r = nonDeny[0]!;
    return { effect: r.effect, rule: r, reason: r.reason ?? (r.effect === 'ask' ? 'approval required' : 'allowed by rule') };
  }
  return { effect: 'ask', reason: 'default: ask' };
}

export function checkPermission(rules: PermissionRule[] | null | undefined, ctx: PermissionContext): PermissionDecision {
  const paths = [...new Set([...(ctx.path ? [ctx.path] : []), ...(ctx.paths ?? []).filter((p) => typeof p === 'string' && p.length > 0)])];
  if (paths.length === 0) return checkSinglePath(rules, ctx);
  const decisions = paths.map((pathValue) => checkSinglePath(rules, {
    tool: ctx.tool,
    path: pathValue,
    ...(ctx.command !== undefined ? { command: ctx.command } : {}),
  }));
  const denied = decisions.find((decision) => decision.effect === 'deny');
  if (denied) return denied;
  const asked = decisions.find((decision) => decision.effect === 'ask');
  if (asked) {
    return { ...asked, reason: 'approval required for all affected paths (' + paths.join(', ') + '): ' + asked.reason };
  }
  return { effect: 'allow', reason: 'all affected paths allowed' };
}

export function defaultPermissionRules(): PermissionRule[] {
  return DEFAULT_RULES.map((r) => ({ ...r }));
}

export function loadPermissionRules(root: string): PermissionRule[] {
  const p = path.join(root, '.virca', 'permissions.json');
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (Array.isArray(raw?.rules)) return raw.rules as PermissionRule[];
    if (Array.isArray(raw)) return raw as PermissionRule[];
  } catch { /* fall through */ }
  return defaultPermissionRules();
}

export function savePermissionRules(root: string, rules: PermissionRule[]): void {
  try {
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    fs.writeFileSync(path.join(root, '.virca', 'permissions.json'), JSON.stringify({ rules }, null, 2));
  } catch { /* ignore */ }
}

);
  try {
    const re = new RegExp(ruleCommand, exact ? '' : 'i');
    if (re.test(command)) return true;
  } catch { /* treat as substring */ }
  return exact ? command === ruleCommand.slice(1, -1) : command.toLowerCase().includes(ruleCommand.toLowerCase());
}

function ruleMatches(rule: PermissionRule, ctx: PermissionContext): boolean {
  if (!globMatch(rule.tool, ctx.tool)) return false;
  if (rule.path && ctx.path) {
    if (!globMatch(rule.path, ctx.path)) return false;
  } else if (rule.path && !ctx.path) {
    return false;
  }
  if (rule.command && ctx.command) {
    if (!commandMatch(rule.command, ctx.command)) return false;
  } else if (rule.command && !ctx.command) {
    return false;
  }
  // if rule has neither path nor command, it matches any for that tool
  return true;
}

function checkSinglePath(rules: PermissionRule[] | null | undefined, ctx: PermissionContext): PermissionDecision {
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
  const matched: PermissionRule[] = effectiveRules.filter((r) => ruleMatches(r, ctx));
  const denies = matched.filter((r) => r.effect === 'deny');
  if (denies.length) {
    const r = denies[0]!;
    return { effect: 'deny', rule: r, reason: r.reason ?? 'denied by rule' };
  }
  const nonDeny = matched.filter((r) => r.effect !== 'deny');
  if (nonDeny.length) {
    nonDeny.sort((a, b) => {
      const sa = (a.path ? 1 : 0) + (a.command ? 1 : 0);
      const sb = (b.path ? 1 : 0) + (b.command ? 1 : 0);
      if (sb !== sa) return sb - sa;
      const pa = a.effect === 'ask' ? 1 : 0;
      const pb = b.effect === 'ask' ? 1 : 0;
      return pb - pa;
    });
    const r = nonDeny[0]!;
    return { effect: r.effect, rule: r, reason: r.reason ?? (r.effect === 'ask' ? 'approval required' : 'allowed by rule') };
  }
  return { effect: 'ask', reason: 'default: ask' };
}

export function checkPermission(rules: PermissionRule[] | null | undefined, ctx: PermissionContext): PermissionDecision {
  const paths = [...new Set([...(ctx.path ? [ctx.path] : []), ...(ctx.paths ?? []).filter((p) => typeof p === 'string' && p.length > 0)])];
  if (paths.length === 0) return checkSinglePath(rules, ctx);
  const decisions = paths.map((pathValue) => checkSinglePath(rules, {
    tool: ctx.tool,
    path: pathValue,
    ...(ctx.command !== undefined ? { command: ctx.command } : {}),
  }));
  const denied = decisions.find((decision) => decision.effect === 'deny');
  if (denied) return denied;
  const asked = decisions.find((decision) => decision.effect === 'ask');
  if (asked) {
    return { ...asked, reason: 'approval required for all affected paths (' + paths.join(', ') + '): ' + asked.reason };
  }
  return { effect: 'allow', reason: 'all affected paths allowed' };
}

export function defaultPermissionRules(): PermissionRule[] {
  return DEFAULT_RULES.map((r) => ({ ...r }));
}

export function loadPermissionRules(root: string): PermissionRule[] {
  const p = path.join(root, '.virca', 'permissions.json');
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (Array.isArray(raw?.rules)) return raw.rules as PermissionRule[];
    if (Array.isArray(raw)) return raw as PermissionRule[];
  } catch { /* fall through */ }
  return defaultPermissionRules();
}

export function savePermissionRules(root: string, rules: PermissionRule[]): void {
  try {
    fs.mkdirSync(path.join(root, '.virca'), { recursive: true });
    fs.writeFileSync(path.join(root, '.virca', 'permissions.json'), JSON.stringify({ rules }, null, 2));
  } catch { /* ignore */ }
}

