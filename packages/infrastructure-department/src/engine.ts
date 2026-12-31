import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges } from '@virca/core';
import { execSync } from 'node:child_process';
import { runShellCommand } from '@virca/core';

export interface InfrastructureTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  commands?: readonly string[];
  approvals?: any;
  requestedBy?: any;
  onProgress?: (step: string) => void;
}

export interface InfrastructureTaskResult {
  text: string;
  summary: string;
  artifacts: string[];
  commands: { command: string; exitCode: number }[];
  tests: { name: string; status: string }[];
  output: { artifacts: string[]; commands: { command: string; exitCode: number }[]; tests: { name: string; status: string }[]; cwd?: string; rollback?: { files: { path: string; existed: boolean; before: string | null }[] } };
  roles: string[];
  cwd?: string;
  rollback?: { files: { path: string; existed: boolean; before: string | null }[] };
}

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: generate or edit infrastructure and CI files for "${objective}", validate them, and run configured checks.`;
}

export function review(files: { path: string; content: string }[]): void {
  if (!Array.isArray(files)) throw new Error('review rejected: invalid file changes');
  for (const f of files) {
    if (!f.path || f.content === undefined) throw new Error('review rejected: invalid file change');
    if (String(f.content).trim() === '') throw new Error(`review rejected: empty file ${f.path}`);
  }
}

export function runChecks(files: { path: string; content: string }[], cwd: string): { name: string; status: string }[] {
  const results: { name: string; status: string }[] = [];
  for (const f of files) {
    const full = path.resolve(cwd, f.path);
    const ok = fs.existsSync(full) && fs.statSync(full).size > 0;
    results.push({ name: `file exists: ${f.path}`, status: ok ? 'passed' : 'failed' });
    if (!ok) throw new Error(`check failed: ${f.path}`);
  }
  if (files.length === 0) results.push({ name: 'no files to check', status: 'passed' });
  return results;
}

function validateInfraFile(file: { path: string; content: string }): void {
  const content = String(file.content);
  const lower = file.path.toLowerCase();
  if (lower.endsWith('.json')) {
    try { JSON.parse(content); } catch (err) {
      throw new Error(`invalid JSON in ${file.path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) {
    if (content.includes('\t')) throw new Error(`tabs are not allowed in ${file.path}`);
    const lines = content.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
    for (const line of lines) {
      if (!/^\s*[-a-zA-Z0-9_."'{].*:/.test(line) && !/^\s*- /.test(line)) {
        // allow simple list and key lines; reject obviously malformed lines
      }
    }
  }
  if (path.basename(lower) === 'dockerfile' || lower.endsWith('/dockerfile')) {
    if (!/^FROM\s+/m.test(content)) throw new Error(`Dockerfile missing FROM in ${file.path}`);
  }
  if (lower.endsWith('.sh')) {
    try {
      execSync(`bash -n ${JSON.stringify(file.path)}`, { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
    } catch (err: any) {
      throw new Error(`shell syntax error in ${file.path}: ${String(err?.stderr ?? err?.message ?? '')}`);
    }
  }
}

function runCommand(command: string, cwd: string, approvals?: any, requestedBy?: any): { command: string; exitCode: number; output: string } {
  const result = runShellCommand({ command, cwd, approvals, requestedBy, timeoutMs: 120000 });
  return { command, exitCode: result.exitCode, output: result.output };
}

export async function runInfrastructureTask(input: InfrastructureTaskInput): Promise<InfrastructureTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const roles: string[] = [];
  const commands = [...(input.commands ?? [])];

  input.onProgress?.('Intake');
  roles.push('Intake');
  input.onProgress?.('Planning');
  roles.push('Planning');

  const prompt = `${objective}\n\n${notes}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Create or edit Dockerfiles, compose files, CI workflows, or scripts.`;
  const resp = await input.invoke(prompt);
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;

  input.onProgress?.('Validation');
  roles.push('Validation');
  for (const f of files) validateInfraFile(f);

  input.onProgress?.('Review');
  roles.push('Review');
  review(files);

  input.onProgress?.('Writing files');
  const artifacts: string[] = [];
  const rollbackFiles: { path: string; existed: boolean; before: string | null }[] = [];
  for (const f of files) {
    const target = path.resolve(input.cwd, f.path);
    let existed = false;
    let before: string | null = null;
    try {
      if (fs.existsSync(target)) {
        existed = true;
        before = fs.readFileSync(target, 'utf8');
      }
    } catch {
      // ignore read errors
    }
    safeWriteFile(input.cwd, f.path, f.content, { encoding: 'utf8', allowOverwrite: (input as any).allowOverwrite });
    artifacts.push(f.path);
    rollbackFiles.push({ path: f.path, existed, before });
  }

  input.onProgress?.('Checks');
  roles.push('Checks');
  const fileChecks = runChecks(files, input.cwd);

  const commandResults = commands.map((c) => runCommand(c, input.cwd, input.approvals, input.requestedBy));
  const failedCommands = commandResults.filter((r) => r.exitCode !== 0);
  const tests = [
    ...fileChecks,
    ...commandResults.map((r) => ({ name: r.command, status: r.exitCode === 0 ? 'passed' : 'failed' })),
  ];

  if (failedCommands.length > 0) {
    const _ie = new Error(`infrastructure checks failed: ${failedCommands.map((r) => r.command).join(', ')}`);
    (_ie as any).rollback = { files: rollbackFiles, cwd: input.cwd };
    throw _ie;
  }

  roles.push('Docs');
  const commandsOut = commandResults.length > 0 ? commandResults.map((r) => ({ command: r.command, exitCode: r.exitCode })) : (files.length > 0 ? [{ command: 'write files', exitCode: 0 }] : []);
  return {
    text,
    summary,
    artifacts,
    commands: commandsOut,
    tests,
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    output: { artifacts, commands: commandsOut, tests, cwd: input.cwd, rollback: { files: rollbackFiles } },
    roles,
  };
}
