/**
 * Real verification helpers for virCA.
 *
 * Detects project check commands, runs them through the safe shell, and
 * captures honest per-command evidence.
 */

import fs from 'node:fs';
import path from 'node:path';
import { runShellCommand } from './safe-shell.js';

const MAX_VERIFICATION_COMMANDS = 64;
const MAX_VERIFICATION_COMMAND_LENGTH = 16_384;
const MAX_VERIFICATION_TIMEOUT_MS = 600_000;

export interface VerificationCommandSpec {
  name: string;
  command: string | null;
  reason?: string;
}

export interface VerificationCommandResult {
  name: string;
  command: string | null;
  status: 'passed' | 'failed' | 'unknown' | 'partial' | 'skipped';
  exitCode: number | null;
  durationMs: number;
  startedAt: string;
  endedAt: string;
  stdout: string;
  stderr: string;
  output: string;
  reason?: string;
}

export interface VerificationReport {
  root: string;
  status: 'passed' | 'failed' | 'unknown' | 'partial';
  failedChecks: string[];
  commands: VerificationCommandResult[];
  startedAt: string;
  endedAt: string;
  durationMs: number;
}

const CHECK_KEYS = ['test', 'build', 'lint', 'typecheck', 'check'];

function readPackageJson(root: string): any | undefined {
  const file = path.join(root, 'package.json');
  try {
    if (!fs.existsSync(file)) return undefined;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function hasFile(root: string, name: string): boolean {
  try { return fs.existsSync(path.join(root, name)); } catch { return false; }
}

export function detectVerificationCommands(root: unknown, options?: { scripts?: Record<string, string> }): VerificationCommandSpec[] {
  const safeRoot = path.resolve(String(root));
  const pkg = options?.scripts ? { scripts: options.scripts } : readPackageJson(safeRoot);
  const scripts = (pkg?.scripts ?? {}) as Record<string, string>;
  const specs: VerificationCommandSpec[] = [];

  for (const key of CHECK_KEYS) {
    if (typeof scripts[key] === 'string' && scripts[key].trim() !== '') {
      specs.push({ name: key, command: `npm run ${key}` });
    }
  }

  // Safe fallbacks when scripts are missing but project clearly supports them.
  if (!scripts.test && hasFile(safeRoot, 'test')) {
    specs.push({ name: 'test', command: null, reason: 'no test script declared' });
  }
  if (!scripts.build && hasFile(safeRoot, 'tsconfig.json')) {
    // Do not invent a build command; report missing.
    // (tsc may not be installed; leave unknown rather than guessing)
  }
  if (!scripts.typecheck && hasFile(safeRoot, 'tsconfig.json')) {
    specs.push({ name: 'typecheck', command: null, reason: 'no typecheck script declared' });
  }
  if (!scripts.lint) {
    // no fallback command
  }

  // If package.json exists but no recognized scripts, report a clear missing-script entry.
  if (specs.length === 0) {
    specs.push({ name: 'checks', command: null, reason: 'no recognized check scripts in package.json' });
  }

  // De-duplicate by name, keeping first.
  const seen = new Set<string>();
  return specs.filter((s) => {
    if (seen.has(s.name)) return false;
    seen.add(s.name);
    return true;
  });
}

export function runVerificationCommand(root: unknown, spec: VerificationCommandSpec, options?: { timeoutMs?: number }): VerificationCommandResult {
  if (!spec || typeof spec !== 'object' || typeof spec.name !== 'string' || !spec.name.trim() || spec.name.length > 128 ||
      (spec.command !== null && spec.command !== undefined && (typeof spec.command !== 'string' || !spec.command.trim() || spec.command.length > MAX_VERIFICATION_COMMAND_LENGTH)) ||
      (spec.reason !== undefined && typeof spec.reason !== 'string')) {
    throw new Error('Verification command specification is invalid');
  }
  const timeoutMs = options?.timeoutMs ?? 120_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_VERIFICATION_TIMEOUT_MS) {
    throw new Error(`Verification timeout must be an integer between 1 and ${MAX_VERIFICATION_TIMEOUT_MS} ms`);
  }
  const safeRoot = path.resolve(String(root));
  const startedAt = new Date().toISOString();
  const start = Date.now();
  if (!spec.command) {
    const endedAt = new Date().toISOString();
    return {
      name: spec.name,
      command: null,
      status: 'unknown',
      exitCode: null,
      durationMs: Date.now() - start,
      startedAt,
      endedAt,
      stdout: '',
      stderr: '',
      output: '',
      reason: spec.reason ?? 'no command available',
    };
  }
  try {
    const res = runShellCommand({ command: spec.command, cwd: safeRoot, root: safeRoot, timeoutMs });
    const endedAt = new Date().toISOString();
    const status = res.exitCode === 0 ? 'passed' : 'failed';
    return {
      name: spec.name,
      command: spec.command,
      status,
      exitCode: res.exitCode,
      durationMs: Date.now() - start,
      startedAt,
      endedAt,
      stdout: (res.stdout ?? '').trim().slice(0, 4000),
      stderr: (res.stderr ?? '').trim().slice(0, 4000),
      output: (res.output ?? '').trim().slice(0, 4000),
    };
  } catch (err: any) {
    const endedAt = new Date().toISOString();
    return {
      name: spec.name,
      command: spec.command,
      status: 'unknown',
      exitCode: typeof err?.details?.exitCode === 'number' ? err.details.exitCode : null,
      durationMs: Date.now() - start,
      startedAt,
      endedAt,
      stdout: '',
      stderr: String(err?.message ?? err),
      output: String(err?.message ?? err),
      reason: String(err?.message ?? err),
    };
  }
}

export function runVerification(root: unknown, options?: { timeoutMs?: number; commands?: VerificationCommandSpec[] }): VerificationReport {
  const safeRoot = path.resolve(String(root));
  const startedAt = new Date().toISOString();
  const start = Date.now();
  const specs = options?.commands ?? detectVerificationCommands(safeRoot);
  if (!Array.isArray(specs) || specs.length > MAX_VERIFICATION_COMMANDS) {
    throw new Error(`Verification accepts at most ${MAX_VERIFICATION_COMMANDS} commands`);
  }
  const names = new Set<string>();
  for (const spec of specs) {
    if (!spec || typeof spec.name !== 'string' || names.has(spec.name)) {
      throw new Error('Verification command names must be valid and unique');
    }
    names.add(spec.name);
  }
  const results = specs.map((spec) => runVerificationCommand(safeRoot, spec, options));
  const failedChecks = results.filter((r) => r.status === 'failed').map((r) => r.name);
  const unknown = results.some((r) => r.status === 'unknown' || r.status === 'partial');
  const status: VerificationReport['status'] =
    failedChecks.length > 0 ? 'failed' : unknown ? 'unknown' : 'passed';
  const endedAt = new Date().toISOString();
  return {
    root: safeRoot,
    status,
    failedChecks,
    commands: results,
    startedAt,
    endedAt,
    durationMs: Date.now() - start,
  };
}

// Aliases
export const verifyProject = runVerification;
export const runChecks = runVerification;
export const runVerificationChecks = runVerification;
export const verify = runVerification;
export const runVerificationCommands = runVerification;
export const detectChecks = detectVerificationCommands;
export const detectCheckCommands = detectVerificationCommands;
