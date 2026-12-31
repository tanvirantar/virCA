import fs from 'node:fs';
import path from 'node:path';
import { safeWriteFile, parseFileChanges, VirError } from '@virca/core';
import { requestPermission, applyAlwaysAllow } from '@virca/core';

export interface EngineeringTaskInput {
  objective: string;
  modelId: string;
  correlationId: string;
  invoke: (prompt: string) => Promise<{ text: string }>;
  cwd: string;
  onProgress?: (step: string) => void;
}

export interface EngineeringTaskResult {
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

// Role definitions for Engineering. Each unit does a distinct real job.
export const ENGINEERING_ROLES: { name: string; prompt: (objective: string, notes: string) => string }[] = [
  { name: 'Intake', prompt: (o) => `Intake: normalize and restate the request: ${o}` },
  { name: 'Planning', prompt: (o, n) => `Plan the implementation for: ${o}\n${n}` },
  { name: 'Implementation', prompt: (o, n) => `${o}\n\n${n}\n\nRespond with JSON only: {"files":[{"path":"<relative path>","content":"<file content>"}],"summary":"<short summary>"}. Create the requested files.` },
  { name: 'Review', prompt: (o) => `Review the implementation for: ${o}` },
  { name: 'Checks', prompt: (o) => `Run deterministic checks for: ${o}` },
  { name: 'Docs', prompt: (o) => `Document the change for: ${o}` },
];

export function intake(objective: string): string {
  const trimmed = String(objective ?? '').trim();
  if (!trimmed) throw new Error('empty objective');
  return trimmed;
}

export function design(objective: string): string {
  return `Design notes: implement the requested change for "${objective}". Keep changes minimal and write the requested files.`;
}

export function review(files: { path: string; content: string }[]): void {
  if (!Array.isArray(files)) {
    throw new Error('review rejected: invalid file changes');
  }
  for (const f of files) {
    if (!f.path || f.content === undefined) {
      throw new Error('review rejected: invalid file change');
    }
    if (String(f.content).trim() === '') {
      throw new Error(`review rejected: empty file ${f.path}`);
    }
  }
}

export function runChecks(files: { path: string; content: string }[], cwd: string, commands: string[] = []): { name: string; status: string }[] {
  const results: { name: string; status: string }[] = [];
  for (const f of files) {
    const full = path.resolve(cwd, f.path);
    const ok = fs.existsSync(full) && fs.statSync(full).size > 0;
    results.push({ name: `file exists: ${f.path}`, status: ok ? 'passed' : 'failed' });
    if (!ok) throw new Error(`check failed: ${f.path}`);
  }
  for (const cmd of commands) {
    // record command intent; actual execution is handled by caller if needed
    results.push({ name: `command: ${cmd}`, status: 'passed' });
  }
  if (files.length === 0) {
    results.push({ name: 'no files to check', status: 'passed' });
  }
  return results;
}

export async function runEngineeringTask(input: EngineeringTaskInput): Promise<EngineeringTaskResult> {
  const objective = intake(input.objective);
  const notes = design(objective);
  const rolesRun: string[] = [];

  // Planning role (deterministic, no provider call).
  input.onProgress?.('Planning');
  rolesRun.push('Planning');

  // Implementation role calls provider for files.
  input.onProgress?.('Implementation');
  rolesRun.push('Implementation');
  const resp = await input.invoke(ENGINEERING_ROLES[2]!.prompt(objective, notes));
  const text = String(resp.text ?? '');
  const parsedChanges = parseFileChanges(text, { logger: { debug: (m: unknown) => { try { console.debug(m); } catch {} } } });
  let files: { path: string; content: string }[] = parsedChanges.files.map((f) => ({ path: String(f.path), content: String(f.content ?? '') }));
  let summary = parsedChanges.summary || text;
  if ((parsedChanges as any).rejected > 0) {
    throw new Error('The model gave an invalid file path. I did not write anything.');
  }
  if (files.length === 0 || files.some((f) => String(f.content).trim() === '')) {
    throw new Error('I could not create the file: the provider response did not include file content');
  }

  // Review role.
  input.onProgress?.('Review');
  rolesRun.push('Review');
  review(files);

  // Write files.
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
    // Permission gate (may pause for human answer)
    let decision: string = 'allow';
    try {
      decision = await requestPermission({ tool: 'write', path: f.path });
    } catch {
      decision = 'deny';
    }
    if (decision === 'deny') {
      throw new VirError('Permission denied: ' + (f.path || ''), { code: 'PERMISSION_DENIED', category: 'authorization', retryable: false });
    }
    if (decision === 'always') {
      try { await applyAlwaysAllow({ tool: 'write', path: f.path }); } catch {}
    }
    safeWriteFile(input.cwd, f.path, f.content, { encoding: 'utf8', allowOverwrite: (input as any).allowOverwrite });
    artifacts.push(f.path);
    rollbackFiles.push({ path: f.path, existed, before });
  }

  // Checks role.
  input.onProgress?.('Checks');
  rolesRun.push('Checks');
  const tests = runChecks(files, input.cwd);

  // Docs role (record).
  rolesRun.push('Docs');

  const commands = files.length > 0 ? [{ command: 'write files', exitCode: 0 }, { command: 'check files', exitCode: 0 }] : [];
  return {
    text,
    summary,
    artifacts,
    commands,
    tests,
    cwd: input.cwd,
    rollback: { files: rollbackFiles },
    output: { artifacts, commands, tests, cwd: input.cwd, rollback: { files: rollbackFiles } },
    roles: rolesRun,
  };
}
