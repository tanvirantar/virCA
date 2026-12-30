/**
 * Shared safe shell command execution for virCA.
 *
 * Commands always run with the supplied project root as the working directory.
 * Risky commands are marked and routed through an approvals store when present.
 */

import { execSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { VirError } from './errors.js';
import { loadPermissionRules, checkPermission } from './permissions.js';

export interface ShellCommandRisk {
  risky: boolean;
  reasons: string[];
}

export interface ShellCommandResult {
  command: string;
  cwd: string;
  exitCode: number;
  output: string;
  stdout: string;
  stderr: string;
  risky: boolean;
  approvalId?: string;
  approvalStatus?: string;
}

export interface RunShellCommandOptions {
  command: string;
  cwd: string;
  approvals?: any;
  requestedBy?: any;
  requiredApproverKind?: string;
  ttlMs?: number;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  root?: string;
}

const DANGEROUS_PATTERNS: Array<[RegExp, string]> = [
  [/\brm\b/i, 'rm'],
  [/\brmdir\b/i, 'rmdir'],
  [/\bdel\b/i, 'del'],
  [/\bsudo\b/i, 'sudo'],
  [/\bchmod\b/i, 'chmod'],
  [/\bchown\b/i, 'chown'],
  [/\bcurl\b/i, 'curl'],
  [/\bwget\b/i, 'wget'],
  [/\bgit\s+push\b/i, 'git push'],
  [/\bgit\s+reset\b/i, 'git reset'],
  [/\bgit\s+commit\b/i, 'git commit'],
  [/\bdd\b/i, 'dd'],
  [/\bmkfs/i, 'mkfs'],
  [/\bshutdown\b/i, 'shutdown'],
  [/\breboot\b/i, 'reboot'],
  [/\.\.\//, 'parent path'],
  [/(^|[^&=])>\s*\S/, 'output redirection'],
  [/>>/, 'append redirection'],
  [/\|\s*tee\b/i, 'tee'],
  [/\bnpm\s+(install|i|ci|uninstall|remove|update|publish)\b/i, 'npm package operation'],
  [/\byarn\s+(add|remove|install|publish|upgrade)\b/i, 'yarn package operation'],
  [/\bpnpm\s+(add|remove|install|publish|update)\b/i, 'pnpm package operation'],
  [/\bpip\s+install\b/i, 'pip install'],
];

const SAFE_PACKAGE_COMMAND = /^\s*(npm|yarn|pnpm)\s+(test|run\s+(test|build|lint|typecheck|check)|build|lint|typecheck)\b/i;

export function classifyCommandRisk(command: unknown): ShellCommandRisk {
  if (typeof command !== 'string' || command.trim() === '') {
    throw new VirError('Command must be a non-empty string', {
      code: 'INVALID_COMMAND',
      category: 'validation',
      retryable: false,
    });
  }
  const reasons: string[] = [];
  if (!SAFE_PACKAGE_COMMAND.test(command)) {
    for (const [pattern, reason] of DANGEROUS_PATTERNS) {
      if (pattern.test(command)) reasons.push(reason);
    }
  }
  // A package manager command that is not an explicit safe test/build/lint
  // command is treated as risky.
  if (/\b(npm|yarn|pnpm)\b/i.test(command) && !SAFE_PACKAGE_COMMAND.test(command)) {
    if (!reasons.includes('package manager')) reasons.push('package manager');
  }
  return { risky: reasons.length > 0, reasons };
}

export function isRiskyCommand(command: unknown): boolean {
  return classifyCommandRisk(command).risky;
}

function runExec(command: string, cwd: string, timeoutMs: number, env?: NodeJS.ProcessEnv): { exitCode: number; output: string; stdout: string; stderr: string } {
  try {
    const stdout = execSync(command, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      env,
    });
    const out = String(stdout).slice(0, 4000);
    return { exitCode: 0, output: out, stdout: out, stderr: '' };
  } catch (err: any) {
    const stdout = String(err?.stdout ?? '').slice(0, 4000);
    const stderr = String(err?.stderr ?? err?.message ?? '').slice(0, 4000);
    return {
      exitCode: typeof err?.status === 'number' ? err.status : 1,
      output: (stdout || stderr).slice(0, 4000),
      stdout,
      stderr,
    };
  }
}

export function isPlanMode(): boolean {
  return process.env.VIRCA_PLAN_MODE === '1' || process.env.VIRCA_PLAN_MODE === 'true';
}

const READ_ONLY_COMMAND = /^\s*(ls|cat|head|tail|grep|find|git\s+(status|log|diff|show|branch)|pwd|echo|wc|file|stat|tree|rg)\b/i;
export function isReadOnlyCommand(command: string): boolean {
  return READ_ONLY_COMMAND.test(command.trim());
}

const MAX_SHELL_TIMEOUT_MS = 600_000;
const MAX_APPROVAL_TTL_MS = 86_400_000;
const MAX_SHELL_COMMAND_LENGTH = 16_384;

export function runShellCommand(options: RunShellCommandOptions): ShellCommandResult {
  const command = options?.command;
  if (typeof command !== 'string' || command.trim() === '' || command.length > MAX_SHELL_COMMAND_LENGTH) {
    throw new VirError(`Command must be a non-empty string of at most ${MAX_SHELL_COMMAND_LENGTH} characters`, {
      code: 'INVALID_COMMAND', category: 'validation', retryable: false,
    });
  }
  const timeoutMs = options.timeoutMs ?? 120_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_SHELL_TIMEOUT_MS) {
    throw new VirError(`timeoutMs must be an integer between 1 and ${MAX_SHELL_TIMEOUT_MS}`, {
      code: 'INVALID_SHELL_TIMEOUT', category: 'validation', retryable: false,
    });
  }
  const ttlMs = options.ttlMs ?? 300_000;
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_APPROVAL_TTL_MS) {
    throw new VirError(`ttlMs must be an integer between 1 and ${MAX_APPROVAL_TTL_MS}`, {
      code: 'INVALID_APPROVAL_TTL', category: 'validation', retryable: false,
    });
  }
  const root = path.resolve(options.root ?? process.env.VIRCA_ROOT ?? options.cwd ?? process.cwd());
  const rules = loadPermissionRules(root);
  const decision = checkPermission(rules, { tool: 'bash', command: options.command });
  if (decision.effect === 'deny') {
    throw new VirError('Permission denied: ' + (decision.reason || 'bash') + ' (' + options.command + ')', { code: 'PERMISSION_DENIED', category: 'authorization', retryable: false });
  }
  if (isPlanMode() && !isReadOnlyCommand(options.command)) {
    throw new VirError('Plan mode: command not allowed (read-only only)', {
      code: 'PLAN_MODE_DENIED',
      category: 'authorization',
      retryable: false,
      details: { command: options.command },
    });
  }
  let resolvedRoot: string;
  let cwd: string;
  try {
    resolvedRoot = realpathSync(root);
    cwd = realpathSync(path.resolve(options.cwd ?? resolvedRoot));
  } catch {
    throw new VirError('Shell root and working directory must exist', {
      code: 'INVALID_WORKING_DIRECTORY',
      category: 'validation',
      retryable: false,
    });
  }
  const relativeCwd = path.relative(resolvedRoot, cwd);
  if (relativeCwd === '..' || relativeCwd.startsWith('..' + path.sep) || path.isAbsolute(relativeCwd)) {
    throw new VirError('Shell working directory must remain inside the project root', {
      code: 'WORKING_DIRECTORY_OUTSIDE_ROOT',
      category: 'authorization',
      retryable: false,
      details: { cwd, root: resolvedRoot },
    });
  }
  const classifiedRisk = classifyCommandRisk(command);
  const risk = decision.effect === 'ask'
    ? { risky: true, reasons: [...classifiedRisk.reasons, 'permission approval required'] }
    : classifiedRisk;
  
  if (!risk.risky) {
    const exec = runExec(command, cwd, timeoutMs, options.env);
    return {
      command,
      cwd,
      exitCode: exec.exitCode,
      output: exec.output,
      stdout: exec.stdout,
      stderr: exec.stderr,
      risky: false,
    };
  }

  const approvals = options.approvals;
  const requestedBy = options.requestedBy ?? { kind: 'system', id: 'shell', capabilities: [] };
  const requiredApproverKind = options.requiredApproverKind ?? 'user';
  if (!approvals) {
    throw new VirError(`Approval required for risky command: ${command}`, {
      code: 'APPROVAL_REQUIRED',
      category: 'authorization',
      retryable: false,
      details: { command, reasons: risk.reasons },
    });
  }

  let approval: any;
  const approvalList = typeof approvals.list === 'function' ? approvals.list() : [];
  const existing = Array.isArray(approvalList)
    ? approvalList.find((a: any) => a.action === 'shell.exec' && a.resource === command && a.requestedBy?.id === requestedBy?.id)
    : undefined;
  if (existing) {
    approval = existing;
  } else {
    approval = approvals.request({
      action: 'shell.exec',
      resource: command,
      requestedBy,
      requiredApproverKind,
      ttlMs,
    });
  }

  const current = typeof approvals.get === 'function' ? approvals.get(approval.id) : approval;
  const status = current?.status ?? approval.status;

  if (status === 'denied' || status === 'expired') {
    throw new VirError(`Approval denied for command: ${command}`, {
      code: 'APPROVAL_DENIED',
      category: 'authorization',
      retryable: false,
      details: { command, approvalId: approval.id, status },
    });
  }
  if (status !== 'approved' && status !== 'denied' && status !== 'expired' &&
      status !== 'pending' && status !== 'awaiting_approval') {
    throw new VirError('Approval is not in an executable state; command execution is blocked', {
      code: 'APPROVAL_NOT_ACTIVE', category: 'authorization', retryable: false,
      details: { command, approvalId: approval.id, status },
    });
  }
  if (status === 'pending' || status === 'awaiting_approval') {
    throw new VirError(`Approval required for command: ${command}`, {
      code: 'APPROVAL_REQUIRED',
      category: 'authorization',
      retryable: false,
      details: { command, approvalId: approval.id, status },
    });
  }

  if (status === 'approved') {
    if (typeof approvals.consume !== 'function') {
      throw new VirError('Approval cannot be safely consumed; command execution is blocked', {
        code: 'APPROVAL_CONSUMPTION_UNAVAILABLE', category: 'authorization', retryable: false,
        details: { command, approvalId: approval.id },
      });
    }
    try {
      const consumed = approvals.consume(approval.id);
      if (!consumed || consumed.status !== 'consumed') {
        throw new Error('Approval store did not confirm consumption');
      }
    } catch (error) {
      throw new VirError('Approval could not be consumed; command execution is blocked', {
        code: 'APPROVAL_CONSUMPTION_FAILED', category: 'authorization', retryable: false,
        cause: error, details: { command, approvalId: approval.id },
      });
    }
  }

  const exec = runExec(command, cwd, timeoutMs, options.env);
  return {
    command,
    cwd,
    exitCode: exec.exitCode,
    output: exec.output,
    stdout: exec.stdout,
    stderr: exec.stderr,
    risky: true,
    approvalId: approval.id,
    approvalStatus: status,
  };
}

// Aliases for compatibility.
export const runCommand = runShellCommand;
export const executeShellCommand = runShellCommand;
export const executeCommand = runShellCommand;
export const runShell = runShellCommand;
export const safeRunCommand = runShellCommand;
export const shellExec = runShellCommand;
export const isRiskyShellCommand = isRiskyCommand;
export const classifyShellCommand = classifyCommandRisk;
